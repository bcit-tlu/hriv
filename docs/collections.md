# Collections

Collections let any authenticated user group **existing** images into a
reusable viewing resource without duplicating image or category records. Two
types exist:

- **`sequence`** — an ordered set of images stepped through one at a time.
- **`synchronized`** — up to four live images whose viewports are linked
  (rendered side by side for two, in a 2×2 grid for three or four); the
  relative viewport positions can be saved with the collection.

Binned image memberships and slots are retained but omitted on read. They
do not count toward the synchronized or student sequence member caps (#2106).

Epic: [#1409](https://github.com/bcit-tlu/hriv/issues/1409). This page is
extended as each child issue lands; sections marked _planned_ are not yet
implemented.

## Collection domains (#2153)

`COLLECTION_DOMAINS_ENABLED` (Helm `collections.domainsEnabled`, default
`false`) switches the API and worker to the rules below. They supersede
the original filing, ownership and home rules on this page **only while
enabled**. There is no new database column. `GET /api/features` advertises
`collection_domains` when collections and this switch are both enabled.
It does not grant student access or change Board permissions.

**Personal Collections (#2155)** is the app-bar gallery, not the Personal
scope of Manage. It reads `mine=true&domain=personal` without paging. For
students it reads the complete `mine=true` feed instead: legacy Course
ownership counts toward the per-type limits even though only unfiled,
user-owned cards appear. Filter before local search, sorting and empty
states, but after counting. No inventory, owner facet or elevated list
request is needed. The gallery creates Private by default and permits
Public without filing. The legacy two-tab gallery below applies only when
domains are disabled.

An unfiled legacy collection may still hold originals. Authorized curators
can move or recycle those images, but cannot upload new ones there. An
original never offers the link-only Remove action. Destination pickers omit
unfiled homes. Moving an original out of one requires an explicit choice,
including when moving to the Browse root.

Detail reads are by ID, independent of the gallery. The server's ordinary
visibility rules govern Search, **Also in** and shared links. Opening a
classmate's Public collection never adds it to the gallery or widens access
to its members. Returning it to Private withdraws those discovery paths for
other students.

| `POST /api/collections` | Personal: no category            | Course: existing category                                                |
| ----------------------- | -------------------------------- | ------------------------------------------------------------------------ |
| Creator                 | All roles with collection access | Instructor or admin                                                      |
| Audience                | Private by default, or Public    | Public by default, or Restricted with authorized targets                 |
| Student visibility      | Omit `hidden`; no owner Hide     | Visible within category and audience limits; send `hidden: true` to hide |
| Owners                  | Exactly one individual           | Existing user, shared and program ownership                              |
| Images                  | Links only                       | Links and eligible sequence homes                                        |

Public Personal sets never need filing. A curator may hide or release
a Public set owned by a student with a `hidden`-only PATCH and version.
This uses current ownership, not the original creator. Moderation locks
the audience, not content edits. Never treat a Hidden legacy record as
evidence of moderation. If the owner is no longer a student, a non-owner
admin can explicitly release an existing hold after review, but cannot
start a new one. Promotion never releases a hold or lets the owner bypass it.
Review exceptions before enabling, including
any pending upload destinations. Preserve access, links, owners and
holds; do not automatically choose an owner, move originals or republish.
An authorized `PUT /owners` may explicitly assign one individual, not
add a co-owner. Program transfer is for Course collections.

**Local demo data only.** `db/seed.sql` files Faculty Working Set (Public,
Hidden) and Digital Design Review (Restricted to Digital Design) under
Architecture. Student Private Set remains Personal. Re-seeding upgrades
only the matching version-1 legacy examples with their original owner and
scope and no original images or pending home destinations. Edited examples
need manual review. This is not an Alembic migration or an instruction to
re-seed a deployment. See [Local collection seed](TESTING.md#local-collection-seed).

`POST /{id}/move` and `PATCH /bulk` reject crossing the filing boundary
in either direction (422, no partial changes). Convert an eligible leaf
to a Course sequence in place, keeping its existing restrictions, order
and Hidden state. Only Course sequences can convert back. Absorbing a
duplicate category requires an active curator owner or an owning program
and still disallows student or staff co-owners. Upload, bulk
import, processing retries and restore must not create Personal homes.
An ineligible remembered home needs a new restore destination. Linking
an image never changes access to the original.

**Creation and editing (#2156)** resolve the destination before opening
the form. Browse starts a Course draft with the current category selected,
or requires a destination at Home. The gallery starts Personal. Manage uses
the selected domain, never the owner filter. All, an image, a Board or
selected Markers let a curator choose; other creators go directly to
Personal. Creating with sources keeps the original slots and order.
Course creation sends `hidden: false` by default, even to older servers.
**Create Hidden** explicitly sets `hidden: true`. Category ancestry
still limits visibility; it cannot substitute for explicit Restricted targets.

Edit derives the domain from the saved category, not the route. Moving a
Course collection requires a real category. No structure action converts
it to Personal. Personal moderation does not grant edit or filing rights.
Mixed-domain selections never offer bulk filing. The older unfiling flows
below apply only while domains are disabled.

**Manage > Collections (#2154)** opens on Course in Table view. The compact
navigation drawer has the same destination. Staff can inspect collections
without gaining the other Manage actions. Students have no inventory entry.
Personal includes the **visible inventory**, not just your own work. Use
Owner to narrow it. All combines both domains. Changing Table/Graph or
clearing facets keeps the selected domain. Table selections clear when the
domain changes. The app-bar gallery has no inventory controls.

`?page=manage-collections&domain=personal` restores that scope. Missing or
invalid domains default to Course. Closing a collection returns to its
inventory view and filters; Admin view is never encoded in a link and
resets on leaving management. Admin recovery stays on the Admin page.
With domains disabled, the old management URL still opens the legacy table.

For inventory, pass `domain=course`, `personal` or `all` to
`GET /api/collections`, `/api/collections/owners` and `/api/collections/graph`.
Missing means `all`; the management UI should request `course` explicitly.
Filtering precedes counting and pagination. The list ETag includes domain.
The scoped graph only links visible members within that domain; the
single-collection graph and contextual discovery remain cross-domain.
`mine`, owner, student-curated and `admin_access` are independent. Private
records still require ownership or explicit per-request admin opt-in.

**Cutover:** test on staging with disposable collections. Keep production
off until the instructor walkthrough, exception review, compatible UI and
an updated read-only audit are complete. Drain queued
work and coordinate a write pause across old clients, API and workers.
Refresh clients before resuming: the old form can send separate hide,
unfile and edit requests; atomicity is per request, not per form.
For rollback, pause writes and disable the switch on both workloads.
Recheck Public unfiled curator sets with the previous client; some legacy
forms may require filing to save. Do not refile or alter the audience
to make a client happy. No migration or data rewrite is required.

## Feature flags (`COLLECTIONS_ENABLED`, `COLLECTIONS_STUDENT_ACCESS`)

The independent Markers and Boards dark launch uses `MARKERS_ENABLED`
(default false), Helm `markers.enabled`, and the `markers` features response
field. See [Markers and Boards](markers-and-boards.md).

Collections are **dark-launched** so the rest of the app can keep releasing
(patch/minor bumps via release-please, `stable` re-pins) while the epic lands
one child issue at a time on `main`.

- **Backend.** `Settings.collections_enabled` (`backend/app/database.py`,
  env `COLLECTIONS_ENABLED`, default `false`). The collections router carries
  a router-wide dependency (`require_collections_enabled` in
  `routers/collections.py`) that raises the same `404 Not Found` as an
  unknown route for **every** `/api/collections*` endpoint while the flag is
  off — the API surface is indistinguishable from a build without
  collections. The check runs per request, so tests and operators can flip
  it without rebuilding the app. `CollectionsFeatureMiddleware`
  (`middleware.py`, registered in `main.py`) applies the same 404 to every
  `/api/collections*` path _before_ FastAPI parses the body, so a malformed
  write on a disabled deployment is also a 404 rather than a 422 — the two
  layers keep the surface identical to an unknown route. Admin DB export/import still includes the
  `collections` tables regardless of the flag (they exist in the schema
  either way).
- **`GET /api/features`** (`main.py`, unauthenticated, `FeaturesOut`) returns
  the Collections booleans `collections` and
  `collections_student_access`,
  among other deployment flags. The retired keys `collections_home_shelf`
  and `collection_homes` track `collections` for one release so SPAs
  built before their gates' removal (#2104) keep their capability checks
  working — the shelf and collection homes are now unconditional wherever
  Collections itself is on. These are UX hints, not secrets or
  authorization checks.
- **Frontend.** `useFeatures()` fetches `/api/features` once per mount
  (`fetchFeatures` in `api.ts`; `Features` / `DEFAULT_FEATURES` in
  `types.ts`). Until the response arrives nothing collections-related
  renders; a failed request resolves to _everything off_. When `collections`
  is `false`, `getNavigationItems` drops the Collections item
  (`requiresCollections`), `AppShell` omits the desktop tab and drawer entry,
  `useCollectionsData` never fetches, and `App.tsx` falls back from
  `?collection={id}` / `?page=collections` / the retired
  `?page=manage-collections` to browse (`effectivePage` reports
  `browse` to telemetry). When `true`, behaviour is exactly as described in
  the sections below. `getNavigationItems` additionally drops the tab
  itself (`hiddenUnderCollectionHomes`, #2102) — the page opens from a
  **Collections** app-bar icon right of Search instead — and the
  My-collections bottom drawer is suppressed everywhere, its owned feed
  becoming the page's content.
- **Deployment.** Helm value `collections.enabled` (default `false`) renders
  `COLLECTIONS_ENABLED` on the backend API pod (`charts/backend`). The
  `flux-fleet` `latest` overlay
  (`apps/overlays/latest/hriv/backend/values-latest.yaml`) sets it `true`;
  `stable` controls student exposure separately via `collections.studentAccess`.
  Because
  chart edits only reach an environment on the next chart release
  ([RELEASE_AND_DEPLOY_FLOW.md](RELEASE_AND_DEPLOY_FLOW.md)), `latest`
  shows no collections between this flag landing and the next backend
  release. `docker-compose.yml` sets `COLLECTIONS_ENABLED=true` for local
  development.
- **Removal.** The flag, `/api/features`' `collections` key and the frontend
  gating are deleted in the epic's closing issue
  ([#1419](https://github.com/bcit-tlu/hriv/issues/1419)).

### Student access (`COLLECTIONS_STUDENT_ACCESS`, #1748)

`Settings.collections_student_access` defaults to **`true`** and is checked
per request. Helm value `collections.studentAccess` (default `true`) renders
`COLLECTIONS_STUDENT_ACCESS` on the API pod. The `stable` flux-fleet overlay
pins `collections.studentAccess: false` (flux-fleet#399); `latest` leaves it
unpinned. Re-enabling students is a flux-fleet values change and rollout only,
with no hriv release required (flux-fleet#400).

With `COLLECTIONS_ENABLED=true` and `COLLECTIONS_STUDENT_ACCESS=false`, admins,
instructors and staff retain the complete collections feature. For students,
the API and UI contract is identical to `COLLECTIONS_ENABLED=false`: every
`/api/collections*` route and both `GET /api/images/collections-map` and
`GET /api/images/{id}/collections` return `404 {"detail": "Not Found"}`, never
403, **even for a student who owns the collection**. Category-tree nodes have
empty `collections` lists and the collections query is skipped. The frontend
hides all collections surfaces, including the My Collections shelf, and falls
back to Browse for collection deep links.

`CollectionsFeatureMiddleware` runs pre-auth at the ASGI layer, so it cannot
apply a role-based gate. The collections router's `require_collections_access`
dependency resolves `get_current_user` and applies the student gate; the two
images-router reads check the same centralized `collections_accessible_to`
predicate inline. `_ViewerContext.can_view` also checks it before ownership
visibility as defense-in-depth. The deployment-wide middleware remains in
place for `COLLECTIONS_ENABLED=false`.

The unauthenticated `GET /api/features` exposes `collections_student_access`
independently of `collections`; flag values are not secrets. The frontend maps
it to `collectionsStudentAccess`, treating a missing field from an older
backend as `true`, and derives one effective role-aware collections gate.
Both flags true preserve existing behavior.

Students may still be added as co-owners while gated: authorized callers of
`PUT /api/collections/{id}/owners` may target any active user. This permits
pre-staging without granting students access. There is **no data migration**:
student-owned collections persist untouched, remain admin/instructor-manageable
under the existing authority rules, and become accessible again when the flag
is enabled.

## Data model

Migration `0030_collections` (`backend/app/models.py`: `Collection`,
`CollectionImage`, `collection_programs`, `collection_groups`); migration
`0031_collection_categories` adds `collections.category_id` +
`collections.sort_order` so collections file into the Browse hierarchy;
migration `0032_collection_owners` adds `collection_owners` so several users
can co-manage one collection (#1531). Migration `0051_access_levels` (epic
#1975) adds two CHECKs holding the unified access model — a private
collection is never `hidden` (`ck_collections_private_not_hidden`) and is
never filed (`ck_collections_private_unfiled`, `category_id IS NULL`) —
and converts existing rows to the epic's four access levels (see
[Markers and Boards](markers-and-boards.md) for the shared model). The
derived, read-only `access_level` on `CollectionSummaryOut` flattens the
pair: `private` when `visibility='private'`, else `hidden` when the flag
is set, else the `visibility` value.

| Table                 | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `collections`         | `name`, `description`, `type` (`synchronized` / `sequence`, CHECK), `visibility` (`private` / `public` / `restricted`, CHECK, default `private`), `user_id` (**creator audit only** — nullable FK → `users`, `SET NULL` on delete; not ownership), `owner_program_id`, `category_id` (nullable FK → `categories`, `SET NULL` on delete; #1527), `sort_order` (tile-order position), `viewport_state` (JSONB, default `{}`), `version` |
| `collection_owners`   | User co-owners: PK `(collection_id, user_id)`, both FKs `CASCADE` on delete; index `idx_collection_owners_user (user_id)`                                                                                                                                                                                                                                                                                                             |
| `collection_images`   | Ordered membership: PK `(collection_id, image_id)`, `sort_order`; index `idx_collection_images_order (collection_id, sort_order)`                                                                                                                                                                                                                                                                                                     |
| `collection_programs` | Program scope for `visibility = restricted`                                                                                                                                                                                                                                                                                                                                                                                           |
| `collection_groups`   | Group scope for `visibility = restricted`                                                                                                                                                                                                                                                                                                                                                                                             |

### Ownership (#1531)

A collection's owners are **any number of users** (`collection_owners` rows)
**and/or** one program (`owner_program_id`, FK `SET NULL`). The two sets are
independent in the schema: `PUT …/owners` edits the user set whether or not
a program owns the collection, while assigning a program owner via
`POST …/transfer` clears the user-owner rows (a newly assigned program owner
is sole).
`collections.user_id` is **creator audit** — it records who created the row,
survives ownership changes, and goes `NULL` when that user is deleted; it no
longer participates in authorization.

- Deleting a **user** removes their `collection_owners` rows (`CASCADE`) and
  deletes every collection for which they were the **sole** owner (no other
  user owners, no program owner). Co-owned and program-owned collections
  survive — the remaining owners keep managing them.
- Deleting an **image** silently removes it from every collection
  (`collection_images.image_id` `CASCADE`).
- Deleting a **program** does _not_ delete its collections: `owner_program_id`
  becomes `NULL`. If the collection also has no user owners it is
  **orphaned** — it keeps its declared visibility but is manageable only by
  admins until reassigned.
- Deleting a **group** removes its `collection_groups` rows; unlike categories,
  a group attached to a collection does not block group deletion.
- Deleting a **category** does _not_ delete its collections:
  `category_id` becomes `NULL` (`SET NULL`) and the collection becomes
  unfiled, outside Browse. Live subtree images are
  [binned](recycle-bin.md#deleting-a-category), not moved to Browse root.

### Browse placement (#1527, #1583)

`category_id` files a collection into a category. A collection appears as a
Browse tile only when it is filed into a category; `NULL` means unfiled and
not on Browse. Filed collections appear in their category node in
`GET /api/categories/tree` (`CategoryTree.collections`) and share that
category's tile order with images and sub-categories. The Browse root
tile-order scope contains categories and images only.

The legacy bottom **My collections** drawer (#1608) was retired by
collection homes (#2102; flag removed in #2104): its owned feed became
the unpaged My Collections page content and the collapsed bottom-left
trigger no longer renders anywhere.

Opening a card keeps the caller's origin (#1529, #1608):
opened from Browse or the image viewer, the detail sits on top of the current
Browse scope (`?cat=`, or `?from=browse` at the root) and Close returns
there; opened from a Collections page, Close returns to the Collections list.

`GET /api/collections` accepts an optional `limit` from 1 to 100 (the
drawer/shelf cap). It is applied after visibility filtering so inaccessible
collections do not consume result slots; the existing updated-time
descending order is retained. For paged listings the list also accepts
`page` + `page_size` (page size 1–200; `page` without `page_size` is 422 and
`limit` may not be combined with either), `q`, `visibility`, `category_id`,
`sort` and `direction` — all applied after the visibility filter, with the
pre-slice count reported in the `X-Total-Count` header (#1631).

`GET /api/collections` is a conditional request endpoint (#1619): responses
carry a weak `ETag` (`W/"collections-{revision}-{hash}"`, hashing the
viewer's id/role/programs/groups plus the canonical query) with
`Cache-Control: private, no-cache` and `X-Browse-Revision`. A matching
`If-None-Match` (or `*`) returns `304 Not Modified` with the same headers
before the collection query runs; any collection write — including to
unfiled collections — advances the revision and mints a new tag
(`docs/browse-state.md`).

Unfiled collections remain available in the Collections and collection
management views. `GET /api/collections?uncategorized=true` keeps its
existing filter name and returns the unfiled queue; it does not mean that
those collections are Browse-root tiles.

Filing is curatorial, not ownership-bound: `POST /api/collections/{id}/move`
is admin/instructor-only and is deliberately separate from the owner-gated
PATCH. A `category_id: null` move or bulk update unfiles the collection.
Move and bulk-update writes invalidate only non-null category tile-order
scopes, plus the global browse revision — unconditionally since #1619,
because the version CAS advances `version`/`updated_at` even on a no-op
move and both fields appear in the list payload — so in-flight reorder
clients get a 409 and the tree/list ETags invalidate. `visibility` still
gates _who sees_ a filed tile; placement only gates _where_ it sits.

To feature a collection at the top of Browse, curators can file it into a
root-level category such as **Featured**. Choosing **None. Access in Collections.** unfiles
it. A Private collection can never be filed — `POST …/move` and the bulk
PATCH reject filing one with 422 `private_collection_filed`; it must be
unfiled first (or its level changed). A Private collection therefore has
no Browse tile at all: it is visible to its user owners only.

Unfiled collections no longer provide a root Browse tile to drag an image
onto. The **Add to Collection** dialog remains available for adding images
to collections; this change removes the root-tile drag-add path for students
adding to their own collections.

#### Deployment note

After deploying the A1 promotion model, every existing collection whose
`category_id` is `NULL` becomes unfiled and disappears from Browse. Curators
should file any collections intended for Browse — including home-page
features — into a category before or after deployment.

Collections are included in the admin database export/import round-trip
(`collections` key with ordered `image_ids`, `program_ids`, `group_ids`, and
`owner_ids` — the user-owner id list; legacy dumps carrying only `user_id`
import that creator as the sole owner). See
[admin-import-export.md](admin-import-export.md).

`viewport_state` is written as a whole-column replacement (never a partial
JSONB merge). The synchronized viewer (#1417, #1561) stores it as
`{ "<image_id>": { "zoom": number, "x": number, "y": number,
"rotation": number } }` — each member pane's absolute viewport position; the
relative offsets between panes are implicit across the saved entries. Keys
the stored JSONB does not recognise are ignored by the frontend validator.

## Authorization

Pure predicates live in `backend/app/authz.py`; routers call them and the
backend is authoritative (frontend gating on `permissions` is UX only).

### Who can see a collection (`can_view_collection`)

| Caller                     | private   | public | restricted                                       |
| -------------------------- | --------- | ------ | ------------------------------------------------ |
| admin / instructor / staff | yes (all) | yes    | yes                                              |
| student — owner            | yes       | yes    | yes                                              |
| student — other            | no        | yes    | only if the **program gate AND group gate** pass |

The student rows assume `COLLECTIONS_STUDENT_ACCESS=true`. When false, all
student collection reads and writes return 404, including for owners; the
non-student rows are unchanged. `COLLECTIONS_ENABLED=false` hides the feature
from every role.

**The `private` column is owners-only** (epic #1975 §5):
`can_view_collection` returns `is_collection_owner` for a
`visibility='private'` row before any role check, so an admin, instructor or
staff caller who does not hold a `collection_owners` row gets **404** — on
the list, detail, both graphs, the owner facet, the Browse-tree embed, the
image-membership endpoints (`/api/images/collections-map`,
`/api/images/{id}/collections`), `orphaned=true` (an owner-less Private row
is excluded), and every write surface (`PATCH`, `PUT …/images`,
`PUT …/viewport`, `PUT …/owners`, `POST …/transfer`, `POST …/move`,
`DELETE`, both bulk endpoints) — exactly like a collection that does not
exist. Program ownership never grants Private access: a program-owned
Private collection is unreachable even for that program's instructors.
Co-owners keep full access. Admins can explicitly opt in per request with
`admin_access=true` (403 for non-admins) to admit
Private rows and then use normal admin write authority;
the opt-in is surfaced in the UI as the
"Admin view" toggle (#1985); see
[access-levels.md](access-levels.md).

The restricted dual gate mirrors
[category visibility](category-visibility-and-programs.md): for each dimension
the collection either has no scope rows or shares at least one entry with the
student. An empty scope on a dimension is unrestricted on that dimension.
Callers must always pass **both** `user_program_ids` and `user_group_ids`.

A filed collection is additionally gated by its **category's** ancestor
visibility: a student sees the collection only when the collection gate AND
the category gate both pass (a hidden/restricted category hides everything
inside it, mirroring images). This applies identically to `GET
/api/collections`, `GET /api/collections/{id}` and the category tree embed.

**Hidden collections (#1559).** `collections.hidden` (default `false`,
migration `0033_collection_hidden`) is the curatorial hide flag, analogous
to `Image.active` / `Category.status='hidden'` but with one deliberate
difference: because collections can be student-owned, a hidden collection
drops out of every student's list/tree/detail **except its owners** —
hiding never locks an owner out of their own work. Non-students (admin,
instructor, staff) see hidden collections everywhere. The rule lives in the
central `_ViewerContext.can_view` gate, so list, detail, Browse-tree embed
and write-endpoint 404/403 checks all agree; a hidden collection is **404**
(not 403) for a non-owner student on any endpoint, so its existence never
leaks.

### Images inside a collection

Students receive only images they could open via `GET /api/images/{id}` —
`image.active` **and** the image's category (with ancestors) passes the dual
gate. Invisible images are **omitted** from `images`, `image_count` and
`cover_thumb`; the collection itself is still returned. Non-students see every
referenced image, including inactive ones. Omitted members survive a student's
`PUT …/images` (see **Image list** below), so a hidden image is never removed
by someone who cannot see it.

### Collection homes (epic #2091; always on since #2104)

A collection can **hold** images: an image whose home is a collection
(`images.home_collection_id`) belongs to it the way a filed image belongs
to its category. The `COLLECTION_HOMES_ENABLED` runtime flag was removed
by the epic's closing issue (#2104) — homes are unconditional.

**Which collections can be homes (epic rule 8).** One validator
(`app/collection_homes.py: validate_home_collection`) is shared by every
destination write — upload, bulk import, Move Image and Bulk Edit. The
target must be a `sequence` collection, owned by an admin or instructor
user or by a program, and never Private; violations are **422**
`invalid_home_collection`. A target the caller may not even view (e.g.
someone else's Private collection) answers
exactly like one that does not exist — the error never reveals that the id
is real. The caller must also pass
`can_edit_collection` on the target (**403** otherwise) because homing
writes its member list.

**Membership invariant (epic rule 6).** Homing an image creates its
`collection_images` row in the same transaction, appended to the end of
the member order — or reuses the existing row when the image is already a
linked member, bumping the collection `version` either way so a member-list
edit read before the move fails its optimistic-concurrency check instead of
dropping the newly homed image. Moving it out removes **every** slot the
image holds in its old home (a sequence can slot one image once per saved
view), unless the request passes `keep_link: true` (the image stays as an
ordinary linked member with all of its slots).
`PUT /api/collections/{id}/images` and the remove-member paths reject
dropping a homed member — **422** `move_required` — because a homed image
leaves only by Move Image (epic decision 8); removing a merely-linked
member still works.

**Level and ownership guards (epic decision 11).** A collection that holds
images — or has writes in flight homed to it (an upload still
pending/processing, or a bulk import queued/running even before its first
source row exists), closing the validation-to-processing race — can never
become Private (**422** `collection_holds_images` on the PATCH transition),
and `PUT …/owners` / `POST …/transfer` may not leave it student-only-owned
(same 422). Type is already immutable on PATCH, so a sequence collection
holding images can never become `synchronized` either.

**Destinations.** Upload (`POST /api/source-images/upload`), bulk import
(`POST /api/admin/bulk-import/`), Move Image (`PATCH /api/images/{id}`)
and Bulk Edit (`PATCH /api/images/bulk`) each accept a destination that is
a category **or** a collection (`home_collection_id`), never both (400 on
upload/bulk-import multipart, 422 from schema validation on the JSON
paths). On Move/Bulk Edit an explicit `home_collection_id: null` moves a
homed image to the Browse root, and a `category_id` write on a homed image
moves it out to that category — but a `category_id: null` echo (edit
dialogs send it on every save; a homed image is unfiled) is inert and never
strips the home, so a plain metadata save cannot publish an image past its
home's restrictions. Homing always unfiles the image — a homed image is
never in a category (CHECK `ck_images_single_home`). Browse revision,
tile-order scopes and the collection `version` bump exactly as for today's
membership and move changes. Replace Image metadata may not re-file a homed
image into a category (**422** `move_required`). Homed images are not
Browse-root tiles: the tile-order loaders define the root scope exactly as
`list_images` does (no category **and** no home), so a root reorder never
deadlocks against an image that moved into a collection.

#### Moving linked originals

`POST /api/collections/move-linked-originals` accepts `moves`, a non-empty
array of `{image_id, source_category_id, source_collection_id, destination_id,
destination_version}`. Both source fields are required; both null means
Browse root. Send one entry per original, not one per saved view.

Admins and instructors can move originals to eligible collections they can
view and edit. The destination must already link the original. All moves
commit together (204). A missing/binned image returns 404; duplicate
originals or ineligible destinations return 422; insufficient destination
edit authority returns 403. A changed home, missing link, unchanged home
or stale destination version returns 409. Refresh and review before retrying.

The write changes the home without rewriting any membership rows. A former
collection home retains its links, including all saved views. Image versions,
affected collection versions, tile-order scopes and Browse state advance.
Student access follows the destination; unlike exact-copy conversion, this
does **not** copy the old restrictions or remove the source category.

**Manage Images** offers individual, selected and all linked originals
when the collection accepts uploads and the membership draft is clean.
**Move linked images** in category deletion matches live impact entries
to editable sequence collections outside the subtree. A unique destination
is suggested; ambiguous or ineligible links and unlinked originals stay
put unless explicitly moved. The move closes the delete prompt.

For admins and instructors, summaries and detail include `home_eligible`,
computed with the same predicate as the write. With collection domains
enabled, an inactive instructor cannot qualify a collection as a home.
Both entry points also require edit permission. Older cached summaries
fall back to the visible owner roles; the server always rechecks.

Both reviews group originals with the same source and destination. Hidden
is independent of the program and group requirements. Compare requirements
across the entire filing path, including the collection's own Restricted
audience. Show the before and after audiences only when they differ. If the
home cannot be resolved, do not assume unrestricted access.
Compare student owner exceptions separately: an owner bypasses a
collection's Hidden flag and its own restrictions, but not a hidden
filing category or a program/group requirement on the filing path.

**Deleting a collection with home-write history (#2096).** Deleting a
collection that holds images **bins them in the same transaction** — each
image soft-deletes into the recycle bin with a
`<category path> › <collection name>` label and its home remembered in the
`deleted_from_home_collection_id` tombstone (the live RESTRICT FK is nulled,
so a binned row never pins a collection against deletion). Restoring such
an image with no destination fails **422 `original_category_missing`** —
its original home collection is gone — unless a fallback or an explicit
`collection_id` destination is supplied (see
[recycle-bin](recycle-bin.md)). Only **in-flight writes** still block the
delete (**422 `collection_holds_images`**): an upload pending/processing
or a bulk import queued/running would otherwise populate a deleted
collection. Terminal records (completed/failed upload rows and finished
import jobs) never block: they are detached — `home_collection_id` nulled,
rows and file metadata preserved — so their RESTRICT keys do not pin an
emptied former destination forever. The same detach runs inside database
restore: source rows are deleted before collections, and surviving
bulk-import jobs (never exported) are detached so they cannot resume
homing into replaced data. The delete confirmation is backed by
`GET /api/collections/{id}/delete-impact` (`{ homed_count, linked_count,
linked_elsewhere }`), and deleting a **category** is a hard block while it
or any sub-category contains a collection — **409
`category_has_collections`**, decision 24.

**Ownership continuity on user and program deletion (#2097, decision 21).**
A collection that holds images must never be orphaned or destroyed by a
user/program lifecycle write, so every such write runs a guard
(`collections_needing_reassign_for_users` /
`collections_needing_reassign_for_program`): deleting a user, bulk-deleting
users, demoting admins/instructors (single edit or bulk role change),
deactivating users (single edit or bulk status change), and deleting a
program. A collection is **stranded** when it holds images (or has
in-flight homed writes), the departing party is among its owners (or is its
owning program), and no _remaining_ owner is an active admin or instructor —
epic rule 8's ownership prong evaluated after the write. When anything is
stranded the write answers **409** with
`detail = {"code": "reassign_required", "message": …, "collections": [{"id", "name", "type"}, …]}`
(sorted by case-folded name) and nothing is written. Retrying the identical
request with `reassign_to_user_id` — a query param on `DELETE /api/users/{id}`
and `DELETE /api/programs/{id}`, a body field on `PATCH /api/users/{id}` and
the three bulk endpoints — appoints that user as an **additional co-owner**
of every stranded collection in the same transaction (`version` bumps like
`PUT …/owners`, so a member-list write validated against the old version
still fails its concurrency check) and the write proceeds. A departing
user's own owner rows still cascade away with them; the target must exist,
be active, be an admin or instructor, and not be among the departing users,
else **422**. Ownerless collections that predate the guard (or arise from
rows that only link images, which never block) are reported by
`GET /api/collections/ownerless-summary` (admin only, unflagged) as
`{total, holds_images, links_only}`; the Admin page surfaces the count with
a Review shortcut that toggles an inline
list of the ownerless rows with per-row **Open** and **Reassign…** actions
(the owners dialog doubles as the reassign surface, resolving the write
`version` from a fresh detail read at save time; the list fetch passes
`admin_access` when access levels are on so Private ownerless rows stay
visible) — and the
frontend's guarded dialogs catch the 409 inline with an ownership-transfer
picker before retrying.

**Reading homed images (#2095).** A homed image belongs to its collection,
never to a category or the Browse root (epic rule 7), and every listing
agrees:

- The category tree's per-category image arrays, the `uncategorized=true`
  root bucket, category fallback covers and category tile-order scopes all
  exclude homed images; a reorder naming one is rejected exactly like an
  unknown id. Tree nodes carry direct-member counts (`child_count`,
  `collection_count`, `image_count`) — sub-category images are never rolled
  up, and images inside collections count on the collection, never on the
  category.
- `ImageOut.location` reports where an image lives: `category_path` (the
  `›`-joined label chain of its category — or, for a homed image, of the
  category its home collection is filed in, `null` when the collection is
  unfiled) plus `home_collection_id`/`home_collection_name` for homed
  images. It is resolved server-side (`resolve_image_locations`) on
  `GET /api/images`, `GET /api/images/{id}`, collection members, collection
  graph image nodes and the measurement review list — nobody can open an
  image whose home they may not view, so the location never discloses
  anything the image itself does not already imply.
- `GET /api/images?home_collection_id=<id>` filters the Manage list to
  images homed in that collection ("in collection X"); students still pass
  the visibility clause, so an invisible collection simply yields no rows.
- `CollectionSummaryOut`/`CollectionOut` split visible membership into
  `homed_count` (homed here) and `linked_count` (linked from elsewhere) —
  same visible-only convention as `image_count`. Each member carries
  `homed_here` and its true `location`, so the UI can distinguish linked
  images (#2100 designs the visual treatment).
- `GET /api/collections/{id}/linked-elsewhere` backs the convert/delete
  warnings: for each of the collection's homed images linked from other
  collections, the linking collections the caller may view are named and
  the rest are counted in `hidden_count` — a private or otherwise
  invisible linking collection is never disclosed.

**Conversions (#2096).** Categories and sequence collections convert in
both directions — epic decisions 12/23/24 — each in one transaction that
preserves effective student access exactly (the filing parent is unchanged
and the program/group restrictions carry across, so both halves of the
dual gate evaluate identically before and after). The category-side
endpoint requires the collections feature itself (404 while it is
off). In either direction the sibling scope is resequenced contiguously
so the converted tile keeps its exact Browse index even when sibling
tiles tie on `sort_order`.

- **Category → collection** — `POST /api/categories/{id}/convert-to-collection`
  (admin/instructor). The leaf category becomes a `sequence` collection
  filed in the category's parent at the category's tile position, carrying
  the category's name, cover pin, Hidden state, and program/group
  restrictions (as Restricted targets — unrestricted converts to Public),
  owned by the converting user; the category's live images become homed
  members in tile order, and the emptied category row is deleted. This is
  decision 24's escape hatch for the category-delete 409. Rejections
  (**422 `category_not_convertible`**): root-level categories (a course
  collection must be filed), categories with sub-categories, categories
  holding collections, and categories targeted by in-flight uploads or
  bulk imports (their SET NULL destination would otherwise publish at the
  unrestricted Browse root); terminal write records are detached.
- **Collection → category** — `POST /api/collections/{id}/convert-to-category`
  (admin/instructor, edit authority on the collection). The sequence
  collection becomes a category under the category it is filed in; its
  homed images move into the new category in member order, and its cover
  pin becomes the category's `metadata.card_image_id`. **Linked members
  are not moved** — their membership rows go with the deleted collection
  and are reported in `dropped_members` (live images only — recycled
  identities are bin data and never named); member saved views and labels
  are discarded (`discarded_saved_views` / `discarded_labels`), and the
  discarded slots' rendered thumbnails are cleaned up after commit. A
  personal (unfiled) collection must name `parent_category_id` in the
  request body; explicit null (a root-level category) is rejected for
  Restricted or Hidden collections, whose carried restrictions need
  ancestor context. In-flight writes homed to the collection block the
  conversion exactly as they block deletion (**422
  `collection_holds_images`**); terminal upload/import records are
  detached. Further rejections (**422 `collection_not_convertible`**):
  sibling-label collisions (category labels must be unique within the
  parent scope, matching `POST /api/categories`), and Hidden/Restricted
  collections with a **student** co-owner, whose owner-only access has no
  equivalent on a category (staff read non-Private items regardless of
  ownership, so only students can be locked out). Preflight:
  `GET /api/collections/{id}/convert-to-category-impact`
  (`{ linked_members, saved_view_count, label_count, linked_elsewhere }`).
- **Course ↔ personal** — unfiling a collection that holds images
  (`POST …/{id}/move` or `PATCH /api/collections/bulk` with
  `category_id: null`) is the course → personal conversion: the collection
  keeps its homed images and **lands as Hidden** (`hidden: true`) — never
  Private, which decision 11 forbids for holding collections. The hide is
  sticky in both directions: re-filing never auto-unhides, filing never
  widens — widening is always a separate curatorial act. Ownership is
  untouched by unfiling: owners — including student/staff co-owners —
  keep their owner access through the Hidden gate exactly as before, so
  unfiling a co-owned collection out of a restricting category widens
  nothing for them (they already opened it as owners) while strictly
  narrowing everyone else's access. Removing a co-owner who should lose
  access is an explicit separate step.
- **Duplicate absorption (#2103).** Decision 15's cleanup pair:
  `GET /api/collections/duplicates-report` (admin/instructor) lists every
  filed sequence collection whose members all share one home category,
  each row naming the collection, the mirrored category, whether the
  collection is an **exact copy** (same image set as the category's
  direct images _and_ the category has no sub-categories or other
  collections) and — when it is not — what differs (extra category
  images, sub-categories, held collections, or a top-level category the
  collection cannot replace). Exact copies convert in one step via
  `POST /api/collections/{id}/absorb-category` (admin/instructor; role
  authority matching `convert-to-collection`): in one transaction the
  category's live images become homed members in collection order
  (saved views and labels kept), the category's program/group
  restrictions and Hidden state carry onto the collection without
  widening, the collection is refiled into the category's parent at the
  category's tile position, and the emptied category is deleted —
  effective student access is unchanged before and after. Non-exact
  pairs answer **422 `collection_not_exact_copy`** (wrong type, unfiled,
  set mismatch, or the category has sub-categories, filed collections,
  in-flight writes, or no parent); a missing collection or category
  answers **404**. Non-widening guards also 422: the collection must be
  filed **beside** the category (taking the category's place can never
  expose the tile to students the old filing excluded), every user owner
  must be a curator (homing course images hands owners recycle-bin
  authority over them, and a student co-owner would bypass a carried
  Hidden/Restricted gate through ownership), and the collection's own
  gate must be open or already identical to the category's (carrying
  then strictly narrows or is a no-op). A concurrent member edit
  committed mid-validation answers **409** — the closing conditional
  version bump doubles as the drift check. Linked members stay linked.
  The duplicates report requires the collections feature itself (404
  while it is off).

### Who can manage a collection (#1531)

"Owner" below means holding a `collection_owners` row; "program instructor"
means an instructor who belongs to the collection's `owner_program_id`.
**Staff hold full student parity on owned collections** — they share the
student columns below (viewing remains unrestricted for them, like
instructors).

| Predicate                     | admin | instructor (owner / program) | student/staff — sole owner | student/staff — co-owner | non-owner |
| ----------------------------- | ----- | ---------------------------- | -------------------------- | ------------------------ | --------- |
| `can_edit_collection`         | yes   | yes                          | yes                        | yes                      | no        |
| `can_change_collection_scope` | yes   | yes                          | yes                        | no                       | no        |
| `can_delete_collection`       | yes   | yes                          | yes                        | no                       | no        |
| `can_transfer_collection`     | yes   | yes                          | no                         | no                       | no        |
| `can_hide_collection` (#1559) | yes   | yes¹                         | no                         | no                       | no        |

¹ `can_hide_collection` is curatorial-global for admins/instructors — like
filing (move), it is not ownership-bound, so an instructor may hide/show any
collection. Students and staff can never hide or unhide, including their own
collections — a student owner of a hidden collection keeps view access but
gets **403** on a `hidden` PATCH.

Scope changes (visibility + restricted `program_ids`/`group_ids`) and
deletion deliberately require the stricter predicate: a co-owner may edit
content but cannot widen visibility on a shared collection or delete it out
from under the other owners. Orphaned collections (no `collection_owners`
rows and `owner_program_id` `NULL`) satisfy none of the owner/program
branches, so only admins may edit, delete or reassign them.

Attaching `restricted` scope follows the category rules:
`can_attach_program_to_collection` (admins any program; instructors only
programs they belong to) and `can_attach_group_to_collection` (admins any
group; instructors only groups they manage). Students and staff cannot use
`restricted` visibility.

### Levels by role on write (epic #1975, #1981)

The write paths enforce which access level a role may choose; see
[Access levels](access-levels.md) for the whole model.

| Level        | admin / instructor           | student / staff |
| ------------ | ---------------------------- | --------------- |
| `private`    | yes                          | yes             |
| `hidden`     | yes (`can_hide_collection`)  | no              |
| `restricted` | yes (needs a target — below) | no              |
| `public`     | yes                          | yes             |

With collection domains disabled, when `visibility`
is omitted on create, a **curator's** collection is created Hidden
(`visibility='public'`, `hidden=true`) instead of Private — curators file
what they publish, and every other new collection is Private. The create
dialog sends `visibility` explicitly and defaults to Private wherever the
option is offered, so this Hidden fallback only covers API callers that
omit the field.

Cross-field rules on create and update:

- **Private is never hidden** → **422** `private_hidden` (a hide must name
  the audience it keeps, e.g. `visibility='public'`).
- **A Private collection is never in Browse** → **422**
  `private_collection_filed`. Rejected paths: create with `category_id`,
  PATCH `visibility='private'` on a filed collection,
  `POST …/move` filing a Private collection, and bulk PATCH `category_id`
  on Private rows. The detail is machine-readable (`code` plus context
  such as `collection_ids`) so the UI can explain that the collection must
  be unfiled first. A curator-created Private collection stays unfiled —
  the curators-must-file rule does not apply, since Private never appears
  in Browse.
- **Restricted needs a target** → **422** when `visibility='restricted'`
  would leave both `program_ids` and `group_ids` empty, on create and on
  any PATCH that touches scope.
- **A Private collection always keeps a user owner** → **422**
  `private_no_owners` (program ownership never grants Private
  access, so a Private item with no user owner is unreachable). Rejected
  paths: PATCH `visibility='private'` on a collection with no user
  owners, `PUT …/owners` emptying the user-owner set on a Private
  collection, and `POST …/transfer` reassigning a Private collection to
  a program (the program must take a non-Private level first).
- **A curator's hide locks the level.** While the collection is `hidden`,
  a caller without `can_hide_collection` gets **403** on any scope field
  (`visibility`, `program_ids`, `group_ids`); content edits and the
  owner-view carve-out are unaffected, and a curator's unhide releases the
  lock.

PATCH is **field-level authorized**: `name`/`description` only require
`can_edit_collection`, while `visibility`/`program_ids`/`group_ids` require
`can_change_collection_scope` — a co-owner may rename a shared collection but
gets **403** if the body touches scope. A PATCH that **only** sets `hidden`
is the third carve-out (#1559): it requires `can_hide_collection` (any
admin/instructor) rather than `can_edit_collection`, so a curator can hide a
collection they cannot edit. Bundling `hidden` with any content/scope field
falls back to the normal edit/scope gates — the carve-out is exact and never
weakens the stronger checks.

## API surface

Base path `/api/collections` (router `backend/app/routers/collections.py`).
All endpoints require a JWT bearer token — there is no unauthenticated variant
(see [unauthenticated-routes.md](unauthenticated-routes.md)). Every endpoint
below answers `404` while `COLLECTIONS_ENABLED` is off, or for a student while
`COLLECTIONS_STUDENT_ACCESS` is off (see
[Student access](#student-access-collections_student_access-1748)).

| Method | Endpoint                                | Min role                                                             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------ | --------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/collections`                      | student                                                              | Visible collections as `CollectionSummaryOut[]`. Query: `type`, `mine`, `owner_user_id`, `owner_program_id`, `orphaned` (**admin only**, others **403**), `uncategorized=true` (unfiled queue, not on Browse), plus search/sort/paging (#1631): `q` (case-insensitive substring over name, description and owner label; `%`/`_` literal), `visibility` (repeatable; private/public/restricted, else **422**), `category_id` (repeatable, ancestor-aware — matches descendants, unfiled never matches), `student_curated` (`true` = only student-curated rows — the badge marker; `false` = every other curator kind), `hidden` (stored flag — `true`/`false`), `sort` (`id`/`name`/`type`/`visibility`/`access_level`/`description`/`category`/`image_count`/`owner`/`hidden`/`created_at`/`updated_at`, else **422**; `visibility` orders by the derived level Private, Hidden, Restricted, Public — `access_level` is an explicit alias for the same ordering, the key the Scope column sorts by (#1979) — epic #1975 §10), `direction` (`asc`/`desc`, else **422**; default `desc` for `id`/`image_count`/`created_at`/`updated_at`, `asc` otherwise; ties break on `id` in the same direction), `page`/`page_size` (**422** for `page` without `page_size`, or combined with `limit`; `page_size` alone = page 1; `X-Total-Count` header = filtered pre-slice count). Default order `updated_at` desc. |
| GET    | `/api/collections/owners`               | student                                                              | Distinct owners (user owners + owning programs, `CollectionOwnerOut[]`) across the caller-visible collections — backs the Owner facet now that the list is paged (#1631). Optional `type` query (**422** on unknown type). Sorted by (name, kind, id).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| GET    | `/api/collections/ownerless-summary`    | admin                                                                | Ownerless-collection counts (#2097) as `{total, holds_images, links_only}` — rows with no user owners and no owning program, split by whether they hold images. **Unflagged** (works regardless of `COLLECTIONS_ENABLED`) so the Admin page notice can report pre-existing ownerless rows. **403** for non-admins.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET    | `/api/collections/{id}`                 | student                                                              | `CollectionOut` (summary + ordered `images: ImageOut[]`, `program_ids`, `group_ids`, `viewport_state`). **404** when missing _or_ not visible (no existence leak).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| GET    | `/api/collections/graph`                | student                                                              | Graph hub view (#1628). Query `order` = 1, 2 or 3 (default 1, other values **422**). `collections` = the same visibility-filtered set an unfiltered `GET /api/collections` returns, same ordering; `image_count` is visible-members-only. `order≥2` adds `images`: each caller-visible member image once, `collection_ids` listing every _visible_ collection containing it plus `category_id` (edges implied). `order=3` adds `categories`: every caller-visible category with ≥1 visible image (#1633)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| GET    | `/api/collections/{id}/graph`           | student (404 if not visible)                                         | Single-collection perspective for the dialog (#1628). `collection` node + `images` = the hub's caller-visible members in member order. `order=1`: each `collection_ids` is `[id]` and `related_collections` is `[]`; `order≥2`: `collection_ids` spans every visible collection containing the image and `related_collections` lists those collections (deduplicated, excluding the hub, sorted by name then id). `order=3` adds `categories` limited to the hub members' categories (#1633).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| POST   | `/api/collections`                      | student                                                              | Create; owner = caller (`user_id`). Body `CollectionCreate`: `name`, `description?`, `type`, `visibility` (omitted → `private`, **except** a curator's collection is created Hidden — `visibility='public'`, `hidden=true`), `hidden?` (curator-only, **403** otherwise), `category_id?`, ordered `image_ids`, `program_ids` / `group_ids` (restricted only). Level by role: `restricted` is curator-only; Admins and instructors must provide a valid category — **except** `private` creates, which are always unfiled (Private never enters Browse; explicit `category_id` on `private` → **422** `private_collection_filed`; `private` + `hidden` → **422** `private_hidden`); `restricted` with no scope target → **422**. Staff and students create unfiled collections and cannot file on create. Filed creates bump the category tile-order scope and Browse revisions. **201** `CollectionOut`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| PATCH  | `/api/collections/{id}`                 | student (must pass `can_edit_collection`)                            | Body `CollectionUpdate`: any of `name`, `description`, `visibility`, `program_ids`, `group_ids`, `hidden`, `cover_image_id`, `cover_blank` + required `version`. `type` is immutable (**422** if changed). `cover_image_id` pins the tile cover to a member the caller can view (**422** for a non-member or invisible member; `null` restores the first-member fallback). `cover_blank=true` is the explicit "no cover" pick — the tile renders the type-logo placeholder; the two cover states are mutually exclusive (a `cover_image_id` write clears the flag; `cover_blank=true` clears the pin). A `hidden`-only body instead requires `can_hide_collection` (any admin/instructor — curatorial, not ownership-bound); mixing `hidden` with other fields keeps the normal gates. Access-level rules (epic #1975): scope writes follow the role×level table above (`restricted` curator-only); `visibility='private'` on a filed collection → **422** `private_collection_filed`; leaving the collection `private`+`hidden` → **422** `private_hidden`; `visibility='private'` leaving no user owners → **422** `private_no_owners`; `restricted` with no scope target → **422**; while the collection is `hidden`, scope fields are locked to callers without hide authority (**403**). Returns fresh `CollectionOut`.                                                                               |
| DELETE | `/api/collections/{id}`                 | student (must pass `can_delete_collection`)                          | **204**.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| PATCH  | `/api/collections/bulk`                 | admin / instructor (any — curatorial, not ownership-bound)           | Bulk-update curatorial fields (#1578). Body `CollectionBulkUpdate`: `collection_ids` + optional `category_id` (refile; `null` = unfiled) and `hidden` (hide/show for students). Scope fields are not bulk-editable. **404** when any id is missing, **422** unknown category — also **422** `private_collection_filed` when a `category_id` targets a Private row and **422** `private_hidden` when `hidden=true` targets a Private row (both echo the offending `collection_ids`), **409** when a row moved or vanished between the read and the row lock (retry). Atomic; bumps only non-null source/destination scope revisions for moved rows and the browse revision; `version` advances only on rows that actually change. Returns `CollectionSummaryOut[]` in request order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| DELETE | `/api/collections/bulk`                 | student (must pass `can_delete_collection` on **every** id)          | Bulk-delete (#1578). Body `CollectionBulkDelete`: `collection_ids`. **404** when any id is missing or not viewable (same no-probe rule as the single DELETE), **403** when any row fails `can_delete_collection`, **409** when a row moved or vanished between the read and the row lock. Atomic — one failure deletes nothing; **204** on success.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| PUT    | `/api/collections/{id}/images`          | student (must pass `can_edit_collection`)                            | Replace the whole ordered image list (add / remove / reorder in one call). Body `CollectionImagesUpdate`: `image_ids`, `version`. `sort_order` is rewritten to `0..n-1`. A dropped pinned member clears `cover_image_id` back to the fallback; a retained member the caller cannot see keeps the pin. Returns fresh `CollectionOut`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| PUT    | `/api/collections/{id}/viewport`        | student (must pass `can_edit_collection`)                            | Replace `viewport_state` wholesale. Body `CollectionViewportUpdate`: `viewport_state` (JSON object), `version`. Returns fresh `CollectionOut`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| POST   | `/api/collections/{id}/move`            | admin / instructor (any — filing is curatorial, not ownership-bound) | File the collection into a category or unfile it from Browse. Body `CollectionMove`: `category_id` (required, `null` = unfile) + `version`. **404** missing collection, **422** unknown category — and **422** `private_collection_filed` when filing a Private collection (Private never enters Browse; unfile it only) — **409** stale version. Keeps `sort_order`; bumps only non-null source/destination scope revisions and the browse revision. Returns fresh `CollectionOut`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| PUT    | `/api/collections/{id}/owners`          | instructor (must pass `can_transfer_collection`)                     | Replace the **user-owner set** wholesale (`CollectionOwnersUpdate`: `user_ids` + `version`). Targets must be active users (**422**); removing every user owner while no program owns the collection is **422** (orphan guard); emptying the user-owner set on a `private` collection is **422** `private_no_owners` — even when a program owns it, since program ownership never grants Private access. **404** if not visible, **403** if not transferable, **409** stale version. Returns fresh `CollectionOut`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| POST   | `/api/collections/{id}/transfer`        | instructor (must pass `can_transfer_collection`)                     | Reassign **program** ownership (#1531). Body `CollectionTransfer`: `program_id` (required, `null` = back to the user owners) + `version`. Setting a program clears the `collection_owners` rows — a program owner is sole. **404** if not visible, **403** if not transferable or the program is outside the instructor's memberships, **422** unknown program / clearing a program owner with no user owners to fall back on / transferring a `private` collection to a program (`private_no_owners` — change its level first), **409** stale version. Returns fresh `CollectionOut`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| GET    | `/api/collections/duplicates-report`    | admin / instructor                                                   | One-category duplicates report (#2103, decision 15): every filed sequence collection whose live members all share one home category, `DuplicatesReportRowOut[]` — collection + category identity, `member_count` / `category_image_count`, `exact_copy`, and the difference counts (`extra_in_category`, `subcategory_count`, `category_collection_count`). Sorted by collection name then id. 404 with collections off.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| POST   | `/api/collections/{id}/absorb-category` | admin / instructor                                                   | Convert an exact-copy pair in one transaction (#2103): body `AbsorbCategoryRequest` `{category_id}`. The category's live images re-home into the collection (membership rows untouched — member order, saved views and labels preserved), the collection adopts the category's program/group restrictions and Hidden state without widening and re-files into the category's parent at the category's tile position, and the emptied category is deleted. **404** missing/invisible collection or unknown category; **422** `collection_not_exact_copy` unless the pair is an exact copy (sequence type, filed, member set equal to the category's live direct images, and the category a leaf with no filed collections, no in-flight writes, and a parent) and the non-widening guards pass (filed beside the category, no student/staff user owners, own gate open or identical to the category's); **409** when a concurrent member edit commits mid-validation. Returns fresh `CollectionOut`.                                                                                                                                                                                                                                                                                                                                                                                                        |

`CollectionSummaryOut`: `id`, `name`, `description`, `type`, `visibility`,
`hidden` (#1559 — serialized to every caller; students only ever receive it
as `true` on collections they own), `owners` (`[{user_id, program_id,
name, role}]` — user entries carry `user_id` and the owner's current
`role`; the program entry carries `program_id` and `role: null`, the
unused id is `null`; `[]` when
orphaned), `student_curated` (`true` when the creator (`user_id`, which
survives ownership edits) or any user-owner is a student — drives the
scope-cluster badge (tile, table Scope cell, detail header) and the
graph legend), `image_count` (visible-to-caller), `cover_thumb`
(standalone thumbnail if `has_custom_cover` is true, otherwise the
pinned `cover_image_id` thumb when it resolves to a member visible to the
caller, else the first visible image thumb; `null` while `cover_blank` is
set), `cover_image_id` (the honored
pin, or `null` when the stored pin is unset or invisible to the caller),
`cover_blank` (the explicit "no cover" pick — the tile renders the
type-logo placeholder),
`version`, `category_id`, `sort_order`,
`created_at`, `updated_at`,
`permissions {can_edit, can_delete, can_change_scope, can_transfer,
can_hide}`.
(`collections.user_id` is creator-audit only and is not serialized.)

`CollectionOut` adds `member_count` (#1529). For non-students it is the
nominal member total; for students it is clamped to `len(images) + 1` when
members are hidden, so it signals _that_ restricted members exist — the
"all images restricted" message intentionally reveals that much — without
disclosing how many. It is detail-only so list rows and Browse tiles cannot
leak hidden membership; viewers use it to tell an all-restricted collection
(`member_count > 0`, no visible `images`) apart from a truly empty one
(`member_count === 0`).

### Graph endpoints (#1628)

Two read-only endpoints serve the hub-and-spoke graphs rendered by the
Collections page and the collection-page dialog. Both are available to every
authenticated role and are filtered server-side by the same
`_ViewerContext` gates as `GET /api/collections` — non-viewable collections
appear nowhere in the payload, including inside `collection_ids`.

`GET /api/collections/graph?order=1|2|3` (default `1`) returns
`CollectionsGraphOut`: `order`, `collections` (a `CollectionGraphNodeOut`
per viewable collection — `id`, `name`, `type`, `image_count`, `hidden`,
`student_curated` (the same creator-or-co-owner-is-student marker the
summary carries — the payload omits owners entirely), `category_id` —
ordered like the list endpoint by `updated_at` desc, `id`
desc), `images` (empty at `order=1`), and `categories` (empty below
`order=3`). At `order` ≥ 2, `images` contains one
`CollectionGraphImageOut` per caller-visible member image — `id`, `name`,
`collection_ids` listing every _visible_ collection containing it
(ascending; the list is sorted by image id), and `category_id` (always
present, `null` when uncategorized, at every order). Edges are implied
(hub→collection, collection→image) — no explicit edge list is sent.
`image_count` always counts only members the caller may see, so students
cannot learn how many members are restricted from them.

At `order=3` (#1633), `categories` adds one `CollectionGraphCategoryOut`
per category the caller may see that holds ≥1 caller-visible image
(direct members only, not descendants) — including categories whose images
are in no collection, which render as isolated nodes so instructors can
spot collections still to create. Fields: `id`, `label`, `path` (the
`›`-joined label chain from the root), `image_count` (caller-visible
images in that category). Students get only categories outside their
excluded set; a hidden/restricted category appears neither in `categories`
nor as any image's `category_id` (such images are filtered out anyway).

`GET /api/collections/{id}/graph?order=1|2|3` returns `CollectionGraphOut`
for the collection-page dialog: the same node fields for the hub
collection, plus `images` = the hub's caller-visible members in member
order (each `collection_ids` is `[id]` at `order=1`), plus
`related_collections` — at `order` ≥ 2, the other viewable collections
sharing ≥1 visible member, deduplicated, excluding the hub, sorted by name
then id, so the dialog can render the related nodes without extra requests
(switching perspective to a related collection fetches _its_ `/graph`).
At `order=3`, `categories` is limited to the categories of the hub's
visible members (uncovered categories are a main-page concern). Missing or
non-viewable collections are **404**, never 403.

`/api/collections/graph` is registered **before**
`/api/collections/{collection_id}` in the router; FastAPI would otherwise
parse the literal `graph` segment as the int path parameter and answer 422.

Each `CategoryTree` node additionally carries `collections:
CollectionSummaryOut[]` — the collections filed into that category, subject
to the same visibility filtering as `GET /api/collections` (collection gate
AND category ancestor gate). When `COLLECTIONS_ENABLED` is off, or the caller
is a student with `COLLECTIONS_STUDENT_ACCESS=false`, the field is
always empty and the collections query is skipped entirely, so flag-off
deployments neither leak collection data nor grow the tree query count.

Member image URLs (`cover_thumb`, `images[].thumb`, `images[].tile_sources`) are
tokenized at serialization time exactly like `GET /api/images/{id}` (see
[tile-delivery-boundary.md](tile-delivery-boundary.md)), so the viewer's tile
token renewal keeps working from collection responses.
When `has_custom_cover` is true, `cover_thumb` instead carries a
[standalone cover reference](category-visibility-and-programs.md#standalone-browse-covers).
The client sends its credential in the Authorization header only.

`GET /api/images/{id}/collections` (#1586) is a cross-router read served by the
**images** router (`routers/images.py`), not the collections router. It returns
the `CollectionSummaryOut[]` the caller may view for the collections an image
belongs to (the `collection_images` membership join), ordered by name. It reuses
the image 404 gate of `GET /api/images/{id}` (a hidden/inactive/missing image is
a 404, not an empty list) and then filters the memberships through the same
visibility rules as `GET /api/collections`, so a student never learns a
private/restricted collection exists. Because `CollectionsFeatureMiddleware` only
guards `/api/collections*`, this `/images` path self-gates on
`COLLECTIONS_ENABLED` and the student-access predicate inline (404 when gated),
and the frontend only calls it when its effective role-aware `collectionsEnabled`
gate is on — so gated sessions add no request per image
view.

`GET /api/images/collections-map` is the bulk sibling backing the Manage
images **Collections** column: one query returns `{image_id: [{id, name}]}`
covering every membership where both the collection and the image are
caller-visible — the same dual gate as the per-image read, minus the
membership join's per-row cost. It self-gates on both collections flags the
same way and the frontend fetches it lazily, only while the opt-in column
is enabled.

### Write semantics (#1412)

Every mutation re-checks authority server-side; the `permissions` block in
responses is a UX hint only.

**404 vs 403.** A caller who cannot _view_ the collection (per
`can_view_collection`) gets **404** — never 403 — so private ids cannot be
probed. A caller who can view it but fails `can_edit_collection` (PATCH,
images, viewport) or `can_delete_collection` (DELETE) gets **403**.

**Bulk writes (#1578).** `PATCH/DELETE /api/collections/bulk` apply one
operation to a `collection_ids` set atomically — any missing id is **404**
before any write. Bulk PATCH is curatorial (admin/instructor): it carries
the same fields as a hide-only PATCH plus `POST …/move` (`hidden`,
`category_id`) and no `version` token, mirroring `PATCH /images/bulk` —
rows that actually change get `version + 1`, a no-op advances nothing.
Scope fields (`visibility`/`program_ids`/`group_ids`) are deliberately not
bulk-editable: scope authority is per-collection (sole owner vs co-owner)
and `restricted` needs per-collection attach lists. Bulk DELETE re-checks
the per-collection gates on every row — viewability (**404**) then
`can_delete_collection` (**403**) — so staff/students keep the
single-delete contract at scale; unlike bulk image delete it is not
role-gated.

Both bulk endpoints keep the `scope → row → browse` lock order: scope
revisions are bumped from an unlocked snapshot, then the target rows are
re-read under `FOR UPDATE` with `populate_existing`. A row whose filing
category (or existence) changed between the two reads gets a **409** —
the caller retries with fresh state — rather than silently skipping the
real source scope's tile-order invalidation, and the locked read makes
the `version + 1` increment safe without a caller token. The bulk PATCH
response `refresh`es changed rows after commit so `updated_at` carries
the SQL-generated time, matching the single-row endpoints.

**Creating.** Every role may `POST`; the caller becomes the first user
owner (a `collection_owners` row) and is recorded as creator
(`collections.user_id` audit). Staff get the same create →
sole-owner lifecycle as students. Program ownership is only reachable via
`POST …/transfer` (#1531).

**Restricted visibility & scope.**

- `visibility=restricted` requires an admin or instructor (**403** for staff /
  students, on create and when a PATCH sets it or touches scope).
- Every _newly attached_ id must pass `can_attach_program_to_collection` /
  `can_attach_group_to_collection` (**403**); unknown ids are **422**.
  Programs/groups already attached are kept without re-checking, so any editor
  may narrow or drop scope.
- Non-restricted collections carry no scope: `program_ids` / `group_ids` on a
  `private` / `public` create or PATCH is **422**, and a PATCH that leaves
  `restricted` clears both scope tables.

**Image list (`PUT …/images`, and `image_ids` on create).**

- Every id must exist (**422**, detail lists the offenders).
- No duplicates (**422**, rejected by the schema and again by the router).
- `synchronized` collections hold at most `SYNCHRONIZED_COLLECTION_MAX_IMAGES`
  (4) images (**422**) for every role. Students may create sequence
  collections with at most `STUDENT_SEQUENCE_MAX_IMAGES` (20) images and may
  not add a new image to a sequence once the resulting list would exceed that
  limit (**422**).
- On a student `PUT …/images`, the submitted ids plus retained unseen members
  count toward the sequence limit. A replacement that would exceed
  `STUDENT_SEQUENCE_MAX_IMAGES` (20) is rejected only when it adds a new
  member, so students can still remove or reorder an already-over-cap
  collection. Existing over-cap data is not modified retroactively.
- Student sequence-cap errors return **422** with detail
  `Students may add at most 20 images to a sequence collection`.
- Students may only reference images they can open: `active` **and** category
  passing the program AND group dual gate (`get_student_excluded_category_ids`
  with both `{p.id for p in user.programs}` and `{g.id for g in user.groups}`).
  Invisible ids are **422** for students; non-students may add any existing
  image, including inactive ones.
- Membership is replaced as a whole and `sort_order` rewritten to `0..n-1` in
  request order; retained images keep their `collection_images` row.
- Members the caller **cannot view** (omitted from `GET`, and **422** if named)
  are never dropped by a `PUT`: they are carried over after the submitted list
  in their existing relative order, and still count toward the `synchronized`
  cap (the 422 detail then says how many hidden members are retained). Since
  non-students see every image, this only affects students.

**Student collection count (#1583).** A student may own up to
`STUDENT_MAX_COLLECTIONS_PER_TYPE` (10) collections of each type. Only
`POST /api/collections` enforces this cap: the 11th create of one type returns
**422** with detail `Students may own at most 10 {type} collections`, while
the other type remains available until its own limit is reached. The count is
based on user-owner rows (`Collection.owners`): co-owned collections count,
program-only-owned collections do not, and `collections.user_id` is creator
audit data only. The cap applies to the caller's role, not the collection
owner's role; admins, instructors and staff are never capped. It is not
retroactive and is not enforced by owner-replacement or transfer endpoints.
On a Collections type page, **New collection** stays available until both
types are capped; in the create form, a capped type is disabled and the other
type is selected when the page's default type is capped.

**Viewport (`PUT …/viewport`).** `viewport_state` is overwritten with the
submitted object — never a partial JSONB merge. The synchronized viewer
(#1417) writes `{ "<image_id>": {zoom, x, y, rotation} }`; the backend keeps
the column opaque, so foreign keys survive a round-trip but are ignored by
the viewer's own validator.

**Optimistic concurrency.** PATCH, images and viewport bodies carry the
`version` the client last read. The server advances it atomically
(`UPDATE collections SET version = v+1 WHERE id = :id AND version = :v`); if
no row matches, the response is **409** whose `detail` is the _current_
`CollectionOut` (same shape as a fresh GET) so the client can rebase and
retry. Every successful mutation increments `version` and returns the fresh
`CollectionOut`. Unlike images/categories, the token is in the body rather
than an `If-Match` header and is required, not optional.

### Owner management (#1531)

User co-ownership and program ownership are managed by two endpoints, both
gated on `can_transfer_collection` and carrying the `version` token (same
optimistic-concurrency rule as PATCH — **409** with the current
`CollectionOut` on a stale `version`; success increments it).

Authority is checked in this order, and every rule is enforced server-side:

1. The caller must be able to **view** the collection, else **404** (no
   existence leak — same as every other write).
2. The caller must pass `can_transfer_collection`, else **403**: admins for
   any collection; instructors only for a collection they co-own or one
   owned by a program they belong to. Staff and students can never manage
   owners — not even on collections they own. Orphaned collections satisfy
   neither instructor branch, so only admins can reassign them.

`PUT /api/collections/{id}/owners` replaces the **user-owner set**
wholesale:

- `user_ids` may contain any **active** user in any role — co-ownership is
  deliberately not role-restricted (an instructor may add a student
  co-owner; that student then edits content per `can_edit_collection` but
  cannot change scope, delete, or manage owners). Unknown or inactive ids
  are **422**. Note the instructor-facing picker is directory-scoped:
  `GET /api/users/` never exposes staff/admin or `Admin`-program accounts to
  instructors, so they can only select students and fellow instructors —
  an admin must add staff or admin co-owners.
- The submitted set replaces the rows wholesale — adds and removals happen
  atomically. `collections.user_id` (creator audit) is untouched.
- The result must not orphan the collection: when `owner_program_id` is
  `NULL`, an empty `user_ids` is **422**. When a program owns the
  collection the endpoint is still available (admins can pre-stage user
  owners for a later program-clearing transfer).

`POST /api/collections/{id}/transfer` reassigns the **program** owner:

- `program_id` must exist (**422**) and pass
  `can_attach_program_to_collection` (**403**): admins any program,
  instructors only a program they belong to.
- Setting a program makes it the **sole** owner — the `collection_owners`
  rows are deleted in the same write (user owners are re-added via
  `PUT /owners` after clearing the program).
- `program_id: null` clears the program owner. The collection must have at
  least one user-owner row to fall back on — clearing the last program owner
  of a collection with no user owners is **422** (add a user owner first).
- `collections.user_id` (creator audit) is untouched either way.

Neither endpoint changes `visibility`, scope rows (`collection_programs` /
`collection_groups`), images, or `viewport_state`. Moving a collection onto
a program does **not** add that program to its restricted scope, and
clearing it does not remove it.

### Ownership & lifecycle

What happens to collections when the rows they reference go away:

- **User deleted** — their `collection_owners` rows are removed
  (`ON DELETE CASCADE`) and `collections.user_id` (creator audit) is set to
  `NULL` (`SET NULL`). Then the router deletes every collection for which
  they were the **sole** owner — no remaining user owners and no program
  owner — along with its `collection_images` and scope rows (filed
  collections also bump their scope's tile-order revision). **Co-owned and
  program-owned collections survive**: the remaining owners keep managing
  them. Add a co-owner or assign a program first if a collection should
  outlive its owner.
- **User deactivated** — nothing changes: the collections stay, keep their
  owners and visibility, and remain manageable by admins, the co-owners, and
  instructors of the owning program. A deactivated user cannot sign in, and
  cannot be added as an owner (`PUT /owners` **422**) until reactivated.
- **Image deleted** — its `collection_images` links are dropped (`CASCADE`);
  the collection stays, `image_count` shrinks and `sort_order` gaps are
  harmless (the next `PUT …/images` rewrites them).
- **Program deleted** — `DELETE /api/programs/{id}` demotes emptied
  Restricted items first (epic #1975 §6): any `restricted` collection or
  Board whose whole scope was the deleted program (no surviving programs or
  groups) becomes **Hidden** — `visibility='public'`, `hidden=true`,
  `version` bumped — rather than silently opening to every student
  (`demote_emptied_restricted` in `backend/app/access_levels.py`).
  Collections **owned** by the program then survive with
  `owner_program_id = NULL`: those that also have no `collection_owners`
  rows become **orphaned** (admin-only until reassigned via the Owners
  dialog). The program's `collection_programs` rows are removed (`CASCADE`).
  **Scope caveat:** a `restricted` collection that keeps other programs or
  groups still loses a dimension of restriction and may become visible to
  more students than before. After deleting a program, review
  `GET /api/collections?orphaned=true` and any restricted collection that
  referenced it.
- **Group deleted** — its `collection_groups` rows are removed (`CASCADE`)
  after the same emptied-Restricted demote. Unlike categories, collections
  never block group deletion.

Admins find and repair orphans with the list filters that already exist on
`GET /api/collections` (`orphaned=true`, `owner_user_id`, `owner_program_id`)
followed by `PUT …/owners` or `POST …/transfer`.

## Frontend behaviour

### Collections pages, CRUD and deep links (#1414, per-type split #1554, unified #1629)

**Where.** `frontend/src/api.ts` (`ApiCollection*` wire shapes,
`fetchCollections` / `fetchCollection` / `createCollection` /
`updateCollection` / `deleteCollection` / `replaceCollectionImages` /
`saveCollectionViewport`, `collectionConflictCurrent`), `types.ts`
(`Collection`, `CollectionSummary`, `CollectionType`, `CollectionVisibility`,
`CollectionOwner`, `CollectionPermissions`),
`accessLevel.ts` (the unified `AccessLevel` model + `deriveAccessLevel`,
#1979), `collectionUtils.ts` (mapping,
labels, `canUseRestrictedVisibility`, `parseCollectionIdParam`),
`useCollectionsData.ts` (list/detail state + mutations),
`useCollectionsViewPreference.ts` (persisted order/shared-only — the view
itself is intentionally not persisted; the page always loads on Cards),
`components/CollectionsPage.tsx`, `CollectionCard.tsx`,
`CollectionsTable.tsx`, `CollectionEditDialog.tsx`,
`components/AccessCue.tsx` (the shared access cue on tiles, table rows and
the detail header, #1979),
`collectionsGraph/` (`buildModel.ts`, `simulation.ts`, `renderer.ts`,
`CollectionsGraph.tsx` — the Graph view, #1629),
plus `navigation.ts`, `AppShell.tsx`,
`useShareableImageState.ts`, `useNavigationHistory.ts` and `App.tsx`.
Everything in this section is conditional on the deployment flag
(`useFeatures.ts`; see [Feature flag](#feature-flag-collections_enabled)).

**Navigation.** The page is available to every authenticated role
(students included). `?page=collections&type=` seeds the shared **Type**
filter (a
missing or invalid `type` means `all`, and `pushNavState` writes `type`
only while the filter is specific). The seed lands in the list's filter
state on first load and on popstate; afterwards the Type facet owns it, so
a user's choice is never clobbered by a stale param. Clicking the
app-bar **Collections** icon while already on the page (list or an open
collection detail)
re-invokes `onTabChange('collections')`, which clears the open detail,
bumps the list's refresh token and pushes a fresh nav state — the same
re-click contract as the Home tab. `App` only mounts
`useCollectionsData` while a collections page is active, so browsing images
never hits `/api/collections`. The Table view is the single collections
table — the former **Manage → Collections** page merged into it; see
[Collections table](#collections-table-1554) below. Old
`?page=manage-collections` links open the Collections page on Table (the URL
is rewritten to `?page=my-collections`).

The #1629 desktop **Collections** tab was removed by #2102: the page — titled
**Collections** — opens from a **Collections** icon button in the app-bar
cluster immediately right of
Search (and from the same spot in the compact drawer). The internal page id
stays `collections` everywhere — history state, popstate handling, and
telemetry — but the written URL spells `?page=my-collections`
(`collectionsPageUrlParam` / `parsePageParam` in `navigation.ts`); both
spellings deep-link to the same page, and the legacy manage redirect's
rewritten URL is canonicalized to the homes spelling by the continuous URL
sync. The app-bar icon re-invokes `onTabChange('collections')` when the
page is already active, preserving the tab's re-click reset contract.

**Views (#1629).** A right-aligned `ToggleButtonGroup` next to **New
collection** switches between three views; each button shows its icon plus
a text label (**Cards**, **Table**, **Graph**). Since #2102
(pre-merge refinement) the toggle's Cards entry is retired: the
owner-centric sections become the page's primary surface, organized under
**My Collections** / **Course Collections** tabs, and the toggle shrinks
to the staff-only fleet entries (**Table**, **Graph**) beside the tab
strip — hidden from students entirely. The view itself is
**intentionally not persisted** — while Table/Graph are being evaluated
the page always loads on Cards (`useCollectionsViewPreference` stores only
`{ order, sharedOnly }` under `hrivpref:collections-view:user:<id>` and
loads `view: 'cards'` regardless of any stored value; in-session view
state still works — opening/closing a collection keeps the current view,
and the page remounts on tab switches so it comes back as Cards).
Invalid stored values fall back to defaults:

- **Cards** — the existing `CollectionCard` grid. Since #2102
  this view is the owner-centric sections surface: the
  caller's owned collections (the unpaged `mine` feed, supplied by `App`
  via `useMyCollectionsShelf`) organized under the **My Collections** tab
  (unfiled — tiles carry no move affordance; filing happens in the Edit
  dialog) and the **Course Collections** tab (filed — each card captioned
  with its category path), with client-side search and sort over the
  feed, a per-card **Manage images** affordance wired through the
  one-shot manage intent (#2099), and no FilterBar. The tab strip stays
  visible with nothing selected while a fleet view is up; picking a tab
  returns to the sections. Students see one flat grid with no tabs and no
  view toggle at all, and their per-type create caps derive from the same
  feed rather than a separate fetch. The feed surfaces load failures as
  an explicit error alert (never the misleading empty state), and a
  fleet-list failure in Table/Graph does not blank the sections.
- **Table** — `components/CollectionsTable.tsx`: a dense sortable, paged
  table (cover via `RenewingThumbnail`, plain-text name, type chip, category
  breadcrumb or "Unfiled", image count, owner with a "You" chip, relative
  Updated; default sort Updated descending). Since #1631 the table is
  fully controlled — `useCollectionsData` owns the sort/page state and the
  server re-sorts and re-pages (`sort=`/`direction=`, `page=`/`page_size=`,
  `X-Total-Count`); the component renders the given rows in order with no
  client-side sorting or slicing.
  Row click opens the collection; no bulk actions or edit controls. The
  FilterBar's **Choose columns** button (table view only) opens
  `ColumnVisibilityDialog` with per-user persisted visibility and drag
  order (`useTableColumnPreferences`, `tableKey: 'collections'`). Columns:
  Cover, ID, Name, Type, Scope (the compact `AccessCue` icon), Description
  (truncated at 280px, full text on hover), Category, Images, Owner
  (owner names — student users carry the marble-disc badge as an inline
  name prefix via `OwnerNames`),
  Programs, Groups (restricted-scope names), Created, Updated; default
  visible set is `cover, name, type, category, images, owner,
updated`.
  Every column except Cover, Programs and Groups sorts
  server-side
  (`COLLECTION_SORT_API_KEYS`: `scope`→`access_level` — the derived cue
  level the column displays, #1979 — `images`→`image_count`,
  `visibility`→`hidden`, `created`→`created_at`, `updated`→`updated_at`,
  the rest identity); ID/Images/Created/Updated open descending.
- **Graph** — `src/collectionsGraph/` (`buildModel.ts`, `simulation.ts`,
  `renderer.ts`, `CollectionsGraph.tsx`): a canvas hub-and-spoke graph
  driven by `GET /api/collections/graph?order=` (see
  [Graph endpoints](#graph-endpoints-1628)). The graph needs the whole
  visible set, so switching to it flips the hook's `listMode` to `full`
  and `GET /api/collections` is re-requested unpaged (no `q`/`visibility`/
  `category_id`/sort/page params, #1631). The list's server-side
  filters reach the graph by intersecting payload collections with the
  currently listed ids; search/visibility/category only highlight. A toolbar row above the
  canvas (nothing overlays the drawing area) carries the stats caption on
  the left and the controls on the right: the order toggle
  (**1st · 2nd · 3rd** — collections, +images, +categories), a
  **Shared only** toggle (disabled at 1st order; hides single-collection
  images from drawing and hit testing, not from the simulation) and an
  outlined **Fit graph** button. The stats
  caption reads "N collections · M images · S shared" plus "· C categories
  (U without a collection)" at 3rd order, where U counts category nodes
  with no image edge — the isolated "not yet transitioned" nodes. Physics,
  rendering and interaction port the locked prototype design (#1627):
  collection radius follows a floored log curve 6→14 (categories share the
  collection curve, flat past 64 images; the page hub is r=20, and the
  Graph View dialog hub
  is sized on the same scale with its label falling beside the node when
  it does not fit inside, #1653), synchronized
  collections are filled primary-light with no ring, student-curated
  collections are drawn as the badge artwork itself — a paper disc with
  `#5B7A8A` marbling and an inset rim, replacing the type fill and painted
  after the selection pass (the canvas shares the geometry via
  `studentCollectionBadge.ts`'s `Path2D`; the Graph View dialog's
  student-curated hub gets the same treatment with its label colour
  switched off contrast-white), shared images share
  the plain image fill with a primary (red) outline (#1656) — image nodes
  share one radius and the shared-image ring is inset so the footprint is
  identical — fit runs once
  after synchronous
  pre-ticks per model build (resize and view switches redraw without
  refitting; the **Fit graph** button refits explicitly), node labels are
  drawn in screen space at 12–26px scaling ∝ √k with zoom (#1656
  follow-up), drag uses pointer-space
  subjects and only reheats after real movement, and zoom (0.1–24×) yields
  to drag over a node. Graph state survives view switches and collection
  round-trips because positions live on the model and the transform rides
  on `model.view`. Collection clicks open the collection; image clicks
  fetch the record (`GET /api/images/{id}`) and take the normal `?image=`
  viewer path; category clicks navigate to the category's Browse page;
  hub clicks are inert. Category tooltips show the full path — top-level
  categories read "Top-level category" instead of repeating their name.
  The bottom-left legend
  is always open (#1656): a "Node size reflects image count" subtitle
  under the **Legend** caption, then rows for the hub, sequence and
  synchronized collections, images, shared images (order ≥ 2) and
  categories (order ≥ 3), and — only while a student-curated node is on
  screen — a "Student collection" row carrying the marble-disc badge
  swatch. The dialog variant renames the hub "This
  collection (centre)" and prefixes the related rows. An unboxed,
  single-line hint below the canvas (right-aligned) reads "Scroll or pinch
  to zoom, and drag to pan."

**Graph View dialog (#1630).** On a synchronized detail the header carries
an outlined **Graph View** button (`collection-graph-open`) between the
Hide/Show toggle and **Manage Images**; on a sequence detail the same
button lives in the viewer panel's **Links** tab — read-only, shown to
every viewer on both collection types. It opens `components/CollectionGraphDialog.tsx`
(`Dialog maxWidth="md"`, ~70vh canvas) rendering the same
`CollectionsGraph` component over `GET /api/collections/{id}/graph?order=`
(`fetchCollectionGraph`, `buildCollectionGraphModel`): the collection is
the hub, its visible member images the spokes; **2nd order** adds the
other visible collections sharing ≥1 member, **3rd order** adds the
members' categories. Clicking a related collection pushes a perspective
breadcrumb (`Collection A › Collection B`) and refetches — the page URL
and detail never change, and the canvas remounts per perspective so each
collection gets its own fit-once; the **Open collection** action closes
the dialog and navigates the page to the current perspective. Image
clicks close the dialog and take the page's `onOpenImageById`
fetch-then-viewer path. Image labels appear earlier than on the page
graph (`k > 0.6` vs `k > 1.5`, via the renderer's `labelThresholds` option)
and drop the hub collection's name prefix (`DrawState.labelFor`). A
deleted/removed perspective answers 404 → "This collection is no longer
available." with a **Back** action that pops the stack. Unlike the page
graph, the dialog passes `fitOnRebuild` so an order change refits
(animated, 400ms): the rebuilt model keeps carried positions under a kept
transform, and without the refit the hub can drift out of frame.

**Filters.** The shared `FilterBar` (the `ManagePage` pattern) sits above
all three views and carries seven popover facets plus a Clear-all action and
deletable summary chips:

- **Name** — a `FilterTextPanel` bound to `filters.q` (never persisted):
  the field types into local state and commits to `filters.q` debounced
  300 ms (immediately on clear/chip delete). In Cards/Table it is a
  server-side `q=` substring filter over name, description and owner
  ("Filters by name, description and owner."); on the Graph it only dims
  non-matching collections without removing nodes ("Highlights
  matches in the graph; nodes are not removed.").
- **Type** — single-select Sequence/Synchronized over the server-side
  `filters.type` (`all` when nothing is picked); still synced with
  `?type=` as before.
- **Owner** — single-select: **Owned by me** first (`mine=true`,
  clears the owner facet), then — admin, instructor and staff only — the
  distinct owners returned by `GET /api/collections/owners` for the
  active type (#1631; the endpoint replaced deriving options from the
  loaded list once the list became paged), plus _No owner (orphaned)_
  for admins (`orphaned=true`). Students only ever see Owned by me.
- **Visibility** — multi-select Private/Public/Restricted (never
  persisted): server-side (`visibility=` repeated) in Cards/Table; in
  the graph it joins the search dimming (`filterActive`), so
  visibility-only filtering also dims non-matches. Hidden stays a
  stored flag rather than a visibility value, so it is its own facet
  (#1982), below.
- **Hidden** — single-select Hidden only / Shown only (never persisted;
  #1982): maps to the `hidden=` query param (`true`/`false`), server-side
  in Cards/Table and part of the same dimming/`filterActive` set in the
  graph.
- **Scope** — multi-select Student-curated/Instructor-admin-curated
  (never persisted): splits the student-curated marker from every other
  curator kind — the rows that carry the scope-cluster badge vs the rows
  that don't. Server-side (`student_curated=` true when only
  Student-curated is picked, false when only the other bucket is; both
  selected serializes to no constraint) in Cards/Table; in the graph it
  joins the `filterActive` dimming.
- **Category** — a `CategoryFilterTreePanel` (multi-select, never
  persisted): server-side (`category_id=` repeated) and ancestor-aware
  like the Images table — selecting a parent matches collections filed
  anywhere beneath it, and unfiled collections never match. In the graph
  it dims non-matches rather than removing nodes.

**Clear all** appears whenever any facet is active and resets the
filters to `DEFAULT_COLLECTION_FILTERS` (which covers the `q`,
Visibility, Hidden, Scope and Category facets). Summary chips (`Type: …`, `Owner: …`,
`Name: …`, `Visibility: …`, `Hidden: …`, `Scope: …`, `Category: …`) delete a single facet. The **Choose columns** action
renders only in Table view.

**Paging (#1631).** Cards and Table share one server-side page state in
`useCollectionsData`: `page` (0-based UI → 1-based `page=`), `pageSize`
(persisted per user under `hrivpref:rows-per-page:collections:user:<id>`,
options 5/10/25/50/100/200, default 25) and `sort`. Changing a filter,
the sort, or the page size resets to the first page; a page that comes
back empty while `X-Total-Count` still reports rows steps back to the
last valid page. The Cards grid shows the same `TablePagination` footer
as the table (staying mounted while a page loads), the background poll
refetches the current page rather than page 1, and bulk selection
survives page changes — selected rows live in a map keyed by id, so the
"Bulk Edit (N selected)" count includes off-page rows and the bulk
update callback receives the full selected rows, not just the page's.

**List.** `GET /api/collections?type=` — requested paged in Cards/Table
(`page`, `page_size`, `sort`, `direction` plus the `q`/`visibility`/
`category_id` facets, #1631) and unpaged in Graph — rendered as a fixed-width flex-wrap
card grid (300px tiles, `gap: 2` — the same parameters as the Browse tile
grid, so cards do not stretch with the viewport). Each `CollectionCard`
shows the
cover (`RenewingThumbnail` with a collection-scoped renewer that refreshes the
token via `GET /api/collections/{id}`; a renewed cover that loads and later
expires again is renewed once more, while a cover that never loads is renewed
only once), name, image count, and the shared `AccessCue` — the unified
access cue (#1979, derived in `src/accessLevel.ts`): a grey lock chip for
Private, a grey eye-off chip for Hidden, nothing for Public (no chip means
no restriction of its own — the category rule), and nothing for Restricted
when program/group chips render beside it (an unscoped restricted tile
keeps the fallback cue). Tiles render no owner reference at
all (#1567) — neither program nor user names appear on the card — and the
collection type shows as a bare icon left of the title, the same spot the
category tile's folder glyph occupies (`titleAccess` names it for screen
readers). A student-curated collection (`student_curated` on the summary)
carries the shared marble-disc `StudentCollectionBadge` (`#5B7A8A`) at
the bottom-right corner of the cover image area (`minimal` tiles never
render it — the drawer's title-only look). The badge sits inside the
card's click target, so it never swallows the open click; it carries
only a tooltip, still no owner name on the card. **Move** stays in the
top-right `absolute` overlay using the
white-on-`rgba(0,0,0,0.25)` scrim convention of `CategoryTile` (#1554) —
owners/transfer lives on the detail header and the manage table. A curatorially
hidden card renders the same desaturated treatment as a hidden
category/image tile plus a `VisibilityOff` affordance by the name (#1559);
a card filed under a hidden category desaturates the same way but shows
**no** marker — the eye-off glyph is reserved for the collection's own
hidden flag — because the hidden-subtree rule
already removes it from student view (`categoryHidden` mirrors
`ImageTile`'s prop; the Browse grid and the collections list both pass it).
**Edit** is a pencil inline at the title row's right — the
CategoryTile/ImageTile convention (#1567) — and Delete is
gone from the card entirely (edit dialog only). A **Set cover image**
image-icon button joins Move in the top-right overlay (the `CategoryTile`
"Set card image" convention), gated on `permissions.canEdit` like the
pencil; it opens `CollectionCoverPickerModal`, which radios over the
collection's visible members and PATCHes the cover fields: the leading
**None** row sets `cover_blank` (the tile renders the type-logo placeholder
like an uncovered category), the **Automatic** row clears both states back
to the first-member fallback, and a member row pins `cover_image_id`.
Each of those choices removes a previous custom upload. Instructors and
admins with edit authority also have **Upload cover** / **Replace cover**.
The same versioned PATCH accepts `custom_cover` instead of a pin or blank
flag, including on empty collections. It clears the pin and blank flag;
membership changes leave it intact. See
[standalone Browse covers](category-visibility-and-programs.md#standalone-browse-covers).
For non-students, `images[].location.home_collection_hidden` reports
the original's home visibility even when that home is unfiled. The
picker disables hidden originals, including links to them from other sets.

Everywhere the type renders
as a pill (detail header, edit dialog, manage table) it is the shared
`CollectionTypeChip`: red (primary) outline and text on a white fill with
the type's icon (#1567). Filters — the shared `FilterBar` popovers
described under **Filters** above drive the server-side facets: **Type**
(the sub-pages of #1554 became this facet; empty means `all`), **Owner →
Owned by me** (`mine=true`; clears the owner facet) and — for admin,
instructor and staff only — the owners from `GET /api/collections/owners`
(`owner_user_id` / `owner_program_id`). Students never get named-owner
options and `toCollectionApiFilters` never emits `owner_*` for them. Admins
additionally get _No owner (orphaned)_ → `orphaned=true`;
`toCollectionApiFilters` never emits `orphaned` for other roles. Both rules
come from one helper, `normalizeCollectionFilters(filters, role)`, which the
hook applies to its filter state before it reaches the API params, the
client-side mirror (`matchesCollectionFilters`) and the filter bar — so an
owner selection that outlives a user switch (e.g. admin → student on the
same tab) is dropped rather than silently hiding the new user's own saves.
Filter state is also keyed to the signed-in user's id: a different user on
the same tab starts from the default filters, so a previous admin's owner
selection cannot resurface for the next instructor. Saves that finish after
a filter change are placed and refreshed against the filters current at
completion, and a second **Edit** click (or **New collection**) supersedes an
earlier Edit whose record fetch is still in flight. When the account changes,
the previous user's cards and owner options are cleared as the new user's
first load starts, so a failed load never leaves another account's rows on
screen. Each `owners` wire entry always carries both `user_id` and
`program_id` (the unused one `null`), so the mapper picks the non-null id
rather than testing key presence; an empty array means the collection is
orphaned.
Loading spinner, a plain error `Alert`
(notification only — no Retry action), and filter-aware empty copy follow the
existing page patterns; the unfiltered empty state's "Create a collection" is
a link that opens the same create dialog as the **New collection** button.

### List freshness

The list keeps a bounded row cache keyed by its effective API filters and
exposes only the active key. Type/filter changes, same-type re-picks, returning
to the Collections list, and browser Back from detail revalidate that key. The
visible list also polls every 30 seconds; detail views do not.

**Create / edit (`CollectionEditDialog`).** Name (required), description,
type (radio on create; read-only chip on edit — the API rejects type changes
with 422), and access split across two controls (#2028). **Audience** on
Course drafts offers **Public** or **Restricted**. **Visible to** on
Personal drafts offers **Private** or **Public**. The header menu reports
the current state (**Visible**, **Hidden**, or **Hidden by Category**)
for curators. The radio writes `visibility`; the menu stages `hidden`.
Audience and picks stay editable while hidden — the flag only suppresses
from students. `private × hidden` is unreachable by mutual exclusion (the
**Private** radio greys while hidden; the menu is omitted while **Private**
is selected). `restricted` is only offered to
admins and instructors; students/staff see Private / Public. A curator is
offered Private on a collection only while `access_levels` is on
(`useFeatures` — fetched once at App mount and threaded into the
always-mounted dialogs as a prop).
Restricted reveals the program and group chip pickers with the shared
attach rules: instructors can only select programs they belong to
(`getAttachableProgramIds`) and groups they manage; already-attached scope
stays enabled so it can be removed. At least one program or group is
required for `restricted`; `program_ids` / `group_ids` are sent as `[]`
for any other audience. Create from a Collections page posts `image_ids: []`;
create from
the image view (#1415, below) posts the selected image id(s); create from
the Browse toolbar's primary **Create: Course collection** button
(after **Upload Images** and **Category**, `canEditContent` + the
collections flag) seeds the current Browse category via
`defaultCategoryId` and posts it as `category_id`. Every role —
staff included — gets the **New collection** button and the unfiltered
empty-state create link (#1531).
Edit sends the collection `version` in the PATCH body; a **409** shows the
standard "modified by another user" message with a **Reload** action that
re-seeds the form from the authoritative `CollectionOut` in `detail`.
On an existing collection the dialog also honours
`permissions.can_change_scope` (#1531): when it is false (e.g. a student or
staff co-owner, or any editor on a program-owned collection they don't direct)
the audience options disable — only the header Hide button stays clickable
when the caller also has `can_hide`, the curatorial carve-out (#1981: a
hidden-only PATCH needs hide authority, not scope authority) — while name
and description stay editable; the backend field-level split enforces
the same boundary regardless.

On edits the dialog is the wider variant (same width as the Edit Image and
Manage Categories dialogs) so the **Category** picker fits (#1566 —
`CategoryPickerSelect`, admins/instructors only — filing stays
curatorial): a changed filing turns into a move call after the PATCH. The
title-row **Visible** / **Hidden** menu controls the draft state.
`hidden` rides the header `VisibilityStateMenu` while the audience radio
carries only audiences, and hide authority shows as the enabled button
(`can_hide` on edit; the curator roles on create). Visible to sits beneath
the description. The following unfiling behavior is **legacy only**, with
domains disabled. The picker depends on the audience (#2102 pre-merge
refinement): it renders only while the audience is non-Private — picking
Private hides the picker and clears the filing, and widening again
restores the record's own filing (edit) or the Browse scope the dialog
opened from (create). The same rules shape both controls: the button
reports the inherited state disabled as "Hidden by Category" when the
filing category is hidden (the Edit Image contract), and a **Private**
collection is never in Browse (epic #1975 §5). On a filed edit the
**Private** pick itself IS the unfile (#2102
operator refinement) — the option stays enabled with no "only you"
descriptor, captioned "Collection will move from this category to the My
Collections page", and Save chains the hide-first shield, the unfile move,
and the visibility PATCH (#1982). The create picker opens on the
standard selectable root row — **None (top-level) category**, with its
add-child button on the right as in the image pickers — instead of the
legacy "+ New top-level category" row, and the collapsed select names the
unfiled default with that label rather than a "Select a category"
placeholder (#2102 operator refinement); a Public/Restricted create still
requires a real category, so picking None leaves Create disabled. The
shared picker default label was standardized to "None (top-level)
category" across the image and collection pickers in the same pass.

**Delete.** Lives inside `CollectionEditDialog` only (#1554 — the
`EditImageModal` convention; there is no card or detail-header delete):
a **Delete Collection** button at the bottom of the dialog content arms on
first click ("This action cannot be undone. Click again to confirm."), the
second click calls `DELETE /api/collections/{id}`, and failures stay in the
dialog's error area with the API message. Deleting the open collection
returns to the list.

**Owners (`CollectionOwnersDialog`, #1531).** A pencil beside the detail
header's owner name (gated on
`permissions.canTransfer`) manages the
user-owner set and the program owner — see "Ownership management UI" below.

**Permissions are UX gates only.** Edit/delete controls render when
`permissions.can_edit` / `can_delete` from the API are true; the backend
re-checks authority on every call.

**Detail view.** Selecting a card sets `?collection={id}` and renders the
collection header, which mirrors the image view's top container (#1564) —
there is no `<h1>`; the collection name is the breadcrumb's trailing item.
The top row holds a `MuiBreadcrumbs` matching the collection's filed
location on the left and the action buttons on the right: the category
ancestor chain resolved from `detail.categoryId` (each link navigates
Browse to that category, or the root for **Home**), with the collection
name trailing as the current item followed by a muted `(N images)` count —
the same convention as the category breadcrumb (#1559). Deep paths
collapse like the image view's breadcrumb
(`getCollapsedCategoryBreadcrumb` in `categoryUtils`): at more than two
ancestors the leading categories hide behind a "…" crumb whose tooltip and
`Skipped categories:` aria-label list them, the last category stays a link,
and every crumb ellipsizes rather than wrapping
(`breadcrumbItemTextSx`/`breadcrumbCurrentTextSx`). Restricted
program/group chips sit right after the breadcrumb, where the image view
renders them. The actions are **Graph View** (synchronized only — on a
sequence detail it lives in the viewer panel's **Links** tab) and **Manage Images**
(`canEdit` — opens `CollectionManageDialog`, the mini-Browse member
manager: drag to
reorder, the corner remove control (tooltip "Remove image"),
**Multi-select** + the bottom **Remove N Selected Images** to bulk-remove,
**Search for images** to
add via the search flow — all staged locally until **Done** commits the
staged list once or **Cancel** discards it; #1566/#1567). Hiding/showing
the collection uses `VisibilityStateMenu` beside the breadcrumb or in
the Edit dialog. **Hidden by Category** is locked. On detail, Hide
applies immediately; in Edit, changes wait for Save. Showing an existing
hidden collection confirms the restored audience with `ShowItemConfirmDialog`
unless the draft is Private. The confirmation uses the proposed category
path and item scope. Each ancestor's program and group requirements are
independent of the others: show alternatives within each row, require
every row. An unresolved path must not imply unrestricted access.
When Show and refile are combined, the move runs first while Hidden;
the subsequent PATCH uses the moved version. A failed move cannot
publish under the old category. The Collections table's per-row
Visibility switch keeps direct hide/show on the list. **Edit** is a pencil on the final
breadcrumb item — the Edit Category breadcrumb-pencil pattern — gated on
`canEdit` or filing rights (`canFile`), and the owners affordance is the
transfer-horizontal (`SwapHoriz`) icon beside the
"Managed by …" line (`canTransfer`) — student owners in that line carry
the marble-disc badge as an inline name prefix (`UserName`). Filing
moved into the edit dialog's
**Category** picker —
the header carries no **Move** button (#1566). The detail header carries
no type pill (the shared `CollectionTypeChip` still marks tiles and the
manage table) — the **access cue** (`AccessCue`,
#1979: a grey lock chip for Private, a grey eye-off chip for Hidden —
restricted renders no cue when program/group scope chips carry the
restriction, an unscoped restricted collection still gets the fallback
cue, and public renders no cue at all) sits on the left
of the second row beside the left-aligned description, while the owner
line sits right-aligned on the same row — on a
sequence detail the text-only **Show/Hide thumbnails** toggle
(persisted per user) sits at the far right.
**Manage Images** is a solid contained button. For `synchronized`
collections the viewer's
**Restore/Set as default view** controls sit beside the description on the
same wrapping row via a portal into the header (#1683). Hidden state shows
through greyscale plus the grey eye-off cue — and the same desaturation
(chips, pills, action buttons,
sequence filmstrip) applies when the collection sits under a hidden
category. No Delete (#1554).
`sequence` collections mount the sequence viewer (#1416, below) and
`synchronized` collections mount the synchronized viewer (#1417, below). A
404 (missing or not visible) renders the not-found alert with a
back-to-list action.

**Deep links & history.** `useShareableImageState` parses `?collection={id}`
ahead of `?image=` / `?category=`; a collection link wins if both are present.
The list emits `?page=collections&type=sequence|synchronized` (#1554 — bare
`?page=collections` links were updated to carry `type`, and the param
defaults to `sequence`), a selected collection emits
`?collection={id}` (no `page` param), a selected sequence item adds
`&item={image_id}` (#1416), and a collection opened from a Browse tile adds
`?cat=` carrying its originating scope — or `?from=browse` when that scope
is the param-less root (#1529, #1592). `popstate` parses `type` as
well, so back/forward restores the typed list. Both push history entries
through `useNavigationHistory`, and `popstate` restores the selected
collection (and sequence item) from the URL, so back/forward moves between
browse, image and collection views. Refreshing a `?collection=` URL re-opens
that collection;
refreshing `?collection={id}&item={image_id}` re-opens the sequence on that
image (falling back to the first image when the id is not a visible member).
`?item=` without `?collection=` is ignored.

### Collections table (#1554)

**Where.** `components/CollectionsTable.tsx`, the Collections page's Table
view. The former `ManageCollectionsPage` (**Manage → Collections**,
`?page=manage-collections`) merged into it: the Manage menu item is gone
(staff therefore no longer get a Manage tab), old links open the
Collections page on Table, and telemetry no longer reports a
`manage-collections` page. The table is available to every role; row
affordances stay gated on `collection.permissions`, and students are never
offered the Visibility column.

**Table.** Rows are the page's list (`useCollectionsData`, server-scoped per
role) after the shared `FilterBar` facets above; sortable columns
(`TableSortLabel`), client-side `TablePagination` with the shared
rows-per-page preference, and a Category column rendering
`CategoryBreadcrumb` (extracted from `ManagePage`; segments link into
Browse, hidden-subtree rows get the eye icon). Columns (#1567): Cover
(`RenewingThumbnail`), ID, Name (with a `VisibilityOff` marker on
curatorially hidden rows, #1559), Type (the shared `CollectionTypeChip`
pill), Scope
(the compact `AccessCue` icon variant, #1979 — a lock icon for Private, an
eye-off icon for Hidden, nothing for Public, and the fallback Restricted
icon only when no scope chips carry the restriction; students see the cue
only on collections they own), Owners
(`describeCollectionOwners`), image count, Programs and Groups (own scope
solid plus the filed category's scope at inherited opacity), Category,
**Visibility** (a per-row show/hide `Switch` gated on `permissions.canHide`,
same as Manage Images' Visibility column), Created, Updated, Actions.
Owner keeps the "You" chip, and Created/Updated show relative time with the
exact timestamp on hover. The default-visible set is Cover, Name, Type,
Category, Images, Owner, Updated — plus Visibility for admins/instructors;
the rest are opt-in. Column visibility is user-persisted through
**Choose columns** (`ColumnVisibilityDialog` + `useTableColumnPreferences`
under the `collections` columns key; choices saved under the old
`manage-collections` key are not migrated).
Rows hidden via the switch render greyscale/dimmed — `data-dimmed` cells,
grayscale thumbnail, inactive-color chips — matching `ManagePage`'s
inactive-image convention. The same treatment (plus a disabled
Visibility switch) applies to collections filed under a hidden category —
the hidden-subtree rule already removes them from student view; the table
styling only surfaces that inherited state to staff, and the row carries
no marker icon — `VisibilityOff` is reserved for the collection's own
hidden flag. In **Bulk Edit** the
visibility switch likewise disables when the whole selection is
category-hidden or the chosen target category is hidden — the same
`allCategoryHidden`/`nextCategoryHidden` rule `BulkEditImagesModal` uses,
and a visibility toggle pending when the switch locks is dropped from the
save so only the refile applies.

**Actions.** Row click opens the collection (same as Cards), for every
row. Edit lives in the row menu and fetches the full record first, since
summaries omit the restricted scope. A single kebab **actions** button
opens a contextual menu (#1567): **View** (always), **Edit**
(`canEdit` or curatorial filing), **Manage owners** (`canTransfer`,
`CollectionOwnersDialog`). Rows carry no **Move** action —
category filing moved into the edit dialog's **Category** picker (#1566),
with the Browse card's Move overlay and tile drag as the other curatorial
paths. Staff therefore get Edit only where the API
grants it and never see Owners/Delete affordances they cannot use;
Delete stays inside the edit dialog, same convention as `EditImageModal`.
Edit, owners/transfer and the Visibility switch go through the page's
`useCollectionsData` mutations, which keep rows and OCC versions fresh.

**Bulk edit (#1578).** A selection checkbox column leads each row —
enabled for curators (admin/instructor) on every row, and for
staff/students only on rows whose `permissions.canDelete` allows the
single delete. The header checkbox selects/deselects the current page;
a **Bulk Edit (N selected)** button appears once anything is selected and
opens `BulkEditCollectionsDialog` (mirroring `BulkEditImagesModal`): a
**Category** picker (files all selected into a category or the Browse
root) and a show/hide `Switch` whose label follows the state —
**Shown — visible to students** / **Hidden — staff/instructors only, not students**,
and **Hidden (hidden by category)** while the switch is locked (#1982) —
both curator-gated on the
frontend and enshrined server-side by the admin/instructor dependency on
`PATCH /collections/bulk`; plus a two-step **Delete selected** arm that
requires `canDelete` on every selected row. Saving calls
`PATCH /api/collections/bulk`, the delete calls `DELETE …/bulk` (both
wired in `App` as `onBulkUpdate`/`onBulkDelete`); both reload the list,
clear the selection and refresh the Browse tree. The **Bulk Edit** button
only shows in Table view, and the selection drops ids that leave the list.

### Browse tile integration (#1529)

**Where.** `useBrowseData.ts` (filed collections from nested
`resolvePathNode` nodes), `components/SortableTileGrid.tsx`
(`GridTile`/`DragOverlay` collection branches), `components/CollectionCard.tsx`
(`onMove`), `components/MoveCollectionDialog.tsx`,
`useCategoryActions.ts` (move/undo handlers), `useCollectionsData.ts` (`move`).

**Tiles.** When `COLLECTIONS_ENABLED` is on, filed collections render in
category scopes alongside sub-categories and images — the same shared
`CollectionCard` the Collections tab uses (C1 parity), wrapped in the
standard sortable tile so dimensions, drag activation and reflow match
image/category tiles. Collections come from `CategoryTree.collections`;
unfiled collections (`category_id IS NULL`) are not fetched into Browse
state and never render as tiles. The root scope contains categories and
images only. With the flag off no collection tile is rendered and the
scope's freshness counts as satisfied for background-refresh bookkeeping.

**Ordering & moving.** Collection tiles carry `col-{id}` draggable ids and
participate in the mixed category/image/collection tile-order contract
(#1528). Dropping a collection onto a category tile's move zone files it into
that category (the same API as `POST /api/collections/{id}/move`) — like
images and categories. Filing is curatorial: any admin/instructor sees the
**Move** affordance on Browse tiles and list cards, plus the **Category**
picker inside the edit dialog (#1566) — the detail header's separate Move
button and the manage-table row action are gone —
independent of `permissions.canEdit`; students and staff get no move UI. The
move dialog (`MoveCollectionDialog`) offers every category plus **Not on
Browse**, preselects the current category, and no-ops on an unchanged
destination. A successful move refreshes the category tree, invalidates
only non-null source/destination tile-order scopes, and offers an undo
snackbar that re-posts the previous category with the version from the move
response. Unfiling says “Removed … from Browse.”

Filing a private collection into a category shows this warning: “This
collection is private. Students will not be able to see the images in this
collection.” The
bulk dialog warns when a changed non-null destination includes private
collections. The **Add to Collection** dialog remains available; unfiled
collections no longer have root Browse tiles for drag-add.

**Browse context.** Opening a collection tile keeps the originating Browse
scope: the URL becomes `?collection={id}&cat={ancestor path}` — or
`?collection={id}&from=browse` when the scope is the param-less root (#1592)
— and closing the detail (the error-state action) returns to that scope
instead of the Collections list. The detail breadcrumb navigates to the
collection's _filed_ category location regardless of where it was opened
from (#1559). Back/forward restores both the collection and the scope —
`useNavigationHistory` carries a `collectionFromBrowse` flag in history
state, and the URL marker (`?cat=` or `?from=browse`) lets a reload or a
copied link restore the same origin. Links without either marker behave
exactly as before (`?collection={id}` opens the Collections list context).

**Counts and empty states.** Category tiles include descendant collection
counts in their detail line (`· N collections`), and the Browse empty-state
guard treats a scope with only collections as non-empty. On the detail side,
`CollectionOut.member_count` (nominal for staff; clamped to "hidden members
exist" for students) lets viewers distinguish "no members yet" from "all
members restricted" — `image_count`/`imageCount` remains visible-only so
list rows and tiles never leak hidden membership.

**Drop-add (#1530).** Dragging an image tile onto an editable collection
tile's **near half** shows an "Add to collection" overlay and, on drop,
adds the image as a member via `useCollectionsData.addImages` →
`addImagesToCollection` (dedupe + synchronized-capacity enforced; the call
is serialized through the collection mutation queue so it never sends a
stale `version`). The `drop-col-<id>` zone renders only when the
collection's `permissions.canEdit` is set — unlike filing, which is
curatorial — and accepts `img-` drags only; category/collection drags fall
through to the far-half reorder contract unchanged. Membership editing is
ownership-gated rather than curatorial, so when the grid contains an
editable collection, a non-`canEditContent` viewer (e.g. a student who owns
it) gets drag-only image tiles — draggable toward `drop-col-*` zones but
never reorder targets; move/reorder/category filing stay `canEditContent`
gated. A successful add refreshes the scope (the tile's
`imageCount`/`coverThumb` come from the summary row) and offers an undo
snackbar that removes the member via `removeImagesFromCollection` (the same
whole-replace `PUT …/images`). Undo pins the version returned by the add:
any intervening write to the collection — membership, name, placement —
answers 409, which the snackbar reports as an undo failure rather than
silently rebasing over the other change. Already-member drops surface an info snackbar; a full
synchronized collection surfaces the 4-image limit error. See
`docs/drag-and-drop.md` for the collision contract.

### Shared destination picker with collections (#2098)

**Where.** `components/CategoryPickerSelect.tsx` (the picker),
`components/categoryOptionUtils.ts` (`flattenDestinationOptions`),
`collectionUtils.ts` (`canCollectionBeHome` — the UX mirror of the
backend's home-eligibility rule), adopted by `UploadImageModal` (single
upload and bulk import share it), `MoveImageDialog`, and
`BulkEditImagesModal`.

**Discriminated destination.** The picker's value is no longer
`number | null` but `PickerDestination` — `{kind: 'category'}`, `{kind:
'collection'}`, or `{kind: 'root'}` (`null` only while a placeholder is
shown). Select values are namespaced strings (`cat:<id>` / `col:<id>`)
because category and collection ids share a numeric space. Category-only
callers (the filing pickers — Move/Edit/Bulk-Edit Collection, Move
Category, Edit Image, Recently Deleted restore) convert through the
exported `categoryDestination` / `destinationToCategoryId` helpers and
never pass `includeCollections`, so no filing surface can ever file a
collection _into_ another collection.

**Collection leaves.** With `includeCollections` set, home-capable
collections (epic rule 8: sequence type, admin/instructor/program-owned,
never Private — plus the caller-may-edit bar, since homing writes the
member list) appear as selectable leaves under the category they are
filed in, after that category's sub-category subtree, sorted
case-insensitively by name. A leaf renders the sequence icon and the
shared `AccessCue`, never has children, and carries the negative of its
collection id internally so expansion bookkeeping never collides with
category ids; collapsing a parent category hides its leaves with the rest
of the subtree. The caller's own **unfiled** home-capable collections
that already hold images appear in a separate **Personal** group at the
bottom of the menu (fetched once per mount via `fetchCollections({mine:
true, uncategorized: true})` — a conversion mid-session is rare and never
worse than a stale pick). Leaves come from the always-fresh category tree
payload, so a collection filed mid-session appears on the next render.
Consistent with the product contract that pickers stay unelevated, the
picker has no admin view-all opt-in: it lists exactly what the caller may
edit.

**Writes.** Upload and bulk import send `home_collection_id` as a
multipart form field (never together with a non-null `category_id`);
Move Image and Bulk Edit send it in the PATCH JSON. On move/bulk-edit the
Browse root destination sends explicit `category_id: null,
home_collection_id: null` — the explicit home null is what unhomes a
homed image (an echoed `category_id: null` alone is inert server-side).
Telemetry carries `home_collection_id` on upload events.

**Keep a link (decision 8).** Move Image seeds the picker with the
image's current home (its category, or its home collection). When the
image is homed and the destination moves away from that collection, the
dialog offers **Keep a link in ‹collection›** (default off) →
`keep_link: true`; the checkbox never renders for unhomed images or while
the destination is unchanged, and it is intentionally absent from Bulk
Edit (per-image nuance doesn't survive a bulk action).

**Share links.** A shared `?image=` link to a homed image misses both
resolver sources (the tree and the Browse-root bucket), so
`useShareableImageState` falls back to one direct `fetchImage` — the
server gates it exactly like any other open, and a rejection clears the
pending state and the param so URL sync can resume. Richer Location /
Also-in surfaces are #2101's scope.

### Manage structure dialog with collection leaves (#2099)

**Where.** `components/ManageCategoriesDialog.tsx` (the dialog),
`components/manageCategoriesDialogUtils.ts` (`flattenStructureOptions`,
`diffCollectionMoves`, the generalized `reorderFlatOptions` /
`interleavedTileOrders`), with persistence wired through
`useCategoryActions.reorderTilesFromManage` and dialog-level action
handlers in `App.tsx`.

**Leaf rows.** Filed collections render as leaf rows interleaved in tile
order among their sibling sub-categories (canonical tie-break: category
before collection, then id — mirroring the server). A leaf carries the
negative of its collection id as its row id so expansion preferences and
drag bookkeeping never collide with category ids; collapsing a category
hides its leaves with the rest of the subtree, and a category whose only
children are leaves still renders its expand toggle. Leaves render the
collection icon, the shared `AccessCue`, the inherited-restriction cue
the way a sub-category shows it, and their image count; category rows
count filed collections in the count line (`2 sub-categories · 1
collection · 14 images`). Personal (unfiled) collections are never
listed — they are not part of the Browse structure. In **Manage Categories**,
clicking a leaf's label closes the tree and opens just the collection page.
Only **Manage Images** requests the member manager when the detail loads.
Both routes respect the canvas navigation guard.

**Row menus.** Overflow menus carry the structure actions. Category rows
offer **Convert to collection** only for non-root leaf categories with
no filed collections (eligibility is enforced server-side — the menu is
a courtesy, not the gate), behind a confirmation that states the
images-to-members conversion. Leaf rows offer **Manage Images** (member
manager), **Move** (the Move Collection dialog — which files between
course categories only; its root row is blank, greyed out, and
non-selectable with the flag on, since unfiling is structural),
**Convert to personal collection** (legacy only, domains disabled),
**Convert to category** (sequence only; the confirmation lists the
linked images that
will be dropped and states that saved views and labels are lost, backed
by `GET …/convert-to-category-impact`), and **Delete** (the confirmation
states where homed images go — Recently deleted — and that linked
members die with the collection, backed by `GET …/delete-impact`),
each gated on the collection's permissions.

**Guarded category delete.** Decision 24 surfaces in the delete
confirmation: when `GET /api/categories/{id}/delete-impact` reports
collections anywhere in the subtree, the dialog lists them by name and
offers no delete — only Close. Otherwise it states the binned-image
count (or the legacy uncategorized fallback) and warns about images
linked from collections elsewhere (`linked_elsewhere`, named per the
caller-visible/hidden-count convention). The impact preflight now runs
whenever the recycle bin **or** collection homes is on; a failed fetch
still degrades to count-free wording rather than blocking the delete.

**Drag-and-drop.** Collection rows drag like category rows: reorder
among siblings or refile under another category. Nothing can be dropped
into a collection — when the row above the insertion line is a leaf the
depth clamps to the leaf's own depth and the upward parent scan skips
leaves — and a dragged collection can never resolve to the root (unfiled
is personal, and that conversion is a menu/Move action, not a drag
target). Refiles persist through `POST /api/collections/{id}/move` with
the collection's version before the scope orders report to the
tile-ordering coordinator, symmetric with category parent moves; a
failed POST surfaces the error snackbar and reverts the optimistic tree.
Collection slots in a scope's order move exactly like category slots —
a refiled collection collapses out of its old scope and appends to the
new one. See [drag-and-drop](drag-and-drop.md) for the drop-target
rules and the feel-test gate.

### Collection-home surfaces (#2101)

**Where.** `components/LinkedMemberBadge.tsx` (the shared linked-member
badge — the share-glyph disc chosen in #2100), `components/
CollectionManageDialog.tsx` (member treatment, upload affordance, homed
corner menu), `components/SequenceThumbnailStrip.tsx` (filmstrip badges),
`components/ImageDetailsDrawer.tsx` / `ViewerImageDetails.tsx` (Location /
Also in rows), `components/ManagePage.tsx` (Location / Linked Collections columns,
the Location filter, the homed-delete warning), `components/
AccessLevelField.tsx` (the Private gate), `components/
RecentlyDeletedSection.tsx` (collection-aware restore picker), and
`CollectionsPage.tsx` / `App.tsx` (upload wiring).

**Linked-member badges.** Every surface that tiles collection members
marks a _linked_ member (one whose home is elsewhere) with a small disc
carrying the share glyph at the tile's top-left; homed members are
unmarked. The badge's tooltip/aria-label names the home — "Linked member
— the image lives in “X”" where X is the home collection's name, the
home collection's filing path, the member's category path, or "Browse
root", in that resolution order — falling back to "…lives outside this
collection" when no home can be resolved. In the member manager the disc
is 22px and mirrors the corner control at the top-right; in the viewer
filmstrip it is 18px and sits clear of the bottom-right position chip.

**Member manager.** The header gains a counts line ("5 images live here
· 3 images are linked from elsewhere") and — for sequence collections
when the caller may upload — an **Upload images** button that opens the
upload modal pre-set to file into this collection. Linked members keep
the remove control (removal is collection-local, decision 10); homed
members have no remove control — their corner menu offers **Move
image…** (the Move Image dialog; keeping a link is offered there) and
**Delete image…** (recycle-bin delete with the homed warning). Homed
members never join the staged-removal selection.

**Upload into a collection.** A sequence collection's viewer header also
carries **Upload images**. Both affordances open `UploadImageModal` with
its destination fixed to `{kind: 'collection'}` (the `collectionId` prop
wins over `categoryId` seeding) — and with the destination fixed the
modal renders no category picker at all (#2102 pre-merge refinement) — so
uploaded images become homed members directly. Synchronized collections and collections
that cannot hold images never surface the button — uploads there would
not land as members. Uploads only exist as members once background
processing finishes: the job tracker carries the destination collection
(`home_collection_id` on bulk jobs; a threaded id on single uploads) and
fires a completion callback that reloads the open collection detail, so
the filmstrip and an open member manager pick up the new images at that
moment. A manager open mid-upload merges the reloaded member list into
its staged draft — staged removals/reorders survive, new members append
at the end.

**Image details.** The details drawer gains a **Location** row naming
where the image lives — the home collection (a link to it) plus its
filing path, or the category path / Browse root for category-homed
images — and an **Also in** row listing the other collections that link
the image, each a real link, with "(+N more)" trailing as plain text.
The rows appear in the sequence viewer's side panel and the standalone
drawer alike; the Also in source is `GET /api/images/{id}/collections`
filtered to collections other than the home.
Location links each known category by ID and opens Browse for root images.
The home collection has an icon and an underlined link here and in the
Images table. An unavailable collection identity stays omitted.

**Manage table.** With the flag on, the Category column relabels to
**Location** (homed rows show their home collection's filing path) and
the Collections column relabels to **Linked Collections**, excluding the home from
each row's linking list and the **Linked Collection** filter. Each name
opens the collection directly, without adding a filter or opening the image.
The Location filter has a
category tree panel plus a collections facet, so curators can filter to
images living in — or linked from — a particular collection. The active
filter chips read the same resolved labels.

**Warnings.** Deleting a homed image from the Manage page warns that it
also disappears from the collections linking it (home name plus an
"also linked in …" sentence naming up to three linking collections with
a count for the rest, per the caller-visible/hidden-count convention);
the bulk-delete confirmation gains the same note when the selection
includes homed images. Convert-to-personal is now confirm-first for
holder collections: the confirmation warns that the collection "becomes
hidden — including from students — until you file it into a category
again" (decision 12) and notes that links elsewhere are unaffected. (The
Move Collection dialog no longer unfiles — its root row is blank and
non-selectable since #2102 — so the warning lives only on the conversion
confirmation.) The shelf edit-dialog delete
preflights `GET …/delete-impact` on arming and its caption covers homed
images (they go to Recently deleted), linked members (removed), and
links elsewhere — replacing the legacy "images it references are not
deleted" wording, which is wrong for holders.

**Level control.** AccessLevelField renders Private as unavailable with
an inline explanation when the collection holds images — the backend
rejects that write with `A collection that holds images can never be
Private` (decision 11), so the control pre-empts it.

**Recycle bin.** Binned homed images show their collection home as the
original location (the delete-time snapshot already carries it), and the
restore picker's destination list includes collections — restoring into
a collection re-homes the image there. See
[recycle-bin](recycle-bin.md#restoring-into-a-collection).

### "Add to Collection" from the image view (#1415)

**Where.** `App.tsx` (button + snackbars), `components/AddToCollectionDialog.tsx`,
`useAddToCollection.ts` (`useEditableCollections`, `addImagesToCollection`,
`createCollectionWithImages`, `fitsCollectionCapacity`). Reuses the #1414
API wrappers — no new endpoints.

**Button.** One **Add to Collection** button sits before **Share View** (when present) in the
image viewer action bar for every authenticated role (students included) and
only while the deployment flag is on. It shares the viewer-action rules:
desaturated when the image is inactive or hidden by category, disabled with
the "Exit canvas edit mode first" tooltip while canvas edit mode is active.

**Dialog.** Opening it loads `GET /api/collections` (unfiltered) and keeps
rows with `permissions.can_edit`. With domains enabled, filing determines
the section: **Course Collections** (with category path) or **Personal
Collections**. Instructors and admins see Course first; staff and students
see Personal first. Empty sections disappear. Rows show name, image count,
type and the shared access cue. The legacy layout groups by ownership.
One client-side name filter narrows all sections.
The dialog takes `imageIds: number[]` so the multi-select flow (#1418) can
reuse it; the viewer passes the selected image.

**Capacity.** A `synchronized` row is disabled with an explanatory tooltip
only when its `image_count` has already reached `SYNCHRONIZED_MAX_IMAGES`
(4); sequence rows are never capped. Borderline rows stay clickable
because the summary count cannot see which `imageIds` are already members
— the rule is re-checked against the fresh member list before the write
and a genuinely overflowing add returns `full` (count-neutral error
snackbar; the dialog stays open).

**Add.** `addImagesToCollection` fetches `GET /api/collections/{id}` for the
current member list and `version`, drops ids already present, and issues the
whole-replace `PUT /api/collections/{id}/images` with `[...existing,
...missing]` so nobody else's members are lost. Outcomes:

| Result                               | Feedback                                                                     | Dialog |
| ------------------------------------ | ---------------------------------------------------------------------------- | ------ |
| Added                                | success snackbar `Added to "<name>".` with a **View collection** action      | closes |
| Every image already present (no-op)  | info snackbar `This image is already in "<name>".`; no PUT is sent           | closes |
| Synchronized collection already full | error snackbar; no PUT is sent                                               | stays  |
| API error (409 stale / 403 / 404 …)  | existing error snackbar via `userMessage` (409 → "modified by another user") | stays  |

**View collection** navigates with `handleOpenCollection` → `?collection={id}`
(same history entry as opening a card), so back returns to the image.

**New Collection…** opens the shared `CollectionEditDialog` in create mode;
`createCollectionWithImages` posts the form with `image_ids` preset to the
selected image(s) and the success snackbar offers **View collection**. Form
errors stay inside the create dialog as on the collections pages.

**Permissions are UX gates only.** `can_edit` filtering and the capacity
check are conveniences; the backend re-validates edit authority, image
visibility, duplicates and the synchronized cap on every write.

### Collection membership in the image view (#1586)

**Where.** `App.tsx` (membership list + fetch effect), the side panel's Links
tab (`sidePanelLinksMembership` on `components/ViewerSidePanel.tsx`) and the
details drawer's `membership` slot (`components/ImageDetailsDrawer.tsx`);
`fetchImageCollections` in `api.ts`.

**What.** A read-only "This image is in these collections:" list names the
collections the current image belongs to, so a viewer can see where else it
is used. It is informational only — distinct from the single-parent category
and from the "Add to Collection" write flow above.

**Data.** When an image opens (and `features.collections` is on), `App.tsx`
calls `GET /api/images/{id}/collections` and stores the result tagged with the
image id. A stale response for a previously-viewed image is dropped by the
`cancelled` guard, and the row renders only while the stored result matches the
current image, so switching images never flashes the prior image's collections.
The server already filters to collections the caller may view, so there is no
client-side visibility logic. With the flag off the fetch is skipped entirely.

**Display.** The memberships list as a bulleted list of **links** under the
label. With the Markers flag on they sit in the side panel's Links tab —
the same slot the sequence viewer fills with "also in these collections";
flag-off they ride the `ImageDetailsDrawer`'s `membership` slot below the
field list after a divider. A plain left click opens the collection in-app
(`handleOpenCollection` → `?collection={id}`); because each name is a real
anchor, a modifier- or middle-click opens it in a new tab. Every link is
safe to follow — the list is already visibility-filtered server-side, so it
only ever contains collections the caller may open.

### Sequence collection viewer (#1416)

**Where.** `components/SequenceCollectionViewer.tsx`, mounted by
`CollectionsPage` for `type === 'sequence'` below the shared detail header.
`App`/`useShareableImageState` own the selected item (`?item={image_id}`)
and pass it down, so the position is shareable and participates in history.
The member's metadata lives in the tabbed `ViewerSidePanel`
(`components/ViewerSidePanel.tsx`) — the same right-anchored panel the
marked-image viewer uses — fed per member by the
`components/CollectionImageDetails.tsx` provider (#1862). The member's
title and description sit in the left-anchored
`components/SequenceInfoDrawer.tsx`, and the filmstrip is
`components/SequenceThumbnailStrip.tsx`.

**Viewer surface.** One `ImageViewer` at a time, `key={image.id}` so
switching items remounts it and no viewport state bleeds between images.
Canvas annotations, locked overlays and measurement metadata from
`metadataExtra` render via `canvasAnnotationsFromMetadata` /
`lockedOverlaysFromMetadata` / `measurementFromMetadata`
(`components/imageViewerUtils.ts`). For students the surface stays
read-only — `canEditContent={false}` and no mutation callbacks — while
admins/instructors get the full editing prop set (below). In the panel's
**Image details** heading row, a right-aligned **Open** action (launch icon)
navigates to the normal `?image={id}` view of the same image, and curators
also get an **Edit image details** pencil beside the heading (`EditImageModal`,
refetching the collection detail on save; #2051).

**Annotation and overlay editing (#1863).** `CollectionsPage` forwards
App's auth-resolved `canEditContent` (admin/instructor only — collection
`permissions.canEdit` is curation authority and does **not** gate this).
The viewer runs the same `useCanvasAnnotations` / `useOverlayPersistence`
hooks the image viewer uses, sharing their `latestVersionRef` /
`latestMetadataRef` so lock → annotate → clear sequences keep
optimistic-concurrency versions straight. Both hooks were generalized to a
single `onImageSaved(image)` callback: App still reloads
categories/uncategorized, while the viewer's `onImageRenewed` →
`renewCollectionImage` swaps the saved `ApiImage` into `detail.images` —
annotations live on the image record, so edits appear everywhere the image
shows up (this collection, other collections, the image view). Entering
canvas edit mode disables the drawer toggles and closes the info drawer;
an overlay lock auto-engages when the member stores
`locked_overlays` and disengages when the saved member no longer does.
Unsaved edits are guarded like the image viewer's: the viewer registers a
`CanvasDraftHandle` (`{dirty, saving, discard}`) on App's shared
`canvasDraftRef`, so `runCanvasNavigation`/`handlePopState`/`beforeunload`
intercept member switches, collection close and tab close with the same
"Please wait…" snack and "Discard annotation changes?" dialog — **Discard
Changes** runs the handle's `discard()` before the pending navigation, and
**Keep Editing** cancels it. Editing inside the synchronized viewer's
independent panes is a separate product question (#1864).

**Object counting (#1855).** The viewer's selection-rectangle →
**Count objects** flow works on the
current member exactly as in the image viewer
([object-counting.md](object-counting.md)). Jobs stay ephemeral per
selection and are cancelled when an item change remounts the viewer.
Member visibility already matches the count endpoint's gate, so no extra
authorization is needed.

**Viewer panel.** `ImageViewer` mounts the tabbed `ViewerSidePanel` when
`sidePanelEnabled` — the same right-anchored drawer the marked-image
viewer uses, sharing its persisted open state and selected tab per user.
An open drawer stays open across image and collection navigation, member
switches, remounts and reloads until intentionally closed.
Tabs: **Markers** (only when the markers flag is on), **Links**, **Image
details**. Links stacks left-aligned (#2051): **Share View** (`copyViewLink`
on the current `?item=` URL, with an inline toast inside `viewer.container`
so it stays visible in OSD full-page mode) with its caption below, then an
identically styled **Graph View** button with its own caption (`linksHint`)
when the parent supplies `onOpenGraph`, then a "This image is also in these
collections:" list linking to each other collection the current member
belongs to (excluding the open collection, and hidden when no other
collection holds it, #2052) — with no instructive footer. The panel's `ViewerPanelToggle` sits in
the OSD top-right control as the closed remnant — the paper alone slides
over the right edge and the same glyph at the header row's right edge is
its close control; during canvas edit mode the toggle is disabled.

**Image details (#1862).** The details tab renders
`CollectionImageDetailsPanel` (`ViewerImageDetails`) inside the
`CollectionImageDetails` provider that wraps the viewer — the provider
carries the member's program/group names and measurement, keyed
`key={current.id}` like the viewer so stepping members refreshes the rows
(the panel's open state survives — the drawer no longer closes on image
change). `CollectionsPage` resolves each member's
**Program**/**Group** rows into a `memberInfoNames` map — the member's
filed-category path narrowed with `narrowProgramIds`/`narrowGroupIds`,
mapped to names with the `String(id)` fallback — so the tab shows the
same names the browse breadcrumb would; unfiled members and categories
absent from the caller's tree get no entry and those rows render as '—'.

**Info drawer.** `SequenceInfoDrawer` replaces the old caption row — a
left-anchored card inside the viewport (the panel's mirror image) holding
the member name as an `h2` and the full description in a scrollable
region. Only the mirrored `ViewerPanelToggle` renders through
`ImageViewer`'s `viewportControlLeft` portal into the OSD top-left
control, so it fades in and out with the OSD toolbar like every canvas
control; the card portals straight into `.openseadragon-container`,
outside the fading control, and stays visible whenever it is open. The
card's translucent surface runs beneath the icon's 48px corner column so
the open unit reads as one rectangle — the button drops its own surface
while open. When closed the card rests translated fully off the
viewport's left edge; opening slides it in under the icon, closing slides
it back out past the icon. The staff-only instructor note never shows
here — the viewer is shared on projectors — only in the image details.
Its open state persists per user, shared with the standalone image view
(`image-info-drawer`, default open on a fresh stack); Escape or the icon
closes it. The slide is a
`translateX` transition bounded by the viewer container; a remount that
finds it already open (image step, page load) shows it instantly. Canvas
edit mode disables the icon and closes the card on entry. The standalone
image view mounts the same component for the image's own name and
description with the same preference.

**Viewport fit.** At MUI `md` and up, the regular image viewer and loaded
sequence/synchronized collection detail fill the window, with only the OSD
viewer area flexing and a 260px minimum. If fixed content cannot fit around
that minimum, the page grows and scrolls. Below `md`, the existing 70vh / 60vh
/ 55vh / 34vh viewer heights and page scrolling are unchanged.

**Navigation.** Lightbox-style **Previous** / **Next** chevron buttons
overlay the viewport's left and right edges (#1561); like the OSD toolbar's
`autoHideControls`, they fade in on pointer activity over the viewer frame
and fade back out after ~2 s idle or on pointer leave (keyboard focus also
reveals them). The buttons stay mounted — only opacity and pointer-events
toggle — so screen readers and tab focus still reach them. The overlay is
always portaled into `viewer.container` through `viewportOverlay`, so the
right chevron's `right: 0` rides the container's shrinking edge in lockstep
with the side panel's open/close instead of snapping on a width callback —
and the same element keeps working when OSD full-page reparents the viewer
(#1841); `onViewerReady` and the `full-page` event track the mode,
including a viewer that opens full-page via the full-screen handoff. Strip
thumbnails (`Go to {name}`) and ←/→ arrow keys change the current item
too. Arrows are handled by a document-level keydown-capture listener
(#1567) — focus placement is irrelevant, so a dialog returning focus to a
header trigger or a chevron/thumbnail click can no longer strand ←/→.
OpenSeadragon's own keyboard panning never sees them (capture still wins),
editable targets (inputs, textareas, selects, `[role="textbox"]`,
contenteditable) are skipped, roving-focus widgets keep their keys while
focused (tablists like the AppShell nav, trees, radio groups, sliders),
and the listener yields whenever a dialog, menu, or listbox is open. The
collapsed My collections drawer carries no `dialog` role, so it does not
count as an open overlay and never blocks ←/→ (#1608). The
container itself is focusable
(`tabIndex={-1}`) and autofocuses when a collection opens (#1564) so the
edge-nav cue reveals immediately — switching images never steals focus
back, but opening a different collection focuses it again.
Full screen persists across ←/→ changes; pressing Esc or leaving the
collection restores the normal page.

The extracted `components/ViewerEdgeNav.tsx` and its `useViewerEdgeNav` hook
share the edge controls and keyboard handling with Browse image navigation
(#2082). This extraction does not change sequence collection ordering,
filmstrip, item selection, or navigation behavior.

**Thumbnail strip.** `SequenceThumbnailStrip` renders `RenewingThumbnail`
buttons _above_ the viewer
(#1564), each carrying its 1-based sequence position at the thumbnail's
bottom-right corner — an 18px primary-colour pill, a smaller copy of the
Manage dialog's position badge — with the `n of N`
live-region position readout right-aligned on
the strip's edge. The detail header's text-only **Show/Hide thumbnails**
toggle (far right of the owner-line row) removes
the strip here; the preference persists per user. In OSD full-page mode a
second, independent strip instance bands the frame's top edge-to-edge above
the viewport (portaled into `viewer.element`, always shown regardless of the
preference, in the translucent OSD-furniture style) — `ImageViewer` insets
the image container below the band (`viewportTopInset`, measured live) and
`ViewerSidePanel` drops by the same `topInset`, so the corner toggles,
`SequenceInfoDrawer`, and open side panel all sit below the strip rather
than overlapping it (#2051).
The
current item is marked `aria-current` and framed by a 2 px primary ring —
an inset `::after` border layer inside the thumbnail box (an outward
outline was clipped asymmetrically by the strip's `overflow-x` scroll port,
which cropped the highlight before #1561; an inset outline vanished under a
hidden image's greyscale `filter`, #2054). `onTileSourceRenewed` and the
thumbnails' renewal callback flow through `onImageRenewed` →
`useCollectionsData.renewCollectionImage`, which swaps the refreshed
`ApiImage` into `detail` so short-lived tile/thumb tokens keep working.
Because macOS/iOS hide scrollbars until you scroll, round **Scroll thumbnails
left/right** `IconButton`s overlay the strip's edges (#1995) while thumbnails
lie off-screen that way (measured from `scrollLeft`/`clientWidth`/`scrollWidth`
on scroll and via `ResizeObserver`); each click smooth-scrolls 80% of the
strip width. They are `tabIndex={-1}` pointer shortcuts — keyboard users Tab
through the thumbnails, which scrolls the strip. The strip uses
`scrollbar-width: thin` so always-visible scrollbars (Windows) add little
height below the thumbnails and never cover them.

**Fallback states.** A truly empty editable collection says "This collection
has no images. Use 'Manage Images' to add some."; a read-only collection says
"This collection has no images." Restricted-member messaging remains distinct. If
the current image's tiles fail mid-session the viewer reports the error via
`onError`, marks the id failed (dimmed, disabled thumbnail), and skips to
the nearest still-available image (preferring the next one). When every
image has failed, an error alert replaces the viewer.

**Synchronized position map (#1614).** For a synchronized collection the
Manage dialog swaps the filmstrip grid for a **position map** that mirrors
`SynchronizedCollectionViewer`'s pane layout: two members sit side by side,
three or four fill a 2×2 grid (three leave a dashed **Empty** fourth cell).
Each 200×130 slot carries a position number (1–4, the viewer's pane
order) in the bottom-right corner — the same minimal `PositionChip` the
sequence filmstrip and sequence Manage tiles use — and the
member's caption. Slots are local `useDraggable` + `useDroppable` pairs
(`cmi-` sources, `cms-` targets) in the dialog's own `DragDropProvider`; dropping a member on another **swaps** the two
positions, so the rest of the map never shifts. Removal, Multi-select and
Search for images work as below (a removal closes the gap; an addition takes
the next empty position), and Done commits the slot order as the same
whole-list `PUT …/images`. The dialog uses MUI `maxWidth="sm"` for
synchronized collections so the two-column map isn't stranded in
whitespace; sequence collections keep the wide (`lg`) filmstrip grid.

**Manage dialog.** The header's **Manage Images** button (replaces the #1559
Reorder toggle, #1566) opens `CollectionManageDialog` — a mini-Browse grid
of filmstrip-size `useSortable` thumbnails (a separate `DragDropProvider`;
the locked `SortableTileGrid` collision contract is untouched). The dialog
is a local draft editor (#1567): opening seeds the draft from the detail's
member list, and every operation — `move()` reorder on drag-end, the corner
remove control, a selection-mode bulk removal,
and picks returned by the
add-images search flow (`onAddImages` → App opens `SearchModal`, whose
selected `ImageItem`s land back in the draft via a staged-add channel) —
mutates only the draft, so the detail page and filmstrip behind the dialog
never move mid-edit. Dragging renders a `DragOverlay` replica while the
source tile dims in place. Tiles keep `tabIndex`/`role="button"` on the
activator face explicitly (not left to the dnd-kit a11y plugin's deferred
injection) so keyboard reorder — Space/Enter to pick up, arrows to move —
always reaches the `KeyboardSensor` (#1567). The header's **Multi-select**
toggle (`aria-pressed`) switches the grid into selection mode: sortables are
disabled so clicks no longer arm drags, each tile face becomes a labelled
`role="checkbox"` (click or Space/Enter toggles) with a stock MUI `Checkbox`
(decorative — the face holds the semantics) replacing the ✕ badge, and a
dialog-spanning error-styled **Remove N Selected Images** button pinned
above the actions stages the whole set at once; toggling Multi-select off
clears the set and restores the drag/remove affordances, and a fresh open
always starts out of selection mode. **Done** (contained) diffs the draft
against the seeded order
and fires `onSaveMembers(imageIds)` once when it differs — a single
`PUT /api/collections/{id}/images` whole-replace (`image_ids` + `version`)
in `useCollectionsData.reorderImages`, which keeps `App`'s `detail` the
single source of truth and surfaces errors via `onError`; a failed commit
keeps the dialog open with the draft intact. Closing a dirty draft
(Esc/backdrop/close) asks to discard first; a clean close needs no
confirmation. Staged additions dedupe by image id and enforce the
four-image synchronized cap, reporting already/full outcomes through
`onError`.

**Hidden images (#2054).** A member whose image is hidden (`active=false`)
renders a greyscale thumbnail plus `HiddenImageBadge` — an eye-off disc
labelled "Hidden from students", centred on the thumbnail (28px in the
filmstrip, 40px on Manage tiles, 24px in the synchronized fallback list) —
in the sequence filmstrip, the synchronized fallback list and both Manage
dialog layouts. The badge is a marker only; hiding is done with the Manage
dialog's Visible switch. A hidden
synchronized pane, and the sequence viewer while its current image is
hidden, instead get `HiddenImageOverlay` — a dim scrim with a centred 64px
eye-off (first in `viewportOverlay`, so drawers and edge arrows paint above
it; `pointer-events: none` keeps the canvas interactive). The badge, not the greyscale, is
the cue: a hidden collection already desaturates its whole filmstrip.
Students never receive inactive members, so only non-students see it. Where
a parent `aria-label` masks the badge's name (filmstrip thumbnails, Manage
tile faces), the label gains a "(hidden from students)" suffix.

**Hide toggle (#2054).** Callers with hide authority (`canEditContent`:
admin/instructor — the same rule `PATCH /api/images/{id}` enforces) get a
small **Visible** switch (MUI `Switch` in a `FormControlLabel`; on =
visible to students, label "Visible" / "Hidden") under each Manage tile's
caption. It sits outside the thumb and is always shown, so it needs no
hover, and the label widens the tap target on touch; it is outside the drag
handle, so it never starts a drag, and it unmounts in Multi-select mode
like the ✕. Its accessible name starts with the visible label ("Visible:
<name>", "Hidden: <name>"). An image in a hidden category shows the switch
off and disabled ("Hidden by category: <name>"). Both layouts share the
thumb corners (the hidden badge sits in the centre): the 28px ✕ (a
`background.paper` disc with a `divider` outline, so it reads the same over
a photo or a position slot's dark letterbox; or the Multi-select checkbox)
top-right, and the position number (pane order, or
sequence order on sequence tiles) bottom-right. Sequence tiles are 120×120
squares. Unlike the rest of
the dialog it is not staged: `active` is an image field, not membership, so a click PATCHes
`{ active }` with the member's `version` immediately — optimistic in the
draft, rolled back with an `onError` message on failure. A 409 version
conflict carries no current image, so the dialog reloads the whole
collection (`onReloadCollection` → `loadCollection`): a member someone
moved out meanwhile (a move also bumps the version) drops out through the
member merge instead of letting a retry hide the image at its new home,
and a member still here adopts its current `active`, `version` and
category so the next toggle sends a current If-Match. The reload also
brings the collection's new version, so **Done** still saves after someone
made an unsaved addition a member meanwhile; an unsaved addition the
reloaded collection still lacks is re-fetched on its own (`fetchImage`) — and hands the
response to `onImageRenewed`, which
refreshes the open detail and the Browse tree. Hiding applies to the image
everywhere, not just this collection. The toggle is disabled while its
request is in flight, absent in Multi-select mode (like the ✕), and
locked with a "Hidden by Category" tooltip when the image's category is
hidden (`isCategoryHiddenInTree` over the `categories` prop).

### Synchronized collection viewer (#1417)

**Where.** `components/SynchronizedCollectionViewer.tsx`, mounted by
`CollectionsPage` for `type === 'synchronized'` below the shared detail
header. The view controls — the "Showing _N_ of _M_" note, **Restore
default view** and **Set as default view** — are not a blocking band above
the panes: the header exposes a slot beside the collection description and
the viewer portals them into it (`actionsContainer`, #1683); a standalone
mount keeps its own row.

**Panes.** Up to `SYNCHRONIZED_COLLECTION_MAX_IMAGES` (4) visible members
render as panes — a side-by-side row for two, a 2×2 grid for three or four
(#1561) — each a read-only `ImageViewer` with the same prop set as the
sequence viewer (`canEditContent={false}`; stored annotations, locked
overlays and measurement metadata pass through from `metadataExtra`). A
caption under each pane shows the member name,
then — when the image has a description — a **Description:** label plus the
text clamped to one line, followed for staff by a lock-marked **Instructor
note:** cell when set, either "…more" opening the description/instructor-note
`ViewportDialog` centered over that pane
(title capped at min(468px, 40%)), and an
**Open image** action → `?image={id}`. A member count above the pane
cap produces a "Showing _N_ of _M_" note. Fewer than two visible (or
surviving) members shows a fallback alert with the ordered member list and
per-row **Open image** buttons; members whose tiles fail mid-session are
skipped, so the panes slide forward. At `md` and up, each frame in the
three/four-pane grid has a 200px minimum and the grid rows honor that floor;
the grid pane area's minimum follows its rows' intrinsic content, so the
page grows and scrolls when they cannot fit. The two-pane row layout is
unchanged; its pane-area minimum dropped from 320px to 260px (#1683).

**Object counting (#1855).** While the deployment's `counting` flag is on,
each pane's selection-rectangle → **Count objects** flow works
independently — jobs, outlines and the report belong to that pane's image
and do not sync to the other panes
([object-counting.md](object-counting.md)).

**Image details (#1862).** Each pane wraps its `ImageViewer` in its own
`CollectionImageDetails` provider, so every pane gets an independent "i"
trigger, drawer and lazy source-info fetch — opening one pane's drawer does
not affect the others. Each provider gets a per-pane `drawerName`, so every
drawer's open state persists per user like the other viewer drawers.
Names resolve from the same `memberInfoNames` map the
sequence viewer uses. Because two drawers can be open at once, the provider
also gives each drawer a unique `drawerId` and member-qualified landmark
names (`Image details — ‹member› (‹id›)`, `Viewer controls — ‹member›
(‹id›)`) so the landmarks stay distinguishable to assistive tech even when
two members share a name.

**Linked navigation.** `ImageViewer` exposes the OSD instance through a new
`onViewerReady(viewer | null)` prop; the component attaches raw
`viewport-change` handlers and mirrors zoom, center and rotation onto every
other pane with `immediately=true` so the followers track during the
leader's spring animation. A `syncingRef` guard makes every programmatic
write a follower write — mirrored events never lead the sync, and viewer
changes before a pane's `open` event completes are ignored. Any pane can
lead; the leader's displacement is applied to all followers.

**Baselines.** The panes keep an armed _baseline_ — every opened pane's
viewport snapshotted when the pane joins, when a pane re-pins, or
on reset (#1561). A leader's move applies its displacement from its own
baseline — a multiplicative zoom ratio and additive centre/rotation deltas —
onto each pinned follower's baseline, so saved positions around different
highlights stay aligned while navigation mirrors. For two panes this is
the pairwise offset the viewer originally captured. **Link toggles**
(#1564, #1567) — a per-pane button stacked under the image-details trigger
in each viewport's top-right OSD control
rendering a link icon (linked) or link-off icon (unlinked) — replace the
old global **Link views** switch: panes start linked, unlinking
detaches one pane's navigation entirely (it neither leads nor follows),
and re-linking re-captures the baselines at the current positions (it does
not snap the pane back to where it left).

**Persisted view.** **Set as default view** (#1610; editors only,
`permissions.can_edit`) writes every pane's current viewport as
`{ "<image_id>": {zoom, x, y, rotation} }` through
`useCollectionsData.saveViewport` → `PUT …/viewport` (whole-replace +
`version`), so the layout restores exactly after a reload or via a
`?collection={id}` share link. `saveViewport` is serialized with
`reorderImages` through the same mutation queue so the two writes can never
consume each other's version. The save stays put — a tile-source refresh
from the response re-opens the pyramid but preserves the live viewport
(`ImageViewer` snapshots it before `open`, same as the token-renewal
path). **Restore default view** (everyone) re-links any unlinked pane
(#1684), re-applies the saved positions and re-arms the baselines, so
every pane follows the others again; it is disabled until a viewport has
been saved for at least one rendered pane (#1567). Saved entries that do
not match the shape are ignored by
`viewportStateFromSaved` (`imageViewerUtils.ts`).

**Orientation.** `(orientation: portrait)` covers the pane area with a
"rotate your device" hint while the viewers stay mounted underneath, so
rotating back restores the exact view instead of re-opening the images.

### Search integration and multi-select (#1418)

**Where.** `components/SearchModal.tsx`, `useAddToCollection.ts`
(`useVisibleCollections`), `App.tsx`. No new endpoints — the modal indexes
the existing `GET /api/collections` list.

**Collections as results.** `collection` is a sixth `ResultKind` with its
own type chip and `CollectionsIcon`. Matches search `name` (primary) and
`description`; the **Collections** chip scopes to both fields, matching the
primary-field semantics of the other type chips. A row shows name, the
`Collection` kind chip, type (`Synchronized`/`Sequence`), image count, and
owner via `describeCollectionOwner`; selecting it calls
`onSelectCollection` → `handleOpenCollection` → `?collection={id}`.
Collections are **not** part of `suppressExtendedResults` — they appear for
every role because the list endpoint is already access-filtered
server-side, so a student never sees a restricted-failing collection.

**Data.** `App` calls `useVisibleCollections(collectionsEnabled &&
searchOpen)` — a lazy list fetch each time the modal opens, shared with
`useEditableCollections` (which now derives from it and filters
`permissions.canEdit`). When the feature flag is off the list stays empty
and no Collections chip appears.

**Multi-select (image and category results) — picker mode only.** The
select layer exists only when the modal opens as a collection-image picker
(`initialSelectMode` — currently the Manage dialog's **Search for images** flow,
`requestCollectionImageSearch`); the normal search never shows a Select
toggle, checkboxes, or the footer. The picker also narrows the chip row to
just the two addable kinds — **Categories** and **Images**, pre-applied —
with no other type chips and no Field chips; unticking both widens the
search to every kind again. Matches scope to name fields while a chip is
on. Image
rows become labelled checkboxes
(`Select {image name}`) inside a `<label>` row — clicking anywhere toggles —
and category results check the same way: a checked category stages every
image in its subtree (sub-categories included) in registration order — the
category's own images by `sortOrder`, then each child's subtree in tree
order, honoring the `excludeHidden` rule — and shows indeterminate when
only part of the subtree is covered. A category result whose subtree
holds no addable images is not listed in picker mode at all — a greyed-out
checkbox cannot say why the category is unavailable, so the row is
filtered from `displayResults` (and from **Select all**'s coverage);
normal search keeps showing it. Every other kind keeps its
`CardActionArea` navigation and is never selectable (this avoids
nested-interactive controls, see #1345). A **Select all** /
**Unselect all** control at the top-left of the results list bulk-toggles
every selectable row currently displayed; that header row (with the result
count) stays pinned while the result list scrolls beneath it. Selections
survive query and
filter changes: each pick records the result generation and position
where the image appeared, so the footer count covers picks hidden by the
current query and the payload emits them in "order encountered" — result
order within one query, chronological batches across queries.
Per-image provenance (`direct` vs the set of checking categories' `pins`)
keeps the count honest under overlap: unchecking a category removes only
members no other claim holds, so a hand-picked or other-subtree member
survives, and checking an already-covered nested category never shrinks
the count. The sticky footer shows "N images selected" with **Cancel**
(closes the picker) and **Add to collection**, which hands the ids to
`handleSearchAddToCollection` — staging them into the Manage dialog's
draft when that flow launched the modal. Closing the modal or handing off
resets the selection. When the
collections feature flag is off, the modal hides collection results, the
Collections chip, and the collections wording in the placeholder.

**Image ids.** `App` keeps `addToCollectionImageIds` as state for the
viewer's **Add to Collection** button (`[selectedImage.id]`); the search
picker's footer feeds `handleSearchAddToCollection`, which stages into the
Manage dialog's draft when that flow launched the modal (and otherwise
opens `AddToCollectionDialog`). The dialog renders whenever
`collectionsEnabled && currentUser`, so adds work with no image open.

### Ownership management UI (#1419)

The write API's owner endpoints — `PUT /api/collections/{id}/owners` and
`POST /api/collections/{id}/transfer` (#1531) — are surfaced on the
collections pages and the Collections table (#1554) — there is no
separate Admin section.

**Entry points.** An **Owners** button appears on the detail header and on
manage-table rows, all gated on
`permissions.can_transfer` (the API re-checks regardless). On an orphaned
collection — found via the admin-only _No owner (orphaned)_ owner facet —
the action is the reassignment flow.

**`CollectionOwnersDialog`.** A **User / Program** radio row at the top picks
which ownership surface the pane below edits. Both panes share a fixed
height (the User pane's height at the default 25-row page); taller filter
content scrolls inside the pane's table, so switching radios never resizes
the dialog:

- The **User pane** mirrors the `GroupManagementModal` member table: a
  checkbox table (Name, Email, Program columns) over a debounced, paged
  `fetchUsersPaged` list. The role scope lives in a **Role** popover button
  beside the **Search** and **Program** filter buttons — Students /
  Instructors for everyone, plus an admin-only **Everyone** option (no
  `role` param). The **Program** filter narrows the Students scope only,
  matching group co-instructor selection. Instructors automatically get
  the mini user projection: students and instructors only, with admins,
  staff and `Admin`-program users excluded by the endpoint. The checked
  set _is_ the replacement owner set — current owners start checked under
  a **CURRENT OWNERS** caption with an **Owner** chip — and
  **Change Owner(s)** sends the `PUT /owners`.
- The **Program pane** lists the programs as single-select chips: outlined
  by default; clicking one stages it as the filled, deletable chip (its
  delete icon reverts to outlined). **Change Owner** sends the
  `POST /transfer`. Admins see every program; instructors only their own
  `program_ids` — the same boundary the backend 403s across.
- Assigning a program clears the `collection_owners` rows server-side —
  the pane hints at it while a chip is active. Clearing the program chip
  (revert to user ownership) is only confirmable when user owners survive
  — the backend's orphan guard would 422 otherwise; likewise an empty
  user selection is only confirmable while a program owner exists.
- Each pane commits only its own endpoint — one save, one call — and the
  confirm stays disabled until the staged value differs from the current
  owners.
- Rejections surface inline via `userMessage`: 403 (outside your
  authority), 409 (stale `version` — "modified by another user"), 422
  (invalid/inactive target or orphaning).

Versions are resolved by `useCollectionsData.saveOwners` / `.transfer`,
which serialize with reorder/viewport saves through the shared mutation
queue and fetch the freshest record first when the collection is not the
open detail (e.g. card-level reassignment). A saved row that no longer
matches the current filters — reassigned away under **Owned by me**, or
adopted out of **No owner (orphaned)** — leaves the list.

**Detail header.** With domains enabled, unfiled records read "Personal
Collection owned by …" even when a legacy program restriction is present.
An orphan reads "Personal Collection · No owner". Course collections and
the legacy layout retain "Managed by …" or the bare "No owner".
Both domains use the table's neutral **You** chip instead of the viewer's
name only when the viewer is the sole individual owner. Otherwise the
line lists the actual names, including legacy co-owners and programs.
Personal details omit the owners action. Where available, the
`canTransfer` owners affordance beside the line is the transfer-horizontal
(`SwapHoriz`) icon, not a pencil. The line sits right-aligned on the
header's second row — the sequence-only thumbnails toggle at the far
right — while the access cue and — for `restricted` — a chip per
attached program and group using the shared group-chip palette sit on the
row's left.

## Tests

- `backend/tests/test_collections_model.py` — table/constraint/cascade contract.
- `backend/tests/test_authz.py` — collection predicate matrix.
- `backend/tests/test_router_collections.py` — list/detail per role, dual-gate
  cases, image omission, 404-not-403, admin-only `orphaned` filter; write API:
  create per role, restricted attach authority (admin any / instructor own
  programs + managed groups / staff + student 403), edit/delete matrix
  (owner, instructor-of-owning-program, orphaned = admin only), image replace
  validations (missing id, duplicates, synchronized cap, student-invisible,
  `sort_order` rewrite), viewport whole-replace, 409 + version increment;
  transfer matrix (admin → user / program, instructor own → own program OK /
  other program 403 / user 403, instructor in owning program → own program,
  staff + student 403, non-viewer 404, unknown / deactivated target 422,
  stale version 409, version increment), staff student-parity (owner edit /
  sole-owner scope + delete / co-owner and owner-management 403s) and
  orphan handling (admin reassign
  via transfer, instructor edit / delete / transfer 403, public orphan still
  visible to students, cascaded scope rows).
- `backend/tests/test_router_programs.py` — the real `DELETE /api/programs/{id}`
  against PostgreSQL (`REORDER_FIXTURE_DATABASE_URL`, run in CI): 204,
  owned collections survive as orphans, `collection_programs` rows gone.
- `backend/tests/test_router_collections_db.py` — write-API persistence
  against real PostgreSQL (`TEST_DATABASE_URL`, run in CI): `sort_order`
  rewrite + link reuse on reorder, join-table scope set/clear on
  restricted↔public transitions, cross-session OCC (409 with the current
  `CollectionOut`, version incremented once), wholesale `viewport_state`
  replacement, and delete-during-write → 404.
- `backend/tests/test_schemas.py` — `CollectionCreate` / `CollectionUpdate` /
  `CollectionImagesUpdate` / `CollectionViewportUpdate` / `CollectionTransfer`
  validators.
- `frontend/tests/api.test.ts` — collection wrapper paths, query filters,
  request bodies, 409 `collectionConflictCurrent` extraction.
- `frontend/tests/collectionUtils.test.ts` — wire → domain mapping, role
  gating for `restricted`, `?collection=` parsing.
- `frontend/tests/navigation.test.ts`, `components/AppShell.test.tsx` —
  unified Collections tab for every role (desktop + compact drawer), no
  Manage → Collections item (or staff Manage tab), and hidden for
  every role when `collectionsEnabled` is false.
- Unified page + manage table (#1554, #1629): `CollectionsPage.test.tsx`
  (Type chip group, shared filter bar + client-side search, view toggle,
  graph fetch/order/Shared-only wiring, edit-dialog delete flow),
  `CollectionsTable.test.tsx` (sort, paging, You chip, row click, hidden /
  category-hidden dimming, Visibility switch, row-menu gating, selection,
  scope chips),
  `collectionsGraphModel.test.ts` (payload→model mapping, visible-id
  filtering, trimmed `collection_ids`, shared detection, `sharedOnly`
  hidden flags, order-3 isolated categories, deterministic positions),
  `useCollectionsViewPreference.test.ts` (defaults, invalid-value
  fallback, user-scoped persistence),
  `CollectionCard.test.tsx` (title-row type icon, Move/Owners overlay,
  non-propagating actions, no delete affordance),
  `CollectionEditDialog.test.tsx` (delete arm/confirm/failure, category
  picker save + hide link, #1566),
  `App.test.tsx` (`?type=` filter seed on
  load and popstate, `type` emitted only when specific,
  `?page=manage-collections` → Collections Table redirect).
- Feature flag: `backend/tests/test_database.py` (`COLLECTIONS_ENABLED`
  default / env parsing), `test_router_collections.py` (router-wide
  `require_collections_enabled` dependency, 404 when off), `test_main.py`
  (`GET /api/features`); `frontend/tests/useFeatures.test.ts`,
  `api.test.ts` (`fetchFeatures`), `App.test.tsx` (shell flag prop, deep-link
  fallback to browse when off, failed `/api/features` treated as off).
- `frontend/tests/useShareableImageState.test.ts`,
  `useNavigationHistory.test.ts`, `App.test.tsx` — `?collection={id}` and
  `?collection={id}&item={image_id}` parse/emit precedence, `?type=` on
  collections-page URLs (seeds the Type filter; absent means `all`),
  history entries,
  deep-link restore on load and back/forward, `?item=` alone ignored.
- Header + hidden-state rework (#1559, #1564): `AppShell.test.tsx` (Collections
  is a real tab navigating via `onTabChange`; drawer Collections items),
  `CollectionsPage.test.tsx` (`Home`/category
  breadcrumb navigation, name + `(N images)` count as the breadcrumb's
  trailing item, actions share the breadcrumb row, access cue beside the
  description, right-aligned owner line + thumbnails toggle, contained
  Manage Images button wiring for editable detail,
  Hidden
  cue + Hide/Show link on
  `canHide`, `onToggleHidden` call + error surface),
  `CollectionManageDialog.test.tsx` (member grid, drag reorder, no-target
  drop no-op, add/remove callbacks, selection-mode bulk removal),
  `CollectionCard.test.tsx` (type icon left of the title, actions overlay,
  hidden indicator), `useCollectionsData.test.ts`
  (`setHidden` PATCH + 409 merge), `App.test.tsx` (`onNavigateCategory` /
  `onToggleHidden` wiring); backend `test_router_collections.py` (hidden
  list/detail visibility per role and owner, hidden-only PATCH authority,
  mixed-body 403, `can_hide` serialization), `test_router_collections_db.py`
  (hidden column round-trip, migration `0033`).
- Browse tile integration (#1529, #1583): `useBrowseData.test.ts` (nested
  filed collections from the tree, no root unfiled fetch/tiles for any role,
  flag-off no-fetch and freshness), `SortableTileGrid.test.tsx` (`col-` tiles, drag dispatch to
  reorder vs `onDropCollectionOnCategory`), `useCategoryActions.test.ts`
  (collection move/undo, no-op destination, no unfiled root lookup),
  `MoveCollectionDialog.test.tsx`, `CollectionsPage.test.tsx` (edit-dialog
  category change → move wiring, browse-context close, all-restricted
  notice),
  `useCollectionsData.test.ts` (`move` row/detail sync),
  `CategoryTile.test.tsx` (recursive collection counts), viewer tests
  (all-restricted empty state); backend `test_router_collections.py`
  (`member_count` on `CollectionOut`, absent from summaries).
- `frontend/tests/components/SequenceCollectionViewer.test.tsx`,
  `CollectionManageDialog.test.tsx`,
  `useCollectionsData.test.ts` (#1416, #1566) — position readout, `?item=` restore
  and non-member fallback, button / thumbnail / arrow-key navigation,
  editable-target key guard, read-only `ImageViewer` props
  (annotations / overlays / measurement from `metadataExtra`), tile-renewal
  forwarding, mid-session failure skip + all-failed state, hidden-prop
  filmstrip desaturation, image-details trigger/drawer mount, lazy
  source-info fetch on open, `memberInfoNames` rows and drawer reset on
  member change (#1862); the Manage dialog covers `move()` reorder →
  `PUT` with version, optimistic order in
  `detail`, rollback on error, corner-control removal, `renewCollectionImage`
  member swap.
- `frontend/tests/components/SynchronizedCollectionViewer.test.tsx`,
  `useCollectionsData.test.ts` (#1417, #1561, #1564) — two-pane render with
  read-only props, `viewport-change` mirroring with the saved offset in both
  directions, no write-back/oscillation, leader→followers mirroring and
  per-pane offsets for three/four panes, per-pane link toggles (default
  linked, unlinked leader/follower detachment, re-link re-arms at current
  positions), Set as default view payload for all panes, restore gated on
  a saved view, portrait
  hint, `< 2`
  fallback + "Showing _N_ of _M_" over the four-pane cap, member failure
  slide-up, editor-only Save, per-pane image-details trigger/drawer with
  independent open state and lazy source-info fetch (#1862);
  `saveViewport` whole-replace `PUT` with `version`, queue sharing with
  `reorderImages`, cross-collection detail guard;
  `ImageViewer.test.tsx` — `onViewerReady` mount/unmount contract.
- `frontend/tests/components/CollectionsPage.test.tsx`,
  `CollectionCard.test.tsx`, `CollectionEditDialog.test.tsx` — list/filter
  states, permission-gated actions, create/edit/delete flows, restricted
  picker gating per role, 409 reload, viewer mount + callback wiring per
  collection type.
- `frontend/tests/components/AddToCollectionDialog.test.tsx`,
  `useAddToCollection.test.tsx`, `App.test.tsx` (#1415) — grouping, filter,
  synchronized cap (per image count), in-flight locking, create path;
  append-not-replace `PUT` body with current `version`, no-op / full / error
  results; viewer button per role and flag, canvas-edit disabling,
  desaturation, success / info / error snackbars and **View collection**
  navigation.
- `frontend/tests/components/SearchModal.test.tsx`,
  `useAddToCollection.test.tsx`, `App.test.tsx` (#1418, #1567) — collection results
  on name/description, Collections chip field scoping, `?collection={id}`
  navigation, collections visible under `suppressExtendedResults`, picker-only
  select layer (`initialSelectMode` + handler required — normal search never
  shows it), image and category-subtree checkboxes, pin/direct provenance
  under overlap, Select-all coverage, result-order payload, Clear/close reset,
  footer Cancel/Add layout, `useVisibleCollections` keeping
  non-editable rows, dialog plumbing with the multi-selected ids.
- `frontend/tests/components/CollectionOwnersDialog.test.tsx`,
  `CollectionsPage.test.tsx`, `CollectionCard.test.tsx`,
  `useCollectionsData.test.ts`, `api.test.ts`, `App.test.tsx` (#1419, #1531) —
  user-owner autocomplete + chip removal, program select narrowing for
  instructors, program-select disabling the user picker, orphan-guard and
  403/409/422 inline errors; `canTransfer` affordances on cards and the
  detail header, plural "Managed by …" / `No owner` descriptions,
  restricted scope chips, admin orphan reassignment; the `saveOwners` /
  `transfer` hooks' version resolution (open detail vs fetched),
  mutation-queue serialization behind a reorder, filtered-list removal, and
  error propagation; and the `PUT /owners` + `POST /transfer` request bodies.

## Collection slots (#1770, backend)

With `MARKERS_ENABLED=true`, every member response retains its ImageOut fields
and additionally carries `slot: {id, viewport_state, thumb, label}`. Repeated
image IDs represent distinct ordered slots. Covers remain image-based; graph
and reverse-lookup Collection references are deduplicated. Student image
visibility filters slots before thumbnail token issuance; `member_count` is
the visible slot count. The frontend slot-identity follow-up is #1774.

POST and PUT `/api/collections/{id}/images` accept `image_ids` followed by
`slots: [{id?, image_id, marker_id?, viewport_state?, label?}]`, then optional
`source_board_id` seeds and `marker_ids` in supplied order.
Board seeds follow member order.
An existing slot ID must belong to this collection and match its image. Omitted
metadata survives; explicit null clears it. Legacy IDs reuse the first unused
matching slot. Invisible existing members survive replacement as before.

The caller must see the source Board; inaccessible Board members are skipped.
Explicit inaccessible Markers return 404. Seeding snapshots geometry, title,
and an independent JPEG; it never changes or retains a link to the Marker.
Student Sequence limits count slots and distinguish additions by slot identity.
Synchronized creation from `marker_ids` or `source_board_id` requires 2–4 slots. Plain `slots` and legacy `image_ids`
payloads retain the 0–4 member bounds on create and update, including the
empty/single-member editing, removal, and undo workflows. Source-based updates
also allow 0–4 slots; the two-slot minimum applies only to seeded creation.

PUT `/api/collections/{id}/viewport` also accepts
`{version, slot_viewports: {"<slot_id>": {x,y,zoom,rotation?}|null}}` under the
existing edit permission and OCC. Coordinates must be finite numbers and zoom
positive. The legacy `viewport_state` dictionary is replaced only when supplied.
Slot edits do not mutate Markers. Removed slots/Collections/Images clean up
their snapshots after commit. Image replacement retains slots and labels but
clears their geometry and thumbnail, and invalidates the Collection version.

With the feature disabled, slot request fields and duplicate image IDs are
rejected and responses omit `slot`. Admin exports include ordered `slots`
alongside `image_ids` regardless of the feature flag; imports prefer slots,
otherwise accept legacy IDs, including duplicates. Admin backup and restore
are lossless even while user-facing slot workflows are disabled.

Slot creation and membership replacement take the filed destination's tile
scope before image row locks, matching tile reorder's scope-first protocol.
The image locks protect copied geometry against concurrent source replacement.
Membership replacement only locks the scope revision: it does not advance the
tile-order revision, because adding or reordering slots does not move the
Collection's Browse tile. Creating a filed Collection still advances it.

Source replacement locks every containing Collection before refreshing and
clearing all of that image's slots, including initially blank slots. Every
affected Collection version advances, so a viewport write with a pre-replacement
version conflicts instead of restoring geometry for the old source. Thumbnails
are collected again after locking so racing snapshots are removed after commit.

## Board-based curation and multi-slot viewers (#1774)

With `features.markers`, a Board header can create a Sequence
Collection using the existing collection form. Select mode offers Sequence
create/add for any non-empty selection and Synchronized create/add for 2–4
Markers. Existing collection destinations use the normal Add to Collection
dialog. Creating opens the new collection; adding keeps the Board open.

The Manage dialog stages **Add from Board**,
alongside its existing image-search staging. Reorders, selection and concurrent
membership merging identify saved slots independently. Draft additions have
temporary negative keys and do not allocate persisted slots until Done. Save
retains existing slot ids; cancelling discards all staged additions.
Whole-image search picks deduplicate by their source image id, including picks
already staged in the draft. Board/Marker picks may intentionally add further
slots for that same image. If a co-owner saves a staged whole-image pick's
image into the collection mid-edit (e.g. moves it in), the member merge swaps
the pick for the saved whole-image slot in place, so **Done** can't save the
image twice; staged Board views and saved views of that image stay distinct.

Sequence filmstrips display slot crops without visible text underneath and open
the copied viewport, even when consecutive steps use the same slide. Thumbnail
buttons keep `Go to {slot label or image name}` accessible names; the active slot
label still appears in the caption below the main viewport. Share links include
`?collection=7&item=100&slot=11`: `slot` selects the saved view and `item`
remains the real-image fallback. Image APIs always receive the real image id.

Synchronized panes register, link, unlink and restore by slot identity. Their
initial positions prefer slot snapshots, then the legacy image-keyed defaults.
Set as default view sends separate `slot_viewports` and legacy
`viewport_state` dictionaries; it never writes to the source Markers.
Slot crop renewal fetches the containing Collection to obtain a fresh
authorized thumbnail token. Covers remain image-based, with one picker row per
source image.

Uncommitted Board picks renew their source Marker thumbnail until Done
allocates a persisted slot. Renewal only reads the source; it never edits it.

When the feature is disabled, the new controls are absent and writes retain the
legacy `image_ids` and image-keyed viewport payloads. Server permissions,
visibility, capacity checks and optimistic concurrency remain authoritative.

### Search saved views into the Manage draft (#1775)

With the Markers flag enabled, Manage Collection's search picker also offers
Boards and Markers. A saved-view result stages one Marker or the Board's visible
views (displayed Board member order), without navigating away
or saving the Collection. Source images are fetched through the authorized image
endpoint, and each view becomes an independently keyed temporary slot. Empty Boards
and failed requests leave the picker open with an error. Ordinary whole-image picks
still deduplicate by real image ID; saved views intentionally permit repeated images.

Admin DB exports keep Collection slot metadata even with the flag disabled.
Pair the DB archive with a filesystem archive to retain the independent slot JPEGs;
restoring and rebuilding DZI tiles does not replace those snapshots.

### Membership write responses

Creation and membership replacement reload the complete member/image graph after
committing slot snapshots. Responses must not rely on images retained in an async
session's identity map. Fresh-request-session regressions cover Board/Marker
seeding, direct slots and image IDs, including replacement and append flows.
Create and add dialogs surface short, non-HTML backend error details when present;
otherwise they show a retry-oriented fallback, without closing the failed draft.
