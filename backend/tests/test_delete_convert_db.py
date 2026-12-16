"""PostgreSQL-backed acceptance tests for #2096 (epic #2091 sub-issue 5).

Delete-to-recycle-bin for collections, category ↔ collection conversions,
course ↔ personal conversion, and the decision-24 category-delete block:

- ``DELETE /api/collections/{id}`` (and bulk) bins homed images in the same
  transaction; ``deleted_from_label`` records "<category path> › <name>"
  and the bin remembers the home collection in a tombstone FK.
- Restore accepts a collection destination; a homed image deleted on its
  own returns to its original home collection when it still exists and is
  still eligible.
- A category delete is a 409 while any collection sits in its subtree.
- Category → collection and collection → category conversions preserve
  order, restrictions, cover, position and effective student access;
  linked members are dropped and reported.
- Unfiling a collection that holds images lands it Hidden (decision 12).

Gated on ``TEST_DATABASE_URL`` like ``test_collection_home_writes_db.py``.
"""

import asyncio
import base64
import json
import os
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import pytest
import pyvips
from fastapi import HTTPException
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

import app.conversions as conversions_mod

from app.database import settings
from app.models import (
    BrowseState,
    Category,
    Collection,
    CollectionImage,
    Image,
    Program,
    SourceImage,
    TileOrderRevision,
    User,
    collection_owners,
    collection_programs,
    user_programs,
)
from app.routers.categories import (
    _load_tree,
    category_delete_impact,
    convert_category_to_collection_endpoint,
    delete_category,
    update_category,
)
from app.routers.collections import (
    absorb_category_endpoint,
    bulk_delete_collections,
    bulk_update_collections,
    collection_delete_impact,
    collection_duplicates_report,
    convert_collection_to_category_endpoint,
    convert_to_category_impact,
    delete_collection,
    move_collection,
    update_collection,
)
from app.routers.covers import get_cover
from app.routers.images import delete_image, update_image
from app.routers.recycle_bin import restore_recycle_bin_images
from app.tile_order import load_scope_tiles
from app.schemas import (
    AbsorbCategoryRequest,
    CategoryUpdate,
    CollectionBulkDelete,
    CollectionBulkUpdate,
    CollectionMove,
    CollectionUpdate,
    ConvertToCategoryRequest,
    ImageUpdate,
    RecycleBinRestoreRequest,
)
from app.visibility import can_student_open_image

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)


@pytest.fixture(autouse=True)
def _collections_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "collections_enabled", True)


@pytest.fixture
async def session_factory():
    engine = create_async_engine(DB_URL)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        async with factory() as session:
            # Homes first: the RESTRICT FK blocks deleting a collection
            # that still homes an image or an in-flight upload.
            await session.execute(
                text(
                    "UPDATE images SET home_collection_id = NULL "
                    "WHERE name LIKE :prefix"
                ),
                {"prefix": f"{TEST_PREFIX}%"},
            )
            await session.execute(
                delete(SourceImage).where(
                    SourceImage.original_filename.like(f"{TEST_PREFIX}%")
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
                delete(Program).where(Program.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(User).where(User.name.like(f"{TEST_PREFIX}%"))
            )
            await session.commit()
        await engine.dispose()


def _n(base: str) -> str:
    return f"{TEST_PREFIX}{base}-{uuid4().hex[:8]}"


async def _new_user(session: AsyncSession, role: str) -> int:
    user = User(name=_n(role), email=f"{_n(role)}@example.test", role=role)
    session.add(user)
    await session.flush()
    return user.id


async def _get_user(session: AsyncSession, user_id: int) -> User:
    user = await session.get(User, user_id)
    assert user is not None
    return user


async def _new_category(
    session: AsyncSession,
    *,
    parent_id: int | None = None,
    status: str = "active",
    sort_order: int = 0,
    card_image_id: int | None = None,
) -> int:
    cat = Category(
        label=_n("cat"),
        parent_id=parent_id,
        status=status,
        sort_order=sort_order,
        metadata_={"card_image_id": card_image_id} if card_image_id else {},
    )
    session.add(cat)
    await session.flush()
    return cat.id


async def _new_image(
    session: AsyncSession,
    *,
    category_id: int | None = None,
    home_collection_id: int | None = None,
    sort_order: int = 0,
) -> int:
    img = Image(
        name=_n("img"),
        thumb="/api/tiles/0/thumbnail.jpeg",
        tile_sources="/api/tiles/0/image.dzi",
        category_id=category_id,
        home_collection_id=home_collection_id,
        active=True,
        sort_order=sort_order,
        metadata_={},
    )
    session.add(img)
    await session.flush()
    return img.id


async def _new_collection(
    session: AsyncSession,
    owner_id: int,
    *,
    type_: str = "sequence",
    visibility: str = "public",
    hidden: bool = False,
    category_id: int | None = None,
    sort_order: int = 0,
    cover_image_id: int | None = None,
) -> int:
    coll = Collection(
        name=_n("coll"),
        type=type_,
        visibility=visibility,
        hidden=hidden,
        category_id=category_id,
        sort_order=sort_order,
        cover_image_id=cover_image_id,
        user_id=owner_id,
        viewport_state={},
        version=1,
    )
    session.add(coll)
    await session.flush()
    await session.execute(
        collection_owners.insert(),
        [{"collection_id": coll.id, "user_id": owner_id}],
    )
    await session.flush()
    return coll.id


async def _homed_image(
    session: AsyncSession, collection_id: int, *, member_order: int = 0
) -> int:
    """An image homed in *collection_id* with its rule-6 membership row."""
    img_id = await _new_image(session, home_collection_id=collection_id)
    session.add(
        CollectionImage(
            collection_id=collection_id, image_id=img_id, sort_order=member_order
        )
    )
    await session.flush()
    return img_id


async def _link(
    session: AsyncSession, collection_id: int, image_id: int, order: int
) -> None:
    session.add(
        CollectionImage(
            collection_id=collection_id, image_id=image_id, sort_order=order
        )
    )
    await session.flush()


async def _get_collection(session: AsyncSession, collection_id: int) -> Collection:
    coll = await session.get(Collection, collection_id)
    assert coll is not None
    return coll


async def _binned(session: AsyncSession, image_id: int) -> Image:
    img = await session.get(Image, image_id)
    assert img is not None
    assert img.deleted_at is not None
    return img


async def _student_can_open(
    session: AsyncSession, student: User, image_id: int
) -> bool:
    program_ids = {p.id for p in student.programs}
    group_ids = {g.id for g in student.groups}
    img = await session.get(Image, image_id)
    if img is None:
        return False
    return await can_student_open_image(
        session, img, student, program_ids, group_ids
    )


# ---------------------------------------------------------------------------
# Delete a collection that holds images (issue §1)
# ---------------------------------------------------------------------------


async def test_delete_collection_bins_homed_images(session_factory) -> None:
    """Homed images bin in the same transaction; the label snapshots the
    filing path and the tombstone remembers the home."""
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        parent = await _new_category(session)
        leaf = await _new_category(session, parent_id=parent)
        coll_id = await _new_collection(session, admin.id, category_id=leaf)
        img_id = await _homed_image(session, coll_id)
        # A second collection links the same image — that row goes with
        # the deleted collection, the image itself bins.
        other_id = await _new_collection(session, admin.id)
        await _link(session, other_id, img_id, 0)
        await session.commit()

        await delete_collection(coll_id, admin, False, session)
        await session.commit()

        img = await _binned(session, img_id)
        parent_label = (await session.get(Category, parent)).label
        leaf_label = (await session.get(Category, leaf)).label
        assert await session.get(Collection, coll_id) is None
        assert img.home_collection_id is None
        assert img.deleted_from_home_collection_id == coll_id
        expected_prefix = f"{parent_label} › {leaf_label} › "
        assert img.deleted_from_label is not None
        assert img.deleted_from_label.startswith(expected_prefix)
        # The other collection's link row survives the delete; the image
        # itself is invisible everywhere while binned.
        assert await session.scalar(
            select(CollectionImage.id).where(
                CollectionImage.collection_id == other_id,
                CollectionImage.image_id == img_id,
            )
        ) is not None


async def test_delete_collection_impact_preflight(session_factory) -> None:
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        coll_id = await _new_collection(session, admin.id)
        img_a = await _homed_image(session, coll_id, member_order=0)
        img_b = await _homed_image(session, coll_id, member_order=1)
        linked_id = await _new_image(session)  # root-homed, linked in
        await _link(session, coll_id, linked_id, 2)
        # img_a is also linked from an unrelated collection — the warning.
        elsewhere_id = await _new_collection(session, admin.id)
        await _link(session, elsewhere_id, img_a, 0)
        await session.commit()

        impact = await collection_delete_impact(coll_id, admin, session)
        assert impact.homed_count == 2
        assert impact.linked_count == 1
        elsewhere = {e.image_id: e for e in impact.linked_elsewhere}
        assert img_a in elsewhere
        assert img_b not in elsewhere  # not linked anywhere else
        names = [c.name for c in elsewhere[img_a].collections]
        other_name = (await session.get(Collection, elsewhere_id)).name
        assert other_name in names


async def test_bulk_delete_collections_bins_homed_images(session_factory) -> None:
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        coll_a = await _new_collection(session, admin.id)
        coll_b = await _new_collection(session, admin.id)
        img_a = await _homed_image(session, coll_a)
        img_b = await _homed_image(session, coll_b)
        await session.commit()

        await bulk_delete_collections(
            CollectionBulkDelete(collection_ids=[coll_a, coll_b]),
            admin,
            False,
            session,
        )
        await session.commit()

        for img_id, coll_id in ((img_a, coll_a), (img_b, coll_b)):
            img = await _binned(session, img_id)
            assert img.deleted_from_home_collection_id == coll_id
        assert await session.get(Collection, coll_a) is None
        assert await session.get(Collection, coll_b) is None


async def test_delete_collection_blocked_by_inflight_upload(
    session_factory,
) -> None:
    """A pending upload homed to the collection still blocks the delete."""
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        coll_id = await _new_collection(session, admin.id)
        await _homed_image(session, coll_id)
        session.add(
            SourceImage(
                original_filename=f"{_n('src')}.tif",
                stored_path=f"/tmp/{_n('src')}.tif",
                status="pending",
                home_collection_id=coll_id,
            )
        )
        await session.commit()

        with pytest.raises(HTTPException) as excinfo:
            await delete_collection(coll_id, admin, False, session)
        assert excinfo.value.status_code == 422
        assert excinfo.value.detail["code"] == "collection_holds_images"


async def test_restore_to_chosen_collection_destination(session_factory) -> None:
    """Restore with ``collection_id`` homes every image there — the shape
    a delete-to-bin restore takes when the original home is gone."""
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        coll_id = await _new_collection(session, admin.id)
        img_id = await _homed_image(session, coll_id)
        elsewhere_id = await _new_collection(session, admin.id)
        await _link(session, elsewhere_id, img_id, 0)
        await session.commit()

        await delete_collection(coll_id, admin, False, session)
        await session.commit()

        target_id = await _new_collection(session, admin.id)
        await session.commit()
        outcome = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(
                image_ids=[img_id], collection_id=target_id
            ),
            admin,
            session,
        )
        assert outcome.restored == [img_id]
        img = await session.get(Image, img_id)
        assert img.deleted_at is None
        assert img.home_collection_id == target_id
        assert img.deleted_from_home_collection_id is None
        # Rule 6 restored: a membership row in the new home exists, and
        # the surviving link in the unrelated collection is intact — the
        # image is visible there again.
        assert await session.scalar(
            select(CollectionImage.id).where(
                CollectionImage.collection_id == target_id,
                CollectionImage.image_id == img_id,
            )
        ) is not None
        assert await session.scalar(
            select(CollectionImage.id).where(
                CollectionImage.collection_id == elsewhere_id,
                CollectionImage.image_id == img_id,
            )
        ) is not None


async def test_restore_returns_to_original_home_collection(
    session_factory,
) -> None:
    """A single homed-image delete remembers the home; restore with no
    destination returns the image to the still-existing collection."""
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        coll_id = await _new_collection(session, admin.id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()

        await delete_image(img_id, admin, False, session)
        await session.commit()
        img = await _binned(session, img_id)
        assert img.deleted_from_home_collection_id == coll_id
        assert img.home_collection_id is None

        outcome = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[img_id]), admin, session
        )
        assert outcome.restored == [img_id]
        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_id
        assert img.category_id is None
        # The original membership row survived the binning and is reused.
        assert await session.scalar(
            select(CollectionImage.sort_order).where(
                CollectionImage.collection_id == coll_id,
                CollectionImage.image_id == img_id,
            )
        ) == 0


async def test_domains_restore_does_not_rehome_in_personal(session_factory, monkeypatch) -> None:
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        coll_id = await _new_collection(session, admin.id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        await delete_image(img_id, admin, False, session)
        await session.commit()
        monkeypatch.setattr(settings, "collection_domains_enabled", True)
        with pytest.raises(HTTPException) as exc:
            await restore_recycle_bin_images(
                RecycleBinRestoreRequest(image_ids=[img_id]), admin, session,
            )
        assert exc.value.detail == "original_category_missing"
        assert (await _binned(session, img_id)).home_collection_id is None


async def test_restore_orphaned_home_collection_fallback(session_factory) -> None:
    """With the original home collection deleted, restore without a
    destination is 422; a fallback category files the orphans."""
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        coll_id = await _new_collection(session, admin.id)
        img_id = await _homed_image(session, coll_id)
        fallback_cat = await _new_category(session)
        await session.commit()

        await delete_collection(coll_id, admin, False, session)
        await session.commit()

        with pytest.raises(HTTPException) as excinfo:
            await restore_recycle_bin_images(
                RecycleBinRestoreRequest(image_ids=[img_id]), admin, session
            )
        assert excinfo.value.status_code == 422
        assert excinfo.value.detail == "original_category_missing"

        outcome = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(
                image_ids=[img_id], fallback_category_id=fallback_cat
            ),
            admin,
            session,
        )
        assert outcome.restored == [img_id]
        img = await session.get(Image, img_id)
        assert img.category_id == fallback_cat
        assert img.home_collection_id is None


async def test_restore_ineligible_home_reads_as_orphaned(session_factory) -> None:
    """A surviving but no-longer-eligible home (demoted ownership) does not
    take the image back — it is orphaned like a deleted one."""
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        student = await _get_user(session, await _new_user(session, "student"))
        coll_id = await _new_collection(session, admin.id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        await delete_image(img_id, admin, False, session)
        await session.commit()

        # Demote: student-only ownership fails epic rule 8.
        await session.execute(
            collection_owners.delete().where(
                collection_owners.c.collection_id == coll_id
            )
        )
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": coll_id, "user_id": student.id}],
        )
        await session.commit()

        outcome = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(
                image_ids=[img_id], fallback_category_id=None
            ),
            admin,
            session,
        )
        assert outcome.restored == [img_id]
        img = await session.get(Image, img_id)
        assert img.home_collection_id is None
        assert img.category_id is None  # fallback null = Browse root


async def test_restore_destination_modes_mutually_exclusive() -> None:
    with pytest.raises(ValueError):
        RecycleBinRestoreRequest(
            image_ids=[1], category_id=2, collection_id=3
        )
    with pytest.raises(ValueError):
        RecycleBinRestoreRequest(image_ids=[1], collection_id=None)


# ---------------------------------------------------------------------------
# Convert category to collection (issue §3)
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("from_category", [True, False])
async def test_conversion_keeps_first_upload_after_initial_read(
    session_factory, from_category: bool,
) -> None:
    png = pyvips.Image.black(16, 16).pngsave_buffer()
    upload = "data:image/png;base64," + base64.b64encode(png).decode()
    async with session_factory() as db:
        user = await _get_user(db, await _new_user(db, "instructor"))
        parent = await _new_category(db)
        if from_category:
            source_id = await _new_category(db, parent_id=parent)
        else:
            source_id = await _new_collection(db, user.id, category_id=parent)
        await db.commit()
        source = await db.get(Category if from_category else Collection, source_id)
        async with session_factory() as editor:
            if from_category:
                await update_category(
                    source_id, CategoryUpdate(custom_cover=upload),
                    Mock(headers={"If-Match": '"1"'}), user, editor,
                )
            else:
                await update_collection(
                    source_id, CollectionUpdate(version=source.version, custom_cover=upload),
                    user, editor,
                )
        assert source.custom_cover_key is None  # stale identity-map entry
        if from_category:
            target = await conversions_mod.convert_category_to_collection(db, source, user)
        else:
            result = await conversions_mod.convert_collection_to_category(
                db, source, user, parent_given=False, parent_category_id=None,
            )
            target = result.category
        await db.commit()
        await db.refresh(target, ["custom_cover_jpeg"])
        assert target.custom_cover_jpeg.startswith(b"\xff\xd8\xff")


@pytest.mark.parametrize("edit", ["move_to_root", "pin_cover"])
async def test_member_edit_can_finish_while_conversion_waits(session_factory, edit: str) -> None:
    async with session_factory() as writer, session_factory() as converter:
        user = await _get_user(writer, await _new_user(writer, "instructor"))
        parent = await _new_category(writer)
        cid = await _new_collection(writer, user.id, category_id=parent)
        original = await _homed_image(writer, cid)
        staying = await _homed_image(writer, cid, member_order=1)
        await writer.commit()
        # A move locks its image first. A cover PATCH locks the collection
        # first and then needs a foreign-key reference to the image.
        if edit == "move_to_root":
            await writer.get(Image, original, with_for_update=True)
        else:
            await writer.get(Collection, cid, with_for_update=True)
        pid = await converter.scalar(text("SELECT pg_backend_pid()"))
        editor = await _get_user(converter, user.id)
        conversion = asyncio.create_task(convert_collection_to_category_endpoint(
            cid, ConvertToCategoryRequest(), editor, converter,
        ))
        try:
            # Wait for the actual lock conflict, not an arbitrary sleep.
            async with asyncio.timeout(10):
                while not await writer.scalar(
                    text("SELECT pg_backend_pid() = ANY(pg_blocking_pids(:pid))"),
                    {"pid": pid},
                ):
                    await asyncio.sleep(0.01)
                if edit == "move_to_root":
                    await update_image(
                        original, ImageUpdate(home_collection_id=None, keep_link=False),
                        Mock(headers={}), user, writer,
                    )
                else:
                    await update_collection(
                        cid, CollectionUpdate(version=1, cover_image_id=original), user, writer,
                    )
                result = await conversion
        finally:
            if not conversion.done():
                conversion.cancel()
                await asyncio.gather(conversion, return_exceptions=True)
        assert not result.dropped_members
        edited = await writer.get(Image, original, populate_existing=True)
        assert edited.home_collection_id is None
        if edit == "move_to_root":
            assert edited.category_id is None
        else:
            assert edited.category_id == result.category.id
            assert result.category.card_image_id == original
        remaining = await writer.get(Image, staying, populate_existing=True)
        assert remaining.category_id == result.category.id


async def test_standalone_cover_on_empty_tiles(session_factory) -> None:
    def upload(value: int) -> str:
        png = (pyvips.Image.black(1024, 512) + value).cast("uchar").pngsave_buffer()
        return "data:image/png;base64," + base64.b64encode(png).decode()

    async def fetch(url: str) -> bytes:
        parsed = urlsplit(url)
        kind, row_id, key = parsed.path.removeprefix("/api/covers/").split("/")
        token = parse_qs(parsed.fragment)["token"][0]
        return (await get_cover(kind, int(row_id), key, f"Bearer {token}", db)).body

    async with session_factory() as db:
        instructor = await _get_user(db, await _new_user(db, "instructor"))
        parent = await _new_category(db)
        cid = await _new_category(db, parent_id=parent)
        cat = await db.get(Category, cid)
        cat.metadata_ = {"card_image_id": 999, "other": "keep"}
        await db.commit()
        response = await update_category(
            cid, CategoryUpdate(custom_cover=upload(0)),
            Mock(headers={"If-Match": '"1"'}), instructor, db,
        )
        saved = json.loads(response.body)
        assert saved["version"] == 2 and saved["has_custom_cover"]
        assert saved["metadata_extra"] == {"other": "keep"}
        assert saved["card_image_id"] is None
        original = saved["card_thumb"]
        jpeg = await fetch(original)
        image = pyvips.Image.new_from_buffer(jpeg, "")
        assert (image.width, image.height) == (512, 256)
        with pytest.raises(HTTPException) as mismatch:
            await fetch(original.replace("/categories/", "/collections/"))
        assert mismatch.value.status_code == 403

    async with session_factory() as db:
        tree = await _load_tree(db, parent, user_role="student",
                                user_program_ids=set(), user_group_ids=set())
        tile = next(row for row in tree if row.id == cid)
        assert tile.has_custom_cover and not tile.images
        assert await fetch(tile.card_thumb) == jpeg
        coll = await convert_category_to_collection_endpoint(cid, instructor, db)
        assert coll.has_custom_cover and coll.image_count == 0
        old = coll.cover_thumb
        assert await fetch(old) == jpeg

    async with session_factory() as db:
        updated = await update_collection(
            coll.id, CollectionUpdate(version=coll.version, custom_cover=upload(255)), instructor, db,
        )
        assert updated.has_custom_cover and not updated.images and not updated.cover_blank
        assert updated.cover_image_id is None
        with pytest.raises(HTTPException) as replaced:
            await fetch(old)
        assert replaced.value.status_code == 404
        new_jpeg = await fetch(updated.cover_thumb)
        assert new_jpeg != jpeg
        result = await convert_collection_to_category_endpoint(
            coll.id, ConvertToCategoryRequest(), instructor, db,
        )
        restored = result.category
        assert restored.has_custom_cover
        assert await fetch(restored.card_thumb) == new_jpeg
        clear = await update_category(
            restored.id, CategoryUpdate(metadata_extra={"card_image_id": None}),
            Mock(headers={}), instructor, db,
        )
        assert json.loads(clear.body)["card_thumb"] is None


@pytest.mark.parametrize("domains", [False, True])
async def test_convert_category_to_collection_preserves_everything(
    session_factory, monkeypatch, domains,
) -> None:
    """Order, restrictions, cover, position and hidden state carry across;
    images home in tile order; the category is gone."""
    monkeypatch.setattr(settings, "collection_domains_enabled", domains)
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        prog = Program(name=_n("prog"))
        session.add(prog)
        await session.flush()
        parent = await _new_category(session)
        # Images in tile order 0,1,2 — with deliberately sparse orders.
        img0 = await _new_image(session, category_id=None, sort_order=5)
        cat_id = await _new_category(
            session, parent_id=parent, status="hidden", sort_order=3
        )
        img1 = await _new_image(session, category_id=cat_id, sort_order=0)
        img2 = await _new_image(session, category_id=cat_id, sort_order=7)
        img3 = await _new_image(session, category_id=cat_id, sort_order=9)
        await session.execute(
            text(
                "INSERT INTO category_programs (category_id, program_id) "
                "VALUES (:cid, :pid)"
            ),
            {"cid": cat_id, "pid": prog.id},
        )
        cat = await session.get(Category, cat_id)
        cat.metadata_ = {"card_image_id": img2}
        cat_label = cat.label
        await session.commit()

        out = await convert_category_to_collection_endpoint(
            cat_id, instructor, session
        )
        await session.commit()

        assert await session.get(Category, cat_id) is None
        coll = await session.get(Collection, out.id)
        assert coll.name == cat_label == out.name
        assert coll.type == "sequence"
        assert coll.category_id == parent
        # Conversion resequences the parent scope contiguously (#2096 review):
        # the sole tile lands at index 0 rather than copying the sparse 3.
        assert coll.sort_order == 0
        assert coll.hidden is True
        assert coll.visibility == "restricted"
        assert [p.id for p in coll.programs] == [prog.id]
        assert coll.cover_image_id == img2
        # Members in tile order with dense positions.
        members = [
            r[0]
            for r in (
                await session.execute(
                    select(CollectionImage.image_id)
                    .where(CollectionImage.collection_id == coll.id)
                    .order_by(CollectionImage.sort_order)
                )
            ).all()
        ]
        assert members == [img1, img2, img3]
        for image_id in (img1, img2, img3):
            img = await session.get(Image, image_id)
            assert img.home_collection_id == coll.id
            assert img.category_id is None
        # The unrelated image never moved.
        img_other = await session.get(Image, img0)
        assert img_other.home_collection_id is None
        # The converting user owns the new collection.
        assert await session.scalar(
            select(collection_owners.c.user_id).where(
                collection_owners.c.collection_id == coll.id
            )
        ) == instructor.id


async def test_convert_category_rejections(session_factory) -> None:
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        root = await _new_category(session)
        leaf = await _new_category(session, parent_id=root)
        parent_with_child = await _new_category(session, parent_id=root)
        await _new_category(session, parent_id=parent_with_child)
        holding_collections = await _new_category(session, parent_id=root)
        await _new_collection(
            session, instructor.id, category_id=holding_collections
        )
        await session.commit()

        for cat_id, fragment in (
            (root, "root-level"),
            (parent_with_child, "no sub-categories"),
            (holding_collections, "no collections"),
        ):
            with pytest.raises(HTTPException) as excinfo:
                await convert_category_to_collection_endpoint(
                    cat_id, instructor, session
                )
            assert excinfo.value.status_code == 422
            assert excinfo.value.detail["code"] == "category_not_convertible"
            assert fragment in excinfo.value.detail["message"]
        # The leaf with no images converts fine — empty collections are legal.
        out = await convert_category_to_collection_endpoint(
            leaf, instructor, session
        )
        assert out.id is not None


async def test_convert_category_student_access_preserved(session_factory) -> None:
    """A student in the restricting program keeps access after conversion;
    a student outside it still cannot open the images."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        prog = Program(name=_n("prog"))
        session.add(prog)
        student_in_id = await _new_user(session, "student")
        student_out_id = await _new_user(session, "student")
        await session.flush()
        await session.execute(
            user_programs.insert(),
            [{"user_id": student_in_id, "program_id": prog.id}],
        )
        parent = await _new_category(session)
        cat_id = await _new_category(session, parent_id=parent)
        img_id = await _new_image(session, category_id=cat_id)
        await session.execute(
            text(
                "INSERT INTO category_programs (category_id, program_id) "
                "VALUES (:cid, :pid)"
            ),
            {"cid": cat_id, "pid": prog.id},
        )
        await session.commit()

        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        assert await _student_can_open(session, student_in, img_id)
        assert not await _student_can_open(session, student_out, img_id)

        await convert_category_to_collection_endpoint(cat_id, instructor, session)
        await session.commit()

        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        assert await _student_can_open(session, student_in, img_id)
        assert not await _student_can_open(session, student_out, img_id)


# ---------------------------------------------------------------------------
# Convert collection to category (issue §4, decision 23)
# ---------------------------------------------------------------------------


async def test_convert_collection_to_category_moves_homed_in_member_order(
    session_factory,
) -> None:
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        prog = Program(name=_n("prog"))
        session.add(prog)
        await session.flush()
        parent = await _new_category(session)
        img_a = await _new_image(session)  # never a member — control
        # Build the collection explicitly so multi-slot rows are controlled.
        coll_id = await _new_collection(
            session,
            instructor.id,
            hidden=True,
            category_id=parent,
            sort_order=4,
        )
        await session.execute(
            collection_programs.insert(),
            [{"collection_id": coll_id, "program_id": prog.id}],
        )
        img1 = await _homed_image(session, coll_id, member_order=3)
        img2 = await _homed_image(session, coll_id, member_order=7)
        # A second slot for img1 (saved view) — first slot fixes order.
        session.add(
            CollectionImage(
                collection_id=coll_id,
                image_id=img1,
                sort_order=9,
                viewport_state={"x": 1},
                label="view label",
            )
        )
        await session.flush()
        coll = await _get_collection(session, coll_id)
        coll.cover_image_id = img2
        await session.commit()

        result = await convert_collection_to_category_endpoint(
            coll_id,
            ConvertToCategoryRequest(),
            instructor,
            session,
        )
        await session.commit()

        assert await session.get(Collection, coll_id) is None
        cat = await session.get(Category, result.category.id)
        assert cat.label == coll.name
        assert cat.parent_id == parent
        # Sole tile in a resequenced scope — index 0, not the sparse 4.
        assert cat.sort_order == 0
        assert cat.status == "hidden"
        assert [p.id for p in cat.programs] == [prog.id]
        assert (cat.metadata_ or {}).get("card_image_id") == img2
        # Homed images in member order with dense positions.
        rows = [
            (r[0], r[1])
            for r in (
                await session.execute(
                    select(Image.id, Image.sort_order)
                    .where(Image.category_id == cat.id)
                    .order_by(Image.sort_order)
                )
            ).all()
        ]
        assert [r[0] for r in rows] == [img1, img2]
        assert [r[1] for r in rows] == [0, 1]
        for image_id in (img1, img2):
            img = await session.get(Image, image_id)
            assert img.home_collection_id is None
        # Saved view/label rows died with the collection and were counted.
        assert result.discarded_saved_views == 1
        assert result.discarded_labels == 1
        assert result.dropped_members == []
        # No membership rows survive the collection.
        assert (
            await session.scalar(
                select(CollectionImage.id).where(
                    CollectionImage.collection_id == coll_id
                )
            )
            is None
        )
        # img_a untouched (never a member).
        img_other = await session.get(Image, img_a)
        assert img_other.home_collection_id is None


async def test_convert_collection_to_category_drops_linked_members(
    session_factory,
) -> None:
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, category_id=parent
        )
        homed_id = await _homed_image(session, coll_id, member_order=0)
        linked_id = await _new_image(session, category_id=parent)
        await _link(session, coll_id, linked_id, 1)
        await session.commit()

        # Preflight reports the drop before it happens.
        preflight = await convert_to_category_impact(coll_id, instructor, session)
        assert [m.image_id for m in preflight.linked_members] == [linked_id]
        assert preflight.linked_elsewhere == []

        result = await convert_collection_to_category_endpoint(
            coll_id,
            ConvertToCategoryRequest(),
            instructor,
            session,
        )
        await session.commit()

        assert [m.image_id for m in result.dropped_members] == [linked_id]
        linked_img = await session.get(Image, linked_id)
        # The linked image never moved — it lives where it lived.
        assert linked_img.category_id == parent
        assert linked_img.home_collection_id is None
        homed_img = await session.get(Image, homed_id)
        assert homed_img.category_id == result.category.id


async def test_convert_collection_rejections(session_factory) -> None:
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        synced = await _new_collection(
            session, instructor.id, type_="synchronized", category_id=parent
        )
        personal = await _new_collection(session, instructor.id)
        restricted_personal = await _new_collection(
            session, instructor.id, visibility="restricted"
        )
        prog = Program(name=_n("prog"))
        session.add(prog)
        await session.flush()
        await session.execute(
            collection_programs.insert(),
            [{"collection_id": restricted_personal, "program_id": prog.id}],
        )
        filed = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await session.commit()

        async def expect_422(coll_id: int, body, fragment: str) -> None:
            with pytest.raises(HTTPException) as excinfo:
                await convert_collection_to_category_endpoint(
                    coll_id, body, instructor, session
                )
            assert excinfo.value.status_code == 422
            assert excinfo.value.detail["code"] == "collection_not_convertible"
            assert fragment in excinfo.value.detail["message"]

        await expect_422(
            synced, ConvertToCategoryRequest(), "sequence"
        )
        await expect_422(
            personal, ConvertToCategoryRequest(), "parent_category_id"
        )
        await expect_422(
            restricted_personal,
            ConvertToCategoryRequest(parent_category_id=None),
            "root-level",
        )
        await expect_422(
            filed,
            ConvertToCategoryRequest(parent_category_id=parent + 99999),
            "must match",
        )
        await expect_422(
            personal,
            ConvertToCategoryRequest(parent_category_id=parent + 99998),
            "Invalid category ID",
        )


async def test_domains_cannot_convert_personal_to_category(session_factory, monkeypatch) -> None:
    monkeypatch.setattr(settings, "collection_domains_enabled", True)
    async with session_factory() as session:
        instructor = await _get_user(session, await _new_user(session, "instructor"))
        parent = await _new_category(session)
        coll_id = await _new_collection(session, instructor.id)
        await session.commit()
        with pytest.raises(HTTPException) as exc:
            await convert_collection_to_category_endpoint(
                coll_id, ConvertToCategoryRequest(parent_category_id=parent), instructor, session,
            )
        assert exc.value.status_code == 422
        assert (await session.get(Collection, coll_id)).category_id is None


async def test_convert_personal_collection_with_parent_succeeds(
    session_factory,
) -> None:
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        coll_id = await _new_collection(session, instructor.id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()

        result = await convert_collection_to_category_endpoint(
            coll_id,
            ConvertToCategoryRequest(parent_category_id=parent),
            instructor,
            session,
        )
        await session.commit()
        cat = await session.get(Category, result.category.id)
        assert cat.parent_id == parent
        img = await session.get(Image, img_id)
        assert img.category_id == cat.id
        assert img.home_collection_id is None


async def test_round_trip_category_collection_category(session_factory) -> None:
    """Category → collection → category preserves images, order and student
    access end to end."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        prog = Program(name=_n("prog"))
        session.add(prog)
        student_in_id = await _new_user(session, "student")
        student_out_id = await _new_user(session, "student")
        await session.flush()
        await session.execute(
            user_programs.insert(),
            [{"user_id": student_in_id, "program_id": prog.id}],
        )
        parent = await _new_category(session)
        cat_id = await _new_category(session, parent_id=parent, sort_order=2)
        img1 = await _new_image(session, category_id=cat_id, sort_order=0)
        img2 = await _new_image(session, category_id=cat_id, sort_order=1)
        await session.execute(
            text(
                "INSERT INTO category_programs (category_id, program_id) "
                "VALUES (:cid, :pid)"
            ),
            {"cid": cat_id, "pid": prog.id},
        )
        await session.commit()

        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        before = (
            await _student_can_open(session, student_in, img1),
            await _student_can_open(session, student_out, img1),
        )
        assert before == (True, False)

        coll_out = await convert_category_to_collection_endpoint(
            cat_id, instructor, session
        )
        await session.commit()
        mid = (
            await _student_can_open(session, student_in, img1),
            await _student_can_open(session, student_out, img1),
        )
        assert mid == before

        result = await convert_collection_to_category_endpoint(
            coll_out.id,
            ConvertToCategoryRequest(),
            instructor,
            session,
        )
        await session.commit()

        rows = [
            r[0]
            for r in (
                await session.execute(
                    select(Image.id)
                    .where(Image.category_id == result.category.id)
                    .order_by(Image.sort_order)
                )
            ).all()
        ]
        assert rows == [img1, img2]
        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        after = (
            await _student_can_open(session, student_in, img1),
            await _student_can_open(session, student_out, img1),
        )
        assert after == before


# ---------------------------------------------------------------------------
# Delete a category (issue §2, decision 24)
# ---------------------------------------------------------------------------


async def test_delete_category_409_with_collection_in_subtree(
    session_factory,
) -> None:
    """A collection anywhere in the subtree — filed directly or nested —
    blocks the delete and is named in the 409 and the preflight."""
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        root = await _new_category(session)
        child = await _new_category(session, parent_id=root)
        coll_id = await _new_collection(session, admin.id, category_id=child)
        coll_name = (await session.get(Collection, coll_id)).name
        await session.commit()

        impact = await category_delete_impact(root, admin, session)
        assert impact.collection_count == 1
        assert [c.id for c in impact.collections] == [coll_id]

        with pytest.raises(HTTPException) as excinfo:
            await delete_category(root, admin, False, session)
        assert excinfo.value.status_code == 409
        detail = excinfo.value.detail
        assert detail["code"] == "category_has_collections"
        assert [c["id"] for c in detail["collections"]] == [coll_id]
        assert detail["collections"][0]["name"] == coll_name


async def test_delete_category_succeeds_after_collection_removed(
    session_factory,
) -> None:
    """Once the blocking collection is gone (here: deleted, which bins its
    homed images), the subtree delete proceeds and its own images bin."""
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        root = await _new_category(session)
        child = await _new_category(session, parent_id=root)
        coll_id = await _new_collection(session, admin.id, category_id=child)
        homed_id = await _homed_image(session, coll_id)
        filed_img = await _new_image(session, category_id=child)
        await session.commit()

        await delete_collection(coll_id, admin, False, session)
        await session.commit()

        await delete_category(root, admin, False, session)
        await session.commit()
        assert await session.get(Category, root) is None
        assert await session.get(Category, child) is None
        # Both the collection's homed image and the filed image are binned.
        await _binned(session, homed_id)
        await _binned(session, filed_img)


async def test_category_delete_impact_counts_and_warnings(
    session_factory,
) -> None:
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        root = await _new_category(session)
        child = await _new_category(session, parent_id=root)
        img_id = await _new_image(session, category_id=child)
        # A linked-elsewhere warning: the filed image is linked from an
        # unfiled collection outside the subtree.
        elsewhere_id = await _new_collection(session, admin.id)
        await _link(session, elsewhere_id, img_id, 0)
        await session.commit()

        impact = await category_delete_impact(root, admin, session)
        assert impact.subcategory_count == 1
        assert impact.image_count == 1
        assert impact.collection_count == 0
        assert [e.image_id for e in impact.linked_elsewhere] == [img_id]


# ---------------------------------------------------------------------------
# Course ↔ personal conversion (issue §5, decisions 11/12)
# ---------------------------------------------------------------------------


async def test_unfile_holding_collection_lands_hidden(session_factory) -> None:
    """Unfiling is the course → personal conversion: the homed images go
    with the collection and it lands as Hidden, never Private."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        cat = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, category_id=cat
        )
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        version_before = (await _get_collection(session, coll_id)).version

        out = await move_collection(
            coll_id, CollectionMove(category_id=None, version=version_before),
            instructor, session,
        )
        await session.commit()

        coll = await _get_collection(session, coll_id)
        assert coll.category_id is None
        assert coll.hidden is True
        assert coll.visibility == "public"  # unchanged — never Private
        assert coll.version == version_before + 1
        assert out.hidden is True
        # The image never moved.
        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_id
        # Membership row intact.
        assert await session.scalar(
            select(CollectionImage.id).where(
                CollectionImage.collection_id == coll_id,
                CollectionImage.image_id == img_id,
            )
        ) is not None


async def test_unfile_link_only_collection_stays_visible(session_factory) -> None:
    """A collection holding no images converts freely — no Hidden landing."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        cat = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, category_id=cat
        )
        await session.commit()
        version_before = (await _get_collection(session, coll_id)).version

        await move_collection(
            coll_id, CollectionMove(category_id=None, version=version_before),
            instructor, session,
        )
        await session.commit()
        coll = await _get_collection(session, coll_id)
        assert coll.category_id is None
        assert coll.hidden is False


async def test_refile_keeps_hidden_and_images(session_factory) -> None:
    """Converting back re-files the collection; the hide is sticky and no
    image moves."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        cat = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, category_id=cat
        )
        img_id = await _homed_image(session, coll_id)
        await session.commit()

        v = (await _get_collection(session, coll_id)).version
        await move_collection(
            coll_id, CollectionMove(category_id=None, version=v),
            instructor, session,
        )
        await session.commit()
        v = (await _get_collection(session, coll_id)).version
        await move_collection(
            coll_id, CollectionMove(category_id=cat, version=v),
            instructor, session,
        )
        await session.commit()

        coll = await _get_collection(session, coll_id)
        assert coll.category_id == cat
        assert coll.hidden is True  # sticky — unhiding is a separate act
        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_id
        assert img.category_id is None


async def test_bulk_unfile_holding_collection_lands_hidden(
    session_factory,
) -> None:
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        cat = await _new_category(session)
        holding_id = await _new_collection(
            session, instructor.id, category_id=cat
        )
        await _homed_image(session, holding_id)
        linkonly_id = await _new_collection(
            session, instructor.id, category_id=cat
        )
        await session.commit()

        await bulk_update_collections(
            CollectionBulkUpdate(
                collection_ids=[holding_id, linkonly_id], category_id=None
            ),
            instructor,
            session,
        )
        await session.commit()

        assert (await _get_collection(session, holding_id)).hidden is True
        assert (await _get_collection(session, linkonly_id)).hidden is False


async def test_conversion_student_access_unchanged(session_factory) -> None:
    """A restricted course collection unfiles to hidden+restricted; student
    access is unchanged in both directions."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        prog = Program(name=_n("prog"))
        session.add(prog)
        student_in_id = await _new_user(session, "student")
        student_out_id = await _new_user(session, "student")
        await session.flush()
        await session.execute(
            user_programs.insert(),
            [{"user_id": student_in_id, "program_id": prog.id}],
        )
        cat = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, visibility="restricted", category_id=cat
        )
        await session.execute(
            collection_programs.insert(),
            [{"collection_id": coll_id, "program_id": prog.id}],
        )
        img_id = await _homed_image(session, coll_id)
        await session.commit()

        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        before = (
            await _student_can_open(session, student_in, img_id),
            await _student_can_open(session, student_out, img_id),
        )
        assert before == (True, False)

        v = (await _get_collection(session, coll_id)).version
        await move_collection(
            coll_id, CollectionMove(category_id=None, version=v),
            instructor, session,
        )
        await session.commit()

        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        after_unfile = (
            await _student_can_open(session, student_in, img_id),
            await _student_can_open(session, student_out, img_id),
        )
        # Hidden narrows further — nobody new gains access.
        assert after_unfile == (False, False)

        v = (await _get_collection(session, coll_id)).version
        await move_collection(
            coll_id, CollectionMove(category_id=cat, version=v),
            instructor, session,
        )
        await session.commit()
        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        after_refile = (
            await _student_can_open(session, student_in, img_id),
            await _student_can_open(session, student_out, img_id),
        )
        assert after_refile == (False, False)  # still hidden (sticky)
        assert not (after_refile[1] and not before[1])  # never widened


# ---------------------------------------------------------------------------
# Review-round regression tests
# ---------------------------------------------------------------------------


async def test_convert_collection_rejects_duplicate_sibling_label(
    session_factory,
) -> None:
    """A sibling category already carrying the collection's name blocks the
    conversion (category creation assumes unique sibling labels); the
    collection and its members stay intact."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, category_id=parent
        )
        img_id = await _homed_image(session, coll_id)
        coll_name = (await _get_collection(session, coll_id)).name
        # Sibling category with the same label under the same parent.
        session.add(
            Category(label=coll_name, parent_id=parent, sort_order=0, metadata_={})
        )
        await session.commit()

        with pytest.raises(HTTPException) as exc:
            await convert_collection_to_category_endpoint(
                coll_id, ConvertToCategoryRequest(), instructor, session
            )
        assert exc.value.status_code == 422
        assert exc.value.detail["code"] == "collection_not_convertible"
        await session.rollback()

        assert await session.scalar(
            select(Collection.id).where(Collection.id == coll_id)
        ) == coll_id
        assert await session.scalar(
            select(Image.home_collection_id).where(Image.id == img_id)
        ) == coll_id


async def test_convert_collection_rejects_student_coowner(session_factory) -> None:
    """Hidden/Restricted collections with a student or staff co-owner cannot
    convert — categories have no owner exception, so the co-owner would be
    locked out. Public collections convert fine either way."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        student_id = await _new_user(session, "student")
        parent = await _new_category(session)
        hidden_id = await _new_collection(
            session, instructor.id, hidden=True, category_id=parent
        )
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": hidden_id, "user_id": student_id}],
        )
        public_id = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": public_id, "user_id": student_id}],
        )
        await session.commit()

        with pytest.raises(HTTPException) as exc:
            await convert_collection_to_category_endpoint(
                hidden_id, ConvertToCategoryRequest(), instructor, session
            )
        assert exc.value.status_code == 422
        assert exc.value.detail["code"] == "collection_not_convertible"
        assert "owner" in exc.value.detail["message"].lower()
        await session.rollback()

        # Public co-owned collections convert — the owner exception is
        # irrelevant when everyone passes the gate anyway. (The rollback
        # expired every instance — reload the caller before reuse.)
        await session.refresh(instructor)
        out = await convert_collection_to_category_endpoint(
            public_id, ConvertToCategoryRequest(), instructor, session
        )
        await session.commit()
        assert await session.get(Collection, public_id) is None
        assert await session.get(Category, out.category.id) is not None


async def test_convert_category_blocked_by_inflight_upload(session_factory) -> None:
    """A pending/processing upload or import naming the category blocks the
    conversion — the category's deletion would SET NULL the write's
    destination and publish at the unrestricted Browse root."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        leaf = await _new_category(session, parent_id=parent)
        pending = SourceImage(
            original_filename=_n("upload") + ".tif",
            stored_path=f"/tmp/{_n('stored')}",
            status="pending",
            category_id=leaf,
        )
        session.add(pending)
        await session.commit()

        with pytest.raises(HTTPException) as exc:
            await convert_category_to_collection_endpoint(leaf, instructor, session)
        assert exc.value.status_code == 422
        assert exc.value.detail["code"] == "category_not_convertible"
        await session.rollback()
        # The category survives.
        assert await session.get(Category, leaf) is not None

        # Terminal writes do not block. The rollback expired every instance
        # — reload the caller before reuse.
        pending.status = "completed"
        await session.commit()
        await session.refresh(instructor)
        out = await convert_category_to_collection_endpoint(leaf, instructor, session)
        await session.commit()
        assert await session.get(Category, leaf) is None
        assert out.name == (await _get_collection(session, out.id)).name


async def test_convert_preflight_omits_binned_members(session_factory) -> None:
    """A binned linked member is never named in the preflight or the
    conversion report — recycled image identities are admin-only bin data."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        admin = await _get_user(session, await _new_user(session, "admin"))
        parent = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, category_id=parent
        )
        homed_id = await _homed_image(session, coll_id, member_order=0)
        linked_id = await _new_image(session, category_id=parent)
        await _link(session, coll_id, linked_id, 1)
        await session.commit()

        # Bin the linked member first.
        await delete_image(linked_id, admin, False, session)
        await session.commit()

        preflight = await convert_to_category_impact(coll_id, instructor, session)
        assert preflight.linked_members == []

        result = await convert_collection_to_category_endpoint(
            coll_id, ConvertToCategoryRequest(), instructor, session
        )
        await session.commit()
        assert result.dropped_members == []
        img = await session.get(Image, homed_id)
        assert img.category_id == result.category.id


async def test_convert_category_preserves_tied_position(session_factory) -> None:
    """With sibling tiles tied at sort_order 0, the replacement collection
    keeps the converted category's exact Browse index (tie-breaks by entity
    type then id would otherwise move it behind the remaining category)."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        first = await _new_category(session, parent_id=parent)  # sort_order 0
        second = await _new_category(session, parent_id=parent)  # sort_order 0
        control_coll = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await session.commit()
        # Canonical Browse order before conversion: first, second, then
        # the control collection (categories tie-break before collections).
        before = await load_scope_tiles(session, parent)
        before_keys = [(t.type, t.id) for t in before]
        assert before_keys == [
            ("category", first),
            ("category", second),
            ("collection", control_coll),
        ]

        out = await convert_category_to_collection_endpoint(first, instructor, session)
        await session.commit()

        after = await load_scope_tiles(session, parent)
        after_keys = [(t.type, t.id) for t in after]
        expected = [
            ("collection", out.id) if key == ("category", first) else key
            for key in before_keys
        ]
        assert after_keys == expected
        # Positions are contiguous and unique afterwards.
        positions = [t.sort_order for t in after]
        assert positions == list(range(len(positions)))


async def test_convert_collection_preserves_tied_position(session_factory) -> None:
    """The reverse direction substitutes the new category exactly where the
    collection tile sat."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        sibling_cat = await _new_category(session, parent_id=parent)
        coll_id = await _new_collection(
            session, instructor.id, category_id=parent  # sort_order 0
        )
        await _homed_image(session, coll_id)
        await session.commit()
        before = await load_scope_tiles(session, parent)
        before_keys = [(t.type, t.id) for t in before]
        # Categories sort before collections at a tie.
        assert before_keys.index(("category", sibling_cat)) < before_keys.index(
            ("collection", coll_id)
        )

        result = await convert_collection_to_category_endpoint(
            coll_id, ConvertToCategoryRequest(), instructor, session
        )
        await session.commit()

        after = await load_scope_tiles(session, parent)
        after_keys = [(t.type, t.id) for t in after]
        expected = [
            ("category", result.category.id)
            if key == ("collection", coll_id)
            else key
            for key in before_keys
        ]
        assert after_keys == expected
        positions = [t.sort_order for t in after]
        assert positions == list(range(len(positions)))


async def test_convert_personal_collection_appends_at_end(session_factory) -> None:
    """A personal collection has no tile to substitute — the new category
    lands at the end of the target scope."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        existing = await _new_category(session, parent_id=parent)
        coll_id = await _new_collection(session, instructor.id)  # unfiled
        await _homed_image(session, coll_id)
        await session.commit()

        result = await convert_collection_to_category_endpoint(
            coll_id,
            ConvertToCategoryRequest(parent_category_id=parent),
            instructor,
            session,
        )
        await session.commit()

        tiles = await load_scope_tiles(session, parent)
        keys = [(t.type, t.id) for t in tiles]
        assert keys.index(("category", existing)) < keys.index(
            ("category", result.category.id)
        )


async def test_convert_result_carries_slot_thumbs(session_factory) -> None:
    """Discarded membership rows hand their rendered thumbnails to the
    endpoint for post-commit cleanup (otherwise the files orphan)."""
    convert_collection_to_category = conversions_mod.convert_collection_to_category

    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, category_id=parent
        )
        img_id = await _homed_image(session, coll_id, member_order=0)
        session.add(
            CollectionImage(
                collection_id=coll_id,
                image_id=img_id,
                sort_order=1,
                viewport_state={"x": 1},
                thumb="/collection-slots/fake-slot-thumb.jpeg",
            )
        )
        await session.commit()
        coll = await _get_collection(session, coll_id)

        result = await convert_collection_to_category(
            session, coll, instructor, parent_given=False, parent_category_id=None
        )
        await session.commit()
        assert "/collection-slots/fake-slot-thumb.jpeg" in result.slot_thumbs


async def test_category_conversion_requires_collections_flag(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The category-side conversion endpoint still 404s while
    ``collections_enabled`` is off; nothing is mutated."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        leaf = await _new_category(session, parent_id=parent)
        coll_id = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await session.commit()

        monkeypatch.setattr(settings, "collections_enabled", False)
        with pytest.raises(HTTPException) as exc:
            await convert_category_to_collection_endpoint(leaf, instructor, session)
        assert exc.value.status_code == 404

        await session.rollback()
        assert await session.get(Category, leaf) is not None
        assert await session.get(Collection, coll_id) is not None


async def test_convert_collection_allows_staff_coowner(session_factory) -> None:
    """Staff read Hidden/Restricted items without ownership on both
    representations, so a staff co-owner loses nothing — conversion proceeds.
    Only student co-owners block."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        staff_id = await _new_user(session, "staff")
        parent = await _new_category(session)
        coll_id = await _new_collection(
            session, instructor.id, hidden=True, category_id=parent
        )
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": coll_id, "user_id": staff_id}],
        )
        await session.commit()

        result = await convert_collection_to_category_endpoint(
            coll_id, ConvertToCategoryRequest(), instructor, session
        )
        await session.commit()
        assert await session.get(Collection, coll_id) is None
        assert await session.get(Category, result.category.id) is not None


async def test_convert_personal_to_root_locks_root_scope(session_factory) -> None:
    """A personal collection converting to a root-level category rewrites
    root tiles — the root scope revision must be locked and bumped even
    though the unfiled collection contributes no source scope."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        coll_id = await _new_collection(session, instructor.id)  # unfiled
        await _homed_image(session, coll_id)
        await session.commit()

        def _rev(session, scope_key):
            return session.scalar(
                select(TileOrderRevision.revision).where(
                    TileOrderRevision.scope_key == scope_key
                )
            )

        root_before = await _rev(session, 0)
        browse_before = await session.scalar(
            select(BrowseState.revision).where(BrowseState.id == 1)
        )

        result = await convert_collection_to_category_endpoint(
            coll_id,
            ConvertToCategoryRequest(parent_category_id=None),
            instructor,
            session,
        )
        await session.commit()

        root_after = await _rev(session, 0)
        browse_after = await session.scalar(
            select(BrowseState.revision).where(BrowseState.id == 1)
        )
        assert root_after is not None
        assert root_after > (root_before or 0)
        assert browse_after > (browse_before or 0)
        cat = await session.get(Category, result.category.id)
        assert cat.parent_id is None


# ---------------------------------------------------------------------------
# One-category duplicates report + absorb (issue §12, decision 15)
# ---------------------------------------------------------------------------


async def test_duplicates_report_classification(session_factory) -> None:
    """Exact copies, each disqualifying difference, and the absent cases."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)

        # 1. Exact copy: identical live image sets, leaf category, no
        # filed collections, parented.
        cat_exact = await _new_category(session, parent_id=parent)
        img_e1 = await _new_image(session, category_id=cat_exact)
        img_e2 = await _new_image(session, category_id=cat_exact)
        coll_exact = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_exact, img_e1, 0)
        await _link(session, coll_exact, img_e2, 1)
        # A second slot of the same image does not break exactness.
        await _link(session, coll_exact, img_e1, 2)

        # 2. Subset: the category has an image the collection lacks.
        cat_sub = await _new_category(session, parent_id=parent)
        img_s1 = await _new_image(session, category_id=cat_sub)
        await _new_image(session, category_id=cat_sub)  # never a member
        coll_sub = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_sub, img_s1, 0)

        # 3. Category with a sub-category.
        cat_kids = await _new_category(session, parent_id=parent)
        await _new_category(session, parent_id=cat_kids)
        img_k = await _new_image(session, category_id=cat_kids)
        coll_kids = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_kids, img_k, 0)

        # 4. Category holding a collection.
        cat_holds = await _new_category(session, parent_id=parent)
        img_h = await _new_image(session, category_id=cat_holds)
        coll_holds = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_holds, img_h, 0)
        await _new_collection(session, instructor.id, category_id=cat_holds)

        # 5. Root-level category: no parent to re-file into.
        cat_root = await _new_category(session)
        img_r = await _new_image(session, category_id=cat_root)
        coll_root = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_root, img_r, 0)

        # Absent: cross-category collection (members homed in two
        # categories).
        coll_cross = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_cross, img_e1, 0)
        await _link(session, coll_cross, img_s1, 1)

        # Absent: all of a category's images plus one homed in the
        # collection itself — a "superset" is cross-home, so it can never
        # appear as a one-category candidate.
        coll_super = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_super, img_e1, 0)
        await _link(session, coll_super, img_e2, 1)
        await _homed_image(session, coll_super, member_order=2)

        # Absent: a personal (unfiled) collection duplicating exactly.
        coll_personal = await _new_collection(session, instructor.id)
        await _link(session, coll_personal, img_r, 0)

        # Absent: a synchronized collection duplicating exactly.
        coll_sync = await _new_collection(
            session, instructor.id, type_="synchronized", category_id=parent
        )
        await _link(session, coll_sync, img_r, 0)

        # Absent: a memberless collection has no home category at all.
        await _new_collection(session, instructor.id, category_id=parent)
        await session.commit()

        rows = await collection_duplicates_report(instructor, session)
        mine = {r.collection.id: r for r in rows if r.collection.id in {
            coll_exact, coll_sub, coll_kids, coll_holds, coll_root,
            coll_cross, coll_super, coll_personal, coll_sync,
        }}

        exact = mine[coll_exact]
        assert exact.exact_copy is True
        assert exact.member_count == 2  # distinct images, not slots
        assert exact.category_image_count == 2
        assert exact.extra_in_category == 0
        assert exact.category.id == cat_exact
        assert exact.collection.category_id == parent

        subset = mine[coll_sub]
        assert subset.exact_copy is False
        assert subset.extra_in_category == 1

        kids = mine[coll_kids]
        assert kids.exact_copy is False
        assert kids.subcategory_count == 1

        holds = mine[coll_holds]
        assert holds.exact_copy is False
        assert holds.category_collection_count == 1

        rootless = mine[coll_root]
        assert rootless.exact_copy is False
        assert rootless.category.parent_id is None

        for absent in (coll_cross, coll_super, coll_personal, coll_sync):
            assert absent not in mine


async def test_absorb_category_preserves_access_and_member_state(
    session_factory,
) -> None:
    """Order, saved views, labels, restrictions and student access survive;
    the collection re-files where the category sat."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        prog = Program(name=_n("prog"))
        session.add(prog)
        student_in_id = await _new_user(session, "student")
        student_out_id = await _new_user(session, "student")
        await session.flush()
        await session.execute(
            user_programs.insert(),
            [{"user_id": student_in_id, "program_id": prog.id}],
        )
        parent = await _new_category(session)
        sibling_cat = await _new_category(session, parent_id=parent, sort_order=0)
        cat_id = await _new_category(session, parent_id=parent, sort_order=1)
        img1 = await _new_image(session, category_id=cat_id, sort_order=0)
        img2 = await _new_image(session, category_id=cat_id, sort_order=1)
        # Filed beside the category — the refile gate requires it so the
        # absorb can never widen the tile's audience.
        coll_id = await _new_collection(session, instructor.id, category_id=parent)
        await _link(session, coll_id, img1, 3)
        await _link(session, coll_id, img2, 7)
        session.add(
            CollectionImage(
                collection_id=coll_id,
                image_id=img1,
                sort_order=9,
                viewport_state={"x": 1},
                label="view label",
            )
        )
        await session.execute(
            text(
                "INSERT INTO category_programs (category_id, program_id) "
                "VALUES (:cid, :pid)"
            ),
            {"cid": cat_id, "pid": prog.id},
        )
        await session.commit()

        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        before = {
            img: (
                await _student_can_open(session, student_in, img),
                await _student_can_open(session, student_out, img),
            )
            for img in (img1, img2)
        }
        assert before == {img1: (True, False), img2: (True, False)}

        out = await absorb_category_endpoint(
            coll_id,
            AbsorbCategoryRequest(category_id=cat_id),
            instructor,
            session,
        )
        await session.commit()
        assert out.id == coll_id

        assert await session.get(Category, cat_id) is None
        coll = await _get_collection(session, coll_id)
        assert coll.category_id == parent  # re-filed where the category sat
        assert coll.visibility == "restricted"  # adopted from the category
        assert coll.hidden is False
        coll_prog_ids = set(
            (
                await session.execute(
                    select(collection_programs.c.program_id).where(
                        collection_programs.c.collection_id == coll_id
                    )
                )
            ).scalars()
        )
        assert coll_prog_ids == {prog.id}

        # Images re-homed; every membership row — order, saved view, label —
        # untouched.
        for img_id, order in ((img1, 3), (img2, 7)):
            img = await session.get(Image, img_id)
            assert img is not None
            assert img.category_id is None
            assert img.home_collection_id == coll_id
            assert await session.scalar(
                select(CollectionImage.id).where(
                    CollectionImage.collection_id == coll_id,
                    CollectionImage.image_id == img_id,
                    CollectionImage.sort_order == order,
                )
            ) is not None
        saved_row = (
            await session.execute(
                select(CollectionImage).where(
                    CollectionImage.collection_id == coll_id,
                    CollectionImage.image_id == img1,
                    CollectionImage.sort_order == 9,
                )
            )
        ).scalars().one()
        assert saved_row.viewport_state == {"x": 1}
        assert saved_row.label == "view label"

        # Effective student access is exactly preserved.
        student_in = await _get_user(session, student_in_id)
        student_out = await _get_user(session, student_out_id)
        for img in (img1, img2):
            assert await _student_can_open(session, student_in, img)
            assert not await _student_can_open(session, student_out, img)

        # The collection tile sits where the category tile sat — the
        # substitution drops its own earlier entry in the same scope.
        tiles = await load_scope_tiles(session, parent)
        assert [(t.type, t.id) for t in tiles] == [
            ("category", sibling_cat),
            ("collection", coll_id),
        ]


async def test_absorb_category_carries_hidden_narrowing(session_factory) -> None:
    """Hidden state follows the category when carrying it narrows — a
    visible collection absorbing a hidden category hides. The reverse
    (unhiding) widens the tile's audience, so the scope gate rejects it."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)

        hidden_cat = await _new_category(
            session, parent_id=parent, status="hidden"
        )
        img_h = await _new_image(session, category_id=hidden_cat)
        coll_visible = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_visible, img_h, 0)

        active_cat = await _new_category(session, parent_id=parent)
        img_a = await _new_image(session, category_id=active_cat)
        coll_hidden = await _new_collection(
            session, instructor.id, category_id=parent, hidden=True
        )
        await _link(session, coll_hidden, img_a, 0)

        # Already identical gates carry fine — a hidden collection whose
        # category is also hidden keeps both.
        twin_hidden_cat = await _new_category(
            session, parent_id=parent, status="hidden"
        )
        img_t = await _new_image(session, category_id=twin_hidden_cat)
        coll_twin_hidden = await _new_collection(
            session, instructor.id, category_id=parent, hidden=True
        )
        await _link(session, coll_twin_hidden, img_t, 0)
        await session.commit()

        await absorb_category_endpoint(
            coll_visible,
            AbsorbCategoryRequest(category_id=hidden_cat),
            instructor,
            session,
        )
        await absorb_category_endpoint(
            coll_twin_hidden,
            AbsorbCategoryRequest(category_id=twin_hidden_cat),
            instructor,
            session,
        )
        with pytest.raises(HTTPException) as excinfo:
            await absorb_category_endpoint(
                coll_hidden,
                AbsorbCategoryRequest(category_id=active_cat),
                instructor,
                session,
            )
        assert excinfo.value.status_code == 422
        assert "audience" in excinfo.value.detail["message"]
        await session.commit()

        assert (await _get_collection(session, coll_visible)).hidden is True
        assert (await _get_collection(session, coll_twin_hidden)).hidden is True
        assert (await _get_collection(session, coll_hidden)).hidden is True


async def test_absorb_category_cover_pin(session_factory) -> None:
    """The category's cover pin is adopted only when the collection has
    no cover of its own."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)

        cat_pin = await _new_category(session, parent_id=parent)
        img_p1 = await _new_image(session, category_id=cat_pin)
        img_p2 = await _new_image(session, category_id=cat_pin)
        cat = await session.get(Category, cat_pin)
        assert cat is not None
        cat.metadata_ = {"card_image_id": img_p2}
        coll_no_cover = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_no_cover, img_p1, 0)
        await _link(session, coll_no_cover, img_p2, 1)

        cat_own = await _new_category(session, parent_id=parent)
        img_o1 = await _new_image(session, category_id=cat_own)
        cat2 = await session.get(Category, cat_own)
        assert cat2 is not None
        cat2.metadata_ = {"card_image_id": img_o1}
        coll_own_cover = await _new_collection(
            session, instructor.id, category_id=parent, cover_image_id=img_o1
        )
        await _link(session, coll_own_cover, img_o1, 0)
        await session.commit()

        await absorb_category_endpoint(
            coll_no_cover,
            AbsorbCategoryRequest(category_id=cat_pin),
            instructor,
            session,
        )
        await absorb_category_endpoint(
            coll_own_cover,
            AbsorbCategoryRequest(category_id=cat_own),
            instructor,
            session,
        )
        await session.commit()

        assert (
            await _get_collection(session, coll_no_cover)
        ).cover_image_id == img_p2
        assert (
            await _get_collection(session, coll_own_cover)
        ).cover_image_id == img_o1


async def test_absorb_category_rejections(session_factory) -> None:
    """Every non-exact shape is a 422 ``collection_not_exact_copy``."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)

        async def expect_422(
            coll_id: int, cat_id: int, fragment: str
        ) -> None:
            with pytest.raises(HTTPException) as excinfo:
                await absorb_category_endpoint(
                    coll_id,
                    AbsorbCategoryRequest(category_id=cat_id),
                    instructor,
                    session,
                )
            assert excinfo.value.status_code == 422
            assert (
                excinfo.value.detail["code"] == "collection_not_exact_copy"
            )
            assert fragment in excinfo.value.detail["message"]

        # Synchronized collections cannot hold images as a home-absorbing
        # sequence does.
        cat_sync = await _new_category(session, parent_id=parent)
        img_sy = await _new_image(session, category_id=cat_sync)
        coll_sync = await _new_collection(
            session, instructor.id, type_="synchronized", category_id=parent
        )
        await _link(session, coll_sync, img_sy, 0)
        await session.commit()
        await expect_422(coll_sync, cat_sync, "Only sequence collections")

        # Personal (unfiled) collections have no course surface.
        cat_pers = await _new_category(session, parent_id=parent)
        img_pe = await _new_image(session, category_id=cat_pers)
        coll_pers = await _new_collection(session, instructor.id)
        await _link(session, coll_pers, img_pe, 0)
        await session.commit()
        await expect_422(coll_pers, cat_pers, "course collection")

        # Set mismatch: the category has an extra image.
        cat_sub = await _new_category(session, parent_id=parent)
        img_su = await _new_image(session, category_id=cat_sub)
        await _new_image(session, category_id=cat_sub)
        coll_sub = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_sub, img_su, 0)
        await session.commit()
        await expect_422(coll_sub, cat_sub, "differ")

        # Sub-categories.
        cat_kids = await _new_category(session, parent_id=parent)
        await _new_category(session, parent_id=cat_kids)
        img_ki = await _new_image(session, category_id=cat_kids)
        coll_kids = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_kids, img_ki, 0)
        await session.commit()
        await expect_422(coll_kids, cat_kids, "sub-categories")

        # A collection filed in the category.
        cat_holds = await _new_category(session, parent_id=parent)
        img_ho = await _new_image(session, category_id=cat_holds)
        coll_holds = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_holds, img_ho, 0)
        await _new_collection(session, instructor.id, category_id=cat_holds)
        await session.commit()
        await expect_422(coll_holds, cat_holds, "holds a collection")

        # Root-level category.
        cat_root = await _new_category(session)
        img_ro = await _new_image(session, category_id=cat_root)
        coll_root = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_root, img_ro, 0)
        await session.commit()
        await expect_422(coll_root, cat_root, "root-level")

        # In-flight write into the category.
        cat_busy = await _new_category(session, parent_id=parent)
        img_bu = await _new_image(session, category_id=cat_busy)
        coll_busy = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_busy, img_bu, 0)
        session.add(
            SourceImage(
                original_filename=f"{_n('src')}.tif",
                stored_path=f"/tmp/{_n('src')}.tif",
                status="pending",
                category_id=cat_busy,
            )
        )
        await session.commit()
        await expect_422(coll_busy, cat_busy, "still writing")

        # The members are homed elsewhere — the named category is not
        # their home.
        cat_other = await _new_category(session, parent_id=parent)
        cat_real = await _new_category(session, parent_id=parent)
        img_re = await _new_image(session, category_id=cat_real)
        coll_real = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_real, img_re, 0)
        await session.commit()
        await expect_422(coll_real, cat_other, "differ")

        # Nothing to absorb: the collection has no live members.
        cat_empty = await _new_category(session, parent_id=parent)
        coll_empty = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await session.commit()
        await expect_422(coll_empty, cat_empty, "no live images")

        # A category nobody duplicates is a 404.
        with pytest.raises(HTTPException) as excinfo:
            await absorb_category_endpoint(
                coll_real,
                AbsorbCategoryRequest(category_id=99999999),
                instructor,
                session,
            )
        assert excinfo.value.status_code == 404


async def test_absorb_rechecks_active_steward_before_moving_originals(
    session_factory, monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "collection_domains_enabled", True)
    async with session_factory() as session:
        admin = await _get_user(session, await _new_user(session, "admin"))
        owner = await _get_user(session, await _new_user(session, "instructor"))
        parent = await _new_category(session)
        category = await _new_category(session, parent_id=parent)
        image_id = await _new_image(session, category_id=category)
        coll_id = await _new_collection(session, owner.id, category_id=parent)
        await _link(session, coll_id, image_id, 0)
        await session.commit()
        assert any(
            r.collection_id == coll_id and r.exact_copy
            for r in await conversions_mod.duplicates_report(session)
        )
        async with session_factory() as other:
            (await _get_user(other, owner.id)).active = False
            await other.commit()
        with pytest.raises(HTTPException) as exc:
            await absorb_category_endpoint(
                coll_id, AbsorbCategoryRequest(category_id=category), admin, session,
            )
        assert exc.value.status_code == 422
        await session.rollback()
        assert await session.get(Category, category) is not None
        image = await session.get(Image, image_id)
        assert image.category_id == category and image.home_collection_id is None
        assert not any(
            r.collection_id == coll_id and r.exact_copy
            for r in await conversions_mod.duplicates_report(session)
        )


async def test_absorb_category_widening_guards(session_factory) -> None:
    """Non-widening guards: filing must be beside the category, user
    owners must all be curators, and the collection's own gate must be
    open or identical to the category's."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        student_id = await _new_user(session, "student")
        prog = Program(name=_n("prog"))
        session.add(prog)
        parent = await _new_category(session)
        elsewhere = await _new_category(session)

        async def exact_pair(**coll_kwargs) -> tuple[int, int]:
            cat_id = await _new_category(session, parent_id=parent)
            img_id = await _new_image(session, category_id=cat_id)
            coll_id = await _new_collection(
                session, instructor.id, category_id=parent, **coll_kwargs
            )
            await _link(session, coll_id, img_id, 0)
            await session.commit()
            return coll_id, cat_id

        async def expect_422(coll_id: int, cat_id: int, fragment: str) -> None:
            with pytest.raises(HTTPException) as excinfo:
                await absorb_category_endpoint(
                    coll_id,
                    AbsorbCategoryRequest(category_id=cat_id),
                    instructor,
                    session,
                )
            assert excinfo.value.status_code == 422
            assert fragment in excinfo.value.detail["message"]

        # Filed outside the category's parent — the refile could widen.
        cat_far = await _new_category(session, parent_id=parent)
        img_far = await _new_image(session, category_id=cat_far)
        coll_far = await _new_collection(
            session, instructor.id, category_id=elsewhere
        )
        await _link(session, coll_far, img_far, 0)
        await session.commit()
        await expect_422(coll_far, cat_far, "beside the category")

        # A student co-owner would gain bin authority over course images
        # (and owner-bypass of a carried Hidden/Restricted gate).
        coll_owned, cat_owned = await exact_pair()
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": coll_owned, "user_id": student_id}],
        )
        await session.commit()
        await expect_422(coll_owned, cat_owned, "student or staff owners")

        # An own gate narrower than the category's would widen on carry.
        coll_restr, cat_restr = await exact_pair()
        await session.execute(
            collection_programs.insert(),
            [{"collection_id": coll_restr, "program_id": prog.id}],
        )
        await session.commit()
        await expect_422(coll_restr, cat_restr, "audience")

        # An own gate identical to the category's carries fine (no-op).
        coll_same, cat_same = await exact_pair()
        await session.execute(
            collection_programs.insert(),
            [{"collection_id": coll_same, "program_id": prog.id}],
        )
        await session.execute(
            text(
                "INSERT INTO category_programs (category_id, program_id) "
                "VALUES (:cid, :pid)"
            ),
            {"cid": cat_same, "pid": prog.id},
        )
        await session.commit()
        out = await absorb_category_endpoint(
            coll_same,
            AbsorbCategoryRequest(category_id=cat_same),
            instructor,
            session,
        )
        await session.commit()
        assert out.id == coll_same
        assert await session.get(Category, cat_same) is None


async def test_absorb_category_member_drift_conflict(
    session_factory, monkeypatch
) -> None:
    """A member removal committed after the exactness reads is caught by
    the closing drift check — the absorb answers 409 rather than re-home
    an image the collection no longer lists."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        cat_id = await _new_category(session, parent_id=parent)
        img1 = await _new_image(session, category_id=cat_id)
        img2 = await _new_image(session, category_id=cat_id)
        coll_id = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_id, img1, 0)
        await _link(session, coll_id, img2, 1)
        await session.commit()

    async with session_factory() as session:
        instructor2 = await _get_user(session, instructor.id)
        drifted = False
        real_execute = session.execute

        async def spy_execute(statement, *args, **kwargs):
            result = await real_execute(statement, *args, **kwargs)
            # Fire right after the exactness member read completes — the
            # exact window the closing drift check guards, before any
            # write lock is held: simulate the concurrent owner edit
            # (member removal + version bump) in a separate transaction.
            nonlocal drifted
            if not drifted and "collection_images" in str(statement).lower():
                drifted = True
                async with session_factory() as other:
                    await other.execute(
                        text(
                            "DELETE FROM collection_images "
                            "WHERE collection_id = :cid AND image_id = :iid"
                        ),
                        {"cid": coll_id, "iid": img2},
                    )
                    await other.execute(
                        text(
                            "UPDATE collections SET version = version + 1 "
                            "WHERE id = :cid"
                        ),
                        {"cid": coll_id},
                    )
                    await other.commit()
            return result

        monkeypatch.setattr(session, "execute", spy_execute)
        with pytest.raises(HTTPException) as excinfo:
            await absorb_category_endpoint(
                coll_id,
                AbsorbCategoryRequest(category_id=cat_id),
                instructor2,
                session,
            )
        assert excinfo.value.status_code == 409
        assert drifted
        await session.rollback()

    # Nothing moved: the category, both images and both memberships are
    # untouched.
    async with session_factory() as session:
        assert await session.get(Category, cat_id) is not None
        img2_row = await session.get(Image, img2)
        assert img2_row is not None
        assert img2_row.category_id == cat_id
        assert img2_row.home_collection_id is None


async def test_absorb_locks_folder_revision_before_category(
    session_factory, monkeypatch
) -> None:
    """Lock-ordering guard: absorb must take the folder revision before
    the category row — the reverse order deadlocks against a concurrent
    tile reorder (which takes the revision first)."""
    async with session_factory() as session:
        instructor = await _get_user(
            session, await _new_user(session, "instructor")
        )
        parent = await _new_category(session)
        cat_id = await _new_category(session, parent_id=parent)
        img_id = await _new_image(session, category_id=cat_id)
        coll_id = await _new_collection(
            session, instructor.id, category_id=parent
        )
        await _link(session, coll_id, img_id, 0)
        await session.commit()

        order: list[str] = []
        real_bump = conversions_mod.bump_scopes

        async def spy_bump(db, keys):
            order.append("revision")
            return await real_bump(db, keys)

        monkeypatch.setattr(conversions_mod, "bump_scopes", spy_bump)
        real_get = AsyncSession.get

        async def spy_get(self, entity, ident, **kwargs):
            if entity is Category and kwargs.get("with_for_update"):
                order.append("category")
            return await real_get(self, entity, ident, **kwargs)

        monkeypatch.setattr(AsyncSession, "get", spy_get)

        out = await absorb_category_endpoint(
            coll_id,
            AbsorbCategoryRequest(category_id=cat_id),
            instructor,
            session,
        )
        await session.commit()
        assert out.id == coll_id
        assert order == ["revision", "category"]
