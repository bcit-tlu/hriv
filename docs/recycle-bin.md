# Recycle bin for images

The recycle bin (epic #2084) makes image deletion reversible. Deleting an
image **bins** it instead of destroying it: the row is kept, missing on
ordinary API paths, until an administrator restores it or purges it permanently.
There is no hard delete outside the bin — purge is the only permanent
removal.

## Model

`images` gains three nullable columns (migration `0055_image_recycle_bin`):

- `deleted_at` — when the image was binned; non-null is the binned state.
- `deleted_by_user_id` — who binned it (`ON DELETE SET NULL`; survives
  account deletion).
- `deleted_from_label` — the full category path (`A › B`) snapshotted at
  deletion time, so the original location can still be displayed after the
  category is renamed or deleted. For an image whose home was a collection
  the label is `<category path> › <collection name>` — the filing path of
  the collection followed by its name (just the collection name when the
  collection was unfiled).

`category_id` is deliberately **kept** while binned: it is how Restore knows
the original home. (Deleting a category still nulls it via
`ON DELETE SET NULL`; the snapshotted label then reveals that the image was
filed somewhere at deletion time.)

A fourth nullable column arrives with delete-to-bin for collections
(migration `0058_bin_home_memory`, epic #2091/#2096):

- `deleted_from_home_collection_id` — the id of the image's home collection
  at binning time. Binning **nulls the live `home_collection_id`** (that FK
  is `RESTRICT` — a binned row must never pin a collection against
  deletion) and copies the id here. It is deliberately **not** a foreign
  key: the collection may legitimately be deleted afterwards — that is the
  common case, since deleting a collection bins the images it holds — and
  Restore then asks for a destination.

Admin database export/import round-trips all four columns; legacy exports
without them import as live, never-homed images. The migration backfills
rows binned before the column existed: their live `home_collection_id`
moves into the tombstone (freeing the collection for deletion) and the
display label is rebuilt as "<category path> › <collection name>".

## Authorization rules

- **Admins and instructors** delete images; that is a bin operation. The
  audit event notes `image.soft_delete: true`.
- **Only admins** can see, restore, or purge binned images — the bin API is
  admin-only (epic decision 3). Instructors bin images but never see the
  bin.

## Visibility while binned

A binned image is invisible on ordinary read paths (sub-issue 2):
browse/manage lists, category tree counts, collections and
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

### List — `GET /api/admin/recycle-bin/images`

Paged (`limit` 1–200 default 50, `offset` default 0), newest deletion first.
Each item carries:

- `id`, `name`, `file_size`, `deleted_at`, `deleted_by` (display name,
  or `null` if unavailable).
- `thumb` with a **thumbnail-only** tile token appended (never a full tile
  token — same rule as category card covers).
- `original_location`: the category path if one still resolves, or the
  snapshotted `deleted_from_label` (including for a collection home).
  `null` means the image was at the Browse root.

Response: `{ items: [...], total: n }`.

### Restore — `POST /api/admin/recycle-bin/images/restore`

```json
{ "image_ids": [1, 2], "category_id": 7 }
```

Destination resolution — the destination modes are mutually exclusive
(422 otherwise):

- **No destination given** — each image returns to its original home: its
  category, or its home collection when it was homed and the collection
  still exists **and is still eligible** to hold images (still a sequence
  collection owned by an admin/instructor or program, never Private — a
  home whose ownership was demoted to student-only in the meantime reads
  as orphaned, epic decision 13). If any image's original home is gone or
  ineligible the whole request fails with **422
  `original_category_missing`**; the UI then asks for a fallback
  destination.
- **`category_id: null` (explicit)** — file at the Browse root.
- **`category_id: <id>`** — file into that category (422
  `category_not_found` if it does not exist).
- **`collection_id: <id>`** (#2096) — home every image in that collection.
  The target passes the shared home validator (`validate_home_collection`,
  422 `invalid_home_collection`), so this is the destination a
  delete-to-bin restore needs when the original home collection no longer
  exists. Explicit `null` is rejected — a collection destination must name
  a collection.
- **`fallback_category_id` (mutually exclusive with the other modes)** —
  images whose original home survives still return to it; only orphaned
  images file at the fallback (`null` for the Browse root, 422
  `category_not_found` for an unknown id). This is what the UI's
  destination picker sends, so a mixed selection never refiles images whose
  home still exists.

Semantics (epic rule 4):

- Images filing into a category are appended to the **end** of its tile
  order; images homing into a collection reuse their surviving membership
  row or append to the end of the member order. Browse revision,
  board-membership versions, and tile-order scope versions bump so clients
  refresh.
- Restore clears the bin fields and increments the image version so stale
  editor writes cannot overwrite the new placement.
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
3. **Restore** → image reappears at its destination with its annotations,
   Markers, and memberships that still fit.
4. **Purge** → permanent; rows and files gone.

## Recently deleted admin view (#2089)

The Admin page carries a **Recently deleted** tab — a paged table of binned
images: thumbnail, name, original location (live category path, label
snapshot, or "Browse root"), who deleted it, when, and size.

- **Restore** is available per row and as a bulk action on selected rows.
  With no destination given the images return to their original homes;
  when an original home is gone or ineligible the UI opens a destination
  picker (category or Browse root) instead of failing. The picked
  destination is sent as `fallback_category_id`, so only images whose
  original is unavailable file there — the rest keep their original home.
  Restores report any memberships dropped from full synchronized
  collections in a toast.

### Restoring into a collection (#2101)

With collection homes enabled the bin surface becomes home-aware:

- The **original location** cell renders the delete-time snapshot, which
  for a homed image is the collection it lived in (name plus filing
  path); category-homed images keep the category path as before.
- The destination picker lists collections alongside categories — the
  shared picker's collection options, so eligible homes (sequence
  collections the admin may edit) are selectable and ineligible ones are
  not. Unfiled personal homes render under a "Personal" group header.
  Choosing a collection sends `collection_id` — every selected image is
  **re-homed** there — while choosing a category or the Browse root sends
  `fallback_category_id` exactly as before (only orphans file there).
- With the flag off nothing changes: the picker offers categories and
  the Browse root only, and the location cell is the legacy category
  rendering.
- **Delete permanently** confirms the image name for a single row or the
  count for multiple rows. **Empty** re-reads the whole bin at click time,
  shows the count in its confirmation, and purges exactly those IDs.
  Images binned after that confirmation opens are not included.
  Permanent deletion cannot be undone.
- Delete confirmations elsewhere use bin wording:
  single-image delete (Manage page row action and Edit image), bulk delete
  (Bulk edit), and category delete all state that images move to Recently
  deleted and can be restored by an admin, replacing the "cannot be undone"
  warning. The category-delete confirmation additionally reports the
  affected live image count from the delete-impact preflight (falling back
  to count-free wording if the preflight fails). The preflight also returns
  sub-category and collection counts, but the UI does not use those fields.

## Deleting a category

`DELETE /api/categories/{id}` first soft-deletes every live image in the
category's subtree — in the same transaction, using the same code as a
single-image delete — then deletes the category subtree as before.
`deleted_from_label` records each image's full category path, because the
category no longer exists afterwards. No image ever appears at the Browse
root as a result of a category delete. Already-binned images stay binned
and keep their original path snapshots.

- **Collections block the delete (epic #2091 decision 24, #2096):** a
  category cannot be deleted while it or any sub-category contains a
  collection — any type, whether or not it holds images. The delete
  answers **409 `category_has_collections`** naming the blocking
  collections (`{ id, name }` list) so the UI can list them; convert
  (`POST /api/categories/{id}/convert-to-collection` for a leaf category,
  or move/convert the collections) or remove them first.
- Since binning keeps `category_id` and the category delete then SET NULLs
  it, restoring one of these images without an explicit destination fails
  with 422 `original_category_missing` — pick a destination (or the Browse
  root) instead.
- Scope/revision invalidation is unchanged; the root scope no longer gains
  tiles.

**Preflight:** `GET /api/categories/{id}/delete-impact` (admin/instructor)
returns `{ subcategory_count, image_count, collection_count, collections,
linked_elsewhere }`: live images in the subtree (which bin),
sub-categories, the collections blocking the delete (`collections` carries
`{ id, name }` refs), and — epic decision 13 — the linked-elsewhere warning
lookup for the images that would be binned (collections linking them that
the caller may view are named, the rest counted in `hidden_count`).

The warning explains that binned images disappear from linked collections.
When eligible, **Move linked images** opens a separate review. Confirming a
[move](collections.md#moving-linked-originals) closes the delete prompt
without binning anything, even if no originals remain. Deleting later
requires a fresh impact check and a separate confirmation.

## Deleting a collection (#2096)

`DELETE /api/collections/{id}` (and the bulk variant) no longer refuse a
collection that holds images: the images it homes are soft-deleted into
the recycle bin **in the same transaction** as the collection delete, each
carrying `deleted_from_home_collection_id` and a
`<category path> › <collection name>` label. Restore with no destination
given then homes each image back into its original collection **when it
still exists** — impossible for the just-deleted one, so those restores
fail with 422 `original_category_missing` unless the UI supplies a
`fallback_category_id` or an explicit `collection_id` destination.

What still blocks the delete (422 `collection_holds_images` detail): only
**in-flight writes** homed to the collection — an upload still
pending/processing, or a bulk import queued/running (the worker would
otherwise populate a deleted collection). Terminal records
(completed/failed uploads, finished import jobs) never block; their
`home_collection_id` is detached to NULL in the same transaction so their
RESTRICT keys do not pin an emptied former destination forever. Ordinary
linked members are not binned — their `collection_images` rows go with the
collection row.

**Preflight:** `GET /api/collections/{id}/delete-impact` (any caller with
delete authority) returns `{ homed_count, linked_count, linked_elsewhere }`
— how many images the collection holds (they bin), how many merely-linked
members it has (their rows go with it), and the decision-13
linked-elsewhere warning lookup for the homed images.

## Rollout history

The feature shipped trunk-based behind the `RECYCLE_BIN_ENABLED` env var
(default off, enabled in the `latest` deployment overlay, surfaced to the
SPA as `recycle_bin` on `GET /api/features`). After validation on `latest`,
the closing issue (#2090) enabled it everywhere and removed the flag: the
setting, the chart value (`recycleBin.enabled`), and every flag-off code
path. Hard delete now exists only as purge.

For one release `GET /api/features` kept reporting `recycle_bin: true` as
a constant (like `counting` and `announcements` before it) and the SPA kept
its capability check, so the mixed-version window during separate
frontend/backend releases could never promise a recovery the deployed API
could not perform. Follow-up #2112 removed the key and the check: the bin
is simply always on, in code and in UI copy.
