"""PostgreSQL-backed lifecycle tests for the recycle-bin API (#2087).

Covers the issue's test plan end to end: soft delete by instructor and
admin, restore to original/chosen/root destinations with attachments
intact, the 422 original-category-gone case, synchronized-cap membership
drops, purge removing rows AND files, ``all=true`` emptying the bin, the
thumbnail-only token on bin rows, and restore/purge ordering. Gated on
``TEST_DATABASE_URL`` like ``test_recycle_bin_visibility_db.py``.
"""

import os
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qsl, urlsplit
from uuid import uuid4

import jwt
import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.database import settings
from app.models import (
    Board,
    BoardMarker,
    Category,
    Collection,
    CollectionImage,
    Image,
    Marker,
    MeasurementFinding,
    SourceImage,
    TileOrderRevision,
    User,
    board_owners,
    collection_owners,
    marker_owners,
)
from app.recycle_bin import ORIGINAL_CATEGORY_MISSING
from app.routers.images import delete_image, get_image
from app.routers.recycle_bin import (
    list_recycle_bin_images,
    purge_recycle_bin_images,
    restore_recycle_bin_images,
)
from app.schemas import RecycleBinPurgeRequest, RecycleBinRestoreRequest
from app.tile_tokens import auth_settings

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)


@pytest.fixture
def bin_enabled(monkeypatch: pytest.MonkeyPatch, tmp_path: Path):
    """Flag on, and file storage redirected at a scratch volume."""
    monkeypatch.setattr(settings, "recycle_bin_enabled", True)
    data_dir = tmp_path / "data"
    tiles_dir = data_dir / "tiles"
    sources_dir = data_dir / "source_images"
    tiles_dir.mkdir(parents=True)
    sources_dir.mkdir(parents=True)
    monkeypatch.setattr(settings, "data_dir", str(data_dir))
    monkeypatch.setattr(settings, "tiles_dir", str(tiles_dir))
    return SimpleNamespace(data_dir=data_dir, tiles_dir=tiles_dir, sources_dir=sources_dir)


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
            await session.execute(
                delete(SourceImage).where(
                    SourceImage.original_filename.like(f"{TEST_PREFIX}%")
                )
            )
            await session.execute(delete(Board).where(Board.name.like(f"{TEST_PREFIX}%")))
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
                    TileOrderRevision.scope_key.notin_(
                        select(Category.id)
                    )
                )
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


async def _seed_world(session: AsyncSession, dirs: SimpleNamespace) -> SimpleNamespace:
    """One fully attached image: filed, sequenced + synchronized, Markered on
    a Board, measured, annotated, with a real source row and real files."""
    suffix = uuid4().hex[:8]
    admin_id = await _new_user(session, "admin", suffix)
    instructor_id = await _new_user(session, "instructor", suffix)

    cat = Category(
        label=f"{TEST_PREFIX}cat-{suffix}", status="active", sort_order=0, metadata_={}
    )
    session.add(cat)
    await session.flush()

    src = SourceImage(
        original_filename=f"{TEST_PREFIX}source-{suffix}.tif",
        stored_path=str(dirs.sources_dir / f"{suffix}.tif"),
        status="completed",
        progress=100,
        category_id=cat.id,
    )
    session.add(src)
    await session.flush()
    Path(src.stored_path).write_bytes(b"fake-source-bytes")

    # A real tile tree: pyramid, thumbnail, and a Marker snapshot.
    tile_root = dirs.tiles_dir / str(src.id)
    (tile_root / "image_files" / "0").mkdir(parents=True)
    (tile_root / "image.dzi").write_text("<Image/>")
    (tile_root / "image_files" / "0" / "0_0.jpg").write_bytes(b"tile")
    (tile_root / "thumbnail.jpeg").write_bytes(b"thumb")

    image = Image(
        name=f"{TEST_PREFIX}img-{suffix}",
        thumb=f"/api/tiles/{src.id}/thumbnail.jpeg",
        tile_sources=f"/api/tiles/{src.id}/image.dzi",
        category_id=cat.id,
        active=True,
        sort_order=0,
        file_size=4242,
        metadata_={
            "canvas_annotations": [{"id": "a1", "kind": "arrow", "x": 1, "y": 2}],
            "measurement_scale": 7.3,
        },
    )
    session.add(image)
    await session.flush()
    src.image_id = image.id
    (tile_root / "markers").mkdir()

    board = Board(
        name=f"{TEST_PREFIX}board-{suffix}",
        visibility="public",
        sort_order=0,
        version=1,
        created_by_user_id=admin_id,
    )
    marker = Marker(
        image_id=image.id,
        title=f"{TEST_PREFIX}marker-{suffix}",
        x=0.1,
        y=0.2,
        zoom=1.0,
        created_by_user_id=admin_id,
    )
    session.add_all([board, marker])
    await session.flush()
    (tile_root / "markers" / f"{marker.id}.jpg").write_bytes(b"marker-thumb")
    await session.execute(
        board_owners.insert(), [{"board_id": board.id, "user_id": admin_id}]
    )
    await session.execute(
        marker_owners.insert(), [{"marker_id": marker.id, "user_id": admin_id}]
    )
    session.add(
        BoardMarker(board_id=board.id, marker_id=marker.id, sort_order=0, is_pointer=False)
    )

    async def _collection(key: str, type_: str, member_ids: list[int]) -> int:
        collection = Collection(
            name=f"{TEST_PREFIX}{key}-{suffix}",
            type=type_,
            visibility="public",
            user_id=admin_id,
            viewport_state={},
            version=1,
        )
        session.add(collection)
        await session.flush()
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": collection.id, "user_id": admin_id}],
        )
        for position, image_id in enumerate(member_ids):
            session.add(
                CollectionImage(
                    collection_id=collection.id, image_id=image_id, sort_order=position
                )
            )
        await session.flush()
        return collection.id

    seq_id = await _collection("seq", "sequence", [image.id])
    sync_id = await _collection("sync", "synchronized", [image.id])

    finding = MeasurementFinding(
        image_id=image.id,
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
        admin_id=admin_id,
        instructor_id=instructor_id,
        cat_id=cat.id,
        image_id=image.id,
        source_id=src.id,
        board_id=board.id,
        marker_id=marker.id,
        seq_id=seq_id,
        sync_id=sync_id,
        finding_id=finding.id,
        stored_path=src.stored_path,
        tile_root=tile_root,
    )


async def _fill_sync_cap(
    session: AsyncSession, world: SimpleNamespace, dirs: SimpleNamespace
) -> list[int]:
    """Add four more live images so the sync collection is at cap 4 even
    without the binned member — restoring it would overflow."""
    added = []
    for i in range(4):
        image = Image(
            name=f"{TEST_PREFIX}fill{i}-{world.suffix}",
            thumb="",
            tile_sources="",
            category_id=world.cat_id,
            active=True,
            metadata_={},
        )
        session.add(image)
        await session.flush()
        session.add(
            CollectionImage(
                collection_id=world.sync_id, image_id=image.id, sort_order=i + 1
            )
        )
        added.append(image.id)
    await session.commit()
    return added


# ── soft delete ──────────────────────────────────────────────


@pytest.mark.parametrize("role", ["admin", "instructor"])
async def test_soft_delete_bins_row_and_hides_it(
    session_factory, bin_enabled, role: str
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        user = await _get_user(session, getattr(world, f"{role}_id"))

        await delete_image(world.image_id, user, db=session)

        row = await session.get(Image, world.image_id)
        assert row is not None  # the row survives
        assert row.deleted_at is not None
        assert row.deleted_by_user_id == user.id
        assert row.deleted_from_label == f"{TEST_PREFIX}cat-{world.suffix}"
        assert row.category_id == world.cat_id  # kept: the original home

        # Every sub-issue-2 path hides it (spot-check the loaders).
        with pytest.raises(HTTPException) as exc:
            await get_image(world.image_id, user, session)
        assert exc.value.status_code == 404

        # Kept rows are untouched: markers, findings, memberships.
        assert await session.get(Marker, world.marker_id) is not None
        assert await session.get(MeasurementFinding, world.finding_id) is not None
        links = (
            await session.execute(
                select(CollectionImage).where(CollectionImage.image_id == world.image_id)
            )
        ).scalars().all()
        assert len(links) == 2

        # Marker thumbnails are kept for restore.
        assert (world.tile_root / "markers" / f"{world.marker_id}.jpg").is_file()

        # Re-deleting is a 404.
        with pytest.raises(HTTPException) as exc:
            await delete_image(world.image_id, user, db=session)
        assert exc.value.status_code == 404


async def test_bin_list_entry_fields_and_thumb_token(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        await delete_image(world.image_id, admin, db=session)

        # Direct calls bypass FastAPI's Query() defaults — pass them through.
        page = await list_recycle_bin_images(admin, session, limit=50, offset=0)
        assert page.total == 1
        [item] = page.items
        assert item.id == world.image_id
        assert item.name == f"{TEST_PREFIX}img-{world.suffix}"
        assert item.original_location == f"{TEST_PREFIX}cat-{world.suffix}"
        assert item.deleted_by == admin.name
        assert item.file_size == 4242
        assert item.deleted_at is not None

        # The thumbnail carries a thumbnail-only token, never a tile token.
        # (Thumb tokens are minted at serialization — model_dump mirrors
        # what the response render produces.)
        serialized_thumb = item.model_dump()["thumb"]
        assert serialized_thumb is not None
        token = dict(parse_qsl(urlsplit(serialized_thumb).query))["tile_token"]
        payload = jwt.decode(
            token, auth_settings.jwt_secret, algorithms=[auth_settings.jwt_algorithm]
        )
        assert payload["purpose"] == "thumb"
        assert payload["sid"] == world.source_id
        assert "mid" not in payload and "path" not in payload


async def test_bin_list_shows_label_after_category_deleted(
    session_factory, bin_enabled
) -> None:
    """A category deleted after binning SET NULLs ``category_id``; the list
    must fall back to the snapshot label rather than showing no location."""
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        await delete_image(world.image_id, admin, db=session)
        await session.execute(
            delete(Category).where(Category.id == world.cat_id)
        )
        await session.commit()

        page = await list_recycle_bin_images(admin, session, limit=50, offset=0)
        [item] = page.items
        assert item.original_location == f"{TEST_PREFIX}cat-{world.suffix}"


# ── restore ──────────────────────────────────────────────────


async def test_restore_to_original_category_brings_everything_back(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        before = await session.get(Image, world.image_id)
        assert before is not None
        version_before = before.version
        await delete_image(world.image_id, admin, db=session)

        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[world.image_id]), admin, session
        )
        assert out.restored == [world.image_id]
        assert out.dropped_memberships == []

        row = await session.get(Image, world.image_id)
        assert row is not None
        assert row.deleted_at is None
        assert row.deleted_by_user_id is None
        assert row.deleted_from_label is None
        assert row.category_id == world.cat_id
        # Appended to the end of the destination's tile order.
        assert row.sort_order > 0
        # Placement changed — the version bump invalidates pre-delete writers.
        assert row.version == version_before + 1
        # Annotations and measurement metadata return untouched.
        assert row.metadata_["canvas_annotations"] == [
            {"id": "a1", "kind": "arrow", "x": 1, "y": 2}
        ]
        assert row.metadata_["measurement_scale"] == 7.3

        # The attachment graph is live again.
        assert await session.get(Marker, world.marker_id) is not None
        assert await session.get(MeasurementFinding, world.finding_id) is not None
        links = (
            await session.execute(
                select(CollectionImage).where(CollectionImage.image_id == world.image_id)
            )
        ).scalars().all()
        assert len(links) == 2
        visible = await get_image(world.image_id, admin, session)
        assert visible.id == world.image_id

        # The bin is empty again.
        # Direct calls bypass FastAPI's Query() defaults — pass them through.
        page = await list_recycle_bin_images(admin, session, limit=50, offset=0)
        assert page.total == 0


async def test_restore_to_chosen_category_and_to_root(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        other_cat = Category(
            label=f"{TEST_PREFIX}other-{world.suffix}",
            status="active",
            sort_order=0,
            metadata_={},
        )
        session.add(other_cat)
        await session.flush()
        await delete_image(world.image_id, admin, db=session)

        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(
                image_ids=[world.image_id], category_id=other_cat.id
            ),
            admin,
            session,
        )
        assert out.restored == [world.image_id]
        row = await session.get(Image, world.image_id)
        assert row is not None
        assert row.category_id == other_cat.id

        # And again, explicitly to the Browse root.
        await delete_image(world.image_id, admin, db=session)
        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[world.image_id], category_id=None),
            admin,
            session,
        )
        assert out.restored == [world.image_id]
        await session.refresh(row)
        assert row.category_id is None


async def test_restore_original_category_missing_422(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        await delete_image(world.image_id, admin, db=session)

        # The category is deleted after binning: ON DELETE SET NULL clears
        # category_id; only the snapshot label remembers the original home.
        cat = await session.get(Category, world.cat_id)
        assert cat is not None
        await session.delete(cat)
        await session.commit()
        row = await session.get(Image, world.image_id)
        assert row is not None
        assert row.category_id is None
        assert row.deleted_from_label is not None

        with pytest.raises(HTTPException) as exc:
            await restore_recycle_bin_images(
                RecycleBinRestoreRequest(image_ids=[world.image_id]), admin, session
            )
        assert exc.value.status_code == 422
        assert exc.value.detail == ORIGINAL_CATEGORY_MISSING

        # An explicit destination still works.
        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[world.image_id], category_id=None),
            admin,
            session,
        )
        assert out.restored == [world.image_id]


async def test_restore_fallback_only_refiles_orphaned_images(
    session_factory, bin_enabled
) -> None:
    """Mixed selection: the fallback destination applies only to images
    whose original category is gone — the rest keep their original home."""
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)

        # A second image in a second (doomed) category.
        doomed_cat = Category(
            label=f"{TEST_PREFIX}doomed-{world.suffix}",
            status="active",
            sort_order=0,
            metadata_={},
        )
        session.add(doomed_cat)
        await session.flush()
        orphan = Image(
            name=f"{TEST_PREFIX}orphan-{world.suffix}",
            thumb="",
            tile_sources="",
            category_id=doomed_cat.id,
            active=True,
            metadata_={},
        )
        session.add(orphan)
        await session.flush()

        await delete_image(world.image_id, admin, db=session)
        await delete_image(orphan.id, admin, db=session)
        await session.delete(await session.get(Category, doomed_cat.id))
        await session.commit()

        fallback_cat = Category(
            label=f"{TEST_PREFIX}fallback-{world.suffix}",
            status="active",
            sort_order=0,
            metadata_={},
        )
        session.add(fallback_cat)
        await session.flush()

        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(
                image_ids=[world.image_id, orphan.id],
                fallback_category_id=fallback_cat.id,
            ),
            admin,
            session,
        )
        assert sorted(out.restored) == sorted([world.image_id, orphan.id])
        kept = await session.get(Image, world.image_id)
        refiled = await session.get(Image, orphan.id)
        assert kept is not None and kept.category_id == world.cat_id
        assert refiled is not None and refiled.category_id == fallback_cat.id

        # Fallback to the Browse root files the orphan at root. Re-binning
        # makes the fallback its original category, so that must go too for
        # the fallback to apply.
        await delete_image(orphan.id, admin, db=session)
        await session.delete(await session.get(Category, fallback_cat.id))
        await session.commit()
        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(
                image_ids=[orphan.id], fallback_category_id=None
            ),
            admin,
            session,
        )
        assert out.restored == [orphan.id]
        await session.refresh(refiled)
        assert refiled.category_id is None


async def test_restore_fallback_unknown_category_422(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        await delete_image(world.image_id, admin, db=session)

        with pytest.raises(HTTPException) as exc:
            await restore_recycle_bin_images(
                RecycleBinRestoreRequest(
                    image_ids=[world.image_id], fallback_category_id=999999
                ),
                admin,
                session,
            )
        assert exc.value.status_code == 422
        assert exc.value.detail == "category_not_found"


async def test_restore_full_sync_collection_drops_membership(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        await delete_image(world.image_id, admin, db=session)
        fillers = await _fill_sync_cap(session, world, bin_enabled)

        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[world.image_id]), admin, session
        )
        assert out.restored == [world.image_id]
        assert [
            (m.image_id, m.collection_id, m.collection_name, m.reason)
            for m in out.dropped_memberships
        ] == [
            (
                world.image_id,
                world.sync_id,
                f"{TEST_PREFIX}sync-{world.suffix}",
                "synchronized_cap",
            )
        ]
        # The sequence membership survives; only the full sync collection
        # dropped the restored row.
        surviving = set(
            (
                await session.execute(
                    select(CollectionImage.collection_id).where(
                        CollectionImage.image_id == world.image_id
                    )
                )
            ).scalars()
        )
        assert surviving == {world.seq_id}
        # The fillers still occupy the sync collection.
        sync_members = set(
            (
                await session.execute(
                    select(CollectionImage.image_id).where(
                        CollectionImage.collection_id == world.sync_id
                    )
                )
            ).scalars()
        )
        assert sync_members == set(fillers)


async def test_restore_drops_redact_private_collection_identity(
    session_factory, bin_enabled, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Owners-only Private (epic #1975 §5): a non-owner admin without the
    admin_access opt-in must not learn a private collection's identity from
    the drop report — id and name are redacted, the reason is not."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        other_admin_id = await _new_user(session, "admin", f"{world.suffix}b")

        # Re-home the sync collection as someone else's Private collection.
        sync = await session.get(Collection, world.sync_id)
        assert sync is not None
        sync.visibility = "private"
        await session.execute(
            delete(collection_owners).where(
                collection_owners.c.collection_id == world.sync_id
            )
        )
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": world.sync_id, "user_id": other_admin_id}],
        )
        await session.commit()

        await delete_image(world.image_id, admin, db=session)
        await _fill_sync_cap(session, world, bin_enabled)
        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[world.image_id]), admin, session
        )
        assert [
            (m.image_id, m.collection_id, m.collection_name, m.reason)
            for m in out.dropped_memberships
        ] == [(world.image_id, None, None, "synchronized_cap")]

        # An owner restore sees the identity: a second member image, binned
        # and restored by the owning admin, reports the collection in full.
        other = Image(
            name=f"{TEST_PREFIX}other-{world.suffix}",
            thumb="/api/tiles/0/thumbnail.jpeg",
            tile_sources="/api/tiles/0/image.dzi",
            category_id=world.cat_id,
            active=True,
            sort_order=0,
            metadata_={},
        )
        session.add(other)
        await session.flush()
        session.add(
            CollectionImage(
                collection_id=world.sync_id, image_id=other.id, sort_order=99
            )
        )
        await session.commit()
        owner = await _get_user(session, other_admin_id)
        await delete_image(other.id, owner, db=session)
        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[other.id]), owner, session
        )
        assert [
            (m.collection_id, m.collection_name) for m in out.dropped_memberships
        ] == [(world.sync_id, f"{TEST_PREFIX}sync-{world.suffix}")]


async def test_restore_drops_unredact_with_admin_access_opt_in(
    session_factory, bin_enabled, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The admin_access opt-in (#1984) lifts the Private-identity redaction
    on the drop report for that request, like the read endpoints."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        other_admin_id = await _new_user(session, "admin", f"{world.suffix}b")

        sync = await session.get(Collection, world.sync_id)
        assert sync is not None
        sync.visibility = "private"
        await session.execute(
            delete(collection_owners).where(
                collection_owners.c.collection_id == world.sync_id
            )
        )
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": world.sync_id, "user_id": other_admin_id}],
        )
        await session.commit()

        await delete_image(world.image_id, admin, db=session)
        await _fill_sync_cap(session, world, bin_enabled)
        out = await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[world.image_id]),
            admin,
            session,
            admin_access=True,
        )
        assert [
            (m.collection_id, m.collection_name) for m in out.dropped_memberships
        ] == [(world.sync_id, f"{TEST_PREFIX}sync-{world.suffix}")]


# ── purge ────────────────────────────────────────────────────


async def test_purge_removes_rows_and_files(session_factory, bin_enabled) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        await delete_image(world.image_id, admin, db=session)
        assert Path(world.stored_path).is_file()
        assert (world.tile_root / "image.dzi").is_file()

        await purge_recycle_bin_images(
            RecycleBinPurgeRequest(image_ids=[world.image_id]), admin, db=session
        )

        # Rows are gone — image, attachments, memberships, and the source.
        assert await session.get(Image, world.image_id) is None
        assert await session.get(Marker, world.marker_id) is None
        assert await session.get(MeasurementFinding, world.finding_id) is None
        assert await session.get(SourceImage, world.source_id) is None
        links = (
            await session.execute(
                select(CollectionImage).where(CollectionImage.image_id == world.image_id)
            )
        ).scalars().all()
        assert links == []

        # No file for the image remains on tile or source storage.
        assert not world.tile_root.exists()
        assert not Path(world.stored_path).exists()

        # Direct calls bypass FastAPI's Query() defaults — pass them through.
        page = await list_recycle_bin_images(admin, session, limit=50, offset=0)
        assert page.total == 0


async def test_purge_all_empties_bin(session_factory, bin_enabled) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        extra = Image(
            name=f"{TEST_PREFIX}extra-{world.suffix}",
            thumb="",
            tile_sources="",
            category_id=None,
            active=True,
            metadata_={},
        )
        session.add(extra)
        await session.flush()
        await session.commit()
        await delete_image(world.image_id, admin, db=session)
        await delete_image(extra.id, admin, db=session)

        # Direct calls bypass FastAPI's Query() defaults — pass them through.
        page = await list_recycle_bin_images(admin, session, limit=50, offset=0)
        assert page.total == 2

        await purge_recycle_bin_images(
            RecycleBinPurgeRequest(all=True), admin, db=session
        )
        # Direct calls bypass FastAPI's Query() defaults — pass them through.
        page = await list_recycle_bin_images(admin, session, limit=50, offset=0)
        assert page.total == 0
        assert await session.get(Image, world.image_id) is None
        assert await session.get(Image, extra.id) is None


async def test_purge_rejects_unbinned_or_unknown_ids(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)

        # Live images are not purgeable through the bin.
        with pytest.raises(HTTPException) as exc:
            await purge_recycle_bin_images(
                RecycleBinPurgeRequest(image_ids=[world.image_id]), admin, db=session
            )
        assert exc.value.status_code == 404


# ── restore/purge ordering (the serialized race) ─────────────


async def test_restore_after_purge_404_and_purge_after_restore_404(
    session_factory, bin_enabled
) -> None:
    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        await delete_image(world.image_id, admin, db=session)

        # Purge wins the race: a concurrent restore finds nothing binned.
        await purge_recycle_bin_images(
            RecycleBinPurgeRequest(image_ids=[world.image_id]), admin, db=session
        )
        with pytest.raises(HTTPException) as exc:
            await restore_recycle_bin_images(
                RecycleBinRestoreRequest(image_ids=[world.image_id]), admin, session
            )
        assert exc.value.status_code == 404

    async with session_factory() as session:
        world = await _seed_world(session, bin_enabled)
        admin = await _get_user(session, world.admin_id)
        await delete_image(world.image_id, admin, db=session)

        # Restore wins the race: a concurrent purge finds nothing binned.
        await restore_recycle_bin_images(
            RecycleBinRestoreRequest(image_ids=[world.image_id]), admin, session
        )
        with pytest.raises(HTTPException) as exc:
            await purge_recycle_bin_images(
                RecycleBinPurgeRequest(image_ids=[world.image_id]), admin, db=session
            )
        assert exc.value.status_code == 404
        assert await session.get(Image, world.image_id) is not None


# ── flag off: unchanged hard delete ─────────────────────────


async def test_flag_off_delete_is_unchanged_hard_delete(session_factory) -> None:
    async with session_factory() as session:
        # Nothing filesystem-dependent is asserted here, only row-level
        # behavior, so storage stays at its (inert) defaults.
        suffix = uuid4().hex[:8]
        admin_id = await _new_user(session, "admin", suffix)
        cat = Category(
            label=f"{TEST_PREFIX}cat-{suffix}", status="active", sort_order=0,
            metadata_={},
        )
        session.add(cat)
        await session.flush()
        image = Image(
            name=f"{TEST_PREFIX}img-{suffix}",
            thumb="",
            tile_sources="",
            category_id=cat.id,
            active=True,
            metadata_={},
        )
        session.add(image)
        await session.flush()
        await session.commit()
        admin = await _get_user(session, admin_id)

        await delete_image(image.id, admin, db=session)
        assert await session.get(Image, image.id) is None  # row hard-deleted

        # And the bin API does not exist with the flag off.
        with pytest.raises(HTTPException) as exc:
            await list_recycle_bin_images(admin, session, limit=50, offset=0)
        assert exc.value.status_code == 404
