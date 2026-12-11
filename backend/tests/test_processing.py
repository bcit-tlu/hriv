"""Tests for the image processing pipeline."""

import asyncio
import errno
import os
import sys
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

# Ensure pyvips can be imported even when libvips is not installed (CI)
if "pyvips" not in sys.modules:
    sys.modules["pyvips"] = MagicMock()
    sys.modules["pyvips.enums"] = MagicMock()

from app.models import CollectionImage, Image, SourceImage
from app.processing import (
    REBUILD_SCOPE_ALL,
    REBUILD_SCOPE_MISSING,
    REBUILD_SCOPE_MISSING_STALE,
    REBUILD_SCOPE_STALE,
    PreparedTileRebuild,
    ProgressTracker,
    PromotedTileRebuild,
    TileGenerationCancellation,
    TileRebuildSource,
    _await_without_interruption,
    _best_effort_source_checksum,
    _detect_openslide_pyramid,
    _detect_tiff_pyramid,
    _estimate_tile_count,
    _extract_tiff_resolution,
    _flush_tracker_progress,
    _get_float_field,
    _processing_failure_message,
    _tile_source_id_from_url,
    detect_pyramid_info,
    discard_prepared_tile_rebuild,
    finish_promoted_tile_rebuild,
    generate_tiles,
    prepare_source_image_tile_rebuild,
    process_replace_image,
    process_source_image,
    promote_source_image_tile_rebuild,
    rebuild_source_image_tiles,
    reconcile_stale_source_images,
    rollback_promoted_tile_rebuild,
    select_rebuild_targets,
    tiles_present_on_disk,
)


@pytest.fixture(autouse=True)
def _patch_collection_membership(monkeypatch: pytest.MonkeyPatch) -> None:
    """image_ids_in_collections runs a real SELECT (#1527); unit tests
    mock the session, so default it to "no membership" — a test that wants a
    member image installs its own return value."""
    monkeypatch.setattr(
        "app.processing.image_ids_in_collections",
        AsyncMock(return_value=set()),
    )


@pytest.fixture(autouse=True)
def _patch_measurement_scan(monkeypatch: pytest.MonkeyPatch) -> AsyncMock:
    """The post-processing measurement scan has its own tests."""
    scan = AsyncMock()
    monkeypatch.setattr("app.processing.scan_after_processing", scan)
    return scan


# ── ProgressTracker tests ────────────────────────────────


def test_progress_tracker_initial_values() -> None:
    """ProgressTracker starts at 0 with empty message."""
    tracker = ProgressTracker()
    progress, message = tracker.get()
    assert progress == 0
    assert message == ""


def test_progress_tracker_set_and_get() -> None:
    """set() updates progress and message; get() returns them."""
    tracker = ProgressTracker()
    tracker.set(42, "Generating tiles")
    progress, message = tracker.get()
    assert progress == 42
    assert message == "Generating tiles"


def test_progress_tracker_empty_message_preserves_previous() -> None:
    """set() with empty message keeps the previous message."""
    tracker = ProgressTracker()
    tracker.set(10, "Loading")
    tracker.set(50)  # no message
    progress, message = tracker.get()
    assert progress == 50
    assert message == "Loading"


async def test_flush_tracker_progress_writes_changed_progress() -> None:
    """Changed tracker values are persisted to the SourceImage row."""
    src = SimpleNamespace(
        progress=0, status_message="", updated_at=None,
    )
    progress_db = AsyncMock()
    progress_db.get = AsyncMock(return_value=src)
    progress_db.commit = AsyncMock()
    progress_db.__aenter__ = AsyncMock(return_value=progress_db)
    progress_db.__aexit__ = AsyncMock(return_value=False)

    tracker = ProgressTracker()
    tracker.set(42, "Generating tiles")
    stop_event = asyncio.Event()

    with patch("app.processing.async_session", return_value=progress_db):
        flusher = asyncio.create_task(
            _flush_tracker_progress(
                1, tracker, stop_event,
                flush_failed_event="processing.progress_flush_failed",
            )
        )
        await asyncio.sleep(1.7)  # allow one flush interval to run
        stop_event.set()
        assert (await flusher) is None

    assert src.progress == 42
    assert src.status_message == "Generating tiles"
    progress_db.commit.assert_awaited()


async def test_flush_tracker_progress_heartbeats_unchanged_progress() -> None:
    """Flat progress still bumps updated_at so the row never goes stale."""
    src = SimpleNamespace(
        progress=10, status_message="Generating tiles", updated_at=None,
    )
    progress_db = AsyncMock()
    progress_db.get = AsyncMock(return_value=src)
    progress_db.commit = AsyncMock()
    progress_db.__aenter__ = AsyncMock(return_value=progress_db)
    progress_db.__aexit__ = AsyncMock(return_value=False)

    # Tracker matches the flusher's initial last-seen values, so every
    # poll takes the heartbeat-only path.
    tracker = ProgressTracker()
    stop_event = asyncio.Event()

    with patch("app.processing.async_session", return_value=progress_db):
        flusher = asyncio.create_task(
            _flush_tracker_progress(
                1, tracker, stop_event,
                flush_failed_event="processing.progress_flush_failed",
            )
        )
        await asyncio.sleep(1.7)  # allow one flush interval to run
        stop_event.set()
        assert (await flusher) is None

    assert src.updated_at is not None
    assert src.progress == 10
    assert src.status_message == "Generating tiles"
    progress_db.commit.assert_awaited()


def test_progress_tracker_thread_safety() -> None:
    """Concurrent set/get calls don't corrupt state."""
    import threading

    tracker = ProgressTracker()
    errors: list[str] = []

    def writer() -> None:
        for i in range(200):
            tracker.set(i % 101, f"step-{i}")

    def reader() -> None:
        for _ in range(200):
            p, m = tracker.get()
            if not (0 <= p <= 200):
                errors.append(f"bad progress: {p}")
            if not isinstance(m, str):
                errors.append(f"bad message type: {type(m)}")

    threads = [threading.Thread(target=writer) for _ in range(3)]
    threads += [threading.Thread(target=reader) for _ in range(3)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert errors == []


# ── _estimate_tile_count tests ───────────────────────────


def test_estimate_tile_count_1x1() -> None:
    """A 1x1 image has exactly 1 tile (the level-0 tile)."""
    assert _estimate_tile_count(1, 1) == 1


def test_estimate_tile_count_small_image() -> None:
    """An image smaller than tile_size produces 1 tile per level."""
    # 100x100 with default tile_size=254 -> each level is a single tile
    count = _estimate_tile_count(100, 100)
    assert count >= 1
    # 100x100 -> levels: 100x100, 50x50, 25x25, 13x13, 7x7, 4x4, 2x2, 1x1
    # each level has exactly 1 tile since all <= 254
    assert count == 8


def test_estimate_tile_count_large_image() -> None:
    """A 1024x768 image produces a reasonable number of tiles."""
    count = _estimate_tile_count(1024, 768)
    # Should have multiple tiles at the highest resolution level
    assert count > 10


def test_estimate_tile_count_custom_tile_size() -> None:
    """Custom tile_size changes the count."""
    default = _estimate_tile_count(1024, 1024)
    smaller_tiles = _estimate_tile_count(1024, 1024, tile_size=128)
    # Smaller tiles -> more tiles
    assert smaller_tiles > default


# ── generate_tiles tests ─────────────────────────────────


def test_generate_tiles_calls_pyvips(tmp_path) -> None:
    """generate_tiles invokes pyvips dzsave and thumbnail."""
    source_path = str(tmp_path / "input.tiff")
    output_dir = str(tmp_path / "output")

    mock_image = MagicMock()
    mock_image.width = 1024
    mock_image.height = 768

    with patch("app.processing.pyvips") as mock_pyvips:
        mock_pyvips.Image.new_from_file.return_value = mock_image
        mock_thumb = MagicMock()
        mock_pyvips.Image.thumbnail.return_value = mock_thumb

        dzi_rel, thumb_rel, width, height = generate_tiles(source_path, output_dir)

    assert dzi_rel == "image.dzi"
    assert thumb_rel == "thumbnail.jpeg"
    assert width == 1024
    assert height == 768
    mock_image.dzsave.assert_called_once()
    mock_pyvips.Image.thumbnail.assert_called_once_with(
        source_path, 256, height=256, crop="centre",
    )
    mock_thumb.jpegsave.assert_called_once()


def test_processing_failure_message_for_enospc() -> None:
    """ENOSPC failures are surfaced as a storage-capacity problem."""
    exc = OSError(errno.ENOSPC, "No space left on device")
    assert _processing_failure_message(exc) == (
        "Insufficient storage — the tiles volume is full"
    )


def test_processing_failure_message_for_pyvips_enospc() -> None:
    """libvips ENOSPC failures (pyvips.Error, no errno) are also detected."""
    exc = Exception(
        "unable to call dzsave\n  write error: No space left on device"
    )
    assert _processing_failure_message(exc) == (
        "Insufficient storage — the tiles volume is full"
    )
    assert _processing_failure_message(exc, replacement=True) == (
        "Insufficient storage — the tiles volume is full"
    )


def test_processing_failure_message_includes_exception_text() -> None:
    """Non-ENOSPC failures surface the underlying error text."""
    exc = Exception("something else broke")
    assert _processing_failure_message(exc) == (
        "Tile generation failed: something else broke"
    )
    assert _processing_failure_message(exc, replacement=True) == (
        "Image replacement failed: something else broke"
    )


def test_processing_failure_message_for_unreadable_image() -> None:
    """A corrupt/unreadable image keeps the libvips diagnosis, minus paths."""
    exc = Exception(
        "unable to call dzsave\n  /srv/hriv/source-images/broken.tif: "
        "is not a known file format"
    )
    assert _processing_failure_message(exc) == (
        "Tile generation failed: unable to call dzsave broken.tif: "
        "is not a known file format"
    )


def test_processing_failure_message_uses_uploaded_filename() -> None:
    """The generated storage name is swapped for the name the admin uploaded."""
    src = SourceImage(
        original_filename="slide-a.tif",
        stored_path="/srv/hriv/source-images/7bdf96e6.tif",
        status="failed",
    )
    exc = Exception(
        'unable to load from file /srv/hriv/source-images/7bdf96e6.tif\n'
        '  VipsForeignLoad: "7bdf96e6.tif" is not a known file format'
    )
    assert _processing_failure_message(exc, src=src) == (
        "Tile generation failed: unable to load from file slide-a.tif "
        'VipsForeignLoad: "slide-a.tif" is not a known file format'
    )


def test_processing_failure_message_redacts_paths_with_spaces() -> None:
    """Paths containing spaces or non-ASCII segments are reduced to a basename."""
    exc = Exception("/srv/hriv/source images/échantillon 1.tif: unsupported")
    assert _processing_failure_message(exc) == (
        "Tile generation failed: échantillon 1.tif: unsupported"
    )


def test_processing_failure_message_redacts_each_path_separately() -> None:
    """Prose between two absolute paths survives redaction."""
    exc = Exception(
        "copy /srv/hriv/source images/a.tif failed reading "
        "/var/lib/hriv/tiles/b.dzi: permission denied"
    )
    assert _processing_failure_message(exc) == (
        "Tile generation failed: copy a.tif failed reading b.dzi: permission denied"
    )


def test_processing_failure_message_truncates_long_details() -> None:
    """Very long error text is truncated instead of flooding the snackbar."""
    message = _processing_failure_message(Exception("x" * 500))
    detail = message.removeprefix("Tile generation failed: ")
    assert len(detail) == 300
    assert detail.endswith("…")


def test_processing_failure_message_without_text() -> None:
    """An exception with no message falls back to its type name."""
    assert _processing_failure_message(RuntimeError()) == (
        "Tile generation failed: RuntimeError"
    )


async def test_process_source_image_not_found() -> None:
    """When source image is not found, processing returns early."""
    mock_session = AsyncMock()
    mock_session.get.return_value = None
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        await process_source_image(999)

    # Should have attempted to get and then returned
    mock_session.get.assert_awaited_once()


async def test_process_source_image_skips_terminal_row() -> None:
    """A late child cannot overwrite a terminal source-image result."""
    src = SimpleNamespace(id=100, status="failed", uploaded_by=None)
    mock_session = AsyncMock()
    mock_session.get.return_value = src
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        await process_source_image(100)

    mock_session.commit.assert_not_awaited()


async def test_process_replace_image_skips_terminal_row() -> None:
    """A late replacement child cannot overwrite a terminal source result."""
    src = SimpleNamespace(id=101, status="completed")
    mock_session = AsyncMock()
    mock_session.get.return_value = src
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        await process_replace_image(101, 202)

    mock_session.commit.assert_not_awaited()


async def test_process_replace_image_aborts_when_target_binned_mid_job() -> None:
    """A delete racing a replacement must not erase restorable data (#2087):
    the re-locked row is re-checked, and a binned target fails the job
    before annotations/Markers are cleared."""
    src = SimpleNamespace(
        id=101,
        original_filename="repl.tiff",
        stored_path="/data/source_images/repl.tiff",
        status="pending",
        progress=0,
        status_message=None,
        error_message=None,
        uploaded_by=None,
        file_size=None,
    )
    img = SimpleNamespace(
        id=202,
        name="Target",
        deleted_at=None,
        tile_sources="/api/tiles/55/image.dzi",
        thumb="/api/tiles/55/thumbnail.jpeg",
        metadata_={"canvas_annotations": [{"id": "a1"}]},
        version=3,
        width=10,
        height=10,
        file_size=100,
        category_id=5,
        home_collection_id=None,
    )
    mock_session = AsyncMock()

    def _get_side_effect(model, key):
        if model is SourceImage:
            return src
        if model is Image:
            return img
        return None

    mock_session.get.side_effect = _get_side_effect
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    async def _bin_on_refresh(obj, with_for_update=False):
        obj.deleted_at = datetime.now(timezone.utc)

    mock_session.refresh = AsyncMock(side_effect=_bin_on_refresh)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.generate_tiles", return_value=("image.dzi", "thumbnail.jpeg", 1024, 768)):
            with patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)):
                with patch("app.processing.settings") as mock_settings:
                    mock_settings.tiles_dir = "/data/tiles"
                    await process_replace_image(101, 202)

    assert src.status == "failed"
    assert src.error_message == "Target image no longer exists."
    # Nothing restorable was destroyed: metadata and version untouched.
    assert img.metadata_["canvas_annotations"] == [{"id": "a1"}]
    assert img.version == 3


async def test_process_source_image_success(
    caplog: pytest.LogCaptureFixture, _patch_measurement_scan: AsyncMock
) -> None:
    """Successful processing creates Image and emits a lifecycle event."""
    caplog.set_level("INFO", logger="app.processing")
    src = SimpleNamespace(
        id=1,
        original_filename="test.tiff",
        stored_path="/data/source_images/test.tiff",
        status="pending",
        progress=0,
        name="Test Image",
        category_id=5,
        home_collection_id=None,
        copyright="CC",
        description="a note",
        instructor_note="a staff note",
        active=True,
        image_id=None,
        uploaded_by=7,
        file_size=5242880,
    )

    uploader = SimpleNamespace(id=7, role="admin", metadata_={"synthetic": True})

    mock_session = AsyncMock()

    def _get_side_effect(model, key):
        if model is SourceImage:
            return src
        return uploader

    mock_session.get.side_effect = _get_side_effect
    captured_image = {}

    def capture_add(obj):
        if hasattr(obj, "file_size"):
            captured_image["image"] = obj

    async def assign_image_id() -> None:
        captured_image["image"].id = 99

    mock_session.add = MagicMock(side_effect=capture_add)
    mock_session.flush = AsyncMock(side_effect=assign_image_id)
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.generate_tiles", return_value=("image.dzi", "thumbnail.jpeg", 1024, 768)):
            with patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)):
                with patch("app.processing.settings") as mock_settings:
                    mock_settings.tiles_dir = "/data/tiles"
                    await process_source_image(1)

    assert src.status == "completed"
    assert captured_image["image"].file_size == 5242880
    assert captured_image["image"].description == "a note"
    assert captured_image["image"].instructor_note == "a staff note"
    # Tile-cache provenance is recorded on success.
    from app.tile_provenance import current_tile_settings_hash

    assert src.tile_settings_hash == current_tile_settings_hash()
    assert src.tiles_generated_at is not None
    # The fake stored_path does not exist, so the checksum is best-effort None.
    assert src.source_checksum is None
    lifecycle_log = next(
        record
        for record in caplog.records
        if record.message == "Image upload processed successfully"
    )
    assert getattr(lifecycle_log, "event.name") == "image.upload.processed"
    assert getattr(lifecycle_log, "event.outcome") == "success"
    assert getattr(lifecycle_log, "image.id") == 99
    assert getattr(lifecycle_log, "image.name") == "Test Image"
    assert getattr(lifecycle_log, "source_image.original_filename") == "test.tiff"
    assert getattr(lifecycle_log, "user.id") == 7
    assert getattr(lifecycle_log, "user.role") == "admin"
    assert getattr(lifecycle_log, "event.synthetic") is True
    _patch_measurement_scan.assert_awaited_once()
    assert _patch_measurement_scan.await_args.args[1] == 99


async def test_process_source_image_homes_image_in_collection(
    _patch_measurement_scan: AsyncMock,
) -> None:
    """A persisted ``home_collection_id`` lands on the created Image, and
    the rule-6 membership row is created in the same transaction (#2094)."""
    src = SimpleNamespace(
        id=1,
        original_filename="test.tiff",
        stored_path="/data/source_images/test.tiff",
        status="pending",
        progress=0,
        name="Test Image",
        category_id=None,
        home_collection_id=12,
        copyright=None,
        description=None,
        instructor_note=None,
        active=True,
        image_id=None,
        uploaded_by=None,
        file_size=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=src)
    added: list = []

    async def assign_image_id() -> None:
        added[0].id = 99

    mock_session.add = MagicMock(side_effect=lambda obj: added.append(obj))
    mock_session.flush = AsyncMock(side_effect=assign_image_id)
    # ensure_home_membership probes: no existing link, then max sort_order.
    mock_session.scalar = AsyncMock(side_effect=[None, 0])
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.generate_tiles", return_value=("image.dzi", "thumbnail.jpeg", 1024, 768)):
            with patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)):
                with patch("app.processing.settings") as mock_settings:
                    mock_settings.tiles_dir = "/data/tiles"
                    await process_source_image(1)

    assert src.status == "completed"
    image = added[0]
    assert image.home_collection_id == 12
    assert image.category_id is None
    membership = next(
        obj for obj in added if isinstance(obj, CollectionImage)
    )
    assert membership.collection_id == 12
    assert membership.image_id == 99
    assert membership.sort_order == 0


async def test_process_source_image_failure_keeps_home_destination(
    _patch_measurement_scan: AsyncMock,
) -> None:
    """A failed homing upload keeps its destination on the SourceImage row,
    so a later retry re-homes to the same collection (#2094)."""
    src = SimpleNamespace(
        id=2,
        original_filename="bad.tiff",
        stored_path="/data/source_images/bad.tiff",
        status="pending",
        progress=0,
        name=None,
        category_id=None,
        home_collection_id=12,
        copyright=None,
        description=None,
        instructor_note=None,
        active=True,
        image_id=None,
        uploaded_by=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=src)
    mock_session.add = MagicMock()
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.asyncio.to_thread", side_effect=RuntimeError("VIPS error")):
            with patch("app.processing.settings") as mock_settings:
                mock_settings.tiles_dir = "/data/tiles"
                await process_source_image(2)

    assert src.status == "failed"
    assert src.image_id is None
    # The destination survives the failure — nothing clears it.
    assert src.home_collection_id == 12
    _patch_measurement_scan.assert_not_awaited()


async def test_process_source_image_uploader_deleted(caplog: pytest.LogCaptureFixture) -> None:
    """A uploader deleted before the lifecycle event is emitted is logged as unknown."""
    caplog.set_level("INFO", logger="app.processing")
    src = SimpleNamespace(
        id=1,
        original_filename="test.tiff",
        stored_path="/data/source_images/test.tiff",
        status="pending",
        progress=0,
        name="Test Image",
        category_id=5,
        home_collection_id=None,
        copyright="CC",
        description="a note",
        instructor_note=None,
        active=True,
        image_id=None,
        uploaded_by=7,
        file_size=5242880,
    )

    def _get_side_effect(model, key):
        if model is SourceImage:
            return src
        return None

    mock_session = AsyncMock()
    mock_session.get.side_effect = _get_side_effect
    captured_image: dict = {}

    def capture_add(obj):
        if hasattr(obj, "file_size"):
            captured_image["image"] = obj

    async def assign_image_id() -> None:
        captured_image["image"].id = 99

    mock_session.add = MagicMock(side_effect=capture_add)
    mock_session.flush = AsyncMock(side_effect=assign_image_id)
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.generate_tiles", return_value=("image.dzi", "thumbnail.jpeg", 1024, 768)):
            with patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)):
                with patch("app.processing.settings") as mock_settings:
                    mock_settings.tiles_dir = "/data/tiles"
                    await process_source_image(1)

    lifecycle_log = next(
        record
        for record in caplog.records
        if record.message == "Image upload processed successfully"
    )
    assert getattr(lifecycle_log, "event.name") == "image.upload.processed"
    assert not hasattr(lifecycle_log, "user.id")
    assert not hasattr(lifecycle_log, "user.role")
    assert getattr(lifecycle_log, "event.synthetic") is False


async def test_process_source_image_uploader_reflected_at_event_time(caplog: pytest.LogCaptureFixture) -> None:
    """The lifecycle log reads the uploader's current role/synthetic metadata at event time."""
    caplog.set_level("INFO", logger="app.processing")
    src = SimpleNamespace(
        id=1,
        original_filename="test.tiff",
        stored_path="/data/source_images/test.tiff",
        status="pending",
        progress=0,
        name="Test Image",
        category_id=5,
        home_collection_id=None,
        copyright="CC",
        description="a note",
        instructor_note=None,
        active=True,
        image_id=None,
        uploaded_by=7,
        file_size=5242880,
    )

    uploader = SimpleNamespace(id=7, role="student", metadata_={"synthetic": False})

    def _get_side_effect(model, key):
        if model is SourceImage:
            return src
        return uploader

    mock_session = AsyncMock()
    mock_session.get.side_effect = _get_side_effect
    captured_image: dict = {}

    def capture_add(obj):
        if hasattr(obj, "file_size"):
            captured_image["image"] = obj

    async def assign_image_id() -> None:
        captured_image["image"].id = 99

    mock_session.add = MagicMock(side_effect=capture_add)
    mock_session.flush = AsyncMock(side_effect=assign_image_id)
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.generate_tiles", return_value=("image.dzi", "thumbnail.jpeg", 1024, 768)):
            with patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)):
                with patch("app.processing.settings") as mock_settings:
                    mock_settings.tiles_dir = "/data/tiles"
                    await process_source_image(1)

    lifecycle_log = next(
        record
        for record in caplog.records
        if record.message == "Image upload processed successfully"
    )
    assert getattr(lifecycle_log, "user.id") == 7
    assert getattr(lifecycle_log, "user.role") == "student"
    assert getattr(lifecycle_log, "event.synthetic") is False


async def test_process_source_image_uploader_lookup_exception(caplog: pytest.LogCaptureFixture) -> None:
    """A failing uploader lookup does not roll back a successfully committed image."""
    caplog.set_level("INFO", logger="app.processing")
    src = SimpleNamespace(
        id=1,
        original_filename="test.tiff",
        stored_path="/data/source_images/test.tiff",
        status="pending",
        progress=0,
        name="Test Image",
        category_id=5,
        home_collection_id=None,
        copyright="CC",
        description="a note",
        instructor_note=None,
        active=True,
        image_id=None,
        uploaded_by=7,
        file_size=5242880,
    )

    def _get_side_effect(model, key):
        if model is SourceImage:
            return src
        raise RuntimeError("DB unavailable")

    mock_session = AsyncMock()
    mock_session.get.side_effect = _get_side_effect
    captured_image: dict = {}

    def capture_add(obj):
        if hasattr(obj, "file_size"):
            captured_image["image"] = obj

    async def assign_image_id() -> None:
        captured_image["image"].id = 99

    mock_session.add = MagicMock(side_effect=capture_add)
    mock_session.flush = AsyncMock(side_effect=assign_image_id)
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.generate_tiles", return_value=("image.dzi", "thumbnail.jpeg", 1024, 768)):
            with patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)):
                with patch("app.processing.settings") as mock_settings:
                    mock_settings.tiles_dir = "/data/tiles"
                    await process_source_image(1)

    assert src.status == "completed"
    lifecycle_log = next(
        record
        for record in caplog.records
        if record.message == "Image upload processed successfully"
    )
    assert getattr(lifecycle_log, "event.name") == "image.upload.processed"
    assert not hasattr(lifecycle_log, "user.id")
    assert getattr(lifecycle_log, "event.synthetic") is False
    warning = next(
        record
        for record in caplog.records
        if record.message == "Failed to resolve uploader for lifecycle event"
    )
    assert warning.source_image_id == src.id


async def test_process_source_image_failure(_patch_measurement_scan: AsyncMock) -> None:
    """When tile generation fails, source image is marked as failed."""
    src = SimpleNamespace(
        id=2,
        original_filename="bad.tiff",
        stored_path="/data/source_images/bad.tiff",
        status="pending",
        progress=0,
        name=None,
        category_id=None, home_collection_id=None,
        copyright=None,
        description=None,
        instructor_note=None,
        active=True,
        image_id=None,
        uploaded_by=None,
    )

    call_count = 0

    mock_session = AsyncMock()

    def get_side_effect(model, id_val):
        nonlocal call_count
        call_count += 1
        return src

    mock_session.get = AsyncMock(side_effect=get_side_effect)
    mock_session.add = MagicMock()
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.asyncio.to_thread", side_effect=RuntimeError("VIPS error")):
            with patch("app.processing.settings") as mock_settings:
                mock_settings.tiles_dir = "/data/tiles"
                await process_source_image(2)

    assert src.status == "failed"
    assert src.error_message is not None
    _patch_measurement_scan.assert_not_awaited()


async def test_process_source_image_enospc_failure() -> None:
    """Tile-generation ENOSPC failures are surfaced clearly."""
    src = SimpleNamespace(
        id=3,
        original_filename="full.svs",
        stored_path="/data/source_images/full.svs",
        status="pending",
        progress=0,
        name=None,
        category_id=None, home_collection_id=None,
        copyright=None,
        description=None,
        instructor_note=None,
        active=True,
        image_id=None,
        uploaded_by=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=src)
    mock_session.add = MagicMock()
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    with patch("app.processing.async_session", return_value=mock_session):
        with patch(
            "app.processing.asyncio.to_thread",
            side_effect=OSError(errno.ENOSPC, "No space left on device"),
        ):
            with patch("app.processing.settings") as mock_settings:
                mock_settings.tiles_dir = "/data/tiles"
                await process_source_image(3)

    assert src.status == "failed"
    assert src.error_message == "Insufficient storage — the tiles volume is full"


# ── _best_effort_source_checksum tests ───────────────────


async def test_best_effort_source_checksum_returns_value(tmp_path) -> None:
    """Returns the underlying checksum when computation succeeds."""
    path = tmp_path / "src.bin"
    path.write_bytes(b"data")
    result = await _best_effort_source_checksum(str(path))
    assert result is not None
    assert len(result) == 64


async def test_best_effort_source_checksum_swallows_dispatch_error() -> None:
    """A to_thread dispatch failure degrades to None rather than raising."""
    with patch(
        "app.processing.asyncio.to_thread",
        side_effect=RuntimeError("thread pool exhausted"),
    ):
        result = await _best_effort_source_checksum("/whatever")
    assert result is None


# ── reconcile_stale_source_images tests ──────────────────


async def test_reconcile_stale_source_images_updates_stale() -> None:
    """Stale processing and pending source images are marked failed."""
    mock_row = MagicMock()
    mock_row.__getitem__ = lambda self, i: 42  # id=42
    mock_result = MagicMock()
    mock_result.all.return_value = [mock_row]

    session = AsyncMock()
    session.execute = AsyncMock(return_value=mock_result)

    with patch(
        "app.processing.collect_queue_state",
        new_callable=AsyncMock,
        return_value={"queue_up": True, "worker_up": True, "depth": 0},
    ), patch(
        "app.worker.get_pool",
        new_callable=AsyncMock,
        return_value=AsyncMock(zcount=AsyncMock(return_value=0)),
    ):
        count = await reconcile_stale_source_images(
            session,
            stale_after_seconds=900,
            pending_stale_after_seconds=3600,
        )
    assert count == 2
    assert session.execute.await_count == 2
    session.commit.assert_awaited_once()


async def test_reconcile_stale_source_images_forwards_current_job_id() -> None:
    """The sweep's own arq job ID is forwarded to collect_queue_state so the
    cron job's in-flight queue entry doesn't block pending-row reconciliation
    (see worker.reconciliation_sweep_task)."""
    processing_result = MagicMock()
    processing_result.all.return_value = []
    pending_result = MagicMock()
    pending_result.all.return_value = []
    session = AsyncMock()
    session.execute = AsyncMock(side_effect=[processing_result, pending_result])

    queue_state_mock = AsyncMock(
        return_value={"queue_up": True, "worker_up": True, "depth": 0}
    )
    with patch(
        "app.processing.collect_queue_state", queue_state_mock
    ), patch(
        "app.worker.get_pool",
        new_callable=AsyncMock,
        return_value=AsyncMock(zcount=AsyncMock(return_value=0)),
    ):
        await reconcile_stale_source_images(
            session,
            stale_after_seconds=900,
            pending_stale_after_seconds=3600,
            current_job_id="reconciliation_sweep_task:123",
        )

    queue_state_mock.assert_awaited_once_with(
        exclude_job_ids={"reconciliation_sweep_task:123"}
    )


async def test_reconcile_processing_survives_coordinator_liveness_read_failure() -> None:
    """A Redis liveness failure does not skip processing-row reconciliation."""
    mock_row = MagicMock()
    mock_row.__getitem__ = lambda self, i: 42
    processing_result = MagicMock()
    processing_result.all.return_value = [mock_row]
    session = AsyncMock()
    session.execute = AsyncMock(return_value=processing_result)
    pool = AsyncMock()
    pool.zcount.side_effect = RuntimeError("Redis unavailable")

    with patch(
        "app.processing.collect_queue_state",
        new_callable=AsyncMock,
        return_value={"queue_up": True, "worker_up": True, "depth": 0},
    ), patch(
        "app.worker.get_pool",
        new_callable=AsyncMock,
        return_value=pool,
    ):
        count = await reconcile_stale_source_images(
            session,
            stale_after_seconds=900,
            pending_stale_after_seconds=3600,
        )

    assert count == 1
    assert session.execute.await_count == 1
    session.commit.assert_awaited_once()


async def test_reconcile_pending_cutoff_is_longer_than_processing() -> None:
    """Pending queue wait uses the coordinator's longer safety bound."""
    processing_result = MagicMock()
    processing_result.all.return_value = []
    pending_result = MagicMock()
    pending_result.all.return_value = []
    session = AsyncMock()
    session.execute = AsyncMock(
        side_effect=[processing_result, pending_result],
    )

    with patch(
        "app.processing.collect_queue_state",
        new_callable=AsyncMock,
        return_value={"queue_up": True, "worker_up": True, "depth": 0},
    ), patch(
        "app.worker.get_pool",
        new_callable=AsyncMock,
        return_value=AsyncMock(zcount=AsyncMock(return_value=0)),
    ):
        await reconcile_stale_source_images(
            session,
            stale_after_seconds=900,
            pending_stale_after_seconds=3600,
        )

    processing_stmt = session.execute.await_args_list[0].args[0]
    pending_stmt = session.execute.await_args_list[1].args[0]
    processing_sql = str(processing_stmt.compile())
    pending_sql = str(pending_stmt.compile())
    assert "source_images.status = :status_1" in processing_sql
    assert "source_images.status = :status_1" in pending_sql
    assert processing_stmt.compile().params["status_1"] == "processing"
    assert pending_stmt.compile().params["status_1"] == "pending"
    assert pending_stmt.compile().params["updated_at_1"] < processing_stmt.compile().params["updated_at_1"]
    assert "processing task likely crashed" in processing_stmt.compile().params["error_message"]
    assert "processing never started" in pending_stmt.compile().params["error_message"]


async def test_reconcile_stale_source_images_no_stale() -> None:
    """When no source images are stale, nothing is updated."""
    mock_results = [MagicMock(), MagicMock()]
    for mock_result in mock_results:
        mock_result.all.return_value = []

    session = AsyncMock()
    session.execute = AsyncMock(side_effect=mock_results)

    with patch(
        "app.processing.collect_queue_state",
        new_callable=AsyncMock,
        return_value={"queue_up": True, "worker_up": True, "depth": 0},
    ), patch(
        "app.worker.get_pool",
        new_callable=AsyncMock,
        return_value=AsyncMock(zcount=AsyncMock(return_value=0)),
    ):
        count = await reconcile_stale_source_images(
            session,
            stale_after_seconds=900,
            pending_stale_after_seconds=3600,
        )
    assert count == 0
    assert session.execute.await_count == 2
    session.commit.assert_awaited_once()


@pytest.mark.parametrize(
    "queue_state",
    [
        {"queue_up": True, "worker_up": True, "depth": 2},
        {"queue_up": True, "worker_up": False, "depth": 0},
        {"queue_up": False, "worker_up": None, "depth": None},
    ],
)
async def test_reconcile_pending_requires_healthy_empty_queue(queue_state) -> None:
    """Pending rows remain queued unless Redis is healthy and empty."""
    processing_result = MagicMock()
    processing_result.all.return_value = []
    session = AsyncMock()
    session.execute = AsyncMock(return_value=processing_result)

    with patch(
        "app.processing.collect_queue_state",
        new_callable=AsyncMock,
        return_value=queue_state,
    ):
        count = await reconcile_stale_source_images(
            session,
            stale_after_seconds=900,
            pending_stale_after_seconds=3600,
        )

    assert count == 0
    assert session.execute.await_count == 1


# ── Pyramidal detection tests ────────────────────────────


def test_get_float_field_returns_value() -> None:
    """_get_float_field extracts a numeric field from a vips image."""
    img = MagicMock()
    img.get.return_value = "0.2525"
    result = _get_float_field(img, ["openslide.mpp-x"], "openslide.mpp-x")
    assert result == 0.2525


def test_get_float_field_missing_field() -> None:
    """_get_float_field returns None for a field not in the list."""
    img = MagicMock()
    result = _get_float_field(img, ["other-field"], "openslide.mpp-x")
    assert result is None


def test_get_float_field_non_numeric() -> None:
    """_get_float_field returns None for non-numeric values."""
    img = MagicMock()
    img.get.return_value = "not-a-number"
    result = _get_float_field(img, ["some-field"], "some-field")
    assert result is None


def test_detect_openslide_pyramid_svs() -> None:
    """SVS files with multiple levels are detected as pyramidal."""
    img = MagicMock()
    fields = [
        "openslide.level-count",
        "openslide.mpp-x",
        "openslide.mpp-y",
        "openslide.objective-power",
    ]
    img.get_fields.return_value = fields

    def get_side_effect(name):
        mapping = {
            "openslide.level-count": "4",
            "openslide.mpp-x": "0.2525",
            "openslide.mpp-y": "0.2525",
            "openslide.objective-power": "40",
        }
        return mapping.get(name)

    img.get.side_effect = get_side_effect

    result = _detect_openslide_pyramid("/path/to/scan.svs", img)
    assert result is not None
    assert result["is_pyramidal"] is True
    assert result["loader"] == "openslideload"
    assert result["level_count"] == 4
    assert result["mpp_x"] == 0.2525
    assert result["mpp_y"] == 0.2525
    assert result["objective_power"] == 40.0
    # scale = 1 / 0.2525 ≈ 3.9604
    assert result["measurement_scale"] == round(1.0 / 0.2525, 4)
    assert result["measurement_unit"] == "um"


def test_detect_openslide_pyramid_single_level() -> None:
    """A single-level OpenSlide image is not reported as pyramidal."""
    img = MagicMock()
    img.get_fields.return_value = ["openslide.level-count"]
    img.get.return_value = "1"

    result = _detect_openslide_pyramid("/path/to/flat.svs", img)
    assert result is None


def test_detect_openslide_pyramid_no_level_count() -> None:
    """An image without level-count field is not pyramidal."""
    img = MagicMock()
    img.get_fields.return_value = ["width", "height"]

    result = _detect_openslide_pyramid("/path/to/img.tiff", img)
    assert result is None


def test_detect_openslide_pyramid_aperio_mpp_fallback() -> None:
    """Aperio MPP is used when openslide.mpp-x is not available."""
    img = MagicMock()
    fields = [
        "openslide.level-count",
        "aperio.AppMag",
        "aperio.MPP",
    ]
    img.get_fields.return_value = fields

    def get_side_effect(name):
        mapping = {
            "openslide.level-count": "3",
            "aperio.AppMag": "20",
            "aperio.MPP": "0.5",
        }
        return mapping.get(name)

    img.get.side_effect = get_side_effect

    result = _detect_openslide_pyramid("/path/to/scan.svs", img)
    assert result is not None
    assert result["mpp_x"] == 0.5
    assert result["objective_power"] == 20.0
    assert result["measurement_scale"] == round(1.0 / 0.5, 4)
    assert result["measurement_unit"] == "um"


def test_detect_tiff_pyramid_subifd() -> None:
    """Pyramidal TIFF with SubIFDs is detected."""
    img = MagicMock()
    img.width = 4096
    img.height = 4096
    img.get_fields.return_value = []
    img.xres = 4000.0  # pixels/mm → 0.25 µm/px
    img.yres = 4000.0

    # Mock sub-IFD images at decreasing sizes
    sub0 = MagicMock()
    sub0.width = 2048
    sub0.height = 2048
    sub1 = MagicMock()
    sub1.width = 1024
    sub1.height = 1024

    def new_from_file_side_effect(path, **kwargs):
        subifd = kwargs.get("subifd")
        if subifd == 0:
            return sub0
        if subifd == 1:
            return sub1
        raise Exception("no more subifds")

    with patch("app.processing.pyvips.Image.new_from_file", side_effect=new_from_file_side_effect):
        result = _detect_tiff_pyramid("/path/to/pyramid.tiff", img)

    assert result is not None
    assert result["is_pyramidal"] is True
    assert result["loader"] == "tiffload"
    assert result["level_count"] == 3  # base + 2 subifds
    # xres=4000 px/mm → mpp = 1000/4000 = 0.25 µm/px
    assert result["mpp_x"] == 0.25
    assert result["measurement_scale"] == round(4000.0 / 1000.0, 4)
    assert result["measurement_unit"] == "um"


def test_detect_tiff_pyramid_multipage() -> None:
    """Multi-page pyramidal TIFF is detected."""
    img = MagicMock()
    img.width = 2048
    img.height = 2048
    img.xres = 0.0  # no valid resolution
    img.yres = 0.0
    fields = ["n-pages"]
    img.get_fields.return_value = fields
    img.get.return_value = "3"

    page1 = MagicMock()
    page1.width = 1024
    page1.height = 1024

    def new_from_file_side_effect(path, **kwargs):
        if kwargs.get("subifd") is not None:
            raise Exception("no subifds")
        if kwargs.get("page") == 1:
            return page1
        raise Exception("no more pages")

    with patch("app.processing.pyvips.Image.new_from_file", side_effect=new_from_file_side_effect):
        result = _detect_tiff_pyramid("/path/to/multipage.tiff", img)

    assert result is not None
    assert result["is_pyramidal"] is True
    assert result["level_count"] == 3
    # No measurement data since xres=0
    assert "measurement_scale" not in result


def test_detect_tiff_pyramid_not_pyramidal() -> None:
    """A flat TIFF (no subifds, single page) returns None."""
    img = MagicMock()
    img.width = 1024
    img.height = 768
    img.xres = 72.0
    img.yres = 72.0
    img.get_fields.return_value = []

    def new_from_file_side_effect(path, **kwargs):
        raise Exception("no subifds or pages")

    with patch("app.processing.pyvips.Image.new_from_file", side_effect=new_from_file_side_effect):
        result = _detect_tiff_pyramid("/path/to/flat.tiff", img)

    assert result is None


def test_extract_tiff_resolution_valid() -> None:
    """Resolution within microscopy range populates measurement fields."""
    img = MagicMock()
    img.xres = 2000.0  # pixels/mm → 0.5 µm/px
    img.yres = 2000.0
    fields: list[str] = []
    info: dict = {}

    _extract_tiff_resolution(img, fields, info)

    assert info["mpp_x"] == 0.5
    assert info["mpp_y"] == 0.5
    assert info["measurement_scale"] == 2.0  # 2000/1000
    assert info["measurement_unit"] == "um"


def test_extract_tiff_resolution_out_of_range() -> None:
    """Resolution outside microscopy range is not stored."""
    img = MagicMock()
    img.xres = 3.0  # pixels/mm → 333 µm/px (way too large for microscopy)
    img.yres = 3.0
    fields: list[str] = []
    info: dict = {}

    _extract_tiff_resolution(img, fields, info)

    assert "mpp_x" not in info
    assert "measurement_scale" not in info


def test_detect_pyramid_info_openslide_path() -> None:
    """detect_pyramid_info routes to openslide detector for SVS."""
    mock_img = MagicMock()
    mock_img.get_fields.return_value = ["vips-loader", "openslide.level-count"]

    def get_side_effect(name):
        if name == "vips-loader":
            return "openslideload"
        if name == "openslide.level-count":
            return "2"
        return None

    mock_img.get.side_effect = get_side_effect

    with patch("app.processing.pyvips.Image.new_from_file", return_value=mock_img):
        result = detect_pyramid_info("/path/to/scan.svs")

    assert result is not None
    assert result["loader"] == "openslideload"


def test_detect_pyramid_info_non_pyramidal() -> None:
    """detect_pyramid_info returns None for a plain JPEG."""
    mock_img = MagicMock()
    mock_img.get_fields.return_value = ["vips-loader"]
    mock_img.get.return_value = "jpegload"

    with patch("app.processing.pyvips.Image.new_from_file", return_value=mock_img):
        result = detect_pyramid_info("/path/to/photo.jpg")

    assert result is None


def test_detect_pyramid_info_file_error() -> None:
    """detect_pyramid_info returns None if the file cannot be opened."""
    with patch("app.processing.pyvips.Image.new_from_file", side_effect=Exception("file not found")):
        result = detect_pyramid_info("/nonexistent/path.tiff")

    assert result is None


async def test_process_source_image_with_pyramid_metadata() -> None:
    """Pyramidal images get measurement metadata auto-populated."""
    src = SimpleNamespace(
        id=10,
        original_filename="slide.svs",
        stored_path="/data/source_images/slide.svs",
        status="pending",
        progress=0,
        name="Slide",
        category_id=2,
        home_collection_id=None,
        copyright=None,
        description=None,
        instructor_note=None,
        active=True,
        image_id=None,
        uploaded_by=None,
        file_size=2147483648,
    )

    pyramid_info = {
        "is_pyramidal": True,
        "loader": "openslideload",
        "level_count": 4,
        "mpp_x": 0.2525,
        "mpp_y": 0.2525,
        "objective_power": 40.0,
        "measurement_scale": 3.9604,
        "measurement_unit": "um",
    }

    mock_session = AsyncMock()
    mock_session.get.return_value = src
    captured_image = {}

    def capture_add(obj):
        if hasattr(obj, "file_size"):
            captured_image["image"] = obj
        if hasattr(obj, "metadata_"):
            captured_image["metadata"] = obj.metadata_

    mock_session.add = MagicMock(side_effect=capture_add)
    mock_session.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session.__aexit__ = AsyncMock(return_value=False)

    # asyncio.to_thread is called for both detect_pyramid_info and generate_tiles.
    # Patch detect_pyramid_info so when to_thread calls it, it returns pyramid_info.
    # Patch generate_tiles so when to_thread calls it, it returns tile results.
    with patch("app.processing.async_session", return_value=mock_session):
        with patch("app.processing.generate_tiles", return_value=("image.dzi", "thumbnail.jpeg", 46000, 32914)):
            with patch("app.processing.detect_pyramid_info", return_value=pyramid_info):
                with patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)):
                    with patch("app.processing.settings") as mock_settings:
                        mock_settings.tiles_dir = "/data/tiles"
                        await process_source_image(10)

    assert src.status == "completed"
    assert captured_image["image"].file_size == 2147483648
    assert captured_image.get("metadata") is not None
    meta = captured_image["metadata"]
    assert meta["measurement_scale"] == 3.9604
    assert meta["measurement_unit"] == "um"
    assert meta["objective_power"] == 40.0
    assert meta["mpp_x"] == 0.2525
    assert meta["pyramid_detected"] is True
    assert meta["pyramid_level_count"] == 4


# ── Tile rebuild helpers (issue #735) ─────────────────────


def test_tile_source_id_from_url_valid() -> None:
    """The source id is the third path segment of a tile URL."""
    assert _tile_source_id_from_url("/api/tiles/42/image.dzi") == 42


def test_tile_source_id_from_url_none_and_empty() -> None:
    """Empty / None inputs yield None rather than raising."""
    assert _tile_source_id_from_url(None) is None
    assert _tile_source_id_from_url("") is None


def test_tile_source_id_from_url_malformed() -> None:
    """A non-numeric or unexpected URL shape yields None."""
    assert _tile_source_id_from_url("/api/tiles/abc/image.dzi") is None
    assert _tile_source_id_from_url("/static/foo/bar") is None


def test_tiles_present_on_disk(tmp_path) -> None:
    """Presence is keyed on the image.dzi manifest under <tiles_dir>/<id>."""
    assert tiles_present_on_disk(str(tmp_path), 7) is False
    src_dir = tmp_path / "7"
    src_dir.mkdir()
    (src_dir / "image.dzi").write_text("<Image/>")
    assert tiles_present_on_disk(str(tmp_path), 7) is True


def _rebuild_session(sources, images):
    """Build a mock async session for select_rebuild_targets tests.

    *images* maps image_id -> Image-like object returned by ``session.get``.
    """
    session = AsyncMock()
    exec_result = MagicMock()
    exec_result.scalars.return_value.all.return_value = sources
    session.execute = AsyncMock(return_value=exec_result)
    session.get = AsyncMock(side_effect=lambda model, id_val: images.get(id_val))
    return session


async def test_select_rebuild_targets_missing_only() -> None:
    """Scope 'missing' selects only sources without on-disk tiles."""
    current = "current-hash"
    src_present = SimpleNamespace(id=1, image_id=10, tile_settings_hash=current)
    src_missing = SimpleNamespace(id=2, image_id=20, tile_settings_hash=current)
    images = {
        10: SimpleNamespace(tile_sources="/api/tiles/1/image.dzi", deleted_at=None),
        20: SimpleNamespace(tile_sources="/api/tiles/2/image.dzi", deleted_at=None),
    }
    session = _rebuild_session([src_present, src_missing], images)

    def present(_tiles_dir, src_id):
        return src_id == 1  # only #1 has tiles on disk

    with (
        patch("app.processing.current_tile_settings_hash", return_value=current),
        patch("app.processing.tiles_present_on_disk", side_effect=present),
        patch("app.processing.settings") as ms,
    ):
        ms.tiles_dir = "/data/tiles"
        targets = await select_rebuild_targets(session, scope=REBUILD_SCOPE_MISSING)

    assert [t.id for t in targets] == [2]


async def test_select_rebuild_targets_stale_only() -> None:
    """Scope 'stale' selects present sources whose settings hash differs."""
    current = "current-hash"
    src_fresh = SimpleNamespace(id=1, image_id=10, tile_settings_hash=current)
    src_stale = SimpleNamespace(id=2, image_id=20, tile_settings_hash="old")
    images = {
        10: SimpleNamespace(tile_sources="/api/tiles/1/image.dzi", deleted_at=None),
        20: SimpleNamespace(tile_sources="/api/tiles/2/image.dzi", deleted_at=None),
    }
    session = _rebuild_session([src_fresh, src_stale], images)

    with (
        patch("app.processing.current_tile_settings_hash", return_value=current),
        patch("app.processing.tiles_present_on_disk", return_value=True),
        patch("app.processing.settings") as ms,
    ):
        ms.tiles_dir = "/data/tiles"
        targets = await select_rebuild_targets(session, scope=REBUILD_SCOPE_STALE)

    assert [t.id for t in targets] == [2]


async def test_select_rebuild_targets_skips_superseded_source() -> None:
    """A source not referenced by its image (e.g. after a replace) is skipped."""
    current = "current-hash"
    # Image points at source #2, so the stale, missing source #1 is superseded.
    old_src = SimpleNamespace(id=1, image_id=10, tile_settings_hash="old")
    new_src = SimpleNamespace(id=2, image_id=10, tile_settings_hash=current)
    images = {10: SimpleNamespace(tile_sources="/api/tiles/2/image.dzi", deleted_at=None)}
    session = _rebuild_session([old_src, new_src], images)

    with (
        patch("app.processing.current_tile_settings_hash", return_value=current),
        patch("app.processing.tiles_present_on_disk", return_value=True),
        patch("app.processing.settings") as ms,
    ):
        ms.tiles_dir = "/data/tiles"
        targets = await select_rebuild_targets(
            session, scope=REBUILD_SCOPE_MISSING_STALE,
        )

    # #1 is superseded (excluded); #2 is current (skipped) → nothing to do.
    assert targets == []


async def test_select_rebuild_targets_all_scope_includes_current() -> None:
    """Scope 'all' force-includes even present + fresh tile sets."""
    current = "current-hash"
    src = SimpleNamespace(id=1, image_id=10, tile_settings_hash=current)
    images = {10: SimpleNamespace(tile_sources="/api/tiles/1/image.dzi", deleted_at=None)}
    session = _rebuild_session([src], images)

    with (
        patch("app.processing.current_tile_settings_hash", return_value=current),
        patch("app.processing.tiles_present_on_disk", return_value=True),
        patch("app.processing.settings") as ms,
    ):
        ms.tiles_dir = "/data/tiles"
        targets = await select_rebuild_targets(session, scope=REBUILD_SCOPE_ALL)

    assert [t.id for t in targets] == [1]


async def test_select_rebuild_targets_invalid_scope_raises() -> None:
    """An unknown scope is rejected."""
    session = _rebuild_session([], {})
    with pytest.raises(ValueError, match="Unknown rebuild scope"):
        await select_rebuild_targets(session, scope="bogus")


def _prepared_tile_rebuild() -> PreparedTileRebuild:
    return PreparedTileRebuild(
        source=TileRebuildSource(
            source_image_id=5,
            image_id=10,
            stored_path="/data/source_images/5.tiff",
        ),
        temporary_dir="/data/tiles/.rebuild-5-prepared",
        output_dir="/data/tiles/5",
        dzi_rel="image.dzi",
        thumb_rel="thumbnail.jpeg",
        image_width=1024,
        image_height=768,
        source_checksum="source-checksum",
        tile_settings_hash="tile-settings-hash",
    )


async def test_prepare_source_image_tile_rebuild_success() -> None:
    """Preparation generates a unique temporary artifact without a session."""
    source = TileRebuildSource(
        source_image_id=5,
        image_id=10,
        stored_path="/data/source_images/5.tiff",
    )

    events = []

    def generate(*_args):
        events.append("generate")
        return "image.dzi", "thumbnail.jpeg", 1024, 768

    def current_hash():
        events.append("hash")
        return "settings-before-generation"

    with (
        patch(
            "app.processing.generate_tiles",
            side_effect=generate,
        ) as mock_generate,
        patch(
            "app.processing._best_effort_source_checksum",
            new=AsyncMock(return_value="source-checksum"),
        ),
        patch("app.processing.current_tile_settings_hash", side_effect=current_hash),
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.settings") as ms,
        patch("app.processing.uuid4", return_value=SimpleNamespace(hex="unique")),
        patch("app.processing.os.path.isfile", return_value=True),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
    ):
        ms.tiles_dir = "/data/tiles"
        prepared = await prepare_source_image_tile_rebuild(source)

    assert prepared == PreparedTileRebuild(
        source=source,
        temporary_dir="/data/tiles/.rebuild-5-unique",
        output_dir="/data/tiles/5",
        dzi_rel="image.dzi",
        thumb_rel="thumbnail.jpeg",
        image_width=1024,
        image_height=768,
        source_checksum="source-checksum",
        tile_settings_hash="settings-before-generation",
    )
    assert events == ["hash", "generate"]
    mock_generate.assert_called_once()
    generate_args = mock_generate.call_args.args
    assert generate_args[:3] == (
        "/data/source_images/5.tiff",
        "/data/tiles/.rebuild-5-unique",
        None,
    )
    assert isinstance(generate_args[3], TileGenerationCancellation)
    mock_rmtree.assert_not_called()


async def test_prepare_source_image_tile_rebuild_cleans_failed_artifact() -> None:
    """Preparation removes its unique output when tile generation fails."""
    source = TileRebuildSource(
        source_image_id=5,
        image_id=10,
        stored_path="/data/source_images/5.tiff",
    )

    with (
        patch(
            "app.processing.generate_tiles",
            side_effect=RuntimeError("generation failed"),
        ),
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.settings") as ms,
        patch("app.processing.uuid4", return_value=SimpleNamespace(hex="failed")),
        patch("app.processing.os.path.isfile", return_value=True),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
    ):
        ms.tiles_dir = "/data/tiles"
        with pytest.raises(RuntimeError, match="generation failed"):
            await prepare_source_image_tile_rebuild(source)

    mock_rmtree.assert_called_once_with(
        "/data/tiles/.rebuild-5-failed", True,
    )


async def test_prepare_source_image_tile_rebuild_cleans_cancelled_artifact() -> None:
    """A cancellation after generation removes the prepared temp tree."""
    source = TileRebuildSource(
        source_image_id=5,
        image_id=10,
        stored_path="/data/source_images/5.tiff",
    )

    with (
        patch(
            "app.processing.generate_tiles",
            return_value=("image.dzi", "thumbnail.jpeg", 1024, 768),
        ),
        patch(
            "app.processing._best_effort_source_checksum",
            new=AsyncMock(side_effect=asyncio.CancelledError),
        ),
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.settings") as ms,
        patch("app.processing.uuid4", return_value=SimpleNamespace(hex="cancelled")),
        patch("app.processing.os.path.isfile", return_value=True),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
    ):
        ms.tiles_dir = "/data/tiles"
        with pytest.raises(asyncio.CancelledError):
            await prepare_source_image_tile_rebuild(source)

    mock_rmtree.assert_called_once_with(
        "/data/tiles/.rebuild-5-cancelled", True,
    )


async def test_prepare_source_image_tile_rebuild_stops_slow_generation() -> None:
    """Cancellation stops libvips before cleaning the temporary tree."""
    source = TileRebuildSource(
        source_image_id=5,
        image_id=10,
        stored_path="/data/source_images/5.tiff",
    )
    generation_started = asyncio.Event()
    generation_release = asyncio.Event()
    cleanup_completed = asyncio.Event()
    is_file = MagicMock(return_value=True)
    generate = MagicMock()
    remove_tree = MagicMock()
    image = MagicMock()
    image.set_kill = MagicMock(side_effect=lambda _value: generation_release.set())

    async def to_thread(fn, *args):
        if fn is is_file:
            return True
        if fn is generate:
            generation_started.set()
            cancellation = args[3]
            cancellation.bind(image)
            await generation_release.wait()
            raise RuntimeError("generation cancelled")
        if fn is remove_tree:
            remove_tree(*args)
            cleanup_completed.set()
            return None
        return fn(*args)

    with (
        patch("app.processing.asyncio.to_thread", side_effect=to_thread),
        patch("app.processing.generate_tiles", new=generate),
        patch("app.processing.os.path.isfile", new=is_file),
        patch("app.processing.shutil.rmtree", new=remove_tree),
        patch("app.processing.settings") as mocked_settings,
        patch("app.processing.uuid4", return_value=SimpleNamespace(hex="slow")),
    ):
        mocked_settings.tiles_dir = "/data/tiles"
        task = asyncio.create_task(
            prepare_source_image_tile_rebuild(source)
        )
        await generation_started.wait()
        task.cancel()

        with pytest.raises(asyncio.CancelledError):
            await asyncio.wait_for(task, timeout=0.1)

        assert cleanup_completed.is_set()

    image.set_kill.assert_called_once_with(True)
    remove_tree.assert_called_once_with(
        "/data/tiles/.rebuild-5-slow",
        True,
    )


async def test_discard_prepared_tile_rebuild_removes_temporary_tree() -> None:
    """A prepared artifact can be explicitly discarded before promotion."""
    with (
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
    ):
        await discard_prepared_tile_rebuild(_prepared_tile_rebuild())

    mock_rmtree.assert_called_once_with(
        "/data/tiles/.rebuild-5-prepared", True,
    )


@pytest.mark.parametrize("category_id", [42, None])
@pytest.mark.parametrize(
    ("image_file_size", "expected_file_size"),
    [(None, 123456), (321, 321)],
)
async def test_promote_source_image_tile_rebuild_stages_without_commit(
    category_id: int | None,
    image_file_size: int | None,
    expected_file_size: int,
) -> None:
    """Promotion swaps artifacts and mutates provenance without committing."""
    src = SimpleNamespace(
        id=5, image_id=10, stored_path="/data/source_images/5.tiff",
        source_checksum=None, tile_settings_hash=None, tiles_generated_at=None,
        file_size=123456,
    )
    img = SimpleNamespace(
        id=10,
        tile_sources="/api/tiles/5/old.dzi", thumb="old", width=1, height=1,
        version=3, category_id=category_id, home_collection_id=None, file_size=image_file_size,
    )
    session = AsyncMock()
    session.get = AsyncMock(return_value=img)
    session.commit = AsyncMock()
    prepared = _prepared_tile_rebuild()

    with (
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.os.path.isdir", return_value=False),
        patch("app.processing.os.replace") as mock_replace,
        patch(
            "app.processing.bump_browse_revision",
            new_callable=AsyncMock,
        ) as bump_revision,
    ):
        promoted = await promote_source_image_tile_rebuild(
            session, src, prepared,
        )

    assert promoted.backup_dir is None
    assert src.source_checksum == "source-checksum"
    assert src.tile_settings_hash == "tile-settings-hash"
    assert src.tiles_generated_at is not None
    assert img.tile_sources == "/api/tiles/5/image.dzi"
    assert img.thumb == "/api/tiles/5/thumbnail.jpeg"
    assert img.width == 1024
    assert img.height == 768
    assert img.file_size == expected_file_size
    assert img.version == 4
    session.get.assert_awaited_once_with(
        Image,
        10,
        with_for_update=True,
        populate_existing=True,
    )
    session.commit.assert_not_awaited()
    assert bump_revision.await_count == (1 if category_id is not None else 0)
    if category_id is not None:
        bump_revision.assert_awaited_once_with(session)
    mock_replace.assert_called_once_with(
        "/data/tiles/.rebuild-5-prepared", "/data/tiles/5",
    )


async def test_promote_source_image_tile_rebuild_rejects_changed_source() -> None:
    """Promotion rejects an artifact prepared for superseded source state."""
    src = SimpleNamespace(
        id=5,
        image_id=11,
        stored_path="/data/source_images/replacement.tiff",
    )
    session = AsyncMock()

    with (
        patch("app.processing.os.replace") as mock_replace,
        pytest.raises(ValueError, match="changed while"),
    ):
        await promote_source_image_tile_rebuild(
            session, src, _prepared_tile_rebuild(),
        )

    session.get.assert_not_awaited()
    mock_replace.assert_not_called()


async def test_promote_source_image_tile_rebuild_rejects_superseded_source() -> None:
    """Promotion rejects a source that is no longer authoritative."""
    src = SimpleNamespace(
        id=5,
        image_id=10,
        stored_path="/data/source_images/5.tiff",
    )
    img = SimpleNamespace(tile_sources="/api/tiles/99/image.dzi")
    session = AsyncMock()
    session.get = AsyncMock(return_value=img)

    with (
        patch("app.processing.os.replace") as mock_replace,
        pytest.raises(ValueError, match="no longer authoritative"),
    ):
        await promote_source_image_tile_rebuild(
            session, src, _prepared_tile_rebuild(),
        )

    session.get.assert_awaited_once_with(
        Image,
        10,
        with_for_update=True,
        populate_existing=True,
    )
    mock_replace.assert_not_called()


async def test_promote_source_image_tile_rebuild_restores_on_swap_failure() -> None:
    """If promoting the new tree fails, the previous tree is moved back."""
    src = SimpleNamespace(
        id=5, image_id=10, stored_path="/data/source_images/5.tiff",
        source_checksum=None, tile_settings_hash=None, tiles_generated_at=None,
        file_size=None,
    )
    img = SimpleNamespace(
        id=10,
        tile_sources="/api/tiles/5/old.dzi", thumb="old", width=1, height=1,
        version=3, category_id=None, home_collection_id=None, file_size=None,
    )
    session = AsyncMock()
    session.get = AsyncMock(return_value=img)
    session.commit = AsyncMock()
    prepared = _prepared_tile_rebuild()

    replace_calls = []

    def replace_side_effect(srcpath, dstpath):
        replace_calls.append((srcpath, dstpath))
        if len(replace_calls) == 2:
            raise OSError("promote failed")

    with (
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.os.path.isdir", return_value=True),
        patch("app.processing.os.replace", side_effect=replace_side_effect),
        pytest.raises(OSError, match="promote failed"),
    ):
        await promote_source_image_tile_rebuild(session, src, prepared)

    assert len(replace_calls) == 3
    assert src.tile_settings_hash is None
    session.commit.assert_not_awaited()


async def test_promote_source_image_tile_rebuild_restores_on_update_failure() -> None:
    """A provenance staging failure restores the retained prior tree."""
    src = SimpleNamespace(
        id=5, image_id=10, stored_path="/data/source_images/5.tiff",
        source_checksum=None, tile_settings_hash=None, tiles_generated_at=None,
        file_size=123456,
    )
    img = SimpleNamespace(
        id=10,
        tile_sources="/api/tiles/5/old.dzi", thumb="old", width=1, height=1,
        version=None, file_size=None,
    )
    session = AsyncMock()
    session.get = AsyncMock(return_value=img)
    replace_calls = []

    def replace_side_effect(srcpath, dstpath):
        replace_calls.append((srcpath, dstpath))

    with (
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.os.path.isdir", return_value=True),
        patch("app.processing.os.replace", side_effect=replace_side_effect),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
        pytest.raises(TypeError),
    ):
        await promote_source_image_tile_rebuild(
            session, src, _prepared_tile_rebuild(),
        )

    assert len(replace_calls) == 3
    mock_rmtree.assert_called_once_with(
        "/data/tiles/5", ignore_errors=True,
    )


async def test_promote_rebuild_preserves_saved_view_snapshots(tmp_path) -> None:
    prepared = replace(_prepared_tile_rebuild(), output_dir=str(tmp_path / "5"), temporary_dir=str(tmp_path / "prepared"))
    os.makedirs(prepared.temporary_dir)
    for namespace in ("markers", "collection_slots"):
        directory = Path(prepared.output_dir) / namespace
        directory.mkdir(parents=True)
        (directory / "7.jpg").write_bytes(b"snapshot")
    src = SimpleNamespace(id=5, image_id=10, stored_path=prepared.source.stored_path, file_size=10)
    img = SimpleNamespace(id=10, tile_sources="/api/tiles/5/image.dzi", version=1, category_id=42, home_collection_id=None, file_size=10)
    session = AsyncMock()
    session.get.return_value = img
    with patch("app.processing.bump_browse_revision", new_callable=AsyncMock):
        promoted = await promote_source_image_tile_rebuild(session, src, prepared)
    for namespace in ("markers", "collection_slots"):
        assert (Path(prepared.output_dir) / namespace / "7.jpg").read_bytes() == b"snapshot"
    await finish_promoted_tile_rebuild(promoted)


async def test_finish_promoted_tile_rebuild_removes_retained_tree() -> None:
    """Successful commit finalization removes the retained prior tree."""
    prepared = _prepared_tile_rebuild()
    promoted = PromotedTileRebuild(
        prepared=prepared,
        backup_dir="/data/tiles/5.old-backup",
    )

    with (
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
    ):
        await finish_promoted_tile_rebuild(promoted)

    mock_rmtree.assert_called_once_with("/data/tiles/5.old-backup", True)


async def test_finish_promoted_tile_rebuild_ignores_dispatch_failure() -> None:
    """A cleanup dispatch failure does not invalidate the committed rebuild."""
    promoted = PromotedTileRebuild(
        prepared=_prepared_tile_rebuild(),
        backup_dir="/data/tiles/5.old-backup",
    )

    with patch(
        "app.processing.asyncio.to_thread",
        side_effect=RuntimeError("executor unavailable"),
    ):
        await finish_promoted_tile_rebuild(promoted)


async def test_rebuild_source_image_tiles_propagates_finalization_cancel() -> None:
    """Retained-tree cleanup completes before finalization cancellation propagates."""
    src = SimpleNamespace(
        id=5,
        image_id=10,
        stored_path="/data/source_images/5.tiff",
    )
    prepared = _prepared_tile_rebuild()
    promoted = PromotedTileRebuild(
        prepared=prepared,
        backup_dir="/data/tiles/5.old-backup",
    )
    cleanup_started = asyncio.Event()
    cleanup_release = asyncio.Event()
    cleanup_completed = asyncio.Event()

    async def cleanup_dispatch(_fn, *_args):
        cleanup_started.set()
        await cleanup_release.wait()
        cleanup_completed.set()

    session = AsyncMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock()

    with (
        patch(
            "app.processing.prepare_source_image_tile_rebuild",
            new=AsyncMock(return_value=prepared),
        ),
        patch(
            "app.processing.promote_source_image_tile_rebuild",
            new=AsyncMock(return_value=promoted),
        ),
        patch(
            "app.processing.asyncio.to_thread",
            side_effect=cleanup_dispatch,
        ),
    ):
        rebuild_task = asyncio.create_task(
            rebuild_source_image_tiles(session, src),
        )
        await cleanup_started.wait()
        rebuild_task.cancel()
        await asyncio.sleep(0)
        cleanup_release.set()

        with pytest.raises(asyncio.CancelledError):
            _ = await rebuild_task

    assert cleanup_completed.is_set()


async def test_await_without_interruption_finishes_cleanup_after_cancel() -> None:
    """Cancellation waits for protected cleanup before returning."""
    started = asyncio.Event()
    release = asyncio.Event()

    async def cleanup() -> str:
        started.set()
        await release.wait()
        return "finished"

    task = asyncio.create_task(_await_without_interruption(cleanup()))
    await started.wait()
    task.cancel()
    release.set()

    assert await task == "finished"


async def test_rollback_promoted_tile_rebuild_restores_retained_tree() -> None:
    """Failed commit rollback replaces new tiles with the retained prior tree."""
    promoted = PromotedTileRebuild(
        prepared=_prepared_tile_rebuild(),
        backup_dir="/data/tiles/5.old-backup",
    )

    with (
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
        patch("app.processing.os.replace") as mock_replace,
    ):
        await rollback_promoted_tile_rebuild(promoted)

    mock_rmtree.assert_called_once_with("/data/tiles/5", ignore_errors=True)
    mock_replace.assert_called_once_with(
        "/data/tiles/5.old-backup", "/data/tiles/5",
    )


async def test_rebuild_source_image_tiles_success() -> None:
    """The serial wrapper closes the read transaction before preparation."""
    src = SimpleNamespace(
        id=5, image_id=10, stored_path="/data/source_images/5.tiff",
        source_checksum=None, tile_settings_hash=None, tiles_generated_at=None,
        file_size=None,
    )
    img = SimpleNamespace(
        id=10,
        tile_sources="/api/tiles/5/old.dzi", thumb="old", width=1, height=1,
        version=3, category_id=None, home_collection_id=None, file_size=None,
    )
    events = []
    session = AsyncMock()
    session.get = AsyncMock(return_value=img)
    session.refresh = AsyncMock(side_effect=lambda _src: events.append("refresh"))
    session.commit = AsyncMock(side_effect=lambda: events.append("commit"))

    def generate(*_args):
        events.append("generate")
        return "image.dzi", "thumbnail.jpeg", 1024, 768

    with (
        patch("app.processing.generate_tiles", side_effect=generate),
        patch(
            "app.processing._best_effort_source_checksum",
            new=AsyncMock(return_value="source-checksum"),
        ),
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.settings") as ms,
        patch("app.processing.os.path.isfile", return_value=True),
        patch("app.processing.os.path.isdir", return_value=False),
        patch("app.processing.os.replace") as mock_replace,
    ):
        ms.tiles_dir = "/data/tiles"
        await rebuild_source_image_tiles(session, src)

    assert events == ["commit", "generate", "refresh", "commit"]
    assert src.source_checksum == "source-checksum"
    assert src.tiles_generated_at is not None
    assert img.tile_sources == "/api/tiles/5/image.dzi"
    assert img.thumb == "/api/tiles/5/thumbnail.jpeg"
    assert img.width == 1024
    assert img.height == 768
    assert img.version == 4
    mock_replace.assert_called_once()


async def test_rebuild_source_image_tiles_restores_on_commit_failure() -> None:
    """The serial wrapper restores the old tree when the DB commit fails."""
    src = SimpleNamespace(
        id=5, image_id=10, stored_path="/data/source_images/5.tiff",
        source_checksum=None, tile_settings_hash=None, tiles_generated_at=None,
        file_size=None,
    )
    img = SimpleNamespace(
        id=10,
        tile_sources="/api/tiles/5/old.dzi", thumb="old", width=1, height=1,
        version=3, category_id=None, home_collection_id=None, file_size=None,
    )
    session = AsyncMock()
    session.get = AsyncMock(return_value=img)
    session.refresh = AsyncMock()
    session.commit = AsyncMock(
        side_effect=[None, RuntimeError("commit failed")],
    )
    session.rollback = AsyncMock()
    replace_calls = []

    def replace_side_effect(srcpath, dstpath):
        replace_calls.append((srcpath, dstpath))

    with (
        patch(
            "app.processing.generate_tiles",
            return_value=("image.dzi", "thumbnail.jpeg", 1024, 768),
        ),
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.settings") as ms,
        patch("app.processing.os.path.isfile", return_value=True),
        patch("app.processing.os.path.isdir", return_value=True),
        patch("app.processing.os.replace", side_effect=replace_side_effect),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
    ):
        ms.tiles_dir = "/data/tiles"
        with pytest.raises(RuntimeError, match="commit failed"):
            await rebuild_source_image_tiles(session, src)

    session.rollback.assert_awaited_once()
    assert len(replace_calls) == 3
    assert replace_calls[-1][1] == "/data/tiles/5"
    mock_rmtree.assert_called_once_with(
        "/data/tiles/5", ignore_errors=True,
    )


async def test_rebuild_source_image_tiles_restores_on_commit_cancellation() -> None:
    """Commit cancellation restores the old tree before propagating."""
    src = SimpleNamespace(
        id=5, image_id=10, stored_path="/data/source_images/5.tiff",
        source_checksum=None, tile_settings_hash=None, tiles_generated_at=None,
        file_size=None,
    )
    img = SimpleNamespace(
        id=10,
        tile_sources="/api/tiles/5/old.dzi", thumb="old", width=1, height=1,
        version=3, category_id=None, home_collection_id=None, file_size=None,
    )
    session = AsyncMock()
    session.get = AsyncMock(return_value=img)
    session.refresh = AsyncMock()
    session.commit = AsyncMock(side_effect=[None, asyncio.CancelledError])
    session.rollback = AsyncMock()
    replace_calls = []

    def replace_side_effect(srcpath, dstpath):
        replace_calls.append((srcpath, dstpath))

    with (
        patch(
            "app.processing.generate_tiles",
            return_value=("image.dzi", "thumbnail.jpeg", 1024, 768),
        ),
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.settings") as ms,
        patch("app.processing.os.path.isfile", return_value=True),
        patch("app.processing.os.path.isdir", return_value=True),
        patch("app.processing.os.replace", side_effect=replace_side_effect),
        patch("app.processing.shutil.rmtree") as mock_rmtree,
    ):
        ms.tiles_dir = "/data/tiles"
        with pytest.raises(asyncio.CancelledError):
            await rebuild_source_image_tiles(session, src)

    session.rollback.assert_awaited_once()
    assert len(replace_calls) == 3
    assert replace_calls[-1][1] == "/data/tiles/5"
    mock_rmtree.assert_called_once_with(
        "/data/tiles/5", ignore_errors=True,
    )


async def test_rebuild_source_image_tiles_missing_source_raises() -> None:
    """A missing source file raises FileNotFoundError without generating."""
    src = SimpleNamespace(
        id=5, image_id=10, stored_path="/data/source_images/gone.tiff",
        source_checksum=None, tile_settings_hash=None, tiles_generated_at=None,
    )
    session = AsyncMock()

    with (
        patch("app.processing.asyncio.to_thread", side_effect=lambda fn, *a: fn(*a)),
        patch("app.processing.settings") as ms,
        patch("app.processing.os.path.isfile", return_value=False),
        patch("app.processing.generate_tiles") as mock_gen,
    ):
        ms.tiles_dir = "/data/tiles"
        with pytest.raises(FileNotFoundError):
            await rebuild_source_image_tiles(session, src)

    mock_gen.assert_not_called()
    session.commit.assert_awaited_once()
