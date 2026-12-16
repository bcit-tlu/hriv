"""PostgreSQL-backed tests for homed-image Browse/counts/location (#2095).

Epic #2091 rule 7: a homed image belongs to its collection, not to a
category or the Browse root. These run the read surfaces against a real
database and assert that homed images never appear in category grids,
the root bucket, fallback covers or tile-order scopes — and that every
read model reports the image's true location (category path plus home
collection). Gated on ``TEST_DATABASE_URL`` like
``test_image_home_access_db.py``.
"""

import os
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import (
    async_sessionmaker,
    create_async_engine,
)

from app.collection_views import _category_paths_in_memory, resolve_image_locations
from app.database import settings
from app.models import (
    Category,
    Collection,
    CollectionImage,
    Image,
    MeasurementFinding,
    User,
    collection_owners,
)
from app.routers.categories import _load_tree, resolve_card_image
from app.routers.collections import (
    collection_graph,
    collections_graph,
    get_collection,
    linked_elsewhere,
)
from app.routers.images import get_image, list_images
from app.routers.measurements import list_findings
from app.tile_order import (
    load_scope_members,
    load_scope_tiles,
    validate_submitted_items,
)

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)


@pytest.fixture(autouse=True)
def _flags_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "collections_enabled", True)
    # Private means owners-only only under access levels (#1979) — the
    # linked-elsewhere disclosure test depends on it.


@pytest.fixture
async def session_factory():
    engine = create_async_engine(DB_URL)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        async with factory() as session:
            await session.execute(
                text(
                    "UPDATE images SET home_collection_id = NULL "
                    "WHERE name LIKE :prefix"
                ),
                {"prefix": f"{TEST_PREFIX}%"},
            )
            await session.execute(
                delete(MeasurementFinding).where(
                    MeasurementFinding.image_id.in_(
                        select(Image.id).where(Image.name.like(f"{TEST_PREFIX}%"))
                    )
                )
            )
            await session.execute(
                delete(Collection).where(Collection.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(Image).where(Image.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(Category).where(Category.label.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(User).where(User.name.like(f"{TEST_PREFIX}%"))
            )
            await session.commit()
        await engine.dispose()


def _n(base: str) -> str:
    return f"{TEST_PREFIX}{base}-{uuid4().hex[:8]}"


async def _new_user(session, role: str) -> User:
    user = User(name=_n(role), email=f"{_n(role)}@example.test", role=role)
    session.add(user)
    await session.flush()
    return user


async def _new_image(
    session,
    *,
    category_id: int | None = None,
    home_collection_id: int | None = None,
) -> Image:
    img = Image(
        name=_n("img"),
        thumb="/api/tiles/0/thumbnail.jpeg",
        tile_sources="/api/tiles/0/image.dzi",
        category_id=category_id,
        home_collection_id=home_collection_id,
        active=True,
        sort_order=0,
        metadata_={},
    )
    session.add(img)
    await session.flush()
    return img


async def _new_collection(
    session,
    owner: User,
    *,
    visibility: str = "public",
    category_id: int | None = None,
) -> Collection:
    coll = Collection(
        name=_n("coll"),
        type="sequence",
        visibility=visibility,
        user_id=owner.id,
        category_id=category_id,
        viewport_state={},
        version=1,
    )
    session.add(coll)
    await session.flush()
    await session.execute(
        collection_owners.insert(),
        [{"collection_id": coll.id, "user_id": owner.id}],
    )
    return coll


async def _link(session, collection: Collection, image: Image, position: int) -> None:
    session.add(
        CollectionImage(
            collection_id=collection.id, image_id=image.id, sort_order=position
        )
    )
    await session.flush()


async def _seed(session) -> SimpleNamespace:
    """A › B categories; collection C filed in B; img_h homed in C;
    img_b filed in B; img_root at the Browse root and linked into C."""
    admin = await _new_user(session, "admin")
    cat_a = Category(label=_n("catA"), status="active", sort_order=0)
    session.add(cat_a)
    await session.flush()
    cat_b = Category(
        label=_n("catB"), status="active", sort_order=0, parent_id=cat_a.id
    )
    session.add(cat_b)
    await session.flush()
    coll = await _new_collection(session, admin, category_id=cat_b.id)
    img_h = await _new_image(session, home_collection_id=coll.id)
    img_b = await _new_image(session, category_id=cat_b.id)
    img_root = await _new_image(session)
    await _link(session, coll, img_h, 0)
    await _link(session, coll, img_root, 1)
    await session.commit()
    return SimpleNamespace(
        admin=admin, cat_a=cat_a, cat_b=cat_b, coll=coll,
        img_h=img_h, img_b=img_b, img_root=img_root,
    )


async def _reload(session, fixture: SimpleNamespace) -> SimpleNamespace:
    """Fresh instances in *session* so relationship loads stay lazy-safe."""
    return SimpleNamespace(
        **{
            key: await session.get(type(value), value.id)
            for key, value in vars(fixture).items()
        }
    )


# ---------------------------------------------------------------------------
# Absence from category grids, the root, covers and tile-order scopes
# ---------------------------------------------------------------------------


async def test_homed_image_absent_from_tree_grid_and_counts(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        tree = await _load_tree(
            session, None, user=fx.admin, user_role="admin",
            user_program_ids=None, user_group_ids=None,
        )
    node_a = next(c for c in tree if c.id == fx.cat_a.id)
    node_b = next(c for c in node_a.children if c.id == fx.cat_b.id)
    grid_ids = {img.id for img in node_b.images}
    assert fx.img_b.id in grid_ids
    assert fx.img_h.id not in grid_ids  # homed images are not loose images
    # Direct-member counts: "0 sub-categories, 1 collection, 1 image".
    assert (node_b.child_count, node_b.collection_count, node_b.image_count) == (0, 1, 1)
    assert node_a.child_count == 1
    # Collection embedded summary carries the homed/linked split.
    summary = next(c for c in node_b.collections if c.id == fx.coll.id)
    assert summary.homed_count == 1
    assert summary.linked_count == 1
    # Location on the embedded image: nested category path, no collection.
    loc = next(img.location for img in node_b.images if img.id == fx.img_b.id)
    assert loc is not None
    assert loc.category_path == f"{fx.cat_a.label} › {fx.cat_b.label}"
    assert loc.home_collection_id is None


async def test_uncategorized_list_excludes_homed_includes_root(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        items = await list_images(fx.admin, uncategorized=True, db=session)
    ids = {item.id for item in items}
    assert fx.img_root.id in ids
    assert fx.img_h.id not in ids
    assert fx.img_b.id not in ids


async def test_tile_order_scopes_exclude_and_reject_homed(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        cat_ids, coll_ids, img_ids = await load_scope_members(session, fx.cat_b.id)
        assert img_ids == {fx.img_b.id}
        assert fx.coll.id in coll_ids
        tiles = await load_scope_tiles(session, fx.cat_b.id)
        assert {t.id for t in tiles if t.type == "image"} == {fx.img_b.id}
        # Root scope: the unhomed root image is a tile; the homed one not.
        _, _, root_img_ids = await load_scope_members(session, None)
        assert fx.img_root.id in root_img_ids
        assert fx.img_h.id not in root_img_ids
        # A reorder naming the homed image reads exactly like an unknown id.
        error = validate_submitted_items(
            [("collection", fx.coll.id), ("image", fx.img_h.id)],
            scope_category_ids=set(), scope_collection_ids=coll_ids,
            scope_image_ids=img_ids,
        )
        assert error is not None and "Images not in scope" in error


async def test_card_cover_pin_never_resolves_homed_image(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        categories_by_id = {fx.cat_a.id: fx.cat_a, fx.cat_b.id: fx.cat_b}
        images_by_id = {fx.img_h.id: fx.img_h, fx.img_b.id: fx.img_b}
        fx.cat_b.metadata_ = {"card_image_id": fx.img_h.id}
        assert resolve_card_image(fx.cat_b, images_by_id, categories_by_id) is None
        # A pinned category-filed image still resolves.
        fx.cat_b.metadata_ = {"card_image_id": fx.img_b.id}
        assert (
            resolve_card_image(fx.cat_b, images_by_id, categories_by_id).id
            == fx.img_b.id
        )


# ---------------------------------------------------------------------------
# Location object and the Manage-list location filter
# ---------------------------------------------------------------------------


async def test_get_image_reports_location(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        out_h = await get_image(fx.img_h.id, fx.admin, session)
        out_root = await get_image(fx.img_root.id, fx.admin, session)
        out_b = await get_image(fx.img_b.id, fx.admin, session)
    path = f"{fx.cat_a.label} › {fx.cat_b.label}"
    assert out_h.location is not None
    assert out_h.location.category_path == path
    assert out_h.location.home_collection_id == fx.coll.id
    assert out_h.location.home_collection_name == fx.coll.name
    # Browse-root image: no path, no collection.
    assert out_root.location is not None
    assert out_root.location.category_path is None
    assert out_root.location.home_collection_id is None
    # Category-filed image: path only.
    assert out_b.location.category_path == path
    assert out_b.location.home_collection_id is None


async def test_list_images_filter_by_home_collection(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        items = await list_images(
            fx.admin, home_collection_id=fx.coll.id, db=session
        )
        assert [item.id for item in items] == [fx.img_h.id]
        # The filter composes with the location payload.
        assert items[0].location.home_collection_name == fx.coll.name
        # An unknown collection id reads as empty, like an unknown category.
        empty = await list_images(
            fx.admin, home_collection_id=fx.coll.id + 900000, db=session
        )
        assert empty == []


async def test_list_filter_no_leak_to_unadmitted_student(session_factory) -> None:
    async with session_factory() as session:
        await _seed(session)
        owner = await _new_user(session, "instructor")
        private = await _new_collection(session, owner, visibility="private")
        img_priv = await _new_image(session, home_collection_id=private.id)
        await _link(session, private, img_priv, 0)
        student = await _new_user(session, "student")
        await session.commit()
        private_id, img_priv_id, student_id = private.id, img_priv.id, student.id
    async with session_factory() as session:
        student = await session.get(User, student_id)
        items = await list_images(
            student, home_collection_id=private_id, db=session
        )
        assert items == []
        # ...and the student cannot open the image either.
        with pytest.raises(HTTPException) as exc:
            await get_image(img_priv_id, student, session)
        assert exc.value.status_code == 404


# ---------------------------------------------------------------------------
# Collection read models: homed/linked counts, member location
# ---------------------------------------------------------------------------


async def test_collection_detail_member_home_flags_and_counts(
    session_factory,
) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        out = await get_collection(fx.coll.id, fx.admin, session)
    assert out.homed_count == 1
    assert out.linked_count == 1
    members = {m.id: m for m in out.images}
    homed = members[fx.img_h.id]
    assert homed.homed_here is True
    assert homed.location.home_collection_id == fx.coll.id
    assert homed.location.category_path == (
        f"{fx.cat_a.label} › {fx.cat_b.label}"
    )
    linked = members[fx.img_root.id]
    assert linked.homed_here is False
    # Linked member's true location is the Browse root: nothing to report.
    assert linked.location is not None
    assert linked.location.category_path is None
    assert linked.location.home_collection_id is None


@pytest.mark.parametrize("hidden", [True, False])
async def test_unfiled_home_collection_location_has_no_path(session_factory, hidden) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
        owner = await _new_user(session, "instructor")
        personal = await _new_collection(session, owner)  # unfiled
        personal.hidden = hidden
        img_p = await _new_image(session, home_collection_id=personal.id)
        await _link(session, personal, img_p, 0)
        await _link(session, fx.coll, img_p, 2)
        await session.commit()
        personal_id, img_p_id = personal.id, img_p.id
    async with session_factory() as session:
        admin = await session.get(User, fx.admin.id)
        out = await get_image(img_p_id, admin, session)
        assert out.location.category_path is None
        assert out.location.home_collection_id == personal_id
        assert out.location.home_collection_name is not None
        for collection_id in (personal_id, fx.coll.id):
            detail = await get_collection(collection_id, admin, session)
            member = next(item for item in detail.images if item.id == img_p_id)
            assert member.location.home_collection_hidden is hidden


# ---------------------------------------------------------------------------
# Linked-elsewhere lookup
# ---------------------------------------------------------------------------


async def test_linked_elsewhere_names_visible_counts_hidden(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
        other = await _new_user(session, "instructor")
        visible_link = await _new_collection(session, fx.admin)  # public, unfiled
        hidden_link = await _new_collection(
            session, other, visibility="private"
        )
        await _link(session, visible_link, fx.img_h, 0)
        await _link(session, hidden_link, fx.img_h, 0)
        await session.commit()
        caller = await _new_user(session, "instructor")
        await session.commit()
        ids = (fx.coll.id, visible_link.id, hidden_link.id, caller.id)
    async with session_factory() as session:
        coll_id, visible_id, hidden_id, caller_id = ids
        caller = await session.get(User, caller_id)
        out = await linked_elsewhere(coll_id, caller, session)
    assert len(out.images) == 1
    entry = out.images[0]
    assert entry.image_id == fx.img_h.id
    # The public linking collection is named; the private one is counted,
    # never named.
    assert [c.id for c in entry.collections] == [visible_id]
    assert entry.hidden_count == 1


async def test_linked_elsewhere_404_for_invisible_collection(session_factory) -> None:
    async with session_factory() as session:
        await _seed(session)
        other = await _new_user(session, "instructor")
        private = await _new_collection(session, other, visibility="private")
        img_priv = await _new_image(session, home_collection_id=private.id)
        await _link(session, private, img_priv, 0)
        stranger = await _new_user(session, "instructor")
        await session.commit()
        private_id, stranger_id = private.id, stranger.id
    async with session_factory() as session:
        stranger = await session.get(User, stranger_id)
        with pytest.raises(HTTPException) as exc:
            await linked_elsewhere(private_id, stranger, session)
        assert exc.value.status_code == 404


async def test_linked_elsewhere_empty_without_external_links(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        out = await linked_elsewhere(fx.coll.id, fx.admin, session)
        assert out.images == []


# ---------------------------------------------------------------------------
# Graph and measurement review list
# ---------------------------------------------------------------------------


async def test_graph_image_nodes_carry_location(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        graph = await collections_graph(fx.admin, order=3, db=session)
    node = next(i for i in graph.images if i.id == fx.img_h.id)
    assert node.category_id is None  # homed images are in no category
    assert node.location is not None
    assert node.location.home_collection_id == fx.coll.id
    assert node.location.category_path == f"{fx.cat_a.label} › {fx.cat_b.label}"
    assert node.collection_ids == [fx.coll.id]
    # Category nodes count only directly filed images — never homed ones.
    cat_node = next(c for c in graph.categories if c.id == fx.cat_b.id)
    assert cat_node.image_count == 1  # img_b only


async def test_measurement_review_list_carries_location(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
        finding = MeasurementFinding(
            image_id=fx.img_h.id,
            status="pending",
            source="scan",
            proposed_scale=4.2,
            proposed_unit="um",
            confidence=0.9,
            detector_version="test-v1",
        )
        session.add(finding)
        await session.commit()
    async with session_factory() as session:
        fx = await _reload(session, fx)
        instructor = await _new_user(session, "instructor")
        page = await list_findings(
            instructor, session, min_confidence=None, limit=50, offset=0
        )
    item = next(i for i in page.items if i.image_id == fx.img_h.id)
    assert item.category_id is None
    assert item.category_path is None
    assert item.location is not None
    assert item.location.home_collection_id == fx.coll.id
    assert item.location.home_collection_name == fx.coll.name
    assert item.location.category_path == f"{fx.cat_a.label} › {fx.cat_b.label}"


# ---------------------------------------------------------------------------
# Resolver edge cases
# ---------------------------------------------------------------------------


async def test_resolve_image_locations_empty_input(session_factory) -> None:
    async with session_factory() as session:
        assert await resolve_image_locations(session, []) == {}


# ---------------------------------------------------------------------------
# Review-round regressions (PR #2118 round 1)
# ---------------------------------------------------------------------------


async def test_category_paths_in_memory_tolerate_cycles(session_factory) -> None:
    """A corrupt parent loop must never turn image reads into 500s."""
    a = SimpleNamespace(id=1, parent_id=2, label="A")
    b = SimpleNamespace(id=2, parent_id=1, label="B")
    lone = SimpleNamespace(id=3, parent_id=None, label="C")
    paths = _category_paths_in_memory([a, b, lone])
    # The looping chain terminates at the loop entry; unaffected categories
    # resolve normally.
    assert paths[3] == "C"
    assert "A" in paths[1] and "B" in paths[1]


async def test_single_collection_graph_images_carry_location(session_factory) -> None:
    async with session_factory() as session:
        fx = await _seed(session)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        graph = await collection_graph(fx.coll.id, fx.admin, order=2, db=session)
    node = next(i for i in graph.images if i.id == fx.img_h.id)
    assert node.category_id is None
    assert node.location is not None
    assert node.location.home_collection_id == fx.coll.id
    assert node.location.home_collection_name == fx.coll.name
    assert node.location.category_path == f"{fx.cat_a.label} › {fx.cat_b.label}"


async def test_student_without_collections_access_gets_path_not_collection(
    session_factory, monkeypatch
) -> None:
    """Home identity is withheld when the collections UI is closed to the
    student (SEC, PR #2118): they may open the image — a home is where
    content lives — but never learn the collection's id or name."""
    monkeypatch.setattr(settings, "collections_student_access", False)
    async with session_factory() as session:
        fx = await _seed(session)
        student = await _new_user(session, "student")
        await session.commit()
        student_id = student.id
    async with session_factory() as session:
        fx = await _reload(session, fx)
        student = await session.get(User, student_id)
        out = await get_image(fx.img_h.id, student, session)
    path = f"{fx.cat_a.label} › {fx.cat_b.label}"
    assert out.location is not None
    assert out.location.category_path == path  # the filing path stays
    assert out.location.home_collection_id is None
    assert out.location.home_collection_name is None
    # With access on (the default) the student does see the identity.
    monkeypatch.setattr(settings, "collections_student_access", True)
    async with session_factory() as session:
        fx = await _reload(session, fx)
        student = await session.get(User, student_id)
        out = await get_image(fx.img_h.id, student, session)
    assert out.location.home_collection_id == fx.coll.id
    assert out.location.home_collection_name == fx.coll.name
