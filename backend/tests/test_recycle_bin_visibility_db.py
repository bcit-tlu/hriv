"""PostgreSQL-backed acceptance tests for recycle-bin visibility (#2086).

The prescribed fixture: an image that is in a category, in a sequence and a
synchronized collection, has a Marker on a Board, and is the category's
cover pin. ``deleted_at`` is then set directly (nothing else writes it until
sub-issue 3) and every read/write path must treat the row as missing — for
admin, instructor, staff and student alike.

Gated on ``TEST_DATABASE_URL`` like ``test_router_collections_db.py``; rows
seed under the ``TEST_PREFIX`` name prefix and are cleaned up afterwards.
"""

import os
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import MagicMock
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.board_writes import lock_image_geometry
from app.measurement.service import scan_candidates_stmt
from app.models import (
    Board,
    BoardMarker,
    Category,
    Collection,
    CollectionImage,
    Image,
    Marker,
    MeasurementFinding,
    User,
    board_owners,
    collection_owners,
    marker_owners,
)
from app.routers.boards import get_board
from app.routers.categories import _load_tree, _resolve_card_image_db
from app.routers.collections import get_collection, replace_collection_images
from app.routers.images import (
    bulk_delete_images,
    bulk_update_images,
    delete_image,
    get_image,
    list_images,
    update_image,
)
from app.routers.markers import image_markers
from app.routers.measurements import approve, list_findings
from app.routers.telemetry import TelemetryEvent, _lookup_display_names
from app.routers.tile_order import get_tile_order, put_tile_order
from app.schemas import (
    CollectionImagesUpdate,
    ImageBulkDelete,
    ImageBulkUpdate,
    ImageUpdate,
    TileOrderItemRef,
    TileOrderRequest,
    TileOrderScope,
)

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)

ROLES = ["admin", "instructor", "staff", "student"]


@pytest.fixture
async def session_factory():
    engine = create_async_engine(DB_URL)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        async with factory() as session:
            image_ids = select(Image.id).where(Image.name.like(f"{TEST_PREFIX}%"))
            await session.execute(
                delete(MeasurementFinding).where(
                    MeasurementFinding.image_id.in_(image_ids)
                )
            )
            # Marker rows cascade away with their images; board/collection
            # links cascade with their parents.
            await session.execute(delete(Board).where(Board.name.like(f"{TEST_PREFIX}%")))
            await session.execute(
                delete(Collection).where(Collection.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(delete(User).where(User.name.like(f"{TEST_PREFIX}%")))
            await session.execute(delete(Image).where(Image.name.like(f"{TEST_PREFIX}%")))
            await session.execute(
                delete(Category).where(Category.label.like(f"{TEST_PREFIX}%"))
            )
            await session.commit()
        await engine.dispose()


async def _new_user(session: AsyncSession, role: str, suffix: str) -> int:
    user = User(
        name=f"{TEST_PREFIX}{role}-{suffix}",
        email=f"{TEST_PREFIX}{role}-{suffix}@example.test",
        role=role,
    )
    session.add(user)
    await session.flush()
    return user.id


async def _get_user(session: AsyncSession, user_id: int) -> User:
    user = await session.get(User, user_id)
    assert user is not None
    return user


async def _seed_world(session: AsyncSession) -> SimpleNamespace:
    """The prescribed fixture, fully linked; returns ids keyed by name."""
    suffix = uuid4().hex[:8]
    user_ids = {role: await _new_user(session, role, suffix) for role in ROLES}

    cat = Category(
        label=f"{TEST_PREFIX}cat-{suffix}",
        status="active",
        sort_order=0,
        metadata_={},
    )
    session.add(cat)
    await session.flush()

    def _image(key: str) -> Image:
        return Image(
            name=f"{TEST_PREFIX}{key}-{suffix}",
            thumb="",
            tile_sources="",
            category_id=cat.id,
            active=True,
            metadata_={},
        )

    target, other, live2, live3, spare = (
        _image(k) for k in ("target", "other", "live2", "live3", "spare")
    )
    session.add_all([target, other, live2, live3, spare])
    await session.flush()

    # Cover pin: the target is the category's card image.
    cat.metadata_ = {"card_image_id": target.id}

    async def _collection(key: str, type_: str, member_ids: list[int], **kw) -> int:
        collection = Collection(
            name=f"{TEST_PREFIX}{key}-{suffix}",
            type=type_,
            visibility="public",
            user_id=user_ids["admin"],
            viewport_state={},
            version=1,
            **kw,
        )
        session.add(collection)
        await session.flush()
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": collection.id, "user_id": user_ids["admin"]}],
        )
        for position, image_id in enumerate(member_ids):
            session.add(
                CollectionImage(
                    collection_id=collection.id,
                    image_id=image_id,
                    sort_order=position,
                )
            )
        await session.flush()
        return collection.id

    # Pinned cover on the sequence collection as well.
    seq_id = await _collection(
        "seq", "sequence", [target.id, other.id], cover_image_id=target.id
    )
    # Synchronized collection at the four-image cap, target included.
    sync_id = await _collection(
        "sync", "synchronized", [target.id, other.id, live2.id, live3.id]
    )

    board = Board(
        name=f"{TEST_PREFIX}board-{suffix}",
        visibility="public",
        sort_order=0,
        version=1,
        created_by_user_id=user_ids["admin"],
    )
    marker = Marker(
        image_id=target.id,
        title=f"{TEST_PREFIX}marker-{suffix}",
        x=0.1,
        y=0.2,
        zoom=1.0,
        created_by_user_id=user_ids["admin"],
    )
    session.add_all([board, marker])
    await session.flush()
    await session.execute(
        board_owners.insert(), [{"board_id": board.id, "user_id": user_ids["admin"]}]
    )
    await session.execute(
        marker_owners.insert(), [{"marker_id": marker.id, "user_id": user_ids["admin"]}]
    )
    session.add(
        BoardMarker(board_id=board.id, marker_id=marker.id, sort_order=0, is_pointer=False)
    )

    finding = MeasurementFinding(
        image_id=target.id,
        status="pending",
        source="rbc",
        proposed_scale=7.3,
        proposed_unit="um",
        confidence=0.9,
        detector_version="test-v1",
    )
    session.add(finding)
    await session.commit()
    return SimpleNamespace(
        suffix=suffix,
        user_ids=user_ids,
        cat_id=cat.id,
        target_id=target.id,
        other_id=other.id,
        live2_id=live2.id,
        live3_id=live3.id,
        spare_id=spare.id,
        seq_id=seq_id,
        sync_id=sync_id,
        board_id=board.id,
        marker_id=marker.id,
        finding_id=finding.id,
    )


async def _bin_target(session: AsyncSession, world: SimpleNamespace) -> None:
    image = await session.get(Image, world.target_id)
    assert image is not None
    image.deleted_at = datetime.now(timezone.utc)
    image.deleted_by_user_id = world.user_ids["admin"]
    image.deleted_from_label = f"{TEST_PREFIX}cat-{world.suffix}"
    await session.commit()


def _mock_request() -> MagicMock:
    request = MagicMock()
    request.headers = {}
    request.url.path = "/api/test"
    request.query_params.multi_items = lambda: []
    return request


def _mock_response() -> MagicMock:
    response = MagicMock()
    response.headers = {}
    return response


# ── baseline: the fixture is fully linked before binning ─────


async def test_fixture_baseline_visible(session_factory) -> None:
    """Sanity: everything asserted absent later is present before binning."""
    async with session_factory() as session:
        world = await _seed_world(session)
        admin = await _get_user(session, world.user_ids["admin"])

        image = await get_image(world.target_id, admin, session)
        assert image.id == world.target_id

        tree = await _load_tree(session, None, user=admin, user_role="admin")
        node = next(c for c in tree if c.id == world.cat_id)
        assert world.target_id in [img.id for img in node.images]
        assert node.card_image_id == world.target_id

        markers = await image_markers(
            world.target_id, _mock_request(), _mock_response(), admin, session
        )
        assert [m.id for m in markers] == [world.marker_id]


# ── single-image loaders: 404 for every role ─────────────────


@pytest.mark.parametrize("role", ROLES)
async def test_get_image_deleted_404(session_factory, role: str) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        user = await _get_user(session, world.user_ids[role])

        with pytest.raises(HTTPException) as exc:
            await get_image(world.target_id, user, session)
        assert exc.value.status_code == 404
        # Control: the sibling image still resolves.
        control = await get_image(world.other_id, user, session)
        assert control.id == world.other_id


# ── lists and the category tree ──────────────────────────────


@pytest.mark.parametrize("role", ROLES)
async def test_list_images_excludes_deleted(session_factory, role: str) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        user = await _get_user(session, world.user_ids[role])

        items = await list_images(user, world.cat_id, False, session)
        ids = [img.id for img in items]
        assert world.target_id not in ids
        assert world.other_id in ids


@pytest.mark.parametrize("role", ROLES)
async def test_category_tree_excludes_deleted_and_cover_falls_back(
    session_factory, role: str
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        user = await _get_user(session, world.user_ids[role])

        tree = await _load_tree(
            session,
            None,
            user=user,
            user_role=role,
            user_program_ids=set() if role == "student" else None,
            user_group_ids=set() if role == "student" else None,
        )
        node = next(c for c in tree if c.id == world.cat_id)
        ids = [img.id for img in node.images]
        assert world.target_id not in ids
        assert world.other_id in ids
        # The deleted pin falls back exactly like a missing pin.
        assert node.card_image_id is None
        assert node.card_thumb is None


@pytest.mark.parametrize("role", ROLES)
async def test_card_pin_db_resolution_falls_back(session_factory, role: str) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        cat = await session.get(Category, world.cat_id)
        assert cat is not None
        assert await _resolve_card_image_db(session, cat.id, cat.metadata_) is None


# ── writes: edit / delete / bulk / replace refuse the bin ────


@pytest.mark.parametrize("role", ["admin", "instructor"])
async def test_writes_on_deleted_image_404(session_factory, role: str) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        user = await _get_user(session, world.user_ids[role])

        with pytest.raises(HTTPException) as exc:
            await update_image(
                world.target_id, ImageUpdate(name="x"), _mock_request(), user, session
            )
        assert exc.value.status_code == 404

        with pytest.raises(HTTPException) as exc:
            await delete_image(world.target_id, user, db=session)
        assert exc.value.status_code == 404

        with pytest.raises(HTTPException) as exc:
            await bulk_update_images(
                ImageBulkUpdate(image_ids=[world.target_id], active=False), user, session
            )
        assert exc.value.status_code == 404

        with pytest.raises(HTTPException) as exc:
            await bulk_delete_images(
                ImageBulkDelete(image_ids=[world.target_id]), user, db=session
            )
        assert exc.value.status_code == 404


# ── collections: members, counts, covers, caps ───────────────


@pytest.mark.parametrize("role", ROLES)
async def test_collection_detail_excludes_deleted(session_factory, role: str) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        user = await _get_user(session, world.user_ids[role])

        detail = await get_collection(world.seq_id, user, session)
        ids = [img.id for img in detail.images]
        assert ids == [world.other_id]
        assert detail.image_count == 1
        assert detail.member_count == 1
        # The pinned cover no longer resolves; the tile falls back.
        assert detail.cover_image_id is None


async def test_collection_membership_rows_kept(session_factory) -> None:
    """Epic rule: rows are filtered, not removed — restore needs them."""
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        rows = set(
            (
                await session.execute(
                    select(CollectionImage.image_id).where(
                        CollectionImage.collection_id == world.sync_id
                    )
                )
            ).scalars()
        )
        assert world.target_id in rows


async def test_replace_collection_images_rejects_deleted_id(session_factory) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        admin = await _get_user(session, world.user_ids["admin"])
        collection = await session.get(Collection, world.seq_id)
        assert collection is not None

        with pytest.raises(HTTPException) as exc:
            await replace_collection_images(
                world.seq_id,
                CollectionImagesUpdate(
                    image_ids=[world.other_id, world.target_id],
                    version=collection.version,
                ),
                admin,
                session,
            )
        assert exc.value.status_code == 422


async def test_synchronized_cap_ignores_binned_members(session_factory) -> None:
    """The sync collection is at the 4-image cap with the target; once
    binned, four live members must fit — the binned row does not count."""
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        admin = await _get_user(session, world.user_ids["admin"])
        collection = await session.get(Collection, world.sync_id)
        assert collection is not None

        result = await replace_collection_images(
            world.sync_id,
            CollectionImagesUpdate(
                image_ids=[world.other_id, world.live2_id, world.live3_id, world.spare_id],
                version=collection.version,
            ),
            admin,
            session,
        )
        assert [img.id for img in result.images] == [
            world.other_id,
            world.live2_id,
            world.live3_id,
            world.spare_id,
        ]
        # The binned member's row survived the rewrite.
        rows = set(
            (
                await session.execute(
                    select(CollectionImage.image_id).where(
                        CollectionImage.collection_id == world.sync_id
                    )
                )
            ).scalars()
        )
        assert world.target_id in rows


# ── boards and markers ───────────────────────────────────────


@pytest.mark.parametrize("role", ROLES)
async def test_image_markers_deleted_404(session_factory, role: str) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        user = await _get_user(session, world.user_ids[role])

        with pytest.raises(HTTPException) as exc:
            await image_markers(
                world.target_id, _mock_request(), _mock_response(), user, session
            )
        assert exc.value.status_code == 404


@pytest.mark.parametrize("role", ROLES)
async def test_board_excludes_marker_on_deleted_image(session_factory, role: str) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        user = await _get_user(session, world.user_ids[role])

        board = await get_board(
            world.board_id, _mock_request(), _mock_response(), user, session
        )
        assert board.markers == []
        assert board.marker_count == 0
        assert board.cover_thumb is None


async def test_marker_write_lock_treats_deleted_as_missing(session_factory) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        assert await lock_image_geometry(session, world.target_id) is None
        assert await lock_image_geometry(session, world.other_id) is not None


# ── tile-order scopes ────────────────────────────────────────


async def test_tile_order_scope_excludes_deleted(session_factory) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        admin = await _get_user(session, world.user_ids["admin"])

        order = await get_tile_order(admin, world.cat_id, session, None)
        ids = [item.id for item in order.items if item.type == "image"]
        assert world.target_id not in ids
        assert world.other_id in ids


async def test_tile_order_reorder_naming_deleted_rejected(session_factory) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        admin = await _get_user(session, world.user_ids["admin"])

        order = await get_tile_order(admin, world.cat_id, session, None)
        items = [
            TileOrderItemRef(type=item.type, id=item.id) for item in order.items
        ]
        # A stale client re-submitting the binned image is rejected exactly
        # like one naming an unknown id — validation precedes the CAS check.
        items.append(TileOrderItemRef(type="image", id=world.target_id))
        with pytest.raises(HTTPException) as exc:
            await put_tile_order(
                TileOrderRequest(
                    scope=TileOrderScope(parent_category_id=world.cat_id),
                    expected_revision=order.revision,
                    items=items,
                ),
                admin,
                session,
            )
        assert exc.value.status_code == 400
        assert "Images not in scope" in exc.value.detail


# ── measurement review and scanning ──────────────────────────


async def test_measurement_review_excludes_deleted(session_factory) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        admin = await _get_user(session, world.user_ids["admin"])

        # Direct calls bypass FastAPI's Query() defaults — pass them through.
        page = await list_findings(admin, session, min_confidence=None, limit=50, offset=0)
        assert world.finding_id not in [item.id for item in page.items]

        with pytest.raises(HTTPException) as exc:
            await approve(world.finding_id, admin, None, session)
        assert exc.value.status_code == 404

        candidates = set(
            (await session.execute(scan_candidates_stmt(None))).scalars()
        )
        assert world.target_id not in candidates
        assert world.other_id in candidates


# ── telemetry display names ──────────────────────────────────


async def test_display_names_absent_for_deleted(session_factory) -> None:
    async with session_factory() as session:
        world = await _seed_world(session)
        await _bin_target(session, world)
        events = [
            TelemetryEvent(event="annotation.created", image_id=world.target_id),
            TelemetryEvent(event="annotation.created", image_id=world.other_id),
        ]
        image_names, _labels = await _lookup_display_names(session, events)
        assert world.target_id not in image_names
        assert world.other_id in image_names
