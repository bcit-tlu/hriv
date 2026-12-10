# Recycle bin for images

The recycle bin (epic #2084) makes image deletion reversible. With the
`RECYCLE_BIN_ENABLED` runtime flag on, deleting an image **bins** it instead
of destroying it: the row is kept, missing on ordinary API paths, until an
administrator restores it or purges it permanently.

The feature ships trunk-based behind the flag (env var default off, enabled
in the `latest` overlay for rollout; see `charts/backend/values.yaml` and
`docker-compose.yml`). The SPA reads the flag from `GET /api/features` to
gate its [Recently deleted tab](#recently-deleted-admin-view-2089). With
the flag off, image deletes hard-delete as before and the bin API returns
**404** to admins. Already-binned rows remain missing on ordinary API paths.

## Model

`images` gains three nullable columns (migration `0055_image_recycle_bin`):

- `deleted_at` — when the image was binned; non-null is the binned state.
- `deleted_by_user_id` — who binned it (`ON DELETE SET NULL`; survives
  account deletion).
- `deleted_from_label` — the full category path (`A › B`) snapshotted at
  deletion time, so the original location can still be displayed after the
  category is renamed or deleted.

`category_id` is deliberately **kept** while binned: it is how Restore knows
the original home. (Deleting a category still nulls it via
`ON DELETE SET NULL`; the snapshotted label then reveals that the image was
filed somewhere at deletion time.)

Admin database export/import round-trips all three columns; legacy exports
without them import as live images.

## Authorization rules

- **Admins and instructors** delete images; with the flag on, that is a bin
  operation. The audit event notes `image.soft_delete: true`.
- **Only admins** can see, restore, or purge binned images — the bin API is
  admin-only (epic decision 3). Instructors bin images but never see the
  bin.

## Visibility while binned

A binned image is invisible on ordinary read paths even with the flag off
(sub-issue 2): browse/manage lists, category tree counts, collections and
synchronized panes, Markers and
Boards, measurement findings, telemetry, tile order, processing/rebuild
jobs, and counting enqueue all treat it as missing, and every image GET
answers 404. Ordinary reads cannot mint or renew tokens for binned images;
the admin bin list is the sole thumbnail-only exception. Already-issued,
unexpired tokens can still serve existing files at the
[DB-free tile delivery boundary](tile-delivery-boundary.md).
Everything the bin keeps — canvas annotations, measurement metadata, Markers,
collection memberships, Board positions, synchronized viewport positions —
is retained while binned. Restore drops synchronized memberships that no
longer fit the cap, as described below.

## Backend API

All three endpoints require `admin` (403 for authenticated non-admins).
For authorized callers they answer 404 while `RECYCLE_BIN_ENABLED` is off.

### List — `GET /api/admin/recycle-bin/images`

Paged (`limit` 1–200 default 50, `offset` default 0), newest deletion first.
Each item carries:

- `id`, `name`, `file_size`, `deleted_at`, `deleted_by` (display name,
  or `null` if unavailable).
- `thumb` with a **thumbnail-only** tile token appended (never a full tile
  token — same rule as category card covers).
- `original_location`: the live category path, or the snapshotted
  `deleted_from_label` when the category is gone; `null` means the image was
  at the Browse root.

Response: `{ items: [...], total: n }`.

### Restore — `POST /api/admin/recycle-bin/images/restore`

```json
{ "image_ids": [1, 2], "category_id": 7 }
```

Destination resolution:

- **Both destination fields omitted** — each image returns to its original category.
  If any image's original category no longer exists the whole request fails
  with **422 `original_category_missing`**; the UI then asks for a fallback
  destination.
- **`category_id: null` (explicit)** — file at the Browse root.
- **`category_id: <id>`** — file into that category (422
  `category_not_found` if it does not exist).
- **`fallback_category_id` (mutually exclusive with `category_id`)** —
  images whose original category survives still return to it; only orphaned
  images file at the fallback (`null` for the Browse root, 422
  `category_not_found` for an unknown id). This is what the UI's
  destination picker sends, so a mixed selection never refiles images whose
  home still exists.

Semantics (epic rule 4):

- Every image is appended to the **end** of the destination scope's tile
  order; browse revision, board-membership versions, and tile-order scope
  versions bump so clients refresh.
- Restore clears all three bin fields and increments the image version so
  stale editor writes cannot overwrite the new placement.
- **Overflowing synchronized memberships are dropped and reported**: a
  synchronized collection may have filled the vacated slot while the image
  was binned. A membership that no longer fits under the 4-image cap is
  removed and reported in `dropped_memberships` as
  `{ image_id, collection_id, collection_name, reason: "synchronized_cap" }`.
  With access levels enabled, the id and name of a Private collection are
  null for a non-owner admin unless that request sets `admin_access=true`.

Every named image must be present and binned, otherwise 404. Rows are locked
in id order so a restore racing a purge of the same image serializes cleanly.

### Purge — `DELETE /api/admin/recycle-bin/images`

```json
{ "image_ids": [1, 2] }
```

or `{ "all": true }` to empty the bin. Exactly one selection is required
(422 otherwise). Purge runs the existing hard-delete sequence — image row
(cascading Marker, `collection_images`, and measurement-finding rows), board
membership versions, browse revision, Marker and slot thumbnail cleanup,
audit event — **plus removal of the image's files**: the `source_images`
rows, the DZI tile tree (`<tiles_dir>/<source_image_id>/`), and the stored
source file. Source files outside the data volume are skipped with a warning
rather than followed. Answers 204.

## File audit

Before the bin, hard delete removed only thumbnails; the source file and
tile pyramid survived as orphans (reconciliation reports but never deletes
them). Soft delete keeps everything so restore is lossless. Purge is the
first path that removes tile/source storage, and it does so defensively
(missing files are fine, a symlink at the DZI tree root is unlinked rather
than followed, and source paths must resolve inside the data volume).

## Flows

1. **Delete** (Manage page or API) → row binned, disappears from ordinary
   reads for every role; files untouched.
2. **List** (admin bin API) → browse the bin, see who/when/where.
3. **Restore** → image reappears at the end of the destination category with
   all annotations, Markers, and memberships that still fit.
4. **Purge** → permanent; rows and files gone.

## Recently deleted admin view (#2089)

With the flag on, the Admin page grows a **Recently deleted** tab (the SPA
reads the flag from `GET /api/features`; the tab is hidden while off). The
tab is a paged table of binned images: thumbnail, name, original location
(live category path, label snapshot, or "Browse root"), who deleted it, when,
and size.

- **Restore** is available per row and as a bulk action on selected rows.
  With no destination given the images return to their original categories;
  when an original category no longer exists the UI opens a destination
  picker (category or Browse root) instead of failing. The picked
  destination is sent as `fallback_category_id`, so only images whose
  original is gone file there — the rest keep their original category.
  Restores report any memberships dropped from full synchronized
  collections in a toast.
- **Delete permanently** confirms the image name for a single row or the
  count for multiple rows. **Empty** re-reads the whole bin at click time,
  shows the count in its confirmation, and purges exactly those IDs.
  Images binned after that confirmation opens are not included.
  Permanent deletion cannot be undone.
- Delete confirmations elsewhere adopt bin wording while the flag is on:
  single-image delete (Manage page row action and Edit image), bulk delete
  (Bulk edit), and category delete all state that images move to Recently
  deleted and can be restored by an admin, replacing the "cannot be undone"
  warning. The category-delete confirmation additionally reports the
  affected live image count from the delete-impact preflight when the flag
  is on (falling back to count-free wording if the preflight fails). The
  preflight also returns sub-category and collection counts, but the UI does
  not use those fields.

## Deleting a category

With the flag on (#2088), `DELETE /api/categories/{id}` first soft-deletes
every live image in the category's subtree — in the same transaction, using
the same code as a single-image delete — then deletes the category subtree
as before. `deleted_from_label` records each image's full category path,
because the category no longer exists afterwards. No image ever appears at
the Browse root as a result of a flag-on category delete. Already-binned
images stay binned and keep their original path snapshots with either
flag setting.

- Collections filed in the subtree keep today's behavior: they become
  unfiled (`category_id` NULL). Epic #2091 later replaces that with a block.
- Since binning keeps `category_id` and the category delete then SET NULLs
  it, restoring one of these images without an explicit destination fails
  with 422 `original_category_missing` — pick a destination (or the Browse
  root) instead.
- Scope/revision invalidation is unchanged; the root scope no longer gains
  tiles.

**Preflight:** `GET /api/categories/{id}/delete-impact` (admin/instructor,
unflagged) returns `{ subcategory_count, image_count, collection_count }`
so the confirmation can state what the delete affects: live images in the
subtree (which bin with the flag on, or reparent to the Browse root with it
off), sub-categories, and collections that become unfiled.

With the flag off, category delete is unchanged: live images reparent to the
Browse root.

## Feature flag rollout

- `RECYCLE_BIN_ENABLED` — env var, default `false`, enabled in the `latest`
  deployment overlay; removed by the epic's closing issue (#2090) once the
  feature is stable.
