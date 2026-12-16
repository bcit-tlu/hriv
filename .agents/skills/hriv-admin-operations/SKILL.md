---
name: hriv-admin-operations
description: Work on HRIV admin workflows including database export/import, filesystem export/import, AdminTask lifecycle, task cancellation, stale task reconciliation, background task workers, changelog entries, announcements, maintenance mode, issue reports, admin UI, and admin operation tests.
---

# HRIV Admin Operations

Use this skill for administrator-facing operations and long-running task flows.

## Start Here

1. Read `references/admin-operations-map.md`.
2. Read `../../../docs/admin-import-export.md` for task lifecycle, cancellation,
   import transaction boundaries, and export/import ordering.
3. Read `../../../docs/announcements.md` when changing announcements, release
   notes, the bell/banner/notices UI, or seen-state behavior.
4. Use `$hriv-backend-api` for router/schema/model changes and
   `$hriv-frontend-ui` for admin UI changes.

## Fragile Contracts

- Image/source-image JSON exports write `description` and `instructor_note`
  (#1925). Import falls back from empty `description` to legacy `note`;
  images additionally fall back to `origin`. Missing instructor notes stay null.
  Older HRIV versions can import new dumps but silently omit both image text
  fields rather than rejecting the archive. Resumed pre-split bulk
  jobs also retain a legacy `note` fallback. Cover both formats with
  `test_admin_ops.py` / `test_bulk_import_jobs.py`; see
  `docs/admin-import-export.md` before changing archive compatibility.

- `AdminTask` active statuses block another task of the same type.
- Filesystem import starts in `uploading`; the upload endpoint atomically moves
  it to `pending` so cancellation remains race-safe. Small archives use a single
  raw `PUT` with `application/octet-stream`; multipart form uploads are rejected
  with 415, and a declared `Content-Length` that exceeds free space on the
  admin-tasks volume fails fast with 507 before streaming begins. Archives larger
  than 10 MiB use a resumable chunked flow: `GET /tasks/{id}/upload` returns the
  current offset, `PATCH /tasks/{id}/upload` appends a chunk with `Upload-Offset`
  and `Upload-Length` headers, and `POST /tasks/{id}/upload/finalize` transitions
  the task to `pending` once the total bytes match. Offset mismatches return 409
  with `bytes_received` so the client can resume without re-sending data.
- Filesystem import stages on the data volume via `IMPORT_STAGING_DIR` (default
  `<data_dir>/.import-staging`) and swaps exported top-level entries into `/data`
  one by one; do not reintroduce `/tmp` staging or whole-directory restore/copy
  behavior. Retained filesystem-import archives stay on disk for reruns; an
  optional retention policy (`FILES_IMPORT_ARCHIVE_RETENTION_COUNT` /
  `FILES_IMPORT_ARCHIVE_RETENTION_DAYS`, both `0` = keep forever) prunes them
  after each successful import and at startup via
  `enforce_files_import_archive_retention`, which reuses the safe
  `delete_files_import_archive` path so active archives are never removed.
  The active policy is exposed at
  `GET /admin/tasks/files-import/archive-retention` and surfaced in the admin
  UI beside the cumulative-usage summary.
  Filesystem exports embed a JSON manifest (`hriv-manifest.json`,
  `format_version`/`hriv_version`/`export_type`/`created_at`) at the archive
  root; imports validate it before swapping entries into `/data` and reject
  unsupported format versions with a clear error, while manifest-less legacy
  archives (e.g. previously retained ones) still import as format v0 with a
  warning. See `docs/admin-import-export.md#archive-manifest-and-format-versioning`.
  The SHA-256 of an import archive is recorded on its `AdminTask`
  (`admin_tasks.input_checksum`) on first import; reruns of a retained archive
  inherit the checksum and are rejected before extraction if the on-disk file
  no longer matches. See
  `docs/admin-import-export.md#retained-archive-integrity-verification`.
  The import also uses a
  coarse compressed-size preflight plus a runtime free-space floor so highly
  compressible archives still fail before the swap if the staging volume runs
  low. Because entries are moved with `os.rename`, `IMPORT_STAGING_DIR` must be
  on the same filesystem as `data_dir`; a `st_dev` check at the start of the
  import fails fast with a clear error if it is overridden to a different volume
  (instead of a cryptic `EXDEV` mid-swap). The admin UI shows cumulative
  retained-archive storage usage (count + total size) so operators can gauge
  reclaimable space.
- `run_db_import` uses separate status and data sessions so progress commits
  while destructive data import remains atomic.
- Keep DB import delete/insert ordering aligned with foreign keys, groups,
  categories, images, source images, collections (and their image/program/group
  junctions, deleted first and inserted after `source_images`), and
  announcements (their program/group junctions, reactions and `content_media`
  are deleted before `announcements` and inserted after it). Pre-0042 dumps
  (`changelog_entries` + `announcement` singleton) are still importable via
  `_announcement_rows_from_dump` / `_seed_announcement_seen` in `admin_ops.py`.
- Reset PostgreSQL sequences after import.
- `reconcile_stale_tasks` must remain multi-replica safe by using freshness on
  `updated_at`.
- `rebuild_tiles` regenerates tiles from preserved source images. Selection is
  filesystem-aware (checks the on-disk `image.dzi`, not just DB provenance),
  only rebuilds the authoritative source per image, generates into a temp dir
  then atomically swaps, commits per image, isolates per-image failures, and is
  idempotent (skips already-current tiles unless `scope = all`). See
  `../../../docs/admin-import-export.md#rebuild-tiles` and
  `../../../docs/tile-cache-provenance.md`.
- Durable parallel rebuilds (#1191) use `Job`/`JobItem` rows behind
  `REBUILD_PARALLEL_ENABLED` (requires `TASK_EXECUTION_MODE=required`). Admin
  API lives in `routers/jobs.py`: `POST /api/jobs/rebuild-tiles` (409 when
  disabled or another rebuild is active), bounded item paging at
  `GET /api/jobs/{id}/items`, idempotent `POST .../cancel`, and
  `.../items/{id}/retry` + `.../retry-failed`. The Admin UI's `Parallel tile
rebuilds` section polls `GET /api/jobs/` every 2 s only while a rebuild job
  is active and lazy-loads failed items 50 per page. The serial
  `POST /api/admin/tasks/rebuild-tiles` path is unchanged and remains the
  fallback. Durable rebuilds emit the `hriv.tile_rebuild.*` metrics and
  `rebuild.*` log events documented in `../../../docs/jobs.md`; the
  deterministic scale seeder is `python -m app.rebuild_fixture --count N`
  (`--purge` to remove; both refuse while any rebuild is active). Seeding first
  decodes the embedded TIFF with runtime libvips and must fail before mutation if
  the payload is invalid. Admin JSON exports omit its rows, and fixture mutation,
  filesystem export, and backup inventory share an exclusive source-volume lock
  and fail closed while its source directory exists. See
  `../../../docs/jobs.md` and
  `../../../docs/backup-restore-runbook.md`.
- Production-shaped rebuild rehearsals must treat worker HPA scale-down as a
  worker-loss scenario. The chart's 3600-second scale-down stabilization
  window and the 3600-second child timeout / 3900-second lease (raised from
  1800/2100 in #1333 after the repeat rehearsal exhausted the shorter
  timeout) both passed the third #1189 rehearsal (2026-09-19) with zero
  terminal failures and no involuntary worker loss across a ~2h9m
  observation. `REBUILD_PARALLEL_ENABLED` is now the deployed default for
  `latest` via the `flux-fleet` cluster overlay (chart default remains
  `false`; `stable` passed a bounded validation 2026-09-22 and awaits a
  weekend `scope=all` run before the overlay decision). Do not
  shorten the HPA window or the timeout/lease pair below these measured
  values without another worker-loss/timeout rehearsal.

## Validation

Common targeted tests:

```bash
cd backend && poetry run pytest tests/test_admin_ops.py tests/test_router_admin.py
```

For admin UI changes, also run the relevant frontend component tests and use
`$testing-hriv` for browser flows when behavior crosses the API/UI boundary.

## Image recycle-bin archive fields

`admin_ops.py` archives `images.deleted_at`, `deleted_by_user_id`,
`deleted_from_label`, and `deleted_from_home_collection_id`. Restore older image
rows with missing fields as null; cover both populated and legacy rows in
`tests/test_admin_ops.py`. Keep archive round-tripping separate from the
unflagged live-image gate on ordinary API reads and writes (#2106).

The admin bin API (#2107) restores images or purges them
permanently. Purge removes associated source rows and cleans up files after
the DB commit. Since #2111 it is the only permanent image delete path.
See [Recycle bin](../../../docs/recycle-bin.md).
Images binned by category deletion require an explicit restore destination
because the original category is gone (#2108).
In the SPA, admins use **Admin → Recently deleted** (#2109).
The destination picker only redirects images whose original home is gone
or ineligible, and **Empty** purges only the IDs included in its confirmation.

## Saved-view archive additions

`COLLECTION_DOMAINS_ENABLED` adds a preflight before replacement. Keep
the API and worker settings aligned. Exercise `test_admin_ops.py` and
`test_import_collection_homes_db.py` with a disposable migrated database:
the latter replaces database contents and checks rejected archives leave
existing images intact. See [archive preflight](../../../docs/admin-import-export.md#collection-domain-preflight).

New database dumps carry top-level `access_model: "access_levels"`.
`admin_ops.py` detects its absence and calls `apply_legacy_access_model` from
`access_levels.py` after loading rows and owner/scope junctions. Its shared
statements must match migration `0051_access_levels`; legacy collection access
is sanitized before insertion to satisfy the new CHECKs. Preserve marked
archive behavior rather than replaying the legacy conversion unconditionally.
Run `test_admin_ops.py` and PostgreSQL-backed `test_migration_access_levels.py`
(`TEST_DATABASE_URL`) for marked/unmarked imports and migration parity.

`board_archives.py` owns flag-independent export/import ordering for Boards,
Markers and their six association tables, including `marker_favourites`.
Keep numeric sequence resets in `admin_ops.py` aligned. Older dumps without
saved-view tables restore no saved views. For archives with Markers but no
`marker_favourites` key, import legacy starred Markers as favourites for
their owners; a missing `board_markers.is_pointer` defaults to false.
`snapshot_files.py` selects only authoritative Marker/slot JPEGs inside the otherwise
excluded tile root. Restores merge these via the existing rollback-capable renames;
same-source tile rebuild promotion must retain both namespaces. Run admin_ops,
collection_slots, snapshot_files and processing regressions plus the full backend.
