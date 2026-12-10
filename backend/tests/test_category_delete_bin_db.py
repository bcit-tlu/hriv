"""PostgreSQL-backed tests for category delete → recycle bin (#2088).

Covers the issue's test plan: with the flag on, deleting a category bins
every live image in its subtree in the same transaction (full-path labels,
no new root images for any role), collections become unfiled, the preflight
read reports sub-category/image/collection counts, and a binned image whose
original category is gone restores only with an explicit destination. With
the flag off the legacy reparent-to-root behavior is unchanged. Gated on
``TEST_DATABASE_URL`` like ``test_recycle_bin_api_db.py``.
"""

import asyncio
import os
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.database import settings
from app.models import (
    Category,
    Collection,
    CollectionImage,
    Image,
    TileOrderRevision,
    User,
    collection_owners,
)
from app.recycle_bin import CATEGORY_PATH_SEPARATOR, ORIGINAL_CATEGORY_MISSING
from app.routers.categories import category_delete_impact, delete_category
from app.routers.recycle_bin import list_recycle_bin_images, restore_recycle_bin_images
from app.schemas import RecycleBinRestoreRequest

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)


@pytest.fixture
def bin_enabled(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(settings, "recycle_bin_enabled", True)


@pytest.fixture
async def session_factory():
    engine = create_async_engine(DB_URL)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        async with factory() as session:
            await session.execute(
                delete(Collection).where(Collection.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(delete(User).where(User.name.like(f"{TEST_PREFIX}%")))
            await session.execute(delete(Image).where(Image.name.like(f"{TEST_PREFIX}%")))
            await session.execute(
                delete(Category).where(Category.label.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(TileOrderRevision).where(
                    TileOrderRevision.scope_key.notin_(select(Category.id))
                )
            )
            await session.commit()
        await engine.dispose()


async def _new_user(session: AsyncSession, role: str, suffix: str) -> User:
    user = User(
        name=f"{TEST_PREFIX}{role}-{suffix}",
        email=f"{TEST_PREFIX}{role}-{suffix}@example.test",
        role=role,
    )
    session.add(user)
    await session.flush()
    return user


def _image(name: str, category_id: int, sort_order: int) -> Image:
    return Image(
        name=name,
        thumb="/api/tiles/0/thumbnail.jpeg",
        tile_sources="/api/tiles/0/image.dzi",
        category_id=category_id,
        active=True,
        sort_order=sort_order,
        metadata_={},
    )


async def _seed_tree(session: AsyncSession) -> tuple[User, dict]:
    """root → child → grandchild, one image per level, collection in child."""
    suffix = uuid4().hex[:8]
    admin = await _new_user(session, "admin", suffix)
    root = Category(
        label=f"{TEST_PREFIX}root-{suffix}", status="active", sort_order=0, metadata_={}
    )
    session.add(root)
    await session.flush()
    child = Category(
        label=f"{TEST_PREFIX}child-{suffix}",
        parent_id=root.id,
        status="active",
        sort_order=0,
        metadata_={},
    )
    session.add(child)
    await session.flush()
    grandchild = Category(
        label=f"{TEST_PREFIX}grand-{suffix}",
        parent_id=child.id,
        status="active",
        sort_order=0,
        metadata_={},
    )
    session.add(grandchild)
    await session.flush()

    images = {}
    for key, cat_id in (
        ("root", root.id),
        ("child", child.id),
        ("grand", grandchild.id),
    ):
        image = _image(f"{TEST_PREFIX}img-{key}-{suffix}", cat_id, 0)
        session.add(image)
        await session.flush()
        images[key] = image

    collection = Collection(
        name=f"{TEST_PREFIX}coll-{suffix}",
        type="sequence",
        visibility="public",
        user_id=admin.id,
        category_id=child.id,
        viewport_state={},
        version=1,
    )
    session.add(collection)
    await session.flush()
    await session.execute(
        collection_owners.insert(),
        [{"collection_id": collection.id, "user_id": admin.id}],
    )
    session.add(
        CollectionImage(collection_id=collection.id, image_id=images["child"].id, sort_order=0)
    )
    await session.commit()
    return admin, {
        "suffix": suffix,
        "root": root,
        "child": child,
        "grandchild": grandchild,
        "images": images,
        "collection": collection,
    }


async def test_delete_impact_reports_subtree_counts(session_factory) -> None:
    async with session_factory() as session:
        admin, world = await _seed_tree(session)
        impact = await category_delete_impact(world["root"].id, _user=admin, db=session)
        assert impact.subcategory_count == 2
        assert impact.image_count == 3
        assert impact.collection_count == 1

        leaf_impact = await category_delete_impact(
            world["grandchild"].id, _user=admin, db=session
        )
        assert leaf_impact.subcategory_count == 0
        assert leaf_impact.image_count == 1
        assert leaf_impact.collection_count == 0


async def test_delete_impact_missing_category_404(session_factory) -> None:
    async with session_factory() as session:
        admin = await _new_user(session, "admin", uuid4().hex[:8])
        with pytest.raises(HTTPException) as exc:
            await category_delete_impact(999999999, _user=admin, db=session)
        assert exc.value.status_code == 404


async def test_delete_category_bins_subtree_images(session_factory, bin_enabled) -> None:
    async with session_factory() as session:
        admin, world = await _seed_tree(session)
        root_id = world["root"].id
        root_label = world["root"].label
        child_label = world["child"].label
        grand_label = world["grandchild"].label
        image_ids = {key: img.id for key, img in world["images"].items()}
        collection_id = world["collection"].id

        await delete_category(root_id, admin, x_client_synthetic=False, db=session)

        # The whole category subtree is gone.
        remaining = (
            await session.execute(
                select(Category.id).where(
                    Category.id.in_([root_id, world["child"].id, world["grandchild"].id])
                )
            )
        ).scalars()
        assert list(remaining) == []

        # Every subtree image is binned — none reparented to the root.
        for key, image_id in image_ids.items():
            image = await session.get(Image, image_id)
            assert image is not None
            assert image.deleted_at is not None
            assert image.deleted_by_user_id == admin.id
        root_image = await session.get(Image, image_ids["root"])
        assert root_image.deleted_from_label == root_label
        child_image = await session.get(Image, image_ids["child"])
        assert child_image.deleted_from_label == (
            root_label + CATEGORY_PATH_SEPARATOR + child_label
        )
        grand_image = await session.get(Image, image_ids["grand"])
        assert grand_image.deleted_from_label == (
            root_label + CATEGORY_PATH_SEPARATOR + child_label
            + CATEGORY_PATH_SEPARATOR + grand_label
        )

        # No live image sits at the Browse root.
        live_at_root = (
            await session.execute(
                select(Image.id).where(
                    Image.category_id.is_(None), Image.deleted_at.is_(None)
                )
            )
        ).scalars()
        assert not set(live_at_root) & set(image_ids.values())

        # The collection became unfiled, and kept its (binned) member row.
        collection = await session.get(Collection, collection_id)
        assert collection is not None
        await session.refresh(collection)  # SET NULL happened server-side
        assert collection.category_id is None

        # The bin list shows all three with the snapshotted labels.
        page = await list_recycle_bin_images(
            _user=admin, db=session, limit=50, offset=0
        )
        ours = {item.id: item for item in page.items if item.id in image_ids.values()}
        assert len(ours) == 3
        assert ours[image_ids["grand"]].original_location == (
            root_label + CATEGORY_PATH_SEPARATOR + child_label
            + CATEGORY_PATH_SEPARATOR + grand_label
        )


async def test_restore_after_category_delete_needs_destination(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        admin, world = await _seed_tree(session)
        image_id = world["images"]["child"].id
        await delete_category(world["root"].id, admin, x_client_synthetic=False, db=session)

        # Original category gone → 422 keyed code without a destination.
        with pytest.raises(HTTPException) as exc:
            await restore_recycle_bin_images(
                RecycleBinRestoreRequest(image_ids=[image_id]), admin, db=session
            )
        assert exc.value.status_code == 422
        assert exc.value.detail == ORIGINAL_CATEGORY_MISSING

        # Explicit destination (Browse root) succeeds and clears the bin.
        outcome = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[image_id], category_id=None),
            admin,
            db=session,
        )
        assert outcome.restored == [image_id]
        image = await session.get(Image, image_id)
        assert image.deleted_at is None
        assert image.deleted_by_user_id is None
        assert image.deleted_from_label is None
        assert image.category_id is None


async def test_delete_category_flag_off_reparents_to_root(session_factory) -> None:
    async with session_factory() as session:
        admin, world = await _seed_tree(session)
        image_ids = {key: img.id for key, img in world["images"].items()}

        await delete_category(world["root"].id, admin, x_client_synthetic=False, db=session)

        for image_id in image_ids.values():
            image = await session.get(Image, image_id)
            assert image is not None
            assert image.deleted_at is None
            assert image.category_id is None


async def test_delete_category_skips_image_moved_out_mid_delete(
    session_factory, bin_enabled
) -> None:
    """Devin Review race: a move out of the subtree that commits before the
    binning locks the image row must win — the image stays live in its new
    category instead of being binned under a stale subtree membership.

    Two sessions on one loop: the mover holds the row lock uncommitted, the
    delete blocks on its SELECT ... FOR UPDATE, the move commits, and READ
    COMMITTED revalidation drops the row from the delete's selection.
    """
    async with session_factory() as seed:
        admin, world = await _seed_tree(seed)
        suffix = world["suffix"]
        archive = Category(
            label=f"{TEST_PREFIX}archive-{suffix}",
            status="active",
            sort_order=1,
            metadata_={},
        )
        seed.add(archive)
        await seed.flush()
        archive_id = archive.id
        moved_id = world["images"]["child"].id
        root_id = world["root"].id
        await seed.commit()

    mover = session_factory()
    await mover.execute(
        update(Image).where(Image.id == moved_id).values(category_id=archive_id)
    )
    # The mover now holds the image row lock, uncommitted.

    async def run_delete() -> None:
        async with session_factory() as session:
            await delete_category(root_id, admin, x_client_synthetic=False, db=session)

    task = asyncio.create_task(run_delete())
    await asyncio.sleep(0.5)  # let the delete reach its row-lock wait
    assert not task.done()  # blocked on the locked image row
    await mover.commit()  # the move commits; the delete revalidates
    await task
    await mover.close()

    async with session_factory() as check:
        moved = await check.get(Image, moved_id)
        assert moved is not None
        assert moved.deleted_at is None
        assert moved.category_id == archive_id
        # The rest of the subtree was still binned and the tree is gone.
        for key in ("root", "grand"):
            image = await check.get(Image, world["images"][key].id)
            assert image is not None
            assert image.deleted_at is not None
        assert await check.get(Category, root_id) is None
