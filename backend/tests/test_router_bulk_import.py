"""Tests for the bulk_import router helper functions and endpoints.

Covers https://github.com/bcit-tlu/hriv/issues/23 — the previous suite only
exercised the simple list/lookup paths.  These tests drive ZIP extraction,
image-filtering, error handling, job-state transitions, and the background
processing helper.
"""

import asyncio
import contextlib
import errno
import io
import logging
import os
import struct
import sys
import threading
import time
import zipfile
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from arq.constants import abort_jobs_ss
from arq.jobs import JobStatus
from asyncpg.exceptions import UniqueViolationError
from fastapi import FastAPI, HTTPException
from sqlalchemy.exc import IntegrityError

# Ensure pyvips can be imported even when libvips is not installed (CI)
if "pyvips" not in sys.modules:
    sys.modules["pyvips"] = MagicMock()
    sys.modules["pyvips.enums"] = MagicMock()

import app.auth as auth

from app.routers import bulk_import as bulk_import_module
from app.routers.bulk_import import (
    _BulkImportProgress,
    _bulk_import_coordinator_liveness_loop,
    _cleanup_orphaned_bulk_import_files,
    _get_or_create_bulk_source_image,
    _is_image_filename,
    _process_bulk_import,
    _process_bulk_import_impl,
    _STALE_BULK_IMPORT_SECONDS,
    _SourceImageTerminalState,
    _track_bulk_import_item,
    _write_source_image_abort_latch,
    _zip_declared_entry_count,
    _wait_for_source_image_terminal_state,
    bulk_import_images,
    get_bulk_import_job,
    list_bulk_import_jobs,
    reconcile_stale_bulk_import_jobs,
    sweep_bulk_import_coordinators,
)
from app.worker import EnqueueResult, TaskQueueUnavailableError, WorkerSettings


# ── Global fixture: default child-image enqueue to fallback (no Redis) ─────
# Bulk-import coordinators are API-hosted; child image work still prefers arq and
# falls back to direct processing when Redis is unavailable.

@pytest.fixture(autouse=True)
def _patch_child_image_enqueue():
    with (
        patch("app.routers.bulk_import.enqueue_process_source_image", new_callable=AsyncMock, return_value=EnqueueResult("fallback", "queue_unavailable")),
        patch("app.routers.bulk_import._SOURCE_IMAGE_QUEUE_STATE_SAMPLE_POLLS", 1),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": True},
        ),
        # The durable Job/JobItem snapshot is covered by dedicated service
        # tests; endpoint tests only need it not to touch the mocked session.
        patch(
            "app.routers.bulk_import._create_bulk_import_job",
            new_callable=AsyncMock,
        ),
    ):
        yield


# ── _is_image_filename ────────────────────────────────────────────────────


def test_pending_wait_ceiling_stays_below_coordinator_timeout() -> None:
    """The coordinator can record a pending-ceiling failure before arq kills it."""
    from app.routers.bulk_import import (
        _SOURCE_IMAGE_PENDING_WAIT_SAFETY_CAP_SECONDS,
    )

    assert (
        0
        < _SOURCE_IMAGE_PENDING_WAIT_SAFETY_CAP_SECONDS
        < WorkerSettings.job_timeout
    )


def test_processing_wait_ceiling_outlasts_child_timeout() -> None:
    """The processing backstop cannot fail a child before arq can time it out."""
    from app.routers.bulk_import import (
        _SOURCE_IMAGE_PROCESSING_WAIT_SAFETY_CAP_SECONDS,
    )

    assert _SOURCE_IMAGE_PROCESSING_WAIT_SAFETY_CAP_SECONDS > WorkerSettings.job_timeout


async def test_reconcile_stale_bulk_import_jobs_marks_expired_processing_stale() -> None:
    row = MagicMock()
    row.__getitem__ = lambda self, index: 27
    result = MagicMock()
    result.all.return_value = [row]
    manifest_result = MagicMock()
    manifest_result.all.return_value = []
    session = AsyncMock()
    session.execute = AsyncMock(side_effect=[result, manifest_result])
    pool = MagicMock()
    pool.zrange = AsyncMock(return_value=[])

    with patch(
        "app.routers.bulk_import.get_pool",
        new_callable=AsyncMock,
        return_value=pool,
    ):
        count = await reconcile_stale_bulk_import_jobs(
            session,
            stale_after_seconds=900,
        )

    assert count == 1
    session.commit.assert_awaited_once()
    stmt = session.execute.await_args_list[0].args[0]
    assert stmt.compile().params["status_1"] == ["pending", "processing"]
    sql = str(stmt.compile())
    assert "CASE" in sql
    assert "completed_count" in sql
    # Partial success classifies as completed, matching the finalizer.
    assert 0 in stmt.compile().params.values()
    assert "completed" in sql
    assert "failed" in sql
    assert "errors" in sql
    assert "failed_count" in sql
    pool.zrange.assert_awaited_once()
    # The manifest lookup for orphaned-file cleanup runs after finalization.
    manifest_stmt = session.execute.await_args_list[1].args[0]
    assert "file_manifest" in str(manifest_stmt.compile())


async def test_reconcile_stale_bulk_import_jobs_keeps_live_coordinator() -> None:
    session = AsyncMock()
    pool = MagicMock()
    pool.zrange = AsyncMock(return_value=[b"27"])
    result = MagicMock()
    result.all.return_value = []
    session.execute = AsyncMock(return_value=result)

    with patch(
        "app.routers.bulk_import.get_pool",
        new_callable=AsyncMock,
        return_value=pool,
    ):
        count = await reconcile_stale_bulk_import_jobs(
            session,
            stale_after_seconds=900,
        )

    assert count == 0
    session.commit.assert_awaited_once()
    pool.zrange.assert_awaited_once()
    assert pool.zrange.await_args.kwargs["byscore"] is True


async def test_reconcile_stale_bulk_import_jobs_uses_conservative_cutoff_without_redis() -> None:
    session = AsyncMock()
    result = MagicMock()
    result.all.return_value = [(27,)]
    manifest_result = MagicMock()
    manifest_result.all.return_value = []
    session.execute = AsyncMock(side_effect=[result, manifest_result])

    with patch(
        "app.routers.bulk_import.get_pool",
        new_callable=AsyncMock,
        return_value=None,
    ):
        count = await reconcile_stale_bulk_import_jobs(
            session,
            stale_after_seconds=900,
        )

    assert count == 1
    # One execute for the finalizing UPDATE, one for the orphaned-file manifest lookup.
    assert session.execute.await_count == 2
    session.commit.assert_awaited_once()


async def test_cleanup_orphaned_bulk_import_files_removes_only_unprocessed_entries(
    tmp_path,
) -> None:
    """Staged files without a matching SourceImage row are deleted; others are kept."""
    processed_path = str(tmp_path / "processed.png")
    orphaned_path = str(tmp_path / "orphaned.png")
    missing_path = str(tmp_path / "already-gone.png")
    for path in (processed_path, orphaned_path, missing_path):
        with open(path, "wb") as f:
            f.write(b"fake-image-bytes")
    os.unlink(missing_path)  # simulate a file that vanished before cleanup ran

    manifest_result = MagicMock()
    manifest_result.all.return_value = [
        (
            [
                ["processed.png", processed_path],
                ["orphaned.png", orphaned_path],
                ["already-gone.png", missing_path],
            ],
        )
    ]
    known_result = MagicMock()
    known_result.all.return_value = [(processed_path,)]
    session = AsyncMock()
    session.execute = AsyncMock(side_effect=[manifest_result, known_result])

    await _cleanup_orphaned_bulk_import_files(session, [42])

    assert os.path.exists(processed_path)
    assert not os.path.exists(orphaned_path)
    assert session.execute.await_count == 2


async def test_cleanup_orphaned_bulk_import_files_skips_when_no_ids() -> None:
    session = AsyncMock()
    await _cleanup_orphaned_bulk_import_files(session, [])
    session.execute.assert_not_awaited()


async def test_bulk_import_coordinator_liveness_refreshes_independent_of_children() -> None:
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool_ref = [pool]
    stop_event = MagicMock()
    with patch(
        "app.routers.bulk_import.asyncio.wait_for",
        new_callable=AsyncMock,
        side_effect=[asyncio.TimeoutError(), True],
    ):
        await _bulk_import_coordinator_liveness_loop(pool_ref, 27, stop_event)

    pool.zadd.assert_awaited_once()


async def test_bulk_import_coordinator_liveness_reregistration_backs_off_and_resets() -> None:
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool_ref = [None]
    stop_event = MagicMock()
    with (
        patch(
            "app.routers.bulk_import._register_bulk_import_coordinator",
            new_callable=AsyncMock,
            side_effect=[None, pool],
        ) as register,
        patch(
            "app.routers.bulk_import.asyncio.wait_for",
            new_callable=AsyncMock,
            side_effect=[
                asyncio.TimeoutError(),
                asyncio.TimeoutError(),
                asyncio.TimeoutError(),
                True,
            ],
        ) as wait_for,
    ):
        await _bulk_import_coordinator_liveness_loop(pool_ref, 27, stop_event)

    assert register.await_count == 2
    assert [call.kwargs["timeout"] for call in wait_for.await_args_list] == [30, 60, 30, 30]



async def test_write_abort_latch_prunes_old_markers() -> None:
    pool = MagicMock()
    pool.zremrangebyscore = AsyncMock()
    pool.zadd = AsyncMock()

    with patch(
        "app.routers.bulk_import.get_pool",
        new_callable=AsyncMock,
        return_value=pool,
    ):
        assert await _write_source_image_abort_latch(12, "slide.svs", "job-12")

    pool.zremrangebyscore.assert_awaited_once()
    pool.zadd.assert_awaited_once()


def test_is_image_filename_valid() -> None:
    assert _is_image_filename("photo.jpg") is True
    assert _is_image_filename("photo.jpeg") is True
    assert _is_image_filename("photo.png") is True
    assert _is_image_filename("photo.tif") is True
    assert _is_image_filename("photo.tiff") is True
    assert _is_image_filename("photo.gif") is True
    assert _is_image_filename("photo.webp") is True
    assert _is_image_filename("photo.svs") is True


def test_is_image_filename_invalid() -> None:
    assert _is_image_filename("document.pdf") is False
    assert _is_image_filename("readme.txt") is False
    assert _is_image_filename("archive.zip") is False
    assert _is_image_filename("script.py") is False
    # BMP is intentionally rejected: no native libvips loader and the
    # ImageMagick delegate is disabled in the backend image.
    assert _is_image_filename("photo.bmp") is False


def test_is_image_filename_case_insensitive() -> None:
    assert _is_image_filename("PHOTO.JPG") is True
    assert _is_image_filename("Photo.PNG") is True
    assert _is_image_filename("image.TIF") is True


# ── list / get ────────────────────────────────────────────────────────────


async def test_list_bulk_import_jobs() -> None:
    jobs = [
        SimpleNamespace(id=1, status="completed", total_count=5),
        SimpleNamespace(id=2, status="pending", total_count=3),
    ]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = jobs

    db = AsyncMock()
    db.execute = AsyncMock(return_value=mock_result)

    result = await list_bulk_import_jobs(MagicMock(), db)
    assert len(result) == 2


async def test_get_bulk_import_job_found() -> None:
    job = SimpleNamespace(id=1, status="completed", total_count=5)
    db = AsyncMock()
    db.get = AsyncMock(return_value=job)

    result = await get_bulk_import_job(1, MagicMock(), db)
    assert result.status == "completed"


async def test_get_bulk_import_job_not_found() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    with pytest.raises(HTTPException) as exc:
        await get_bulk_import_job(999, MagicMock(), db)
    assert exc.value.status_code == 404


# ── bulk_import_images endpoint ───────────────────────────────────────────


def _make_upload(
    filename: str,
    chunks: list[bytes] | None = None,
) -> AsyncMock:
    """Build a minimal ``UploadFile`` stand-in that returns ``chunks`` on read.

    ``.file``/``.size`` mirror the real ``UploadFile``: ``file`` is the
    spooled body (what the zip path hands to ``zipfile``) and ``size`` the
    parsed byte count.
    """
    payload = chunks if chunks is not None else [b"some-bytes", b""]
    body = b"".join(payload)
    upload = AsyncMock()
    upload.filename = filename
    upload.read = AsyncMock(side_effect=payload)
    upload.file = io.BytesIO(body)
    upload.size = len(body)
    return upload


def _zip_bytes(entries: dict[str, bytes]) -> bytes:
    """Return an in-memory zip archive containing ``entries``."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
    return buf.getvalue()


async def test_bulk_import_images_rejects_empty_file_list() -> None:
    db = AsyncMock()
    bg = MagicMock()
    with pytest.raises(HTTPException) as exc:
        await bulk_import_images(
            files=[],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )
    assert exc.value.status_code == 400
    assert "no files" in exc.value.detail.lower()


async def test_bulk_import_images_rejects_missing_category() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)  # Category not found
    bg = MagicMock()

    with pytest.raises(HTTPException) as exc:
        await bulk_import_images(
            files=[_make_upload("one.png")],
            category_id=999,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )
    assert exc.value.status_code == 400
    assert "category" in exc.value.detail.lower()


@pytest.mark.parametrize(
    ("field", "label"),
    [("description", "Description"), ("instructor_note", "Instructor note")],
)
async def test_bulk_import_images_rejects_overlong_notes(field, label) -> None:
    with pytest.raises(HTTPException) as exc:
        await bulk_import_images(
            files=[_make_upload("one.png")],
            background_tasks=MagicMock(),
            _user=MagicMock(),
            db=AsyncMock(),
            **{field: "x" * 501},
        )
    assert exc.value.status_code == 400
    assert exc.value.detail == f"{label} must be 500 characters or fewer"


async def test_bulk_import_images_legacy_note_alias(tmp_path) -> None:
    """Pre-2.0.0 frontends send `note`; it must reach the job's description."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 42

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    with patch("app.routers.bulk_import.settings") as mock_settings, patch(
        "app.routers.bulk_import._create_bulk_import_job", new=AsyncMock()
    ) as create_job:
        mock_settings.source_images_dir = str(tmp_path)
        await bulk_import_images(
            files=[_make_upload("a.png", [b"png-bytes", b""])],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
            note="Week 4 specimens",
        )

    assert create_job.await_args.kwargs["description"] == "Week 4 specimens"


async def test_bulk_import_images_rejects_note_and_description(tmp_path) -> None:
    with pytest.raises(HTTPException) as exc:
        await bulk_import_images(
            files=[_make_upload("one.png")],
            background_tasks=MagicMock(),
            _user=MagicMock(),
            db=AsyncMock(),
            note="a",
            description="b",
        )
    assert exc.value.status_code == 400


def _bulk_import_test_app(db: AsyncMock) -> FastAPI:
    app = FastAPI()
    app.include_router(bulk_import_module.router, prefix="/api")

    async def override_db():
        yield db

    app.dependency_overrides[auth.get_current_user] = lambda: SimpleNamespace(
        id=1,
        role="admin",
        email="admin@example.ca",
        programs=[],
        groups=[],
        metadata_={},
    )
    app.dependency_overrides[bulk_import_module.get_db] = override_db
    return app


async def test_bulk_import_images_http_legacy_note_field(tmp_path) -> None:
    """Over real multipart parsing, the `note` form field binds and folds
    onto the job description (frontend <2.0.0)."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(
        scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[])
    )
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 42
        obj.created_at = obj.updated_at = datetime.now(timezone.utc)

    db.refresh = AsyncMock(side_effect=_refresh)

    transport = httpx.ASGITransport(app=_bulk_import_test_app(db))
    with patch("app.routers.bulk_import.settings") as mock_settings, patch(
        "app.routers.bulk_import._create_bulk_import_job", new=AsyncMock()
    ) as create_job, patch(
        "app.routers.bulk_import._process_bulk_import", new=MagicMock()
    ):
        mock_settings.source_images_dir = str(tmp_path)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/admin/bulk-import/",
                files=[("files", ("a.png", b"png-bytes", "image/png"))],
                data={"note": "Week 4 specimens"},
            )

    assert resp.status_code == 201, resp.text
    assert create_job.await_args.kwargs["description"] == "Week 4 specimens"


async def test_bulk_import_images_rejects_when_no_valid_images(tmp_path) -> None:
    """Non-image files in the upload are silently skipped, so a payload
    consisting entirely of non-images results in a 400."""
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=SimpleNamespace(id=1))  # Category exists
    bg = MagicMock()

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await bulk_import_images(
                files=[_make_upload("readme.txt")],
                category_id=1,
                background_tasks=bg,
                _user=MagicMock(),
                db=db,
            )
    assert exc.value.status_code == 400
    assert "no valid image files" in exc.value.detail.lower()


async def test_bulk_import_images_accepts_plain_image(tmp_path) -> None:
    category = SimpleNamespace(id=1)
    created_job = SimpleNamespace(
        id=42,
        status="pending",
        total_count=1,
        category_id=1,
    )
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = created_job.id

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        result = await bulk_import_images(
            files=[_make_upload("a.png", [b"png-bytes", b""])],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    # Created job row
    assert result.id == 42
    # Exactly one file was streamed to disk
    stored = list(tmp_path.iterdir())
    assert len(stored) == 1
    # Background processing task was scheduled
    assert bg.add_task.call_count == 1
    # The only positional arg is the job id
    _, args, _ = bg.add_task.mock_calls[0]
    assert args[1] == 42


async def test_bulk_import_images_accepts_no_category(tmp_path) -> None:
    """Bulk import with category_id=None uploads images to root level."""
    created_job = SimpleNamespace(
        id=50,
        status="pending",
        total_count=1,
        category_id=None,
    )
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    # category_id=None means db.get for Category is never called
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = created_job.id

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        result = await bulk_import_images(
            files=[_make_upload("a.png", [b"png-bytes", b""])],
            category_id=None,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    assert result.id == 50
    stored = list(tmp_path.iterdir())
    assert len(stored) == 1
    assert bg.add_task.call_count == 1
    # db.get should NOT have been called (no category to validate)
    db.get.assert_not_called()


async def test_bulk_import_images_silently_skips_non_image_files(tmp_path) -> None:
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 7

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    files = [
        _make_upload("readme.txt"),  # skipped
        _make_upload("good.png", [b"data", b""]),
    ]
    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        await bulk_import_images(
            files=files,
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    # Only the png was written to disk
    stored = list(tmp_path.iterdir())
    assert len(stored) == 1


async def test_bulk_import_images_extracts_zip_entries(tmp_path) -> None:
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 3

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    zip_payload = _zip_bytes({
        "cell_a.png": b"png-a",
        "cell_b.jpg": b"jpg-b",
        "notes.txt": b"should be skipped",
        "__MACOSX/ignored.png": b"mac metadata",
        ".hidden.png": b"hidden file",
    })
    upload = _make_upload("batch.zip", [zip_payload, b""])

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        await bulk_import_images(
            files=[upload],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    # Only the two recognised images were extracted — they are handed to
    # the durable JobItem snapshot, not the background task.
    stored = list(tmp_path.iterdir())
    assert len(stored) == 2
    create_job = bulk_import_module._create_bulk_import_job
    # The autouse fixture patched it; fetch the mock via the module attr.
    file_entries = create_job.await_args.kwargs["file_entries"]
    basenames = {entry[0] for entry in file_entries}
    assert basenames == {"cell_a.png", "cell_b.jpg"}


async def test_bulk_import_images_streams_zip_extraction(tmp_path) -> None:
    """ZIP entries are copied incrementally instead of loaded in one read."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 4

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()
    upload = _make_upload("batch.zip", [_zip_bytes({"large.tif": os.urandom(5600)}), b""])

    read_sizes: list[int] = []
    real_open = zipfile.ZipFile.open

    def _tracking_open(self, name, mode="r", *args, **kwargs):
        fh = real_open(self, name, mode, *args, **kwargs)
        real_read = fh.read

        def _read(size=-1):
            read_sizes.append(size)
            return real_read(size)

        fh.read = _read
        return fh

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch.object(zipfile.ZipFile, "open", _tracking_open),
        patch("app.routers.bulk_import._ZIP_EXTRACT_CHUNK_SIZE", 1024),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        await bulk_import_images(
            files=[upload],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    # 5600 bytes read in 1 KiB chunks (plus the terminating empty read).
    assert len(read_sizes) > 1
    assert set(read_sizes) == {1024}
    stored = list(tmp_path.iterdir())
    assert len(stored) == 1 and stored[0].stat().st_size == 5600


async def test_bulk_import_images_extracts_zip_off_event_loop(tmp_path) -> None:
    """ZIP central-directory parsing and extraction run on a worker thread.

    Regression test for #1434: decompressing entries synchronously inside
    the async endpoint stalled the API worker's event loop for the whole
    archive.
    """
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 5

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()
    upload = _make_upload("batch.zip", [_zip_bytes({"a.png": b"png-a"}), b""])

    loop_ident = threading.get_ident()
    worker_idents: list[int] = []
    real_helper = bulk_import_module._extract_zip_image_entries

    def _recording_helper(*args, **kwargs):
        worker_idents.append(threading.get_ident())
        return real_helper(*args, **kwargs)

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch(
            "app.routers.bulk_import._extract_zip_image_entries",
            _recording_helper,
        ),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        await bulk_import_images(
            files=[upload],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    assert worker_idents, "zip extraction helper was not invoked"
    assert worker_idents[0] != loop_ident
    assert len(list(tmp_path.iterdir())) == 1


async def test_bulk_import_images_zip_uses_spooled_upload_file(tmp_path) -> None:
    """The zip path consumes the multipart spool file in place (#1365).

    A second pod-local archive copy would be exactly the double-buffering
    the issue removes, so ``tempfile.NamedTemporaryFile`` must never fire
    and the extractor must receive ``upload.file`` after a rewind.
    """
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 7

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()
    upload = _make_upload("batch.zip", [_zip_bytes({"a.png": b"png-a"}), b""])

    archives: list[object] = []
    real_helper = bulk_import_module._extract_zip_image_entries

    def _recording_helper(archive, *args, **kwargs):
        archives.append(archive)
        return real_helper(archive, *args, **kwargs)

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch(
            "app.routers.bulk_import._extract_zip_image_entries",
            _recording_helper,
        ),
        patch(
            "tempfile.NamedTemporaryFile",
            side_effect=AssertionError("endpoint created a second zip copy"),
        ),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        await bulk_import_images(
            files=[upload],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    upload.seek.assert_awaited_with(0)
    assert archives == [upload.file]
    assert len(list(tmp_path.iterdir())) == 1


async def test_bulk_import_images_cancelled_extraction_cleans_staged_files(tmp_path) -> None:
    """A cancelled request still removes paths the worker thread staged.

    ``asyncio.to_thread`` cannot be interrupted once running: when the
    request is cancelled mid-extraction the endpoint keeps waiting on the
    worker's ``done`` event for it to finish, then unlinks the paths it
    appended instead of leaving them as unowned files on the data volume.
    """
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 6

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()
    upload = _make_upload(
        "batch.zip",
        [_zip_bytes({"a.png": b"png-a", "b.jpg": b"jpg-b"}), b""],
    )

    started = threading.Event()
    release = threading.Event()
    staged: list[str] = []
    real_helper = bulk_import_module._extract_zip_image_entries

    def _gated_helper(*args):
        started.set()
        release.wait(timeout=10)
        file_entries = args[2]
        staged_before = len(file_entries)
        try:
            real_helper(*args)
        finally:
            staged.extend(path for _, path in file_entries[staged_before:])

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch(
            "app.routers.bulk_import._extract_zip_image_entries",
            _gated_helper,
        ),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        task = asyncio.create_task(
            bulk_import_images(
                files=[upload],
                category_id=1,
                background_tasks=bg,
                _user=MagicMock(),
                db=db,
            )
        )
        # Block until the worker thread is inside extraction, then cancel.
        await asyncio.to_thread(started.wait, 10)
        task.cancel()
        # Give the event loop a tick so the CancelledError lands on the
        # shielded await while the worker is still gated.
        await asyncio.sleep(0.05)
        release.set()

        with pytest.raises(asyncio.CancelledError):
            _ = await task

    assert staged, "worker did not stage any files before cancellation"
    assert all(not os.path.exists(path) for path in staged)
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_images_rejects_oversized_zip_upload(tmp_path) -> None:
    """A zip part streamed past BULK_IMPORT_MAX_UPLOAD_BYTES gets a 413 (#1432).

    The raw request body is uncapped at the ingress, so the spool loop
    itself must bound how much of one uploaded part reaches disk.
    """
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    bg = MagicMock()

    zip_payload = _zip_bytes({"a.png": b"png-a"})
    upload = _make_upload("batch.zip", [zip_payload, b""])

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch(
            "app.routers.bulk_import._MAX_UPLOAD_BYTES",
            len(zip_payload) - 1,
        ),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await bulk_import_images(
                files=[upload],
                category_id=1,
                background_tasks=bg,
                _user=MagicMock(),
                db=db,
            )
    assert exc.value.status_code == 413
    assert "per-upload limit" in exc.value.detail
    # Nothing staged or extracted survives the rejection.
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_images_rejects_oversized_plain_image(tmp_path) -> None:
    """A plain-image part past the upload cap gets a 413 + cleanup (#1432)."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    bg = MagicMock()

    upload = _make_upload("big.png", [b"aa", b"bb", b"cc", b""])

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch("app.routers.bulk_import._MAX_UPLOAD_BYTES", 4),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await bulk_import_images(
                files=[upload],
                category_id=1,
                background_tasks=bg,
                _user=MagicMock(),
                db=db,
            )
    assert exc.value.status_code == 413
    # The partially written image is unlinked, not left behind.
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_images_rejects_archive_over_entry_ceiling(tmp_path) -> None:
    """An oversized central directory is rejected before extraction (#1432).

    ``BULK_IMPORT_MAX_ENTRIES`` only counts eligible image entries, so an
    archive of mostly non-image entries would otherwise cost API
    memory/time proportional to its size. The ceiling is checked from the
    EOCD record before ``ZipFile`` allocates the ``ZipInfo`` list, and
    re-checked on the parsed total after open.
    """
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    bg = MagicMock()

    upload = _make_upload(
        "many.zip",
        [
            _zip_bytes({
                "a.png": b"a",
                "b.txt": b"b",
                "c.txt": b"c",
                "d.txt": b"d",
            }),
            b"",
        ],
    )

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch("app.routers.bulk_import._ZIP_MAX_ARCHIVE_ENTRIES", 3),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await bulk_import_images(
                files=[upload],
                category_id=1,
                background_tasks=bg,
                _user=MagicMock(),
                db=db,
            )
    assert exc.value.status_code == 413
    assert "entries" in exc.value.detail
    assert list(tmp_path.iterdir()) == []


def test_zip_declared_entry_count_reads_eocd(tmp_path) -> None:
    """A normal archive reports its real central-directory count (#1432)."""
    archive = io.BytesIO(
        _zip_bytes({"a.png": b"a", "b.txt": b"b", "c.png": b"c"})
    )
    assert _zip_declared_entry_count(archive) == 3
    # The reader must restore the position so the subsequent ZipFile open
    # sees the archive from byte 0.
    assert archive.tell() == 0


def test_zip_declared_entry_count_reads_zip64_eocd(tmp_path) -> None:
    """A saturated EOCD falls through to the ZIP64 locator/record (#1432)."""
    body = b"x" * 10  # stands in for the central directory
    zip64_offset = len(body)
    zip64_eocd = struct.pack(
        "<4sQ2H2L4Q", b"PK\x06\x06", 44, 45, 45, 0, 0, 7, 7, 100, 0
    )
    locator = struct.pack("<4sLQL", b"PK\x06\x07", 0, zip64_offset, 1)
    eocd = struct.pack(
        "<4s4H2LH",
        b"PK\x05\x06",
        0,
        0,
        0xFFFF,      # disk entries saturated
        0xFFFF,      # total entries saturated
        0xFFFFFFFF,  # cd size saturated
        0xFFFFFFFF,  # cd offset saturated
        0,
    )
    archive = io.BytesIO(body + zip64_eocd + locator + eocd)
    assert _zip_declared_entry_count(archive) == 7
    assert archive.tell() == 0


def test_zip_declared_entry_count_returns_none_on_malformed() -> None:
    """Unreadable/garbled EOCDs defer to ZipFile's BadZipFile handling."""
    assert _zip_declared_entry_count(io.BytesIO(b"tiny")) is None
    assert _zip_declared_entry_count(io.BytesIO(b"x" * 200)) is None


def test_zip_declared_entry_count_rewinds_unseekable() -> None:
    """A non-seekable stream yields ``None`` without raising (a spooled
    ``UploadFile.file`` is always seekable — this guards misuse)."""

    class _Unseekable(io.BytesIO):
        def tell(self) -> int:
            raise OSError("not seekable")

        def seek(self, *args) -> int:
            raise OSError("not seekable")

    assert _zip_declared_entry_count(_Unseekable(b"x" * 100)) is None


async def test_bulk_import_images_rejects_corrupt_zip(tmp_path) -> None:
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    bg = MagicMock()

    upload = _make_upload("corrupt.zip", [b"not-a-zip-at-all", b""])

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await bulk_import_images(
                files=[upload],
                category_id=1,
                background_tasks=bg,
                _user=MagicMock(),
                db=db,
            )
    assert exc.value.status_code == 400
    assert "valid zip" in exc.value.detail.lower()


async def test_bulk_import_images_skips_uploads_without_filename(tmp_path) -> None:
    """An UploadFile with an empty filename is skipped silently."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 99

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    empty = _make_upload("")
    good = _make_upload("ok.png", [b"x", b""])

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        await bulk_import_images(
            files=[empty, good],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    stored = list(tmp_path.iterdir())
    assert len(stored) == 1


# ── _process_bulk_import ──────────────────────────────────────────────────


class _SessionContext:
    """Re-usable async context manager that yields a given mock DB session.

    ``_process_bulk_import`` uses ``async with async_session() as db: ...``
    many times — this helper lets a single AsyncMock stand in for each call.
    """

    def __init__(self, db) -> None:
        self._db = db

    async def __aenter__(self):
        return self._db

    async def __aexit__(self, *args) -> None:
        return None


def _make_async_session_factory(db) -> MagicMock:
    """Return a callable ``async_session()`` that yields ``db`` each time."""
    factory = MagicMock()
    factory.side_effect = lambda: _SessionContext(db)
    return factory


def _durable_ctx(*, bulk_status="pending", sup_status="running", metadata=None):
    """(BulkImportJob, Job) stand-ins for ``_load_bulk_import_supervisor``."""
    bulk = SimpleNamespace(
        id=1,
        status=bulk_status,
        category_id=1,
        home_collection_id=None,
        requested_by=1,
    )
    sup = SimpleNamespace(
        id=55,
        status=sup_status,
        metadata_=metadata
        if metadata is not None
        else {
            "coordinator_lease_seconds": 120,
            "coordinator_heartbeat_seconds": 30,
            "item_lease_seconds": 300,
            "max_coordinator_claims": 10,
            "max_item_attempts": 3,
            "coordinator_claims": 0,
            "copyright": "CC0",
            "description": None,
            "instructor_note": None,
            "active": True,
        },
    )
    return bulk, sup


def _impl_db(bulk_status="processing", sup_status="running"):
    """Mock session for the coordinator's claim/heartbeat loop."""
    db = AsyncMock()

    def _get(model, pk, **kwargs):
        name = getattr(model, "__name__", "")
        if name == "BulkImportJob":
            return SimpleNamespace(id=1, status=bulk_status)
        if name == "Job":
            return SimpleNamespace(id=55, status=sup_status)
        return None

    db.get = AsyncMock(side_effect=_get)
    db.commit = AsyncMock()
    db.execute = AsyncMock()
    return db


@pytest.mark.parametrize(
    ("note_fields", "expected"),
    [
        ({"description": "D", "instructor_note": "S"}, ("D", "S")),
        # Supervisor rows written before #1780 carry the description as "note".
        ({"note": "legacy"}, ("legacy", None)),
    ],
)
async def test_process_bulk_import_completes_successful_job(
    tmp_path, note_fields, expected
) -> None:
    """Happy path: claim the lease, track one item, finalize the import."""
    bulk, sup = _durable_ctx()
    sup.metadata_ = {
        k: v
        for k, v in sup.metadata_.items()
        if k not in ("description", "instructor_note")
    } | note_fields
    db = _impl_db()
    item = SimpleNamespace(
        id=5,
        claim_token="tok-5",
        metadata_={
            "original_filename": "a.png",
            "stored_path": str(tmp_path / "a.png"),
        },
    )
    track = AsyncMock()

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(db),
        ),
        patch(
            "app.routers.bulk_import._load_bulk_import_supervisor",
            new_callable=AsyncMock,
            return_value=(bulk, sup),
        ),
        patch(
            "app.routers.bulk_import._try_claim_bulk_import_coordinator",
            new_callable=AsyncMock,
            return_value=True,
        ) as claim_mock,
        patch(
            "app.routers.bulk_import._increment_coordinator_claims",
            new_callable=AsyncMock,
            return_value=1,
        ),
        patch(
            "app.routers.bulk_import._requeue_orphaned_bulk_import_items",
            new_callable=AsyncMock,
            return_value=0,
        ),
        patch(
            "app.routers.bulk_import._heartbeat_bulk_import_coordinator",
            new_callable=AsyncMock,
            return_value=True,
        ),
        patch(
            "app.routers.bulk_import._heartbeat_job_item",
            new_callable=AsyncMock,
            return_value=True,
        ),
        patch(
            "app.routers.bulk_import._reclaim_expired_bulk_import_items",
            new_callable=AsyncMock,
            return_value=(0, 0),
        ),
        patch(
            "app.routers.bulk_import._claim_job_items",
            new_callable=AsyncMock,
            side_effect=[[item], []],
        ),
        patch(
            "app.routers.bulk_import._track_bulk_import_item",
            track,
        ),
        patch(
            "app.routers.bulk_import._finalize_bulk_import_supervisor",
            new_callable=AsyncMock,
        ) as finalize_sup,
        patch(
            "app.routers.bulk_import._release_bulk_import_coordinator",
            new_callable=AsyncMock,
        ) as release_mock,
    ):
        await _process_bulk_import(1)

    claim_mock.assert_awaited_once()
    track.assert_awaited_once()
    track_kwargs = track.await_args.kwargs
    assert track_kwargs["bulk_import_job_id"] == 1
    assert track_kwargs["supervisor_job_id"] == 55
    assert track_kwargs["item_id"] == 5
    assert track_kwargs["claim_token"] == "tok-5"
    assert track_kwargs["original_filename"] == "a.png"
    assert (track_kwargs["description"], track_kwargs["instructor_note"]) == expected
    finalize_sup.assert_awaited_once_with(job_id=55, bulk_import_job_id=1)
    release_mock.assert_awaited_once()


async def test_process_bulk_import_impl_skips_terminal_bulk() -> None:
    """A BulkImportJob already finalized elsewhere ends coordination."""
    bulk, sup = _durable_ctx(bulk_status="completed")
    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(_impl_db()),
        ),
        patch(
            "app.routers.bulk_import._load_bulk_import_supervisor",
            new_callable=AsyncMock,
            return_value=(bulk, sup),
        ),
        patch(
            "app.routers.bulk_import._try_claim_bulk_import_coordinator",
            new_callable=AsyncMock,
        ) as claim_mock,
    ):
        await _process_bulk_import_impl(1)

    claim_mock.assert_not_awaited()


async def test_process_bulk_import_impl_skips_missing_supervisor() -> None:
    """Legacy rows without a durable link have nothing to coordinate."""
    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(_impl_db()),
        ),
        patch(
            "app.routers.bulk_import._load_bulk_import_supervisor",
            new_callable=AsyncMock,
            return_value=None,
        ),
        patch(
            "app.routers.bulk_import._try_claim_bulk_import_coordinator",
            new_callable=AsyncMock,
        ) as claim_mock,
    ):
        await _process_bulk_import_impl(999)

    claim_mock.assert_not_awaited()


async def test_process_bulk_import_impl_claim_lost_exits() -> None:
    """A peer holding the supervisor lease wins; this coordinator exits."""
    bulk, sup = _durable_ctx()
    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(_impl_db()),
        ),
        patch(
            "app.routers.bulk_import._load_bulk_import_supervisor",
            new_callable=AsyncMock,
            return_value=(bulk, sup),
        ),
        patch(
            "app.routers.bulk_import._try_claim_bulk_import_coordinator",
            new_callable=AsyncMock,
            return_value=False,
        ),
        patch(
            "app.routers.bulk_import._finalize_bulk_import_supervisor",
            new_callable=AsyncMock,
        ) as finalize_sup,
    ):
        await _process_bulk_import_impl(1)

    finalize_sup.assert_not_awaited()


async def test_process_bulk_import_impl_claim_cap_abandons() -> None:
    """A crash-looping import is finalized once claims hit the cap."""
    bulk, sup = _durable_ctx(
        metadata={
            "coordinator_lease_seconds": 120,
            "coordinator_heartbeat_seconds": 30,
            "item_lease_seconds": 300,
            "max_coordinator_claims": 2,
            "max_item_attempts": 3,
            "coordinator_claims": 2,
        }
    )
    db = _impl_db()
    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(db),
        ),
        patch(
            "app.routers.bulk_import._load_bulk_import_supervisor",
            new_callable=AsyncMock,
            return_value=(bulk, sup),
        ),
        patch(
            "app.routers.bulk_import._try_claim_bulk_import_coordinator",
            new_callable=AsyncMock,
            return_value=True,
        ) as claim_mock,
        patch(
            "app.routers.bulk_import._finalize_bulk_import_abandoned",
            new_callable=AsyncMock,
        ) as abandoned_mock,
        patch(
            "app.routers.bulk_import._cleanup_orphaned_bulk_import_files",
            new_callable=AsyncMock,
        ) as cleanup_mock,
    ):
        await _process_bulk_import_impl(1)

    # The lease must be won before the cap may abandon — a peer that lost
    # the CAS can never cancel a live coordinator's items. The claim is
    # committed (not rolled back) so the previous coordinator's token
    # stays fenced out while abandonment runs.
    claim_mock.assert_awaited_once()
    db.commit.assert_awaited()
    abandoned_mock.assert_awaited_once()
    assert abandoned_mock.await_args.kwargs["bulk_import_job_id"] == 1
    assert abandoned_mock.await_args.kwargs["job_id"] == 55
    cleanup_mock.assert_awaited_once()


async def test_process_bulk_import_impl_lease_lost_stops_pump() -> None:
    """Losing the supervisor heartbeat mid-run ends the pump cleanly."""
    bulk, sup = _durable_ctx()
    db = _impl_db()
    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(db),
        ),
        patch(
            "app.routers.bulk_import._load_bulk_import_supervisor",
            new_callable=AsyncMock,
            return_value=(bulk, sup),
        ),
        patch(
            "app.routers.bulk_import._try_claim_bulk_import_coordinator",
            new_callable=AsyncMock,
            return_value=True,
        ),
        patch(
            "app.routers.bulk_import._increment_coordinator_claims",
            new_callable=AsyncMock,
            return_value=1,
        ),
        patch(
            "app.routers.bulk_import._requeue_orphaned_bulk_import_items",
            new_callable=AsyncMock,
            return_value=0,
        ),
        patch(
            "app.routers.bulk_import._heartbeat_bulk_import_coordinator",
            new_callable=AsyncMock,
            return_value=False,
        ),
        patch(
            "app.routers.bulk_import._claim_job_items",
            new_callable=AsyncMock,
        ) as claim_items,
        patch(
            "app.routers.bulk_import._track_bulk_import_item",
            new_callable=AsyncMock,
        ) as track,
        patch(
            "app.routers.bulk_import._finalize_bulk_import_supervisor",
            new_callable=AsyncMock,
        ),
        patch(
            "app.routers.bulk_import._release_bulk_import_coordinator",
            new_callable=AsyncMock,
        ),
    ):
        await _process_bulk_import_impl(1)

    claim_items.assert_not_awaited()
    track.assert_not_awaited()


async def test_bulk_import_coordinator_registers_and_cleans_up_liveness() -> None:
    """Coordinators publish Redis liveness heartbeats without reserving slots."""
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool.zrem = AsyncMock()
    pool.zremrangebyscore = AsyncMock()

    with (
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch(
            "app.routers.bulk_import._process_bulk_import_impl",
            new_callable=AsyncMock,
        ) as process_impl,
    ):
        await _process_bulk_import(77)

    process_impl.assert_awaited_once_with(77)
    assert pool.zadd.await_count == 1
    assert pool.zrem.await_count == 1
    assert pool.zremrangebyscore.await_count == 1
    assert pool.zremrangebyscore.await_args_list[0].args[0] == (
        "hriv:bulk_import:coordinators"
    )
    assert pool.zremrangebyscore.await_args.args[1] == "-inf"
    assert pool.zadd.await_args.args[0] == "hriv:bulk_import:coordinators"
    assert pool.zrem.await_args.args[0] == "hriv:bulk_import:coordinators"


async def test_bulk_import_conflict_rejected_before_staging() -> None:
    """An active import prevents a second import from creating files or rows."""
    processing_result = MagicMock()
    processing_result.all.return_value = [
        (27, datetime.now(timezone.utc).replace(tzinfo=None))
    ]
    pending_result = MagicMock()
    pending_result.all.return_value = []
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[processing_result, pending_result])

    with pytest.raises(HTTPException) as exc_info:
        await bulk_import_images(
            files=[_make_upload("blocked.png", [b"image-data", b""])],
            category_id=None,
            background_tasks=MagicMock(),
            _user=MagicMock(),
            db=db,
        )

    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == "A bulk import is already in progress"
    db.add.assert_not_called()


def _make_asyncpg_style_integrity_error(constraint_name: str) -> IntegrityError:
    """Build an ``IntegrityError`` shaped like the real SQLAlchemy+asyncpg
    wrapper: ``exc.orig`` is a DBAPI-level translated error (no
    ``constraint_name`` of its own), and the native
    ``asyncpg.exceptions.UniqueViolationError`` -- which does carry
    ``constraint_name`` as a real attribute -- is only reachable via
    ``exc.orig.__cause__``, per ``AsyncAdapt_asyncpg_connection._handle_exception``
    (``raise translated_error from native_error``). A bare mock with
    ``constraint_name`` set directly on ``exc.orig`` does not exercise this
    real structure, and ``_is_single_active_job_violation`` only recognizes
    genuine ``asyncpg.exceptions.PostgresError`` instances.
    """
    native = UniqueViolationError("duplicate key value violates unique constraint")
    native.constraint_name = constraint_name
    orig = Exception("<class 'asyncpg.exceptions.UniqueViolationError'>: ...")
    orig.__cause__ = native
    return IntegrityError("INSERT", {}, orig)


async def test_bulk_import_race_loser_gets_409_from_db_constraint(tmp_path) -> None:
    """A concurrent request that slips past the pre-check is rejected by the
    partial unique index on ``bulk_import_jobs``; the router translates the
    resulting IntegrityError into the same 409 the pre-check produces, and
    removes the file it had already staged to disk."""
    db = AsyncMock()
    db.execute.return_value = MagicMock(
        scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[])
    )
    db.add = MagicMock()
    db.commit = AsyncMock(
        side_effect=_make_asyncpg_style_integrity_error(
            "idx_bulk_import_jobs_single_active"
        )
    )
    db.rollback = AsyncMock()

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc_info:
            await bulk_import_images(
                files=[_make_upload("race.png", [b"image-data", b""])],
                category_id=None,
                background_tasks=MagicMock(),
                _user=MagicMock(),
                db=db,
            )

    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == "A bulk import is already in progress"
    db.rollback.assert_awaited_once()
    # The staged file was cleaned up rather than left orphaned on disk.
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_unrelated_integrity_error_is_not_masked_as_409(
    tmp_path,
) -> None:
    """An IntegrityError on an unrelated constraint (e.g. a category deleted
    concurrently, tripping the category_id foreign key) must propagate as-is
    rather than being reported as an active-import conflict."""
    db = AsyncMock()
    db.execute.return_value = MagicMock(
        scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[])
    )
    db.add = MagicMock()
    db.commit = AsyncMock(
        side_effect=_make_asyncpg_style_integrity_error(
            "bulk_import_jobs_category_id_fkey"
        )
    )
    db.rollback = AsyncMock()

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(IntegrityError):
            await bulk_import_images(
                files=[_make_upload("race.png", [b"image-data", b""])],
                category_id=1,
                background_tasks=MagicMock(),
                _user=MagicMock(),
                db=db,
            )

    db.rollback.assert_awaited_once()
    # This isn't the "already in progress" conflict, but the job still never
    # made it into the database, so the staged file must not be left behind
    # to leak on disk indefinitely.
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_conflict_guard_handles_naive_updated_at() -> None:
    """A naive DB timestamp is handled by the SQL recency predicate."""
    processing_result = MagicMock()
    processing_result.all.return_value = [
        (27, datetime.now(timezone.utc).replace(tzinfo=None))
    ]
    pending_result = MagicMock()
    pending_result.all.return_value = []
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[processing_result, pending_result])

    with pytest.raises(HTTPException) as exc_info:
        await bulk_import_images(
            files=[_make_upload("blocked.png", [b"image-data", b""])],
            category_id=None,
            background_tasks=MagicMock(),
            _user=MagicMock(),
            db=db,
        )

    assert exc_info.value.status_code == 409


async def test_bulk_import_conflict_allows_abandoned_recent_processing_row(
    tmp_path,
) -> None:
    """A stale coordinator without liveness must not lock out new imports;
    its abandoned row is finalized atomically alongside the new job so the
    partial unique index on bulk_import_jobs doesn't reject the insert."""
    processing_result = MagicMock()
    processing_result.all.return_value = [
        (27, datetime.now(timezone.utc) - timedelta(seconds=91))
    ]
    pending_result = MagicMock()
    pending_result.all.return_value = []
    finalize_result = MagicMock()
    finalize_result.all.return_value = [(27, None)]
    cleanup_manifest_result = MagicMock()
    cleanup_manifest_result.all.return_value = []
    db = AsyncMock()
    db.execute = AsyncMock(
        side_effect=[
            processing_result,
            pending_result,
            finalize_result,
            cleanup_manifest_result,
        ]
    )
    db.get = AsyncMock(return_value=SimpleNamespace(id=1))
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock(side_effect=lambda obj: setattr(obj, "id", 77))
    bg = MagicMock()
    pool = MagicMock()
    pool.zrangebyscore = AsyncMock(return_value=[])

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch(
            "app.routers.bulk_import.get_pool",
            new_callable=AsyncMock,
            return_value=pool,
        ),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        result = await bulk_import_images(
            files=[_make_upload("recovered.png", [b"image-data", b""])],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    # The abandoned row's finalizing UPDATE ran (3rd execute call, after the
    # two pre-check SELECTs) before the new job was committed. After the
    # commit succeeds, a 4th call looks up that row's file_manifest so any
    # staged files it left behind get cleaned up rather than leaking (see
    # ``_cleanup_orphaned_bulk_import_files``).
    assert db.execute.await_count == 4
    finalize_stmt = db.execute.await_args_list[2].args[0]
    assert "bulk_import_jobs" in str(finalize_stmt.compile())
    cleanup_stmt = db.execute.await_args_list[3].args[0]
    assert "file_manifest" in str(cleanup_stmt.compile())

    assert result.id == 77
    bg.add_task.assert_called_once()


async def test_bulk_import_schedules_job_even_when_abandoned_cleanup_fails(
    tmp_path,
) -> None:
    """Orphan-file cleanup for a finalized abandoned row is best-effort: a
    failure there (e.g. a transient DB error reading the old manifest) must
    not prevent the already-committed new job from being scheduled."""
    processing_result = MagicMock()
    processing_result.all.return_value = [
        (27, datetime.now(timezone.utc) - timedelta(seconds=91))
    ]
    pending_result = MagicMock()
    pending_result.all.return_value = []
    finalize_result = MagicMock()
    finalize_result.all.return_value = [(27, None)]
    db = AsyncMock()
    db.execute = AsyncMock(
        side_effect=[
            processing_result,
            pending_result,
            finalize_result,
            RuntimeError("transient database error"),
        ]
    )
    db.get = AsyncMock(return_value=SimpleNamespace(id=1))
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock(side_effect=lambda obj: setattr(obj, "id", 79))
    bg = MagicMock()
    pool = MagicMock()
    pool.zrangebyscore = AsyncMock(return_value=[])

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch(
            "app.routers.bulk_import.get_pool",
            new_callable=AsyncMock,
            return_value=pool,
        ),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        result = await bulk_import_images(
            files=[_make_upload("recovered.png", [b"image-data", b""])],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    # The cleanup lookup raised, but the job was already committed and is
    # still scheduled for processing.
    assert result.id == 79
    bg.add_task.assert_called_once()


async def test_bulk_import_concurrent_winner_not_discarded_as_abandoned() -> None:
    """Regression test for a race between the two pre-check SELECTs: a
    concurrent request's job that commits (as ``pending``) after the
    ``processing`` rows are read, but is picked up by the later ``pending``
    read, must never be treated as an abandoned coordinator and finalized
    out from under it. Because the recency gate now derives from the same
    rows the finalizer would otherwise act on -- not a separate, earlier
    COUNT query -- that fresh row is caught by the 409 recency check before
    any finalization/liveness logic runs at all."""
    processing_result = MagicMock()
    processing_result.all.return_value = []
    pending_result = MagicMock()
    # This row did not exist when `processing_result` was read moments
    # earlier -- it was committed by a concurrent request in between -- but
    # it is visible to the later `pending_result` read.
    pending_result.all.return_value = [(99, datetime.now(timezone.utc))]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[processing_result, pending_result])

    with pytest.raises(HTTPException) as exc_info:
        await bulk_import_images(
            files=[_make_upload("blocked.png", [b"image-data", b""])],
            category_id=None,
            background_tasks=MagicMock(),
            _user=MagicMock(),
            db=db,
        )

    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == "A bulk import is already in progress"
    # The concurrent winner's row must never reach the finalizer: only the
    # two pre-check SELECTs ran.
    assert db.execute.await_count == 2
    db.add.assert_not_called()


async def test_bulk_import_conflict_rejects_recent_pending_coordinator() -> None:
    """A queued coordinator that has not registered yet still blocks imports."""
    processing_result = MagicMock()
    processing_result.all.return_value = []
    pending_result = MagicMock()
    pending_result.all.return_value = [(27, datetime.now(timezone.utc))]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[processing_result, pending_result])

    with pytest.raises(HTTPException) as exc_info:
        await bulk_import_images(
            files=[_make_upload("blocked.png", [b"image-data", b""])],
            category_id=None,
            background_tasks=MagicMock(),
            _user=MagicMock(),
            db=db,
        )

    assert exc_info.value.status_code == 409
    db.add.assert_not_called()


async def test_bulk_import_finalizes_stale_row_when_redis_unavailable(
    tmp_path,
) -> None:
    """When Redis is unreachable, a row that is definitively stale by the
    same conservative, Redis-independent threshold ``reconcile_stale_bulk_import_jobs``
    already trusts (``_STALE_BULK_IMPORT_SECONDS``) is still finalized so the
    unique index doesn't reject the new job. Because Redis was unreachable,
    liveness was never positively confirmed, so the finalized row's staged
    files must NOT be cleaned up -- the coordinator could still be alive and
    using them (see ``liveness_confirmed_dead`` in ``bulk_import_images``)."""
    processing_result = MagicMock()
    processing_result.all.return_value = []
    pending_result = MagicMock()
    pending_result.all.return_value = [
        (27, datetime.now(timezone.utc) - timedelta(seconds=_STALE_BULK_IMPORT_SECONDS + 1))
    ]
    finalize_result = MagicMock()
    finalize_result.all.return_value = [(27, None)]
    db = AsyncMock()
    db.execute = AsyncMock(
        side_effect=[
            processing_result,
            pending_result,
            finalize_result,
        ]
    )
    db.get = AsyncMock(return_value=SimpleNamespace(id=1))
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock(side_effect=lambda obj: setattr(obj, "id", 78))
    bg = MagicMock()

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch(
            "app.routers.bulk_import.get_pool",
            new_callable=AsyncMock,
            return_value=None,
        ),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        result = await bulk_import_images(
            files=[_make_upload("recovered.png", [b"image-data", b""])],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    # No 4th execute call: liveness was never positively confirmed (Redis was
    # unreachable), so the finalized row's manifest is left untouched rather
    # than risking deletion of files a still-running coordinator might need.
    assert db.execute.await_count == 3
    assert result.id == 78
    bg.add_task.assert_called_once()


async def test_bulk_import_blocks_recent_row_when_redis_unavailable(
    tmp_path,
) -> None:
    """When Redis is unreachable, a pending/processing row that is past the
    90-second registration window but NOT yet past the conservative
    Redis-independent staleness threshold must block the new import (409)
    rather than being finalized -- a legitimately running coordinator can go
    well past 90 seconds between per-child bookkeeping updates (e.g. one
    slow image, or a worker backlog), so recency alone is not proof the
    coordinator has stopped."""
    processing_result = MagicMock()
    processing_result.all.return_value = []
    pending_result = MagicMock()
    pending_result.all.return_value = [
        (27, datetime.now(timezone.utc) - timedelta(seconds=91))
    ]
    db = AsyncMock()
    db.execute = AsyncMock(
        side_effect=[processing_result, pending_result]
    )
    db.add = MagicMock()

    with patch(
        "app.routers.bulk_import.get_pool",
        new_callable=AsyncMock,
        return_value=None,
    ):
        with pytest.raises(HTTPException) as exc_info:
            await bulk_import_images(
                files=[_make_upload("blocked.png", [b"image-data", b""])],
                category_id=None,
                background_tasks=MagicMock(),
                _user=MagicMock(),
                db=db,
            )

    assert exc_info.value.status_code == 409
    assert exc_info.value.detail == "A bulk import is already in progress"
    db.add.assert_not_called()


def _track_kwargs(tmp_path, filename="a.png") -> dict:
    stored = tmp_path / filename
    stored.write_bytes(b"img")
    return {
        "bulk_import_job_id": 1,
        "supervisor_job_id": 55,
        "item_id": 5,
        "claim_token": "tok-5",
        "original_filename": filename,
        "stored_path": str(stored),
        "category_id": 1,
        "home_collection_id": None,
        "copyright": "CC0",
        "description": None,
        "instructor_note": None,
        "active": True,
        "requested_by": 1,
        "batch_progress": _BulkImportProgress(last_child_advanced_at=time.monotonic()),
    }


async def test_get_or_create_bulk_source_image_returns_existing(tmp_path) -> None:
    """An existing (bulk job, stored path) row is reused, never duplicated."""
    existing = SimpleNamespace(id=10, status="completed")
    db = AsyncMock()
    result = MagicMock()
    result.scalar_one_or_none.return_value = existing
    db.execute = AsyncMock(return_value=result)

    src = await _get_or_create_bulk_source_image(
        db,
        bulk_import_job_id=1,
        original_filename="a.png",
        stored_path=str(tmp_path / "a.png"),
        category_id=1,
        home_collection_id=None,
        copyright="CC0",
        description=None,
        instructor_note=None,
        active=True,
        requested_by=1,
    )

    assert src is existing
    db.add.assert_not_called()


async def test_get_or_create_bulk_source_image_creates_row(tmp_path) -> None:
    """No existing row → a new pending SourceImage is flushed."""
    db = AsyncMock()
    db.add = MagicMock()
    result = MagicMock()
    result.scalar_one_or_none.return_value = None
    db.execute = AsyncMock(return_value=result)

    src = await _get_or_create_bulk_source_image(
        db,
        bulk_import_job_id=1,
        original_filename="a.png",
        stored_path=str(tmp_path / "a.png"),
        category_id=1,
        home_collection_id=None,
        copyright="",
        description="Shared description",
        instructor_note="Shared staff note",
        active=True,
        requested_by=1,
    )

    assert src.status == "pending"
    assert src.bulk_import_job_id == 1
    assert src.copyright == "Public Domain"  # empty string falls back
    assert src.description == "Shared description"
    assert src.instructor_note == "Shared staff note"
    db.add.assert_called_once_with(src)
    db.flush.assert_awaited_once()


async def test_track_bulk_import_item_completes_via_queue(tmp_path) -> None:
    """Queued child → terminal detector → item finalized as completed."""
    src = SimpleNamespace(id=10, status="pending")
    terminal = _SourceImageTerminalState(
        status="completed", error_message=None, status_message="Completed"
    )
    finalize = AsyncMock(return_value=True)

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(AsyncMock()),
        ),
        patch(
            "app.routers.bulk_import._get_or_create_bulk_source_image",
            new_callable=AsyncMock,
            return_value=src,
        ),
        patch(
            "app.routers.bulk_import.enqueue_process_source_image",
            new_callable=AsyncMock,
            return_value=EnqueueResult("queued", "submitted"),
        ) as enqueue_mock,
        patch(
            "app.routers.bulk_import._wait_for_source_image_terminal_state",
            new_callable=AsyncMock,
            return_value=terminal,
        ) as wait_mock,
        patch(
            "app.routers.bulk_import._finalize_bulk_import_item",
            finalize,
        ),
    ):
        await _track_bulk_import_item(**_track_kwargs(tmp_path))

    enqueue_mock.assert_awaited_once()
    assert enqueue_mock.await_args.args[0] == 10
    wait_mock.assert_awaited_once()
    finalize.assert_awaited_once()
    assert finalize.await_args.kwargs["terminal_status"] == "completed"
    assert finalize.await_args.kwargs["item_id"] == 5


async def test_track_bulk_import_item_folds_terminal_source(tmp_path) -> None:
    """A SourceImage already terminal (prior coordinator) skips dispatch."""
    src = SimpleNamespace(
        id=10, status="completed", error_message=None, status_message=None
    )
    finalize = AsyncMock(return_value=True)

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(AsyncMock()),
        ),
        patch(
            "app.routers.bulk_import._get_or_create_bulk_source_image",
            new_callable=AsyncMock,
            return_value=src,
        ),
        patch(
            "app.routers.bulk_import.enqueue_process_source_image",
            new_callable=AsyncMock,
        ) as enqueue_mock,
        patch(
            "app.routers.bulk_import._wait_for_source_image_terminal_state",
            new_callable=AsyncMock,
        ) as wait_mock,
        patch(
            "app.routers.bulk_import._finalize_bulk_import_item",
            finalize,
        ),
    ):
        await _track_bulk_import_item(**_track_kwargs(tmp_path))

    enqueue_mock.assert_not_awaited()
    wait_mock.assert_not_awaited()
    finalize.assert_awaited_once()
    assert finalize.await_args.kwargs["terminal_status"] == "completed"


async def test_track_bulk_import_item_records_failed_source(tmp_path) -> None:
    """A failed terminal state finalizes the item as failed with detail."""
    src = SimpleNamespace(id=10, status="pending")
    terminal = _SourceImageTerminalState(
        status="failed",
        error_message="bad header",
        status_message="Failed",
    )
    finalize = AsyncMock(return_value=True)

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(AsyncMock()),
        ),
        patch(
            "app.routers.bulk_import._get_or_create_bulk_source_image",
            new_callable=AsyncMock,
            return_value=src,
        ),
        patch(
            "app.routers.bulk_import.enqueue_process_source_image",
            new_callable=AsyncMock,
            return_value=EnqueueResult("queued", "submitted"),
        ),
        patch(
            "app.routers.bulk_import._wait_for_source_image_terminal_state",
            new_callable=AsyncMock,
            return_value=terminal,
        ),
        patch(
            "app.routers.bulk_import._finalize_bulk_import_item",
            finalize,
        ),
    ):
        await _track_bulk_import_item(**_track_kwargs(tmp_path))

    finalize.assert_awaited_once()
    assert finalize.await_args.kwargs["terminal_status"] == "failed"
    assert finalize.await_args.kwargs["error_message"] == "bad header"


async def test_track_bulk_import_item_fallback_processes_directly(tmp_path) -> None:
    """Queue-unavailable fallback runs the pipeline in-process."""
    src = SimpleNamespace(
        id=10, status="pending", error_message=None, status_message=None
    )
    done = SimpleNamespace(
        id=10, status="completed", error_message=None, status_message="Completed"
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=done)
    db.commit = AsyncMock()
    finalize = AsyncMock(return_value=True)

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(db),
        ),
        patch(
            "app.routers.bulk_import._get_or_create_bulk_source_image",
            new_callable=AsyncMock,
            return_value=src,
        ),
        patch(
            "app.routers.bulk_import.enqueue_process_source_image",
            new_callable=AsyncMock,
            return_value=EnqueueResult("fallback", "queue_unavailable"),
        ),
        patch(
            "app.routers.bulk_import._wait_for_source_image_terminal_state",
            new_callable=AsyncMock,
        ) as wait_mock,
        patch(
            "app.routers.bulk_import.process_source_image",
            new_callable=AsyncMock,
        ) as direct_mock,
        patch(
            "app.routers.bulk_import._finalize_bulk_import_item",
            finalize,
        ),
    ):
        await _track_bulk_import_item(**_track_kwargs(tmp_path))

    direct_mock.assert_awaited_once_with(10)
    wait_mock.assert_not_awaited()
    finalize.assert_awaited_once()
    assert finalize.await_args.kwargs["terminal_status"] == "completed"


async def test_track_bulk_import_item_queue_rejection_marks_failed(tmp_path) -> None:
    """Required-mode rejection marks the source failed and finalizes failed."""
    src = SimpleNamespace(id=10, status="pending")
    failed_src = SimpleNamespace(id=10, status="pending")
    db = AsyncMock()
    db.get = AsyncMock(return_value=failed_src)
    db.commit = AsyncMock()
    finalize = AsyncMock(return_value=True)
    kwargs = _track_kwargs(tmp_path)

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(db),
        ),
        patch(
            "app.routers.bulk_import._get_or_create_bulk_source_image",
            new_callable=AsyncMock,
            return_value=src,
        ),
        patch(
            "app.routers.bulk_import.enqueue_process_source_image",
            new_callable=AsyncMock,
            side_effect=TaskQueueUnavailableError("queue_unavailable"),
        ),
        patch(
            "app.routers.bulk_import._finalize_bulk_import_item",
            finalize,
        ),
    ):
        await _track_bulk_import_item(**kwargs)

    assert failed_src.status == "failed"
    assert "not started" in failed_src.error_message
    finalize.assert_awaited_once()
    assert finalize.await_args.kwargs["terminal_status"] == "failed"


async def test_track_bulk_import_item_unexpected_error_finalizes_failed(
    tmp_path,
) -> None:
    """An unexpected per-item error still finalizes the item as failed."""
    finalize = AsyncMock(return_value=True)

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(AsyncMock()),
        ),
        patch(
            "app.routers.bulk_import._get_or_create_bulk_source_image",
            new_callable=AsyncMock,
            side_effect=RuntimeError("db exploded"),
        ),
        patch(
            "app.routers.bulk_import._finalize_bulk_import_item",
            finalize,
        ),
    ):
        await _track_bulk_import_item(**_track_kwargs(tmp_path))

    finalize.assert_awaited_once()
    assert finalize.await_args.kwargs["terminal_status"] == "failed"
    assert finalize.await_args.kwargs["error_message"] == "db exploded"


async def test_track_bulk_import_item_finalize_claim_lost_is_safe(
    tmp_path,
) -> None:
    """Losing the item claim at finalize is logged, not raised."""
    src = SimpleNamespace(
        id=10, status="completed", error_message=None, status_message=None
    )

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(AsyncMock()),
        ),
        patch(
            "app.routers.bulk_import._get_or_create_bulk_source_image",
            new_callable=AsyncMock,
            return_value=src,
        ),
        patch(
            "app.routers.bulk_import._finalize_bulk_import_item",
            new_callable=AsyncMock,
            return_value=False,
        ),
    ):
        # Must not raise even though the finalize lost its claim.
        await _track_bulk_import_item(**_track_kwargs(tmp_path))


async def test_sweep_bulk_import_coordinators_spawns_and_closes(
    tmp_path,
) -> None:
    """The sweep nudges lease-free imports and closes stranded rows."""
    rows = [
        # lease-free active import → spawn a coordinator
        {
            "bulk_import_job_id": 1,
            "supervisor_status": "running",
            "lease_free": True,
        },
        # lease held by a live coordinator → skip
        {
            "bulk_import_job_id": 2,
            "supervisor_status": "running",
            "lease_free": False,
        },
        # supervisor terminal but domain row still active → close
        {
            "bulk_import_job_id": 3,
            "supervisor_status": "completed",
            "lease_free": True,
        },
    ]
    proc_mock = AsyncMock()

    with (
        patch(
            "app.routers.bulk_import.async_session",
            _make_async_session_factory(AsyncMock()),
        ),
        patch(
            "app.routers.bulk_import._list_active_bulk_import_supervisors",
            new_callable=AsyncMock,
            return_value=rows,
        ),
        patch(
            "app.routers.bulk_import._finalize_abandoned_bulk_import_jobs",
            new_callable=AsyncMock,
            return_value=[3],
        ),
        patch(
            "app.routers.bulk_import._cleanup_orphaned_bulk_import_files",
            new_callable=AsyncMock,
        ),
        patch(
            "app.routers.bulk_import._process_bulk_import",
            proc_mock,
        ),
    ):
        result = await sweep_bulk_import_coordinators()
        # Let the spawned coordinator tasks run their mocked bodies.
        for _ in range(3):
            await asyncio.sleep(0)

    assert result == {"spawned": 1, "closed": 1}
    proc_mock.assert_awaited_once_with(1)


async def test_wait_for_source_image_terminal_state_marks_stale_source_failed(
    caplog,
) -> None:
    """A queued child image that stops updating should be marked failed."""
    stale_time = datetime.now(timezone.utc) - timedelta(seconds=901)
    src = SimpleNamespace(
        id=10,
        status="processing",
        updated_at=stale_time,
        error_message=None,
        status_message="Generating tiles",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with patch("app.routers.bulk_import.async_session", return_value=db):
        result = await _wait_for_source_image_terminal_state(10, "stuck.jpg", stale_after_seconds=900)

    assert result.status == "failed"
    assert "stalled during bulk import" in result.error_message
    assert result.status_message == "Failed"
    db.commit.assert_awaited_once()
    assert any(
        record.event == "bulk_import.source_stalled"
        for record in caplog.records
    )


async def test_wait_for_source_image_terminal_state_preserves_progress_during_stall_latch() -> None:
    """A row that advances while latching a stall must not be failed."""
    stale_time = datetime.now(timezone.utc) - timedelta(seconds=901)
    processing_src = SimpleNamespace(
        id=10,
        status="processing",
        updated_at=stale_time,
        error_message=None,
        status_message="Generating tiles",
    )
    completed_src = SimpleNamespace(
        id=10,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Completed",
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[processing_src, completed_src])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    job = SimpleNamespace(job_id="job-10")

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch(
            "app.routers.bulk_import._write_source_image_abort_latch",
            new_callable=AsyncMock,
            return_value=True,
        ),
        patch(
            "app.routers.bulk_import._remove_source_image_abort_latch",
            new_callable=AsyncMock,
        ) as remove_latch,
    ):
        result = await _wait_for_source_image_terminal_state(
            10,
            "slide.jpg",
            stale_after_seconds=900,
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
            ),
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()
    remove_latch.assert_awaited_once()


async def test_wait_for_source_image_terminal_state_does_not_stale_queued_source() -> None:
    """Queued images may wait for a worker slot without being marked failed."""
    stale_time = datetime.now(timezone.utc) - timedelta(seconds=901)
    src = SimpleNamespace(
        id=12,
        status="pending",
        updated_at=stale_time,
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=12,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
    ):
        result = await _wait_for_source_image_terminal_state(
            12, "queued.jpg", stale_after_seconds=900,
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_terminal_state_does_not_fail_deep_queued_source(
    caplog,
) -> None:
    """A queued job remains valid regardless of how long it waits."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    pending_time = datetime.now(timezone.utc) - timedelta(days=2)
    src = SimpleNamespace(
        id=13,
        status="pending",
        updated_at=pending_time,
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, SimpleNamespace(
        id=13,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
    ):
        result = await _wait_for_source_image_terminal_state(
            13,
            "deep-queue.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 3600,
            ),
            pending_grace_seconds=0,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()
    job.status.assert_awaited_once()


async def test_wait_for_source_image_unknown_status_hits_pending_backstop() -> None:
    """An inconclusive status probe cannot keep the pending wait unbounded."""
    job = MagicMock()
    job.status = AsyncMock(side_effect=RuntimeError("redis read stalled"))
    job.job_id = "job-19"
    pool = MagicMock()
    pool.zadd = AsyncMock()
    src = SimpleNamespace(
        id=19,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with patch(
        "app.routers.bulk_import.async_session",
        return_value=db,
    ), patch(
        "app.routers.bulk_import.get_pool",
        new_callable=AsyncMock,
        return_value=pool,
    ):
        result = await _wait_for_source_image_terminal_state(
            19,
            "unknown-status.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 1,
            ),
            pending_grace_seconds=0,
            pending_wait_safety_cap_seconds=0,
        )

    assert result.status == "failed"
    assert "exceeded the wait ceiling" in result.error_message
    pool.zadd.assert_awaited_once()
    db.commit.assert_awaited_once()


async def test_wait_for_source_image_ignores_legacy_coordinator_capacity_detector() -> None:
    """No-slot coordinator design does not fail queued children on capacity evidence."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-capacity"
    src = SimpleNamespace(
        id=40,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=40,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool.zrem = AsyncMock()
    pool.zcount = AsyncMock(return_value=4)
    progress = _BulkImportProgress(time.monotonic() - 901)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": True},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            40,
            "capacity-starved.jpg",
            enqueue_result=EnqueueResult("queued", "submitted", job=job),
            pending_grace_seconds=0,
            stale_after_seconds=900,
            pending_wait_safety_cap_seconds=7200,
            batch_progress=progress,
            bulk_import_job_id=900,
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()
    pool.zrem.assert_not_called()


async def test_wait_for_source_image_does_not_fail_queued_child_behind_unrelated_jobs() -> None:
    """Unrelated worker work does not satisfy the coordinator deadlock detector."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-unrelated"
    src = SimpleNamespace(
        id=41,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=41,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, completed])
    execute_result = MagicMock()
    execute_result.scalar_one.return_value = 3
    db.execute = AsyncMock(return_value=execute_result)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    progress = _BulkImportProgress(time.monotonic() - 901)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": True},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            41,
            "unrelated-queue.jpg",
            enqueue_result=EnqueueResult("queued", "submitted", job=job),
            pending_grace_seconds=0,
            stale_after_seconds=900,
            pending_wait_safety_cap_seconds=7200,
            batch_progress=progress,
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()


async def test_capacity_starvation_ignores_stale_abandoned_coordinators() -> None:
    """Old processing rows do not make a healthy queue appear starved."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-stale-coordinators"
    src = SimpleNamespace(
        id=45,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=45,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zcount = AsyncMock(return_value=0)
    progress = _BulkImportProgress(time.monotonic() - 1201)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": True},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            45,
            "stale-coordinators.jpg",
            enqueue_result=EnqueueResult("queued", "submitted", job=job),
            pending_grace_seconds=0,
            stale_after_seconds=900,
            pending_wait_safety_cap_seconds=0,
            batch_progress=progress,
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_batch_progress_resets_deadlock_window() -> None:
    """A child entering processing resets the batch pending window."""
    progress = _BulkImportProgress(100.0)
    with patch("app.routers.bulk_import.time.monotonic", return_value=200.0):
        progress.observe(42, "pending")
        progress.observe(42, "processing")
    assert progress.last_child_advanced_at == 200.0


async def test_wait_for_source_image_refreshes_queue_evidence_for_in_progress_job() -> None:
    """An executing arq child is positive evidence that the queue is healthy."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.in_progress)
    src = SimpleNamespace(
        id=43,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=43,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    collect_queue = AsyncMock(
        return_value={"queue_up": True, "worker_up": True},
    )

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch("app.routers.bulk_import.collect_queue_state", collect_queue),
    ):
        result = await _wait_for_source_image_terminal_state(
            43,
            "in-progress.jpg",
            enqueue_result=EnqueueResult("queued", "submitted", job=job),
            pending_grace_seconds=0,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "completed"
    collect_queue.assert_awaited_once()


async def test_wait_for_source_image_terminal_state_latches_queued_timeout() -> None:
    """The last-resort ceiling writes an abort latch before failing the row."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-20"
    pool = MagicMock()
    pool.zadd = AsyncMock()
    src = SimpleNamespace(
        id=20,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": False, "worker_up": None},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            20,
            "never-started.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 1,
            ),
            pending_grace_seconds=0,
            pending_wait_safety_cap_seconds=0,
        )

    assert result.status == "failed"
    assert "never started" in result.error_message
    pool.zadd.assert_awaited_once()
    assert pool.zadd.await_args.args[0] == abort_jobs_ss
    assert set(pool.zadd.await_args.args[1]) == {"job-20"}
    assert isinstance(pool.zadd.await_args.args[1]["job-20"], int)
    db.commit.assert_awaited_once()
    job.abort.assert_not_called()


async def test_wait_for_source_image_terminal_state_fails_without_worker() -> None:
    """A queued child is latched and failed after repeated absent heartbeats."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-21"
    pool = MagicMock()
    pool.zadd = AsyncMock()
    events: list[str] = []
    pool.zadd.side_effect = lambda *args, **kwargs: events.append("latch")
    pool.zrem = AsyncMock(side_effect=lambda *args, **kwargs: events.append("latch-removed"))
    src = SimpleNamespace(
        id=21,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock(side_effect=lambda: events.append("commit"))
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": False},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            21,
            "no-worker.jpg",
            enqueue_result=EnqueueResult("queued", "submitted", job=job, queued_at=time.monotonic()),
            pending_grace_seconds=0,
            no_worker_window_seconds=0,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "failed"
    assert "no dedicated worker" in result.error_message
    pool.zadd.assert_awaited_once()
    db.commit.assert_awaited_once()
    assert events == ["latch", "commit", "latch-removed"]
    job.abort.assert_not_called()


async def test_wait_for_source_image_no_worker_rereads_terminal_row() -> None:
    """A concurrent completion wins over the no-worker terminal branch."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-24"
    pending = SimpleNamespace(
        id=24,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=24,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[pending, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool.zrem = AsyncMock()

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.collect_queue_state", new_callable=AsyncMock, return_value={
            "queue_up": True,
            "worker_up": False,
        }),
    ):
        result = await _wait_for_source_image_terminal_state(
            24,
            "concurrent-completion.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            pending_grace_seconds=0,
            no_worker_window_seconds=0,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "completed"
    pool.zadd.assert_awaited_once()
    pool.zrem.assert_awaited_once_with(abort_jobs_ss, "job-24")
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_no_worker_removes_latch_when_worker_starts(
    caplog,
) -> None:
    """A worker starting during latch bookkeeping is allowed to continue."""
    caplog.set_level(logging.INFO)
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-27"
    pending = SimpleNamespace(
        id=27,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    processing = SimpleNamespace(
        id=27,
        status="processing",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Processing",
    )
    completed = SimpleNamespace(
        id=27,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[pending, processing, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool.zrem = AsyncMock()

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": False},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            27,
            "worker-recovered.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            pending_grace_seconds=0,
            no_worker_window_seconds=0,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "completed"
    pool.zadd.assert_awaited_once()
    pool.zrem.assert_awaited_once_with(abort_jobs_ss, "job-27")
    db.commit.assert_not_awaited()
    assert "worker recovered before no-worker failure" in caplog.text


async def test_wait_for_source_image_processing_timeout_latches_before_failure() -> None:
    """A processing-cap failure is latched before the row becomes terminal."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-26"
    src = SimpleNamespace(
        id=26,
        status="processing",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Processing",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    events: list[str] = []
    db.commit = AsyncMock(side_effect=lambda: events.append("commit"))
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock(side_effect=lambda *args, **kwargs: events.append("latch"))
    pool.zrem = AsyncMock(side_effect=lambda *args, **kwargs: events.append("latch-removed"))

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
    ):
        result = await _wait_for_source_image_terminal_state(
            26,
            "slow-image.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            processing_wait_safety_cap_seconds=0,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "failed"
    assert "worker job timeout" in result.error_message
    pool.zadd.assert_awaited_once()
    assert events == ["latch", "commit", "latch-removed"]
    db.commit.assert_awaited_once()


async def test_wait_for_source_image_processing_timeout_removes_latch_when_pending() -> None:
    """A processing-cap race back to pending does not leave a cancellation latch."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-30"
    processing = SimpleNamespace(
        id=30,
        status="processing",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Processing",
    )
    pending = SimpleNamespace(
        id=30,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=30,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[processing, pending, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool.zrem = AsyncMock()

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
    ):
        result = await _wait_for_source_image_terminal_state(
            30,
            "processing-recovered.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            processing_wait_safety_cap_seconds=0,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "completed"
    pool.zadd.assert_awaited_once()
    pool.zrem.assert_awaited_once_with(abort_jobs_ss, "job-30")
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_processing_cap_resets_after_retry() -> None:
    """A retried processing attempt gets a fresh processing-cap window."""
    clock = [100.0]
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-31"
    processing = SimpleNamespace(
        id=31,
        status="processing",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Processing",
    )
    pending = SimpleNamespace(
        id=31,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=31,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[processing, pending, processing, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    async def advance_clock(_seconds: float) -> None:
        clock[0] += 1

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.asyncio.sleep", side_effect=advance_clock),
        patch(
            "app.routers.bulk_import.time.monotonic",
            side_effect=lambda: clock[0],
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            31,
            "processing-retry.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=clock[0],
            ),
            pending_grace_seconds=7200,
            pending_wait_safety_cap_seconds=7200,
            processing_wait_safety_cap_seconds=1,
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_timeout_rereads_terminal_row() -> None:
    """A concurrent completion wins over the pending-ceiling branch."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-25"
    pending = SimpleNamespace(
        id=25,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=25,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[pending, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool.zrem = AsyncMock()

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.collect_queue_state", new_callable=AsyncMock, return_value={
            "queue_up": False,
            "worker_up": None,
        }),
    ):
        result = await _wait_for_source_image_terminal_state(
            25,
            "concurrent-timeout.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            pending_grace_seconds=0,
            pending_wait_safety_cap_seconds=0,
        )

    assert result.status == "completed"
    pool.zadd.assert_awaited_once()
    pool.zrem.assert_awaited_once_with(abort_jobs_ss, "job-25")
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_pending_timeout_removes_latch_when_processing(
    caplog,
) -> None:
    """A child picked up during pending bookkeeping is allowed to continue."""
    caplog.set_level(logging.INFO)
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-29"
    pending = SimpleNamespace(
        id=29,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    processing = SimpleNamespace(
        id=29,
        status="processing",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Processing",
    )
    completed = SimpleNamespace(
        id=29,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[pending, processing, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock()
    pool.zrem = AsyncMock()

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": False, "worker_up": None},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            29,
            "pending-recovered.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            pending_grace_seconds=0,
            pending_wait_safety_cap_seconds=0,
        )

    assert result.status == "completed"
    pool.zadd.assert_awaited_once()
    pool.zrem.assert_awaited_once_with(abort_jobs_ss, "job-29")
    db.commit.assert_not_awaited()
    assert "advanced before pending wait failure" in caplog.text


async def test_wait_for_source_image_terminal_state_keeps_waiting_with_worker() -> None:
    """A live worker heartbeat prevents deep queued work from being failed."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-22"
    src = SimpleNamespace(
        id=22,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=22,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, src, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock()

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": True},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            22,
            "deep-queue-live-worker.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 3600,
            ),
            pending_grace_seconds=0,
            no_worker_window_seconds=1,
            pending_wait_safety_cap_seconds=0,
        )

    assert result.status == "completed"
    pool.zadd.assert_not_awaited()
    db.commit.assert_not_awaited()
    assert job.status.await_count == 2


async def test_wait_for_source_image_inconclusive_probe_preserves_no_worker_window() -> None:
    """A status-probe error does not erase absent-worker wall-clock evidence."""
    job = MagicMock()
    job.status = AsyncMock(
        side_effect=[JobStatus.queued, RuntimeError("transient Redis error")]
    )
    job.job_id = "job-29"
    pool = MagicMock()
    pool.zadd = AsyncMock()
    src = SimpleNamespace(
        id=29,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    clock = [100.0]

    async def advance_clock(_seconds: float) -> None:
        clock[0] += 1

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": False},
        ),
        patch("app.routers.bulk_import.asyncio.sleep", side_effect=advance_clock),
        patch("app.routers.bulk_import.time.monotonic", side_effect=lambda: clock[0]),
    ):
        result = await _wait_for_source_image_terminal_state(
            29,
            "intermittent-status.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=clock[0],
            ),
            pending_grace_seconds=0,
            no_worker_window_seconds=1,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "failed"
    assert "no dedicated worker" in result.error_message
    pool.zadd.assert_awaited_once()
    db.commit.assert_awaited_once()


async def test_wait_for_source_image_samples_worker_health_between_polls() -> None:
    """Worker health sampling is less frequent than child-status polling."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-28"
    pending = SimpleNamespace(
        id=28,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=28,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[pending, pending, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    collect_queue = AsyncMock(
        return_value={"queue_up": True, "worker_up": True},
    )

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch("app.routers.bulk_import._SOURCE_IMAGE_QUEUE_STATE_SAMPLE_POLLS", 2),
        patch("app.routers.bulk_import.collect_queue_state", collect_queue),
    ):
        result = await _wait_for_source_image_terminal_state(
            28,
            "sampled-worker-health.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            pending_grace_seconds=0,
            no_worker_window_seconds=120,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "completed"
    collect_queue.assert_awaited_once()
    assert job.status.await_count == 2
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_terminal_state_keeps_waiting_when_latch_fails() -> None:
    """A failed abort-latch write cannot make a pending row terminal."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-23"
    src = SimpleNamespace(
        id=23,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=23,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock(side_effect=RuntimeError("Redis unavailable"))

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.routers.bulk_import.collect_queue_state",
            new_callable=AsyncMock,
            return_value={"queue_up": True, "worker_up": False},
        ),
    ):
        result = await _wait_for_source_image_terminal_state(
            23,
            "latch-failure.jpg",
            enqueue_result=EnqueueResult("queued", "submitted", job=job, queued_at=time.monotonic()),
            pending_grace_seconds=0,
            no_worker_window_seconds=0,
            pending_wait_safety_cap_seconds=7200,
        )

    assert result.status == "completed"
    pool.zadd.assert_awaited_once()
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_terminal_state_respects_lost_job_grace(
    caplog,
) -> None:
    """A not-found job is ignored during the enqueue visibility grace period."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.not_found)
    src = SimpleNamespace(
        id=14,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=14,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[src, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
    ):
        result = await _wait_for_source_image_terminal_state(
            14,
            "grace.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            pending_grace_seconds=60,
        )

    assert result.status == "completed"
    job.status.assert_not_awaited()
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_terminal_state_fails_repeatedly_lost_job(
    caplog,
) -> None:
    """A lost child is failed only after consecutive not-found observations."""
    job = MagicMock()
    job.status = AsyncMock(
        side_effect=[JobStatus.not_found, JobStatus.not_found],
    )
    src = SimpleNamespace(
        id=15,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with patch("app.routers.bulk_import.async_session", return_value=db):
        result = await _wait_for_source_image_terminal_state(
            15,
            "lost.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 60,
            ),
            pending_grace_seconds=0,
            lost_observations=2,
        )

    assert result.status == "failed"
    assert "never started" in result.error_message
    assert "lost" in result.error_message
    assert result.status_message == "Failed"
    db.commit.assert_awaited_once()
    assert any(record.event == "bulk_import.source_job_lost" for record in caplog.records)


async def test_wait_for_source_image_terminal_state_resets_lost_observations() -> None:
    """A visible queued child interrupts consecutive lost-job observations."""
    job = MagicMock()
    job.status = AsyncMock(
        side_effect=[
            JobStatus.not_found,
            JobStatus.queued,
            JobStatus.not_found,
            JobStatus.not_found,
        ],
    )
    src = SimpleNamespace(
        id=16,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with patch("app.routers.bulk_import.async_session", return_value=db):
        result = await _wait_for_source_image_terminal_state(
            16,
            "reset.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 60,
            ),
            pending_grace_seconds=0,
            lost_observations=2,
        )

    assert result.status == "failed"
    assert job.status.await_count == 4


async def test_wait_for_source_image_terminal_state_keeps_count_on_probe_error() -> None:
    """A status probe error is inconclusive and does not erase prior evidence."""
    job = MagicMock()
    job.status = AsyncMock(
        side_effect=[JobStatus.not_found, RuntimeError("redis unavailable"), JobStatus.not_found],
    )
    src = SimpleNamespace(
        id=17,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with patch("app.routers.bulk_import.async_session", return_value=db):
        result = await _wait_for_source_image_terminal_state(
            17,
            "probe-error.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 60,
            ),
            pending_grace_seconds=0,
            lost_observations=2,
        )

    assert result.status == "failed"
    assert job.status.await_count == 3


async def test_wait_for_source_image_terminal_state_fails_complete_job_without_result() -> None:
    """A completed arq job with a pending row reports a missing result."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.complete)
    src = SimpleNamespace(
        id=18,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with patch("app.routers.bulk_import.async_session", return_value=db):
        result = await _wait_for_source_image_terminal_state(
            18,
            "complete-without-result.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 60,
            ),
            pending_grace_seconds=0,
        )

    assert result.status == "failed"
    assert "did not record a terminal" in result.error_message
    assert "never started" not in result.error_message
    db.commit.assert_awaited_once()


async def test_wait_for_source_image_not_found_rereads_before_failing() -> None:
    """A child that starts during lost-job detection is not overwritten."""
    job = MagicMock()
    job.status = AsyncMock(
        side_effect=[JobStatus.not_found, JobStatus.not_found],
    )
    pending = SimpleNamespace(
        id=44,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    processing = SimpleNamespace(
        id=44,
        status="processing",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Processing",
    )
    completed = SimpleNamespace(
        id=44,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[pending, pending, processing, completed])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.asyncio.sleep", new_callable=AsyncMock),
    ):
        result = await _wait_for_source_image_terminal_state(
            44,
            "not-found-race.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 60,
            ),
            pending_grace_seconds=0,
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_terminal_state_rereads_after_complete_probe() -> None:
    """A terminal row observed after probing wins over a stale pending read."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.complete)
    pending = SimpleNamespace(
        id=20,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    completed = SimpleNamespace(
        id=20,
        status="completed",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message=None,
    )
    async def get_source(_model, _source_id, **kwargs):
        return completed if kwargs.get("populate_existing") else pending

    db = AsyncMock()
    db.get = AsyncMock(side_effect=get_source)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with patch("app.routers.bulk_import.async_session", return_value=db):
        result = await _wait_for_source_image_terminal_state(
            20,
            "complete-race.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic() - 60,
            ),
            pending_grace_seconds=0,
        )

    assert result.status == "completed"
    db.commit.assert_not_awaited()


async def test_wait_for_source_image_terminal_state_has_safety_cap() -> None:
    """The safety cap starts when processing begins, not while pending."""
    job = MagicMock()
    job.status = AsyncMock(return_value=JobStatus.queued)
    job.job_id = "job-19"
    pending = SimpleNamespace(
        id=19,
        status="pending",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Queued",
    )
    processing = SimpleNamespace(
        id=19,
        status="processing",
        updated_at=datetime.now(timezone.utc),
        error_message=None,
        status_message="Generating tiles",
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[pending, processing, processing])
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)
    pool = MagicMock()
    pool.zadd = AsyncMock()

    with (
        patch("app.routers.bulk_import.async_session", return_value=db),
        patch("app.routers.bulk_import.get_pool", new_callable=AsyncMock, return_value=pool),
    ):
        result = await _wait_for_source_image_terminal_state(
            19,
            "safety-cap.jpg",
            enqueue_result=EnqueueResult(
                "queued",
                "submitted",
                job=job,
                queued_at=time.monotonic(),
            ),
            pending_wait_safety_cap_seconds=7200,
            processing_wait_safety_cap_seconds=0,
        )

    assert result.status == "failed"
    assert "worker job timeout" in result.error_message
    pool.zadd.assert_awaited_once()
    db.commit.assert_awaited_once()


async def test_wait_for_source_image_terminal_state_handles_naive_updated_at() -> None:
    """Naive datetimes should be coerced to UTC for stale cutoff checks."""
    stale_time_naive = datetime.now() - timedelta(seconds=901)
    src = SimpleNamespace(
        id=11,
        status="processing",
        updated_at=stale_time_naive,
        error_message=None,
        status_message="Generating tiles",
    )
    db = AsyncMock()
    db.get = AsyncMock(return_value=src)
    db.commit = AsyncMock()
    db.__aenter__ = AsyncMock(return_value=db)
    db.__aexit__ = AsyncMock(return_value=False)

    with patch("app.routers.bulk_import.async_session", return_value=db):
        result = await _wait_for_source_image_terminal_state(11, "naive.jpg", stale_after_seconds=900)

    assert result.status == "failed"
    assert "stalled during bulk import" in result.error_message
    db.commit.assert_awaited_once()


# ── _is_image_filename edge cases ─────────────────────────────────────────


def test_is_image_filename_handles_dotfile() -> None:
    """Dotfiles (e.g. ``.jpg``) have no extension per ``Path.suffix`` and are
    therefore rejected — this prevents a hidden file named after an extension
    from being treated as an image."""
    assert _is_image_filename(".jpg") is False


def test_is_image_filename_handles_no_extension() -> None:
    assert _is_image_filename("noextension") is False


def test_is_image_filename_handles_nested_path() -> None:
    assert _is_image_filename("dir/sub/photo.png") is True


# ── zip-extraction extras (exercise cleanup and deeply-nested paths) ──────


async def test_bulk_import_images_strips_directory_prefix_from_zip(tmp_path) -> None:
    """Images nested inside folders in the zip are extracted using only their
    basename.  Internal directory markers (entries ending in ``/``) are skipped."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 5

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    zip_payload = _zip_bytes({
        "nested/dir/": b"",  # directory marker — should be skipped
        "nested/dir/inner.tif": b"tif-bytes",
    })
    upload = _make_upload("deep.zip", [zip_payload, b""])

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        await bulk_import_images(
            files=[upload],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    file_entries = (
        bulk_import_module._create_bulk_import_job.await_args.kwargs[
            "file_entries"
        ]
    )
    assert len(file_entries) == 1
    # Basename only — no "nested/dir/" prefix.
    assert file_entries[0][0] == "inner.tif"
    # Stored path is under the configured source-images directory.
    assert os.path.commonpath([file_entries[0][1], str(tmp_path)]) == str(
        tmp_path
    )


# ── coordinator routing tests ─────────────────────────────────────────────


async def test_bulk_import_uses_api_hosted_coordinator(tmp_path) -> None:
    """Bulk import coordinators do not occupy arq worker slots."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 99

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        result = await bulk_import_images(
            files=[_make_upload("a.png", [b"png-bytes", b""])],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    assert result.id == 99
    bg.add_task.assert_called_once()
    _, args, kwargs = bg.add_task.mock_calls[0]
    assert args[0] is _process_bulk_import
    assert args[1] == 99
    assert kwargs == {}
    # The manifest is persisted before scheduling so startup reconciliation
    # can clean up staged files if the coordinator never finishes; the same
    # entries are also snapshotted into durable JobItems.
    file_entries = (
        bulk_import_module._create_bulk_import_job.await_args.kwargs[
            "file_entries"
        ]
    )
    added_job = db.add.call_args.args[0]
    assert added_job.file_manifest == [list(entry) for entry in file_entries]
    create_kwargs = bulk_import_module._create_bulk_import_job.await_args.kwargs
    assert create_kwargs["bulk_import_job"] is added_job
    assert create_kwargs["copyright"] is None
    assert create_kwargs["active"] is True


async def test_bulk_import_required_mode_still_schedules_api_coordinator(tmp_path) -> None:
    """Required mode applies to child worker jobs, not coordinator scheduling."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    db.add = MagicMock()
    db.commit = AsyncMock()

    async def _refresh(obj) -> None:
        obj.id = 77

    db.refresh = AsyncMock(side_effect=_refresh)
    bg = MagicMock()

    with patch("app.routers.bulk_import.settings") as mock_settings:
        mock_settings.source_images_dir = str(tmp_path)
        mock_settings.task_execution_mode = "required"
        result = await bulk_import_images(
            files=[_make_upload("b.tiff", [b"tiff-data", b""])],
            category_id=1,
            background_tasks=bg,
            _user=MagicMock(),
            db=db,
        )

    assert result.id == 77
    bg.add_task.assert_called_once()


# ── ENOSPC handling ──────────────────────────────────────────────────────


async def test_bulk_import_enospc_plain_image(tmp_path) -> None:
    """ENOSPC during plain image write returns 507 and cleans up files."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    bg = MagicMock()

    enospc = OSError(errno.ENOSPC, "No space left on device")

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch("builtins.open", side_effect=enospc),
        patch("os.makedirs"),
        patch("os.unlink") as mock_unlink,
    ):
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await bulk_import_images(
                files=[_make_upload("big.tiff", [b"data", b""])],
                category_id=1,
                background_tasks=bg,
                _user=MagicMock(),
                db=db,
            )

    assert exc.value.status_code == 507
    assert "storage" in exc.value.detail.lower()


async def test_bulk_import_enospc_zip_extraction(tmp_path) -> None:
    """ENOSPC during zip entry extraction returns 507."""
    category = SimpleNamespace(id=1)
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=category)
    bg = MagicMock()

    zip_data = _zip_bytes({"slide.tiff": b"tiff-content"})

    # zipfile.ZipFile reads the already-spooled upload file object; the
    # extraction destination is opened via builtins.open in "wb" mode.
    # Only fail on write-mode opens so the zip parse succeeds but
    # extraction hits ENOSPC.
    real_open = open

    def _open_side_effect(*args, **kwargs):
        mode = args[1] if len(args) > 1 else kwargs.get("mode", "r")
        if "w" in str(mode):
            raise OSError(errno.ENOSPC, "No space left on device")
        return real_open(*args, **kwargs)

    upload = _make_upload("archive.zip", [zip_data])
    upload.content_type = "application/zip"

    with (
        patch("app.routers.bulk_import.settings") as mock_settings,
        patch("builtins.open", side_effect=_open_side_effect),
        patch("os.makedirs"),
        patch("os.unlink"),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await bulk_import_images(
                files=[upload],
                category_id=1,
                background_tasks=bg,
                _user=MagicMock(),
                db=db,
            )

    assert exc.value.status_code == 507
    assert "storage" in exc.value.detail.lower()


# ── zip decompression-bomb guards ─────────────────────────────────────────


def _zip_bomb_db() -> AsyncMock:
    db = AsyncMock()
    db.execute.return_value = MagicMock(scalar_one=MagicMock(return_value=0), all=MagicMock(return_value=[]))
    db.get = AsyncMock(return_value=SimpleNamespace(id=1))
    return db


async def _run_zip_import(
    tmp_path, zip_data: bytes | list[bytes], **limits
) -> HTTPException:
    archives = zip_data if isinstance(zip_data, list) else [zip_data]
    uploads = [
        _make_upload(f"archive{i}.zip", [data, b""]) for i, data in enumerate(archives)
    ]
    patches = [patch("app.routers.bulk_import.settings")]
    patches.extend(
        patch(f"app.routers.bulk_import.{name}", value) for name, value in limits.items()
    )
    with contextlib.ExitStack() as stack:
        mocks = [stack.enter_context(p) for p in patches]
        mocks[0].source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await bulk_import_images(
                files=uploads,
                category_id=1,
                background_tasks=MagicMock(),
                _user=MagicMock(),
                db=_zip_bomb_db(),
            )
    return exc.value


def _forge_declared_size(zip_data: bytes, declared: int) -> bytes:
    """Rewrite the uncompressed-size field of a single-entry archive in both
    the local and central-directory headers."""
    raw = bytearray(zip_data)
    local = raw.find(b"PK\x03\x04")
    central = raw.rfind(b"PK\x01\x02")
    raw[local + 22 : local + 26] = struct.pack("<I", declared)
    raw[central + 24 : central + 28] = struct.pack("<I", declared)
    return bytes(raw)


async def test_bulk_import_zip_rejects_high_compression_ratio(tmp_path) -> None:
    """A small archive of highly compressible zeros (a classic zip bomb) is
    rejected from its headers before anything is written to disk."""
    zip_data = _zip_bytes({"bomb.png": b"\0" * (1024 * 1024)})
    assert len(zip_data) < 8 * 1024  # ~1000:1
    exc = await _run_zip_import(tmp_path, zip_data)
    assert exc.status_code == 413
    assert "compression ratio" in exc.detail
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_zip_rejects_oversized_entry(tmp_path) -> None:
    """An entry whose decompressed size exceeds the per-entry cap is rejected
    and its partial output removed."""
    zip_data = _zip_bytes({"bomb.png": os.urandom(4096), "ok.png": b"x"})
    exc = await _run_zip_import(tmp_path, zip_data, _ZIP_MAX_ENTRY_BYTES=1024)
    assert exc.status_code == 413
    assert "per-file limit" in exc.detail
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_zip_forged_small_header_cannot_bypass_limits(tmp_path) -> None:
    """A header that under-declares ``file_size`` must not let the real payload
    through: CPython's ``ZipExtFile`` truncates at the declared size and fails
    the CRC, which surfaces as an invalid-archive 400 with nothing left on
    disk. The streaming cap below is the backstop should that ever change."""
    zip_data = _forge_declared_size(_zip_bytes({"bomb.png": os.urandom(4096)}), 16)
    exc = await _run_zip_import(tmp_path, zip_data, _ZIP_MAX_ENTRY_BYTES=1024)
    assert exc.status_code == 400
    assert "not a valid zip archive" in exc.detail
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_zip_rejects_oversized_entry_streaming(tmp_path) -> None:
    """The cap is enforced on bytes actually decompressed, independently of
    the header pre-screen (bypassed here so only the streaming check remains)."""
    zip_data = _zip_bytes({"bomb.png": os.urandom(4096)})
    exc = await _run_zip_import(
        tmp_path,
        zip_data,
        _ZIP_MAX_ENTRY_BYTES=1024,
        # Disable the header pre-screen so only the streaming check remains.
        _ZipExtractBudget=type(
            "_LyingBudget",
            (bulk_import_module._ZipExtractBudget,),
            {"prescreen": lambda self, info: None},
        ),
    )
    assert exc.status_code == 413
    assert "per-file limit" in exc.detail
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_zip_rejects_cumulative_size(tmp_path) -> None:
    """Entries that individually fit but collectively exceed the archive cap
    are rejected and every already-extracted file is removed."""
    zip_data = _zip_bytes({f"img{i}.png": os.urandom(600) for i in range(4)})
    exc = await _run_zip_import(
        tmp_path, zip_data, _ZIP_MAX_ENTRY_BYTES=1024, _ZIP_MAX_TOTAL_BYTES=2000
    )
    assert exc.status_code == 413
    assert "total limit" in exc.detail
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_zip_rejects_too_many_entries(tmp_path) -> None:
    zip_data = _zip_bytes({f"img{i}.png": b"x" for i in range(5)})
    exc = await _run_zip_import(tmp_path, zip_data, _ZIP_MAX_ENTRIES=3)
    assert exc.status_code == 413
    assert "beyond 3 image files" in exc.detail
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_zip_limits_span_all_archives_in_request(tmp_path) -> None:
    """Splitting the payload across several archives in one request does not
    reset the entry-count or cumulative-size budget."""
    two_each = _zip_bytes({"a.png": b"x", "b.png": b"x"})
    exc = await _run_zip_import(tmp_path, [two_each, two_each], _ZIP_MAX_ENTRIES=3)
    assert exc.status_code == 413
    assert "archive1.zip" in exc.detail
    assert list(tmp_path.iterdir()) == []

    big = _zip_bytes({"a.png": os.urandom(600)})
    exc = await _run_zip_import(tmp_path, [big, big], _ZIP_MAX_TOTAL_BYTES=1000)
    assert exc.status_code == 413
    assert "total limit" in exc.detail
    assert list(tmp_path.iterdir()) == []


async def test_bulk_import_zip_limit_detail_truncates_long_names(tmp_path) -> None:
    """Attacker-controlled names are shortened so the reason survives the
    frontend's 200-character display cutoff."""
    zip_data = _zip_bytes({"dir/" + "n" * 300 + ".png": b"\0" * (1024 * 1024)})
    exc = await _run_zip_import(tmp_path, zip_data)
    assert exc.status_code == 413
    assert "compression ratio" in exc.detail
    assert len(exc.detail) <= 200
    assert "nnn\u2026" in exc.detail


def test_bulk_import_zip_limits_reject_invalid_settings() -> None:
    with patch("app.routers.bulk_import._ZIP_MAX_COMPRESSION_RATIO", float("nan")):
        with pytest.raises(ValueError, match="BULK_IMPORT_MAX_COMPRESSION_RATIO"):
            bulk_import_module._validate_zip_limits()
    with patch("app.routers.bulk_import._ZIP_MIN_FREE_BYTES", 0):
        with pytest.raises(ValueError, match="BULK_IMPORT_MIN_FREE_BYTES"):
            bulk_import_module._validate_zip_limits()
    with patch("app.routers.bulk_import._ZIP_MAX_ENTRIES", -1):
        with pytest.raises(ValueError, match="BULK_IMPORT_MAX_ENTRIES"):
            bulk_import_module._validate_zip_limits()
    bulk_import_module._validate_zip_limits()


async def test_bulk_import_zip_rejects_when_free_space_low(tmp_path) -> None:
    zip_data = _zip_bytes({"img.png": b"x"})
    exc = await _run_zip_import(
        tmp_path, zip_data, _ZIP_MIN_FREE_BYTES=1 << 62
    )
    assert exc.status_code == 507
    assert "storage" in exc.detail.lower()
    assert list(tmp_path.iterdir()) == []
