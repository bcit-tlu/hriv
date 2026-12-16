# Domain model reference

A quick reference to the data model before changing schemas or migrations. All
models live in `backend/app/models.py`. **Alembic is the sole source of truth for
the schema** — change the model _and_ generate a migration in the same PR (see
[`AGENTS.md`](../AGENTS.md) → Database schema changes and `backend/README.md`).

## Entities

### Marker and Board _(added in `0046_inuksuks_and_boards`; `boards.hidden` in `0051_access_levels`; per-user `marker_favourites` in `0054_marker_favourites`)_

- **Marker** (`markers`): a bookmark on one image, with required `title`
  (255 characters), `x`, `y`, and `zoom`; `rotation` defaults to zero.
  Optional `description` and `thumb` store text and a cropped thumbnail path.
  `sort_order` defaults to zero; `version` to one
  (optimistic concurrency). `image_id` is indexed and **CASCADE** on image
  deletion. `created_by_user_id` is nullable creator audit (**SET NULL**).
  Per-user favourites live in `marker_favourites(user_id, marker_id, created_at)`
  (composite PK, **CASCADE** FKs, `marker_id` indexed; migrated from the former
  shared `markers.favourite` column in `0054_marker_favourites`).
  Three independent order fields exist: `sort_order` drives the flat "My
  markers" list, `board_markers.sort_order` orders members inside a Board,
  and `image_sort_order` (added in `0053_marker_image_order`, backfilled
  with a dense per-image rank in (`sort_order`, `id`) order so positions
  are unique per image) orders the Markers drawer within a single image.
- **Board** (`boards`): required `name` (255 characters), optional
  `description`, `visibility` (CHECK `ck_boards_visibility`:
  private/public/restricted, default private), `hidden` (boolean, default
  `false` — curatorial hide, epic #1975; a hidden Board drops out of
  student view unless the student owns it, mirroring
  `collections.hidden`; CHECK `ck_boards_private_not_hidden`: a private
  Board is never hidden), `sort_order` (zero), and OCC `version` (one).
  `created_by_user_id` and optional `owner_program_id` are **SET NULL** FKs.
  Tile cover (`0050_board_cover_pin`): optional `cover_marker_id` (**SET
  NULL** FK to `markers`) pins a member marker's thumbnail, and `cover_blank`
  (default false) picks the Board-icon placeholder; pinning a marker clears
  `cover_blank`, and setting `cover_blank` true clears the pin.
  Both entities have timezone-aware `created_at` / `updated_at` timestamps.
- **Ownership and scope:** `marker_owners(marker_id, user_id)`,
  `board_owners(board_id, user_id)`, `board_programs(board_id, program_id)`,
  and `board_groups(board_id, group_id)` use composite PKs and **CASCADE**
  FKs; both owner junctions index `user_id`. User deletion removes objects
  whose entire owner set is departing, except program-owned boards. Co-owned
  objects survive. Creator audit does not grant ownership.
- **Membership:** `board_markers` has composite PK `(board_id, marker_id)`
  with **CASCADE** FKs, `sort_order` (zero), and `is_pointer` (`boolean`,
  default `false`, added in `0054_marker_favourites`). An index covers
  `(board_id, sort_order)`. Authoritative links (`is_pointer = false`) keep a
  Marker alive and govern read visibility and source provenance; non-owner
  saved pointers (`is_pointer = true`) reference a favourited Marker without
  widening access or preventing orphan deletion when the last authoritative
  Board is deleted.
- **Caps:** `STUDENT_MAX_BOARDS = 10`, `STUDENT_MAX_MARKERS = 200`.
  These constants are for subsequent creation APIs, not DB constraints.
- **Dark launch:** `MARKERS_ENABLED=false` by default. See
  [Markers and Boards](markers-and-boards.md); no CRUD endpoints ship yet.

### User

- **Purpose:** authenticated user with role-based access.
- **Key fields:** `name`; `email` (unique, **case-insensitive** via
  `ix_users_email_lower`); `password_hash` (nullable — OIDC users have none);
  `oidc_subject` (nullable, unique); `role` (`admin` / `instructor` / `staff` /
  `student`, default `"student"` — free-text column, validated at the API
  layer); `active`
  (default `true`, controls authentication eligibility);
  `last_access`; `metadata_` (JSONB, DB column `metadata`).
- **Local credential state:** `invite_nonce` (`String(64)`, nullable) binds the
  current password-setup token; each mint replaces it, and redeeming a token or
  clearing a password clears it. `must_change_password` is non-nullable, defaults
  to `false`, and may be true only for an unlinked local account with a password.
  Admin create/patch requests reject invalid forced-change states with 422.
  Passwords are optional on create; supplied passwords require at least eight
  characters. On patch, omission leaves credentials unchanged, explicit `null`
  clears both `password_hash` and `invite_nonce` and automatically resets
  `must_change_password` to false, and a string sets the password. An explicit
  `must_change_password: true` alongside `password: null` is rejected with 422.
- **API flags:** full `UserOut`, `/auth/me`, and the login user payload expose
  `has_local_password` (`password_hash IS NOT NULL`), `oidc_linked`
  (`oidc_subject IS NOT NULL`), and `must_change_password`. Both derived flags
  can be true (dual credentials) or false (passwordless, unlinked account).
  Instructor directory projections omit these flags. `get_current_user` rejects
  flagged users with 403 `password_change_required`; `/auth/me` and authenticated
  `/auth/change-password` deliberately bypass that gate. Successful password
  change clears the flag. See [password management](password-setup.md) for the
  API, auth-path audit, and bounded existing tile-token exception, and
  [user deactivation](user-deactivation.md) for inactive-account behavior.
- **Relationships:** `programs` (M2M via `user_programs`); `groups` (M2M via
  `group_members`, `viewonly` — the user's group memberships).
- **Deletion:** no cascade targets; `admin_tasks.created_by` and
  `groups.created_by_user_id` are `SET NULL` on delete.

### Program

- **Purpose:** access-control unit gating category visibility for students
  (admin/OIDC-managed; flat).
- **Key fields:** `name` (unique); `oidc_group` (nullable, unique — maps an OIDC
  group claim to auto-assign users).
- **Relationships:** `users` (M2M `viewonly`).
- **Deletion:** cascades through the `user_programs` and `category_programs`
  junctions.

### Group _(added in `0010_add_groups`)_

- **Purpose:** instructor-managed visibility dimension, independent of programs.
- **Key fields:** `name` (unique); `description` (nullable);
  `created_by_user_id` (FK to User, **SET NULL** — audit only).
- **Relationships:** `members` (M2M students via `group_members`, eager
  `selectin`); `instructors` (M2M instructor co-owners via `group_instructors`,
  eager `selectin`); `categories` (M2M via `category_groups`, `viewonly`).
- **Deletion:** blocked at the API layer with **409** if attached to any
  category; otherwise `category_groups` rows `CASCADE` when a category is
  deleted.
- See [Groups](groups.md) for membership/lifecycle invariants.

### Standalone covers (`0059_custom_covers`)

Category and Collection each store a nullable `custom_cover_key` and
`custom_cover_jpeg` (deferred `bytea`, longest edge 512 px). Only the key
is needed to sign the thumbnail URL on list and tree reads. Replacing an
upload rotates the key; clearing or choosing an existing image removes
both fields. Conversion carries the thumbnail to the new tile, not to
an image row. No separate file cleanup or image processing job is needed.

### Collection _(added in `0030_collections`; multi-owner in `0032`; `hidden` in `0033`; `cover_image_id` in `0034`; `cover_blank` in `0035`)_

- **Purpose:** user- or program-owned grouping of existing images for
  `sequence` or `synchronized` viewing; never duplicates image/category rows.
- **Key fields:** `name`; `description` (nullable); `type` (`synchronized` /
  `sequence`, CHECK `ck_collections_type`); `visibility` (`private` / `public` /
  `restricted`, CHECK `ck_collections_visibility`, default `private`);
  `hidden` (boolean, default `false` — curatorial hide/show, #1559; hides
  the collection from students except its owners, unlike `Image.active`
  which hides from all students). Under the unified access model (epic
  #1975) `visibility` and `hidden` together derive a read-only
  `access_level` — `private` when `visibility='private'`, else `hidden`
  when the flag is set, else the `visibility` value — and two CHECKs hold
  the invariant: `ck_collections_private_not_hidden` (a private row is
  never hidden) and `ck_collections_private_unfiled` (a private row has
  `category_id IS NULL`, i.e. is never filed into Browse);
  `user_id` (FK to User, **SET NULL** — #1531; creator-audit only, not an
  ownership edge); `owner_program_id` (FK to Program,
  **SET NULL**); `category_id` (FK to Category, **SET NULL** — #1527, files
  the collection into the Browse hierarchy; `NULL` = uncategorized root);
  `cover_image_id` (FK to Image, **SET NULL** — pinned tile cover picked
  from the members via `PATCH`; `NULL` = first-member fallback, and the
  pin clears when the member leaves the collection or the image row is
  deleted); `cover_blank` (boolean, default `false` — explicit "no
  cover" pick from the tile cover picker: the tile renders the type-logo
  placeholder; mutually exclusive with `cover_image_id` — a write to
  one clears the other);
  `sort_order` (tile-order position inside its scope); `viewport_state`
  (JSONB, default `{}`); `version` (optimistic
  concurrency, starts at 1). User co-ownership lives in `collection_owners`
  (M2M); a collection with no owner rows and `owner_program_id` NULL is
  **orphaned** (admin-only until repaired).
- **Relationships:** `owners` (Users, M2M via `collection_owners`, eager
  `selectin`, ordered by name); `owner_program` (Program); `image_links`
  (ordered `CollectionImage` rows, `cascade="all, delete-orphan"`,
  `order_by sort_order`); `programs` / `groups` (M2M via `collection_programs` /
  `collection_groups`, eager `selectin`) — restricted-visibility scope.
- **Deletion:** `CASCADE` to `collection_images`, `collection_programs`,
  `collection_groups`, `collection_owners`. Deleting a user removes their
  `collection_owners` rows, nulls the audit `user_id`, then deletes each
  collection for which they were the sole owner (co-owned and program-owned
  collections survive); deleting a program orphans collections that have no
  remaining user owners; hard-deleting an image removes it from every
  collection and nulls any `cover_image_id` pin pointing at it; deleting a
  category is blocked while any collections are filed in its subtree.
  A successful delete bins live subtree images rather than showing them at Browse root.
- See [Collections](collections.md).

### CollectionImage _(added in `0030_collections`)_

- **Purpose:** ordered membership of an Image in a Collection.
- **Key fields:** composite PK `(collection_id, image_id)`; `sort_order`
  (default 0); index `idx_collection_images_order (collection_id, sort_order)`.
- **Deletion:** both FKs `CASCADE`.

### Category

- **Purpose:** hierarchical folder structure for organising images.
- **Key fields:** `label`; `parent_id` (nullable self-FK, `CASCADE`); `status`
  (`"active"` / `"hidden"`, default `active`); `sort_order`; `version` (integer,
  starts at 1, used for optimistic concurrency); `metadata_` (JSONB, DB column
  `metadata`).
- **Relationships:** `children` (self-referential, `cascade="all, delete-orphan"`);
  `parent`; `images`; `programs` (M2M via `category_programs`, eager `selectin`);
  `groups` (M2M via `category_groups`, eager `selectin`). Programs and groups are
  **independent** restriction dimensions.
- **`metadata.card_image_id` convention (#1609):** the tile cover pin. Must
  reference an image in the category's own subtree (`PATCH` returns 422
  otherwise; `POST` rejects any non-null pin since a new category has no
  subtree images; `null` unpins). There is **no FK** — dangling values (deleted
  image, image moved out) are tolerated at read time and resolve to
  `card_image_id`/`card_thumb` = `null`/`null` on `CategoryOut`. Resolution
  ignores `active`, hidden status, and program/group gates; `card_thumb` is
  tokenized with a thumbnail-only tile token and the raw key is scrubbed from
  student `metadata_extra` (see
  [category-visibility-and-programs](category-visibility-and-programs.md)).
- **Deletion:** `CASCADE` to children, `category_programs`, and `category_groups`;
  images get `category_id = NULL` (`SET NULL`). The API first soft-deletes
  every live subtree image in the same transaction (#2088) — the `SET NULL`
  then only severs the bin row's link to the gone category, and
  `deleted_from_label` carries the path. See
  [recycle-bin](recycle-bin.md).

### Image

- **Purpose:** a processed, viewable image served via deep-zoom tiles.
- **Key fields:** `name`; `thumb`; `tile_sources` (DZI path); `category_id`
  (nullable FK, `SET NULL`); `home_collection_id` (nullable FK collections,
  `RESTRICT`, indexed — epic #2091: the image's home when its home is a
  collection; mutually exclusive with `category_id` via CHECK
  `ck_images_single_home`, both null = the Browse root; a homed image is
  always also a member of its home collection; written by the destination
  write paths in sub-issue #2094 — upload, bulk import, Move Image and
  Bulk Edit); `copyright`; `description` (public, all roles);
  `instructor_note` (admin/instructor/staff only — scrubbed from student
  payloads); `active` (boolean — inactive
  images are hidden from students); `metadata_` (JSONB, DB column `metadata` —
  stores `canvas_annotations`, `locked_overlays`, `measurement_scale`,
  `measurement_unit`, `detection_params` — approved DetectionTuning);
  `sort_order`; `version` (integer, starts at 1, used for
  optimistic concurrency); `width`; `height`; `file_size`;
  `deleted_at` (nullable timestamptz, indexed — set means the image is in
  the recycle bin, epic #2084); `deleted_by_user_id` (nullable FK users,
  `SET NULL` — who moved it to the bin); `deleted_from_label` (nullable
  text — the category path snapshot at deletion time, shown in the bin
  when the category no longer exists; `<category path> › <collection
name>` for an image whose home was a collection);
  `deleted_from_home_collection_id` (nullable integer, deliberately **no
  FK** — epic #2091/#2096: the home collection remembered at binning time;
  binning nulls the live `home_collection_id` so the RESTRICT key never
  pins a collection against deletion, and the collection may legitimately
  be deleted afterwards — Restore then asks for a destination).
- **Common mistakes:**
  - `metadata_` is the Python attribute but the DB column is `metadata`.
  - `Image.active` controls _image_ visibility; `Category.status` controls
    _category_ visibility — they are **independent**.
  - `deleted_at` is independent of `active`. Since #2106, ordinary reads
    and writes treat binned images as missing for every role.
    `active=false` only hides the image from students.
    Collection memberships, Markers and slots are retained and filtered
    on read, not deleted while binned. Image deletes record the bin
    fields; restore clears them and increments the image version. See
    [Recycle bin](recycle-bin.md) for restore and purge semantics.
  - An image has exactly one home — a category, a collection, or the
    Browse root. `home_collection_id` is `RESTRICT` (not `SET NULL`)
    because a collection that holds images is never deleted by cascade:
    the delete path soft-deletes them into the recycle bin in the same
    transaction first (#2096).

### MeasurementFinding

- **Purpose:** a proposed `measurement_scale` for an image awaiting
  admin/instructor review ([measurement-review](measurement-review.md)).
- **Key fields:** `image_id` (FK, `CASCADE`); `status`
  (`pending`/`approved`/`rejected`/`superseded`); `source`; `proposed_scale`;
  `objective`; `confidence`; `evidence` (JSONB); `params` (JSONB, nullable —
  `DetectionTuning`, NULL = shipped defaults); `detector_version`;
  `approved_scale`; `reviewed_by` (FK users, `SET NULL`).
- **Common mistakes:**
  - Findings never change image metadata until approved; approval merges only
    the measurement keys into `Image.metadata_`.
  - Approved/rejected findings can return to `pending` via `reset`; only a
    `reset` of the approving finding strips the scale it wrote, and only while
    the stored value still matches what it promoted.

### SourceImage

- **Purpose:** original uploaded file before tiling/processing.
- **Key fields:** `original_filename`; `stored_path`; `status` (`pending` /
  `processing` / `completed` / `failed`); `progress`; `error_message`;
  `status_message`; `name`; `category_id` (`SET NULL`);
  `home_collection_id` (nullable FK collections, `RESTRICT`, indexed —
  epic #2091: the collection the processed image is homed in; mutually
  exclusive with `category_id` via CHECK `ck_source_images_single_home`;
  persisted so a failed job retried later keeps its destination);
  `copyright`; `description`; `instructor_note`;
  `active`; `image_id` (FK to Image, `SET NULL` — linked after processing);
  `file_size` (BigInteger); `uploaded_by` (FK to User, `SET NULL` — audit only,
  resolved at processing time rather than snapshotting role/synthetic metadata);
  `bulk_import_job_id` (FK to BulkImportJob, `SET NULL` — set for rows created
  by a bulk import; paired with `stored_path` under the partial unique index
  `uq_source_images_bulk_import_entry` so a resumed coordinator creates each
  source image exactly once, added in `0041_bulk_import_resume`).

- **Tile-cache provenance** _(added in `0014_add_tile_provenance`)_:
  `source_checksum` (SHA-256 of the source file), `tile_settings_hash`
  (settings/version fingerprint), `tiles_generated_at`. The effective
  `tile_cache_status` (`current` / `missing` / `stale` / `failed`) is a
  **computed property**, not a column, so it can't drift from the live pipeline
  version. See [`tile-cache-provenance.md`](tile-cache-provenance.md).
- **Relationships:** `image` (nullable); `uploader` (nullable FK to `User`).

### BulkImportJob

- **Purpose:** tracks multi-file upload/import operations.
- **Key fields:** `status` (`pending` / `processing` / `completed` / `failed`);
  `category_id` (nullable FK, `SET NULL`); `home_collection_id` (nullable FK
  collections, `RESTRICT` — epic #2091: batch-level home destination, copied
  onto each `SourceImage` the coordinator creates; CHECK
  `ck_bulk_import_jobs_single_home` keeps it exclusive with `category_id`);
  `total_count`; `completed_count`;
  `failed_count`; `errors` (JSONB array); `file_manifest` (JSONB staged
  `[filename, stored_path]` pairs persisted at creation for orphan cleanup);
  `job_id` (nullable FK to Job, `SET NULL` — durable supervisor link for
  resumable coordination, added in `0041_bulk_import_resume`; `NULL` rows keep
  the legacy finalize-on-stale reconciliation); `requested_by` (FK to User,
  `SET NULL` — audit only).
- **Relationships:** `category`; `requester` (nullable FK to `User`);
  `job` (nullable FK to `Job`).

### Job _(added in `0022_add_jobs`)_

- **Purpose:** durable supervisor record for long-running multi-resource
  operations. PostgreSQL is authoritative for business state; Redis/arq is only
  an execution scheduler.
- **Key fields:** `job_type`; `status` (`queued` / `running` / `completed` /
  `completed_with_errors` / `failed` / `cancelling` / `cancelled`); `progress`;
  `total_count`; `completed_count`; `skipped_count`; `failed_count`;
  `cancelled_count`;
  `error_message`; `metadata_` (JSONB, DB column `metadata`); `requested_by`
  (FK to User, `SET NULL`); `coordinator_token` / `coordinator_heartbeat_at` /
  `coordinator_lease_expires_at` (CAS-guarded supervisor lease used by
  resumable bulk-import coordinators, added in `0041_bulk_import_resume`);
  `started_at`; `completed_at`.
- **Relationships:** `requester`; `items` (one-to-many `JobItem`, cascade
  delete).
- **Rebuild uniqueness:** PostgreSQL has a partial unique index permitting only
  one `rebuild_tiles` job in `queued`, `running`, or `cancelling` at a time.
- **Import/export:** operational history, not application content; not included
  in database export/import payloads unless a future workflow explicitly changes
  that boundary.
- See [Durable jobs](jobs.md) for state semantics and the supervisor/child
  pattern.

### JobItem _(added in `0022_add_jobs`)_

- **Purpose:** durable child-item state for one independently processable unit
  inside a supervisor `Job`.
- **Key fields:** `job_id` (FK to Job, `CASCADE`); `resource_type`;
  `resource_id`; `status` (`queued` / `running` / `completed` / `skipped` /
  `failed` / `cancelled`); `attempts`; `progress`; `error_message`;
  `claim_token`; `heartbeat_at`; `lease_expires_at`; `retry_not_before`;
  optional `arq_job_id`; `metadata_` (JSONB, DB column `metadata`);
  `started_at`; `completed_at`.
- **Relationships:** `job`.
- **Execution ownership:** claiming assigns a token, heartbeat, lease expiry,
  and diagnostic arq ID without setting `started_at`. A child sets
  `started_at` only through a matching compare-and-set execution reservation;
  lease recovery clears it for the next attempt. PostgreSQL
  `retry_not_before` controls when a queued retry is claimable.

### Announcement _(reworked in `0042_announcements`, epic #1832)_

- **Purpose:** a message posted to an audience — notices, events, reminders,
  celebrations, release notes and warnings. Replaces both the former singleton
  banner row and `changelog_entries`.
- **Key fields:** `title`; `message` (Markdown); `kind` (`notice` | `event` |
  `reminder` | `celebration` | `release` | `warning` — the author picks an icon,
  the icon _is_ the kind, and the kind fixes the severity); `author_id` (FK →
  `users`, `ON DELETE SET NULL`); `audience` (`everyone` | `staff` | `admins` |
  `instructors` | `staff_only` | `targeted` — the role audiences resolve
  dynamically at read time: `staff` to the `admin`, `instructor` and `staff`
  roles together, the other three to exactly one role each; `targeted` uses the
  junction tables); `publish_at` (`NULL` = draft),
  `expires_at`, `notified_at` (version marker — bumping it makes the row unseen
  again); `pinned`; `banner`.
- **Live window:** `publish_at <= now()` and (`expires_at IS NULL` or in the
  future). See `app/announcements.py` for the shared helpers.
- **Relationships:** `programs` (via `announcement_programs`) and `groups`
  (via `announcement_groups`), both `CASCADE`; `reactions`
  (`AnnouncementReaction`, `CASCADE`); `author`.
- **Seen-state:** per-user, in `users.metadata["announcement_seen"]` as
  `{announcement_id: notified_at ISO string}` — merged, never overwritten.
- **Rollout flag:** `ANNOUNCEMENTS_ENABLED` gated the surface during the
  trunk-based rollout and was removed after the production flip; the stream is
  always on.
- **Legacy endpoints:** `/api/announcement/` and `/api/changelog/` were
  removed by #1838; `GET /api/announcements/broadcast` replaces the login banner
  read.

### AnnouncementReaction _(added in `0042_announcements`)_

- **Purpose:** one emoji reaction by one user on one announcement.
- **Key fields:** `announcement_id` (FK, `CASCADE`); `user_id` (FK, `CASCADE`);
  `emoji` (reaction key, e.g. `rocket`); unique on
  `(announcement_id, user_id)` since `0044_one_reaction_per_user` — one
  reaction per reader per post (was `(announcement_id, user_id, emoji)`;
  the migration keeps each reader's newest row).

### ContentMedia _(added in `0042_announcements`)_

- **Purpose:** an uploaded image/video referenced from announcement Markdown
  (served by #1835).
- **Key fields:** `stored_name` (unique on-disk name); `original_name`;
  `content_type`; `size_bytes`; `uploader_id` (FK → `users`, `SET NULL`).

### ChangelogEntry _(removed in `0042_announcements`)_

- Former admin-authored release notes (`0012_add_changelog_entries`). Each row
  became an `Announcement` with `kind='release'`, `audience='staff'`,
  `message = body`, `publish_at = notified_at = published_at`; each user's
  `changelog_last_read_at` seeded `announcement_seen` for the migrated rows
  published on or before it.

### AdminTask

- **Purpose:** tracks long-running admin import/export operations.
- **Key fields:** `task_type` (`db_export` / `db_import` / `files_export` /
  `files_import`); `status` (`uploading` / `pending` / `running` / `completed` /
  `failed` / `cancelling` / `cancelled`); `progress`; `log` (append-only);
  `result_filename`; `result_path`; `input_path`; `error_message`; `created_by`
  (FK to User, `SET NULL`).
- See [Admin import/export](admin-import-export.md) for the task lifecycle.

### TileOrderRevision _(added in `0018_tile_order_revisions`)_

- **Purpose:** durable compare-and-set ordering revision for one tile scope
  (the root, or one parent category) used by `PUT /api/tile-order`.
- **Key fields:** `scope_key` (PK; the parent category ID, or `0` for the
  root scope — real category IDs start at 1); `revision` (CAS counter,
  starts at 1); `updated_at`.
- **No FK to `categories`:** rows are created lazily on first write and are
  not removed when their category is deleted. Orphan rows are harmless for
  correctness — the CAS counter only ever increases, so a reused scope key
  simply starts at a revision > 1. A DB restore can reuse category IDs (the
  ID sequence is reset to the restored `MAX(id)`), so the import deletes
  revision rows for scope keys with no matching category.
- See [Tile ordering](tile-ordering.md) for the API contract.

### BrowseState _(added in `0020_browse_state`)_

- **Purpose:** singleton counter used to short-circuit `GET /categories/tree`
  with a cheap `304` response when no browse-affecting mutation has occurred
  since the client's last read (issue #1066).
- **Key fields:** `id` (always `1`); `revision` (monotonic `BigInteger`, starts
  at `0`); `updated_at`.
- **Lifecycle:** every mutation that can change the browse tree — category
  create/update/delete, image create/update/delete/reorder, tile-order writes,
  image processing completion, and admin restore/import — increments
  `revision` inside the same transaction. `GET /categories/tree` reads the
  revision first and returns `304` without building the tree when the
  caller's `If-None-Match` ETag (which includes `revision` plus a hash of the
  user's program/group visibility context) matches.
- See [Browse state](browse-state.md) for the API/frontend contract.

## Junction tables

| Table                 | Composite PK                  | FK behaviour   | Constraint                                                                         |
| --------------------- | ----------------------------- | -------------- | ---------------------------------------------------------------------------------- |
| `user_programs`       | `(user_id, program_id)`       | both `CASCADE` | —                                                                                  |
| `category_programs`   | `(category_id, program_id)`   | both `CASCADE` | —                                                                                  |
| `group_members`       | `(group_id, user_id)`         | both `CASCADE` | members must be **students** (422 on mismatch)                                     |
| `group_instructors`   | `(group_id, user_id)`         | both `CASCADE` | instructors must be **instructors** (422); last instructor cannot be removed (409) |
| `category_groups`     | `(category_id, group_id)`     | both `CASCADE` | group attached to a category cannot be deleted (409)                               |
| `collection_owners`   | `(collection_id, user_id)`    | both `CASCADE` | user co-owners; see [Collections](collections.md) — `0032`                         |
| `collection_programs` | `(collection_id, program_id)` | both `CASCADE` | restricted-visibility scope; see [Collections](collections.md)                     |
| `collection_groups`   | `(collection_id, group_id)`   | both `CASCADE` | restricted-visibility scope                                                        |

`group_members` and `group_instructors` also carry a `created_at` timestamp.

## Conventions & gotchas

- **`metadata_` (Python) vs `metadata` (DB column).** Both `User`, `Category`,
  and `Image` map the JSONB column `metadata` to the attribute `metadata_`.
- **Nullable FKs use `SET NULL`** where deleting the parent should orphan rather
  than delete the child — with one deliberate exception:
  `images.home_collection_id` is `RESTRICT` (epic #2091), because deleting a
  collection that holds images must move the images out first, never orphan
  them silently. The `SET NULL` cases: `images.category_id`, `source_images.category_id`,
  `source_images.image_id`, `source_images.uploaded_by`, `bulk_import_jobs.category_id`,
  `bulk_import_jobs.requested_by`, `admin_tasks.created_by`,
  `groups.created_by_user_id`, `collections.owner_program_id`,
  `collections.user_id` (creator audit — #1531).
- **`active` (Image) vs `status` (Category)** are independent visibility
  mechanisms — don't conflate them.
- **`sort_order`** exists on both `Category` and `Image` for manual ordering.
- **Programs and groups are independent.** Group membership does not imply
  program membership; do not derive one from the other.
- **Actor attribution is resolved at event time.** `SourceImage.uploaded_by` and
  `BulkImportJob.requested_by` are stored as nullable FKs only. Role and
  synthetic classification are derived from the referenced user when
  `image.upload.processed`, `image.deleted`, or `category.deleted` events are
  emitted, not persisted on the source/import row. This lets `event.synthetic`
  reflect the current `User.metadata_`. `SourceImageOut` and
  `BulkImportJobOut` do not expose upload attribution; the image list and
  source-info endpoints resolve uploader names separately for admins and
  instructors from the latest completed source. See
  [source image information](image-metadata-and-versioning.md#source-image-information).
- **Migrations:** review `alembic revision --autogenerate` output carefully —
  several indexes are named explicitly in `__table_args__` to keep autogenerate
  from proposing spurious rename/drop operations.

See also: [Groups](groups.md), [Collections](collections.md),
[Category visibility & program restriction](category-visibility-and-programs.md),
[Admin import/export](admin-import-export.md),
[agent feature map](agent-feature-map.md).

### CollectionImage slots (#1770)

Revision `0047_collection_image_slots` replaces the composite membership PK
with an auto-incrementing `id`. Both cascading FKs remain. The ordered-member
index `(collection_id, sort_order)` remains, and a non-unique
`(collection_id, image_id)` index replaces composite uniqueness. Existing rows
and collection-level viewport dictionaries are preserved. Downgrade keeps the
minimum-ID row per Collection/Image pair before restoring the composite PK.

Nullable slot fields are `viewport_state JSONB`, `thumb TEXT`, and
`label VARCHAR(255)`. They snapshot saved views without a Marker FK. Thumb
paths use `/api/tiles/<source-id>/collection_slots/<slot-id>.jpg`; slot-scoped
thumbnail-only JWTs are issued after member authorization. Slot identity is
separate from Image identity. Admin import resets the new ID sequence and
allocates imported IDs above restored snapshot filenames to avoid collisions.

### Saved-view archive relationships (#1775)

Admin JSON archives additionally preserve `boards`, `markers`,
`board_owners`, `board_programs`, `board_groups`, `marker_owners`,
`marker_favourites`, and `board_markers` as explicit table records. Pre-`0054`
dumps lacking `marker_favourites` backfill owner favourites from legacy
`markers.favourite = true` on import. IDs, timestamps, owner/scope links,
Board membership and saved-view order round-trip independently of the feature
flag. Imports delete association records before their parents and insert Boards
and Markers before their associations. Numeric sequences for Boards and
Markers are reset alongside Collection slots. Older archives may omit these keys.

Saved-view JPEGs under `tiles/<source-id>/{markers,collection_slots}/<id>.jpg`
are authoritative snapshots: admin filesystem archives preserve them, while DZI
pyramids remain derived. Same-source tile rebuilds retain both namespaces.
