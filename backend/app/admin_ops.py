"""Background execution logic for admin import/export tasks.

Each ``run_*`` coroutine is designed to be called from an arq worker task
or from a FastAPI ``BackgroundTasks`` fallback.  They manage their own
database sessions and update the :class:`~app.models.AdminTask` record
with progress, log output, and results.
"""

import asyncio
import hashlib
import io
import json
import logging
import os
import re
import queue
import shutil
import subprocess
import tarfile
import tempfile
import threading
import time
import uuid
from collections.abc import Awaitable, Callable, Iterator
from contextlib import ExitStack
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import TextIO, TypeVar

from opentelemetry import trace
from opentelemetry.trace import StatusCode
from sqlalchemy import func, insert, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer
from starlette.background import BackgroundTasks

from .backup_access import (
    BackupRestoreNotConfiguredError,
    BackupSnapshotCancelledError,
    restore_snapshot_file,
)
from .access_levels import apply_legacy_access_model, sanitize_legacy_collection_access
from .browse_state import bump_browse_revision
from .board_archives import (
    SAVED_VIEW_ID_TABLES, clear_saved_views, export_saved_views, import_saved_views,
)
from .component_versions import get_app_version
from .custom_covers import export_cover, import_cover
from .database import get_async_session, settings
from .collection_slots import export_slots, import_slots
from .models import (
    ACTIVE_TASK_STATUSES,
    AdminTask,
    Announcement,
    AnnouncementReaction,
    Category,
    Collection,
    ContentMedia,
    Group,
    Image,
    Job,
    JobItem,
    MeasurementFinding,
    Program,
    SourceImage,
    User,
    announcement_groups,
    announcement_programs,
)
from .rebuild_fixture import (
    FIXTURE_ARCHIVE_LOCK_FILENAME as REBUILD_FIXTURE_ARCHIVE_LOCK_FILENAME,
    FIXTURE_DIRNAME as REBUILD_FIXTURE_DIRNAME,
    release_rebuild_fixture_archive_lock,
    select_rebuild_fixture_rows,
    try_acquire_rebuild_fixture_archive_lock,
)
from .upload_staging import UPLOAD_SPOOL_DIR_NAME
from .rebuild_locks import (
    acquire_rebuild_creation_lock,
    find_active_rebuild,
)
from .tile_order import INITIAL_SCOPE_REVISION
from .snapshot_files import snapshot_files, snapshot_relative_target
from .worker import TaskQueueUnavailableError, enqueue_admin_task

logger = logging.getLogger(__name__)

_CHUNK_SIZE = 1024 * 1024  # 1 MiB

# Directory where background task outputs are stored.
_TASKS_DIR = os.environ.get(
    "ADMIN_TASKS_DIR",
    os.path.join(str(Path(settings.tiles_dir).parent), "admin_tasks"),
)
_IMPORT_STAGING_DIR = os.environ.get(
    "IMPORT_STAGING_DIR",
    os.path.join(str(Path(settings.data_dir)), ".import-staging"),
)
_IMPORT_STAGING_FREE_SPACE_FACTOR = float(
    os.environ.get("IMPORT_STAGING_FREE_SPACE_FACTOR", "1.25")
)
_IMPORT_STAGING_MIN_FREE_BYTES = int(
    os.environ.get("IMPORT_STAGING_MIN_FREE_BYTES", str(1024 * 1024 * 1024))
)
_IMPORT_STAGING_FREE_SPACE_CHECK_INTERVAL_BYTES = 512 * 1024 * 1024


# ── Retained import archive integrity ──────────────────────
#
# The SHA-256 of an import archive is recorded on its AdminTask the first
# time the archive is imported.  Reruns of a retained archive inherit the
# recorded checksum and verify the on-disk file still matches before any
# extraction, so corrupted or modified retained archives are rejected.

FILES_IMPORT_CHECKSUM_MISMATCH_MESSAGE = (
    "The retained archive no longer matches the originally uploaded file "
    "and cannot be reused. Please upload a new archive."
)


def compute_archive_sha256(
    path: str | Path,
    cancel_event: threading.Event | None = None,
) -> str:
    """Return the hex SHA-256 digest of *path*, read in chunks.

    When *cancel_event* is provided it is checked between reads so a
    cancelled caller can stop the pass early instead of reading the rest
    of a multi-GB archive; :class:`TaskCancelled` is raised once set.
    """
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(_CHUNK_SIZE), b""):
            if cancel_event is not None and cancel_event.is_set():
                raise TaskCancelled("Task cancelled by admin")
            digest.update(chunk)
    return digest.hexdigest()


# ── Filesystem export/import archive manifest ──────────────
#
# Every filesystem export embeds a small JSON manifest at the archive
# root (next to the ``data/`` payload) so future releases can evolve the
# archive layout safely.  Imports validate the manifest when present;
# archives created before manifests existed are accepted as legacy
# format-version 0 archives to keep previously retained archives usable.

FILES_EXPORT_MANIFEST_NAME = "hriv-manifest.json"
FILES_EXPORT_FORMAT_VERSION = 1
SUPPORTED_FILES_IMPORT_FORMAT_VERSIONS = frozenset({FILES_EXPORT_FORMAT_VERSION})


def build_files_export_manifest() -> dict[str, object]:
    """Build the manifest embedded at the root of filesystem exports."""
    return {
        "format_version": FILES_EXPORT_FORMAT_VERSION,
        "hriv_version": get_app_version(),
        "export_type": "filesystem",
        "created_at": datetime.now(timezone.utc)
        .isoformat()
        .replace("+00:00", "Z"),
    }


def _add_manifest_member(tar: tarfile.TarFile) -> int:
    """Append the export manifest as the first member of *tar*.

    Returns the manifest payload size in bytes.
    """
    payload = json.dumps(build_files_export_manifest(), indent=2).encode("utf-8")
    info = tarfile.TarInfo(FILES_EXPORT_MANIFEST_NAME)
    info.size = len(payload)
    info.mtime = int(datetime.now(timezone.utc).timestamp())
    tar.addfile(info, io.BytesIO(payload))
    return len(payload)


def _validate_files_import_manifest(staging_root: Path) -> int:
    """Validate the archive manifest extracted into *staging_root*.

    Returns the archive's ``format_version``, or ``0`` for legacy
    archives that predate manifests (still importable).  Raises
    :class:`ValueError` with an operator-facing message when the
    manifest is unreadable, is for a different export type, or declares
    an unsupported format version.  The manifest file is removed from
    the staging root after validation so it is never swapped into the
    data directory.
    """
    manifest_path = staging_root / FILES_EXPORT_MANIFEST_NAME
    if not manifest_path.exists() and not manifest_path.is_symlink():
        logger.warning(
            "Filesystem import archive has no manifest; treating as legacy format",
            extra={"event": "admin_task.files_import_legacy_archive"},
        )
        return 0
    if manifest_path.is_symlink() or not manifest_path.is_file():
        raise ValueError(
            f"Archive manifest ({FILES_EXPORT_MANIFEST_NAME}) must be a "
            "regular file"
        )
    try:
        raw = manifest_path.read_bytes().decode("utf-8", errors="replace")
    except OSError as exc:
        raise ValueError(
            f"Could not read archive manifest ({FILES_EXPORT_MANIFEST_NAME}) "
            f"from the staging directory: {exc}"
        ) from exc
    finally:
        try:
            manifest_path.unlink()
        except OSError:
            logger.warning("Failed to remove staged manifest", exc_info=True)
    try:
        manifest = json.loads(raw)
    except ValueError as exc:
        raise ValueError(
            f"Archive manifest ({FILES_EXPORT_MANIFEST_NAME}) is not valid JSON: {exc}"
        ) from exc
    if not isinstance(manifest, dict):
        raise ValueError(
            f"Archive manifest ({FILES_EXPORT_MANIFEST_NAME}) must be a JSON object"
        )
    export_type = manifest.get("export_type")
    if export_type != "filesystem":
        raise ValueError(
            "Archive manifest declares export_type "
            f"{export_type!r}; expected 'filesystem'. This archive is not a "
            "filesystem export."
        )
    format_version = manifest.get("format_version")
    if not isinstance(format_version, int) or isinstance(format_version, bool):
        raise ValueError(
            "Archive manifest has a missing or invalid format_version; "
            "expected an integer."
        )
    if format_version not in SUPPORTED_FILES_IMPORT_FORMAT_VERSIONS:
        supported = ", ".join(
            str(v) for v in sorted(SUPPORTED_FILES_IMPORT_FORMAT_VERSIONS)
        )
        raise ValueError(
            f"Archive format version {format_version} is not supported by this "
            f"release (supported: {supported}). The archive was created by "
            f"HRIV {manifest.get('hriv_version', 'unknown')}; upgrade this "
            "deployment or re-export from a compatible release."
        )
    return format_version


def _ensure_tasks_dir() -> str:
    os.makedirs(_TASKS_DIR, exist_ok=True)
    return _TASKS_DIR


def _ensure_import_staging_dir() -> str:
    os.makedirs(_IMPORT_STAGING_DIR, exist_ok=True)
    return _IMPORT_STAGING_DIR


def format_bytes(num_bytes: int) -> str:
    for unit in ("B", "KiB", "MiB", "GiB", "TiB"):
        if num_bytes < 1024 or unit == "TiB":
            if unit == "B":
                return f"{num_bytes:.0f} {unit}"
            return f"{num_bytes:.1f} {unit}"
        num_bytes /= 1024
    return f"{num_bytes:.1f} TiB"


def _ensure_import_staging_free_space(staging_dir: Path) -> None:
    free_bytes = shutil.disk_usage(staging_dir).free
    if free_bytes < _IMPORT_STAGING_MIN_FREE_BYTES:
        raise ValueError(
            "Insufficient free space on data volume during filesystem import: "
            f"have {format_bytes(free_bytes)} free, "
            f"need at least {format_bytes(_IMPORT_STAGING_MIN_FREE_BYTES)}"
        )


def _ensure_import_staging_same_device(staging_dir: Path, data_dir: Path) -> None:
    """Fail fast if staging and data directories are on different filesystems.

    On-volume staging restores entries by atomically renaming them from the
    staging directory into ``data_dir`` (``_swap_imported_entries``). ``os.rename``
    only works within a single filesystem, so a misconfigured
    ``IMPORT_STAGING_DIR`` on a different volume would otherwise surface as a
    cryptic ``EXDEV`` ("Invalid cross-device link") failure part-way through the
    swap. Checking up front produces a clear, actionable error instead.
    """
    if os.stat(staging_dir).st_dev != os.stat(data_dir).st_dev:
        raise ValueError(
            "Filesystem import staging directory must be on the same volume as "
            f"the data directory: staging '{staging_dir}' and data '{data_dir}' "
            "are on different filesystems, so restored entries cannot be "
            "atomically moved into place (os.rename fails with EXDEV / "
            "cross-device link). Set IMPORT_STAGING_DIR to a path on the data "
            "volume."
        )


def _remove_path(path: Path) -> None:
    if not path.exists() and not path.is_symlink():
        return
    if path.is_dir() and not path.is_symlink():
        shutil.rmtree(path)
    else:
        path.unlink()


def _unique_sibling_path(path: Path, suffix: str) -> Path:
    timestamp = int(datetime.now(timezone.utc).timestamp())
    candidate = path.with_name(f"{path.name}{suffix}-{timestamp}")
    counter = 0
    while candidate.exists():
        counter += 1
        candidate = path.with_name(f"{path.name}{suffix}-{timestamp}-{counter}")
    return candidate


class _CountingReader:
    def __init__(
        self,
        fileobj,
        *,
        on_bytes: Callable[[int], None] | None = None,
        cancel_event: threading.Event | None = None,
    ) -> None:
        self._fileobj = fileobj
        self._on_bytes = on_bytes
        self._cancel_event = cancel_event

    def read(self, size: int = -1):
        if self._cancel_event is not None and self._cancel_event.is_set():
            return b""
        chunk = self._fileobj.read(size)
        if chunk and self._on_bytes is not None:
            self._on_bytes(len(chunk))
        return chunk

    def close(self) -> None:
        self._fileobj.close()


def _extract_archive_stream(
    tmp_archive: str,
    staging_dir: Path,
    *,
    cancel_event: threading.Event | None = None,
    on_progress: Callable[[str, int, int], None] | None = None,
) -> int:
    archive_size = os.path.getsize(tmp_archive)
    if on_progress is not None:
        on_progress("extract", 0, archive_size)

    compressed_read = 0
    last_free_space_check = 0

    def _on_bytes(count: int) -> None:
        nonlocal compressed_read, last_free_space_check
        compressed_read += count
        if on_progress is not None:
            on_progress("extract", compressed_read, archive_size)
        if compressed_read - last_free_space_check >= (
            _IMPORT_STAGING_FREE_SPACE_CHECK_INTERVAL_BYTES
        ):
            last_free_space_check = compressed_read
            _ensure_import_staging_free_space(staging_dir)

    pigz_path = shutil.which("pigz")
    member_count = 0
    if pigz_path is not None:
        proc = subprocess.Popen(
            [pigz_path, "-dc"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
        )
        feeder_exc: list[BaseException | None] = [None]
        feeder_done = threading.Event()

        def _feed_archive() -> None:
            try:
                assert proc.stdin is not None
                with open(tmp_archive, "rb") as archive_fh:
                    while True:
                        if cancel_event is not None and cancel_event.is_set():
                            break
                        chunk = archive_fh.read(_CHUNK_SIZE)
                        if not chunk:
                            break
                        proc.stdin.write(chunk)
                        _on_bytes(len(chunk))
                    try:
                        proc.stdin.close()
                    except OSError:
                        # Best-effort close; the pipe may already be gone during cancellation or shutdown.
                        pass
            except (KeyboardInterrupt, SystemExit, GeneratorExit):
                try:
                    if proc.stdin is not None and not proc.stdin.closed:
                        proc.stdin.close()
                except OSError:
                    # Best-effort close; the pipe may already be gone.
                    pass
                raise
            except Exception as exc:
                feeder_exc[0] = exc
                try:
                    if proc.stdin is not None and not proc.stdin.closed:
                        proc.stdin.close()
                except OSError:
                    # Best-effort close; the pipe may already be broken.
                    pass
            finally:
                feeder_done.set()

        feeder = threading.Thread(target=_feed_archive, daemon=True)
        feeder.start()
        try:
            assert proc.stdout is not None
            with tarfile.open(fileobj=proc.stdout, mode="r|") as tar:
                for member in tar:
                    if cancel_event is not None and cancel_event.is_set():
                        raise TaskCancelled("Task cancelled by admin")
                    tar.extract(member, path=str(staging_dir), filter="data")
                    member_count += 1
            if feeder_exc[0] is not None:
                raise feeder_exc[0]
            returncode = proc.wait()
            if returncode != 0:
                stderr = (
                    proc.stderr.read().decode("utf-8", errors="replace").strip()
                    if proc.stderr is not None
                    else ""
                )
                raise RuntimeError(
                    f"pigz failed with exit code {returncode}"
                    + (f": {stderr}" if stderr else "")
                )
        except Exception as exc:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
            if feeder_exc[0] is not None:
                raise feeder_exc[0] from exc
            raise
        except (KeyboardInterrupt, SystemExit, GeneratorExit):
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()
            raise
        finally:
            feeder_done.wait(timeout=5)
            feeder.join(timeout=5)
            if proc.stdout is not None:
                proc.stdout.close()
            if proc.stderr is not None:
                proc.stderr.close()
    else:
        reader = _CountingReader(
            open(tmp_archive, "rb"),
            on_bytes=_on_bytes,
            cancel_event=cancel_event,
        )
        try:
            with tarfile.open(fileobj=reader, mode="r|gz") as tar:
                for member in tar:
                    if cancel_event is not None and cancel_event.is_set():
                        raise TaskCancelled("Task cancelled by admin")
                    tar.extract(member, path=str(staging_dir), filter="data")
                    member_count += 1
        except Exception as exc:
            if cancel_event is not None and cancel_event.is_set():
                raise TaskCancelled("Task cancelled by admin") from exc
            raise
        finally:
            reader.close()

    return member_count



def _swap_imported_entries(
    extracted_dir: Path,
    data_dir: Path,
    tiles_dir: str,
    source_images_dir: str,
    *,
    cancel_event: threading.Event | None = None,
) -> dict[str, int]:
    tasks_basename = os.path.basename(_TASKS_DIR)
    staging_basename = os.path.basename(_IMPORT_STAGING_DIR)
    tiles_basename = os.path.basename(os.path.normpath(settings.tiles_dir))
    moved: list[tuple[Path, Path | None]] = []

    def _check_cancel() -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise TaskCancelled("Task cancelled by admin")

    try:
        entries = [
            (entry, data_dir / entry.name)
            for entry in sorted(extracted_dir.iterdir(), key=lambda p: p.name)
            if entry.name not in {tasks_basename, staging_basename, tiles_basename}
        ]
        archived_tiles = extracted_dir / tiles_basename
        entries.extend(
            (path, Path(tiles_dir) / snapshot_relative_target(path.relative_to(archived_tiles)))
            for path in snapshot_files(archived_tiles)
        )
        for entry, target in entries:
            _check_cancel()
            if not target.parent.resolve().is_relative_to(data_dir.resolve()):
                raise ValueError("Restore target escapes the data directory")
            target.parent.mkdir(parents=True, exist_ok=True)
            with ExitStack() as staging:
                promote = os.rename
                if entry.is_relative_to(archived_tiles):
                    temporary_dir = staging.enter_context(
                        tempfile.TemporaryDirectory(dir=target.parent, prefix=".restore-")
                    )
                    staged_entry = Path(temporary_dir) / entry.name
                    shutil.copyfile(entry, staged_entry)
                    entry = staged_entry
                    promote = os.replace
                    _check_cancel()
                backup = (
                    _unique_sibling_path(target, ".bak")
                    if target.exists() or target.is_symlink()
                    else None
                )
                if backup is not None:
                    os.rename(str(target), str(backup))
                try:
                    promote(str(entry), str(target))
                except Exception:
                    if target.exists() or target.is_symlink():
                        _remove_path(target)
                    if backup is not None and backup.exists():
                        try:
                            os.rename(str(backup), str(target))
                        except OSError:
                            logger.debug(
                                "Failed to restore backup path %s to %s during rollback",
                                backup,
                                target,
                                exc_info=True,
                            )
                    raise
                moved.append((target, backup))
    except Exception:
        for target, backup in reversed(moved):
            try:
                if target.exists() or target.is_symlink():
                    _remove_path(target)
            except OSError:
                logger.debug(
                    "Failed to remove partially restored path %s during rollback",
                    target,
                    exc_info=True,
                )
            if backup is not None and backup.exists():
                try:
                    os.rename(str(backup), str(target))
                except OSError:
                    logger.debug(
                        "Failed to restore backup path %s to %s during rollback",
                        backup,
                        target,
                        exc_info=True,
                    )
        raise

    for _target, backup in reversed(moved):
        if backup is not None and backup.exists():
            try:
                _remove_path(backup)
            except OSError:
                logger.warning(
                    "Filesystem import left backup path behind after success: %s",
                    backup,
                    extra={"event": "admin_task.files_import_backup_orphaned"},
                    exc_info=True,
                )

    # The export omits the transient upload spool dir, so the restored
    # source_images tree has none — recreate it or a running API pod whose
    # TMPDIR still points there fails tempfile rollover (#1365). Transient
    # filesystem errors get a bounded retry; a persistent failure is logged
    # loudly but does not fail the import — the restore itself succeeded,
    # and UploadBodyLimitMiddleware recreates the dir on the next upload
    # request either way.
    spool_dir = os.path.join(source_images_dir, UPLOAD_SPOOL_DIR_NAME)
    for attempt in range(3):
        try:
            os.makedirs(spool_dir, exist_ok=True)
            break
        except OSError:
            if attempt == 2:
                logger.error(
                    "Failed to recreate upload spool directory after import",
                    extra={"event": "admin_task.files_import_spool_dir_failed"},
                    exc_info=True,
                )
            else:
                time.sleep(1)

    tiles_path = Path(tiles_dir)
    source_path = Path(source_images_dir)
    tiles_count = 0
    source_count = 0
    if tiles_path.exists():
        tiles_count = sum(1 for f in tiles_path.rglob("*") if f.is_file())
    if source_path.exists():
        source_count = sum(1 for f in source_path.rglob("*") if f.is_file())

    return {"tile_files": tiles_count, "source_files": source_count}


# Threshold (seconds) after which an in-flight admin task with no
# ``updated_at`` progress is considered abandoned and eligible for the
# startup reconciler to mark as ``failed``.  Every task runner writes to
# ``updated_at`` at least every few seconds via ``_update_task`` (see the
# verbose archive poller in ``run_files_export`` for example), so 15 min
# is generously large.  Configurable via env for clusters with unusually
# long individual checkpoints.
_STALE_TASK_THRESHOLD_SECONDS = int(
    os.environ.get("ADMIN_TASK_STALE_SECONDS", "900")
)
_TASK_HEARTBEAT_INTERVAL_SECONDS = 2

_T = TypeVar("_T")


# ── Helpers ────────────────────────────────────────────────


class TaskCancelled(Exception):
    """Raised when an admin task detects a cancellation request."""



def one_reaction_per_reader(rows: list[dict]) -> list[dict]:
    """Keep each reader's newest reaction per announcement (highest ``id``).

    Dumps taken before ``0044_one_reaction_per_user`` may hold several emojis
    per reader; the live schema allows one, so mirror the migration's choice.
    """
    newest: dict[tuple[int, int], dict] = {}
    for row in rows:
        key = (row["announcement_id"], row["user_id"])
        current = newest.get(key)
        if current is None or (row.get("id") or 0) > (current.get("id") or 0):
            newest[key] = row
    return sorted(newest.values(), key=lambda r: r.get("id") or 0)


async def reconcile_stale_tasks(
    session: AsyncSession,
    stale_after_seconds: int = _STALE_TASK_THRESHOLD_SECONDS,
) -> int:
    """Mark orphaned in-flight admin tasks as ``failed``.

    A task is considered stale when its status is still ``pending``,
    ``running`` or ``cancelling`` but its ``updated_at`` timestamp is
    older than *stale_after_seconds*.  This runs as part of the
    reconciliation sweep (see ``reconciliation.py``) — at backend startup
    in ``local`` mode, and periodically via worker cron in ``required``
    mode — so tasks whose runner process died (pod crash, OOM kill,
    rollout) are cleared up instead of blocking the ``_create_task``
    concurrency guard indefinitely.

    The threshold guards against multi-replica deployments: a freshly
    starting pod will not clobber a task actively running on a sibling
    pod because that sibling pod is writing progress to ``updated_at``.

    Returns the number of rows updated.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=stale_after_seconds)
    stmt = (
        update(AdminTask)
        .where(
            AdminTask.status.in_(ACTIVE_TASK_STATUSES),
            AdminTask.updated_at < cutoff,
        )
        .values(
            status="failed",
            error_message=(
                "Task marked as failed by reconciliation — no progress "
                f"update for more than {stale_after_seconds}s; the runner "
                "likely crashed before it could finalise the task."
            ),
            # Core-level ``update()`` skips SQLAlchemy's ``onupdate``
            # hooks on ``updated_at``; set it explicitly so the row
            # reflects the reconciliation time rather than the moment
            # the original runner last wrote progress.
            updated_at=func.now(),
        )
        .returning(AdminTask.id)
    )
    result = await session.execute(stmt)
    ids = [row[0] for row in result.all()]
    await session.commit()
    if ids:
        logger.warning(
            "Reconciled %d stale admin task(s) to 'failed' via reconciliation sweep",
            len(ids),
            extra={
                "event": "admin_task.reconciled_stale",
                "task_ids": ids,
                "stale_after_seconds": stale_after_seconds,
            },
        )
    _cleanup_stale_export_staging_files(stale_after_seconds)
    return len(ids)


def _cleanup_stale_export_staging_files(stale_after_seconds: int) -> None:
    """Delete abandoned filesystem-export staging archives.

    Export archives are staged in the tasks dir under a hidden
    ``.export-staging-`` prefix before the final rename; a runner that
    dies mid-archive (pod crash, eviction) leaves the partial file
    behind on the data volume.  A live export keeps its staging file's
    mtime fresh as tar appends, so only files older than
    *stale_after_seconds* are removed.
    """
    cutoff = time.time() - stale_after_seconds
    try:
        entries = os.listdir(_TASKS_DIR)
    except OSError:
        return
    for name in entries:
        if not name.startswith(".export-staging-"):
            continue
        path = os.path.join(_TASKS_DIR, name)
        try:
            if os.path.getmtime(path) < cutoff:
                os.unlink(path)
                logger.warning(
                    "Removed abandoned export staging file",
                    extra={
                        "event": "admin_task.export_staging_cleanup",
                        "path": path,
                    },
                )
        except OSError:
            continue


async def _update_task(
    session: AsyncSession,
    task: AdminTask,
    *,
    status: str | None = None,
    progress: int | None = None,
    log_line: str | None = None,
    result_filename: str | None = None,
    result_path: str | None = None,
    error_message: str | None = None,
    check_cancelled: bool = False,
) -> None:
    """Persist incremental updates to an AdminTask record.

    When *check_cancelled* is ``True`` the helper re-reads the task from
    the database before applying changes.  If the status has been set to
    ``cancelling`` (by the cancel endpoint) a :class:`TaskCancelled`
    exception is raised so the caller can abort cleanly.
    """
    if check_cancelled:
        await session.refresh(task, attribute_names=["status"])
        if task.status in ("cancelling", "cancelled"):
            raise TaskCancelled("Task cancelled by admin")

    if status is not None:
        task.status = status
    if progress is not None:
        task.progress = progress
    if log_line is not None:
        task.log = (task.log or "") + log_line + "\n"
    if result_filename is not None:
        task.result_filename = result_filename
    if result_path is not None:
        task.result_path = result_path
    if error_message is not None:
        task.error_message = error_message
    await session.commit()


async def _heartbeat_task(session: AsyncSession, task: AdminTask) -> None:
    """Touch ``updated_at`` without appending a log line or changing status.

    Some long-running admin operations only poll for cancellation (see
    ``_poll_cancel_only`` below) without otherwise calling ``_update_task``
    for their entire duration — e.g. a large Azure blob restore or a
    filesystem export's initial file-count scan. Reconciliation now runs
    periodically (an arq worker cron job in ``TASK_EXECUTION_MODE=required``,
    not just once at API startup — see ``reconciliation.py``), so a task
    whose ``updated_at`` goes untouched for longer than
    ``ADMIN_TASK_STALE_SECONDS`` would otherwise be marked ``failed`` by
    ``reconcile_stale_tasks`` while it is still genuinely running. Calling
    this on the same cadence as the cancellation poll keeps such tasks
    correctly recognised as alive.
    """
    task.updated_at = datetime.now(timezone.utc)
    await session.commit()


async def _poll_task_heartbeat(task_id: int) -> None:
    """Heartbeat an active task and return when cancellation is requested.

    Used by ``_run_with_task_heartbeat`` for runners that hand a single
    long checkpoint off to a thread (a per-image tile rebuild, an import
    archive checksum): the poll keeps ``updated_at`` fresh on its own
    session so the periodic reconciliation sweep does not mark the task
    ``failed`` while real work is still in flight, and returns once the
    task leaves the active statuses so the wrapper can abort.
    """
    async with get_async_session()() as session:
        while True:
            await asyncio.sleep(_TASK_HEARTBEAT_INTERVAL_SECONDS)
            result = await session.execute(
                update(AdminTask)
                .where(
                    AdminTask.id == task_id,
                    AdminTask.status.in_(ACTIVE_TASK_STATUSES),
                )
                .values(updated_at=func.now())
                .returning(AdminTask.status)
            )
            status = result.scalar_one_or_none()
            await session.commit()
            if status is None or status in ("cancelling", "cancelled"):
                return


async def _run_with_task_heartbeat(
    task_id: int,
    operation: Awaitable[_T],
) -> _T:
    """Run *operation* while heartbeating the task's ``updated_at``.

    Returns the operation's result. When the task's status changes to a
    cancellation state while *operation* is in flight, the operation is
    cancelled (best effort: work already inside a thread may still run to
    completion) and :class:`TaskCancelled` is raised.
    """
    operation_task = asyncio.ensure_future(operation)
    poll_task = asyncio.create_task(_poll_task_heartbeat(task_id))
    try:
        done, _pending = await asyncio.wait(
            [operation_task, poll_task],
            return_when=asyncio.FIRST_COMPLETED,
        )
        if operation_task in done:
            poll_task.cancel()
            return operation_task.result()

        poll_error = (
            poll_task.exception()
            if not poll_task.cancelled()
            else None
        )
        if not operation_task.done():
            operation_task.cancel()
        await asyncio.gather(operation_task, return_exceptions=True)
        if poll_error is not None:
            raise poll_error
        raise TaskCancelled("Task cancelled by admin")
    finally:
        if not operation_task.done():
            operation_task.cancel()
        if not poll_task.done():
            poll_task.cancel()
        await asyncio.gather(
            operation_task,
            poll_task,
            return_exceptions=True,
        )


def _announcement_rows_from_dump(dump: dict) -> list[dict]:
    """Return announcement rows from a dump, mapping the pre-0042 shape.

    New dumps carry an ``"announcements"`` list.  Older dumps carry a
    ``"changelog_entries"`` list (→ ``kind='release'`` / ``audience='staff'``
    announcements, ids preserved) plus an ``"announcement"`` singleton object
    (→ one ``audience='everyone'`` banner announcement when its message is not
    blank; ``enabled`` maps to the publish window).
    """
    rows = list(dump.get("announcements") or [])
    if "announcements" in dump:
        return rows
    for entry in dump.get("changelog_entries", []) or []:
        rows.append(
            {
                "id": entry.get("id"),
                "title": entry.get("title"),
                "message": entry.get("body", ""),
                "kind": "release",
                "audience": "staff",
                "author_id": None,
                "publish_at": entry.get("published_at"),
                "notified_at": entry.get("published_at"),
                "created_at": entry.get("created_at") or entry.get("published_at"),
                "updated_at": entry.get("updated_at") or entry.get("published_at"),
            }
        )
    ann_data = dump.get("announcement") or {}
    message = (ann_data.get("message") or "").strip()
    if message:
        used_ids = {r["id"] for r in rows if r.get("id") is not None}
        next_id = max(used_ids, default=0) + 1
        published = ann_data.get("created_at") if ann_data.get("enabled") else None
        rows.append(
            {
                "id": next_id,
                "title": None,
                "message": ann_data.get("message", ""),
                "kind": "notice",
                "audience": "everyone",
                "author_id": None,
                "publish_at": published,
                "notified_at": published,
                "banner": True,
                "created_at": ann_data.get("created_at"),
                "updated_at": ann_data.get("updated_at"),
            }
        )
    return rows


def _seed_announcement_seen(metadata: dict | None, release_rows: list[dict]) -> dict | None:
    """Mirror migration 0042 for pre-0042 dumps: ``changelog_last_read_at`` →
    ``announcement_seen`` markers for the release notes published on or before
    it. Other metadata keys are preserved; the legacy key is kept too (the
    deployed frontend still reads it until #1838)."""
    if not metadata or not isinstance(metadata, dict):
        return metadata
    last_read = _parse_dt(metadata.get("changelog_last_read_at"))
    if last_read is None:
        return metadata
    seen = dict(metadata.get("announcement_seen") or {})
    for row in release_rows:
        if row.get("kind") != "release" or row.get("id") is None:
            continue
        published = _parse_dt(row.get("notified_at") or row.get("publish_at"))
        if published is not None and published <= last_read:
            seen.setdefault(str(row["id"]), published.isoformat())
    if not seen:
        return metadata
    return {**metadata, "announcement_seen": seen}


def _parse_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value)


def _extract_files_import_original_filename(task: AdminTask) -> str | None:
    if task.original_filename:
        return task.original_filename
    prefix = "Awaiting file upload: "
    for line in (task.log or "").splitlines():
        if line.startswith(prefix):
            filename = line[len(prefix) :].strip()
            return filename or None
    return None


def _validate_retained_files_import_archive_path(input_path: str) -> Path:
    tasks_dir = Path(_ensure_tasks_dir()).resolve()
    archive_path = Path(input_path).resolve()
    try:
        archive_path.relative_to(tasks_dir)
    except ValueError as exc:
        raise ValueError("Archive path is outside admin_tasks dir") from exc
    if not archive_path.is_file():
        raise FileNotFoundError("Archive file not found")
    return archive_path


async def _create_rerun_files_import_task(
    session: AsyncSession,
    user: User,
    *,
    input_path: str,
    original_filename: str | None,
    input_checksum: str | None,
) -> AdminTask:
    existing = (
        await session.execute(
            select(AdminTask).where(
                AdminTask.task_type == "files_import",
                AdminTask.status.in_(ACTIVE_TASK_STATUSES),
            )
        )
    ).scalars().first()
    if existing is not None:
        raise RuntimeError(
            "A files import task is already "
            f"{existing.status} (task #{existing.id}). Please wait for it to "
            "finish or cancel it first."
        )

    task = AdminTask(
        task_type="files_import",
        status="pending",
        created_by=user.id,
        input_path=input_path,
        original_filename=original_filename,
        input_checksum=input_checksum,
    )
    session.add(task)
    await session.commit()
    await session.refresh(task)
    return task


async def list_files_import_archives(session: AsyncSession) -> list[dict[str, object]]:
    result = await session.execute(
        select(AdminTask)
        .where(
            AdminTask.task_type == "files_import",
            AdminTask.input_path.is_not(None),
        )
        .order_by(AdminTask.id.desc())
    )
    archives: list[dict[str, object]] = []
    for task in result.scalars():
        if not task.input_path:
            continue
        try:
            archive_path = _validate_retained_files_import_archive_path(task.input_path)
        except (FileNotFoundError, ValueError):
            continue
        archives.append(
            {
                "archive_task_id": task.id,
                "original_filename": _extract_files_import_original_filename(task)
                or archive_path.name,
                "size_bytes": archive_path.stat().st_size,
                "created_at": task.created_at,
                "last_status": task.status,
            }
        )
    return archives


async def rerun_files_import_archive(
    session: AsyncSession,
    user: User,
    archive_task_id: int,
) -> AdminTask:
    archive_task = await session.get(AdminTask, archive_task_id)
    if archive_task is None or archive_task.task_type != "files_import":
        raise LookupError("Archive task not found")
    if not archive_task.input_path:
        raise FileNotFoundError("Archive file not found")

    archive_path = _validate_retained_files_import_archive_path(archive_task.input_path)
    task = await _create_rerun_files_import_task(
        session,
        user,
        input_path=str(archive_path),
        original_filename=_extract_files_import_original_filename(archive_task),
        input_checksum=archive_task.input_checksum,
    )
    task.log = (
        (task.log or "")
        + f"Re-running retained archive from task #{archive_task_id}.\n"
    )
    await session.commit()
    await session.refresh(task)
    return task


def files_import_archive_retention_policy() -> dict[str, int]:
    """Return the active retention policy for retained import archives."""
    return {
        "retention_count": settings.files_import_archive_retention_count,
        "retention_days": settings.files_import_archive_retention_days,
    }


async def enforce_files_import_archive_retention(
    session: AsyncSession,
) -> list[int]:
    """Delete retained import archives that fall outside the retention policy.

    Keeps only the newest ``files_import_archive_retention_count`` distinct
    archives and/or deletes archives older than
    ``files_import_archive_retention_days``. A value of ``0`` disables that
    dimension. Deletion goes through :func:`delete_files_import_archive`, so
    archives referenced by an active files import are never removed.

    Returns the archive task ids whose files were deleted.
    """
    count_limit = settings.files_import_archive_retention_count
    max_age_days = settings.files_import_archive_retention_days
    if count_limit <= 0 and max_age_days <= 0:
        return []

    cutoff = (
        datetime.now(timezone.utc) - timedelta(days=max_age_days)
        if max_age_days > 0
        else None
    )

    # list_files_import_archives is newest-first; reruns share the same
    # input_path, so dedupe by on-disk file before counting.
    seen_paths: set[str] = set()
    deleted: list[int] = []
    kept = 0
    for archive in await list_files_import_archives(session):
        archive_task_id = archive["archive_task_id"]
        assert isinstance(archive_task_id, int)
        task = await session.get(AdminTask, archive_task_id)
        if task is None or not task.input_path or task.input_path in seen_paths:
            continue
        seen_paths.add(task.input_path)

        over_count = count_limit > 0 and kept >= count_limit
        created_at = archive["created_at"]
        assert isinstance(created_at, datetime)
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        too_old = cutoff is not None and created_at < cutoff
        if not (over_count or too_old):
            kept += 1
            continue

        try:
            await delete_files_import_archive(session, archive_task_id)
        except (LookupError, FileNotFoundError, ValueError, RuntimeError, OSError):
            # In use by an active import, already gone, or not deletable —
            # keep it and move on.
            kept += 1
            continue
        deleted.append(archive_task_id)
        logger.info(
            "Deleted retained files-import archive per retention policy",
            extra={
                "event": "admin_task.files_import_archive_retention_deleted",
                "archive_task_id": archive_task_id,
                "retention_count": count_limit,
                "retention_days": max_age_days,
            },
        )
    return deleted


async def delete_files_import_archive(
    session: AsyncSession,
    archive_task_id: int,
) -> dict[str, object]:
    archive_task = await session.get(AdminTask, archive_task_id)
    if archive_task is None or archive_task.task_type != "files_import":
        raise LookupError("Archive task not found")
    if not archive_task.input_path:
        raise FileNotFoundError("Archive file not found")

    archive_path = _validate_retained_files_import_archive_path(archive_task.input_path)
    active_result = await session.execute(
        select(AdminTask.id)
        .where(
            AdminTask.task_type == "files_import",
            AdminTask.input_path == archive_task.input_path,
            AdminTask.status.in_(ACTIVE_TASK_STATUSES),
        )
    )
    if active_result.scalars().first() is not None:
        raise RuntimeError("Archive is currently in use by an active files import")

    os.unlink(archive_path)
    return {
        "archive_task_id": archive_task_id,
        "deleted": True,
        "path": str(archive_path),
    }


# ── Database Export ────────────────────────────────────────


async def _acquire_fixture_archive_lock_for_task(
    session: AsyncSession,
    task: AdminTask,
    source_images_dir: str | Path,
) -> TextIO:
    while True:
        handle = await try_acquire_rebuild_fixture_archive_lock(
            source_images_dir
        )
        if handle is not None:
            return handle
        await asyncio.sleep(_LOG_FLUSH_INTERVAL)
        await session.refresh(task, attribute_names=["status"])
        if task.status in ("cancelling", "cancelled"):
            raise TaskCancelled("Task cancelled by admin")
        if task.status != "running":
            raise RuntimeError("Task stopped while waiting for archive lock")
        await _heartbeat_task(session, task)


async def run_db_export(task_id: int) -> None:
    """Export all database tables to a JSON file in the background."""
    async with get_async_session()() as session, get_async_session()() as snapshot:
        task = await session.get(AdminTask, task_id)
        if task is None:
            logger.error("AdminTask %d not found", task_id)
            return

        filepath: str | None = None
        fixture_lock: TextIO | None = None
        try:
            await _update_task(
                session, task,
                status="running", progress=0,
                log_line="Starting database export…",
                check_cancelled=True,
            )
            fixture_lock = await _acquire_fixture_archive_lock_for_task(
                session,
                task,
                settings.source_images_dir,
            )

            # Read every table from one REPEATABLE READ snapshot so a write
            # landing mid-export (e.g. a measurement approval updating both an
            # image and its finding) can't be split across tables. Progress
            # updates commit on ``session``, which would end a shared snapshot.
            await snapshot.connection(
                execution_options={"isolation_level": "REPEATABLE READ"}
            )

            # Programs
            await _update_task(session, task, log_line="Exporting programs…", progress=10, check_cancelled=True)
            result = await snapshot.execute(select(Program).order_by(Program.id))
            programs = result.scalars().all()

            # Groups
            await _update_task(session, task, log_line="Exporting groups…", progress=15, check_cancelled=True)
            result = await snapshot.execute(select(Group).order_by(Group.id))
            groups = result.scalars().unique().all()

            # Categories
            await _update_task(session, task, log_line="Exporting categories…", progress=20, check_cancelled=True)
            result = await snapshot.execute(
                select(Category).options(undefer(Category.custom_cover_jpeg)).order_by(Category.id)
            )
            categories = result.scalars().all()

            # Images
            await _update_task(session, task, log_line="Exporting images…", progress=40, check_cancelled=True)
            result = await snapshot.execute(select(Image).order_by(Image.id))
            all_images = list(result.scalars().all())

            # Users
            await _update_task(session, task, log_line="Exporting users…", progress=55, check_cancelled=True)
            result = await snapshot.execute(select(User).order_by(User.id))
            users = result.scalars().all()

            # Source images
            await _update_task(session, task, log_line="Exporting source images…", progress=65, check_cancelled=True)
            result = await snapshot.execute(select(SourceImage).order_by(SourceImage.id))
            all_source_images = list(result.scalars().all())
            fixture_images, fixture_source_images = select_rebuild_fixture_rows(
                all_images,
                all_source_images,
            )
            fixture_image_ids = {image.id for image in fixture_images}
            images = [
                image
                for image in all_images
                if image.id not in fixture_image_ids
            ]
            fixture_source_ids = {
                source.id for source in fixture_source_images
            }
            source_images = [
                source
                for source in all_source_images
                if source.id not in fixture_source_ids
            ]

            # Collections (image links to rebuild-fixture images are dropped
            # because those images are not part of the export)
            await _update_task(session, task, log_line="Exporting collections…", progress=68, check_cancelled=True)
            result = await snapshot.execute(
                select(Collection).options(undefer(Collection.custom_cover_jpeg)).order_by(Collection.id)
            )
            collections = result.scalars().all()
            exported_image_ids = {image.id for image in images}

            # Announcements (incl. release notes, formerly changelog_entries)
            await _update_task(session, task, log_line="Exporting announcements…", progress=70, check_cancelled=True)
            result = await snapshot.execute(select(Announcement).order_by(Announcement.id))
            announcements = result.scalars().all()

            # Measurement findings (reviews of rebuild-fixture images are dropped)
            await _update_task(session, task, log_line="Exporting measurement findings…", progress=72, check_cancelled=True)
            result = await snapshot.execute(
                select(MeasurementFinding).order_by(MeasurementFinding.id)
            )
            measurement_findings = [
                f
                for f in result.scalars().all()
                if f.image_id in exported_image_ids
            ]

            # Announcement reactions and uploaded media
            await _update_task(session, task, log_line="Exporting announcement reactions…", progress=75, check_cancelled=True)
            result = await snapshot.execute(
                select(AnnouncementReaction).order_by(AnnouncementReaction.id)
            )
            announcement_reactions = result.scalars().all()
            result = await snapshot.execute(select(ContentMedia).order_by(ContentMedia.id))
            content_media = result.scalars().all()

            def dt(v: datetime | None) -> str | None:
                return v.isoformat() if v else None

            dump = {
                **await export_saved_views(snapshot, exported_image_ids),
                "exported_at": datetime.now(timezone.utc).isoformat(),
                "programs": [
                    {
                        "id": p.id,
                        "name": p.name,
                        "oidc_group": p.oidc_group,
                        "created_at": dt(p.created_at),
                        "updated_at": dt(p.updated_at),
                    }
                    for p in programs
                ],
                "groups": [
                    {
                        "id": g.id,
                        "name": g.name,
                        "description": g.description,
                        "created_by_user_id": g.created_by_user_id,
                        "member_ids": [m.id for m in g.members],
                        "instructor_ids": [i.id for i in g.instructors],
                        "created_at": dt(g.created_at),
                        "updated_at": dt(g.updated_at),
                    }
                    for g in groups
                ],
                "categories": [
                    {
                        "id": c.id,
                        "label": c.label,
                        "parent_id": c.parent_id,
                        "program_ids": [p.id for p in c.programs],
                        "group_ids": [g.id for g in c.groups],
                        "status": c.status,
                        "sort_order": c.sort_order,
                        "metadata": c.metadata_,
                        **export_cover(c),
                        "created_at": dt(c.created_at),
                        "updated_at": dt(c.updated_at),
                    }
                    for c in categories
                ],
                "images": [
                    {
                        "id": i.id,
                        "name": i.name,
                        "thumb": i.thumb,
                        "tile_sources": i.tile_sources,
                        "category_id": i.category_id,
                        # Collection homes (epic #2091): homed images
                        # round-trip with their home. Archives written
                        # before this key existed import as null (homed in
                        # a category or at the Browse root).
                        "home_collection_id": i.home_collection_id,
                        "copyright": i.copyright,
                        "description": i.description,
                        "instructor_note": i.instructor_note,
                        "active": i.active,
                        "sort_order": i.sort_order,
                        "metadata": i.metadata_,
                        # Recycle bin (epic #2084): deleted images round-trip
                        # as deleted. Archives written before these keys
                        # existed import with all three null (not deleted).
                        "deleted_at": dt(i.deleted_at),
                        "deleted_by_user_id": i.deleted_by_user_id,
                        "deleted_from_label": i.deleted_from_label,
                        # #2096: the binned image's original home collection
                        # (no FK — the collection may be deleted). Archives
                        # predating the key import as null.
                        "deleted_from_home_collection_id": i.deleted_from_home_collection_id,
                        "created_at": dt(i.created_at),
                        "updated_at": dt(i.updated_at),
                    }
                    for i in images
                ],
                "users": [
                    {
                        "id": u.id,
                        "name": u.name,
                        "email": u.email,
                        # oidc_subject and password_hash are intentionally
                        # excluded — oidc_subject is PII (Azure AD object
                        # ID) and password_hash is a credential artifact.
                        # OIDC linkage is re-established automatically on
                        # next login via email-based matching (see
                        # routers/oidc.py callback).  Older exports that
                        # still contain these fields are accepted on import
                        # (the import path uses .get() with a None default).
                        "role": u.role,
                        "active": u.active,
                        "program_ids": [p.id for p in u.programs],
                        "last_access": dt(u.last_access),
                        "metadata": u.metadata_,
                        "created_at": dt(u.created_at),
                        "updated_at": dt(u.updated_at),
                    }
                    for u in users
                ],
                "source_images": [
                    {
                        "id": s.id,
                        "original_filename": s.original_filename,
                        "stored_path": s.stored_path,
                        "status": s.status,
                        "progress": s.progress,
                        "error_message": s.error_message,
                        "name": s.name,
                        "category_id": s.category_id,
                        "copyright": s.copyright,
                        "description": s.description,
                        "instructor_note": s.instructor_note,
                        "active": s.active,
                        "image_id": s.image_id,
                        "uploaded_by": s.uploaded_by,
                        "file_size": s.file_size,
                        "source_checksum": s.source_checksum,
                        "tile_settings_hash": s.tile_settings_hash,
                        "tiles_generated_at": dt(s.tiles_generated_at),
                        "created_at": dt(s.created_at),
                        "updated_at": dt(s.updated_at),
                    }
                    for s in source_images
                ],
                "collections": [
                    {
                        "id": c.id,
                        "name": c.name,
                        "description": c.description,
                        "type": c.type,
                        "visibility": c.visibility,
                        "hidden": c.hidden,
                        # user_id is creator-only audit (#1531); the owning
                        # users are the owner_ids list.
                        "user_id": c.user_id,
                        "owner_ids": [o.id for o in c.owners],
                        "owner_program_id": c.owner_program_id,
                        "category_id": c.category_id,
                        "sort_order": c.sort_order,
                        "viewport_state": c.viewport_state,
                        "version": c.version,
                        "image_ids": [
                            link.image_id
                            for link in c.image_links
                            if link.image_id in exported_image_ids
                        ],
                        "slots": export_slots(c, exported_image_ids),
                        # Only meaningful while the pinned member is exported
                        # too — otherwise the tile falls back to first member.
                        "cover_image_id": (
                            c.cover_image_id
                            if c.cover_image_id in exported_image_ids
                            else None
                        ),
                        "cover_blank": c.cover_blank,
                        **export_cover(c),
                        "program_ids": [p.id for p in c.programs],
                        "group_ids": [g.id for g in c.groups],
                        "created_at": dt(c.created_at),
                        "updated_at": dt(c.updated_at),
                    }
                    for c in collections
                ],
                "announcements": [
                    {
                        "id": a.id,
                        "title": a.title,
                        "message": a.message,
                        "kind": a.kind,
                        "author_id": a.author_id,
                        "audience": a.audience,
                        "publish_at": dt(a.publish_at),
                        "expires_at": dt(a.expires_at),
                        "notified_at": dt(a.notified_at),
                        "pinned": a.pinned,
                        "banner": a.banner,
                        "program_ids": sorted(p.id for p in a.programs),
                        "group_ids": sorted(g.id for g in a.groups),
                        "created_at": dt(a.created_at),
                        "updated_at": dt(a.updated_at),
                    }
                    for a in announcements
                ],
                "announcement_reactions": [
                    {
                        "id": r.id,
                        "announcement_id": r.announcement_id,
                        "user_id": r.user_id,
                        "emoji": r.emoji,
                        "created_at": dt(r.created_at),
                    }
                    for r in announcement_reactions
                ],
                "content_media": [
                    {
                        "id": m.id,
                        "stored_name": m.stored_name,
                        "original_name": m.original_name,
                        "content_type": m.content_type,
                        "size_bytes": m.size_bytes,
                        "uploader_id": m.uploader_id,
                        "created_at": dt(m.created_at),
                    }
                    for m in content_media
                ],
                "measurement_findings": [
                    {
                        "id": f.id,
                        "image_id": f.image_id,
                        "status": f.status,
                        "source": f.source,
                        "proposed_scale": f.proposed_scale,
                        "proposed_unit": f.proposed_unit,
                        "objective": f.objective,
                        "confidence": f.confidence,
                        "evidence": f.evidence,
                        "params": f.params,
                        "detector_version": f.detector_version,
                        "approved_scale": f.approved_scale,
                        "approved_unit": f.approved_unit,
                        "approved_objective": f.approved_objective,
                        "reviewed_by": f.reviewed_by,
                        "reviewed_at": dt(f.reviewed_at),
                        "created_at": dt(f.created_at),
                        "updated_at": dt(f.updated_at),
                    }
                    for f in measurement_findings
                ],
            }

            # Write JSON to file
            await _update_task(session, task, log_line="Writing JSON file…", progress=85, check_cancelled=True)
            tasks_dir = _ensure_tasks_dir()
            timestamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
            filename = f"hriv-export-{timestamp}.json"
            filepath = os.path.join(tasks_dir, filename)
            content = json.dumps(dump, indent=2)
            await asyncio.to_thread(_write_file, filepath, content)

            summary = (
                f"Exported {len(dump['programs'])} programs, "
                f"{len(dump['groups'])} groups, "
                f"{len(dump['categories'])} categories, "
                f"{len(dump['images'])} images, "
                f"{len(dump['users'])} users, "
                f"{len(dump['source_images'])} source images, "
                f"{len(dump['collections'])} collections, "
                f"{len(dump['announcements'])} announcements."
            )
            await _update_task(
                session, task,
                status="completed", progress=100,
                log_line=f"Export complete. {summary}",
                result_filename=filename,
                result_path=filepath,
                check_cancelled=True,
            )
            logger.info(
                "Background DB export completed",
                extra={"event": "admin_task.db_export_done", "task_id": task_id},
            )

        except TaskCancelled:
            logger.info(
                "Background DB export cancelled",
                extra={"event": "admin_task.db_export_cancelled", "task_id": task_id},
            )
            # Clean up result file if it was already written
            if filepath and os.path.exists(filepath):
                try:
                    os.unlink(filepath)
                except OSError:
                    pass
            await session.refresh(task)
            await _update_task(
                session, task,
                status="cancelled",
                log_line="Task cancelled.",
            )

        except Exception as exc:
            span = trace.get_current_span()
            span.record_exception(exc)
            span.set_status(StatusCode.ERROR, str(exc))
            logger.exception(
                "Background DB export failed",
                extra={"event": "admin_task.db_export_failed", "task_id": task_id},
            )
            await session.rollback()
            await session.refresh(task)
            await _update_task(
                session, task,
                status="failed", progress=0,
                log_line=f"ERROR: {exc}",
                error_message=str(exc),
            )
        finally:
            if fixture_lock is not None:
                await release_rebuild_fixture_archive_lock(fixture_lock)


def _write_file(path: str, content: str) -> None:
    with open(path, "w") as f:
        f.write(content)


# ── Database Import ────────────────────────────────────────


def _archive_owner_ids(row: dict) -> list[int]:
    if row.get("owner_ids") is not None:
        return row["owner_ids"]
    return [row["user_id"]] if row.get("user_id") is not None else []


def _validate_collection_domains(dump: dict) -> None:
    """Fail before replacement rather than guessing how to repair an old archive."""
    roles = {u["id"]: u.get("role", "student") for u in dump["users"]}
    active = {u["id"] for u in dump["users"] if u.get("active", True)}
    categories = {c["id"] for c in dump["categories"]}
    programs = {p["id"] for p in dump.get("programs", [])}
    groups = {g["id"] for g in dump.get("groups", [])}
    homes = {
        i["home_collection_id"] for i in dump["images"]
        if i.get("home_collection_id") is not None
    }
    legacy = dump.get("access_model") is None
    invalid = 0
    for row in dump.get("collections", []):
        owners = set(_archive_owner_ids(row))
        program = row.get("owner_program_id")
        curators = {uid for uid in owners if roles.get(uid) in ("admin", "instructor")}
        visibility = row.get("visibility", "private")
        hidden = row.get("hidden", False)
        filed = row.get("category_id") is not None
        holds = row["id"] in homes
        targets = set(row.get("program_ids", []))
        group_targets = set(row.get("group_ids", []))
        if (
            not owners.issubset(roles)
            or not targets.issubset(programs)
            or not group_targets.issubset(groups)
            or (program is not None and program not in programs)
            or (visibility == "restricted") != bool(targets or group_targets)
        ):
            invalid += 1
            continue
        if filed:
            if (
                row["category_id"] not in categories
                or visibility not in ("public", "restricted")
                or (holds and row["type"] != "sequence")
                or (holds and program is None and not (curators & active))
            ):
                invalid += 1
            continue
        # Preserve existing Public holds regardless of the owner's current
        # role, but reject legacy replay that would turn Private into Hidden.
        if (
            len(owners) != 1
            or program is not None
            or holds
            or visibility not in ("private", "public")
            or (legacy and visibility == "private" and curators)
            or (hidden and visibility != "public")
        ):
            invalid += 1
    if invalid:
        raise ValueError(f"Collection domain review required before import: {invalid} collections")


def _validate_image_home_rows(dump: dict) -> None:
    """Validate collection-home rows in an import archive (epic #2091).

    Archives written before ``images.home_collection_id`` existed carry no
    such keys and validate trivially. For archives that carry them:

    - the deployment must have collection homes enabled — while the flag
      is off nothing enforces their access semantics, so importing them
      would expose homed images as unrestricted Browse-root content;
    - the images CHECK (``ck_images_single_home``) forbids both
      ``category_id`` and ``home_collection_id`` on one row;
    - the home must name a collection present in the archive;
    - structure rule 6: a homed image is always a member of its home
      collection, so the collection's slots must list the image.

    Raises ``ValueError`` so the atomic data import rolls back with a clear
    message instead of surfacing a bare constraint violation at flush time.
    """
    collections_by_id = {
        c.get("id"): c for c in dump.get("collections", []) if isinstance(c, dict)
    }
    for row in dump.get("images", []):
        home = row.get("home_collection_id")
        if home is None:
            continue
        if row.get("category_id") is not None:
            raise ValueError(
                f"Image {row.get('id')} sets both category_id and "
                "home_collection_id; an image has exactly one home"
            )
        collection = collections_by_id.get(home)
        if collection is None:
            raise ValueError(
                f"Image {row.get('id')} is homed in collection {home}, "
                "which is not in the archive"
            )
        if "slots" in collection:
            member_ids = {s.get("image_id") for s in collection["slots"]}
        else:
            member_ids = set(collection.get("image_ids", []))
        if row.get("id") not in member_ids:
            raise ValueError(
                f"Image {row.get('id')} is homed in collection {home} "
                "but is not a member of it"
            )


async def run_db_import(task_id: int) -> None:
    """Import a previously exported JSON dump in the background.

    Uses two separate database sessions:
    - ``status_session``: for AdminTask progress updates (committed freely)
    - ``data_session``: for the actual import data (committed only once at the end)
    This ensures the import is atomic — a mid-import failure rolls back all data
    changes without losing task status visibility.
    """
    session_factory = get_async_session()

    # Status session — used only for AdminTask updates, committed freely
    async with session_factory() as status_session:
        task = await status_session.get(AdminTask, task_id)
        if task is None:
            logger.error("AdminTask %d not found", task_id)
            return

        input_path = task.input_path

        # Data session — used for all import DML, committed once at the end
        async with session_factory() as data_session:
            try:
                await _update_task(
                    status_session, task,
                    status="running", progress=0,
                    log_line="Starting database import…",
                    check_cancelled=True,
                )

                # Read and validate JSON
                await _update_task(status_session, task, log_line="Reading JSON file…", progress=5, check_cancelled=True)
                raw = await asyncio.to_thread(_read_file, input_path)
                dump = json.loads(raw)

                if not isinstance(dump, dict):
                    raise ValueError("Expected a JSON object")
                for key in ("categories", "images", "users"):
                    if key not in dump:
                        raise ValueError(f"Missing required key: {key}")

                # Fail fast on invalid collection-home rows before the
                # destructive deletes below (epic #2091).
                _validate_image_home_rows(dump)
                if settings.collection_domains_enabled:
                    _validate_collection_domains(dump)

                # Archives written before the unified access model (epic
                # #1975) lack this marker; their rows get the section-12
                # conversion applied once everything is loaded.
                legacy_access_model = dump.get("access_model") is None

                # Clear existing data in dependency order
                await _update_task(status_session, task, log_line="Clearing existing data…", progress=10)

                # Detach this task's created_by FK *via status_session*
                # before deleting users.  DELETE FROM users cascades
                # ON DELETE SET NULL to admin_tasks.created_by, which would
                # lock THIS task's row inside data_session.  Because both
                # sessions run in the same coroutine, status_session could
                # never acquire the same row lock to commit progress
                # updates — a self-deadlock.  By NULLing only the current
                # task's created_by through status_session (which commits
                # immediately), the FK reference is gone before
                # data_session touches users.  Other tasks' created_by
                # values are left intact — they will be SET NULL by the
                # CASCADE inside data_session (and restored on rollback).
                await status_session.execute(
                    text("UPDATE admin_tasks SET created_by = NULL WHERE id = :tid"),
                    {"tid": task_id},
                )
                await status_session.commit()

                await clear_saved_views(data_session)
                await data_session.execute(text("DELETE FROM collection_images"))
                await data_session.execute(text("DELETE FROM collection_programs"))
                await data_session.execute(text("DELETE FROM collection_groups"))
                await data_session.execute(text("DELETE FROM collection_owners"))
                # Collection homes (epic #2091): images carry a RESTRICT FK
                # to their home collection, so the delete below would fail
                # while any image is homed. Clearing is lossless — the
                # archive's homes are restored in the second pass after the
                # collections import.
                await data_session.execute(
                    text("UPDATE images SET home_collection_id = NULL")
                )
                # Source rows carry the same RESTRICT FK (#2094). They are
                # deleted wholesale below — delete them *before* collections
                # so their reference cannot block it.
                await data_session.execute(text("DELETE FROM source_images"))
                # Bulk import jobs are not exported, so their rows survive
                # the restore. Cancel the active ones outright: the restore
                # replaces the content universe wholesale, so a queued or
                # running import can never resume — its staged files and
                # target collection no longer exist. Without the cancel the
                # coordinator would pick the job back up and, with the
                # destination detached, home its images at the Browse root —
                # exposing restricted-destined content to students outside
                # the original collection's audience.
                active_imports = (
                    await data_session.execute(
                        text(
                            "SELECT id, job_id FROM bulk_import_jobs "
                            "WHERE status IN ('pending', 'processing')"
                        )
                    )
                ).all()
                cancelled_batch_ids = [row.id for row in active_imports]
                supervisor_ids = [
                    row.job_id for row in active_imports if row.job_id is not None
                ]
                if cancelled_batch_ids:
                    restore_now = datetime.now(timezone.utc)
                    # Terminalize batch, supervisor and queued items together
                    # so the Jobs API never shows permanently-unfinished
                    # work. Field clearing mirrors
                    # finalize_bulk_import_abandoned (app/bulk_import_jobs.py).
                    if supervisor_ids:
                        await data_session.execute(
                            update(JobItem)
                            .where(
                                JobItem.job_id.in_(supervisor_ids),
                                JobItem.status.in_(("queued", "running")),
                            )
                            .values(
                                status="cancelled",
                                claim_token=None,
                                heartbeat_at=None,
                                lease_expires_at=None,
                                retry_not_before=None,
                                arq_job_id=None,
                                started_at=None,
                                completed_at=restore_now,
                                updated_at=restore_now,
                            )
                        )
                        await data_session.execute(
                            update(Job)
                            .where(Job.id.in_(supervisor_ids))
                            .values(
                                status="cancelled",
                                progress=100,
                                error_message="Cancelled by database restore",
                                completed_at=restore_now,
                                coordinator_token=None,
                                coordinator_heartbeat_at=None,
                                coordinator_lease_expires_at=None,
                                updated_at=restore_now,
                            )
                        )
                    await data_session.execute(
                        text(
                            "UPDATE bulk_import_jobs SET status = 'cancelled', "
                            "updated_at = :now "
                            "WHERE status IN ('pending', 'processing')"
                        ),
                        {"now": restore_now},
                    )
                # Detach every job's destination: it must neither block the
                # collections delete nor point at replaced data.
                await data_session.execute(
                    text("UPDATE bulk_import_jobs SET home_collection_id = NULL")
                )
                await data_session.execute(text("DELETE FROM collections"))
                await data_session.execute(text("DELETE FROM measurement_findings"))
                await data_session.execute(text("DELETE FROM images"))
                await data_session.execute(text("DELETE FROM category_groups"))
                await data_session.execute(text("DELETE FROM category_programs"))
                await data_session.execute(text("DELETE FROM categories"))
                await data_session.execute(text("DELETE FROM group_members"))
                await data_session.execute(text("DELETE FROM group_instructors"))
                await data_session.execute(text("DELETE FROM groups"))
                await data_session.execute(text("DELETE FROM user_programs"))
                await data_session.execute(text("DELETE FROM users"))
                await data_session.execute(text("DELETE FROM announcement_reactions"))
                await data_session.execute(text("DELETE FROM announcement_groups"))
                await data_session.execute(text("DELETE FROM announcement_programs"))
                await data_session.execute(text("DELETE FROM content_media"))
                await data_session.execute(text("DELETE FROM announcements"))
                await data_session.execute(text("DELETE FROM programs"))
                # The restore rewrites category/image sort_order wholesale, so
                # invalidate every tile-order revision: clients holding a
                # pre-restore revision must get a 409 from PUT /api/tile-order
                # instead of silently overwriting the restored order.
                await data_session.execute(
                    text(
                        "UPDATE tile_order_revisions "
                        "SET revision = revision + 1, updated_at = now()"
                    )
                )

                # Import programs
                await _update_task(status_session, task, log_line="Importing programs…", progress=15, check_cancelled=True)
                for p in dump.get("programs", []):
                    program = Program(
                        id=p["id"],
                        name=p["name"],
                        oidc_group=p.get("oidc_group"),
                        created_at=_parse_dt(p.get("created_at")),
                        updated_at=_parse_dt(p.get("updated_at")),
                    )
                    data_session.add(program)
                await data_session.flush()

                # Import users
                await _update_task(status_session, task, log_line="Importing users…", progress=25)
                legacy_dump = "announcements" not in dump
                announcement_rows = _announcement_rows_from_dump(dump)
                for u in dump["users"]:
                    user_metadata = u.get("metadata", {})
                    if legacy_dump:
                        user_metadata = _seed_announcement_seen(user_metadata, announcement_rows)
                    user = User(
                        id=u["id"],
                        name=u["name"],
                        email=u["email"].lower(),
                        password_hash=(
                            u.get("password_hash")
                            if u.get("oidc_subject") is None
                            else None
                        ),
                        oidc_subject=u.get("oidc_subject"),
                        role=u.get("role", "student"),
                        active=u.get("active", True),
                        last_access=_parse_dt(u.get("last_access")),
                        metadata_=user_metadata,
                        created_at=_parse_dt(u.get("created_at")),
                        updated_at=_parse_dt(u.get("updated_at")),
                    )
                    # M2M program associations (new format: program_ids list;
                    # old format: scalar program_id — auto-upgrade)
                    prog_ids = u.get("program_ids", [])
                    if not prog_ids and u.get("program_id") is not None:
                        prog_ids = [u["program_id"]]
                    if prog_ids:
                        progs = (await data_session.execute(
                            select(Program).where(Program.id.in_(prog_ids))
                        )).scalars().all()
                        user.programs = list(progs)
                    data_session.add(user)
                await data_session.flush()

                # Import groups (after users: members/instructors/creator are users)
                await _update_task(status_session, task, log_line="Importing groups…", progress=30)
                for g in dump.get("groups", []):
                    group = Group(
                        id=g["id"],
                        name=g["name"],
                        description=g.get("description"),
                        created_by_user_id=g.get("created_by_user_id"),
                        created_at=_parse_dt(g.get("created_at")),
                        updated_at=_parse_dt(g.get("updated_at")),
                    )
                    member_ids = g.get("member_ids", [])
                    if member_ids:
                        members = (await data_session.execute(
                            select(User).where(User.id.in_(member_ids))
                        )).scalars().all()
                        group.members = list(members)
                    instructor_ids = g.get("instructor_ids", [])
                    if instructor_ids:
                        instructors = (await data_session.execute(
                            select(User).where(User.id.in_(instructor_ids))
                        )).scalars().all()
                        group.instructors = list(instructors)
                    data_session.add(group)
                await data_session.flush()

                # Import categories (topologically sorted)
                await _update_task(status_session, task, log_line="Importing categories…", progress=35)
                inserted_ids: set[int] = set()
                remaining = list(dump["categories"])
                while remaining:
                    progress_made = False
                    next_remaining = []
                    for c in remaining:
                        pid = c.get("parent_id")
                        if pid is None or pid in inserted_ids:
                            cat = Category(
                                id=c["id"],
                                label=c["label"],
                                parent_id=pid,
                                status=c.get("status", "active"),
                                sort_order=c.get("sort_order", 0),
                                metadata_=c.get("metadata", {}),
                                created_at=_parse_dt(c.get("created_at")),
                                updated_at=_parse_dt(c.get("updated_at")),
                            )
                            # M2M program associations (new format:
                            # program_ids list; old format: program string)
                            prog_ids = c.get("program_ids", [])
                            if not prog_ids and c.get("program"):
                                # Backward compat: resolve old string name
                                name_result = await data_session.execute(
                                    select(Program).where(
                                        Program.name == c["program"]
                                    )
                                )
                                found = name_result.scalars().first()
                                if found:
                                    prog_ids = [found.id]
                            if prog_ids:
                                progs = (await data_session.execute(
                                    select(Program).where(
                                        Program.id.in_(prog_ids)
                                    )
                                )).scalars().all()
                                cat.programs = list(progs)
                            group_ids = c.get("group_ids", [])
                            if group_ids:
                                grps = (await data_session.execute(
                                    select(Group).where(
                                        Group.id.in_(group_ids)
                                    )
                                )).scalars().all()
                                cat.groups = list(grps)
                            if (cat.metadata_ or {}).get("card_image_id") is None:
                                import_cover(cat, c)
                            data_session.add(cat)
                            inserted_ids.add(c["id"])
                            progress_made = True
                        else:
                            next_remaining.append(c)
                    if not progress_made:
                        raise ValueError("Circular or broken parent_id references in categories")
                    remaining = next_remaining
                    await data_session.flush()

                await data_session.flush()

                # Import images
                await _update_task(status_session, task, log_line="Importing images…", progress=50, check_cancelled=True)
                # Collection homes (epic #2091): the home FK is checked at
                # insert time, but images flush before collections exist, so
                # homes are written in a second pass after the collections
                # import below. ``_validate_image_home_rows`` has already
                # checked consistency, so the UPDATEs cannot violate the FK
                # or the single-home CHECK.
                pending_home_links: list[tuple[int, int]] = []
                for i in dump["images"]:
                    img = Image(
                        id=i["id"],
                        name=i.get("name") or i.get("label", ""),
                        thumb=i["thumb"],
                        tile_sources=i["tile_sources"],
                        category_id=i.get("category_id"),
                        copyright=i.get("copyright"),
                        description=i.get("description") or i.get("note") or i.get("origin"),
                        instructor_note=i.get("instructor_note"),
                        active=i.get("active", True),
                        sort_order=i.get("sort_order", 0),
                        metadata_=i.get("metadata", {}),
                        # Pre-recycle-bin archives lack these keys; those
                        # images import as not deleted (all three null).
                        deleted_at=_parse_dt(i.get("deleted_at")),
                        deleted_by_user_id=i.get("deleted_by_user_id"),
                        deleted_from_label=i.get("deleted_from_label"),
                        # Pre-#2096 archives lack the key — import as null.
                        # The tombstone is no FK, so no second pass is
                        # needed even when the collection outlasts the bin.
                        deleted_from_home_collection_id=i.get(
                            "deleted_from_home_collection_id"
                        ),
                        created_at=_parse_dt(i.get("created_at")),
                        updated_at=_parse_dt(i.get("updated_at")),
                    )
                    data_session.add(img)
                    # Pre-collection-homes archives lack the key; those
                    # images keep their home (a category or the Browse
                    # root) and need no second pass.
                    if i.get("home_collection_id") is not None:
                        pending_home_links.append((i["id"], i["home_collection_id"]))
                await data_session.flush()

                # Drop revision rows for scopes that no longer exist after the
                # restore. The ID sequence is reset to the restored MAX(id), so
                # a later category could be assigned an ID that still has a
                # leftover revision row (benign for CAS, but avoid the orphan).
                await data_session.execute(
                    text(
                        "DELETE FROM tile_order_revisions WHERE scope_key <> 0 "
                        "AND scope_key NOT IN (SELECT id FROM categories)"
                    )
                )
                # Revision rows are created lazily, so the wholesale bump above
                # misses scopes that have never been written through
                # PUT /api/tile-order (clients read the implicit
                # INITIAL_SCOPE_REVISION for those). Materialize every restored
                # scope one revision higher so an implicit pre-restore revision
                # can never pass the CAS check.
                await data_session.execute(
                    text(
                        "INSERT INTO tile_order_revisions (scope_key, revision) "
                        "SELECT s.scope_key, CAST(:rev AS INTEGER) FROM "
                        "(SELECT 0 AS scope_key UNION SELECT id FROM categories) s "
                        "ON CONFLICT (scope_key) DO NOTHING"
                    ),
                    {"rev": INITIAL_SCOPE_REVISION + 1},
                )

                # Import source images
                await _update_task(status_session, task, log_line="Importing source images…", progress=65)
                for s in dump.get("source_images", []):
                    src = SourceImage(
                        id=s["id"],
                        original_filename=s["original_filename"],
                        stored_path=s["stored_path"],
                        status=s.get("status", "pending"),
                        progress=s.get("progress", 0),
                        error_message=s.get("error_message"),
                        name=s.get("name"),
                        category_id=s.get("category_id"),
                        copyright=s.get("copyright"),
                        description=s.get("description") or s.get("note"),
                        instructor_note=s.get("instructor_note"),
                        active=s.get("active", True),
                        image_id=s.get("image_id"),
                        uploaded_by=s.get("uploaded_by"),
                        file_size=s.get("file_size"),
                        source_checksum=s.get("source_checksum"),
                        tile_settings_hash=s.get("tile_settings_hash"),
                        tiles_generated_at=_parse_dt(s.get("tiles_generated_at")),
                        created_at=_parse_dt(s.get("created_at")),
                        updated_at=_parse_dt(s.get("updated_at")),
                    )
                    data_session.add(src)
                await data_session.flush()

                # Import collections (after users, programs, groups and images:
                # owner, scope and image links all reference those rows)
                await _update_task(status_session, task, log_line="Importing collections…", progress=68)
                thumbnail_ids = [
                    int(slot["thumb"].rsplit("/", 1)[1].removesuffix(".jpg"))
                    for collection_data in dump.get("collections", [])
                    for slot in collection_data.get("slots", [])
                    if isinstance(slot.get("thumb"), str)
                    and re.fullmatch(r"/api/tiles/[0-9]+/collection_slots/[1-9][0-9]*\.jpg", slot["thumb"])
                ]
                if thumbnail_ids:
                    await data_session.execute(text(
                        "SELECT setval('collection_images_id_seq', GREATEST("
                        "(SELECT last_value FROM collection_images_id_seq), :maximum), true)"
                    ), {"maximum": max(thumbnail_ids)})
                deferred_hidden_clears: list[int] = []
                for c in dump.get("collections", []):
                    visibility = c.get("visibility", "private")
                    # Older dumps predate curatorial hide (#1559).
                    hidden = c.get("hidden", False)
                    version = c.get("version", 1)
                    if legacy_access_model:
                        # Legacy rows can hold combinations the access-level
                        # CHECK constraints reject at insert time
                        # (private+filed, private+hidden). Coerce them without
                        # changing the section-12 outcome, which the post-load
                        # conversion below produces (epic #1975).
                        visibility, hidden = sanitize_legacy_collection_access(
                            visibility, hidden, c.get("category_id"),
                        )
                        if (visibility, hidden) != (
                            c.get("visibility", "private"), c.get("hidden", False)
                        ):
                            if visibility == "private":
                                # private+hidden+unfiled → private+unhidden:
                                # the post-load replay decides the level, so
                                # it owns the version bump when the row is
                                # re-converted; bump it after the replay only
                                # if the row stays private (the rule-3
                                # outcome), keeping parity with the
                                # migration's single bump per converted row.
                                deferred_hidden_clears.append(c["id"])
                            else:
                                # private+filed → public+hidden is already
                                # the final converted state; bump here like
                                # the section-12 statements do.
                                version += 1
                    collection = Collection(
                        id=c["id"],
                        name=c["name"],
                        description=c.get("description"),
                        type=c["type"],
                        visibility=visibility,
                        hidden=hidden,
                        user_id=c.get("user_id"),
                        owner_program_id=c.get("owner_program_id"),
                        category_id=c.get("category_id"),
                        sort_order=c.get("sort_order", 0),
                        viewport_state=c.get("viewport_state") or {},
                        version=version,
                        created_at=_parse_dt(c.get("created_at")),
                        updated_at=_parse_dt(c.get("updated_at")),
                    )
                    prog_ids = c.get("program_ids", [])
                    if prog_ids:
                        progs = (await data_session.execute(
                            select(Program).where(Program.id.in_(prog_ids))
                        )).scalars().all()
                        collection.programs = list(progs)
                    group_ids = c.get("group_ids", [])
                    if group_ids:
                        grps = (await data_session.execute(
                            select(Group).where(Group.id.in_(group_ids))
                        )).scalars().all()
                        collection.groups = list(grps)
                    collection.image_links = import_slots(c)
                    # Pinned cover survives only while it names an imported
                    # member (older dumps predate the field). The explicit
                    # "no cover" flag survives independently of members.
                    if c.get("cover_image_id") in {link.image_id for link in collection.image_links}:
                        collection.cover_image_id = c["cover_image_id"]
                    collection.cover_blank = bool(c.get("cover_blank"))
                    if collection.cover_blank:
                        collection.cover_image_id = None
                    if not collection.cover_blank and collection.cover_image_id is None:
                        import_cover(collection, c)
                    # Owner rows (#1531): new-format dumps carry owner_ids;
                    # older dumps only have the single-owner user_id, which
                    # backfills one owner row (it also remains the creator).
                    owner_ids = _archive_owner_ids(c)
                    if owner_ids:
                        owners = (await data_session.execute(
                            select(User).where(User.id.in_(owner_ids))
                        )).scalars().all()
                        collection.owners = list(owners)
                    data_session.add(collection)
                await data_session.flush()

                # Second pass for collection homes (epic #2091): attach the
                # homed images now that their home collections exist.
                for image_id, home_id in pending_home_links:
                    await data_session.execute(
                        text(
                            "UPDATE images SET home_collection_id = :home "
                            "WHERE id = :image_id"
                        ),
                        {"home": home_id, "image_id": image_id},
                    )
                if pending_home_links:
                    await data_session.flush()

                # Import measurement findings (after images and users:
                # image_id and reviewed_by reference those rows)
                await _update_task(status_session, task, log_line="Importing measurement findings…", progress=69)
                for f in dump.get("measurement_findings", []):
                    data_session.add(
                        MeasurementFinding(
                            id=f["id"],
                            image_id=f["image_id"],
                            status=f["status"],
                            source=f["source"],
                            proposed_scale=f.get("proposed_scale"),
                            proposed_unit=f.get("proposed_unit", "um"),
                            objective=f.get("objective"),
                            confidence=f.get("confidence", 0.0),
                            evidence=f.get("evidence"),
                            params=f.get("params"),
                            detector_version=f["detector_version"],
                            approved_scale=f.get("approved_scale"),
                            approved_unit=f.get("approved_unit"),
                            approved_objective=f.get("approved_objective"),
                            reviewed_by=f.get("reviewed_by"),
                            reviewed_at=_parse_dt(f.get("reviewed_at")),
                            created_at=_parse_dt(f.get("created_at")),
                            updated_at=_parse_dt(f.get("updated_at")),
                        )
                    )
                await data_session.flush()

                # Import announcements (new dumps) or map the pre-0042 shape
                # (`changelog_entries` list + `announcement` singleton object).
                await _update_task(status_session, task, log_line="Importing announcements…", progress=70)
                for row in announcement_rows:
                    data_session.add(
                        Announcement(
                            id=row.get("id"),
                            title=row.get("title"),
                            message=row.get("message", ""),
                            kind=row.get("kind", "notice"),
                            author_id=row.get("author_id"),
                            audience=row.get("audience", "targeted"),
                            publish_at=_parse_dt(row.get("publish_at")),
                            expires_at=_parse_dt(row.get("expires_at")),
                            notified_at=_parse_dt(row.get("notified_at")),
                            pinned=bool(row.get("pinned", False)),
                            banner=bool(row.get("banner", False)),
                            created_at=_parse_dt(row.get("created_at")),
                            updated_at=_parse_dt(row.get("updated_at")),
                        )
                    )
                await data_session.flush()
                program_links = [
                    {"announcement_id": row["id"], "program_id": pid}
                    for row in announcement_rows
                    if row.get("id") is not None
                    for pid in row.get("program_ids", [])
                ]
                if program_links:
                    await data_session.execute(insert(announcement_programs).values(program_links))
                group_links = [
                    {"announcement_id": row["id"], "group_id": gid}
                    for row in announcement_rows
                    if row.get("id") is not None
                    for gid in row.get("group_ids", [])
                ]
                if group_links:
                    await data_session.execute(insert(announcement_groups).values(group_links))

                await _update_task(status_session, task, log_line="Importing announcement reactions…", progress=75, check_cancelled=True)
                for r in one_reaction_per_reader(dump.get("announcement_reactions", [])):
                    data_session.add(
                        AnnouncementReaction(
                            id=r.get("id"),
                            announcement_id=r["announcement_id"],
                            user_id=r["user_id"],
                            emoji=r["emoji"],
                            created_at=_parse_dt(r.get("created_at")),
                        )
                    )
                for m in dump.get("content_media", []):
                    data_session.add(
                        ContentMedia(
                            id=m.get("id"),
                            stored_name=m["stored_name"],
                            original_name=m.get("original_name", m["stored_name"]),
                            content_type=m.get("content_type", "application/octet-stream"),
                            size_bytes=int(m.get("size_bytes", 0)),
                            uploader_id=m.get("uploader_id"),
                            created_at=_parse_dt(m.get("created_at")),
                        )
                    )
                await data_session.flush()

                # Reset sequences
                await import_saved_views(data_session, dump)
                if legacy_access_model:
                    # Pre-#1980 archive: replay the epic section-12 data
                    # conversion now that every row it reads (collections,
                    # Boards, their owner/scope junctions and users) is
                    # loaded — the same statements migration
                    # ``0051_access_levels`` executed.
                    await apply_legacy_access_model(data_session)
                    if deferred_hidden_clears:
                        # Rows coerced from private+hidden to private+
                        # unhidden at insert: bump version only where the
                        # replay left them private (personal-owner rule 3);
                        # rows the replay re-converted to hidden already
                        # took its bump, so no row is counted twice.
                        await data_session.execute(
                            text(
                                "UPDATE collections SET version = version + 1 "
                                "WHERE id = ANY(:ids) AND visibility = 'private'"
                            ),
                            {"ids": deferred_hidden_clears},
                        )
                await _update_task(status_session, task, log_line="Resetting sequences…", progress=85)
                for tbl in ("programs", "groups", "categories", "images", "users", "announcements", "announcement_reactions", "content_media", "source_images", "collections", "collection_images", "measurement_findings", *SAVED_VIEW_ID_TABLES):
                    # Marker ids double as drawer positions on create, so the
                    # sequence must clear surviving image_sort_order values as
                    # well — reorders can transfer a deleted high id's position
                    # onto a lower-id Marker that outlives it.
                    if tbl == "markers":
                        floor = (
                            "GREATEST(COALESCE((SELECT MAX(id) FROM markers), 1), "
                            "COALESCE((SELECT MAX(image_sort_order) FROM markers), 1))"
                        )
                    elif tbl == "collections":
                        # Binned images remember their original home collection
                        # in ``deleted_from_home_collection_id``. Reissuing such
                        # an id to a new collection would let a default restore
                        # publish the recycled image into it — the sequence must
                        # clear tombstone references too.
                        floor = (
                            "GREATEST(COALESCE((SELECT MAX(id) FROM collections), 1), "
                            "COALESCE((SELECT MAX(deleted_from_home_collection_id) "
                            "FROM images), 1))"
                        )
                    else:
                        floor = f"COALESCE((SELECT MAX(id) FROM {tbl}), 1)"
                    await data_session.execute(
                        text(
                            f"SELECT setval('{tbl}_id_seq', "
                            f"GREATEST({floor}, 1), "
                            f"EXISTS(SELECT 1 FROM {tbl}))"
                        )
                    )

                # Single atomic commit for all data changes. The browse_state row
                # is intentionally left intact (not deleted above) so the revision
                # counter stays monotonic; resetting it would let clients holding
                # old low-revision ETags get a stale 304 after the restore.
                await bump_browse_revision(data_session)
                await data_session.commit()

                # Cancelled imports' staged files would otherwise leak on
                # the shared volume forever (startup reconciliation skips
                # cancelled jobs). Cleanup runs strictly post-commit — a
                # failed restore leaves the original batch and its files
                # usable — and the helper keeps any path the restored
                # archive re-created in source_images.
                if cancelled_batch_ids:
                    from .routers.bulk_import import (
                        _cleanup_orphaned_bulk_import_files,
                    )

                    async with get_async_session()() as cleanup_session:
                        await _cleanup_orphaned_bulk_import_files(
                            cleanup_session, cancelled_batch_ids
                        )

                summary = (
                    f"Imported {len(dump.get('programs', []))} programs, "
                    f"{len(dump.get('groups', []))} groups, "
                    f"{len(dump['categories'])} categories, "
                    f"{len(dump['images'])} images, "
                    f"{len(dump['users'])} users, "
                    f"{len(dump.get('source_images', []))} source images, "
                    f"{len(dump.get('collections', []))} collections, "
                    f"{len(announcement_rows)} announcements."
                )
                # Do NOT check_cancelled here — data_session.commit() already
                # succeeded so the import data is permanently persisted.
                # Marking the task "cancelled" at this point would be
                # misleading ("All changes rolled back" when they weren't).
                await _update_task(
                    status_session, task,
                    status="completed", progress=100,
                    log_line=f"Import complete. {summary}",
                )
                logger.info(
                    "Background DB import completed",
                    extra={"event": "admin_task.db_import_done", "task_id": task_id},
                )

            except TaskCancelled:
                await data_session.rollback()
                logger.info(
                    "Background DB import cancelled",
                    extra={"event": "admin_task.db_import_cancelled", "task_id": task_id},
                )
                await status_session.refresh(task)
                await _update_task(
                    status_session, task,
                    status="cancelled",
                    log_line="Task cancelled. Data changes rolled back.",
                )

            except Exception as exc:
                span = trace.get_current_span()
                span.record_exception(exc)
                span.set_status(StatusCode.ERROR, str(exc))
                await data_session.rollback()
                logger.exception(
                    "Background DB import failed",
                    extra={"event": "admin_task.db_import_failed", "task_id": task_id},
                )
                # Refresh task from status_session (not affected by data rollback)
                await status_session.refresh(task)
                await _update_task(
                    status_session, task,
                    status="failed", progress=0,
                    log_line=f"ERROR: {exc}",
                    error_message=str(exc),
                )
            finally:
                # Clean up the uploaded input file
                if input_path:
                    try:
                        os.unlink(input_path)
                    except OSError:
                        pass


def _read_file(path: str | None) -> str:
    if not path:
        raise ValueError("No input file path specified")
    with open(path, "r") as f:
        return f.read()


# ── Tile Rebuild (issue #735) ──────────────────────────────


async def run_rebuild_tiles(task_id: int) -> None:
    """Rebuild missing or stale tile sets from preserved source images.

    The rebuild parameters (``scope`` and optional ``image_ids``) are read from
    the small JSON file referenced by ``AdminTask.input_path``. Each source
    image is regenerated independently and committed as it completes, so the
    operation is safe to rerun: a rerun simply skips tile sets that are already
    current (unless ``scope == "all"``). A per-image failure is logged and the
    batch continues; the task only ends in ``failed`` for a fatal setup error
    (e.g. unreadable parameters), never because an individual image failed.
    """
    # Imported lazily so the heavy pyvips import in ``processing`` is not paid
    # at module import time (and so tests can patch ``app.processing`` symbols).
    from . import processing

    async with get_async_session()() as session:
        task = await session.get(AdminTask, task_id)
        if task is None:
            logger.error("AdminTask %d not found", task_id)
            return

        input_path = task.input_path
        failures = 0
        rebuilt = 0
        current_source_id: int | None = None
        try:
            await _update_task(
                session, task,
                status="running", progress=0,
                log_line="Starting tile rebuild…",
                check_cancelled=True,
            )

            # Parse rebuild parameters (best-effort: default to missing+stale).
            scope = processing.REBUILD_SCOPE_MISSING_STALE
            image_ids: list[int] | None = None
            if input_path and os.path.exists(input_path):
                raw = await asyncio.to_thread(_read_file, input_path)
                params = json.loads(raw)
                if not isinstance(params, dict):
                    raise ValueError("Expected a JSON object for rebuild parameters")
                scope = params.get("scope", scope)
                ids = params.get("image_ids")
                # Preserve an explicit (possibly empty) list so it narrows the
                # population; only a missing/null value means "all images".
                if ids is not None:
                    image_ids = [int(i) for i in ids]
            if scope not in processing.REBUILD_SCOPES:
                raise ValueError(f"Unknown rebuild scope: {scope!r}")

            await _update_task(
                session, task,
                log_line=(
                    f"Scope: {scope}"
                    + (
                        f"; image_ids: {image_ids}"
                        if image_ids is not None
                        else ""
                    )
                ),
                progress=5,
            )

            targets = await processing.select_rebuild_targets(
                session, scope=scope, image_ids=image_ids,
            )
            total = len(targets)

            if total == 0:
                await _update_task(
                    session, task,
                    status="completed", progress=100,
                    log_line="Nothing to rebuild — all targeted tile sets are current.",
                )
                logger.info(
                    "Tile rebuild found nothing to do",
                    extra={"event": "admin_task.rebuild_tiles_noop", "task_id": task_id},
                )
                return

            await _update_task(
                session, task,
                log_line=f"Rebuilding {total} tile set(s)…",
                progress=10,
            )

            # Capture target ids up front: a per-image ``session.rollback()``
            # expires *every* ORM object in the session's identity map (this
            # happens regardless of ``expire_on_commit``), so we must not depend
            # on the original ``SourceImage`` instances surviving across
            # iterations — accessing an expired attribute under AsyncSession
            # would raise ``MissingGreenlet``. Re-fetching by id each iteration
            # keeps per-image isolation intact and also handles a source image
            # that is deleted while the batch is running.
            target_ids = [src.id for src in targets]

            for index, src_id in enumerate(target_ids):
                current_source_id = src_id
                # Observe cancellation requests between images so a long batch
                # can be stopped without corrupting an in-flight regeneration.
                await _update_task(
                    session, task,
                    log_line=f"[{index + 1}/{total}] Rebuilding source #{src_id}…",
                    check_cancelled=True,
                )
                try:
                    src = await session.get(SourceImage, src_id)
                    if src is None:
                        failures += 1
                        await _update_task(
                            session, task,
                            log_line=(
                                f"[{index + 1}/{total}] Skipped source #{src_id}: "
                                "no longer exists."
                            ),
                        )
                    else:
                        await _run_with_task_heartbeat(
                            task_id,
                            processing.rebuild_source_image_tiles(session, src),
                        )
                        rebuilt += 1
                        await _update_task(
                            session, task,
                            log_line=f"[{index + 1}/{total}] Rebuilt source #{src_id}.",
                        )
                except TaskCancelled:
                    raise
                except Exception as exc:  # noqa: BLE001 — per-image isolation
                    failures += 1
                    # Clear any partial session state before continuing to the
                    # next image.
                    await session.rollback()
                    refreshed = await session.get(AdminTask, task_id)
                    if refreshed is not None:
                        task = refreshed
                    logger.warning(
                        "Tile rebuild failed for one source image",
                        extra={
                            "event": "admin_task.rebuild_tiles_image_failed",
                            "task_id": task_id,
                            "source_image_id": src_id,
                        },
                    )
                    await _update_task(
                        session, task,
                        log_line=(
                            f"[{index + 1}/{total}] ERROR rebuilding source "
                            f"#{src_id}: {exc}"
                        ),
                    )

                # Progress spans the 10–100 % band across the batch.
                progress = 10 + int((index + 1) / total * 90)
                await _update_task(session, task, progress=progress)
                current_source_id = None

            summary = (
                f"Rebuilt {rebuilt} of {total} tile set(s); {failures} failed."
            )
            await _update_task(
                session, task,
                status="completed", progress=100,
                log_line=f"Tile rebuild complete. {summary}",
            )
            logger.info(
                "Background tile rebuild completed",
                extra={
                    "event": "admin_task.rebuild_tiles_done",
                    "task_id": task_id,
                    "rebuilt": rebuilt,
                    "failed": failures,
                    "total": total,
                },
            )

        except TaskCancelled:
            logger.info(
                "Background tile rebuild cancelled",
                extra={"event": "admin_task.rebuild_tiles_cancelled", "task_id": task_id},
            )
            await session.rollback()
            refreshed = await session.get(AdminTask, task_id)
            if refreshed is not None:
                task = refreshed
            await _update_task(
                session, task,
                status="cancelled",
                log_line=(
                    f"Task cancelled. Rebuilt {rebuilt} tile set(s) before "
                    "cancellation; already-completed rebuilds are retained."
                ),
            )

        except asyncio.CancelledError as exc:
            span = trace.get_current_span()
            span.record_exception(exc)
            span.set_status(StatusCode.ERROR, "Background tile rebuild interrupted")
            logger.exception(
                "Background tile rebuild interrupted",
                extra={
                    "event": "admin_task.rebuild_tiles_interrupted",
                    "task_id": task_id,
                    "source_image_id": current_source_id,
                },
            )
            await session.rollback()
            refreshed = await session.get(AdminTask, task_id)
            if refreshed is not None:
                task = refreshed
            detail = (
                "Worker interrupted while processing source "
                f"#{current_source_id}."
                if current_source_id is not None
                else "Worker interrupted during tile rebuild."
            )
            await _update_task(
                session, task,
                status="failed",
                log_line=(
                    f"ERROR: {detail} Rebuilt {rebuilt} tile set(s) before "
                    "interruption; rerun the task to continue."
                ),
                error_message=detail,
            )
            raise

        except Exception as exc:
            span = trace.get_current_span()
            span.record_exception(exc)
            span.set_status(StatusCode.ERROR, str(exc))
            logger.exception(
                "Background tile rebuild failed",
                extra={"event": "admin_task.rebuild_tiles_failed", "task_id": task_id},
            )
            await session.rollback()
            refreshed = await session.get(AdminTask, task_id)
            if refreshed is not None:
                task = refreshed
            await _update_task(
                session, task,
                status="failed", progress=0,
                log_line=f"ERROR: {exc}",
                error_message=str(exc),
            )
        finally:
            # Clean up the small parameters file once the task is terminal. A
            # cleanup failure is non-fatal — the task result is unaffected — but
            # is logged so an orphaned file can be diagnosed.
            if input_path and os.path.exists(input_path):
                try:
                    os.unlink(input_path)
                except OSError:
                    logger.debug(
                        "Failed to remove rebuild params file %s",
                        input_path,
                        exc_info=True,
                    )


async def _queue_rebuild_tiles_after_import(
    import_task: AdminTask,
    bg: BackgroundTasks | None = None,
) -> str:
    """Queue a ``rebuild_tiles`` task after a successful filesystem import.

    This makes the import-to-tile-generation flow end-to-end. The rebuild is
    idempotent: it skips already-current tiles unless ``scope == "all"``, so it
    is safe to re-run manually.
    """
    # Always write the rebuild params file under the canonical admin_tasks
    # directory so the location is predictable and independent of the import
    # archive path. The worker deletes the file after it consumes it.
    tasks_dir = _ensure_tasks_dir()
    params_path = os.path.join(
        tasks_dir,
        f"rebuild-after-import-{uuid.uuid4().hex}.json",
    )
    try:
        with open(params_path, "w", encoding="utf-8") as f:
            json.dump({"scope": "missing_stale", "image_ids": None}, f)
    except Exception:
        logger.warning(
            "Failed to write rebuild params file %s",
            params_path,
            exc_info=True,
        )
        return (
            "Could not queue automatic tile rebuild (failed to write params). "
            "Run Rebuild Tiles manually if needed."
        )

    async with get_async_session()() as rebuild_session:
        try:
            await acquire_rebuild_creation_lock(rebuild_session)
            existing = await find_active_rebuild(rebuild_session)
        except Exception:
            logger.warning("Failed to check for active rebuild task", exc_info=True)
            try:
                os.unlink(params_path)
            except OSError:
                logger.debug(
                    "Could not remove rebuild params file %s",
                    params_path,
                    exc_info=True,
                )
            return (
                "Could not queue automatic tile rebuild. "
                "Run Rebuild Tiles manually if needed."
            )

        if existing is not None:
            try:
                os.unlink(params_path)
            except OSError:
                logger.debug(
                    "Could not remove rebuild params file %s", params_path, exc_info=True
                )
            return (
                f"A tile rebuild is already active ({existing.kind} #{existing.id}). "
                "The automatic rebuild was skipped; run Rebuild Tiles manually "
                "after it completes if needed."
            )

        try:
            result = await rebuild_session.execute(
                insert(AdminTask).values(
                    task_type="rebuild_tiles",
                    status="pending",
                    input_path=params_path,
                    created_by=import_task.created_by,
                    log="Queued for automatic rebuild after filesystem import.\n",
                ).returning(AdminTask.id)
            )
            # Read the RETURNING value before committing. SQLAlchemy buffers the
            # result, but consuming it here is clearer and keeps the
            # inserted_primary_key fallback for dialects that don't support RETURNING.
            task_id = result.scalar()
            if task_id is None:
                try:
                    task_id = result.inserted_primary_key[0]
                except Exception:
                    logger.warning("Rebuild task id not set after insert")
                    try:
                        os.unlink(params_path)
                    except OSError:
                        logger.debug(
                            "Could not remove rebuild params file %s", params_path, exc_info=True
                        )
                    return "Could not queue automatic tile rebuild (task id missing)."
            await rebuild_session.commit()
        except Exception:
            logger.warning("Failed to create rebuild task", exc_info=True)
            try:
                os.unlink(params_path)
            except OSError:
                logger.debug(
                    "Could not remove rebuild params file %s", params_path, exc_info=True
                )
            return (
                "Could not queue automatic tile rebuild. "
                "Run Rebuild Tiles manually if needed."
            )

        try:
            enqueue_result = await enqueue_admin_task(task_id, "rebuild_tiles")
        except TaskQueueUnavailableError as exc:
            logger.warning(
                "Failed to enqueue rebuild task %d: %s",
                task_id,
                exc,
            )
            enqueue_result = None
        except Exception:
            logger.warning("Failed to enqueue rebuild task %d", task_id, exc_info=True)
            enqueue_result = None

        if enqueue_result is not None and enqueue_result.queued:
            return (
                f"Tile rebuild task #{task_id} was queued automatically. "
                "Run Rebuild Tiles manually if you need to re-run it."
            )

        # In local mode, schedule the rebuild in-process when a BackgroundTasks
        # object is available. Required mode has no local fallback and records
        # the automatic rebuild task as failed below.
        if bg is not None and settings.task_execution_mode == "local":
            bg.add_task(run_rebuild_tiles, task_id)
            return (
                f"Tile rebuild task #{task_id} was scheduled to run automatically. "
                "Run Rebuild Tiles manually if you need to re-run it."
            )

        try:
            await rebuild_session.execute(
                update(AdminTask)
                .where(AdminTask.id == task_id)
                .values(
                    status="failed",
                    error_message=(
                        "Could not enqueue automatic tile rebuild; "
                        "run Rebuild Tiles manually."
                    ),
                    updated_at=func.now(),
                )
            )
            await rebuild_session.commit()
        except Exception:
            logger.warning("Failed to mark rebuild task %d as failed", task_id, exc_info=True)
        try:
            os.unlink(params_path)
        except OSError:
            logger.debug(
                "Could not remove rebuild params file %s", params_path, exc_info=True
            )
        return (
            "Could not queue automatic tile rebuild. "
            "Run Rebuild Tiles manually if needed."
        )


# ── Filesystem Export ──────────────────────────────────────


def _iter_export_entries(
    data_dir: str,
    *,
    cancel_event: threading.Event | None = None,
) -> Iterator[tuple[str, str, int, bool]]:
    """Yield archive entries for the filesystem export.

    The traversal excludes the generated tile tree under ``tiles/``, the
    ``admin_tasks/`` directory, and the upload spool dir under
    ``source_images/`` so the UI export stays source-only, does not
    duplicate prior export artefacts, and never captures a live request's
    transient tempfile (#1365).

    Each yielded tuple is ``(arcname, absolute_path, size_bytes, is_dir)``.
    ``size_bytes`` is ``0`` for directory entries.  If *cancel_event* is set
    while walking, :class:`TaskCancelled` is raised promptly.
    """
    tasks_basename = os.path.basename(_TASKS_DIR)
    staging_basename = os.path.basename(_IMPORT_STAGING_DIR)
    tiles_basename = os.path.basename(os.path.normpath(settings.tiles_dir))
    # The upload spool is nested under source_images_dir — resolve its
    # path relative to the walk root so it is pruned wherever it sits.
    spool_rel = os.path.relpath(
        os.path.join(settings.source_images_dir, UPLOAD_SPOOL_DIR_NAME),
        data_dir,
    )
    spool_parent_rel, spool_name = os.path.split(spool_rel)

    def _check_cancel() -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise TaskCancelled("Task cancelled by admin")

    for dirpath, dirnames, filenames in os.walk(data_dir):
        _check_cancel()

        rel = os.path.relpath(dirpath, data_dir)
        top = rel.split(os.sep)[0]
        if rel != "." and top in (tasks_basename, staging_basename, tiles_basename):
            dirnames.clear()
            continue

        # Prune admin_tasks, staging, and tiles from child dirs so os.walk skips them.
        for excluded in (tasks_basename, staging_basename, tiles_basename):
            if excluded in dirnames:
                dirnames.remove(excluded)
        # The upload spool dir lives under source_images/ — same prune,
        # one level deeper (#1365).
        if rel == spool_parent_rel and spool_name in dirnames:
            dirnames.remove(spool_name)

        arcname = os.path.join("data", rel) if rel != "." else "data"
        yield arcname, dirpath, 0, True

        for fname in filenames:
            _check_cancel()
            if fname == REBUILD_FIXTURE_ARCHIVE_LOCK_FILENAME:
                continue
            fpath = os.path.join(dirpath, fname)
            arc_fpath = os.path.join(arcname, fname)
            try:
                size = os.path.getsize(fpath)
            except OSError:
                # Symlink to missing target, race with deletion, etc.
                # Skip silently — the archive will either include a
                # zero-byte entry or skip it on its own.
                size = 0
            yield arc_fpath, fpath, size, False

    for path in snapshot_files(Path(settings.tiles_dir)):
        _check_cancel()
        yield str(Path("data") / tiles_basename / path.relative_to(settings.tiles_dir)), str(path), path.stat().st_size, False


def _iter_export_files(data_dir: str) -> Iterator[tuple[str, int]]:
    """Yield ``(absolute_path, size_bytes)`` for exported files only."""
    for _arcname, path, size, is_dir in _iter_export_entries(data_dir):
        if not is_dir:
            yield path, size


def _scan_export_files(
    data_dir: str,
    *,
    cancel_event: threading.Event | None = None,
) -> tuple[int, int]:
    """Count the exportable files and their total size in bytes."""
    file_count = 0
    total_bytes = 0
    for _arcname, _path, size, is_dir in _iter_export_entries(
        data_dir,
        cancel_event=cancel_event,
    ):
        if not is_dir:
            file_count += 1
            total_bytes += size
    return file_count, total_bytes


def _create_tar_file(
    data_dir: str,
    dest: str,
    *,
    cancel_event: threading.Event | None = None,
    on_entry: Callable[[str, int], None] | None = None,
) -> None:
    """Write a tar.gz archive of *data_dir* to *dest*.

    The ``admin_tasks`` subdirectory is excluded so that previously
    generated export artefacts (JSON dumps, tar.gz archives) do not
    bloat successive filesystem exports, and the generated ``tiles``
    tree is excluded so exports stay source-only (tiles are rebuilt
    from source images on import via the Rebuild Tiles task).

    If *cancel_event* is set while walking the tree, :class:`TaskCancelled`
    is raised so the caller can abort promptly.  *on_entry* is called
    as ``on_entry(arcname, size_bytes)`` for every entry added, giving
    callers both a streaming activity feed and byte counts suitable for
    progress estimation.  ``size_bytes`` is ``0`` for directory entries.
    """
    pigz_path = shutil.which("pigz")
    if pigz_path is None:
        with tarfile.open(dest, mode="w:gz") as tar:
            manifest_size = _add_manifest_member(tar)
            if on_entry is not None:
                on_entry(FILES_EXPORT_MANIFEST_NAME, manifest_size)
            for arcname, path, size, is_dir in _iter_export_entries(
                data_dir,
                cancel_event=cancel_event,
            ):
                if is_dir:
                    tar.add(path, arcname=arcname, recursive=False)
                    if on_entry is not None:
                        on_entry(arcname + "/", 0)
                else:
                    tar.add(path, arcname=arcname)
                    if on_entry is not None:
                        on_entry(arcname, size)
        return

    archive_fh = open(dest, "wb")
    try:
        pigz_args = [pigz_path, "-c"]
        pigz_threads = settings.export_pigz_threads
        if isinstance(pigz_threads, int) and pigz_threads > 0:
            pigz_args.extend(["-p", str(pigz_threads)])
        proc = subprocess.Popen(
            pigz_args,
            stdin=subprocess.PIPE,
            stdout=archive_fh,
            stderr=subprocess.PIPE,
        )
    except Exception:
        archive_fh.close()
        try:
            os.unlink(dest)
        except OSError:
            logger.debug("Failed to remove incomplete archive %s", dest, exc_info=True)
        raise
    success = False
    try:
        assert proc.stdin is not None
        with tarfile.open(fileobj=proc.stdin, mode="w|") as tar:
            manifest_size = _add_manifest_member(tar)
            if on_entry is not None:
                on_entry(FILES_EXPORT_MANIFEST_NAME, manifest_size)
            for arcname, path, size, is_dir in _iter_export_entries(
                data_dir,
                cancel_event=cancel_event,
            ):
                if is_dir:
                    tar.add(path, arcname=arcname, recursive=False)
                    if on_entry is not None:
                        on_entry(arcname + "/", 0)
                else:
                    tar.add(path, arcname=arcname)
                    if on_entry is not None:
                        on_entry(arcname, size)

        proc.stdin.close()
        returncode = proc.wait()
        if returncode != 0:
            stderr = proc.stderr.read().decode("utf-8", errors="replace").strip() if proc.stderr is not None else ""
            raise RuntimeError(
                f"pigz failed with exit code {returncode}"
                + (f": {stderr}" if stderr else "")
            )
        success = True
    except Exception:
        if proc.stdin is not None and not proc.stdin.closed:
            proc.stdin.close()
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
        raise
    finally:
        if proc.stderr is not None:
            proc.stderr.close()
        archive_fh.close()
        if not success:
            try:
                os.unlink(dest)
            except OSError:
                pass


_LOG_FLUSH_INTERVAL = 2  # seconds between verbose-log DB flushes


async def _run_with_cancel_poll(
    worker_task: "asyncio.Task[_T]",
    poll_task: "asyncio.Task[None]",
    *,
    cancel_event: threading.Event,
    grace_timeout_log: str,
    shutdown_grace: float = 5.0,
    return_result_on_cancel: bool = False,
) -> _T:
    """Run a cancellable worker future alongside a status cancel-poller.

    Whichever finishes first wins. If the worker finishes first, the poller
    is cancelled and the worker's result is returned. If the poller raises
    (e.g. a DB error), the worker is signalled via *cancel_event*, given
    *shutdown_grace* seconds to settle, and the poller's exception is
    re-raised. If the poller returns normally (cancellation detected), the
    worker is given the same grace period; a worker that finished in time
    either has its result returned (``return_result_on_cancel=True``) or its
    exceptions propagated before ``TaskCancelled`` is raised.
    """
    try:
        done, _pending = await asyncio.wait(
            [worker_task, poll_task], return_when=asyncio.FIRST_COMPLETED,
        )
        if worker_task in done:
            # The poller may have finished in the same wait cycle; retrieve
            # its exception (if any) so it is not silently dropped.
            if poll_task in done and not poll_task.cancelled():
                stray_poll_exc = poll_task.exception()
                if stray_poll_exc is not None:
                    logger.warning(
                        "Cancel poller failed while the worker was finishing",
                        exc_info=stray_poll_exc,
                    )
            else:
                poll_task.cancel()
            return worker_task.result()
        poll_exc = poll_task.exception() if poll_task.done() else None
        if poll_exc is not None:
            cancel_event.set()  # stop the worker thread
            # Plain asyncio.wait does not cancel the task on timeout (unlike
            # wait_for), so a slow worker is left to be cancelled explicitly.
            await asyncio.wait([worker_task], timeout=shutdown_grace)
            if worker_task.done() and not worker_task.cancelled():
                worker_exc = worker_task.exception()
                if worker_exc is not None:
                    logger.warning(
                        "Worker failed while shutting down after a cancel-"
                        "poller error",
                        exc_info=worker_exc,
                    )
            elif not worker_task.done():
                logger.debug(grace_timeout_log)
                worker_task.cancel()
            raise poll_exc
        # Poll returned normally → cancellation detected. The poller sets
        # the event itself, but set it here too so the worker is guaranteed
        # to be signalled, then wait briefly for it to notice.
        cancel_event.set()
        await asyncio.wait([worker_task], timeout=shutdown_grace)
        if worker_task.done() and not worker_task.cancelled():
            if return_result_on_cancel:
                return worker_task.result()
            worker_task.result()  # propagate worker exceptions
        elif not worker_task.done():
            logger.debug(grace_timeout_log)
            worker_task.cancel()
        raise TaskCancelled("Task cancelled by admin")
    finally:
        if not worker_task.done():
            worker_task.cancel()
        if not poll_task.done():
            poll_task.cancel()
        # The poller shares the caller's AsyncSession; make sure it has fully
        # stopped before the caller resumes issuing its own queries.
        await asyncio.gather(poll_task, return_exceptions=True)


async def run_files_export(task_id: int) -> None:
    """Create a tar.gz archive of the data directory in the background."""
    async with get_async_session()() as session:
        task = await session.get(AdminTask, task_id)
        if task is None:
            logger.error("AdminTask %d not found", task_id)
            return

        filepath: str | None = None
        tmp_name: str | None = None
        fixture_lock: TextIO | None = None
        try:
            await _update_task(
                session, task,
                status="running", progress=0,
                log_line="Starting filesystem export…",
                check_cancelled=True,
            )
            data_dir = Path(settings.tiles_dir).parent  # /data
            if not data_dir.exists() or not any(data_dir.iterdir()):
                raise ValueError("Data directory is empty or missing — nothing to export")

            source_images_dir = data_dir / "source_images"
            fixture_lock = await _acquire_fixture_archive_lock_for_task(
                session,
                task,
                source_images_dir,
            )
            if (source_images_dir / REBUILD_FIXTURE_DIRNAME).is_dir():
                raise RuntimeError(
                    "Filesystem export is blocked while the tile-rebuild "
                    "scale fixture is active"
                )

            await _update_task(
                session, task, progress=10,
                log_line=f"Archiving data directory: {data_dir}",
                check_cancelled=True,
            )

            tasks_dir = _ensure_tasks_dir()
            timestamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
            filename = f"hriv-files-{timestamp}.tar.gz"
            filepath = os.path.join(tasks_dir, filename)

            # Stage the archive inside the tasks dir on the data volume:
            # the export walk excludes _TASKS_DIR, so the archive never
            # includes itself, and staging on the PVC keeps the (multi-GB)
            # archive off the pod's bounded ephemeral storage.  The hidden
            # prefix keeps partial archives out of retained-artifact
            # listings until the final rename.
            tmp = tempfile.NamedTemporaryFile(
                suffix=".tar.gz",
                prefix=".export-staging-",
                dir=tasks_dir,
                delete=False,
            )
            tmp.close()
            tmp_name = tmp.name

            cancel_event = threading.Event()

            async def _poll_cancel_only() -> None:
                while True:
                    await asyncio.sleep(_LOG_FLUSH_INTERVAL)
                    await session.refresh(task, attribute_names=["status"])
                    if task.status in ("cancelling", "cancelled"):
                        cancel_event.set()
                        return
                    await _heartbeat_task(session, task)

            # Scan the export tree first so the UI can report the total
            # source-only payload size before archiving begins.  The scan
            # runs in a worker thread and watches the same cancellation
            # event as the tar writer so a cancel request during the scan
            # is observed promptly instead of waiting for the archive
            # stage to start.
            await _update_task(
                session,
                task,
                progress=15,
                log_line=(
                    "Scanning source files (generated tiles and admin_tasks "
                    "are excluded)…"
                ),
                check_cancelled=True,
            )
            scan_task = asyncio.ensure_future(
                asyncio.to_thread(
                    _scan_export_files,
                    str(data_dir),
                    cancel_event=cancel_event,
                )
            )
            scan_poll_task = asyncio.ensure_future(_poll_cancel_only())
            file_count, total_bytes = await _run_with_cancel_poll(
                scan_task,
                scan_poll_task,
                cancel_event=cancel_event,
                grace_timeout_log=(
                    "Filesystem export scan did not finish within the "
                    "shutdown grace period; cancelling task"
                ),
                return_result_on_cancel=True,
            )

            total_mb = total_bytes / (1024 * 1024)
            await _update_task(
                session,
                task,
                progress=20,
                log_line=(
                    f"Scan complete: {file_count} source file(s), {total_mb:.1f} MB "
                    "to archive. Creating tar.gz archive…"
                ),
                check_cancelled=True,
            )

            # -- verbose archive with cancellation support --
            entry_queue: queue.Queue[tuple[str, int]] = queue.Queue()
            bytes_added = 0

            def _on_entry(arcname: str, size_bytes: int) -> None:
                entry_queue.put((arcname, size_bytes))

            # Progress is mapped across 20% → 95% during archiving;
            # the final 5% is reserved for the post-archive finalise
            # step (move to tasks_dir + commit).  If ``total_bytes`` is
            # zero (empty export) we hold progress at 20 to avoid a
            # divide-by-zero and let the completion step jump to 100.
            _ARCHIVE_PROGRESS_START = 20
            _ARCHIVE_PROGRESS_END = 95

            async def _flush_and_poll() -> None:
                """Flush queued entry names / progress and check for cancellation."""
                nonlocal bytes_added
                while True:
                    await asyncio.sleep(_LOG_FLUSH_INTERVAL)
                    entries: list[tuple[str, int]] = []
                    while not entry_queue.empty():
                        try:
                            entries.append(entry_queue.get_nowait())
                        except queue.Empty:
                            break
                    progress_update: int | None = None
                    if entries:
                        bytes_added += sum(sz for _name, sz in entries)
                        if total_bytes > 0:
                            span = _ARCHIVE_PROGRESS_END - _ARCHIVE_PROGRESS_START
                            progress_update = min(
                                _ARCHIVE_PROGRESS_END,
                                _ARCHIVE_PROGRESS_START + int(
                                    span * bytes_added / total_bytes
                                ),
                            )
                        batch = "\n".join(f"  adding {name}" for name, _ in entries)
                        await _update_task(
                            session, task,
                            log_line=batch,
                            progress=progress_update,
                        )
                    # Check DB for cancellation request.  Both
                    # ``cancelling`` (normal path) and ``cancelled``
                    # (force-cancel when a previous cancel got stuck)
                    # must trip the tar thread's cancel_event; otherwise
                    # the archive continues to completion and this poll
                    # loop spins forever waiting for it.
                    await session.refresh(task, attribute_names=["status"])
                    if task.status in ("cancelling", "cancelled"):
                        cancel_event.set()
                        return

            tar_task = asyncio.ensure_future(
                asyncio.to_thread(
                    _create_tar_file, str(data_dir), tmp_name,
                    cancel_event=cancel_event, on_entry=_on_entry,
                )
            )
            poll_task = asyncio.ensure_future(_flush_and_poll())

            try:
                await _run_with_cancel_poll(
                    tar_task,
                    poll_task,
                    cancel_event=cancel_event,
                    grace_timeout_log=(
                        "Timed out waiting for the filesystem export archive "
                        "to settle after cancel"
                    ),
                )
            finally:
                # Flush any remaining queued entries
                remaining: list[tuple[str, int]] = []
                while not entry_queue.empty():
                    try:
                        remaining.append(entry_queue.get_nowait())
                    except queue.Empty:
                        break
                if remaining:
                    batch = "\n".join(
                        f"  adding {name}" for name, _size in remaining
                    )
                    await _update_task(session, task, log_line=batch)

            try:
                shutil.move(tmp_name, filepath)
                tmp_name = None  # moved successfully; no temp to clean up
            except Exception:
                # Clean up temp file on failure before re-raising
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
                tmp_name = None
                raise

            file_size = os.path.getsize(filepath)
            size_mb = file_size / (1024 * 1024)

            await _update_task(
                session, task,
                status="completed", progress=100,
                log_line=f"Export complete. Archive size: {size_mb:.1f} MB",
                result_filename=filename,
                result_path=filepath,
                check_cancelled=True,
            )
            logger.info(
                "Background files export completed",
                extra={
                    "event": "admin_task.files_export_done",
                    "task_id": task_id,
                    "size_bytes": file_size,
                },
            )

        except TaskCancelled:
            logger.info(
                "Background files export cancelled",
                extra={"event": "admin_task.files_export_cancelled", "task_id": task_id},
            )
            # Clean up temp file and/or result file
            for path in (tmp_name, filepath):
                if path:
                    try:
                        os.unlink(path)
                    except OSError:
                        pass
            await session.refresh(task)
            await _update_task(
                session, task,
                status="cancelled",
                log_line="Task cancelled.",
            )

        except Exception as exc:
            span = trace.get_current_span()
            span.record_exception(exc)
            span.set_status(StatusCode.ERROR, str(exc))
            logger.exception(
                "Background files export failed",
                extra={"event": "admin_task.files_export_failed", "task_id": task_id},
            )
            # Clean up temp file if it wasn't already handled
            if tmp_name:
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
            await session.rollback()
            await session.refresh(task)
            await _update_task(
                session, task,
                status="failed", progress=0,
                log_line=f"ERROR: {exc}",
                error_message=str(exc),
            )
        finally:
            if fixture_lock is not None:
                await release_rebuild_fixture_archive_lock(fixture_lock)


# ── Filesystem Import ──────────────────────────────────────


def _extract_and_restore(
    tmp_archive: str,
    tmpdir: str,
    data_dir: str,
    tiles_dir: str,
    source_images_dir: str,
    *,
    cancel_event: threading.Event | None = None,
    on_progress: Callable[[str, int, int], None] | None = None,
) -> dict[str, int]:
    """Extract archive, stage on the data volume, and atomically swap entries.

    Parameters
    ----------
    cancel_event
        If set during processing, :class:`TaskCancelled` is raised so
        the caller can abort cleanly.
    on_progress
        Called as ``on_progress(phase, current, total)`` where *phase*
        is ``"extract"`` (streaming archive bytes) or ``"finalize"``
        (entry-level swap). During ``"extract"`` *current* is the number
        of compressed bytes consumed so far and *total* is the archive
        size on disk. During ``"finalize"`` *current* and *total* are zero.
    """

    def _check_cancel() -> None:
        if cancel_event is not None and cancel_event.is_set():
            raise TaskCancelled("Task cancelled by admin")

    staging_root = Path(tmpdir)
    staging_root.mkdir(parents=True, exist_ok=True)
    extracted_member_count = _extract_archive_stream(
        tmp_archive,
        staging_root,
        cancel_event=cancel_event,
        on_progress=on_progress,
    )
    if extracted_member_count == 0:
        raise ValueError("Archive is empty")

    format_version = _validate_files_import_manifest(staging_root)

    extracted_dir = staging_root / "data"
    if not extracted_dir.exists():
        entries = list(staging_root.iterdir())
        extracted_dir = (
            entries[0]
            if len(entries) == 1 and entries[0].is_dir()
            else staging_root
        )

    if not extracted_dir.is_dir() or not any(extracted_dir.iterdir()):
        raise ValueError("Archive contains no data entries to restore")

    _check_cancel()
    if on_progress:
        on_progress("finalize", 0, 0)

    result = _swap_imported_entries(
        extracted_dir,
        Path(data_dir),
        tiles_dir,
        source_images_dir,
        cancel_event=cancel_event,
    )
    result["manifest_format_version"] = format_version
    return result


async def run_files_import(
    task_id: int,
    bg: BackgroundTasks | None = None,
) -> None:
    """Extract a tar.gz archive over the data directory in the background.

    Progress is mapped into three phases so the admin UI can show a
    meaningful progress bar for long-running imports:

    * **preflight** (0 %–5 %): validate the uploaded archive and staging space.
    * **extract** (15 %–85 %): stream archive bytes into a staging dir on
      the data volume.
    * **finalize** (85 %–100 %): swap restored entries + count files.

    Cancellation is supported throughout via ``threading.Event`` (the
    extraction thread) and DB polling (the progress coroutine), following
    the same pattern used by :func:`run_files_export`.
    """
    _EXTRACT_START = 15
    _EXTRACT_END = 85
    _FINALIZE = 90

    async with get_async_session()() as session:
        task = await session.get(AdminTask, task_id)
        if task is None:
            logger.error("AdminTask %d not found", task_id)
            return

        input_path = task.input_path
        try:
            await _update_task(
                session, task,
                status="running", progress=0,
                log_line="Starting filesystem import…",
                check_cancelled=True,
            )

            if not input_path or not os.path.exists(input_path):
                raise ValueError("Uploaded archive file not found")

            archive_size = os.path.getsize(input_path)
            archive_mb = archive_size / (1024 * 1024)
            staging_root = Path(_ensure_import_staging_dir())
            _ensure_import_staging_same_device(
                staging_root, Path(settings.data_dir)
            )
            free_bytes = shutil.disk_usage(staging_root).free
            required_bytes = int(archive_size * _IMPORT_STAGING_FREE_SPACE_FACTOR)
            if free_bytes < required_bytes:
                raise ValueError(
                    "Insufficient free space on data volume for on-volume staging: "
                    f"need at least ~{format_bytes(required_bytes)} free before "
                    "staging and extraction, "
                    f"have {format_bytes(free_bytes)}"
                )

            await _update_task(
                session, task, progress=2,
                log_line="Computing archive SHA-256 for integrity verification…",
                check_cancelled=True,
            )
            # Hashing a very large archive can exceed
            # ADMIN_TASK_STALE_SECONDS on slow storage, so the pass runs
            # under the shared heartbeat poll; cancellation sets the
            # event the hash loop checks between chunk reads.
            cancel_event = threading.Event()
            checksum = await _run_with_cancel_poll(
                asyncio.ensure_future(
                    asyncio.to_thread(
                        compute_archive_sha256,
                        input_path,
                        cancel_event=cancel_event,
                    )
                ),
                asyncio.ensure_future(_poll_task_heartbeat(task_id)),
                cancel_event=cancel_event,
                grace_timeout_log=(
                    "Archive checksum did not stop within the "
                    "shutdown grace period"
                ),
            )
            if task.input_checksum:
                if checksum != task.input_checksum:
                    raise ValueError(FILES_IMPORT_CHECKSUM_MISMATCH_MESSAGE)
                checksum_note = (
                    "Archive integrity verified: SHA-256 matches the "
                    "original upload."
                )
            else:
                task.input_checksum = checksum
                # Backfill tasks sharing this retained archive (e.g. the
                # pre-checksum task a rerun was launched from) so future
                # reruns from any of them verify against this baseline.
                await session.execute(
                    update(AdminTask)
                    .where(
                        AdminTask.task_type == "files_import",
                        AdminTask.input_path == input_path,
                        AdminTask.input_checksum.is_(None),
                    )
                    .values(input_checksum=checksum)
                )
                checksum_note = f"Archive SHA-256 recorded: {checksum}."
            await _update_task(
                session, task, progress=3,
                log_line=checksum_note,
                check_cancelled=True,
            )

            await _update_task(
                session, task, progress=5,
                log_line=(
                    f"Archive size: {archive_mb:.1f} MB. "
                    f"Staging needs at least ~{format_bytes(required_bytes)} free "
                    "(archive size plus margin); "
                    "streaming archive bytes to on-volume staging…"
                ),
                check_cancelled=True,
            )

            # -- threaded extraction with async progress polling --
            cancel_event = threading.Event()
            progress_queue: queue.Queue[tuple[str, int, int]] = queue.Queue()

            def _on_progress(phase: str, current: int, total: int) -> None:
                progress_queue.put((phase, current, total))

            last_phase = ""

            async def _poll_progress() -> None:
                nonlocal last_phase
                while True:
                    await asyncio.sleep(_LOG_FLUSH_INTERVAL)
                    entries: list[tuple[str, int, int]] = []
                    while not progress_queue.empty():
                        try:
                            entries.append(progress_queue.get_nowait())
                        except queue.Empty:
                            break

                    if entries:
                        phase, current, total = entries[-1]

                        if phase == "extract":
                            if last_phase != "extract":
                                await _update_task(
                                    session, task,
                                    log_line="Streaming archive to staging…",
                                    progress=_EXTRACT_START,
                                )
                                last_phase = "extract"
                            elif total > 0:
                                span = _EXTRACT_END - _EXTRACT_START
                                pct = _EXTRACT_START + int(span * current / total)
                                await _update_task(
                                    session, task,
                                    progress=min(pct, _EXTRACT_END),
                                    log_line=(
                                        f"  read {format_bytes(current)} / "
                                        f"{format_bytes(total)} archive bytes"
                                    ),
                                )
                        elif phase == "finalize" and last_phase != "finalize":
                            await _update_task(
                                session, task,
                                log_line="Swapping restored entries…",
                                progress=_FINALIZE,
                            )
                            last_phase = "finalize"

                    await session.refresh(task, attribute_names=["status"])
                    if task.status in ("cancelling", "cancelled"):
                        cancel_event.set()
                        return
                    await _heartbeat_task(session, task)

            with tempfile.TemporaryDirectory(
                prefix="hriv-import-",
                dir=_ensure_import_staging_dir(),
            ) as tmpdir:
                extract_future = asyncio.ensure_future(
                    asyncio.to_thread(
                        _extract_and_restore,
                        input_path, tmpdir, str(Path(settings.data_dir)),
                        settings.tiles_dir, settings.source_images_dir,
                        cancel_event=cancel_event,
                        on_progress=_on_progress,
                    )
                )
                poll_future = asyncio.ensure_future(_poll_progress())

                try:
                    restored = await _run_with_cancel_poll(
                        extract_future,
                        poll_future,
                        cancel_event=cancel_event,
                        grace_timeout_log=(
                            "Timed out waiting for filesystem import "
                            "to settle after cancel"
                        ),
                        shutdown_grace=120,
                        return_result_on_cancel=True,
                    )
                finally:
                    remaining: list[tuple[str, int, int]] = []
                    while not progress_queue.empty():
                        try:
                            remaining.append(progress_queue.get_nowait())
                        except queue.Empty:
                            break
                    if remaining:
                        phase, current, total = remaining[-1]
                        if phase == "extract" and total > 0:
                            await _update_task(
                                session, task,
                                log_line=(
                                    f"  read {format_bytes(current)} / "
                                    f"{format_bytes(total)} archive bytes"
                                ),
                            )

            try:
                rebuild_log = await _queue_rebuild_tiles_after_import(task, bg)
            except Exception:
                logger.exception(
                    "Failed to queue automatic tile rebuild after import",
                )
                rebuild_log = (
                    "Could not queue automatic tile rebuild. "
                    "Run Rebuild Tiles manually if needed."
                )
            manifest_version = restored.get("manifest_format_version", 0)
            manifest_note = (
                f"Archive manifest format v{manifest_version} validated. "
                if manifest_version > 0
                else "Legacy archive (no manifest); imported as format v0. "
            )
            summary = (
                f"Restored {restored['source_files']} source file(s). "
                f"{manifest_note}{rebuild_log}"
            )
            await _update_task(
                session, task,
                status="completed", progress=100,
                log_line=f"Import complete. {summary}",
            )
            try:
                pruned = await enforce_files_import_archive_retention(session)
                if pruned:
                    await _update_task(
                        session, task,
                        log_line=(
                            "Retention policy removed "
                            f"{len(pruned)} older retained archive(s)."
                        ),
                    )
            except Exception:
                logger.exception(
                    "Retention enforcement after files import failed",
                )
            logger.info(
                "Background files import completed",
                extra={
                    "event": "admin_task.files_import_done",
                    "task_id": task_id,
                    "restored": restored,
                },
            )
        except TaskCancelled:
            logger.info(
                "Background files import cancelled",
                extra={"event": "admin_task.files_import_cancelled", "task_id": task_id},
            )
            await session.rollback()
            refreshed = await session.get(AdminTask, task_id)
            if refreshed is not None:
                task = refreshed
            await _update_task(
                session,
                task,
                status="cancelled",
                log_line="Task cancelled.",
            )
        except Exception as exc:
            span = trace.get_current_span()
            span.record_exception(exc)
            span.set_status(StatusCode.ERROR, str(exc))
            logger.exception(
                "Background files import failed",
                extra={"event": "admin_task.files_import_failed", "task_id": task_id},
            )
            await session.rollback()
            refreshed = await session.get(AdminTask, task_id)
            if refreshed is not None:
                task = refreshed
            await _update_task(
                session,
                task,
                status="failed", progress=0,
                log_line=f"ERROR: {exc}",
                error_message=str(exc),
            )
async def run_file_restore(task_id: int) -> None:
    """Restore a single file from a backup snapshot in the background."""
    async with get_async_session()() as session:
        task = await session.get(AdminTask, task_id)
        if task is None:
            logger.error("AdminTask %d not found", task_id)
            return

        input_path = task.input_path
        try:
            await _update_task(
                session, task,
                status="running", progress=0,
                log_line="Starting snapshot file restore…",
                check_cancelled=True,
            )

            if not input_path or not os.path.exists(input_path):
                raise ValueError("Restore request file not found")

            raw = await asyncio.to_thread(_read_file, input_path)
            params = json.loads(raw)
            if not isinstance(params, dict):
                raise ValueError("Restore request must be a JSON object")

            snapshot_name = params.get("snapshot_name")
            member_path = params.get("member_path")
            if not isinstance(snapshot_name, str) or not snapshot_name.strip():
                raise ValueError("Restore request is missing snapshot_name")
            if not isinstance(member_path, str) or not member_path.strip():
                raise ValueError("Restore request is missing member_path")

            cached_entry = params.get("manifest_entry")
            if not isinstance(cached_entry, dict):
                # Older restore requests predate the cached entry; the
                # restore falls back to fetching the manifest itself.
                cached_entry = None

            await _update_task(
                session,
                task,
                progress=10,
                log_line=(
                    f"Restoring {member_path} from snapshot {snapshot_name}…"
                ),
                check_cancelled=True,
            )

            cancel_event = threading.Event()

            async def _poll_cancel_only() -> None:
                while True:
                    await asyncio.sleep(_LOG_FLUSH_INTERVAL)
                    await session.refresh(task, attribute_names=["status"])
                    if task.status in ("cancelling", "cancelled"):
                        cancel_event.set()
                        return
                    await _heartbeat_task(session, task)

            restore_future = asyncio.ensure_future(
                asyncio.to_thread(
                    restore_snapshot_file,
                    snapshot_name,
                    member_path,
                    cancel_event=cancel_event,
                    manifest_entry=cached_entry,
                )
            )
            poll_future = asyncio.ensure_future(_poll_cancel_only())

            try:
                restored = await _run_with_cancel_poll(
                    restore_future,
                    poll_future,
                    cancel_event=cancel_event,
                    grace_timeout_log=(
                        "File restore did not finish within the "
                        "shutdown grace period; cancelling task"
                    ),
                    return_result_on_cancel=True,
                )
            except BackupSnapshotCancelledError as exc:
                raise TaskCancelled(str(exc)) from exc

            await _update_task(
                session,
                task,
                status="completed",
                progress=100,
                log_line=(
                    f"Restored {restored['member_path']} from {restored['snapshot_name']}. "
                    "If this is a source image, run Rebuild Tiles if its tiles are stale."
                ),
            )
            logger.info(
                "Background file restore completed",
                extra={
                    "event": "admin_task.file_restore_done",
                    "task_id": task_id,
                    "snapshot_name": snapshot_name,
                    "member_path": member_path,
                },
            )

        except TaskCancelled:
            logger.info(
                "Background file restore cancelled",
                extra={"event": "admin_task.file_restore_cancelled", "task_id": task_id},
            )
            await session.refresh(task)
            await _update_task(
                session, task,
                status="cancelled",
                log_line="Task cancelled.",
            )

        except BackupRestoreNotConfiguredError as exc:
            logger.error(
                "Background file restore failed — backup restore is not configured",
                extra={"event": "admin_task.file_restore_not_configured", "task_id": task_id},
            )
            await session.refresh(task)
            await _update_task(
                session, task,
                status="failed",
                progress=0,
                log_line=f"ERROR: {exc}",
                error_message=str(exc),
            )

        except Exception as exc:
            span = trace.get_current_span()
            span.record_exception(exc)
            span.set_status(StatusCode.ERROR, str(exc))
            logger.exception(
                "Background file restore failed",
                extra={"event": "admin_task.file_restore_failed", "task_id": task_id},
            )
            await session.rollback()
            await session.refresh(task)
            await _update_task(
                session, task,
                status="failed", progress=0,
                log_line=f"ERROR: {exc}",
                error_message=str(exc),
            )
        finally:
            if input_path:
                try:
                    os.unlink(input_path)
                except OSError:
                    logger.debug(
                        "Ignoring cleanup failure while deleting restore input file",
                        extra={
                            "event": "admin_task.file_restore_cleanup_failed",
                            "task_id": task_id,
                            "input_path": input_path,
                        },
                        exc_info=True,
                    )
