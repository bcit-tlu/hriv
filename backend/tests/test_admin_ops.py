"""Tests for the background admin operations module."""

import asyncio
import builtins
import gzip
import hashlib
import io
import json
import os
import tarfile
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from sqlalchemy.sql.dml import Update

from app import admin_ops
from app.board_archives import export_saved_views
from app.admin_ops import (
    FILES_EXPORT_FORMAT_VERSION,
    FILES_EXPORT_MANIFEST_NAME,
    TaskCancelled,
    _create_tar_file,
    _ensure_import_staging_same_device,
    _ensure_tasks_dir,
    _extract_and_restore,
    _extract_archive_stream,
    _iter_export_files,
    _parse_dt,
    _queue_rebuild_tiles_after_import,
    _read_file,
    _run_with_cancel_poll,
    _swap_imported_entries,
    _update_task,
    _validate_image_home_rows,
    _validate_retained_files_import_archive_path,
    _write_file,
    build_files_export_manifest,
    compute_archive_sha256,
    delete_files_import_archive,
    enforce_files_import_archive_retention,
    files_import_archive_retention_policy,
    list_files_import_archives,
    reconcile_stale_tasks,
    rerun_files_import_archive,
    run_db_export,
    run_db_import,
    run_file_restore,
    run_files_export,
    run_files_import,
    run_rebuild_tiles,
)
from app.database import settings
from app.models import AdminTask, User
from app.worker import EnqueueResult, TaskQueueUnavailableError

# ── Helper unit tests ──────────────────────────────────────


def test_parse_dt_valid() -> None:
    result = _parse_dt("2025-01-15T10:30:00+00:00")
    assert isinstance(result, datetime)
    assert result.year == 2025


def test_parse_dt_none() -> None:
    assert _parse_dt(None) is None


def test_parse_dt_empty() -> None:
    assert _parse_dt("") is None


def test_write_and_read_file(tmp_path) -> None:
    path = str(tmp_path / "test.txt")
    _write_file(path, "hello world")
    assert _read_file(path) == "hello world"


def test_read_file_no_path() -> None:
    with pytest.raises(ValueError, match="No input file"):
        _read_file(None)


def test_read_file_empty_path() -> None:
    with pytest.raises(ValueError, match="No input file"):
        _read_file("")


def test_ensure_tasks_dir(tmp_path) -> None:
    tasks_dir = str(tmp_path / "admin_tasks")
    with patch("app.admin_ops._TASKS_DIR", tasks_dir):
        result = _ensure_tasks_dir()
    assert result == tasks_dir
    assert os.path.isdir(tasks_dir)


def test_extract_and_restore_preserves_side_dirs_and_swaps_source_images(tmp_path) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    (tiles_dir / "tile1.jpeg").write_text("tile")
    source_dir = data_dir / "source_images"
    source_dir.mkdir()
    (source_dir / "old.tiff").write_text("old")
    tasks_dir = data_dir / "admin_tasks"
    tasks_dir.mkdir()
    (tasks_dir / "keep.json").write_text("keep")

    payload_dir = tmp_path / "payload"
    payload_source = payload_dir / "source_images"
    payload_source.mkdir(parents=True)
    (payload_source / "new.tiff").write_text("new")
    archive = str(tmp_path / "test.tar.gz")
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(str(payload_dir), arcname="data")

    with tempfile.TemporaryDirectory() as tmpdir:
        result = _extract_and_restore(
            archive,
            tmpdir,
            str(data_dir),
            str(tiles_dir),
            str(source_dir),
        )

    assert (source_dir / "new.tiff").read_text() == "new"
    assert not (source_dir / "old.tiff").exists()
    assert (tiles_dir / "tile1.jpeg").read_text() == "tile"
    assert tasks_dir.exists()
    assert (tasks_dir / "keep.json").read_text() == "keep"
    assert result["source_files"] >= 1


def test_extract_and_restore_rolls_back_on_entry_failure(tmp_path, monkeypatch) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    (tiles_dir / "tile1.jpeg").write_text("tile")
    source_dir = data_dir / "source_images"
    source_dir.mkdir()
    (source_dir / "old.tiff").write_text("old")
    tasks_dir = data_dir / "admin_tasks"
    tasks_dir.mkdir()
    (tasks_dir / "keep.json").write_text("keep")

    payload_dir = tmp_path / "payload"
    (payload_dir / "source_images").mkdir(parents=True)
    (payload_dir / "source_images" / "new.tiff").write_text("new")
    (payload_dir / "zzz-bad").mkdir()
    (payload_dir / "zzz-bad" / "oops.txt").write_text("oops")
    archive = str(tmp_path / "test.tar.gz")
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(str(payload_dir), arcname="data")

    real_rename = os.rename

    def _rename_with_failure(src: str, dst: str) -> None:
        if Path(dst).name == "zzz-bad":
            raise OSError(5, "simulated failure")
        real_rename(src, dst)

    monkeypatch.setattr(os, "rename", _rename_with_failure)

    with tempfile.TemporaryDirectory() as tmpdir, pytest.raises(OSError, match="simulated failure"):
        _extract_and_restore(
            archive,
            tmpdir,
            str(data_dir),
            str(tiles_dir),
            str(source_dir),
        )

    assert (source_dir / "old.tiff").read_text() == "old"
    assert not (source_dir / "new.tiff").exists()
    assert (tiles_dir / "tile1.jpeg").read_text() == "tile"
    assert (tasks_dir / "keep.json").read_text() == "keep"


def _make_manifest_archive(tmp_path, manifest) -> str:
    """Build a filesystem-import archive with *manifest* at the root."""
    payload_dir = tmp_path / "payload"
    payload_source = payload_dir / "source_images"
    payload_source.mkdir(parents=True, exist_ok=True)
    (payload_source / "new.tiff").write_text("new")
    archive = str(tmp_path / "manifest-test.tar.gz")
    with tarfile.open(archive, "w:gz") as tar:
        if manifest is not None:
            data = (
                manifest
                if isinstance(manifest, bytes)
                else json.dumps(manifest).encode("utf-8")
            )
            info = tarfile.TarInfo(FILES_EXPORT_MANIFEST_NAME)
            info.size = len(data)
            tar.addfile(info, io.BytesIO(data))
        tar.add(str(payload_dir), arcname="data")
    return archive


def _restore_dirs(tmp_path):
    data_dir = tmp_path / "data"
    data_dir.mkdir(exist_ok=True)
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir(exist_ok=True)
    source_dir = data_dir / "source_images"
    source_dir.mkdir(exist_ok=True)
    return data_dir, tiles_dir, source_dir


def test_extract_and_restore_accepts_current_manifest(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    archive = _make_manifest_archive(tmp_path, build_files_export_manifest())

    with tempfile.TemporaryDirectory() as tmpdir:
        result = _extract_and_restore(
            archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
        )

    assert result["manifest_format_version"] == FILES_EXPORT_FORMAT_VERSION
    assert (source_dir / "new.tiff").read_text() == "new"
    # The manifest must never be swapped into the data directory.
    assert not (data_dir / FILES_EXPORT_MANIFEST_NAME).exists()


def test_extract_and_restore_legacy_archive_without_manifest(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    archive = _make_manifest_archive(tmp_path, None)

    with tempfile.TemporaryDirectory() as tmpdir:
        result = _extract_and_restore(
            archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
        )

    assert result["manifest_format_version"] == 0
    assert (source_dir / "new.tiff").read_text() == "new"


def test_extract_and_restore_rejects_manifest_only_archive(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    manifest = json.dumps(build_files_export_manifest()).encode("utf-8")
    archive = str(tmp_path / "manifest-only.tar.gz")
    with tarfile.open(archive, "w:gz") as tar:
        info = tarfile.TarInfo(FILES_EXPORT_MANIFEST_NAME)
        info.size = len(manifest)
        tar.addfile(info, io.BytesIO(manifest))

    with tempfile.TemporaryDirectory() as tmpdir:
        with pytest.raises(ValueError, match="no data entries"):
            _extract_and_restore(
                archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
            )


def test_extract_and_restore_rejects_unsupported_format_version(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    manifest = build_files_export_manifest()
    manifest["format_version"] = 999
    archive = _make_manifest_archive(tmp_path, manifest)

    with tempfile.TemporaryDirectory() as tmpdir:
        with pytest.raises(ValueError, match="format version 999 is not supported"):
            _extract_and_restore(
                archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
            )

    # Nothing was swapped into the data directory.
    assert not (source_dir / "new.tiff").exists()


def test_extract_and_restore_rejects_wrong_export_type(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    manifest = build_files_export_manifest()
    manifest["export_type"] = "database"
    archive = _make_manifest_archive(tmp_path, manifest)

    with tempfile.TemporaryDirectory() as tmpdir:
        with pytest.raises(ValueError, match="export_type 'database'"):
            _extract_and_restore(
                archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
            )


def test_extract_and_restore_rejects_invalid_manifest_json(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    archive = _make_manifest_archive(tmp_path, b"{not json")

    with tempfile.TemporaryDirectory() as tmpdir:
        with pytest.raises(ValueError, match="not valid JSON"):
            _extract_and_restore(
                archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
            )


def test_extract_and_restore_rejects_non_utf8_manifest(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    archive = _make_manifest_archive(tmp_path, b"\xff\xfe\x00binary")

    with tempfile.TemporaryDirectory() as tmpdir:
        with pytest.raises(ValueError, match="not valid JSON"):
            _extract_and_restore(
                archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
            )


def test_extract_and_restore_rejects_directory_named_like_manifest(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    payload_dir = tmp_path / "payload"
    payload_source = payload_dir / "source_images"
    payload_source.mkdir(parents=True)
    (payload_source / "new.tiff").write_text("new")
    fake_manifest_dir = tmp_path / FILES_EXPORT_MANIFEST_NAME
    fake_manifest_dir.mkdir()
    (fake_manifest_dir / "sneaky.txt").write_text("sneaky")
    archive = str(tmp_path / "dir-manifest.tar.gz")
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(str(fake_manifest_dir), arcname=FILES_EXPORT_MANIFEST_NAME)
        tar.add(str(payload_dir), arcname="data")

    with tempfile.TemporaryDirectory() as tmpdir:
        with pytest.raises(ValueError, match="must be a regular file"):
            _extract_and_restore(
                archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
            )

    assert not (data_dir / FILES_EXPORT_MANIFEST_NAME).exists()
    assert not (source_dir / "new.tiff").exists()


def test_extract_and_restore_rejects_non_integer_format_version(tmp_path) -> None:
    data_dir, tiles_dir, source_dir = _restore_dirs(tmp_path)
    manifest = build_files_export_manifest()
    manifest["format_version"] = "one"
    archive = _make_manifest_archive(tmp_path, manifest)

    with tempfile.TemporaryDirectory() as tmpdir:
        with pytest.raises(ValueError, match="missing or invalid format_version"):
            _extract_and_restore(
                archive, tmpdir, str(data_dir), str(tiles_dir), str(source_dir),
            )


def test_create_tar_file_embeds_manifest(tmp_path) -> None:
    data_dir, tiles_dir, tasks_dir = _make_source_only_tree(tmp_path)
    dest = str(tmp_path / "manifest.tar.gz")

    with (
        patch("app.admin_ops._TASKS_DIR", str(tasks_dir)),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops.shutil.which", return_value=None),
    ):
        mock_settings.tiles_dir = str(tiles_dir)
        _create_tar_file(str(data_dir), dest)

    with tarfile.open(dest, "r:gz") as tar:
        names = tar.getnames()
        assert names[0] == FILES_EXPORT_MANIFEST_NAME
        member = tar.extractfile(FILES_EXPORT_MANIFEST_NAME)
        assert member is not None
        manifest = json.loads(member.read().decode("utf-8"))

    assert manifest["format_version"] == FILES_EXPORT_FORMAT_VERSION
    assert manifest["export_type"] == "filesystem"
    assert "hriv_version" in manifest
    assert "created_at" in manifest


def test_build_files_export_manifest_uses_app_version_env(monkeypatch) -> None:
    monkeypatch.setenv("APP_VERSION", "1.2.3")
    assert build_files_export_manifest()["hriv_version"] == "1.2.3"
    monkeypatch.delenv("APP_VERSION")
    assert build_files_export_manifest()["hriv_version"] == "unknown"


def test_extract_and_restore_empty_archive(tmp_path) -> None:
    archive = str(tmp_path / "empty.tar.gz")
    with tarfile.open(archive, "w:gz"):
        pass

    with tempfile.TemporaryDirectory() as tmpdir:
        with pytest.raises(ValueError, match="empty"):
            _extract_and_restore(
                archive,
                tmpdir,
                str(tmp_path / "data"),
                str(tmp_path / "tiles"),
                str(tmp_path / "sources"),
            )


def test_extract_archive_stream_uses_pigz_when_available(tmp_path, monkeypatch) -> None:
    source_dir = tmp_path / "payload"
    (source_dir / "source_images").mkdir(parents=True)
    (source_dir / "source_images" / "a.txt").write_text("a")
    tar_bytes = _tar_bytes_from_tree(source_dir)

    archive = tmp_path / "archive.tar.gz"
    with tarfile.open(str(archive), "w:gz") as tar:
        tar.add(str(source_dir), arcname="data")

    staging = tmp_path / "staging"
    staging.mkdir()
    fake_proc = _FakeImportPigzProcess(io.BytesIO(tar_bytes))
    monkeypatch.setattr("app.admin_ops.shutil.which", lambda _: "/usr/bin/pigz")
    monkeypatch.setattr("app.admin_ops.subprocess.Popen", lambda *args, **kwargs: fake_proc)

    member_count = _extract_archive_stream(str(archive), staging)

    assert member_count >= 1
    assert (staging / "data" / "source_images" / "a.txt").read_text() == "a"
    assert fake_proc.stdin.getvalue()


def test_extract_archive_stream_falls_back_without_pigz(tmp_path, monkeypatch) -> None:
    source_dir = tmp_path / "payload"
    (source_dir / "source_images").mkdir(parents=True)
    (source_dir / "source_images" / "a.txt").write_text("a")
    archive = tmp_path / "archive.tar.gz"
    with tarfile.open(str(archive), "w:gz") as tar:
        tar.add(str(source_dir), arcname="data")

    staging = tmp_path / "staging"
    staging.mkdir()
    monkeypatch.setattr("app.admin_ops.shutil.which", lambda _: None)

    member_count = _extract_archive_stream(str(archive), staging)

    assert member_count >= 1
    assert (staging / "data" / "source_images" / "a.txt").read_text() == "a"


def test_extract_archive_stream_falls_back_without_pigz_cancelled(
    tmp_path, monkeypatch
) -> None:
    archive = tmp_path / "archive.tar.gz"
    archive.write_bytes(b"placeholder")

    staging = tmp_path / "staging"
    staging.mkdir()
    cancel_event = threading.Event()

    class _FakeTar:
        def __init__(self):
            self._yielded = False

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

        def __iter__(self):
            return self

        def __next__(self):
            if not self._yielded:
                self._yielded = True
                return SimpleNamespace(name="data/source_images/a.txt")
            raise tarfile.ReadError("unexpected end of data")

        def extract(self, member, path, filter=None):
            cancel_event.set()

    monkeypatch.setattr("app.admin_ops.shutil.which", lambda _: None)
    monkeypatch.setattr("app.admin_ops.tarfile.open", lambda *args, **kwargs: _FakeTar())

    with pytest.raises(TaskCancelled):
        _extract_archive_stream(str(archive), staging, cancel_event=cancel_event)
# ── _create_tar_file tests ─────────────────────────────────


class _FakePigzStdin:
    def __init__(self):
        self._buffer = bytearray()
        self.closed = False

    def write(self, data):
        self._buffer.extend(data)
        return len(data)

    def flush(self):
        return None

    def close(self):
        self.closed = True

    def tell(self):
        return len(self._buffer)

    def getvalue(self):
        return bytes(self._buffer)


class _FakePigzProcess:
    def __init__(self, stdout):
        self.stdin = _FakePigzStdin()
        self.stdout = stdout
        self.stderr = io.BytesIO()
        self.returncode = None
        self._terminated = False
        self._killed = False

    def poll(self):
        return self.returncode

    def wait(self, timeout=None):
        if self.returncode is not None:
            return self.returncode
        if self._terminated:
            self.returncode = 1
            return self.returncode
        if self._killed:
            self.returncode = -9
            return self.returncode
        self.stdout.write(gzip.compress(self.stdin.getvalue()))
        self.stdout.flush()
        self.returncode = 0
        return self.returncode

    def terminate(self):
        self._terminated = True

    def kill(self):
        self._killed = True




class _FakeImportPigzProcess:
    def __init__(self, stdout):
        self.stdin = _FakePigzStdin()
        self.stdout = stdout
        self.stderr = io.BytesIO()
        self.returncode = None
        self._terminated = False
        self._killed = False

    def poll(self):
        return self.returncode

    def wait(self, timeout=None):
        if self.returncode is not None:
            return self.returncode
        if self._terminated:
            self.returncode = 1
            return self.returncode
        if self._killed:
            self.returncode = -9
            return self.returncode
        self.returncode = 0
        return self.returncode

    def terminate(self):
        self._terminated = True

    def kill(self):
        self._killed = True


def _tar_bytes_from_tree(path, arcname="data"):
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w") as tar:
        tar.add(str(path), arcname=arcname)
    return buffer.getvalue()
def _make_source_only_tree(tmp_path):
    data_dir = tmp_path / "data"
    source_dir = data_dir / "source_images"
    source_dir.mkdir(parents=True)
    nested_dir = source_dir / "nested"
    nested_dir.mkdir()
    (source_dir / "source.jpg").write_text("data")
    (nested_dir / "nested.txt").write_text("nested")
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    (tiles_dir / "tile.jpg").write_text("derived")
    tasks_dir = data_dir / "admin_tasks"
    tasks_dir.mkdir()
    (tasks_dir / "old.tar.gz").write_text("old")
    return data_dir, tiles_dir, tasks_dir


def _normalize_archive_names(names):
    return {name.rstrip("/") for name in names}


def _assert_source_only_archive(path):
    with tarfile.open(path, "r:gz") as tar:
        names = tar.getnames()
    normalized = _normalize_archive_names(names)
    assert "data" in normalized
    assert "data/source_images" in normalized
    assert "data/source_images/nested" in normalized
    assert "data/source_images/source.jpg" in normalized
    assert "data/source_images/nested/nested.txt" in normalized
    assert not any("tiles" in name for name in normalized)
    assert not any("admin_tasks" in name for name in normalized)


def _assert_callback_matches_archive(entries, path):
    with tarfile.open(path, "r:gz") as tar:
        names = tar.getnames()
    assert _normalize_archive_names(name for name, _size in entries) == _normalize_archive_names(names)


def test_create_tar_file_on_entry_reports_members(tmp_path) -> None:
    """on_entry callback receives every archive member name."""
    data_dir = tmp_path / "data"
    source = data_dir / "source_images"
    source.mkdir(parents=True)
    tiles = data_dir / "tiles"
    tiles.mkdir()
    tasks = data_dir / "admin_tasks"
    tasks.mkdir()
    (source / "a.jpg").write_text("a")
    (tiles / "tile.jpg").write_text("tile")
    (tasks / "old.json").write_text("stale")

    dest = str(tmp_path / "out.tar.gz")
    entries: list[tuple[str, int]] = []

    with patch("app.admin_ops._TASKS_DIR", str(tasks)):
        _create_tar_file(
            str(data_dir), dest,
            on_entry=lambda name, size: entries.append((name, size)),
        )

    names = [n for n, _ in entries]
    assert any("source_images" in n and n.endswith("a.jpg") for n in names)
    assert not any("/tiles/" in n or n.endswith("tiles/") for n in names)
    assert not any("admin_tasks" in n for n in names)
    # Directory entries should end with /
    assert any(n.endswith("/") for n in names)
    # File entries report their size; directory entries report 0.
    file_sizes = {n: s for n, s in entries if not n.endswith("/")}
    assert file_sizes and all(s >= 1 for s in file_sizes.values())
    dir_sizes = [s for n, s in entries if n.endswith("/")]
    assert dir_sizes and all(s == 0 for s in dir_sizes)


def test_create_tar_file_excludes_admin_tasks_and_tiles(tmp_path) -> None:
    """admin_tasks and generated tiles must be excluded from the archive."""
    data_dir = tmp_path / "data"
    source = data_dir / "source_images"
    source.mkdir(parents=True)
    tiles = data_dir / "tiles"
    tiles.mkdir()
    (tiles / "tile.jpg").write_text("tile")
    (source / "src.tiff").write_text("source")
    tasks = data_dir / "admin_tasks"
    tasks.mkdir()
    (tasks / "old.json").write_text("stale")

    dest = str(tmp_path / "out.tar.gz")
    entries: list[str] = []

    with patch("app.admin_ops._TASKS_DIR", str(tasks)):
        _create_tar_file(
            str(data_dir), dest,
            on_entry=lambda name, _size: entries.append(name),
        )

    assert not any("admin_tasks" in e for e in entries)
    assert not any("/tiles/" in e or e.endswith("tiles/") for e in entries)
    with tarfile.open(dest, "r:gz") as tar:
        assert not any("admin_tasks" in m for m in tar.getnames())
        assert not any("/tiles/" in m or m.endswith("tiles") for m in tar.getnames())


def test_create_tar_file_uses_pigz_when_available(tmp_path) -> None:
    data_dir, tiles_dir, tasks_dir = _make_source_only_tree(tmp_path)
    dest = str(tmp_path / "pigz.tar.gz")
    entries: list[tuple[str, int]] = []
    processes: list[_FakePigzProcess] = []

    def _fake_popen(*_args, **kwargs):
        proc = _FakePigzProcess(kwargs["stdout"])
        processes.append(proc)
        return proc

    with (
        patch("app.admin_ops._TASKS_DIR", str(tasks_dir)),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops.shutil.which", return_value="/usr/bin/pigz"),
        patch("app.admin_ops.subprocess.Popen", side_effect=_fake_popen) as mock_popen,
    ):
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.export_pigz_threads = 2
        _create_tar_file(
            str(data_dir), dest,
            on_entry=lambda name, size: entries.append((name, size)),
        )

    mock_popen.assert_called_once()
    assert mock_popen.call_args.args[0] == ["/usr/bin/pigz", "-c", "-p", "2"]
    assert processes and processes[0].returncode == 0
    assert os.path.exists(dest)
    _assert_source_only_archive(dest)
    _assert_callback_matches_archive(entries, dest)


def test_create_tar_file_omits_pigz_thread_cap_when_zero(tmp_path) -> None:
    data_dir, tiles_dir, tasks_dir = _make_source_only_tree(tmp_path)
    dest = str(tmp_path / "pigz-zero.tar.gz")

    def _fake_popen(*_args, **kwargs):
        return _FakePigzProcess(kwargs["stdout"])

    with (
        patch("app.admin_ops._TASKS_DIR", str(tasks_dir)),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops.shutil.which", return_value="/usr/bin/pigz"),
        patch("app.admin_ops.subprocess.Popen", side_effect=_fake_popen) as mock_popen,
    ):
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.export_pigz_threads = 0
        _create_tar_file(str(data_dir), dest)

    mock_popen.assert_called_once()
    assert mock_popen.call_args.args[0] == ["/usr/bin/pigz", "-c"]
    assert os.path.exists(dest)


def test_create_tar_file_falls_back_without_pigz(tmp_path) -> None:
    data_dir, tiles_dir, tasks_dir = _make_source_only_tree(tmp_path)
    dest = str(tmp_path / "fallback.tar.gz")
    entries: list[tuple[str, int]] = []

    with (
        patch("app.admin_ops._TASKS_DIR", str(tasks_dir)),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops.shutil.which", return_value=None),
        patch("app.admin_ops.subprocess.Popen") as mock_popen,
    ):
        mock_settings.tiles_dir = str(tiles_dir)
        _create_tar_file(
            str(data_dir), dest,
            on_entry=lambda name, size: entries.append((name, size)),
        )

    mock_popen.assert_not_called()
    assert os.path.exists(dest)
    _assert_source_only_archive(dest)
    _assert_callback_matches_archive(entries, dest)


def test_create_tar_file_cleans_up_when_popen_fails(tmp_path) -> None:
    data_dir, tiles_dir, tasks_dir = _make_source_only_tree(tmp_path)
    dest = str(tmp_path / "broken.tar.gz")
    real_open = builtins.open

    class _TrackedFile:
        def __init__(self, wrapped):
            self._wrapped = wrapped
            self.closed_called = False

        def close(self):
            self.closed_called = True
            return self._wrapped.close()

        def __getattr__(self, name):
            return getattr(self._wrapped, name)

    tracked_files = []

    def _open(path, mode="r", *args, **kwargs):
        fh = real_open(path, mode, *args, **kwargs)
        if path == dest and mode == "wb":
            tracked = _TrackedFile(fh)
            tracked_files.append(tracked)
            return tracked
        return fh

    with (
        patch("app.admin_ops._TASKS_DIR", str(tasks_dir)),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops.shutil.which", return_value="/usr/bin/pigz"),
        patch("app.admin_ops.subprocess.Popen", side_effect=OSError("pigz missing")),
        patch("builtins.open", side_effect=_open),
    ):
        mock_settings.tiles_dir = str(tiles_dir)
        with pytest.raises(OSError):
            _create_tar_file(str(data_dir), dest)

    assert not os.path.exists(dest)
    assert tracked_files and tracked_files[0].closed_called


def test_create_tar_file_cancel_event_aborts(tmp_path) -> None:
    """Setting cancel_event stops archiving promptly."""
    data_dir = tmp_path / "data"
    sub = data_dir / "many"
    sub.mkdir(parents=True)
    for i in range(20):
        (sub / f"f{i}.txt").write_text(str(i))

    dest = str(tmp_path / "out.tar.gz")
    cancel = threading.Event()
    entries: list[str] = []

    def _on_entry(name: str, _size: int) -> None:
        entries.append(name)
        if len(entries) >= 3:
            cancel.set()

    with patch("app.admin_ops._TASKS_DIR", str(data_dir / "admin_tasks")):
        with pytest.raises(TaskCancelled):
            _create_tar_file(
                str(data_dir), dest,
                cancel_event=cancel, on_entry=_on_entry,
            )

    # Should have stopped well before processing all 20 files
    assert len(entries) < 20


# ── _update_task tests ─────────────────────────────────────


async def test_update_task_status() -> None:
    session = AsyncMock()
    task = SimpleNamespace(status="pending", progress=0, log="", result_filename=None, result_path=None, error_message=None)

    await _update_task(session, task, status="running", progress=10, log_line="Starting")

    assert task.status == "running"
    assert task.progress == 10
    assert "Starting\n" in task.log
    session.commit.assert_awaited_once()


async def test_update_task_appends_log() -> None:
    session = AsyncMock()
    task = SimpleNamespace(status="running", progress=0, log="line1\n", result_filename=None, result_path=None, error_message=None)

    await _update_task(session, task, log_line="line2")

    assert task.log == "line1\nline2\n"


async def test_update_task_sets_result() -> None:
    session = AsyncMock()
    task = SimpleNamespace(status="running", progress=0, log="", result_filename=None, result_path=None, error_message=None)

    await _update_task(
        session, task,
        status="completed",
        result_filename="export.json",
        result_path="/tmp/export.json",
    )

    assert task.status == "completed"
    assert task.result_filename == "export.json"
    assert task.result_path == "/tmp/export.json"


async def test_update_task_check_cancelled_raises() -> None:
    session = AsyncMock()
    task = SimpleNamespace(
        status="cancelling", progress=50, log="",
        result_filename=None, result_path=None, error_message=None,
    )
    session.refresh = AsyncMock()

    with pytest.raises(TaskCancelled):
        await _update_task(
            session, task,
            log_line="next step",
            check_cancelled=True,
        )


async def test_update_task_check_cancelled_passes_when_running() -> None:
    session = AsyncMock()
    task = SimpleNamespace(
        status="running", progress=50, log="",
        result_filename=None, result_path=None, error_message=None,
    )
    session.refresh = AsyncMock()

    await _update_task(
        session, task,
        log_line="next step",
        progress=60,
        check_cancelled=True,
    )

    assert task.progress == 60
    assert "next step" in task.log


async def test_reconcile_stale_tasks_marks_stale_as_failed() -> None:
    """Stale in-flight tasks are updated to ``failed`` and ids are returned."""
    session = AsyncMock()
    exec_result = MagicMock()
    exec_result.all = MagicMock(return_value=[(2,), (5,)])
    session.execute = AsyncMock(return_value=exec_result)
    session.commit = AsyncMock()

    count = await reconcile_stale_tasks(session, stale_after_seconds=900)

    assert count == 2
    # The reconciler must issue an UPDATE and commit the transaction.
    assert session.execute.await_count == 1
    stmt = session.execute.await_args.args[0]
    compiled = str(stmt.compile(compile_kwargs={"literal_binds": True}))
    assert "UPDATE admin_tasks" in compiled
    assert "status='failed'" in compiled.replace(" ", "")
    assert "'pending'" in compiled and "'running'" in compiled and "'cancelling'" in compiled
    session.commit.assert_awaited_once()


async def test_reconcile_stale_tasks_no_stale_returns_zero() -> None:
    """When no tasks are stale the reconciler is a no-op counter-wise."""
    session = AsyncMock()
    exec_result = MagicMock()
    exec_result.all = MagicMock(return_value=[])
    session.execute = AsyncMock(return_value=exec_result)
    session.commit = AsyncMock()

    count = await reconcile_stale_tasks(session, stale_after_seconds=900)

    assert count == 0
    session.commit.assert_awaited_once()


async def test_poll_task_heartbeat_heartbeats_until_cancellation() -> None:
    """Task liveness heartbeat uses its own session and active status."""
    session = AsyncMock()
    result = MagicMock()
    result.scalar_one_or_none = MagicMock(
        side_effect=["running", "cancelling"],
    )
    session.execute = AsyncMock(return_value=result)
    session.commit = AsyncMock()
    factory = MagicMock()
    factory.return_value.__aenter__ = AsyncMock(return_value=session)
    factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch("app.admin_ops.asyncio.sleep", new=AsyncMock()),
    ):
        await admin_ops._poll_task_heartbeat(17)

    assert session.execute.await_count == 2
    stmt = session.execute.await_args.args[0]
    compiled = str(stmt.compile(compile_kwargs={"literal_binds": True}))
    assert "UPDATE admin_tasks" in compiled
    assert "admin_tasks.id = 17" in compiled
    assert "admin_tasks.status IN" in compiled
    assert "updated_at=now()" in compiled.replace(" ", "")
    assert session.commit.await_count == 2


async def test_run_with_task_heartbeat_prefers_completed_operation() -> None:
    """A completed operation wins a simultaneous cancellation poll."""
    operation = AsyncMock()
    poll = AsyncMock()

    async def complete_both(tasks, **_kwargs):
        await asyncio.gather(*tasks)
        return set(tasks), set()

    with (
        patch("app.admin_ops._poll_task_heartbeat", poll),
        patch("app.admin_ops.asyncio.wait", side_effect=complete_both),
    ):
        await admin_ops._run_with_task_heartbeat(17, operation())

    operation.assert_awaited_once()
    poll.assert_awaited_once_with(17)


async def test_run_with_task_heartbeat_returns_operation_result() -> None:
    """The shared heartbeat wrapper returns the operation's result."""
    operation = AsyncMock(return_value="sha256-digest")

    async def never(task_id: int) -> None:
        await asyncio.Event().wait()

    poll = AsyncMock(side_effect=never)
    with patch("app.admin_ops._poll_task_heartbeat", new=poll):
        result = await admin_ops._run_with_task_heartbeat(17, operation())

    assert result == "sha256-digest"
    operation.assert_awaited_once()
    poll.assert_called_once_with(17)


async def test_update_task_check_cancelled_also_raises_on_cancelled_status() -> None:
    """A status of ``cancelled`` (force-cancel) also aborts a live runner.

    This guards against the race where an admin force-cancels a stuck
    task while its original runner is somehow still alive: on the next
    checkpoint the runner sees the terminal status and exits cleanly
    rather than overwriting it.
    """
    session = AsyncMock()
    task = SimpleNamespace(
        status="cancelled", progress=50, log="",
        result_filename=None, result_path=None, error_message=None,
    )
    session.refresh = AsyncMock()

    with pytest.raises(TaskCancelled):
        await _update_task(
            session, task,
            log_line="next step",
            check_cancelled=True,
        )


# ── run_db_export tests ────────────────────────────────────


async def test_run_db_export_task_not_found() -> None:
    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=None)
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with patch("app.admin_ops.get_async_session", return_value=mock_session_factory):
        await run_db_export(999)

    # Should not raise — just logs and returns


@pytest.mark.parametrize("slots_enabled", [False, True])
async def test_run_db_export_success(tmp_path, monkeypatch, slots_enabled) -> None:
    monkeypatch.setattr(settings, "markers_enabled", slots_enabled)
    now = datetime.now(timezone.utc)
    task = SimpleNamespace(
        id=1, task_type="db_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    programs = [
        SimpleNamespace(
            id=1, name="CS", oidc_group=None,
            created_at=now, updated_at=now,
        ),
        SimpleNamespace(
            id=2, name="Biology", oidc_group=None,
            created_at=now, updated_at=now,
        ),
    ]
    categories = []
    images = [
        SimpleNamespace(
            id=9_400_000,
            name="TRF-Image-00000",
            thumb="/api/tiles/9300000/thumbnail.jpeg",
            tile_sources="/api/tiles/9300000/image.dzi",
            category_id=None,
            home_collection_id=None,
            copyright=None,
            description=None,
            instructor_note=None,
            active=True,
            sort_order=0,
            metadata_={"rebuild_fixture": True},
            deleted_at=None,
            deleted_by_user_id=None,
            deleted_from_label=None,
            deleted_from_home_collection_id=None,
            created_at=now,
            updated_at=now,
        ),
        SimpleNamespace(
            id=9_400_005,
            name="TRF-study",
            thumb="/api/tiles/812/thumbnail.jpeg",
            tile_sources="/api/tiles/812/image.dzi",
            category_id=None,
            home_collection_id=None,
            copyright=None,
            description=None,
            instructor_note=None,
            active=True,
            sort_order=1,
            metadata_={},
            deleted_at=None,
            deleted_by_user_id=None,
            deleted_from_label=None,
            deleted_from_home_collection_id=None,
            created_at=now,
            updated_at=now,
        ),
    ]
    users = [SimpleNamespace(
        id=1, name="Admin", email="admin@test.com", password_hash="hash",
        oidc_subject=None, role="admin", active=False, programs=[], last_access=None,
        metadata_={}, created_at=now, updated_at=now,
    )]
    source_images = [
        SimpleNamespace(
            id=1,
            original_filename="o.tiff",
            stored_path="/s",
            status="completed",
            progress=100,
            error_message=None,
            name="src",
            category_id=None,
            copyright=None,
            description=None,
            instructor_note=None,
            active=True,
            image_id=None,
            uploaded_by=1,
            file_size=1024,
            source_checksum=None,
            tile_settings_hash=None,
            tiles_generated_at=None,
            created_at=now,
            updated_at=now,
        ),
        SimpleNamespace(
            id=9_300_000,
            original_filename="TRF-00000.tif",
            stored_path="/data/source_images/rebuild-fixture/TRF-00000.tif",
            status="completed",
            progress=100,
            error_message=None,
            name="TRF-Image-00000",
            category_id=None,
            copyright=None,
            description=None,
            instructor_note=None,
            active=True,
            image_id=9_400_000,
            uploaded_by=None,
            file_size=1024,
            source_checksum="fixture",
            tile_settings_hash="fixture",
            tiles_generated_at=None,
            created_at=now,
            updated_at=now,
        ),
        SimpleNamespace(
            id=812,
            original_filename="TRF-study.tif",
            stored_path="/data/source_images/TRF-study.tif",
            status="completed",
            progress=100,
            error_message=None,
            name="TRF-study",
            category_id=None,
            copyright=None,
            description=None,
            instructor_note=None,
            active=True,
            image_id=9_400_005,
            uploaded_by=1,
            file_size=2048,
            source_checksum="real",
            tile_settings_hash="real",
            tiles_generated_at=now,
            created_at=now,
            updated_at=now,
        ),
    ]
    next(i for i in images if i.id == 9_400_005).instructor_note = "staff only"
    next(s for s in source_images if s.id == 812).instructor_note = "src staff only"
    next(i for i in images if i.id == 9_400_005).description = "public text"
    next(s for s in source_images if s.id == 812).description = "src public text"
    # Recycle bin (epic #2084): a deleted image round-trips as deleted.
    deleted_image = next(i for i in images if i.id == 9_400_005)
    deleted_image.deleted_at = now
    deleted_image.deleted_by_user_id = 1
    deleted_image.deleted_from_label = "root / child"
    # Collection homes (epic #2091): a homed image round-trips with its home;
    # a binned homed image also round-trips the tombstone (#2096).
    deleted_image.home_collection_id = 42
    deleted_image.deleted_from_home_collection_id = 7
    announcements = [
        SimpleNamespace(
            id=1,
            title="Release 1",
            message="Body text",
            kind="release",
            author_id=None,
            audience="staff",
            publish_at=now,
            expires_at=None,
            notified_at=now,
            pinned=False,
            banner=False,
            programs=[SimpleNamespace(id=2)],
            groups=[],
            created_at=now,
            updated_at=now,
        )
    ]
    announcement_reactions = [
        SimpleNamespace(id=1, announcement_id=1, user_id=1, emoji="rocket", created_at=now)
    ]
    content_media = [
        SimpleNamespace(
            id=1,
            stored_name="abc.png",
            original_name="shot.png",
            content_type="image/png",
            size_bytes=1234,
            uploader_id=1,
            created_at=now,
        )
    ]

    groups = []
    collections = [
        SimpleNamespace(
            id=1,
            name="Compare",
            description=None,
            type="synchronized",
            visibility="restricted",
            hidden=True,
            user_id=1,
            owner_program_id=None,
            category_id=2,
            sort_order=1,
            cover_image_id=9_400_005,
            cover_blank=False,
            viewport_state={"offsets": []},
            version=2,
            owners=[SimpleNamespace(id=1), SimpleNamespace(id=2)],
            # 9_400_000 is a rebuild-fixture image (not exported) → dropped.
            image_links=[
                SimpleNamespace(image_id=9_400_005, sort_order=0, viewport_state={"x": .5, "y": .3, "zoom": 2}, thumb="/api/tiles/42/collection_slots/8.jpg", label="saved"),
                SimpleNamespace(image_id=9_400_000, sort_order=1),
            ],
            programs=[SimpleNamespace(id=2)],
            groups=[],
            created_at=now,
            updated_at=now,
        )
    ]
    measurement_findings = [
        SimpleNamespace(
            id=3,
            image_id=9_400_005,
            status="approved",
            source="rbc",
            proposed_scale=7.3,
            proposed_unit="um",
            objective="40",
            confidence=0.8,
            evidence={"rbc_diameter_px": 54.8},
            params={"sensitivity": 0.9, "min_cell_size": 5.0,
                    "exclude_nuclei": True, "advanced": None},
            detector_version="rbc-1",
            approved_scale=7.3,
            approved_unit="um",
            approved_objective="40",
            reviewed_by=1,
            reviewed_at=now,
            created_at=now,
            updated_at=now,
        ),
        # Review of a rebuild-fixture image (not exported) → dropped.
        SimpleNamespace(id=4, image_id=9_400_000),
    ]
    call_count = 0

    async def mock_execute(stmt):
        nonlocal call_count
        call_count += 1
        result = MagicMock()
        data_map = {
            1: programs, 2: groups, 3: categories, 4: images,
            5: users, 6: source_images, 7: collections, 8: announcements,
            9: measurement_findings, 10: announcement_reactions, 11: content_media,
        }
        result.scalars.return_value.all.return_value = data_map.get(call_count, [])
        result.mappings.return_value.all.return_value = []
        return result

    # Status/progress and table reads use separate sessions; keep them apart so
    # a read on the status session (or a commit on the snapshot) fails here.
    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.execute = AsyncMock(side_effect=AssertionError("read on status session"))
    mock_session.commit = AsyncMock()
    snapshot_session = AsyncMock()
    snapshot_session.execute = AsyncMock(side_effect=mock_execute)
    snapshot_session.commit = AsyncMock(side_effect=AssertionError("commit on snapshot"))
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(
        side_effect=[mock_session, snapshot_session]
    )
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
        patch(
            "app.admin_ops._acquire_fixture_archive_lock_for_task",
            AsyncMock(return_value=MagicMock()),
        ),
        patch(
            "app.admin_ops.release_rebuild_fixture_archive_lock",
            new_callable=AsyncMock,
        ),
    ):
        await run_db_export(1)

    assert task.status == "completed"
    assert task.progress == 100
    assert task.result_filename is not None
    assert task.result_filename.endswith(".json")
    assert "Export complete" in task.log
    snapshot_session.connection.assert_awaited_once_with(
        execution_options={"isolation_level": "REPEATABLE READ"}
    )

    # Verify PII/credential fields are excluded from the export
    export_path = os.path.join(tasks_dir, task.result_filename)
    with open(export_path) as f:
        dump = json.load(f)
    assert all(name in dump for name in ("boards", "markers", "board_owners", "board_programs", "board_groups", "marker_owners", "board_markers"))
    for user_entry in dump["users"]:
        assert "oidc_subject" not in user_entry, "oidc_subject is PII and must not appear in exports"
        assert "password_hash" not in user_entry, "password_hash must not appear in exports"
    # Ensure non-sensitive fields are still present
    assert dump["users"][0]["email"] == "admin@test.com"
    assert dump["users"][0]["role"] == "admin"
    assert dump["users"][0]["active"] is False
    # Programs survive the export round-trip.
    by_id = {p["id"]: p for p in dump["programs"]}
    assert set(by_id) == {1, 2}
    assert "parent_program_id" not in by_id[1]
    assert [image["id"] for image in dump["images"]] == [9_400_005]
    assert [source["id"] for source in dump["source_images"]] == [1, 812]
    assert dump["images"][0]["instructor_note"] == "staff only"
    assert dump["images"][0]["deleted_at"] == now.isoformat()
    assert dump["images"][0]["deleted_by_user_id"] == 1
    assert dump["images"][0]["deleted_from_label"] == "root / child"
    assert dump["images"][0]["home_collection_id"] == 42
    assert dump["images"][0]["deleted_from_home_collection_id"] == 7
    assert [s["instructor_note"] for s in dump["source_images"]] == [None, "src staff only"]
    assert dump["images"][0]["description"] == "public text"
    assert [s["description"] for s in dump["source_images"]] == [None, "src public text"]
    assert all("note" not in row for row in dump["images"] + dump["source_images"])
    assert dump["source_images"][0]["uploaded_by"] == 1
    assert dump["collections"] == [
        {
            "id": 1,
            "name": "Compare",
            "description": None,
            "type": "synchronized",
            "visibility": "restricted",
            "hidden": True,
            "user_id": 1,
            "owner_program_id": None,
            "category_id": 2,
            "sort_order": 1,
            "viewport_state": {"offsets": []},
            "version": 2,
            "owner_ids": [1, 2],
            "image_ids": [9_400_005],
            "slots": [{"image_id": 9_400_005, "viewport_state": {"x": .5, "y": .3, "zoom": 2}, "thumb": "/api/tiles/42/collection_slots/8.jpg", "label": "saved"}],
            "cover_image_id": 9_400_005,
            "cover_blank": False,
            "program_ids": [2],
            "group_ids": [],
            "created_at": now.isoformat(),
            "updated_at": now.isoformat(),
        }
    ]
    assert "1 collections" in task.log
    assert dump["measurement_findings"] == [
        {
            "id": 3,
            "image_id": 9_400_005,
            "status": "approved",
            "source": "rbc",
            "proposed_scale": 7.3,
            "proposed_unit": "um",
            "objective": "40",
            "confidence": 0.8,
            "evidence": {"rbc_diameter_px": 54.8},
            "params": {"sensitivity": 0.9, "min_cell_size": 5.0,
                       "exclude_nuclei": True, "advanced": None},
            "detector_version": "rbc-1",
            "approved_scale": 7.3,
            "approved_unit": "um",
            "approved_objective": "40",
            "reviewed_by": 1,
            "reviewed_at": now.isoformat(),
            "created_at": now.isoformat(),
            "updated_at": now.isoformat(),
        }
    ]
    assert "changelog_entries" not in dump
    assert "announcement" not in dump
    assert dump["announcements"] == [
        {
            "id": 1,
            "title": "Release 1",
            "message": "Body text",
            "kind": "release",
            "author_id": None,
            "audience": "staff",
            "publish_at": now.isoformat(),
            "expires_at": None,
            "notified_at": now.isoformat(),
            "pinned": False,
            "banner": False,
            "program_ids": [2],
            "group_ids": [],
            "created_at": now.isoformat(),
            "updated_at": now.isoformat(),
        }
    ]
    assert dump["announcement_reactions"] == [
        {
            "id": 1,
            "announcement_id": 1,
            "user_id": 1,
            "emoji": "rocket",
            "created_at": now.isoformat(),
        }
    ]
    assert dump["content_media"][0]["stored_name"] == "abc.png"


# ── run_db_import tests ────────────────────────────────────


async def test_run_db_import_task_not_found() -> None:
    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=None)
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with patch("app.admin_ops.get_async_session", return_value=mock_session_factory):
        await run_db_import(999)


async def test_run_db_import_invalid_json(tmp_path) -> None:
    input_file = tmp_path / "bad.json"
    input_file.write_text("not json")

    task = SimpleNamespace(
        id=1, task_type="db_import", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=str(input_file),
        error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session.rollback = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with patch("app.admin_ops.get_async_session", return_value=mock_session_factory):
        await run_db_import(1)

    assert task.status == "failed"
    assert task.error_message is not None


async def test_run_db_import_missing_keys(tmp_path) -> None:
    input_file = tmp_path / "partial.json"
    input_file.write_text(json.dumps({"categories": [], "images": []}))

    task = SimpleNamespace(
        id=1, task_type="db_import", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=str(input_file),
        error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session.rollback = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with patch("app.admin_ops.get_async_session", return_value=mock_session_factory):
        await run_db_import(1)

    assert task.status == "failed"
    assert "users" in (task.error_message or "")


def _make_import_task(input_path: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=1,
        task_type="db_import",
        status="pending",
        progress=0,
        log="",
        result_filename=None,
        result_path=None,
        input_path=input_path,
        error_message=None,
    )


def _make_import_session(task: SimpleNamespace | None) -> tuple[AsyncMock, MagicMock]:
    """Build a mock session + session-factory pair for run_db_import.

    The same session instance is returned for both ``status_session`` and
    ``data_session`` because ``MagicMock.return_value`` is cached — any
    ``add``/``flush``/``commit``/``rollback`` call made by the importer can
    therefore be asserted against a single object.

    ``execute`` returns a :class:`MagicMock` whose ``scalars().all()`` is
    an empty list so the image→program lookup path inside the importer
    resolves to an empty program set.  Individual tests can override this
    via ``mock_session.execute.side_effect``.
    """
    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.refresh = AsyncMock()
    mock_session.flush = AsyncMock()
    mock_session.commit = AsyncMock()
    mock_session.rollback = AsyncMock()

    exec_result = MagicMock()
    exec_result.scalars.return_value.all.return_value = []
    mock_session.execute = AsyncMock(return_value=exec_result)

    # add() is not awaited in the importer — use a sync MagicMock so it
    # records calls without returning a coroutine.
    mock_session.add = MagicMock()

    factory = MagicMock()
    factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    factory.return_value.__aexit__ = AsyncMock(return_value=False)
    return mock_session, factory


def _full_dump() -> dict:
    return {
        "programs": [
            {"id": 2, "name": "P2"},
            {"id": 1, "name": "P1"},
        ],
        "users": [
            {
                "id": 1,
                "name": "Alice",
                "email": "alice@example.com",
                "password_hash": "local-hash",
                "role": "admin",
                "program_id": 1,
                "last_access": "2025-01-01T00:00:00+00:00",
            },
            {
                "id": 2,
                "name": "Bob",
                "email": "bob@example.com",
                "password_hash": "hashed",
                "oidc_subject": "sub-2",
                "active": False,
            },
        ],
        "categories": [
            # Intentionally out-of-order: child appears before parent.
            {"id": 3, "label": "grandchild", "parent_id": 2},
            {"id": 2, "label": "child", "parent_id": 1},
            {"id": 1, "label": "root", "parent_id": None, "sort_order": 0},
        ],
        "images": [
            {
                "id": 1,
                "name": "img1",
                "thumb": "/t",
                "tile_sources": "/ts",
                "category_id": 1,
                "active": True,
                "program_ids": [1, 2],
            },
            {
                # Uses legacy keys (`label`, `origin`) to cover the
                # fallback branches.
                "id": 2,
                "label": "img2",
                "thumb": "/t2",
                "tile_sources": "/ts2",
                "origin": "somewhere",
            },
        ],
        "source_images": [
            {
                "id": 1,
                "original_filename": "o.tiff",
                "stored_path": "/s",
                "status": "completed",
                "progress": 100,
                "image_id": 1,
                "uploaded_by": 1,
            }
        ],
        "collections": [
            {
                "id": 7,
                "name": "Seq",
                "type": "sequence",
                "visibility": "public",
                "hidden": True,
                "user_id": 1,
                "owner_ids": [1, 2],
                "category_id": 2,
                "sort_order": 4,
                "image_ids": [2, 1],
                "cover_image_id": 2,
                "cover_blank": False,
                "program_ids": [1],
                "group_ids": [],
                "viewport_state": {},
                "version": 3,
            },
            {
                # Orphaned (program deleted) — both owner columns NULL.
                "id": 8,
                "name": "Orphan",
                "type": "synchronized",
                "image_ids": [],
                # A pinned cover that is not an imported member is dropped;
                # the blank flag survives independently of members.
                "cover_image_id": 99,
                "cover_blank": True,
            },
            {
                # Legacy dump shape: user_id only → backfills one owner row.
                "id": 9,
                "name": "Legacy",
                "type": "sequence",
                "user_id": 2,
                "image_ids": [],
            },
        ],
        "measurement_findings": [
            {
                "id": 3,
                "image_id": 1,
                "status": "pending",
                "source": "rbc",
                "proposed_scale": 7.3,
                "confidence": 0.8,
                "params": {"sensitivity": 0.9},
                "detector_version": "rbc-1",
                "created_at": "2025-01-02T00:00:00+00:00",
            },
            # Pre-0045 dump shape: no params key → imports as NULL.
            # (Different image: pending findings are unique per image.)
            {
                "id": 4,
                "image_id": 2,
                "status": "pending",
                "source": "rbc",
                "proposed_scale": 4.0,
                "confidence": 0.5,
                "detector_version": "rbc-1",
                "created_at": "2025-01-02T00:00:00+00:00",
            },
        ],
        "changelog_entries": [
            {
                "id": 1,
                "title": "Release 1",
                "body": "Body text",
                "published_at": "2025-01-02T00:00:00+00:00",
                "created_at": "2025-01-02T00:00:00+00:00",
                "updated_at": "2025-01-03T00:00:00+00:00",
            }
        ],
        "announcement": {"message": "hello", "enabled": True},
    }


@pytest.mark.parametrize("slots_enabled, slot_dump", [(False, False), (True, False), (False, True), (True, True)])
async def test_run_db_import_happy_path(tmp_path, monkeypatch, slots_enabled, slot_dump) -> None:
    """Full import drives all flush/commit calls and marks the task completed."""
    monkeypatch.setattr(settings, "markers_enabled", slots_enabled)
    input_file = tmp_path / "dump.json"
    dump = _full_dump()
    if slot_dump:
        dump["collections"][0]["slots"] = [
            {"image_id": image_id, "viewport_state": {"x": .5, "y": .3, "zoom": 2},
             "thumb": f"/api/tiles/42/collection_slots/{position + 8}.jpg", "label": f"slot-{position}"}
            for position, image_id in enumerate([2, 1])
        ]
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))

    mock_session, factory = _make_import_session(task)
    # The owner-rows rebuild selects User rows — answer with the imported
    # users; every other SELECT resolves to an empty set (#1531).
    imported = {
        u["id"]: User(
            id=u["id"],
            name=u["name"],
            email=u["email"],
            role=u.get("role", "student"),
        )
        for u in _full_dump()["users"]
    }

    async def _exec(stmt, *_args, **_kwargs):
        result = MagicMock()
        entity = getattr(stmt, "column_descriptions", [{}])[0].get("entity")
        rows = []
        if entity is User:
            # Honour the ``id IN (...)`` bound values so each collection's
            # owner_ids resolves to exactly its own owners.
            wanted: set = set()
            for value in stmt.compile().params.values():
                if isinstance(value, (list, tuple)):
                    wanted.update(value)
            rows = [u for u in imported.values() if u.id in wanted]
        result.scalars.return_value.all.return_value = rows
        return result

    mock_session.execute = AsyncMock(side_effect=_exec)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "completed"
    assert task.progress == 100
    assert "Imported" in (task.log or "")
    # Exactly one atomic data-session commit + a handful of status commits.
    assert mock_session.commit.await_count >= 2
    add_calls = [c.args[0] for c in mock_session.add.call_args_list]
    releases = [obj for obj in add_calls if type(obj).__name__ == "Announcement"]
    assert [(a.id, a.kind, a.audience, a.title, a.message) for a in releases] == [
        (1, "release", "staff", "Release 1", "Body text"),
        (2, "notice", "everyone", None, "hello"),
    ]
    assert releases[1].banner is True
    findings = [obj for obj in add_calls if type(obj).__name__ == "MeasurementFinding"]
    assert [
        (f.id, f.image_id, f.status, f.proposed_unit, f.params)
        for f in findings
    ] == [
        (3, 1, "pending", "um", {"sensitivity": 0.9}),
        (4, 2, "pending", "um", None),
    ]
    imported_users = [obj for obj in add_calls if type(obj).__name__ == "User"]
    assert len(imported_users) == 2
    by_email = {u.email: u for u in imported_users}
    assert by_email["alice@example.com"].active is True
    assert by_email["alice@example.com"].password_hash == "local-hash"
    assert by_email["bob@example.com"].active is False
    assert by_email["bob@example.com"].oidc_subject == "sub-2"
    assert by_email["bob@example.com"].password_hash is None
    assert by_email["bob@example.com"].invite_nonce is None
    imported_sources = [obj for obj in add_calls if type(obj).__name__ == "SourceImage"]
    assert len(imported_sources) == 1
    assert imported_sources[0].uploaded_by == 1
    # _full_dump predates the recycle bin (epic #2084): its images carry none
    # of the deleted_* keys and must import as not deleted.
    imported_images = [obj for obj in add_calls if type(obj).__name__ == "Image"]
    assert len(imported_images) == 2
    for imported_image in imported_images:
        assert imported_image.deleted_at is None
        assert imported_image.deleted_by_user_id is None
        assert imported_image.deleted_from_label is None
    imported_collections = {
        obj.id: obj for obj in add_calls if type(obj).__name__ == "Collection"
    }
    assert set(imported_collections) == {7, 8, 9}
    seq = imported_collections[7]
    assert seq.type == "sequence" and seq.visibility == "public"
    # Curatorial hide round-trips (#1559) — export carries `hidden`.
    assert seq.hidden is True
    assert seq.user_id == 1 and seq.version == 3
    assert seq.category_id == 2 and seq.sort_order == 4
    assert [(l.image_id, l.sort_order) for l in seq.image_links] == [(2, 0), (1, 1)]
    if slot_dump:
        assert [link.label for link in seq.image_links] == ["slot-0", "slot-1"]
        assert seq.image_links[0].viewport_state == {"x": .5, "y": .3, "zoom": 2}
        assert seq.image_links[0].thumb == "/api/tiles/42/collection_slots/8.jpg"
    # Pinned cover round-trips when it names an imported member.
    assert seq.cover_image_id == 2
    # owner_ids [1, 2] → two owner rows on the collection (#1531).
    assert sorted(o.id for o in seq.owners) == [1, 2]
    orphan = imported_collections[8]
    assert orphan.user_id is None and orphan.owner_program_id is None
    assert orphan.visibility == "private" and orphan.viewport_state == {}
    assert orphan.category_id is None and orphan.sort_order == 0
    assert orphan.image_links == [] and list(orphan.owners) == []
    assert orphan.cover_image_id is None
    assert orphan.cover_blank is True
    legacy = imported_collections[9]
    # Legacy dump: user_id doubles as the sole owner row, and pre-#1559
    # dumps carry no `hidden` — the import default is False.
    assert legacy.user_id == 2 and [o.id for o in legacy.owners] == [2]
    assert legacy.hidden is False
    assert legacy.cover_blank is False
    executed_sql = [
        str(c.args[0]) for c in mock_session.execute.call_args_list
    ]
    assert executed_sql.index(
        "DELETE FROM collection_owners"
    ) < executed_sql.index("DELETE FROM collections")
    assert executed_sql.index("DELETE FROM collection_images") < executed_sql.index(
        "DELETE FROM images"
    )
    assert executed_sql.index("DELETE FROM collections") < executed_sql.index(
        "DELETE FROM users"
    )
    assert any("collections_id_seq" in sql for sql in executed_sql)
    # Marker ids double as drawer positions: the sequence reset must also
    # clear surviving image_sort_order values so post-import creates append.
    markers_reset = next(
        sql for sql in executed_sql if "markers_id_seq" in sql
    )
    assert "MAX(image_sort_order)" in markers_reset
    # The importer unlinks the uploaded file on the `finally` branch.
    assert not input_file.exists()


async def test_run_db_import_legacy_archive_replays_access_mapping(tmp_path) -> None:
    """A dump without the ``access_model`` marker (epic #1975) gets the
    section-12 conversion replayed after its rows are loaded, and legacy
    combinations the access-level CHECKs reject are coerced at insert
    time without changing the outcome."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com", "role": "admin"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [],
        "collections": [
            # private + filed fails ck_collections_private_unfiled at
            # insert time; the importer stores the section-12 outcome
            # (Hidden = public + hidden) directly.
            {"id": 1, "name": "Filed", "type": "sequence",
             "visibility": "private", "category_id": 1, "image_ids": []},
            # private + hidden fails ck_collections_private_not_hidden;
            # the flag clears early — the post-load replay decides.
            {"id": 2, "name": "Hidden", "type": "sequence",
             "visibility": "private", "hidden": True, "image_ids": []},
        ],
    }
    input_file = tmp_path / "legacy.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch("app.admin_ops.apply_legacy_access_model", new=AsyncMock()) as replay,
    ):
        await run_db_import(1)

    assert task.status == "completed"
    replay.assert_awaited_once_with(mock_session)
    added = {
        obj.id: obj for obj in
        (c.args[0] for c in mock_session.add.call_args_list)
        if type(obj).__name__ == "Collection"
    }
    assert (added[1].visibility, added[1].hidden, added[1].category_id) == ("public", True, 1)
    assert (added[2].visibility, added[2].hidden) == ("private", False)


async def test_run_db_import_marked_archive_skips_access_mapping(tmp_path) -> None:
    """A dump written under the access model carries ``access_model`` and
    round-trips unchanged — no conversion is replayed."""
    dump = {
        "access_model": "access_levels",
        "users": [{"id": 1, "name": "U", "email": "u@e.com", "role": "admin"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [],
        "collections": [
            {"id": 1, "name": "Hidden", "type": "sequence",
             "visibility": "public", "hidden": True, "image_ids": []},
        ],
    }
    input_file = tmp_path / "marked.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch("app.admin_ops.apply_legacy_access_model", new=AsyncMock()) as replay,
    ):
        await run_db_import(1)

    assert task.status == "completed"
    replay.assert_not_awaited()
    added = [
        obj for obj in (c.args[0] for c in mock_session.add.call_args_list)
        if type(obj).__name__ == "Collection"
    ]
    assert (added[0].visibility, added[0].hidden) == ("public", True)


async def test_export_archive_stamps_access_model() -> None:
    """New archives carry the ``access_model`` marker (epic #1975)."""
    result = MagicMock()
    result.mappings.return_value.all.return_value = []
    db = AsyncMock()
    db.execute = AsyncMock(return_value=result)
    assert await export_saved_views(db, set()) == {
        "access_model": "access_levels",
        **{name: [] for name in (
            "boards", "markers", "board_owners", "board_programs",
            "board_groups", "marker_owners", "marker_favourites",
            "board_markers",
        )},
    }


async def test_run_db_import_without_optional_sections(tmp_path) -> None:
    """`programs`, `source_images`, `announcements` (and the legacy keys) are optional."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [
            {
                "id": 1,
                "name": "img",
                "thumb": "/t",
                "tile_sources": "/ts",
            }
        ],
    }
    input_file = tmp_path / "minimal.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))

    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "completed"
    # No announcement keys at all → nothing is inserted (no singleton anymore).
    add_calls = [c.args[0] for c in mock_session.add.call_args_list]
    assert not any(type(obj).__name__ == "Announcement" for obj in add_calls)


async def test_run_db_import_restores_instructor_note(tmp_path) -> None:
    """instructor_note round-trips; dumps without it import as NULL."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [
            {"id": 1, "name": "a", "thumb": "/t", "tile_sources": "/ts",
             "note": "public", "instructor_note": "staff only"},
            {"id": 2, "name": "b", "thumb": "/t2", "tile_sources": "/ts2",
             "note": "legacy"},
        ],
        "source_images": [
            {"id": 1, "original_filename": "o.tiff", "stored_path": "/s",
             "image_id": 1, "instructor_note": "src staff only"},
        ],
    }
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "completed"
    added = [c.args[0] for c in mock_session.add.call_args_list]
    images = {o.id: o for o in added if type(o).__name__ == "Image"}
    sources = [o for o in added if type(o).__name__ == "SourceImage"]
    assert (images[1].description, images[1].instructor_note) == ("public", "staff only")
    assert (images[2].description, images[2].instructor_note) == ("legacy", None)
    assert [s.instructor_note for s in sources] == ["src staff only"]


async def test_run_db_import_reads_description_then_legacy_keys(tmp_path) -> None:
    """``description`` wins; older dumps fall back to ``note`` then ``origin``."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [
            {"id": 1, "name": "a", "thumb": "/t1", "tile_sources": "/ts1",
             "description": "current", "note": "ignored"},
            {"id": 2, "name": "b", "thumb": "/t2", "tile_sources": "/ts2",
             "note": "from note", "origin": "ignored"},
            {"id": 3, "name": "c", "thumb": "/t3", "tile_sources": "/ts3",
             "origin": "from origin"},
        ],
        "source_images": [
            {"id": 1, "original_filename": "a.tiff", "stored_path": "/s1",
             "image_id": 1, "description": "src current", "note": "ignored"},
            {"id": 2, "original_filename": "b.tiff", "stored_path": "/s2",
             "image_id": 2, "note": "src from note"},
        ],
    }
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "completed"
    added = [c.args[0] for c in mock_session.add.call_args_list]
    images = {o.id: o.description for o in added if type(o).__name__ == "Image"}
    sources = {o.id: o.description for o in added if type(o).__name__ == "SourceImage"}
    assert images == {1: "current", 2: "from note", 3: "from origin"}
    assert sources == {1: "src current", 2: "src from note"}


async def test_run_db_import_restores_recycle_bin_fields(tmp_path) -> None:
    """Recycle-bin columns round-trip; dumps without them import as NULL
    (not deleted) — epic #2084."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [
            {"id": 1, "name": "a", "thumb": "/t", "tile_sources": "/ts",
             "deleted_at": "2026-12-01T10:00:00+00:00",
             "deleted_by_user_id": 1,
             "deleted_from_label": "root / child"},
            # Pre-recycle-bin archive row: none of the keys present.
            {"id": 2, "name": "b", "thumb": "/t2", "tile_sources": "/ts2"},
        ],
    }
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "completed"
    added = [c.args[0] for c in mock_session.add.call_args_list]
    images = {o.id: o for o in added if type(o).__name__ == "Image"}
    assert images[1].deleted_at == datetime(
        2026, 12, 1, 10, 0, tzinfo=timezone.utc
    )
    assert images[1].deleted_by_user_id == 1
    assert images[1].deleted_from_label == "root / child"
    assert images[2].deleted_at is None
    assert images[2].deleted_by_user_id is None
    assert images[2].deleted_from_label is None


def _home_update_calls(mock_session: AsyncMock) -> list[dict]:
    """Second-pass ``UPDATE images SET home_collection_id = :home`` params."""
    return [
        c.args[1]
        for c in mock_session.execute.call_args_list
        if len(c.args) >= 2
        and isinstance(c.args[1], dict)
        and "UPDATE images SET home_collection_id = :home" in str(c.args[0])
    ]


async def test_domains_archive_rejected_before_replacement(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(settings, "collection_domains_enabled", True)
    dump = {
        "access_model": "access_levels", "categories": [],
        "users": [{"id": 1, "role": "instructor"}, {"id": 2, "role": "student"}],
        "images": [{"id": 9, "home_collection_id": 7}],
        "collections": [
            {"id": 7, "type": "sequence", "owner_ids": [1], "visibility": "public",
             "slots": [{"image_id": 9}]},
            {"id": 8, "owner_ids": [1, 2], "visibility": "public"},
            {"id": 10, "user_id": 2, "visibility": "public", "hidden": True},
        ],
    }
    path = tmp_path / "archive.json"
    path.write_text(json.dumps(dump))
    task = _make_import_task(str(path))
    session, factory = _make_import_session(task)
    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)
    assert task.status == "failed"
    assert "review required before import: 2 collections" in task.error_message
    assert not any("DELETE FROM" in str(c.args[0]) for c in session.execute.call_args_list)


def test_domains_archive_legacy_and_modern_ownership() -> None:
    row = {"id": 8, "user_id": 1, "type": "sequence", "visibility": "private"}
    dump = {
        "users": [{"id": 1, "role": "instructor"}, {"id": 2, "role": "student"}],
        "images": [], "collections": [row], "categories": [{"id": 3}],
    }
    with pytest.raises(ValueError, match="domain review"):
        admin_ops._validate_collection_domains(dump)
    row["user_id"] = 2
    admin_ops._validate_collection_domains(dump)
    dump["access_model"] = "access_levels"
    row.update(owner_ids=[1], visibility="public", category_id=3)
    dump["images"] = [{"home_collection_id": 8}]
    admin_ops._validate_collection_domains(dump)
    row["owner_ids"] = [2]
    with pytest.raises(ValueError, match="domain review"):
        admin_ops._validate_collection_domains(dump)


async def test_run_db_import_restores_collection_home(tmp_path, monkeypatch) -> None:
    """Collection homes round-trip (epic #2091). Images flush before
    collections exist, so the home is written in a second pass after the
    collections import; dumps without the key need no second pass. The
    cleanup clears existing homes before deleting collections — the
    RESTRICT FK would otherwise block the delete."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [
            {"id": 1, "name": "a", "thumb": "/t", "tile_sources": "/ts",
             "home_collection_id": 7},
            # Pre-collection-homes archive row: the key is absent.
            {"id": 2, "name": "b", "thumb": "/t2", "tile_sources": "/ts2"},
        ],
        "collections": [
            {"id": 7, "name": "Epithelium", "type": "sequence",
             "visibility": "public",
             "slots": [{"image_id": 1}, {"image_id": 2}]},
        ],
    }
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "completed"
    # Exactly one second-pass UPDATE, for the homed image only.
    assert _home_update_calls(mock_session) == [{"home": 7, "image_id": 1}]
    # The cleanup nulls existing homes before deleting collections
    # (RESTRICT FK), and does so before the collection delete.
    statements = [str(c.args[0]) for c in mock_session.execute.call_args_list]
    clear_idx = next(
        i for i, s in enumerate(statements)
        if "UPDATE images SET home_collection_id = NULL" in s
    )
    delete_idx = next(
        i for i, s in enumerate(statements) if "DELETE FROM collections" in s
    )
    assert clear_idx < delete_idx


async def test_run_db_import_rejects_image_with_two_homes(tmp_path, monkeypatch) -> None:
    """An image row setting both ``category_id`` and ``home_collection_id``
    violates the single-home CHECK and fails the import before any delete
    runs (epic #2091)."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [
            {"id": 1, "name": "a", "thumb": "/t", "tile_sources": "/ts",
             "category_id": 1, "home_collection_id": 7},
        ],
        "collections": [
            {"id": 7, "name": "Epithelium", "type": "sequence",
             "visibility": "public", "slots": [{"image_id": 1}]},
        ],
    }
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "failed"
    assert "exactly one home" in (task.error_message or "")


async def test_run_db_import_rejects_missing_home_collection(tmp_path, monkeypatch) -> None:
    """A home naming a collection absent from the archive fails the import."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [
            {"id": 1, "name": "a", "thumb": "/t", "tile_sources": "/ts",
             "home_collection_id": 7},
        ],
    }
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "failed"
    assert "not in the archive" in (task.error_message or "")


async def test_run_db_import_rejects_non_member_home(tmp_path, monkeypatch) -> None:
    """Rule 6: a homed image must be a member of its home collection."""
    dump = {
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        "categories": [{"id": 1, "label": "root", "parent_id": None}],
        "images": [
            {"id": 1, "name": "a", "thumb": "/t", "tile_sources": "/ts",
             "home_collection_id": 7},
        ],
        "collections": [
            {"id": 7, "name": "Epithelium", "type": "sequence",
             "visibility": "public", "slots": [{"image_id": 2}]},
        ],
    }
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "failed"
    assert "not a member" in (task.error_message or "")


def test_validate_image_home_rows_accepts_legacy_image_ids(monkeypatch) -> None:
    """Legacy archives list members as ``image_ids`` rather than ``slots``;
    membership validation accepts either shape."""
    dump = {
        "images": [{"id": 1, "home_collection_id": 7}],
        "collections": [{"id": 7, "image_ids": [1, 2]}],
    }
    _validate_image_home_rows(dump)  # must not raise

    with pytest.raises(ValueError, match="not a member"):
        _validate_image_home_rows(
            {
                "images": [{"id": 3, "home_collection_id": 7}],
                "collections": [{"id": 7, "image_ids": [1, 2]}],
            }
        )


async def test_run_db_import_circular_categories(tmp_path) -> None:
    """Category rows that can't be topologically sorted surface a clear error."""
    dump = {
        "programs": [],
        "users": [{"id": 1, "name": "U", "email": "u@e.com"}],
        # Two categories whose parents refer only to each other — no root.
        "categories": [
            {"id": 1, "label": "a", "parent_id": 2},
            {"id": 2, "label": "b", "parent_id": 1},
        ],
        "images": [],
    }
    input_file = tmp_path / "circular.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))

    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "failed"
    assert "Circular" in (task.error_message or "")
    mock_session.rollback.assert_awaited()


async def test_run_db_import_non_dict_payload(tmp_path) -> None:
    """A JSON array (not an object) at the top level is rejected."""
    input_file = tmp_path / "array.json"
    input_file.write_text(json.dumps([1, 2, 3]))
    task = _make_import_task(str(input_file))

    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "failed"
    assert "JSON object" in (task.error_message or "")


async def test_run_db_import_cancelled_midway(tmp_path) -> None:
    """A cancel flipped on status_session.refresh aborts and rolls back."""
    input_file = tmp_path / "cancel.json"
    input_file.write_text(json.dumps(_full_dump()))
    task = _make_import_task(str(input_file))

    mock_session, factory = _make_import_session(task)

    # The importer calls `session.refresh` from every `_update_task` with
    # `check_cancelled=True`.  Flip the task status to "cancelling" on the
    # second call so we enter the import mid-flight before aborting.
    refresh_calls = {"count": 0}

    async def refresh_side_effect(_task, **_kwargs):
        refresh_calls["count"] += 1
        if refresh_calls["count"] == 2:
            _task.status = "cancelling"

    mock_session.refresh.side_effect = refresh_side_effect

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "cancelled"
    mock_session.rollback.assert_awaited()
    assert "rolled back" in (task.log or "")


async def test_run_db_import_data_session_failure(tmp_path) -> None:
    """A data-session exception is caught, rolled back, and surfaced on the task."""
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(_full_dump()))
    task = _make_import_task(str(input_file))

    mock_session, factory = _make_import_session(task)

    # Explode on the first DELETE so the importer enters the generic
    # `except Exception` branch.
    call = {"count": 0}

    async def execute_side_effect(stmt, *args, **kwargs):
        call["count"] += 1
        if call["count"] >= 2:  # let the initial UPDATE admin_tasks succeed
            raise RuntimeError("simulated data-session failure")
        result = MagicMock()
        result.scalars.return_value.all.return_value = []
        return result

    mock_session.execute.side_effect = execute_side_effect

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "failed"
    assert "simulated data-session failure" in (task.error_message or "")
    mock_session.rollback.assert_awaited()
    # Even on failure the uploaded input file is cleaned up.
    assert not input_file.exists()


async def test_run_db_import_unlink_missing_input(tmp_path) -> None:
    """The `finally` clean-up swallows OSError when the input file is gone."""
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(_full_dump()))
    task = _make_import_task(str(input_file))

    mock_session, factory = _make_import_session(task)

    # Pre-delete the input file so the happy-path still runs but the
    # finally `os.unlink` hits ENOENT.
    with patch("app.admin_ops.get_async_session", return_value=factory):
        # Read the JSON into memory via the real _read_file, then delete
        # the file after the reader is dispatched but before `finally`.
        original_read = __import__("app.admin_ops", fromlist=["_read_file"])._read_file

        def read_then_delete(path):
            data = original_read(path)
            os.unlink(path)
            return data

        with patch("app.admin_ops._read_file", side_effect=read_then_delete):
            await run_db_import(1)

    assert task.status == "completed"
    assert not input_file.exists()


# ── run_files_export tests ─────────────────────────────────


async def test_run_files_export_task_not_found() -> None:
    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=None)
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with patch("app.admin_ops.get_async_session", return_value=mock_session_factory):
        await run_files_export(999)


async def test_run_files_export_empty_data_dir(tmp_path) -> None:
    data_dir = tmp_path / "data"
    # Don't create it — simulate missing

    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
    ):
        mock_settings.tiles_dir = str(data_dir / "tiles")
        mock_settings.export_pigz_threads = 2
        await run_files_export(1)

    assert task.status == "failed"
    assert "empty or missing" in (task.error_message or "")


async def test_run_files_export_blocks_rebuild_fixture(tmp_path) -> None:
    data_dir = tmp_path / "data"
    fixture_dir = data_dir / "source_images" / "rebuild-fixture"
    fixture_dir.mkdir(parents=True)
    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )
    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(
        return_value=mock_session
    )
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    lock_handle = MagicMock()
    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch(
            "app.admin_ops.try_acquire_rebuild_fixture_archive_lock",
            AsyncMock(side_effect=[None, lock_handle]),
        ) as try_lock,
        patch(
            "app.admin_ops.release_rebuild_fixture_archive_lock",
            new_callable=AsyncMock,
        ) as release_lock,
        patch("app.admin_ops.asyncio.sleep", new_callable=AsyncMock),
        patch(
            "app.admin_ops._heartbeat_task",
            new_callable=AsyncMock,
        ) as heartbeat,
    ):
        mock_settings.tiles_dir = str(data_dir / "tiles")
        await run_files_export(1)

    assert task.status == "failed"
    assert "scale fixture is active" in (task.error_message or "")
    assert try_lock.await_count == 2
    heartbeat.assert_awaited_once_with(mock_session, task)
    release_lock.assert_awaited_once_with(lock_handle)


async def test_run_files_export_success(tmp_path) -> None:
    data_dir = tmp_path / "data"
    source_dir = data_dir / "source_images"
    source_dir.mkdir(parents=True)
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    (source_dir / "source.jpg").write_text("data")
    (tiles_dir / "tile.jpg").write_text("derived")

    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
    ):
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.export_pigz_threads = 2
        await run_files_export(1)

    assert task.status == "completed"
    assert task.progress == 100
    assert task.result_filename is not None
    assert task.result_filename.endswith(".tar.gz")
    assert "Scan complete" in task.log
    assert "source file(s)" in task.log
    with tarfile.open(os.path.join(tasks_dir, task.result_filename), "r:gz") as tar:
        names = tar.getnames()
        assert any("source_images" in name for name in names)
        assert not any("/tiles/" in name or name.endswith("/tiles") for name in names)


async def test_run_files_export_stages_archive_in_tasks_dir(tmp_path) -> None:
    """The archive is staged on the tasks dir (data PVC), not /tmp."""
    data_dir = tmp_path / "data"
    source_dir = data_dir / "source_images"
    source_dir.mkdir(parents=True)
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    (source_dir / "source.jpg").write_text("data")

    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")
    staged_dests: list[str] = []
    real_create_tar_file = admin_ops._create_tar_file

    def _capture_dest(data_dir_arg, dest, **kwargs):
        staged_dests.append(dest)
        return real_create_tar_file(data_dir_arg, dest, **kwargs)

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
        patch("app.admin_ops._create_tar_file", side_effect=_capture_dest),
    ):
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.export_pigz_threads = 2
        await run_files_export(1)

    assert task.status == "completed"
    assert len(staged_dests) == 1
    assert os.path.dirname(staged_dests[0]) == tasks_dir
    assert os.path.basename(staged_dests[0]).startswith(".export-staging-")
    # The staging file was renamed to the final artifact.
    assert not os.path.exists(staged_dests[0])
    assert os.path.exists(os.path.join(tasks_dir, task.result_filename))


def test_cleanup_stale_export_staging_files(tmp_path) -> None:
    """Abandoned staging archives are removed; fresh ones survive."""
    tasks_dir = tmp_path / "admin_tasks"
    tasks_dir.mkdir()
    old_staging = tasks_dir / ".export-staging-abc.tar.gz"
    old_staging.write_bytes(b"partial")
    stale_mtime = time.time() - 3600
    os.utime(old_staging, (stale_mtime, stale_mtime))
    fresh_staging = tasks_dir / ".export-staging-def.tar.gz"
    fresh_staging.write_bytes(b"partial")
    retained = tasks_dir / "hriv-files-20260101-000000.tar.gz"
    retained.write_bytes(b"archive")
    os.utime(retained, (stale_mtime, stale_mtime))

    with patch("app.admin_ops._TASKS_DIR", str(tasks_dir)):
        admin_ops._cleanup_stale_export_staging_files(900)

    assert not old_staging.exists()
    assert fresh_staging.exists()
    assert retained.exists()


def test_iter_export_files_skips_admin_tasks_and_tiles(tmp_path) -> None:
    """``_iter_export_files`` reports sizes and omits tiles/admin_tasks."""
    data_dir = tmp_path / "data"
    source = data_dir / "source_images"
    source.mkdir(parents=True)
    tiles = data_dir / "tiles"
    tiles.mkdir()
    (source / "a.bin").write_bytes(b"0123456789")  # 10 bytes
    (tiles / "b.bin").write_bytes(b"xy")          # excluded
    tasks = data_dir / "admin_tasks"
    tasks.mkdir()
    (tasks / "stale.tar.gz").write_bytes(b"A" * 1000)

    with patch("app.admin_ops._TASKS_DIR", str(tasks)):
        results = list(_iter_export_files(str(data_dir)))

    names = {os.path.basename(p): sz for p, sz in results}
    assert names == {"a.bin": 10}


def test_iter_export_files_skips_upload_spool_dir(tmp_path) -> None:
    """``.staging/`` under source_images is never exported (#1365)."""
    data_dir = tmp_path / "data"
    source = data_dir / "source_images"
    spool = source / ".staging"
    spool.mkdir(parents=True)
    (source / "committed.bin").write_bytes(b"0123456789")
    (spool / "tmp-spooled-upload").write_bytes(b"live-spool")

    with (
        patch("app.admin_ops._TASKS_DIR", str(data_dir / "admin_tasks")),
        patch("app.admin_ops.settings") as mock_settings,
    ):
        mock_settings.source_images_dir = str(source)
        mock_settings.tiles_dir = str(data_dir / "tiles")
        results = list(_iter_export_files(str(data_dir)))

    names = {os.path.basename(p): sz for p, sz in results}
    assert names == {"committed.bin": 10}


async def test_run_files_export_reports_byte_progress(tmp_path) -> None:
    """Progress advances between 20% and 95% as bytes are archived.

    The scan phase establishes the payload size up front, then the
    per-entry byte accounting should produce at least one intermediate
    progress update above 20 and below 95.
    """
    data_dir = tmp_path / "data"
    source = data_dir / "source_images"
    source.mkdir(parents=True)
    # Write files large enough that the byte-based progress calculation
    # produces observable motion.
    for i in range(5):
        (source / f"blob{i}.bin").write_bytes(b"X" * 1024)

    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    progress_history: list[int] = []

    async def _commit_noop() -> None:
        progress_history.append(task.progress)

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock(side_effect=_commit_noop)
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
        # Flush every tick so we capture several intermediate updates
        # before the archive finishes.
        patch("app.admin_ops._LOG_FLUSH_INTERVAL", 0.0),
    ):
        mock_settings.tiles_dir = str(data_dir / "tiles")
        mock_settings.export_pigz_threads = 2
        await run_files_export(1)

    assert task.status == "completed"
    # We expect at least one progress sample strictly inside the
    # archiving band (20 < p <= 95) — proof that the bar actually moves
    # while the tar is being written, not just jumps from 20 → 100.
    mid_band = [p for p in progress_history if 20 < p <= 95]
    assert mid_band, f"expected intermediate progress; saw {progress_history}"
    assert 100 in progress_history


async def test_run_files_export_verbose_log(tmp_path) -> None:
    """Verbose archive entries appear in the task log."""
    data_dir = tmp_path / "data"
    source_dir = data_dir / "source_images"
    source_dir.mkdir(parents=True)
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    (source_dir / "img.jpg").write_text("pixel")
    (tiles_dir / "derived.jpg").write_text("derived")

    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
        patch("app.admin_ops._LOG_FLUSH_INTERVAL", 0.05),
    ):
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.export_pigz_threads = 2
        await run_files_export(1)

    assert task.status == "completed"
    assert "adding" in task.log
    assert "img.jpg" in task.log


async def test_run_files_export_cancellation(tmp_path) -> None:
    """Cancelling during archive creation terminates promptly via cancel_event."""
    import time

    data_dir = tmp_path / "data"
    source_dir = data_dir / "source_images"
    source_dir.mkdir(parents=True)
    (source_dir / "f0.txt").write_text("0")

    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    refresh_count = 0

    async def _refresh(obj, attribute_names=None):
        nonlocal refresh_count
        refresh_count += 1
        # Trigger cancellation after the export has entered the archive
        # phase so this test exercises the tar-thread cancellation path.
        if refresh_count >= 4:
            task.status = "cancelling"

    def _slow_tar(data_dir, dest, *, cancel_event=None, on_entry=None):
        """Simulate a long-running archive that blocks until cancelled."""
        import tarfile as _tf
        with _tf.open(dest, "w:gz"):
            pass
        if on_entry is not None:
            on_entry("data/probe", 0)
        if cancel_event is not None:
            while not cancel_event.is_set():
                time.sleep(0.01)
            raise TaskCancelled("Task cancelled by admin")

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session.refresh = AsyncMock(side_effect=_refresh)
    mock_session.rollback = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
        patch("app.admin_ops._LOG_FLUSH_INTERVAL", 0.05),
        patch("app.admin_ops._create_tar_file", side_effect=_slow_tar),
    ):
        mock_settings.tiles_dir = str(data_dir / "tiles")
        mock_settings.export_pigz_threads = 2
        await run_files_export(1)

    assert task.status == "cancelled"
    assert "cancelled" in task.log.lower()


async def test_run_files_export_force_cancelled_during_archive(tmp_path) -> None:
    """Force-cancel (``cancelled``) detected mid-archive also trips the tar thread.

    Mirrors ``test_run_files_export_cancellation`` but sets the status
    directly to ``cancelled`` — the force-cancel path added in this PR —
    to prove that ``_flush_and_poll`` honours it and doesn't hang
    waiting for a tar thread that will never finish.
    """
    import time

    data_dir = tmp_path / "data"
    source_dir = data_dir / "source_images"
    source_dir.mkdir(parents=True)
    (source_dir / "f0.txt").write_text("0")

    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    refresh_count = 0

    async def _refresh(obj, attribute_names=None):
        nonlocal refresh_count
        refresh_count += 1
        if refresh_count >= 6:
            task.status = "cancelled"  # force-cancel, not "cancelling"

    def _slow_tar(data_dir, dest, *, cancel_event=None, on_entry=None):
        import tarfile as _tf
        with _tf.open(dest, "w:gz"):
            pass
        if on_entry is not None:
            on_entry("data/probe", 0)
        if cancel_event is not None:
            while not cancel_event.is_set():
                time.sleep(0.01)
            raise TaskCancelled("Task cancelled by admin")

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session.refresh = AsyncMock(side_effect=_refresh)
    mock_session.rollback = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
        patch("app.admin_ops._LOG_FLUSH_INTERVAL", 0.05),
        patch("app.admin_ops._create_tar_file", side_effect=_slow_tar),
    ):
        mock_settings.tiles_dir = str(data_dir / "tiles")
        await run_files_export(1)

    # The force-cancel propagates through TaskCancelled handling, which
    # sets the task to ``cancelled``; whichever terminal state wins the
    # race, the point is we exited promptly rather than hung.
    assert task.status == "cancelled"


async def test_run_files_export_cancelled_during_scan(tmp_path) -> None:
    """Cancelling during the scan phase stops before tar creation starts."""
    import time

    data_dir = tmp_path / "data"
    source_dir = data_dir / "source_images"
    source_dir.mkdir(parents=True)
    (source_dir / "scan.dat").write_text("scan")

    task = SimpleNamespace(
        id=1, task_type="files_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )

    refresh_count = 0

    async def _refresh(obj, attribute_names=None):
        nonlocal refresh_count
        refresh_count += 1
        if refresh_count >= 4:
            task.status = "cancelling"

    def _slow_scan(data_dir, *, cancel_event=None):
        while cancel_event is not None and not cancel_event.is_set():
            time.sleep(0.01)
        raise TaskCancelled("Task cancelled by admin")

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session.refresh = AsyncMock(side_effect=_refresh)
    mock_session.rollback = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
        patch("app.admin_ops._LOG_FLUSH_INTERVAL", 0.05),
        patch("app.admin_ops._scan_export_files", side_effect=_slow_scan),
        patch("app.admin_ops._create_tar_file") as mock_tar,
    ):
        mock_settings.tiles_dir = str(data_dir / "tiles")
        await run_files_export(1)

    assert task.status == "cancelled"
    mock_tar.assert_not_called()
    assert "Scanning source files" in task.log


# ── run_files_import tests ─────────────────────────────────


async def test_run_files_import_task_not_found() -> None:
    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=None)
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with patch("app.admin_ops.get_async_session", return_value=mock_session_factory):
        await run_files_import(999)


async def test_run_files_import_missing_archive() -> None:
    task = SimpleNamespace(
        id=1, task_type="files_import", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path="/nonexistent/file.tar.gz",
        input_checksum=None, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with patch("app.admin_ops.get_async_session", return_value=mock_session_factory):
        await run_files_import(1)

    assert task.status == "failed"
    assert "not found" in (task.error_message or "")


async def test_run_files_import_uses_import_staging_dir_and_preserves_data(tmp_path) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    (tiles_dir / "tile1.jpeg").write_text("tile")
    source_dir = data_dir / "source_images"
    source_dir.mkdir()
    (source_dir / "old.tiff").write_text("old")
    tasks_dir = data_dir / "admin_tasks"
    tasks_dir.mkdir()
    (tasks_dir / "keep.json").write_text("keep")

    payload_dir = tmp_path / "payload"
    payload_source = payload_dir / "source_images"
    payload_source.mkdir(parents=True)
    (payload_source / "new.tiff").write_text("new")
    archive = str(tmp_path / "upload.tar.gz")
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(str(payload_dir), arcname="data")

    task = SimpleNamespace(
        id=1, task_type="files_import", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=archive,
        input_checksum=None, error_message=None, created_by=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    exec_result = MagicMock()
    exec_result.scalar.return_value = 99
    exec_result.scalars.return_value.first.return_value = None
    mock_session.execute.return_value = exec_result
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    captured_tmpdir: dict[str, str | None] = {}
    real_tempdir = tempfile.TemporaryDirectory

    def _recording_tempdir(*args, **kwargs):
        captured_tmpdir["dir"] = kwargs.get("dir")
        return real_tempdir(*args, **kwargs)

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._IMPORT_STAGING_DIR", str(data_dir / ".import-staging")),
        patch("app.admin_ops.tempfile.TemporaryDirectory", side_effect=_recording_tempdir),
        patch("app.admin_ops.enqueue_admin_task", new_callable=AsyncMock, return_value=EnqueueResult("queued", "submitted")),
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tasks_dir)),
    ):
        mock_settings.data_dir = str(data_dir)
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.source_images_dir = str(source_dir)
        await run_files_import(1)

    assert captured_tmpdir["dir"] == str(data_dir / ".import-staging")
    assert task.status == "completed"
    assert task.input_checksum == compute_archive_sha256(archive)
    assert "Archive SHA-256 recorded:" in task.log
    backfill_updates = [
        call.args[0]
        for call in mock_session.execute.call_args_list
        if isinstance(call.args[0], Update)
    ]
    assert len(backfill_updates) == 1
    assert backfill_updates[0].table.name == "admin_tasks"
    assert task.progress == 100
    assert "Tile rebuild task #99" in task.log
    assert (source_dir / "new.tiff").read_text() == "new"
    assert not (source_dir / "old.tiff").exists()
    assert (tiles_dir / "tile1.jpeg").read_text() == "tile"
    assert (tasks_dir / "keep.json").read_text() == "keep"


async def test_run_files_import_rejects_insufficient_staging_space(tmp_path) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    source_dir = data_dir / "source_images"
    source_dir.mkdir()
    archive = tmp_path / "upload.tar.gz"
    with tarfile.open(str(archive), "w:gz") as tar:
        tar.add(str(source_dir), arcname="data/source_images")

    task = SimpleNamespace(
        id=1, task_type="files_import", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=str(archive),
        input_checksum=None, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    staging_root = data_dir / ".import-staging"

    def _disk_usage(path):
        assert Path(path) == staging_root
        return SimpleNamespace(total=100, used=99, free=1)

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._IMPORT_STAGING_DIR", str(staging_root)),
        patch("app.admin_ops._IMPORT_STAGING_FREE_SPACE_FACTOR", 1.25),
        patch("app.admin_ops.shutil.disk_usage", side_effect=_disk_usage),
    ):
        mock_settings.data_dir = str(data_dir)
        mock_settings.tiles_dir = str(data_dir / "tiles")
        mock_settings.source_images_dir = str(source_dir)
        await run_files_import(1)

    assert task.status == "failed"
    assert "on-volume staging" in (task.error_message or "")


def test_ensure_import_staging_same_device_allows_same_filesystem(tmp_path) -> None:
    staging_dir = tmp_path / "data" / ".import-staging"
    staging_dir.mkdir(parents=True)
    data_dir = tmp_path / "data"

    # Both paths live on the same tmp filesystem, so this must not raise.
    _ensure_import_staging_same_device(staging_dir, data_dir)


def test_ensure_import_staging_same_device_rejects_cross_device(tmp_path) -> None:
    staging_dir = tmp_path / "data" / ".import-staging"
    staging_dir.mkdir(parents=True)
    data_dir = tmp_path / "data"

    def _stat(path, *args, **kwargs):
        if Path(path) == staging_dir:
            return SimpleNamespace(st_dev=1)
        return SimpleNamespace(st_dev=2)

    with patch("app.admin_ops.os.stat", side_effect=_stat):
        with pytest.raises(ValueError, match="same volume"):
            _ensure_import_staging_same_device(staging_dir, data_dir)


async def test_run_files_import_rejects_cross_device_staging(tmp_path) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    source_dir = data_dir / "source_images"
    source_dir.mkdir()
    archive = tmp_path / "upload.tar.gz"
    with tarfile.open(str(archive), "w:gz") as tar:
        tar.add(str(source_dir), arcname="data/source_images")

    task = SimpleNamespace(
        id=1, task_type="files_import", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=str(archive),
        input_checksum=None, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    staging_root = data_dir / ".import-staging"

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._IMPORT_STAGING_DIR", str(staging_root)),
        patch(
            "app.admin_ops._ensure_import_staging_same_device",
            side_effect=ValueError(
                "Filesystem import staging directory must be on the same volume "
                "as the data directory"
            ),
        ),
    ):
        mock_settings.data_dir = str(data_dir)
        mock_settings.tiles_dir = str(data_dir / "tiles")
        mock_settings.source_images_dir = str(source_dir)
        await run_files_import(1)

    assert task.status == "failed"
    assert "same volume" in (task.error_message or "")


async def test_run_files_import_trips_runtime_free_space_floor_and_cleans_up(
    tmp_path,
) -> None:
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    source_dir = data_dir / "source_images"
    source_dir.mkdir()
    (source_dir / "old.tiff").write_text("old")

    archive_source = tmp_path / "payload"
    archive_source_source_images = archive_source / "source_images"
    archive_source_source_images.mkdir(parents=True)
    (archive_source_source_images / "new.tiff").write_text("new")
    archive = tmp_path / "upload.tar.gz"
    with tarfile.open(str(archive), "w:gz") as tar:
        tar.add(str(archive_source), arcname="data")

    task = SimpleNamespace(
        id=1,
        task_type="files_import",
        status="pending",
        progress=0,
        log="",
        result_filename=None,
        result_path=None,
        input_path=str(archive),
        input_checksum=None,
        error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(
        return_value=mock_session
    )
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    staging_root = data_dir / ".import-staging"
    staging_root.mkdir()
    disk_usages = iter(
        [
            SimpleNamespace(total=10, used=1, free=2 * 1024 * 1024 * 1024),
            SimpleNamespace(total=10, used=9, free=512 * 1024 * 1024),
        ]
    )

    def _disk_usage(path):
        assert Path(path).is_relative_to(staging_root)
        return next(disk_usages)

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._IMPORT_STAGING_DIR", str(staging_root)),
        patch("app.admin_ops._IMPORT_STAGING_FREE_SPACE_CHECK_INTERVAL_BYTES", 1),
        patch("app.admin_ops.shutil.which", return_value=None),
        patch("app.admin_ops.shutil.disk_usage", side_effect=_disk_usage),
        patch("app.admin_ops._swap_imported_entries") as mock_swap,
    ):
        mock_settings.data_dir = str(data_dir)
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.source_images_dir = str(source_dir)
        await run_files_import(1)

    assert task.status == "failed"
    assert "during filesystem import" in (task.error_message or "")
    assert "1.0 GiB" in (task.error_message or "")
    assert (source_dir / "old.tiff").read_text() == "old"
    assert not (source_dir / "new.tiff").exists()
    assert list(staging_root.iterdir()) == []
    mock_swap.assert_not_called()


def test_swap_imported_entries_keeps_success_on_backup_cleanup_failure(
    tmp_path, monkeypatch
) -> None:
    extracted_dir = tmp_path / "staging" / "data"
    extracted_source = extracted_dir / "source_images"
    extracted_source.mkdir(parents=True)
    (extracted_source / "new.tiff").write_text("new")

    data_dir = tmp_path / "data"
    data_source = data_dir / "source_images"
    data_source.mkdir(parents=True)
    (data_source / "old.tiff").write_text("old")
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()

    from app import admin_ops as admin_ops_module

    real_remove_path = admin_ops_module._remove_path

    def _remove_path_with_cleanup_failure(path: Path) -> None:
        if path.name.startswith("source_images.bak"):
            raise OSError("simulated cleanup failure")
        real_remove_path(path)

    monkeypatch.setattr("app.admin_ops._remove_path", _remove_path_with_cleanup_failure)

    result = _swap_imported_entries(
        extracted_dir,
        data_dir,
        str(tiles_dir),
        str(data_source),
    )

    assert result["source_files"] == 1
    assert (data_source / "new.tiff").read_text() == "new"
    assert not (data_source / "old.tiff").exists()


def test_swap_imported_entries_recreates_upload_spool_dir(tmp_path) -> None:
    """The export omits ``.staging``, so the swap must recreate it or the
    running API's TMPDIR points at a missing directory (#1365)."""
    extracted_dir = tmp_path / "staging" / "data"
    extracted_source = extracted_dir / "source_images"
    extracted_source.mkdir(parents=True)
    (extracted_source / "new.tiff").write_text("new")

    data_dir = tmp_path / "data"
    data_source = data_dir / "source_images"
    data_source.mkdir(parents=True)
    (data_source / "old.tiff").write_text("old")
    (data_source / ".staging").mkdir()  # present before the restore

    result = _swap_imported_entries(
        extracted_dir,
        data_dir,
        str(data_dir / "tiles"),
        str(data_source),
    )

    assert result["source_files"] == 1
    assert (data_source / ".staging").is_dir()


def _extracted_and_data_dirs(
    tmp_path: Path,
) -> tuple[Path, Path, Path]:
    extracted_dir = tmp_path / "staging" / "data"
    extracted_source = extracted_dir / "source_images"
    extracted_source.mkdir(parents=True)
    (extracted_source / "new.tiff").write_text("new")
    data_dir = tmp_path / "data"
    data_source = data_dir / "source_images"
    data_source.mkdir(parents=True)
    return extracted_dir, data_dir, data_source


def test_swap_imported_entries_survives_spool_recreate_failure(
    tmp_path, monkeypatch
) -> None:
    """A persistent makedirs failure logs an error but does not fail the
    import — the restore succeeded, and the upload middleware recreates
    the spool dir on the next request (#1365)."""
    extracted_dir, data_dir, data_source = _extracted_and_data_dirs(tmp_path)

    monkeypatch.setattr(
        "app.admin_ops.os.makedirs",
        MagicMock(side_effect=OSError("fs offline")),
    )
    monkeypatch.setattr("app.admin_ops.time.sleep", lambda _s: None)

    result = _swap_imported_entries(
        extracted_dir,
        data_dir,
        str(data_dir / "tiles"),
        str(data_source),
    )

    assert result["source_files"] == 1
    assert (data_source / "new.tiff").read_text() == "new"


def test_swap_imported_entries_retries_transient_spool_failure(
    tmp_path, monkeypatch
) -> None:
    """A transient makedirs error retries before the swap reports success."""
    extracted_dir, data_dir, data_source = _extracted_and_data_dirs(tmp_path)

    real_makedirs = os.makedirs
    calls = []

    def _flaky_makedirs(path, **kwargs):
        calls.append(path)
        if len(calls) == 1:
            raise OSError("transient")
        return real_makedirs(path, **kwargs)

    monkeypatch.setattr("app.admin_ops.os.makedirs", _flaky_makedirs)
    monkeypatch.setattr("app.admin_ops.time.sleep", lambda _s: None)

    result = _swap_imported_entries(
        extracted_dir,
        data_dir,
        str(data_dir / "tiles"),
        str(data_source),
    )

    assert result["source_files"] == 1
    assert (data_source / ".staging").is_dir()


def test_compute_archive_sha256(tmp_path) -> None:
    payload = b"archive-bytes" * 1000
    archive = tmp_path / "a.tar.gz"
    archive.write_bytes(payload)
    assert compute_archive_sha256(archive) == hashlib.sha256(payload).hexdigest()


def test_compute_archive_sha256_cancel_event_aborts(tmp_path) -> None:
    """A set cancel event stops the hash pass instead of finishing the file."""
    archive = tmp_path / "a.tar.gz"
    archive.write_bytes(b"archive-bytes" * 1000)
    cancel_event = threading.Event()
    cancel_event.set()
    with pytest.raises(TaskCancelled):
        compute_archive_sha256(archive, cancel_event=cancel_event)


def _files_import_task_env(tmp_path):
    """Build dirs, a valid archive, and a runnable files_import task env."""
    data_dir = tmp_path / "data"
    data_dir.mkdir()
    tiles_dir = data_dir / "tiles"
    tiles_dir.mkdir()
    source_dir = data_dir / "source_images"
    source_dir.mkdir()
    tasks_dir = data_dir / "admin_tasks"
    tasks_dir.mkdir()

    payload_dir = tmp_path / "payload"
    payload_source = payload_dir / "source_images"
    payload_source.mkdir(parents=True)
    (payload_source / "new.tiff").write_text("new")
    archive = str(tmp_path / "upload.tar.gz")
    with tarfile.open(archive, "w:gz") as tar:
        tar.add(str(payload_dir), arcname="data")
    return data_dir, tiles_dir, source_dir, tasks_dir, archive


async def _run_files_import_with_checksum(tmp_path, checksum_for):
    data_dir, tiles_dir, source_dir, tasks_dir, archive = _files_import_task_env(
        tmp_path
    )
    input_checksum = checksum_for(archive) if callable(checksum_for) else checksum_for
    task = SimpleNamespace(
        id=1, task_type="files_import", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=archive,
        input_checksum=input_checksum, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    exec_result = MagicMock()
    exec_result.scalar.return_value = 99
    exec_result.scalars.return_value.first.return_value = None
    mock_session.execute.return_value = exec_result
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._IMPORT_STAGING_DIR", str(data_dir / ".import-staging")),
        patch("app.admin_ops.enqueue_admin_task", new_callable=AsyncMock, return_value=EnqueueResult("queued", "submitted")),
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tasks_dir)),
    ):
        mock_settings.data_dir = str(data_dir)
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.source_images_dir = str(source_dir)
        await run_files_import(1)
    return task, archive, source_dir


async def test_run_files_import_verifies_matching_checksum(tmp_path) -> None:
    task, archive, source_dir = await _run_files_import_with_checksum(
        tmp_path, compute_archive_sha256
    )

    assert task.status == "completed"
    assert task.input_checksum == compute_archive_sha256(archive)
    assert "Archive integrity verified" in task.log
    assert (source_dir / "new.tiff").read_text() == "new"


async def test_run_files_import_rejects_checksum_mismatch(tmp_path) -> None:
    task, archive, source_dir = await _run_files_import_with_checksum(
        tmp_path, "0" * 64
    )

    assert task.status == "failed"
    assert "no longer matches the originally uploaded file" in (
        task.error_message or ""
    )
    assert not (source_dir / "new.tiff").exists()


async def test_run_files_import_heartbeats_checksum_pass(tmp_path) -> None:
    """The archive SHA-256 pass runs under the task heartbeat wrapper."""
    data_dir, tiles_dir, source_dir, tasks_dir, archive = _files_import_task_env(
        tmp_path
    )
    task = SimpleNamespace(
        id=1, task_type="files_import", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=archive,
        input_checksum=None, error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    exec_result = MagicMock()
    exec_result.scalar.return_value = 99
    exec_result.scalars.return_value.first.return_value = None
    mock_session.execute.return_value = exec_result
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    async def pending_poll(task_id: int) -> None:
        await asyncio.Event().wait()

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch("app.admin_ops.settings") as mock_settings,
        patch("app.admin_ops._IMPORT_STAGING_DIR", str(data_dir / ".import-staging")),
        patch("app.admin_ops.enqueue_admin_task", new_callable=AsyncMock, return_value=EnqueueResult("queued", "submitted")),
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tasks_dir)),
        patch(
            "app.admin_ops._poll_task_heartbeat",
            new=AsyncMock(side_effect=pending_poll),
        ) as poll,
    ):
        mock_settings.data_dir = str(data_dir)
        mock_settings.tiles_dir = str(tiles_dir)
        mock_settings.source_images_dir = str(source_dir)
        await run_files_import(1)

    assert task.status == "completed"
    poll.assert_called_once_with(1)
    assert task.input_checksum == compute_archive_sha256(archive)


async def test_list_files_import_archives_returns_retained_uploads(tmp_path) -> None:
    tasks_dir = tmp_path / "admin_tasks"
    tasks_dir.mkdir()
    archive = tasks_dir / "import-1.tar.gz"
    archive.write_bytes(b"archive-bytes")

    task = SimpleNamespace(
        id=7,
        task_type="files_import",
        status="completed",
        progress=100,
        log="Awaiting file upload: archive.tar.gz\n",
        result_filename=None,
        result_path=None,
        input_path=str(archive),
        original_filename="archive.tar.gz",
        error_message=None,
        created_by=1,
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )

    result = MagicMock()
    result.scalars.return_value = [task]
    session = AsyncMock()
    session.execute = AsyncMock(return_value=result)

    with patch("app.admin_ops._TASKS_DIR", str(tasks_dir)):
        archives = await list_files_import_archives(session)

    assert archives == [
        {
            "archive_task_id": 7,
            "original_filename": "archive.tar.gz",
            "size_bytes": archive.stat().st_size,
            "created_at": task.created_at,
            "last_status": "completed",
        }
    ]


async def test_rerun_files_import_archive_reuses_retained_file(tmp_path) -> None:
    tasks_dir = tmp_path / "admin_tasks"
    tasks_dir.mkdir()
    archive = tasks_dir / "import-1.tar.gz"
    archive.write_bytes(b"archive-bytes")

    archive_task = SimpleNamespace(
        id=7,
        task_type="files_import",
        status="completed",
        progress=100,
        log="Awaiting file upload: archive.tar.gz\n",
        result_filename=None,
        result_path=None,
        input_path=str(archive),
        original_filename="archive.tar.gz",
        input_checksum="c" * 64,
        error_message=None,
        created_by=1,
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )

    session = AsyncMock()
    session.get = AsyncMock(return_value=archive_task)
    existing_result = MagicMock()
    existing_result.scalars.return_value.first.return_value = None
    session.execute = AsyncMock(return_value=existing_result)
    session.add = MagicMock()
    session.commit = AsyncMock()
    session.refresh = AsyncMock(side_effect=lambda obj: setattr(obj, "id", 8) or None)

    with patch("app.admin_ops._TASKS_DIR", str(tasks_dir)):
        result = await rerun_files_import_archive(session, SimpleNamespace(id=9), 7)

    assert result.id == 8
    assert result.task_type == "files_import"
    assert result.status == "pending"
    assert result.input_path == str(archive)
    assert result.original_filename == "archive.tar.gz"
    assert result.input_checksum == "c" * 64
    assert "Re-running retained archive" in result.log
    session.add.assert_called_once()
    session.commit.assert_awaited()


async def test_delete_files_import_archive_removes_retained_file(tmp_path) -> None:
    tasks_dir = tmp_path / "admin_tasks"
    tasks_dir.mkdir()
    archive = tasks_dir / "import-1.tar.gz"
    archive.write_bytes(b"archive-bytes")

    archive_task = SimpleNamespace(
        id=7,
        task_type="files_import",
        status="completed",
        progress=100,
        log="Awaiting file upload: archive.tar.gz\n",
        result_filename=None,
        result_path=None,
        input_path=str(archive),
        original_filename="archive.tar.gz",
        error_message=None,
        created_by=1,
        created_at=datetime.now(timezone.utc),
        updated_at=datetime.now(timezone.utc),
    )

    active_result = MagicMock()
    active_result.scalars.return_value.first.return_value = None
    session = AsyncMock()
    session.get = AsyncMock(return_value=archive_task)
    session.execute = AsyncMock(return_value=active_result)

    with patch("app.admin_ops._TASKS_DIR", str(tasks_dir)):
        result = await delete_files_import_archive(session, 7)

    assert result["deleted"] is True
    assert result["archive_task_id"] == 7
    assert not archive.exists()


def _retention_archive(task_id: int, path: str, created_at: datetime) -> dict[str, object]:
    return {
        "archive_task_id": task_id,
        "original_filename": f"archive-{task_id}.tar.gz",
        "size_bytes": 10,
        "created_at": created_at,
        "last_status": "completed",
    }


def test_files_import_archive_retention_policy_defaults() -> None:
    policy = files_import_archive_retention_policy()
    assert policy == {"retention_count": 0, "retention_days": 0}


async def test_enforce_retention_noop_when_policy_disabled(monkeypatch) -> None:
    monkeypatch.setattr(settings, "files_import_archive_retention_count", 0)
    monkeypatch.setattr(settings, "files_import_archive_retention_days", 0)
    session = AsyncMock()
    with patch("app.admin_ops.list_files_import_archives") as mock_list:
        assert await enforce_files_import_archive_retention(session) == []
    mock_list.assert_not_called()


async def test_enforce_retention_keeps_newest_count(monkeypatch) -> None:
    monkeypatch.setattr(settings, "files_import_archive_retention_count", 1)
    monkeypatch.setattr(settings, "files_import_archive_retention_days", 0)
    now = datetime.now(timezone.utc)
    archives = [
        _retention_archive(3, "/tasks/c.tar.gz", now),
        _retention_archive(2, "/tasks/b.tar.gz", now - timedelta(days=1)),
        _retention_archive(1, "/tasks/a.tar.gz", now - timedelta(days=2)),
    ]
    tasks = {
        1: SimpleNamespace(input_path="/tasks/a.tar.gz"),
        2: SimpleNamespace(input_path="/tasks/b.tar.gz"),
        3: SimpleNamespace(input_path="/tasks/c.tar.gz"),
    }
    session = AsyncMock()
    session.get = AsyncMock(side_effect=lambda _model, task_id: tasks.get(task_id))
    with (
        patch("app.admin_ops.list_files_import_archives", AsyncMock(return_value=archives)),
        patch("app.admin_ops.delete_files_import_archive", AsyncMock()) as mock_delete,
    ):
        deleted = await enforce_files_import_archive_retention(session)
    assert deleted == [2, 1]
    assert mock_delete.await_count == 2


async def test_enforce_retention_deletes_older_than_max_age(monkeypatch) -> None:
    monkeypatch.setattr(settings, "files_import_archive_retention_count", 0)
    monkeypatch.setattr(settings, "files_import_archive_retention_days", 7)
    now = datetime.now(timezone.utc)
    archives = [
        _retention_archive(2, "/tasks/b.tar.gz", now - timedelta(days=1)),
        _retention_archive(1, "/tasks/a.tar.gz", now - timedelta(days=30)),
    ]
    tasks = {
        1: SimpleNamespace(input_path="/tasks/a.tar.gz"),
        2: SimpleNamespace(input_path="/tasks/b.tar.gz"),
    }
    session = AsyncMock()
    session.get = AsyncMock(side_effect=lambda _model, task_id: tasks.get(task_id))
    with (
        patch("app.admin_ops.list_files_import_archives", AsyncMock(return_value=archives)),
        patch("app.admin_ops.delete_files_import_archive", AsyncMock()) as mock_delete,
    ):
        deleted = await enforce_files_import_archive_retention(session)
    assert deleted == [1]
    mock_delete.assert_awaited_once_with(session, 1)


async def test_enforce_retention_dedupes_rerun_tasks_sharing_archive(monkeypatch) -> None:
    monkeypatch.setattr(settings, "files_import_archive_retention_count", 1)
    monkeypatch.setattr(settings, "files_import_archive_retention_days", 0)
    now = datetime.now(timezone.utc)
    # Task 5 is a rerun of task 4 — both reference the same on-disk file, so
    # the shared archive counts once and survives a keep-newest-1 policy.
    archives = [
        _retention_archive(5, "/tasks/a.tar.gz", now),
        _retention_archive(4, "/tasks/a.tar.gz", now - timedelta(days=1)),
    ]
    tasks = {
        4: SimpleNamespace(input_path="/tasks/a.tar.gz"),
        5: SimpleNamespace(input_path="/tasks/a.tar.gz"),
    }
    session = AsyncMock()
    session.get = AsyncMock(side_effect=lambda _model, task_id: tasks.get(task_id))
    with (
        patch("app.admin_ops.list_files_import_archives", AsyncMock(return_value=archives)),
        patch("app.admin_ops.delete_files_import_archive", AsyncMock()) as mock_delete,
    ):
        deleted = await enforce_files_import_archive_retention(session)
    assert deleted == []
    mock_delete.assert_not_awaited()


async def test_enforce_retention_keeps_archives_in_active_use(monkeypatch) -> None:
    monkeypatch.setattr(settings, "files_import_archive_retention_count", 1)
    monkeypatch.setattr(settings, "files_import_archive_retention_days", 0)
    now = datetime.now(timezone.utc)
    archives = [
        _retention_archive(2, "/tasks/b.tar.gz", now),
        _retention_archive(1, "/tasks/a.tar.gz", now - timedelta(days=1)),
    ]
    tasks = {
        1: SimpleNamespace(input_path="/tasks/a.tar.gz"),
        2: SimpleNamespace(input_path="/tasks/b.tar.gz"),
    }
    session = AsyncMock()
    session.get = AsyncMock(side_effect=lambda _model, task_id: tasks.get(task_id))
    with (
        patch("app.admin_ops.list_files_import_archives", AsyncMock(return_value=archives)),
        patch(
            "app.admin_ops.delete_files_import_archive",
            AsyncMock(side_effect=RuntimeError("Archive is currently in use")),
        ),
    ):
        deleted = await enforce_files_import_archive_retention(session)
    assert deleted == []


def test_validate_retained_files_import_archive_path_rejects_traversal(tmp_path) -> None:
    tasks_dir = tmp_path / "admin_tasks"
    tasks_dir.mkdir()
    with patch("app.admin_ops._TASKS_DIR", str(tasks_dir)):
        with pytest.raises(ValueError, match="outside admin_tasks dir"):
            _validate_retained_files_import_archive_path(str(tmp_path / "escape.tar.gz"))

async def test_run_file_restore_success(tmp_path) -> None:
    request_file = tmp_path / "restore.json"
    request_file.write_text(
        json.dumps(
            {
                "snapshot_name": "hriv-backup-20260102-020000",
                "member_path": "data/source_images/a.jpg",
                "manifest_entry": {"size": 3, "sha256": "abc"},
            }
        )
    )
    task = SimpleNamespace(
        id=1,
        task_type="file_restore",
        status="pending",
        progress=0,
        log="",
        result_filename=None,
        result_path=None,
        input_path=str(request_file),
        error_message=None,
    )

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.commit = AsyncMock()
    mock_session.refresh = AsyncMock()
    mock_session_factory = MagicMock()
    mock_session_factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    mock_session_factory.return_value.__aexit__ = AsyncMock(return_value=False)

    with (
        patch("app.admin_ops.get_async_session", return_value=mock_session_factory),
        patch(
            "app.admin_ops.restore_snapshot_file",
            return_value={
                "snapshot_name": "hriv-backup-20260102-020000",
                "member_path": "data/source_images/a.jpg",
                "destination": "/data/source_images/a.jpg",
                "size": 3,
                "sha256": "abc",
            },
        ) as mock_restore,
    ):
        await run_file_restore(1)

    assert mock_restore.call_args.kwargs["manifest_entry"] == {
        "size": 3,
        "sha256": "abc",
    }
    assert task.status == "completed"
    assert task.progress == 100
    assert "Rebuild Tiles" in task.log
    assert not request_file.exists()


async def test_run_db_import_with_groups(tmp_path) -> None:
    """Groups and category group_ids are imported without error."""
    dump = {
        "users": [
            {"id": 1, "name": "Ins", "email": "ins@e.com", "role": "instructor"},
            {"id": 2, "name": "Stu", "email": "stu@e.com", "role": "student"},
        ],
        "groups": [
            {
                "id": 1,
                "name": "G1",
                "description": "d",
                "created_by_user_id": 1,
                "member_ids": [2],
                "instructor_ids": [1],
            }
        ],
        "categories": [
            {"id": 1, "label": "root", "parent_id": None, "group_ids": [1]},
        ],
        "images": [],
    }
    input_file = tmp_path / "groups.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))

    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "completed"
    add_calls = [c.args[0] for c in mock_session.add.call_args_list]
    assert any(type(obj).__name__ == "Group" for obj in add_calls)


async def test_run_db_export_includes_groups(tmp_path) -> None:
    """A group with members/instructors round-trips into the export dump."""
    now = datetime.now(timezone.utc)
    task = SimpleNamespace(
        id=1, task_type="db_export", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=None, error_message=None,
    )
    group = SimpleNamespace(
        id=1, name="G1", description="desc", created_by_user_id=1,
        members=[SimpleNamespace(id=2)],
        instructors=[SimpleNamespace(id=1)],
        created_at=now, updated_at=now,
    )
    release = SimpleNamespace(
        id=1,
        title="Release 1",
        message="Body text",
        kind="release",
        author_id=None,
        audience="staff",
        publish_at=now,
        expires_at=None,
        notified_at=now,
        pinned=False,
        banner=False,
        programs=[],
        groups=[SimpleNamespace(id=1)],
        created_at=now,
        updated_at=now,
    )
    call_count = 0

    async def mock_execute(stmt):
        nonlocal call_count
        call_count += 1
        result = MagicMock()
        data_map = {1: [], 2: [group], 3: [], 4: [], 5: [], 6: [], 7: [], 8: [release], 9: [], 10: [], 11: []}
        rows = data_map.get(call_count, [])
        result.scalars.return_value.all.return_value = rows
        result.mappings.return_value.all.return_value = []
        result.scalars.return_value.unique.return_value.all.return_value = rows
        return result

    mock_session = AsyncMock()
    mock_session.get = AsyncMock(return_value=task)
    mock_session.execute = AsyncMock(side_effect=mock_execute)
    mock_session.commit = AsyncMock()
    factory = MagicMock()
    factory.return_value.__aenter__ = AsyncMock(return_value=mock_session)
    factory.return_value.__aexit__ = AsyncMock(return_value=False)

    tasks_dir = str(tmp_path / "admin_tasks")
    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch("app.admin_ops._TASKS_DIR", tasks_dir),
        patch(
            "app.admin_ops._acquire_fixture_archive_lock_for_task",
            AsyncMock(return_value=MagicMock()),
        ),
        patch(
            "app.admin_ops.release_rebuild_fixture_archive_lock",
            new_callable=AsyncMock,
        ),
    ):
        await run_db_export(1)

    assert task.status == "completed"
    export_path = os.path.join(tasks_dir, task.result_filename)
    with open(export_path) as f:
        dump = json.load(f)
    assert dump["groups"][0]["member_ids"] == [2]
    assert dump["groups"][0]["instructor_ids"] == [1]
    assert dump["announcements"][0]["title"] == "Release 1"
    assert dump["announcements"][0]["group_ids"] == [1]


# ── run_rebuild_tiles tests (issue #735) ───────────────────


def _rebuild_task(input_path=None):
    return SimpleNamespace(
        id=1, task_type="rebuild_tiles", status="pending", progress=0, log="",
        result_filename=None, result_path=None, input_path=input_path,
        error_message=None,
    )


def _rebuild_factory(task):
    """Single-session factory mock for run_rebuild_tiles tests."""
    session = AsyncMock()
    session.get = AsyncMock(return_value=task)
    session.refresh = AsyncMock()
    session.commit = AsyncMock()
    session.rollback = AsyncMock()
    factory = MagicMock()
    factory.return_value.__aenter__ = AsyncMock(return_value=session)
    factory.return_value.__aexit__ = AsyncMock(return_value=False)
    return session, factory


async def test_run_rebuild_tiles_task_not_found() -> None:
    """A missing task id logs and returns without raising."""
    session, factory = _rebuild_factory(None)
    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_rebuild_tiles(999)


async def test_run_rebuild_tiles_noop_when_nothing_selected() -> None:
    """When no tile sets need rebuilding the task completes with a no-op log."""
    task = _rebuild_task()
    session, factory = _rebuild_factory(task)

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch("app.processing.select_rebuild_targets", AsyncMock(return_value=[])),
        patch("app.processing.rebuild_source_image_tiles", AsyncMock()) as mock_rebuild,
    ):
        await run_rebuild_tiles(1)

    assert task.status == "completed"
    assert task.progress == 100
    assert "Nothing to rebuild" in task.log
    mock_rebuild.assert_not_awaited()


async def test_run_rebuild_tiles_reports_per_image_failures() -> None:
    """A failing image is logged but does not abort the batch.

    The runner re-fetches each ``SourceImage`` by id every iteration so a
    per-image ``session.rollback()`` (which expires the identity map) cannot
    break later images — verified here by asserting one ``session.get`` per
    target source id.
    """
    task = _rebuild_task()
    session, factory = _rebuild_factory(task)
    targets = [
        SimpleNamespace(id=1, image_id=10),
        SimpleNamespace(id=2, image_id=20),
        SimpleNamespace(id=3, image_id=30),
    ]
    source_get_ids: list[int] = []

    def get_side_effect(model, ident):
        # AdminTask lookups return the task; SourceImage lookups return a
        # fresh ORM-like object, mirroring a real re-fetch after rollback.
        if getattr(model, "__name__", "") == "SourceImage":
            source_get_ids.append(ident)
            return SimpleNamespace(id=ident, image_id=ident * 10)
        return task

    session.get = AsyncMock(side_effect=get_side_effect)
    # Source #2 fails; #1 and #3 succeed.
    rebuild_mock = AsyncMock(side_effect=[None, RuntimeError("vips boom"), None])

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch(
            "app.processing.select_rebuild_targets",
            AsyncMock(return_value=targets),
        ),
        patch("app.processing.rebuild_source_image_tiles", rebuild_mock),
    ):
        await run_rebuild_tiles(1)

    assert task.status == "completed"
    assert task.progress == 100
    assert "Rebuilt 2 of 3 tile set(s); 1 failed." in task.log
    assert "ERROR rebuilding source #2" in task.log
    assert rebuild_mock.await_count == 3
    # Each source is re-fetched exactly once, even after the failure rollback.
    assert source_get_ids == [1, 2, 3]


async def test_run_rebuild_tiles_heartbeats_during_long_image() -> None:
    """A serial image rebuild stays active while generation is in progress."""
    task = _rebuild_task()
    session, factory = _rebuild_factory(task)
    source = SimpleNamespace(id=1, image_id=10)
    session.get = AsyncMock(
        side_effect=lambda model, _ident: (
            source
            if getattr(model, "__name__", "") == "SourceImage"
            else task
        )
    )
    heartbeat_started = asyncio.Event()

    async def poll_rebuild_task(_task_id: int) -> None:
        heartbeat_started.set()
        await asyncio.Event().wait()

    async def rebuild_source_image_tiles(_session, _source) -> None:
        await heartbeat_started.wait()

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch(
            "app.processing.select_rebuild_targets",
            AsyncMock(return_value=[source]),
        ),
        patch(
            "app.processing.rebuild_source_image_tiles",
            side_effect=rebuild_source_image_tiles,
        ),
        patch(
            "app.admin_ops._poll_task_heartbeat",
            side_effect=poll_rebuild_task,
        ) as poll,
    ):
        await run_rebuild_tiles(1)

    assert task.status == "completed"
    poll.assert_awaited_once_with(1)


async def test_run_rebuild_tiles_skips_source_deleted_mid_batch() -> None:
    """A source that vanishes mid-batch is skipped, not rebuilt."""
    task = _rebuild_task()
    session, factory = _rebuild_factory(task)
    targets = [SimpleNamespace(id=1, image_id=10), SimpleNamespace(id=2, image_id=20)]

    def get_side_effect(model, ident):
        if getattr(model, "__name__", "") == "SourceImage":
            # Source #2 was deleted after selection.
            return None if ident == 2 else SimpleNamespace(id=ident, image_id=ident * 10)
        return task

    session.get = AsyncMock(side_effect=get_side_effect)
    rebuild_mock = AsyncMock(return_value=None)

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch(
            "app.processing.select_rebuild_targets",
            AsyncMock(return_value=targets),
        ),
        patch("app.processing.rebuild_source_image_tiles", rebuild_mock),
    ):
        await run_rebuild_tiles(1)

    assert task.status == "completed"
    assert "Rebuilt 1 of 2 tile set(s); 1 failed." in task.log
    assert "Skipped source #2: no longer exists." in task.log
    assert rebuild_mock.await_count == 1


async def test_run_rebuild_tiles_logs_explicit_empty_image_ids() -> None:
    """An explicit empty image_ids list is shown in the log (not omitted)."""
    task = _rebuild_task(input_path="/tmp/rebuild-params.json")
    session, factory = _rebuild_factory(task)

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch("app.admin_ops.os.path.exists", return_value=True),
        patch(
            "app.admin_ops._read_file",
            return_value='{"scope": "missing_stale", "image_ids": []}',
        ),
        patch("app.admin_ops.os.unlink"),
        patch("app.processing.select_rebuild_targets", AsyncMock(return_value=[])),
    ):
        await run_rebuild_tiles(1)

    assert task.status == "completed"
    assert "image_ids: []" in task.log


async def test_run_rebuild_tiles_invalid_scope_fails_task() -> None:
    """An invalid scope in the params file fails the task fatally."""
    task = _rebuild_task(input_path="/tmp/rebuild-params.json")
    session, factory = _rebuild_factory(task)

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch("app.admin_ops.os.path.exists", return_value=True),
        patch("app.admin_ops._read_file", return_value='{"scope": "bogus"}'),
        patch("app.admin_ops.os.unlink"),
    ):
        await run_rebuild_tiles(1)

    assert task.status == "failed"
    assert "Unknown rebuild scope" in (task.error_message or "")


async def test_run_rebuild_tiles_marks_interrupted_task_failed() -> None:
    """Worker interruption should fail the task instead of leaving it running."""
    task = _rebuild_task()
    session, factory = _rebuild_factory(task)
    targets = [SimpleNamespace(id=161, image_id=162)]
    session.get = AsyncMock(side_effect=[task, SimpleNamespace(id=161, image_id=162), task])

    with (
        patch("app.admin_ops.get_async_session", return_value=factory),
        patch(
            "app.processing.select_rebuild_targets",
            AsyncMock(return_value=targets),
        ),
        patch(
            "app.processing.rebuild_source_image_tiles",
            AsyncMock(side_effect=asyncio.CancelledError()),
        ),
    ):
        with pytest.raises(asyncio.CancelledError):
            await run_rebuild_tiles(1)

    assert task.status == "failed"
    assert "Worker interrupted while processing source #161." == task.error_message
    assert "rerun the task to continue" in task.log


# ── _queue_rebuild_tiles_after_import tests ────────────────


def _queue_session_factory(existing=None, insert_id=99, raise_on_insert=False):
    """Factory mock for _queue_rebuild_tiles_after_import tests."""
    session = AsyncMock()
    exec_result = MagicMock()
    exec_result.scalar.return_value = insert_id
    exec_result.scalars.return_value.first.return_value = existing

    call_count = 0

    async def _execute(stmt):
        nonlocal call_count
        call_count += 1
        if raise_on_insert and call_count == 4:
            raise RuntimeError("insert failed")
        return exec_result

    session.execute = AsyncMock(side_effect=_execute)
    session.commit = AsyncMock()
    session_factory = MagicMock()
    session_factory.return_value.__aenter__ = AsyncMock(return_value=session)
    session_factory.return_value.__aexit__ = AsyncMock(return_value=False)
    return session, session_factory


async def test_queue_rebuild_tiles_after_import_skips_active_and_cleans_params(tmp_path) -> None:
    """When a rebuild task is already active, the params file is cleaned up."""
    import_task = SimpleNamespace(
        input_path=str(tmp_path / "import.tar.gz"),
        created_by=1,
    )
    existing = AdminTask(
        id=77,
        task_type="rebuild_tiles",
        status="running",
    )
    _, session_factory = _queue_session_factory(existing=existing)

    with (
        patch("app.admin_ops.get_async_session", return_value=session_factory),
        patch("app.admin_ops.enqueue_admin_task", new_callable=AsyncMock) as mock_enqueue,
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tmp_path)),
    ):
        message = await _queue_rebuild_tiles_after_import(import_task)

    assert "already active (task #77)" in message
    assert not any(tmp_path.glob("rebuild-after-import-*.json"))
    mock_enqueue.assert_not_awaited()


async def test_queue_rebuild_tiles_after_import_skips_active_durable_job(
    tmp_path,
) -> None:
    import_task = SimpleNamespace(
        input_path=str(tmp_path / "import.tar.gz"),
        created_by=1,
    )
    _, session_factory = _queue_session_factory()

    with (
        patch("app.admin_ops.get_async_session", return_value=session_factory),
        patch(
            "app.admin_ops.find_active_rebuild",
            new_callable=AsyncMock,
            return_value=SimpleNamespace(
                kind="job",
                id=88,
                status="running",
            ),
        ),
        patch("app.admin_ops.enqueue_admin_task", new_callable=AsyncMock) as mock_enqueue,
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tmp_path)),
    ):
        message = await _queue_rebuild_tiles_after_import(import_task)

    assert "already active (job #88)" in message
    assert not any(tmp_path.glob("rebuild-after-import-*.json"))
    mock_enqueue.assert_not_awaited()


async def test_queue_rebuild_tiles_after_import_marks_failed_on_enqueue_error(tmp_path) -> None:
    """When enqueue fails, the pending task is marked failed and params are removed."""
    import_task = SimpleNamespace(
        input_path=str(tmp_path / "import.tar.gz"),
        created_by=1,
    )
    session, session_factory = _queue_session_factory(insert_id=99)

    with (
        patch("app.admin_ops.get_async_session", return_value=session_factory),
        patch("app.admin_ops.enqueue_admin_task", new_callable=AsyncMock, return_value=EnqueueResult("fallback", "queue_unavailable")),
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tmp_path)),
    ):
        message = await _queue_rebuild_tiles_after_import(import_task)

    assert "Could not queue automatic tile rebuild" in message
    assert not any(tmp_path.glob("rebuild-after-import-*.json"))
    assert session.execute.await_count == 5  # lock, two selects, insert, update
    session.commit.assert_awaited()


async def test_queue_rebuild_tiles_after_import_logs_expected_rejection_without_traceback(
    tmp_path,
    caplog,
) -> None:
    """Required-mode queue rejection is warning-level without a traceback."""
    import logging

    import_task = SimpleNamespace(
        input_path=str(tmp_path / "import.tar.gz"),
        created_by=1,
    )
    session, session_factory = _queue_session_factory(insert_id=99)

    with (
        patch("app.admin_ops.get_async_session", return_value=session_factory),
        patch(
            "app.admin_ops.enqueue_admin_task",
            new_callable=AsyncMock,
            side_effect=TaskQueueUnavailableError("queue_unavailable"),
        ),
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tmp_path)),
        caplog.at_level(logging.WARNING, logger="app.admin_ops"),
    ):
        message = await _queue_rebuild_tiles_after_import(import_task)

    assert "Could not queue automatic tile rebuild" in message
    rejection_records = [
        record
        for record in caplog.records
        if record.message.startswith("Failed to enqueue rebuild task")
    ]
    assert rejection_records
    assert all(record.exc_info is None for record in rejection_records)
    assert session.execute.await_count == 5


async def test_queue_rebuild_tiles_after_import_queues_on_success(tmp_path) -> None:
    """A new rebuild task is created and enqueued when Redis is available."""
    import_task = SimpleNamespace(
        input_path=str(tmp_path / "import.tar.gz"),
        created_by=1,
    )
    session, session_factory = _queue_session_factory(insert_id=99)

    with (
        patch("app.admin_ops.get_async_session", return_value=session_factory),
        patch("app.admin_ops.enqueue_admin_task", new_callable=AsyncMock, return_value=EnqueueResult("queued", "submitted")),
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tmp_path)),
    ):
        message = await _queue_rebuild_tiles_after_import(import_task)

    assert "Tile rebuild task #99 was queued automatically" in message
    params_files = list(tmp_path.glob("rebuild-after-import-*.json"))
    assert len(params_files) == 1
    with open(params_files[0], "r", encoding="utf-8") as f:
        assert json.load(f)["scope"] == "missing_stale"
    assert session.execute.await_count == 4  # lock, two selects, insert


async def test_queue_rebuild_tiles_after_import_falls_back_to_background_tasks(tmp_path) -> None:
    """When Redis is unavailable and a BackgroundTasks object is available,
    the rebuild is scheduled to run in-process after the import completes."""
    import_task = SimpleNamespace(
        input_path=str(tmp_path / "import.tar.gz"),
        created_by=1,
    )
    session, session_factory = _queue_session_factory(insert_id=99)
    bg = MagicMock()

    with (
        patch("app.admin_ops.get_async_session", return_value=session_factory),
        patch("app.admin_ops.enqueue_admin_task", new_callable=AsyncMock, return_value=EnqueueResult("fallback", "queue_unavailable")),
        patch("app.admin_ops._ensure_tasks_dir", return_value=str(tmp_path)),
    ):
        message = await _queue_rebuild_tiles_after_import(import_task, bg)

    assert "Tile rebuild task #99 was scheduled to run automatically" in message
    assert session.execute.await_count == 4  # lock, two selects, insert
    bg.add_task.assert_called_once_with(run_rebuild_tiles, 99)
    # Params file is left for the in-process runner to consume and delete.
    params_files = list(tmp_path.glob("rebuild-after-import-*.json"))
    assert len(params_files) == 1


# ── _run_with_cancel_poll ─────────────────────────────────


def _make_cancel_poll_tasks(worker_coro, poll_coro):
    return (
        asyncio.ensure_future(worker_coro),
        asyncio.ensure_future(poll_coro),
    )


async def test_run_with_cancel_poll_worker_wins() -> None:
    async def worker() -> int:
        return 42

    async def poll() -> None:
        await asyncio.sleep(60)

    worker_task, poll_task = _make_cancel_poll_tasks(worker(), poll())
    result = await _run_with_cancel_poll(
        worker_task, poll_task,
        cancel_event=threading.Event(),
        grace_timeout_log="grace timeout",
    )
    assert result == 42


async def test_run_with_cancel_poll_worker_exception_propagates() -> None:
    async def worker() -> None:
        raise RuntimeError("boom")

    async def poll() -> None:
        await asyncio.sleep(60)

    worker_task, poll_task = _make_cancel_poll_tasks(worker(), poll())
    with pytest.raises(RuntimeError, match="boom"):
        await _run_with_cancel_poll(
            worker_task, poll_task,
            cancel_event=threading.Event(),
            grace_timeout_log="grace timeout",
        )


async def test_run_with_cancel_poll_cancellation_returns_result() -> None:
    cancel_event = threading.Event()

    async def worker() -> str:
        while not cancel_event.is_set():
            await asyncio.sleep(0.01)
        return "partial"

    async def poll() -> None:
        return None  # cancellation detected immediately

    worker_task, poll_task = _make_cancel_poll_tasks(worker(), poll())
    result = await _run_with_cancel_poll(
        worker_task, poll_task,
        cancel_event=cancel_event,
        grace_timeout_log="grace timeout",
        return_result_on_cancel=True,
    )
    assert result == "partial"


async def test_run_with_cancel_poll_cancellation_raises_task_cancelled() -> None:
    cancel_event = threading.Event()

    async def worker() -> None:
        while not cancel_event.is_set():
            await asyncio.sleep(0.01)

    async def poll() -> None:
        return None

    worker_task, poll_task = _make_cancel_poll_tasks(worker(), poll())
    with pytest.raises(TaskCancelled):
        await _run_with_cancel_poll(
            worker_task, poll_task,
            cancel_event=cancel_event,
            grace_timeout_log="grace timeout",
        )


async def test_run_with_cancel_poll_grace_timeout_raises_task_cancelled() -> None:
    """A worker that ignores the cancel event is cancelled after the grace
    period and the caller still gets ``TaskCancelled`` (not CancelledError)."""

    async def worker() -> None:
        await asyncio.sleep(60)  # never observes the cancel event

    async def poll() -> None:
        return None

    worker_task, poll_task = _make_cancel_poll_tasks(worker(), poll())
    with pytest.raises(TaskCancelled):
        await _run_with_cancel_poll(
            worker_task, poll_task,
            cancel_event=threading.Event(),
            grace_timeout_log="grace timeout",
            shutdown_grace=0.05,
        )
    await asyncio.wait([worker_task])
    assert worker_task.cancelled()


async def test_run_with_cancel_poll_poller_error_reraised() -> None:
    cancel_event = threading.Event()

    async def worker() -> None:
        while not cancel_event.is_set():
            await asyncio.sleep(0.01)

    async def poll() -> None:
        raise ConnectionError("db gone")

    worker_task, poll_task = _make_cancel_poll_tasks(worker(), poll())
    with pytest.raises(ConnectionError, match="db gone"):
        await _run_with_cancel_poll(
            worker_task, poll_task,
            cancel_event=cancel_event,
            grace_timeout_log="grace timeout",
        )
    assert cancel_event.is_set()


async def test_run_with_cancel_poll_poller_error_not_masked_by_worker() -> None:
    """The poller's exception wins even if the worker also fails during the
    shutdown grace period."""
    cancel_event = threading.Event()

    async def worker() -> None:
        while not cancel_event.is_set():
            await asyncio.sleep(0.01)
        raise RuntimeError("worker failed during shutdown")

    async def poll() -> None:
        raise ConnectionError("db gone")

    worker_task, poll_task = _make_cancel_poll_tasks(worker(), poll())
    with pytest.raises(ConnectionError, match="db gone"):
        await _run_with_cancel_poll(
            worker_task, poll_task,
            cancel_event=cancel_event,
            grace_timeout_log="grace timeout",
        )


async def test_run_with_cancel_poll_poller_error_grace_timeout() -> None:
    """A slow worker after a poller error is cancelled; the poller error is
    still the exception the caller sees."""

    async def worker() -> None:
        await asyncio.sleep(60)

    async def poll() -> None:
        raise ConnectionError("db gone")

    worker_task, poll_task = _make_cancel_poll_tasks(worker(), poll())
    with pytest.raises(ConnectionError, match="db gone"):
        await _run_with_cancel_poll(
            worker_task, poll_task,
            cancel_event=threading.Event(),
            grace_timeout_log="grace timeout",
            shutdown_grace=0.05,
        )
    await asyncio.wait([worker_task])
    assert worker_task.cancelled()


# ── _announcement_rows_from_dump (#1833) ──────────────────────


def test_announcement_rows_from_new_dump_passthrough() -> None:
    from app.admin_ops import _announcement_rows_from_dump

    rows = [{"id": 3, "kind": "event", "audience": "targeted", "program_ids": [1]}]
    dump = {"announcements": rows, "changelog_entries": [{"id": 9}], "announcement": {"message": "x"}}
    assert _announcement_rows_from_dump(dump) == rows
    assert _announcement_rows_from_dump({"announcements": []}) == []


def test_announcement_rows_from_legacy_dump_maps_changelog_and_banner() -> None:
    from app.admin_ops import _announcement_rows_from_dump

    dump = {
        "changelog_entries": [
            {
                "id": 2,
                "title": "Release 2",
                "body": "Notes",
                "published_at": "2025-01-02T00:00:00+00:00",
                "created_at": None,
                "updated_at": "2025-01-03T00:00:00+00:00",
            }
        ],
        "announcement": {
            "message": "Maintenance tonight",
            "enabled": True,
            "created_at": "2025-01-01T00:00:00+00:00",
            "updated_at": "2025-01-01T00:00:00+00:00",
        },
    }
    rows = _announcement_rows_from_dump(dump)
    assert rows[0] == {
        "id": 2,
        "title": "Release 2",
        "message": "Notes",
        "kind": "release",
        "audience": "staff",
        "author_id": None,
        "publish_at": "2025-01-02T00:00:00+00:00",
        "notified_at": "2025-01-02T00:00:00+00:00",
        "created_at": "2025-01-02T00:00:00+00:00",
        "updated_at": "2025-01-03T00:00:00+00:00",
    }
    banner = rows[1]
    assert banner["id"] == 3  # next free id after the release notes
    assert banner["kind"] == "notice"
    assert banner["audience"] == "everyone"
    assert banner["banner"] is True
    assert banner["publish_at"] == "2025-01-01T00:00:00+00:00"


def test_announcement_rows_from_legacy_dump_skips_blank_or_disabled_banner() -> None:
    from app.admin_ops import _announcement_rows_from_dump

    assert _announcement_rows_from_dump({"announcement": {"message": "  ", "enabled": True}}) == []
    (row,) = _announcement_rows_from_dump(
        {"announcement": {"message": "Draft", "enabled": False, "created_at": "2025-01-01T00:00:00+00:00"}}
    )
    assert row["id"] == 1
    assert row["publish_at"] is None
    assert row["notified_at"] is None
    assert _announcement_rows_from_dump({}) == []


def test_seed_announcement_seen_mirrors_migration_for_legacy_dumps() -> None:
    from app.admin_ops import _seed_announcement_seen

    rows = [
        {"id": 1, "kind": "release", "notified_at": "2025-01-02T00:00:00+00:00"},
        {"id": 2, "kind": "release", "notified_at": "2025-02-01T00:00:00+00:00"},
        {"id": 3, "kind": "notice", "notified_at": "2025-01-01T00:00:00+00:00"},
    ]
    meta = {"theme": "dark", "changelog_last_read_at": "2025-01-15T00:00:00+00:00"}
    out = _seed_announcement_seen(meta, rows)
    assert out == {
        "theme": "dark",
        "changelog_last_read_at": "2025-01-15T00:00:00+00:00",
        "announcement_seen": {"1": "2025-01-02T00:00:00+00:00"},
    }
    # Untouched when there is no watermark / nothing to seed.
    assert _seed_announcement_seen({"theme": "light"}, rows) == {"theme": "light"}
    assert _seed_announcement_seen(None, rows) is None
    assert _seed_announcement_seen(
        {"changelog_last_read_at": "2024-01-01T00:00:00+00:00"}, rows
    ) == {"changelog_last_read_at": "2024-01-01T00:00:00+00:00"}


async def test_run_db_import_legacy_dump_seeds_announcement_seen(tmp_path) -> None:
    """Old dumps: users' ``changelog_last_read_at`` seeds ``announcement_seen``."""
    dump = _full_dump()
    dump["users"][0]["metadata"] = {
        "theme": "dark",
        "changelog_last_read_at": "2025-01-10T00:00:00+00:00",
    }
    input_file = tmp_path / "legacy.json"
    input_file.write_text(json.dumps(dump))
    task = _make_import_task(str(input_file))
    mock_session, factory = _make_import_session(task)

    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(1)

    assert task.status == "completed"
    add_calls = [c.args[0] for c in mock_session.add.call_args_list]
    user = next(
        obj for obj in add_calls
        if type(obj).__name__ == "User" and obj.id == dump["users"][0]["id"]
    )
    assert user.metadata_["theme"] == "dark"
    assert user.metadata_["announcement_seen"] == {"1": "2025-01-02T00:00:00+00:00"}


def test_one_reaction_per_reader_keeps_newest_row_per_reader() -> None:
    from app.admin_ops import one_reaction_per_reader

    rows = [
        {"id": 1, "announcement_id": 10, "user_id": 5, "emoji": "heart"},
        {"id": 3, "announcement_id": 10, "user_id": 5, "emoji": "hooray"},
        {"id": 2, "announcement_id": 10, "user_id": 6, "emoji": "heart"},
        {"id": 4, "announcement_id": 11, "user_id": 5, "emoji": "eyes"},
    ]
    kept = one_reaction_per_reader(rows)
    assert [(r["id"], r["emoji"]) for r in kept] == [(2, "heart"), (3, "hooray"), (4, "eyes")]
