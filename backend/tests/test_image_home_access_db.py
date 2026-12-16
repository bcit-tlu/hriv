"""PostgreSQL-backed matrix tests for the shared image-access helper (#2093).

Epic #2091: an image's home is exactly one of a category, a collection, or
the Browse root, and the student image-access rule follows the home. These
tests seed the full matrix — collection access level x filed category x
viewer scope — with ``images.home_collection_id`` written directly (nothing
in the app writes homes until the epic's destination sub-issue), then assert
that every enforcement surface agrees on every cell:

* ``visibility.can_student_open_image`` (loaded-row predicate),
* ``visibility.image_row_visible_to_student`` (in-memory twin) fed by
  ``get_student_excluded_category_ids`` +
  ``get_student_visible_home_collection_ids``,
* ``visibility.student_visible_images_clause`` (SQL twin),
* ``_ViewerContext.build(...).can_view_image`` (the viewer context),
* ``routers.images._get_visible_image`` (single-image 404 boundary),
* ``routers.images.list_images`` (list endpoint),
* ``_resolve_images`` (member-add 422 boundary).

Plus the linked-image leak test: a Public second collection linking a
restricted-home image must not leak it. Gated on ``TEST_DATABASE_URL`` like
``test_import_collection_homes_db.py``.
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

from app.collection_views import _ViewerContext
from app.database import settings
from app.models import (
    Category,
    Collection,
    CollectionImage,
    Group,
    Image,
    Program,
    User,
    collection_owners,
    collection_programs,
    collection_groups,
    group_members,
    user_programs,
)
from app.routers.collections import _resolve_images
from app.routers.images import _get_visible_image, list_images
from app.visibility import (
    can_student_open_image,
    get_student_excluded_category_ids,
    get_student_visible_home_collection_ids,
    image_row_visible_to_student,
    live_images_clause,
    student_visible_images_clause,
)

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)


@pytest.fixture
async def session_factory():
    engine = create_async_engine(DB_URL)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        async with factory() as session:
            # Homes first: the RESTRICT FK blocks deleting a collection
            # that still homes an image. Everything else cascades.
            await session.execute(
                text(
                    "UPDATE images SET home_collection_id = NULL "
                    "WHERE name LIKE :prefix"
                ),
                {"prefix": f"{TEST_PREFIX}%"},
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
                delete(Group).where(Group.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(Program).where(Program.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(User).where(User.name.like(f"{TEST_PREFIX}%"))
            )
            await session.commit()
        await engine.dispose()


async def _seed_matrix(session) -> SimpleNamespace:
    """The full access matrix. Returns a namespace of ORM rows + id maps.

    Rule 6: every homed image is also a member of its home collection.
    ``img_home_resta`` is additionally linked into the unrelated Public
    collection ``link_pub`` — the leak-test setup.
    """
    suffix = uuid4().hex[:8]

    def n(base: str) -> str:
        return f"{TEST_PREFIX}{base}-{suffix}"

    prog_a = Program(name=n("prog-a"))
    prog_b = Program(name=n("prog-b"))
    session.add_all([prog_a, prog_b])
    admin = User(name=n("admin"), email=f"{n('admin')}@example.test", role="admin")
    student_a = User(name=n("stud-a"), email=f"{n('sa')}@example.test", role="student")
    student_b = User(name=n("stud-b"), email=f"{n('sb')}@example.test", role="student")
    student_c = User(name=n("stud-c"), email=f"{n('sc')}@example.test", role="student")
    session.add_all([admin, student_a, student_b, student_c])
    await session.flush()
    group_a = Group(name=n("group-a"), created_by_user_id=admin.id)
    session.add(group_a)
    await session.flush()
    await session.execute(user_programs.insert(), [
        {"user_id": student_a.id, "program_id": prog_a.id},
        {"user_id": student_b.id, "program_id": prog_b.id},
    ])
    await session.execute(
        group_members.insert(),
        [{"group_id": group_a.id, "user_id": student_a.id}],
    )

    cat_open = Category(label=n("cat-open"), status="active", sort_order=0)
    cat_hidden = Category(label=n("cat-hidden"), status="hidden", sort_order=0)
    cat_proga = Category(label=n("cat-proga"), status="active", sort_order=0)
    session.add_all([cat_open, cat_hidden, cat_proga])
    await session.flush()
    await session.execute(
        text("INSERT INTO category_programs (category_id, program_id) "
             "VALUES (:cid, :pid)"),
        {"cid": cat_proga.id, "pid": prog_a.id},
    )

    def _collection(
        base: str,
        visibility: str,
        category_id: int | None = None,
        hidden: bool = False,
    ) -> Collection:
        coll = Collection(
            name=n(base), type="sequence", visibility=visibility,
            hidden=hidden, category_id=category_id,
            user_id=admin.id, viewport_state={}, version=1,
        )
        session.add(coll)
        return coll

    pub_unfiled = _collection("pub-unfiled", "public")
    pub_filed_open = _collection("pub-filed-open", "public", cat_open.id)
    pub_filed_hidden = _collection("pub-filed-hidden", "public", cat_hidden.id)
    pub_filed_proga = _collection("pub-filed-proga", "public", cat_proga.id)
    rest_a = _collection("rest-a", "restricted")
    rest_b = _collection("rest-b", "restricted")
    hidden_coll = _collection("hidden-coll", "public", hidden=True)
    link_pub = _collection("link-pub", "public")
    await session.flush()
    await session.execute(collection_owners.insert(), [
        {"collection_id": c.id, "user_id": admin.id}
        for c in (pub_unfiled, pub_filed_open, pub_filed_hidden,
                  pub_filed_proga, rest_a, rest_b, link_pub)
    ] + [{"collection_id": hidden_coll.id, "user_id": student_c.id}])
    await session.execute(collection_programs.insert(), [
        {"collection_id": rest_a.id, "program_id": prog_a.id},
        {"collection_id": rest_b.id, "program_id": prog_b.id},
    ])
    await session.execute(collection_groups.insert(), [
        {"collection_id": rest_a.id, "group_id": group_a.id},
    ])

    def _image(
        base: str,
        category_id: int | None = None,
        home: Collection | None = None,
        active: bool = True,
    ) -> Image:
        img = Image(
            name=n(base), thumb="/api/tiles/0/thumbnail.jpeg",
            tile_sources="/api/tiles/0/image.dzi",
            category_id=category_id,
            home_collection_id=home.id if home else None,
            active=active, sort_order=0, metadata_={},
        )
        session.add(img)
        return img

    img_root = _image("img-root")
    img_cat_open = _image("img-cat-open", cat_open.id)
    img_cat_hidden = _image("img-cat-hidden", cat_hidden.id)
    img_cat_proga = _image("img-cat-proga", cat_proga.id)
    img_inactive = _image("img-inactive", cat_open.id, active=False)
    img_home_pub = _image("img-home-pub", home=pub_unfiled)
    img_home_open_cat = _image("img-home-open-cat", home=pub_filed_open)
    img_home_hidden_cat = _image("img-home-hidden-cat", home=pub_filed_hidden)
    img_home_proga_cat = _image("img-home-proga-cat", home=pub_filed_proga)
    img_home_resta = _image("img-home-resta", home=rest_a)
    img_home_restb = _image("img-home-restb", home=rest_b)
    img_home_hiddencoll = _image("img-home-hiddencoll", home=hidden_coll)
    await session.flush()
    session.add_all([
        CollectionImage(collection_id=c.id, image_id=i.id, sort_order=0)
        for c, i in (
            (pub_unfiled, img_home_pub),
            (pub_filed_open, img_home_open_cat),
            (pub_filed_hidden, img_home_hidden_cat),
            (pub_filed_proga, img_home_proga_cat),
            (rest_a, img_home_resta),
            (rest_b, img_home_restb),
            (hidden_coll, img_home_hiddencoll),
            # The leak setup: a restricted-home image linked into an
            # unrelated Public collection.
            (link_pub, img_home_resta),
        )
    ])
    await session.commit()
    return SimpleNamespace(
        suffix=suffix,
        admin=admin, student_a=student_a, student_b=student_b,
        student_c=student_c,
        prog_a=prog_a, prog_b=prog_b, group_a=group_a,
        cat_open=cat_open, cat_hidden=cat_hidden, cat_proga=cat_proga,
        pub_unfiled=pub_unfiled, pub_filed_open=pub_filed_open,
        pub_filed_hidden=pub_filed_hidden, pub_filed_proga=pub_filed_proga,
        rest_a=rest_a, rest_b=rest_b, hidden_coll=hidden_coll,
        link_pub=link_pub,
        images={
            "root": img_root,
            "cat_open": img_cat_open,
            "cat_hidden": img_cat_hidden,
            "cat_proga": img_cat_proga,
            "inactive": img_inactive,
            "home_pub": img_home_pub,
            "home_open_cat": img_home_open_cat,
            "home_hidden_cat": img_home_hidden_cat,
            "home_proga_cat": img_home_proga_cat,
            "home_resta": img_home_resta,
            "home_restb": img_home_restb,
            "home_hiddencoll": img_home_hiddencoll,
        },
    )


# The matrix: image key -> (student_a, student_b, student_c) expectations.
# student_a: program A + group A. student_b: program B. student_c: nothing,
# but owns hidden-coll (the hidden-owner carve-out).
MATRIX: dict[str, tuple[bool, bool, bool]] = {
    "root":            (True,  True,  True),
    "cat_open":        (True,  True,  True),
    "cat_hidden":      (False, False, False),
    "cat_proga":       (True,  False, False),
    "inactive":        (False, False, False),
    "home_pub":        (True,  True,  True),
    "home_open_cat":   (True,  True,  True),
    "home_hidden_cat": (False, False, False),
    "home_proga_cat":  (True,  False, False),
    "home_resta":      (True,  False, False),
    "home_restb":      (False, True,  False),
    "home_hiddencoll": (False, False, True),
}


async def _reload(session, seeded) -> tuple[dict[str, Image], dict[str, User]]:
    """Re-fetch rows inside *session* so lazy relationships bind to it."""
    images = {
        key: (await session.execute(
            select(Image).where(Image.id == img.id)
        )).scalars().one()
        for key, img in seeded.images.items()
    }
    users = {
        key: (await session.execute(
            select(User).where(User.id == u.id)
        )).scalars().one()
        for key, u in (
            ("admin", seeded.admin), ("a", seeded.student_a),
            ("b", seeded.student_b), ("c", seeded.student_c),
        )
    }
    return images, users


async def _visible_sets(db, user):
    program_ids = {p.id for p in user.programs}
    group_ids = {g.id for g in user.groups}
    excluded = await get_student_excluded_category_ids(
        db, program_ids, group_ids
    )
    homes = await get_student_visible_home_collection_ids(
        db, user, program_ids, group_ids, excluded
    )
    return program_ids, group_ids, excluded, homes


@pytest.mark.parametrize("student_key,col", [("a", 0), ("b", 1), ("c", 2)])
@pytest.mark.parametrize("domains", [False, True])
async def test_matrix_all_paths_agree(session_factory, student_key, col, domains, monkeypatch) -> None:
    """Every enforcement surface agrees with the matrix, for every cell."""
    monkeypatch.setattr(settings, "collection_domains_enabled", domains)
    async with session_factory() as session:
        seeded = await _seed_matrix(session)
    async with session_factory() as session:
        images, users = await _reload(session, seeded)
        user = users[student_key]
        program_ids, group_ids, excluded, homes = await _visible_sets(
            session, user
        )
        ctx = await _ViewerContext.build(session, user)
        sql_visible = set((await session.execute(
            select(Image.id).where(
                live_images_clause(),
                student_visible_images_clause(excluded, homes),
            )
        )).scalars())

        failures: list[str] = []
        for key, img in images.items():
            expected = MATRIX[key][col]
            row = image_row_visible_to_student(img, excluded, homes)
            pred = await can_student_open_image(
                session, img, user, program_ids, group_ids
            )
            sql = img.id in sql_visible
            ctx_result = ctx.can_view_image(img)
            try:
                await _get_visible_image(session, user, img.id)
                endpoint = True
            except HTTPException as exc:
                assert exc.status_code == 404
                endpoint = False
            results = {
                "row": row, "predicate": pred, "sql": sql,
                "ctx": ctx_result, "endpoint": endpoint,
            }
            for surface, got in results.items():
                if got != expected:
                    failures.append(f"{key}/{surface}: got {got}, want {expected}")
        assert not failures, "; ".join(failures)


async def test_non_students_bypass_the_home_rule(session_factory) -> None:
    async with session_factory() as session:
        seeded = await _seed_matrix(session)
    async with session_factory() as session:
        images, users = await _reload(session, seeded)
        ctx = await _ViewerContext.build(session, users["admin"])
        for key, img in images.items():
            if key == "inactive":
                continue  # active is a student-only gate
            assert ctx.can_view_image(img) is True, key
            await _get_visible_image(session, users["admin"], img.id)


@pytest.mark.parametrize("domains", [False, True])
async def test_linked_public_collection_does_not_leak_restricted_home(
    session_factory, monkeypatch, domains,
) -> None:
    """``link_pub`` (Public) lists ``img_home_resta`` whose home ``rest_a``
    is restricted away from students b and c. The collection is visible to
    them; the image must not be."""
    monkeypatch.setattr(settings, "collection_domains_enabled", domains)
    async with session_factory() as session:
        seeded = await _seed_matrix(session)
    async with session_factory() as session:
        images, users = await _reload(session, seeded)
        link_pub = await session.get(Collection, seeded.link_pub.id)
        resta = images["home_resta"]

        ctx_b = await _ViewerContext.build(session, users["b"])
        ctx_c = await _ViewerContext.build(session, users["c"])
        ctx_a = await _ViewerContext.build(session, users["a"])
        # The linking collection itself is visible to everyone...
        assert ctx_b.can_view(link_pub) is True
        assert ctx_c.can_view(link_pub) is True
        # ...but the restricted-home member drops out of its visible images.
        assert resta.id not in {i.id for i in ctx_b.visible_images(link_pub)}
        assert resta.id not in {i.id for i in ctx_c.visible_images(link_pub)}
        # The in-scope student sees it in both the home and the link.
        assert resta.id in {i.id for i in ctx_a.visible_images(link_pub)}
        rest_a = await session.get(Collection, seeded.rest_a.id)
        assert resta.id in {i.id for i in ctx_a.visible_images(rest_a)}


async def test_member_add_rejects_restricted_home_image(session_factory) -> None:
    """``_resolve_images`` keeps answering 422 for images the caller cannot
    view — now including collection-home restriction, not just categories."""
    async with session_factory() as session:
        seeded = await _seed_matrix(session)
    async with session_factory() as session:
        images, users = await _reload(session, seeded)
        resta_id = images["home_resta"].id
        ctx_b = await _ViewerContext.build(session, users["b"])
        with pytest.raises(HTTPException) as excinfo:
            await _resolve_images(session, ctx_b, "sequence", [resta_id])
        assert excinfo.value.status_code == 422
        # The in-scope student may add it.
        ctx_a = await _ViewerContext.build(session, users["a"])
        resolved = await _resolve_images(session, ctx_a, "sequence", [resta_id])
        assert [i.id for i in resolved] == [resta_id]


async def test_list_images_home_rule(session_factory) -> None:
    """``GET /api/images`` for students applies the SQL twin; the
    Browse-root bucket never contains collection-homed images, for any role."""
    async with session_factory() as session:
        seeded = await _seed_matrix(session)
    async with session_factory() as session:
        images, users = await _reload(session, seeded)

        for student_key, col in (("a", 0), ("b", 1), ("c", 2)):
            listed = await list_images(users[student_key], db=session)
            listed_ids = {item.id for item in listed}
            expected_ids = {
                img.id
                for key, img in images.items()
                if MATRIX[key][col]
            }
            assert listed_ids == expected_ids, student_key

        # Admin: every live image in the full list, including inactive.
        listed_admin = await list_images(users["admin"], db=session)
        assert {item.id for item in listed_admin} == {
            img.id for img in images.values()
        }

        # Browse root: only truly unhomed, uncategorized images — for any
        # role. Homed images must not leak into the root bucket.
        # (img-inactive is filed in cat-open, so the root bucket holds
        # only img-root even for admins.)
        root_admin = await list_images(
            users["admin"], uncategorized=True, db=session
        )
        assert {item.id for item in root_admin} == {images["root"].id}
        root_student = await list_images(
            users["c"], uncategorized=True, db=session
        )
        assert {item.id for item in root_student} == {images["root"].id}


async def test_visible_homes_cover_file_placement_only_when_visible(
    session_factory,
) -> None:
    """A Public home filed in a hidden category admits no student — the
    container narrows even though the collection itself is Public."""
    async with session_factory() as session:
        seeded = await _seed_matrix(session)
    async with session_factory() as session:
        _, users = await _reload(session, seeded)
        _, _, _, homes = await _visible_sets(session, users["c"])
        assert seeded.pub_unfiled.id in homes
        assert seeded.pub_filed_open.id in homes
        assert seeded.pub_filed_hidden.id not in homes
        assert seeded.pub_filed_proga.id not in homes
        assert seeded.hidden_coll.id in homes  # student_c owns it
        assert seeded.rest_a.id not in homes
