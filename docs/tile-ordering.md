# Atomic, revisioned tile ordering

Browse and Manage Categories present one combined visual order of child
categories, collections, and images per scope (the root, or a single
parent category). Issue #978 (epic #975) introduced a single atomic,
revisioned ordering contract so a reorder can never partially persist and
stale writers get an explicit conflict; issue #1528 (epic #1525) made
collections first-class scope members alongside categories and images.

Under the A1 placement model (#1583), collections are members only of their
filed category scope. The root scope contains categories and images only;
unfiled collections (`category_id IS NULL`) are not Browse tiles or
tile-order members. A collection intended for root-level featuring belongs
in a root category such as **Featured**.

Collection homes (epic #2091): a homed image is never a tile-order member —
its order is its home collection's member order, managed in the collection.
The root scope's image arm is `category_id IS NULL AND
home_collection_id IS NULL` (matching `list_images`), and category scopes
match on `category_id` alone (a homed image always has `category_id NULL`
per `ck_images_single_home`, so it can never appear in one). A reorder
submitted with a homed image is rejected exactly like an unknown id
(`Images not in scope`).

## Data model

- `tile_order_revisions` (`backend/app/models.py::TileOrderRevision`,
  migration `0018_tile_order_revisions`): one row per scope.
  - `scope_key`: the parent category ID, or `0` for the root scope
    (category IDs are serial and start at 1).
  - `revision`: monotonically increasing ordering revision, starting at 1.
    Rows are created lazily on the first write (or by normalization).
- `categories.sort_order` / `collections.sort_order` /
  `images.sort_order` keep holding positions; after a tile-order write
  they are contiguous (`0..n-1`) across the combined scope. In the root
  scope, only categories and images participate.

## Canonical ordering rule

Reads, writes, and normalization all share one deterministic tie-breaker
(`backend/app/tile_order.py::canonical_sort_key`):

```text
sort_order, item_type_priority (category=0, collection=1, image=2), item_id
```

Labels and file names are never used as persistence tie-breakers.

## API

Both endpoints require the `instructor` role (or `admin`).

`GET /api/tile-order` for the root (omitted `parent_category_id`) returns
categories and images only. A category scope also includes collections filed
in that category. Submitting an unfiled collection in a root `PUT` is
rejected with HTTP 400 and `Collections not in scope`.

### `GET /api/tile-order?parent_category_id=<id|omitted>`

Returns the scope's authoritative order and current revision (revision `1`
if the scope has never been written). `sort_order` in responses is always
the contiguous canonical position (`0..n-1`), even if the stored values
still contain duplicates or gaps from before normalization:

```json
{
  "scope": { "parent_category_id": 123 },
  "revision": 17,
  "browse_revision": 42,
  "items": [
    { "type": "category", "id": 41, "sort_order": 0 },
    { "type": "collection", "id": 12, "sort_order": 1 },
    { "type": "image", "id": 901, "sort_order": 2 }
  ]
}
```

The response carries `Cache-Control: no-store, no-cache, must-revalidate`,
`Pragma: no-cache`, and `X-Browse-Revision` headers, and the frontend's
`getTileOrder` request uses `cache: 'no-store'`. The `browse_revision` field
and header expose the current global browse revision so callers can decide
whether a full category-tree reload is needed. Because `GET /api/tile-order`
seeds the `expected_revision` CAS token for the following `PUT`, a stale
cached response would cause false `409` conflicts and silent persistence
failures on subsequent drags.

### `PUT /api/tile-order`

```json
{
  "scope": { "parent_category_id": 123 },
  "expected_revision": 17,
  "operation_id": "uuid",
  "items": [
    { "type": "category", "id": 41 },
    { "type": "image", "id": 901 },
    { "type": "image", "id": 902 }
  ]
}
```

For the root scope, `parent_category_id` is `null`. The response has the
same shape as `GET`, with the incremented revision and the authoritative
positions.

Within **one database transaction** the endpoint:

1. locks the scope's revision row (`INSERT … ON CONFLICT DO NOTHING` +
   `SELECT … FOR UPDATE`), serializing concurrent writers per scope;
2. loads the scope's member IDs with set-based queries (categories and
   images at root; collections are queried only for a category scope);
3. rejects duplicated, foreign-scope, or missing IDs (HTTP 400) — the
   submitted items must be exactly the scope's members. A 400 can also mean
   scope membership changed underneath the client (a tile was moved in or
   out). Moves through the category/image update endpoints — and
   `POST /api/collections/{id}/move` (#1527) — bump the
   revision of both the source and destination scopes, so a client holding
   a pre-move revision gets a 409; other membership changes (create,
   delete) do not bump the revision and are caught only by this
   exact-membership check. Clients should therefore treat 400 like 409 and
   refresh via `GET /api/tile-order`;

   When `COLLECTIONS_ENABLED` is off, collections are not scope members:
   GET omits them and a submitted `collection` ref reads as foreign (400),
   so flag-off deployments with existing collection data can neither leak
   collection tiles nor deadlock a reorder on invisible members;

4. compares `expected_revision` with the current revision and returns
   HTTP 409 with the current revision and authoritative order for stale
   requests;
5. rewrites positions with **one set-based `UPDATE … FROM (VALUES …)` per
   entity type** (statement count is constant regardless of item count);
6. increments the scope revision and the global `browse_state.revision`
   (so the category-tree endpoint can `304` short-circuit unchanged trees)
   and commits.

Any failure rolls back all entity types — partial persistence is
impossible. Two writers holding the same revision can never both succeed.

Reordering never rewrites membership: `parent_id` / `category_id` are
untouched. Moving a tile into another category stays on the existing
category/image endpoints, preserving the projected-index drop behaviour
from PR #631 (this contract changes persistence only).

### Legacy endpoints (removed)

`PUT /api/categories/reorder` and `PUT /api/images/reorder` existed during
the staged frontend migration (#979–#982) but persisted through separate
transactions and row-by-row updates. As of #982 no frontend caller used
them for ordering — Browse and Manage Categories both persist through the
shared coordinator and `PUT /api/tile-order` — so #998 removed the
endpoints, their request schemas, the `reorderCategories`/`reorderImages`
API wrappers, and the non-coordinator fallback path in `SortableTileGrid`
(the `tileOrdering` prop is now required). `PUT /api/tile-order` is the
only ordering write path.

## Telemetry

The endpoint participates in the reorder observability contract
(`docs/reorder-telemetry.md`): `tile.reorder` spans, `reorder.persisted`
structured logs, and `hriv_reorder_*` metrics with `entity="tile"`.
The correlation ID travels in the request body (`operation_id`); the
`X-Reorder-Operation-Id` header used by the removed legacy endpoints is no
longer sent.

## Ordering normalization

An administrative repair routine walks every root/category scope, resolves
duplicate positions with the canonical tie-breaker, rewrites positions into
a contiguous sequence, and initializes each scope's revision row:

```bash
cd backend
DATABASE_URL=postgresql+asyncpg://hriv:hriv@localhost:5432/hriv \
  poetry run python -m app.tile_order
```

Normalization is deterministic: running it twice yields the same order.

Normalization runs as ONE transaction and locks every scope's revision row
until it commits, so concurrent ordering writes (`PUT /api/tile-order`)
block for the duration of the run. This is
intentional — it is an operator-invoked repair tool and a single transaction
guarantees an all-or-nothing repair — but schedule it outside peak editing
hours on large libraries.

## Frontend reorder coordinator (#979)

Browse persists ordering through a navigation-safe coordinator owned above
the grid (`frontend/src/tileOrdering.ts`, bound to React via
`useTileOrdering`). The coordinator is a module-level singleton, so pending
saves and unsaved order survive SPA navigation and grid unmount/remount.

Per scope (root or one parent category) it tracks an explicit state machine:
`idle → dirty → saving → saved`, with `dirty-while-saving` when a drop lands
during an active save, plus `conflict` (409) and `error` (retryable failure).
The grid applies every accepted drag locally and reports the full new order;
it never calls persistence APIs directly and never discards a drop. While a
save is in flight, newer snapshots replace each other (coalescing) and only
the newest is submitted after the active request settles — never one request
per drop.

On success the coordinator stores the returned revision and applies the
authoritative order directly; the app then refreshes shared category/image
data (via `onCommitted`) so other surfaces see the saved order. If newer
local changes accumulated it immediately saves again and does not show "saved". On
failure the newest local intent is retained and retryable. On 409 the
authoritative order from the conflict body is offered to the user ("Order
changed elsewhere" → Refresh); a 400 membership rejection is treated the
same way, with the authoritative order fetched via `GET /api/tile-order`
(membership changes do not bump the revision).

Because not every submitting surface models every member type yet (a grid
may not render collection tiles, and the manage-categories dialog works
from its own data), the coordinator tracks each scope's latest
authoritative member list — captured from every GET/409/PUT response — and
merges it into each submission via `mergeOrderPreservingPositions`
(#1528): members the caller submitted keep the local order, members only
the server knows keep their authoritative slots, and departed members drop
out. A membership 400 additionally triggers one automatic
fetch-merge-retry per save so drift the caller cannot see (e.g. a
collection filed mid-session) self-heals rather than surfacing an
unresolvable conflict. The retry is deliberately narrow: it runs only
when the recovered member list shows pure membership drift (the relative
order of continuing members is unchanged — membership moves bump the
scope revision just like reorders, so the CAS token alone cannot
distinguish the two) and the dragged tile still exists; a concurrent
committed reorder or a deleted dragged tile falls through to the normal
conflict flow, as does a second 400. A `beforeunload` guard warns when unsaved
order remains. Stale grid instances are fenced by a per-scope generation
counter (`claimGeneration`), so callbacks from an unmounted grid cannot
overwrite a remounted one.

Cached per-scope state is bounded in lifetime: after each authoritative
background refresh, `releaseCleanScopes` drops the cached display order and
revision of every scope with no local intent so order changes made elsewhere
(another client, or another surface) become visible, and `reset` clears all
coordinator state on logout/user switch so cached orders, revisions, and
unsaved-change flags never leak to the next user on a shared browser.

The compact save-state readout is `ReorderStatusIndicator`
(`Saving order…`, `Order saved`, `Order changed elsewhere`,
`Could not save order — Retry`). It is rendered inside a bottom-right `Snackbar`
(`ReorderSnackbar`) that stacks above the processing/upload snackbars shown by
`App.tsx` using the same 88 px spacing. The internal `dirty` status is transient —
`reportOrder` flushes it into `saving` in the same synchronous step — so it
renders as `Saving order…` rather than a separate unsaved readout.
Coordinator transitions emit the reorder
diagnostic events (`queued`, `coalesced`, `submitted`, `committed`,
`conflicted`, `failed`) from `docs/reorder-telemetry.md`.

## Manage Categories migration (#982)

The Manage Categories dialog shares the same ordering contract as Browse —
there is no second independent ordering implementation:

- A drop in the dialog's tree is decomposed into **parent moves** and
  **per-scope orders** (`diffParentMoves` / `interleavedTileOrders` in
  `manageCategoriesDialogUtils.ts`). Move-vs-reorder stays distinct: parent
  changes persist first through the versioned `PATCH /api/categories/{id}`
  (the same validated move path as Browse, including self/descendant cycle
  rejection), then the full interleaved category+collection+image order of
  every changed scope is reported to the shared `tileOrderingCoordinator`, which
  persists each scope atomically via `PUT /api/tile-order` with CAS
  revisions. Because the parent-move PATCH bumps the tile-order revision of
  both affected scopes server-side, the coordinator's cached revision for
  those scopes is invalidated first (`invalidateRevision`) so the follow-up
  order writes re-seed via GET instead of falsely 409ing against a stale
  token. Entity PATCHes bump revisions only when `parent_id` /
  `category_id` / `sort_order` actually change value — edit dialogs echo
  the current values back on every save, and bumping on presence alone
  would 409 clients whose cached revision is still accurate. When the coordinator already holds a newer (pending/unsaved)
  order for a scope, that order is used as the interleaving template, so a
  category-only reorder never reverts a pending image reorder for the same
  scope; scopes left with no members are skipped.
- The dialog renders sibling order from the coordinator's per-scope display
  orders (`reorderFlatOptions`), so pending/unsaved order is shown
  optimistically instead of snapping back to the last-loaded `sort_order`
  while a save is in flight — the same navigation-safe behaviour as the
  Browse grid.
- The same `ReorderStatusIndicator` save states (unsaved, saving, saved,
  conflict with Refresh / Keep my order, error with Retry) are shown in a
  bottom-right `Snackbar` coordinated with the processing/upload snackbars;
  when a cross-parent move touches two scopes, the indicator surfaces whichever
  scope most urgently needs attention (conflict/error first).
- Because Browse and Manage write through one contract, ordering is
  consistent across both interfaces after navigation and reload: whichever
  interface wrote last owns the scope revision, and stale writers get an
  explicit 409.
- Atomicity is per scope: a cross-parent move issues one entity PATCH plus
  one `PUT /api/tile-order` per affected scope (source and destination),
  so one scope's write can commit while the other 409s. The conflicted
  scope surfaces its usual Refresh / Keep-my-order recovery; the committed
  scope stays committed.

## Stale-refresh prevention and conflict recovery (#980)

Category-tree and uncategorized-image reads in `useBrowseData` use
latest-request-wins sequencing: every read (foreground or background) claims
a generation, and only the newest read may commit state, so a slow older
response can never overwrite data from a newer one regardless of completion
order. Foreground reads and authoritative refreshes
(`refreshCategories`/`refreshUncategorizedImages`) also abort the previous
read for the same data via `AbortController`; aborted requests are treated
as expected control flow (no error state, no console noise).

`GET /api/tile-order` is similarly protected: the backend sets
`Cache-Control: no-store, no-cache, must-revalidate` and `Pragma: no-cache`,
and the frontend calls it with `cache: 'no-store'`. This prevents a stale
revision from seeding `expected_revision` after `releaseCleanScopes` drops
the in-memory CAS token (issue #1083 / epic #975).

Background polling is paused for reads while the tile-ordering coordinator
reports unsaved work: the poll callback in `useBrowseData` returns early
(`useBackgroundRefresh` itself keeps ticking and is coordinator-unaware)
whenever `tileOrderingCoordinator.hasUnsavedChanges()` is true (dirty,
saving, queued, conflicted, or awaiting retry), so a polling response can
never replace a local pending order. Polling resumes automatically on the
next tick once the coordinator is clean.

Conflict recovery is explicit, never last-write-wins: on 409 the indicator
offers both **Refresh** (adopt the server's authoritative order via
`acceptServerOrder`) and **Keep my order** (`reapplyLocalOrder`, which
resubmits the newest local intent against the authoritative revision from
the conflict body). Inside the coordinator, the membership-drift (400)
conflict path re-fetches only the affected scope via `GET /api/tile-order`;
the UI-level **Refresh** action itself reloads the full category tree and
uncategorized images (`handleReorderComplete` in `App.tsx`) so everything the
user sees is consistent after adopting the server's order.

## Tests

`frontend/tests/tileOrdering.test.ts` covers the coordinator state machine
(queueing, coalescing, retry, conflict adoption and reapply, revision
seeding, the 20-rapid-reorder scenario);
`frontend/tests/components/SortableTileGridCoordinator.test.tsx` covers the
grid's coordinator mode; `frontend/tests/useBrowseData.test.ts` covers
latest-request-wins sequencing, abort handling, and polling pause/resume
during pending reorders.

`backend/tests/test_tile_order.py` covers the canonical rule and validation
(unit) plus PostgreSQL integration tests (atomic commit, rollback of all
entity types, collection membership under `COLLECTIONS_ENABLED` on/off,
400 validation, 409 conflicts, compare-and-set exclusivity,
membership preservation, bounded statement counts on the 600+ image fixture
gallery, and deterministic normalization). Set
`REORDER_FIXTURE_DATABASE_URL` to a migrated PostgreSQL database to run the
integration layer (CI provides one).
