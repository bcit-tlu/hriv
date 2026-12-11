# Access levels

The unified access model for collections and Boards (epic
[#1975](https://github.com/bcit-tlu/hriv/issues/1975)): one vocabulary
— **Private, Hidden, Restricted, Public** — for who may see an item, stored
as two fields and derived into one level. Categories keep their own
program/group/hidden-subtree model (see
[Category visibility & program restriction](category-visibility-and-programs.md));
this page owns the item-level model, its write rules, and the
`ACCESS_LEVELS_ENABLED` rollout flag.

## Stored fields and the derived level

Every collection and Board stores:

- **`visibility`** — the _audience_: `private | restricted | public` (CHECK).
- **`hidden`** — a flag _over_ that audience meaning "staff only, never
  students".

The read-only **`access_level`** flattens the pair for API responses
(`access_levels.access_level`): `private` when `visibility='private'`,
else `hidden` when the flag is set, else the `visibility` value. Both
`CollectionSummaryOut` and `BoardSummaryOut` serialize `visibility`,
`hidden` and `access_level`; filters and the ETag work off the stored
fields.

| Derived level | Stored                     | Meaning                                                         |
| ------------- | -------------------------- | --------------------------------------------------------------- |
| `private`     | `visibility='private'`     | Owners only (flag on: user owners only — see Owners-only below) |
| `hidden`      | `hidden=true`, non-private | Staff view; owners keep access; students never see it           |
| `restricted`  | `visibility='restricted'`  | Students passing **both** program and group gates               |
| `public`      | `visibility='public'`      | Everyone                                                        |

**Owners-only Private (`ACCESS_LEVELS_ENABLED`).** With the flag on,
`can_view_collection`/`can_view_board` short-circuit on
`visibility='private'`: an item is visible to its **user owners** — sole
or co-owners — and nobody else, for every role. Admins get 404 like any
non-owner unless they pass the explicit opt-in below, and
_program_ ownership never grants Private access — a program-owned
Private item is unreachable even for that program's instructors. The
gate sits inside the shared viewer contexts, so it covers the list,
detail, graph, owner-facet, Browse-embed, image-membership, orphaned,
and every write surface uniformly; a non-owner's Private row answers 404
like a missing one. With the flag off, Private keeps the legacy
"non-students see all" behaviour below.

**Admin view-all opt-in (`admin_access=true`).** Every collection, Board
and Marker read/write endpoint accepts an `admin_access` boolean query
parameter, as do the two image-collection membership surfaces
(`GET /api/images/{id}/collections` and `GET /api/images/collections-map`)
(#1984). It resolves through the `admin_access_opt_in`
dependency in `backend/app/auth.py`: any caller passing true while
`ACCESS_LEVELS_ENABLED` is off gets **404** (like any absent feature), a
non-admin passing true with the flag on gets **403**, and only an admin with
`admin_access=true` is admitted to Private items they do not own — on
that request only. False/omitted does not elevate or require the flag.
Once the item is visible the usual admin authority
applies on the write surface (edit, level change, owners, transfer,
delete). The opt-in is part of the `GET /api/collections` list-ETag
fingerprint, so an admin's opted-in list never shares a cached response
with the default one; Board/Marker conditional reads fingerprint the
raw query string already. `GET /api/boards` also gained the
collections-style owner facets — `owner_user_id`, `owner_program_id`
and `orphaned` (admin-only) — in the same change.

**Frontend opt-in (#1985).** With `accessLevels` on, an admin sees an
"Admin view" toggle in the Collections and
Boards & Markers filter bars; other roles never see it and the toggle
state is session-only (never persisted). Switching it on puts
`admin_access=true` on the list fetches; follow-up requests on rows that
are themselves elevated (Private and not owned by the admin, via
`collectionNeedsAdminAccess` / `boardNeedsAdminAccess` in
`collectionUtils.ts`/`boardUtils.ts`) carry the flag even with the
toggle off, so an opened item stays readable after toggling back. An
opened elevated item shows an info banner ("only its owners can see
it"). Pickers stay isolated — the save-to-board destination list, the
collection member picker's `useBoardsData`, and the image-viewer marker
surfaces never emit the flag and never receive elevated rows.

The Boards toggle survives page remounts/Browser Back via the in-memory,
per-user `viewAllSession.ts` slot; `AuthContext` clears it on logout, session
expiry and account switching. It is not saved in browser storage. Collection
filters are also in-memory and scoped to the signed-in user. Elevated Board
and Marker sources carry their access context when seeding a collection;
this does not elevate the destination picker.

Two CHECK constraints hold the model (migration `0051_access_levels`):
`ck_*_private_not_hidden` — a private item is never `hidden` — and
`ck_collections_private_unfiled` — a private collection is never filed in
Browse (`category_id IS NULL`; Boards never file). The §12 data conversion
that mapped legacy rows lives in
[`backend/app/access_levels.py`](../backend/app/access_levels.py) and is
replayed on pre-change archive imports (see
[Admin import/export](admin-import-export.md)).

## Who can choose which level

Write authority is per-level, on every path that sets the level
(`POST`/`PATCH` on collections and Boards, and for collections the bulk
refile path):

| Level        | admin / instructor   | student / staff |
| ------------ | -------------------- | --------------- |
| `private`    | yes, with the flag¹  | yes             |
| `hidden`     | yes (`can_hide_*`)   | no              |
| `restricted` | yes (needs a target) | no              |
| `public`     | yes                  | yes             |

¹ **`ACCESS_LEVELS_ENABLED` gates two things today:** a curator setting a
**collection** to `private` gets **403** while the flag is off, and —
since this issue — the owners-only Private read gate above. Boards
accept `private` from every role, as before, and students/staff are
unaffected by the write gate — their own items are Private by design.
Later issues of the epic put the rest of the rollout behind the flag.

The owners-only rollout also guards writes against stranding a Private item:
with the flag on, changing a program-only item to Private, removing its last
user owner, or transferring a Private item to a program returns **422**.
Collections return `detail.code = 'private_no_owners'` for the flagged
Private guard; owner replacement with no owning program hits the general
orphan guard first and returns a plain-string 422. Boards return an
explanatory string. Choose a non-Private level before a program transfer.
See the ownership APIs in [Collections](collections.md) and
[Markers and Boards](markers-and-boards.md). Existing program-only Private
rows remain unreadable by default under the flag; admins can recover them
using the explicit opt-in.

The create dialog defaults the audience to **Private** for every role —
a wider audience is a deliberate pick — except a curator while the flag
is off, whose create still opens Hidden. Omitted `visibility` on an API
collection create keeps the schema default `private` — **except** a
curator's collection is created Hidden (`visibility='public'`,
`hidden=true`): curators file what they publish, and an unfiled Hidden
item stays out of every student's way until a curator finishes it. A
curator-created Private collection stays unfiled — the
curators-must-file rule does not apply to a level that never enters
Browse.

Hide authority is curatorial-global — `can_hide_collection` /
`can_hide_board` is `True` for any admin or instructor, regardless of
ownership — and serializes as `permissions.can_hide` in responses. A PATCH
that sets **only** `hidden` is a carve-out from the normal edit gates: it
needs hide authority, not edit authority, so a curator can hide an item
they cannot edit. Supplying `hidden` at all without that authority is
**403**, even as a no-op.

**A curator's hide locks the level.** While an item is `hidden`, callers
without hide authority get **403** on any scope field (`visibility`,
`program_ids`, `group_ids`) — a curator's hide cannot be unwound by an
owner, and the item's `permissions.can_change_scope` reports `false` for
them so clients do not offer (or resend) the locked fields. Content edits
(name, description, covers, members) and delete authority are unaffected;
the owner's view access is unaffected too (hiding never locks an owner out
of their own item). A curator's unhide releases the lock.

## Private is never hidden

A request that would leave an item both `private` and `hidden` is **422**
— hiding names the audience the hide keeps (`visibility='public'` or
`'restricted'`). Collections return a machine-readable detail
(`{"code": "private_hidden", "message": …}`); the CHECK constraints
backstop the invariant at the schema layer.

## Private is never in Browse

Browse tiles carry no per-viewer gate that could honour Private, so a
Private collection never has a `category_id`:

- `POST /api/collections` with `visibility='private'` + `category_id`
  → **422** `private_collection_filed`.
- `PATCH` setting `visibility='private'` on a filed collection → **422**
  `private_collection_filed` — the UI keys on `code` to explain that the
  collection must be unfiled first.
- `POST /api/collections/{id}/move` filing a Private collection → **422**
  `private_collection_filed` (checked before the version CAS).
- `PATCH /api/collections/bulk` with a `category_id` over Private rows →
  **422** `private_collection_filed`; `hidden=true` over Private rows →
  **422** `private_hidden` (details echo the offending `collection_ids`).

## Restricted needs a target

`restricted` with no `program_ids` and no `group_ids` would admit every
student — both gates treat an empty scope as unrestricted — so the level
requires at least one target:

- Create and PATCH that touch scope return **422** when the resulting
  scope would be empty (create on collections and Boards; PATCH on
  collections and Boards).
- **Program/group deletion demotes rather than opens.** Before
  `DELETE /api/programs/{id}` or `DELETE /api/groups/{id}` cascades scope
  rows away, `demote_emptied_restricted` (in
  `backend/app/access_levels.py`) flips any Restricted collection or Board
  whose _entire_ scope was the deleted row to Hidden
  (`visibility='public'`, `hidden=true`, `version` bumped) — it stays out
  of student view instead of becoming public-by-emptiness. The browse
  revision bumps alongside the delete. A Restricted item with surviving
  programs or groups is untouched (it loses a dimension of restriction,
  which may admit more students — the usual scope caveat).
- **Read backstop:** `can_view_collection`/`can_view_board` admit no
  student to a Restricted item whose stored scope is empty on both
  dimensions, so even a hand-edited row cannot leak.

## Collections as image homes (epic #2091)

A `sequence` collection can be an image's **home**
(`images.home_collection_id`; epic #2091). Access levels then decide image
access: a student may open a collection-homed image only when the home
collection's derived level admits them — the same read rules as the
collections surface (`can_view_collection`, plus the hidden-owner carve-out)
— and, when the collection is filed in a category, that category's chain
passes the dual gate too. Containers only narrow: filing a Public home into
a hidden or restricted-away category closes its images to the students that
category excludes. An unfiled (personal) home passes on its own level alone.

Consequences of the level rules, applied to homes:

- **Private never homes images** — consistent with Private being unfiled
  and owner-only; the write paths that create homes enforce this.
- **Hidden admits only owners** — a student who owns a Hidden collection
  still opens its homed images; every other student is denied.
- **Restricted needs a target** — the empty-scope backstop applies to
  homes too, and program/group deletion demotion keeps a demoted home's
  images out of student view.
- **Unfiling a holding collection lands Hidden** (#2096, epic decision 12) — the course → personal conversion keeps the homed images, and
  since Private can never hold images the narrowest enforceable personal
  level is Hidden. The hide is sticky in both directions: re-filing never
  auto-unhides, and filing never widens.
- The collections-feature availability check never gates image access —
  a home is where content lives, not the collections UI.

The single enforcement point is the shared helper triple in
`backend/app/visibility.py` — see
[Category visibility & program restriction → Collection homes](category-visibility-and-programs.md#collection-homes-epic-2091).

## List filters and sorts

`GET /api/collections` and `GET /api/boards` keep `visibility` on the
stored audience (`private | restricted | public`) and add a `hidden`
boolean filter on the stored flag (filters read stored fields, never the
derived level). `sort=visibility` orders by the derived level —
**Private, Hidden, Restricted, Public** — least to most visible
(`ACCESS_LEVEL_SORT_ORDER`).

## Marker source tags

Marker `source` tags (`mine` / `instructor` / `public`) read the derived
level, so a Marker on a Hidden Board is never tagged `public` — a Hidden
Board contributes nothing to the drawer.

With `ACCESS_LEVELS_ENABLED` the Marker read gate itself tightens (epic
#1975 §7): a Marker is visible only when its image is visible **and** the
caller owns it or sees ≥1 of its authoritative Boards — for every role, so a Marker
reachable only through another owner's Private Board is 404 for admins
too unless they use `admin_access=true`. An opted-in admin's drawer can
include source-less Markers with a Private Board link, but not source-less
Hidden/Restricted-only Markers. `board_ids` lists caller-visible authoritative
Boards; `pointer_board_ids` lists caller-visible saved pointers. Pointers never
grant access or contribute a `source` tag. The image Marker drawer omits
`public`-source rows for students unless they saved the visible Marker as a
pointer on a Board they user-own; otherwise it remains readable through its
visible authoritative Board.
On the write side, a Board membership
is replaceable only when the Board is _both_ visible and editable —
links on invisible Boards are retained like uneditable ones and count
toward the at-least-one-Board rule.

## Browse tree ETag

`GET /api/categories` embeds collections, and per-user items differ (a
student's own Private/unfiled rows), so
`_viewer_etag_fragment` in `routers/categories.py` hashes **the user id**
alongside role, programs, groups and the collections flag — two viewers
with identical scope never share a cached tree.

## Feature flag (`ACCESS_LEVELS_ENABLED`)

`Settings.access_levels_enabled` (env `ACCESS_LEVELS_ENABLED`, default
`false`) backs the epic's trunk-based rollout: the Helm value
`accessLevels.enabled` renders the env var on the API pod
(`charts/backend`), `docker-compose.yml` enables it for local development
(as for Markers), and `GET /api/features` exposes it as
`access_levels: bool` for the SPA (`useFeatures` →
`Features.accessLevels`). The flag now covers the curator-to-Private
collection write rule, the owners-only Private read gate, and the
`admin_access` opt-in; the epic's remaining issues extend what it
covers — enable it in the `latest` overlay, and remove it in the
closing issue.

## Frontend Visible to field (#1982, split in #2028)

`AccessLevelField` unifies category, collection and Board create/edit access
with an **audience-only** radio — Private / Public / Restricted, no Private
for categories. Restricted renders last so its program/group chips sit
directly beneath it. `hidden` is no longer a radio level: it rides a
`HideShowButton` in each dialog's header (the Edit Image convention — eye +
primary "Hide {Item}" ↔ greyscale eye-off "Show {Item}"), so the two stored
fields map to two controls. Audience and Restricted picks stay editable
while hidden — the flag only suppresses the item from students, so preparing
a restricted audience under Hidden is a real workflow. `private × hidden` is
unreachable by mutual exclusion (the Private radio greys while hidden; the
Hide button greys while Private is selected) with no auto-flip and no
reason captions; disabled radio labels render the distinguishable
`text.disabled` grey. Locked hidden states report as a disabled,
reason-labelled button ("Hidden by Category"), and callers without hide
authority on a hidden item get a disabled "Hidden" button.

Curators' collection Private option is flag-gated; a filed edit disables it,
and Private on create clears filing. Scope and hide authority remain
separate; the field does not replace backend enforcement. Admin Private
opt-in uses the separate filter-bar toggle described above, not the Visible
to field.

Direct collection/Board Show controls use `ShowItemConfirmDialog` to name the
restored audience; hide remains one-click, as do category/image shows.
Bulk Edit Collections writes Shown on Save without that confirmation;
changing the edit dialog's level also saves without a separate Show dialog. Lists expose
Hidden independently of Visibility; collection graph filtering dims
non-matches. See [Collections](collections.md),
[Markers and Boards](markers-and-boards.md) and TESTING case 11.

## Where this lives

| Concern                                          | Files                                                                                                                                                                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Derived level, sort ladder, §12/§6 SQL           | `backend/app/access_levels.py`                                                                                                                                                                                             |
| Collection write rules + list filters            | `backend/app/routers/collections.py`                                                                                                                                                                                       |
| Board write rules + list filters                 | `backend/app/routers/boards.py`, `backend/app/board_views.py`                                                                                                                                                              |
| View + capability predicates                     | `backend/app/authz.py` (`can_view_collection`, `can_view_board`, `can_hide_collection`, `can_hide_board`)                                                                                                                  |
| Admin opt-in dependency                          | `backend/app/auth.py` (`admin_access_opt_in`)                                                                                                                                                                              |
| Program/group delete demote                      | `backend/app/routers/programs.py`, `backend/app/routers/groups.py` (`demote_emptied_restricted`)                                                                                                                           |
| Tree ETag viewer fragment                        | `backend/app/routers/categories.py` (`_viewer_etag_fragment`)                                                                                                                                                              |
| Flag                                             | `backend/app/database.py`, `backend/app/main.py` (`/api/features`), `charts/backend`, `docker-compose.yml`                                                                                                                 |
| Schema (fields, CHECKs, conversion)              | `backend/app/models.py`, migration `0051_access_levels`                                                                                                                                                                    |
| Frontend level model + unified UI (#1979, #1982) | `frontend/src/accessLevel.ts` (derive + labels), `frontend/src/components/AccessLevelField.tsx` ("Visible to" ladder), `AccessCue.tsx` (cue), `ShowItemConfirmDialog.tsx` (show confirmation naming the restored audience) |

## Tests

`backend/tests/test_authz.py` (view backstop, flag-on owners-only
matrix), `test_board_authz.py` (role × visibility matrices, flag-on
Marker gate), `test_router_collections.py` +
`test_router_collections_db.py` (level rules, filing rejections, bulk,
filters/sorts, demote, flag-on Private surfaces + orphaned), `test_board_writes.py`
(Board level rules, hide/show, lock, flag-on write 404s and invisible-
link retention), `test_board_reads.py` (filters/sorts, flag-on drawer and
`board_ids`), `test_categories.py` (per-user ETag, flag-on embed gate),
`test_collection_slots.py` (flag-on Board/Marker seed 404s),
`test_router_programs.py` / `test_router_groups.py`
(deletion demote), `test_database.py` / `test_main.py` (flag default,
env parsing, `/api/features`), `test_migration_access_levels.py` (§12).
