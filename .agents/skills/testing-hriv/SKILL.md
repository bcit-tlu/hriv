---
name: testing-hriv
description: End-to-end testing guide for the HRIV app including local stack setup, seed data, auth, UI navigation, metadata operations, admin export/import, image upload, image replacement, drag-and-drop, tile sidecar routing, bulk import with ManagePage auto-refresh, and canvas annotation edit mode.
---

# Testing HRIV

End-to-end testing guide for the HRIV app: local stack bring-up, seed data, auth,
UI navigation, metadata operations, admin export/import, drag-and-drop, image upload,
and bulk import. For domain-specific flows see the sibling skills
`testing-image-processing` (tile pipeline / pyvips) and `testing-backup-service`
(disaster recovery).

## Quick Start

For Recently deleted UI and confirmation changes, use the
[manual recycle-bin checks](../../../docs/TESTING.md#recently-deleted-and-delete-confirmations-2109)
and [focused frontend suite](../../../docs/agent-test-matrix.md#changed-recently-deleted-or-delete-confirmations-2109).

Fast on-ramp; the `references/` files hold the detailed per-feature flows.

```bash
touch backend/.env             # docker-compose references it (create if missing)
docker compose up -d --build   # frontend :5173, backend :8000, db, redis, worker, seed
```

- **App:** http://localhost:5173 · **API:** http://localhost:8000 (wait ~10s for the db to seed).
- **Login:** any seed account (see [references/seed-data.md](references/seed-data.md)) with password `password`.
- **UI / drag-and-drop / upload scripting:** Chrome CDP is on `http://localhost:29229`
  (see [references/environment-tips.md](references/environment-tips.md)).

**Then load only the reference for what you changed:**

| Task                                                                                                                                                     | Reference                                                                                                               |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Seed accounts/data, API auth token                                                                                                                       | [references/seed-data.md](references/seed-data.md)                                                                      |
| UI navigation, tabs, modals, category/group/program management, in-app guide                                                                             | [references/ui-navigation.md](references/ui-navigation.md)                                                              |
| Browse grid: tiles, nesting, tile order, collection filing                                                                                               | [references/ui-navigation.md](references/ui-navigation.md) + [references/drag-and-drop.md](references/drag-and-drop.md) |
| Collections pages, manage table, viewers, filters, multi-owner/program transfer, orphaned-collection admin flow, Browse drawer and cover-picker fixtures | [references/collections.md](references/collections.md)                                                                  |
| OpenSeadragon viewer toolbar, magnification badge, canvas annotation edit mode (Fabric.js)                                                               | [references/viewer.md](references/viewer.md)                                                                            |
| Metadata operations (optimistic concurrency, `metadata_extra_merge`, injecting test data)                                                                | [references/metadata-ops.md](references/metadata-ops.md)                                                                |
| Drag-and-drop, tile reorder persistence, file drops, synthetic events                                                                                    | [references/drag-and-drop.md](references/drag-and-drop.md)                                                              |
| Admin export/import, archive contents                                                                                                                    | [references/admin-export-import.md](references/admin-export-import.md)                                                  |
| Image recycle-bin API: admin role, binning, restore and purge                                                                                            | [Recycle-bin test matrix](../../../docs/agent-test-matrix.md#changed-recycle-bin--image-deletion-epic-2084)             |
| Category deletion: impact counts, subtree image binning, and the `409 category_has_collections` blocker (#2119)                                          | [Category delete test matrix](../../../docs/agent-test-matrix.md#changed-category-deletion-or-its-impact-counts-2108)   |
| Image upload/processing, bulk import + ManagePage auto-refresh, image replacement                                                                        | [references/upload-processing.md](references/upload-processing.md)                                                      |
| Browser/CDP and local-stack tips, bind-mount revision checks, localhost throttling, nginx body size                                                      | [references/environment-tips.md](references/environment-tips.md)                                                        |

## Local Setup

For invite/change/force-change validation, load
[references/password-management.md](references/password-management.md). It
includes local backend-only compose startup, curl steps, the setup fragment,
OIDC fixtures and redaction requirements. No passwordless seed guest was added;
use a disposable account and leave documented seed credentials unchanged.

The stack is docker-compose based. Full compose file: `docker-compose.yml`
(plus `docker-compose.observability.yml` for the OTel/Prometheus/Tempo overlay).

```bash
touch backend/.env
docker compose up -d --build
```

- frontend: http://localhost:5173 (Vite dev server)
- backend: http://localhost:8000 (FastAPI)
- Postgres, Redis, arq worker, and the `seed`/`migrate` jobs run in compose.

### Troubleshooting: Frontend Docker Build Fails

If the frontend image build fails on `npm ci` (e.g. lockfile drift), recreate the
lockfile locally and rebuild:

```bash
rm -f frontend/package-lock.json
docker compose up -d --build frontend
```

### Rebuilding After Code Changes

Bind-mounts give hot-reload for most source edits. For Dockerfile / dependency / nginx
config changes, rebuild the specific service:

```bash
docker compose up -d --build frontend   # or backend, worker, etc.
```

## Object counting (epic #1661)

For image text changes (#1925), follow TESTING case 9d and the image-text
entry in `docs/agent-test-matrix.md`: exercise Description and Instructor note
on upload, single edit, bulk edit, replacement and import. Check blank-to-null,
500-character rejection and student `instructor_note: null` in API responses
including collection images. As staff, confirm read-only details access; as a
curator, confirm the note never enters captions, info drawers or Description
dialogs in any viewer. Use `--description` / `--instructor-note` for CLI uploads; `--note` fails.
For the deprecated live API alias (#2032), check `note`-only JSON create,
single/bulk update and multipart upload/replacement/bulk import writes set
`description`, never `instructor_note`. Image/source-image responses must echo
`note` from `description`. Check blank aliases clear update/replacement values
and explicit JSON null clears too. Sending both keys rejects with 422 for JSON;
supplying both nonempty multipart values rejects with 400. Archive import keeps
its existing fallback instead of the live API's mutual-exclusion rule.

Backend API, counting worker (#1665: classical cells + InstanSeg nuclei, built from the `counting-worker` Docker target) and the viewer UI
(Count objects pop-up, progress snackbar, report modal) are all available.
Start the dedicated worker via the `counting` compose profile:

```bash
docker compose --profile counting up -d --build
```

Then exercise the API with the synthetic student (whose Administration
program allows access to the local-tiled seed image), or an admin/instructor:

```bash
TOKEN=$(curl -s http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"synthetic.student@example.ca","password":"password"}' | jq -r .access_token)
curl -s -X POST http://localhost:8000/api/images/5/counts \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"mode":"cells","selection":{"x":10,"y":10,"width":200,"height":200}}'
# -> {"job_id": "...", "status": "queued", "queue_position": 0}
curl -s http://localhost:8000/api/counts/<job_id> -H "Authorization: Bearer $TOKEN"
curl -s -X DELETE http://localhost:8000/api/counts/<job_id> -H "Authorization: Bearer $TOKEN"
```

Until the worker's `arq:counting:health-check` key exists the POST answers
503 `counting_unavailable`. See docs/object-counting.md for the contract.
Image 5 is **Synthetic Monitoring Image** on a fresh compose seed; on an
existing database locate it by name because IDs can differ. This fixture
tests the workflow, not biological accuracy on smear/tissue images.

UI steps (frontend landed with #1667/#1668):

1. Log in as `admin@example.ca` / `password` and open image **5** (the only
   seeded image with local tiles).
2. Toolbar **selection** button → drag a rectangle. A **Count objects**
   button appears above its top-right corner.
3. Choose **Cells** or **Nuclei**. A progress snackbar shows the queue
   position; the report dialog opens on completion with outlines, an
   unnamed **Group n** legend and a total.
4. The report opens in adjust mode (#1746): click an outline to remove it
   (it disappears, #1977 — clicking the same spot adds a new outline), click
   a missed object or drag to add an outline, **Reset** returns to the
   original result (dropping drawn outlines too), **Done** leaves view-only. Close the
   report — outlines stay on the viewer. Reopen with **View results (N)**
   on the rectangle's button; **Cancel count** lives in its dropdown.
   Clear-all removes selections, outlines and results.
   For a multi-group result (#1996), use the **Show and add to** group chips:
   choose **Group n · count**, add an outline and verify it joins that group.
   Other groups dim and cannot be removed or drawn over. Remove the chosen
   group's last outline: its chip stays at zero and accepts new outlines.
   **All groups** restores nearest-size assignment; closing/reopening resets
   the choice, not the adjustments. A single-group result has no group chips.

## Devin Secrets Needed

None for local testing — seed users are created automatically.
Backup-service S3/Azure testing needs credentials; see `testing-backup-service`.

## Markers and Boards close-out checks

For favourites and pointers (#2070), use two users who can see the same
Marker. Via the API, star it as only one user and verify that their star
does not change the other user's projection or the Marker version. Save it
as a pointer on a Board that user owns, and verify visibility, member count
and cover still follow the authoritative Board when it is hidden and shown.
Remove the pointer without losing the star; re-add it and unstar to verify
cleanup. Use the [test matrix](../../../docs/agent-test-matrix.md#changed-marker-favourites-or-saved-board-pointers)
for co-owner, reorder, and orphan cases.

For star and pointer UI (#2073), follow the
[manual checks](../../../docs/TESTING.md#markers-and-boards-dark-launch):
star a read-only Marker, check the overview and virtual Favourites, and
exercise **Add to Board…** and drag-to-save. Run the
[Boards page tests](../../../docs/agent-test-matrix.md#changed-boards-page-1771)
for bulk selection, target gating and pointer Undo.

For viewer presentation (#2072), follow the
[manual viewer checks](../../../docs/TESTING.md#markers-and-boards-dark-launch)
in both the embedded panel and the legacy drawer. Use a Marker that appears
under two Boards (a visible saved pointer counts) for the label check, and
verify the starred filter is temporary while Board label preferences survive
reload. In a filtered list, check reorder and Undo affect the editable
displayed rows without moving the filtered-out rows.

For callouts (#2076), verify that a visible pin with labels on opens a
tethered card on click, hover/focus alone does not reveal it, and disabling
labels on either Board keeps the card closed. Check that the permitted
Edit pencil opens the docked editor, not a floating information card.

For Marker Playback (#2077), follow the
[full-page checks](../../../docs/TESTING.md#marker-playback-2069).
Test an empty queue, keyboard stepping, the 5.5s dwell after settling,
and Ink pausing while Laser leaves playback running.

For #2079, check the shared heading band and Public & Shared disclosure in
both themes, then exercise Saved-to links from all three editors without
losing a draft. Follow the [manual checks](../../../docs/TESTING.md#markers-and-boards-dark-launch).

For reorder (#2056), use an editable Board with at least two visible Markers
and an image with at least two editable Markers in the same group and source
tier. In the standalone Board dialog (opened from the viewer or AppBar),
drag a member by its card, reopen to verify the saved order, and try Undo
immediately after a save. Check that a read-only Board cannot reorder and
that the dialog does not offer Save-to-Board drop targets. In the Markers
list, drag by the left grip, verify persistence and Undo, and check that
read-only rows have no grip and that cross-group/source-tier drops do not
reorder those rows. Check that these two orderings and My Markers remain
independent. Use the [test matrix](../../../docs/agent-test-matrix.md#changed-boards-page-1771) for
automated coverage and the [drag contract](../../../docs/drag-and-drop.md)
for human feel-testing.

For collection/Board access presentation (#1979), use the shared `AccessCue`
stories and test-matrix targets: Private lock, Hidden eye-off, no Public cue,
and no Restricted cue beside scope chips (fallback otherwise). Check student
owner-only cues separately from backend visibility: an admitted non-owned
item may still appear without a cue. Verify the Collections table Scope sort
requests `sort=access_level`. Collection tiles retain the hidden eye-off by
the name instead of duplicating it in the metadata row.

For the unified Visible to field (#1982), check category/collection/Board
create and edit with `AccessLevelField` and `ShowItemConfirmDialog` stories
and the test-matrix targets. Categories have no Private; curators' collection
Private option depends on the flag and filing. Visible to offers only audiences
(Private/Restricted/Public); hiding uses the header `HideShowButton`. Hidden
retains Restricted picks and authorized curators can still edit them and the
audience. Check Private is disabled while hidden and Hide while Private, with
no automatic Private-to-Public conversion; audience changes keep hidden.
Check missing Restricted scope blocks save; filed Private keeps its filing
reason and a category-hidden collection reports a disabled **Hidden by Category**
header button. Unhiding a collection to a non-Private audience (in the edit
dialog on Save — Private drafts save directly, #2052 — or via the table
Visibility switch) or a Board requires audience
confirmation (cancel must not write); hide stays one-click. Filter Hidden and
Shown independently of Visibility in both collections and Boards, including
graph dimming for collections. See the collections reference for selectors.

Local Compose enables `ACCESS_LEVELS_ENABLED` by default; to test both states,
set it to `true` or `false` in the Compose environment and recreate the API
(`docker compose up -d --force-recreate api`), then reload the SPA.
`GET /api/features` reports `access_levels`; `useFeatures` maps it to
`accessLevels`. The backend/Helm default is false. The flag gates curator
Private collection writes, owners-only Private reads for every role and
associated Marker rules; Board hide/level validation and list filters remain
active with the flag off. See
[Access levels](../../../docs/access-levels.md) for the rollout contract.

For the #1985 UI check, sign in as admin with the flag on and enable
**Admin view** in Collections and Boards & Markers.
Confirm others' Private collections, Boards and their Markers appear (clear
other facets if needed), open an elevated item and check its info banner.
Check authorized edits while opted in, then close the collection detail or
Board dialog to reach the filter bar. Turn the toggle off and check the list
returns to normal; enable it again and reopen the item to recheck access.
Per-row follow-ups after toggle-off need the #1985 automated targets in the
test matrix: the UI filter is not reachable while detail is open.
Check the toggle is absent for other roles and with
the flag off, destination pickers do not gain elevated rows, and image-viewer
Marker surfaces stay unelevated. Boards Browser Back restores the toggle;
logout/account switching clears it. See the test matrix's #1985 entry.

With the flag on, create Private collections/Boards with a user owner and
co-owner. Check each role (including admin): owners can read; unrelated users
get 404 on detail, writes and saved-view seeding, and no rows in list/search,
category embeds or graph. Program membership alone must not grant Private
access. Repeat as admin with `admin_access=true` on collection/Board/Marker
reads and writes and image-collection membership requests: others' Private
items become visible and normal admin write authority applies. Check true
returns 403 for non-admins with the flag on, 404 for any role with it off;
false/omitted must not elevate. Verify distinct collection ETags, Board owner
facets (`owner_user_id`, `owner_program_id`, admin-only `orphaned`), and that
source-less Hidden/Restricted-only Markers stay out of the elevated drawer.
With the flag off, non-students retain legacy discovery. Private writes
that remove the last user owner or transfer to a program return 422
(`private_no_owners` for the collection Private guard; owner replacement with
no owning program hits the plain-string orphan guard first; Boards also use
an explanatory string).
For Markers, check owner-with-no-visible-Board access,
non-owner denial when all Boards are invisible, visible-only `board_ids`,
retention of invisible memberships on assignment PATCH, and student drawers
omitting `public` sources (still readable through a visible Board's detail;
All Boards discovery is available to students too). Use the
flag-on regression suites in the test matrix, not cue rendering as proof.

Set `MARKERS_ENABLED=true` on the API and recreate it when changing the flag;
reload the SPA so `/api/features` refreshes. Local compose already defaults it to
true; Helm's `markers.enabled` and the backend default remain false. Do not remove
the flag or change defaults as part of close-out work.

Create a Board with two saved views on one image. On Boards & Markers the
filters start collapsed: click **Filter** (`aria-expanded`) in the controls
row to unfold them (#2046; active-filter chips and **Clear filters** stay in the
row while collapsed). Search by title and
description, open the **Title**, **Scope**, **Hidden**, **Owner** and **Favourite**
filter popovers, choose options and clear their summary chips (#2025). Scope
is multi-select; Favourite offers **Favourites only**. In **All Boards** (#1997, #2043),
all six facets — **Title**, **Scope**, **Hidden**, **Owner**, **Favourite** and
**Show** (**Public & Shared**, **Instructor Boards**) — are popovers like the
overview's. Check option
roles `menuitemcheckbox` / `menuitemradio`, Escape returning focus to the
trigger, and Tab reachability inside the dialog. Open the Board and reopen a
Marker's coordinates.
In the dialog named **All Boards**, switch the **All Boards view** group with
**Cards view** / **Table view**. Cards use `[data-testid="board-card"]` (compact
horizontal tiles with flush-left square covers and 2px Marker-accent borders;
the open Board's tile in the My Boards row turns red, **New Board** uses the
accent-blue outline, and the Board dialog's **Open Boards & Markers** button
opens `?page=boards` without `&board=`, #2039) and
buttons named `Open Board: {name}`; Table is named **All Boards**. Seed data
has no Boards: create enough for two filtered Table pages. Sort Scope and hide
Name via **Choose columns**. Change a filter after paging, keeping two pages of
matches: it returns to page one rather than clamping. Close/reopen: filters and
view reset to Cards, but per-user columns and page-size preferences persist.
Check **No matching Boards.**, **No Boards available.**, **Loading all Boards**
and the read-error alert separately; errors must not look like an empty list.
Run the Enter/Space row-open check last, after switching back to **Table view**
(reopen restores Cards): opening a Board closes All Boards.
Turn on **Multi-select** in the open Board (or overview Cards) with zero
picks: **Select Markers to act on** appears (#2043; no longer Collections-gated). Pick one Marker and
check the hint hides; deselect it and check the hint returns. Pick a Marker
again, check bulk **Favourite**/**Unfavourite**, **Move to Board** and **Delete**
(plus **Create Collection** / **Add to Collection** when Collections are enabled),
click **Cancel selection**, and immediately check that the selection
toolbar disappears and the
button reads **Multi-select** again, before reopening selection.
As a non-owner student, check that private and hidden Boards stay absent and
restricted Boards appear only when both program and group gates pass. Check
that student owners retain access to hidden Boards, while image visibility
still filters their Markers. To make the hidden Board fixture, follow
[Hidden Boards in TESTING.md](../../../docs/TESTING.md#hidden-boards-1980):
create a public Board as the student (students cannot create restricted Boards;
`create_board` returns 403), then as an admin/instructor send
`PATCH /api/boards/{id}` with `hidden: true` and the current `version`.
`BoardCreate` and `BoardUpdate` accept `hidden`; supplying it requires
curatorial hide authority, even for a no-op. A hidden-only PATCH does not
require edit ownership. From Collection
Manage's search picker, stage a Board and an individual Marker, then save and check
independent same-image slots. Run SearchModalSavedViews and existing SearchModal/
CollectionManageDialog tests; the SavedViews story is a deterministic screenshot target.
For admin recovery, pair DB/files exports and check Board associations, timestamps,
Marker and slot JPEGs after restore and the automatic same-source tile rebuild.
