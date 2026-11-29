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

| Derived level | Stored                     | Meaning                                               |
| ------------- | -------------------------- | ----------------------------------------------------- |
| `private`     | `visibility='private'`     | Owners (and program-instructor owners) only           |
| `hidden`      | `hidden=true`, non-private | Staff view; owners keep access; students never see it |
| `restricted`  | `visibility='restricted'`  | Students passing **both** program and group gates     |
| `public`      | `visibility='public'`      | Everyone                                              |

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

¹ **`ACCESS_LEVELS_ENABLED` gates only one thing today:** a curator
setting a **collection** to `private` gets **403** while the flag is off.
Boards accept `private` from every role, as before, and students/staff are
unaffected — their own items are Private by design. Later issues of the
epic put the rest of the rollout behind the flag.

Omitted `visibility` on collection create keeps the schema default
`private` — **except** a curator's collection is created Hidden
(`visibility='public'`, `hidden=true`): curators file what they publish,
and an unfiled Hidden item stays out of every student's way until a
curator finishes it. A curator-created Private collection stays unfiled —
the curators-must-file rule does not apply to a level that never enters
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
`Features.accessLevels`). In this issue the flag gates only the
curator-to-Private collection rule above; the epic's remaining issues
extend what it covers, enable it in the `latest` overlay, and remove it in
the closing issue.

## Where this lives

| Concern                                          | Files                                                                                                                                                                                                                      |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Derived level, sort ladder, §12/§6 SQL           | `backend/app/access_levels.py`                                                                                                                                                                                             |
| Collection write rules + list filters            | `backend/app/routers/collections.py`                                                                                                                                                                                       |
| Board write rules + list filters                 | `backend/app/routers/boards.py`, `backend/app/board_views.py`                                                                                                                                                              |
| View + capability predicates                     | `backend/app/authz.py` (`can_view_collection`, `can_view_board`, `can_hide_collection`, `can_hide_board`)                                                                                                                  |
| Program/group delete demote                      | `backend/app/routers/programs.py`, `backend/app/routers/groups.py` (`demote_emptied_restricted`)                                                                                                                           |
| Tree ETag viewer fragment                        | `backend/app/routers/categories.py` (`_viewer_etag_fragment`)                                                                                                                                                              |
| Flag                                             | `backend/app/database.py`, `backend/app/main.py` (`/api/features`), `charts/backend`, `docker-compose.yml`                                                                                                                 |
| Schema (fields, CHECKs, conversion)              | `backend/app/models.py`, migration `0051_access_levels`                                                                                                                                                                    |
| Frontend level model + unified UI (#1979, #1982) | `frontend/src/accessLevel.ts` (derive + labels), `frontend/src/components/AccessLevelField.tsx` ("Visible to" ladder), `AccessCue.tsx` (cue), `ShowItemConfirmDialog.tsx` (show confirmation naming the restored audience) |

## Tests

`backend/tests/test_authz.py` (view backstop), `test_board_authz.py`
(role × visibility matrices), `test_router_collections.py` +
`test_router_collections_db.py` (level rules, filing rejections, bulk,
filters/sorts, demote), `test_board_writes.py` (Board level rules,
hide/show, lock), `test_board_reads.py` (filters/sorts), `test_categories.py`
(per-user ETag), `test_router_programs.py` / `test_router_groups.py`
(deletion demote), `test_database.py` / `test_main.py` (flag default,
env parsing, `/api/features`), `test_migration_access_levels.py` (§12).
