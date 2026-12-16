## Collections

Grouped-image sets for side-by-side comparison (`synchronized`, max 4
images) and ordered walkthroughs (`sequence`). `COLLECTIONS_ENABLED=true` in
local compose. With domains on, each eligible role gets the **Personal
Collections** button beside **Search**. See `docs/collections.md` and
`docs/TESTING.md` cases 10d–10f for inventory, gallery and creation.
Case 11 covers the earlier layout; case 12 covers the Browse hierarchy.

Student flows additionally require `COLLECTIONS_STUDENT_ACCESS=true` (default;
Helm `collections.studentAccess`). With it false, students get 404 on all
collections routes and both image collection-membership endpoints, including
for owned collections; the tree has no collections, navigation/shelf are hidden
and deep links fall back to Browse. Non-students are unchanged. Authorized
curators may still add active students as co-owners for pre-staging, and their
data persists without migration. See `docs/TESTING.md` Test Case 9b.

### Quick flow

With `COLLECTION_DOMAINS_ENABLED=true`, Course creation defaults to
**Create & Show** within category and audience limits; staging Hide changes
it to **Create Hidden**. A hidden parent leaves **Create**. Personal starts
Private. Check both Manage Categories names and Images → Linked Collections
links open the collection page without a member dialog or changing filters.
Use the category tree's **Manage Images** menu item for the dialog instead.

Admin view-all (#1985): with `accessLevels` enabled, the filter-bar button
named **Admin view** uses `aria-pressed` for its state.
Check it starts off, reveals others' Private collections when enabled, and
does not appear for other roles or with the flag off. Opened elevated items
show an info banner and retain follow-up access after toggle-off. The Add to
Collection destination list must not inherit elevated rows from this toggle.

1. **Create:** Collections tab → **Sequence** or **Synchronized** sub-menu
   item (each opens the same page locked to a type) → **New collection** →
   name, type, **Visible to** (`AccessLevelField`, audience-only) and the
   header Hide/Show button for callers with hide authority
   (Restricted offers program/group chips; instructors only see options they
   could attach).
2. **Fill:** open an image → **Add to Collection** in the viewer action bar
   (after **Share View**), or **Search** → click **Select** → check images →
   **Add to collection** in the sticky footer.
3. **View:** click a card. `synchronized` shows linked panes (link toggles +
   reset, independent persisted per-pane details drawers, and **Graph View** in
   the header); `sequence` shows a top-left `SequenceInfoDrawer` (member name +
   full description, persisted per user), a right-hand `ViewerSidePanel`
   mounted flag-off too (**Links** tab stacked left-aligned with Share View,
   Graph View, and "This image is also in these collections:" links excluding
   the open collection — hidden if none remain, #2052; **Image
   details** tab with metadata, **Open**, and curator **Edit image details**
   pencil; persisted per user), and a filmstrip (`SequenceThumbnailStrip`,
   `n of N` right-aligned) with Previous/Next, ←/→ keys, a persisted text-only
   header **Show/Hide thumbnails** toggle (full screen always bands the top
   edge-to-edge above the viewport and drops corner toggles, info drawer, and
   side panel below it), and a `?item={image_id}` deep-linkable position
   (#2048, #2051). The detail header has no type pill and no one-click
   Hide/Show button, a solid contained **Manage Images** button, and the owner
   line right-aligned under actions.
   Enter the sequence viewer's full-screen mode and move the pointer to reveal
   the chevrons. Click Next/Previous and press ←/→: each steps the sequence
   while staying in full screen. At the first available member Previous is
   disabled; at the last Next is disabled. Arrow keys at either boundary do
   nothing — navigation never wraps. Close any side panel/dialog before the
   keyboard check so it does not own the arrow keys.
4. **Browse:** filed collection tiles render beside category/image tiles
   (fixed 300px width) inside their category scope; the root tile grid
   contains categories and images only. The optional, read-only My collections
   shelf is separate from tile ordering. Unfiled collections have no Browse
   tile and remain available in collection-management views and the
   `uncategorized=true` unfiled queue. The seeded **Italian Cathedrals**
   sequence lives under _Architecture → Italian_. File with the card's
   **Move** action (admin/instructor) or by dragging the tile onto a
   category's **Move here** zone; choose **Not on Browse** to unfile.
   Reorder by dragging past any tile's centre; add an image by dropping an
   `img-` tile on an editable, filed collection tile's near half (**Add to
   collection** zone). **Add to Collection** remains available for unfiled
   collections.
5. **Deep links:** `?page=collections&type=sequence|synchronized` (missing
   `type` → sequence), `?collection={id}`,
   `?collection={id}&item={image_id}` all restore on load and on
   back/forward; a Browse-opened collection also carries `?cat=`/`?item=`
   for its scope. The old **Manage → Collections** page merged into the
   Collections tab's **Table** view (`?page=manage-collections` now opens
   it): row click opens the collection; the row menu offers View, Edit
   (`canEdit` or admin/instructor), Manage owners (`canTransfer`); curators
   get a Visibility switch and bulk-edit selection.
6. **Edit/Delete:** pencil on the card's metadata area, Edit button on the
   detail header, gated by `permissions.can_edit`. Delete lives inside the
   edit dialog only (#1554 — **Delete Collection** at the bottom, click to
   arm then click to confirm), gated by `permissions.can_delete`.

### My collections drawer and cover picker

- **Cover-picker fixtures:** Inspect the two member thumbnails before testing a
  cover change. Seeded Duomo and Gothic Detail images can share a thumbnail URL,
  so saving a different selection may have no visible effect. Use distinct
  thumbnails in disposable local fixtures, make and save the selection through
  the UI, then verify the card and its cover after reload. Restore any seed
  thumbnail you change.
- **Standalone covers:** On an empty collection and category, use **Upload
  cover** with a small local PNG, then replace it. Confirm the signed
  thumbnail changes after Save and the image count stays zero. See
  [test case 6b](../../../../docs/TESTING.md#test-case-6b-standalone-browse-covers).
- **Drawer layout:** Use a genuinely overflowing Browse category, not only a
  short root page. The footer is sticky wherever the drawer is enabled: Browse
  root and category pages, the image viewer, and the Collections pages.
  The drawer is docked in flow directly above the footer (`footer-dock`), so in
  both modes measure the footer's bottom against the viewport height and the
  drawer's bottom against the footer's top; on overscroll both move together.
- Drawer tiles are 160–180px wide: about 180px from a viewport width of 1584px,
  and 160px below about 1424px, where the row scrolls horizontally. A 15px
  vertical scrollbar reduces the row's available width by about 1.9px per card
  across eight cards, so record actual viewport and card widths.
- At short heights, wheel over the drawer body and compare the drawer's
  `scrollTop` with `window.scrollY`. Clipped card content before scrolling is
  not itself a failure if the drawer scroll reveals it. Wait for transitions to
  settle before taking screenshots.
- The unpinned drawer has `role="dialog"` only while it is open — a collapsed
  sheet carries no role (#1608). When closing a nested feedback or
  edit dialog, wait for that specific dialog to close rather than waiting for
  all dialogs to disappear.

### Filters

- The unified Collections page uses the shared **FilterBar** popover pattern
  : popover buttons **Name**, **Type**,
  **Owner**, **Visibility**, **Category** above all three views (Cards/Table/Graph), plus
  deletable summary chips and a **Clear all** action while any facet is
  active.
- **Name** popover = server-side text filter (name/description/owner)
  debounced 300 ms into `filters.q` → `GET /api/collections?q=`; in the
  Graph view it dims non-matching nodes without removing them.
- **Type** popover = single-select Sequence/Synchronized (`?type=` still
  seeds it).
- **Owner** popover lists **My collections** for every role;
  admin/instructor/staff additionally get named owner options (never
  students) loaded from `GET /api/collections/owners` (#1631). Admins get
  an extra **No owner (orphaned)** option →
  `GET /api/collections?orphaned=true`.
- Selecting **My collections** clears the Owner facet. **Visibility** is a
  multi-select (Private/Public/Restricted) sent server-side as repeated
  `visibility=` params in Cards/Table and dims non-matching graph nodes.
  **Hidden** independently selects Hidden only / Shown only via
  `hidden=true/false`; it also participates in graph dimming and Clear all.
  **Category** is a multi-select tree sent as repeated `category_id=`
  (ancestor-aware server-side).
- Cards and Table share server-side paging (#1631): the same
  `TablePagination` footer sits under both views
  (`page`/`page_size`, `X-Total-Count`); the rows-per-page menu offers
  5/10/25/50/100/200 and persists per user. To exercise paging locally set
  rows-per-page to 5 and flip pages — watch for `page=2&page_size=5` in
  the network log; sorting a column re-issues the request with
  `sort`/`direction` (Programs and Groups headers are not sortable).
  Scope specifically sends `sort=access_level` (derived from audience and
  hidden flag); `sort=visibility` uses the same Private → Hidden → Restricted
  → Public ladder. The `visibility=` filter still matches the stored audience;
  `hidden=true/false` independently filters the stored hidden flag.
  Changing a filter, sort or page size resets to page 1; a bulk selection
  survives page changes. The Graph view re-requests the list unpaged and
  uses the facets for highlight only.
- The Cards/Table/Graph view toggle is **not persisted** — the page always
  loads on Cards; only the graph order and Shared-only toggle persist.
- The Table view exposes **Choose columns** (the shared
  `ColumnVisibilityDialog`) with 13 columns; the dialog is only reachable in
  table view.
- The Graph view keeps its stats caption and controls (order toggle,
  Shared-only, **Fit graph** button) in a toolbar above the canvas — they
  no longer overlay the drawing. Clicking the **Collections** app-bar tab
  while a collection detail is open returns to the list.

### Owners & transfer (`can_transfer`)

- Entry point: **Owners** in the card's cover overlay, the detail header, or
  a manage-table row — opens `CollectionOwnersDialog`
  (admins + instructors only).
- A collection has **user owners** (plural, via `PUT /api/collections/{id}/owners`)
  and/or a **program owner** (via `POST /api/collections/{id}/transfer`).
- **User owners** Autocomplete is scope-tabbed like the group pickers:
  _Students_ (default, optional **Filter by program** chips) /
  _Instructors_ for instructors; admins get an extra _Everyone_ mode that
  also finds staff/admin accounts.
- **Owning program** select sits below; picking a program disables the user
  picker (assigning a program clears user owners server-side). Instructors
  see only their own `program_ids` in the select.
- Orphan guard: confirm is disabled while the result would leave no user
  owner and no program owner (`422` server-side too). 403 / 409 / 422
  failures stay inline via `owners-error`.
- Orphaned collections (`owners: []`, e.g. after `DELETE /api/programs/{id}`)
  are admin-only for everything except viewing; the admin finds them via
  the Owner facet's **No owner (orphaned)** option and repopulates owners
  in the same dialog.
- A saved row that no longer matches the active filters drops out of the
  list (e.g. re-owned while viewing **No owner (orphaned)**).
- Deleting a user deletes collections they solely own; co-owned and
  program-owned collections survive (owner rows cascade).

### Useful selectors for scripted checks

- Grid rows: `[data-testid="collection-card"]`; open via
  `[data-testid="collection-card-action-area"]`; cover overlay chip
  `[data-testid="collection-type-chip"]`.
- Filter bar: popover buttons by accessible name (`Name`, `Type`, `Owner`,
  `Visibility`, `Hidden`, `Category`; Table headers share some names, so pick the
  `aria-haspopup="menu"` button); active-facet summary chips
  `[data-testid="filter-chip"]`; **Clear all** button while any facet is
  active.
- Table view: `[data-testid="collections-table"]`, rows
  `collections-table-row-{id}` (`data-hidden="true"` on own- or
  category-hidden rows); row menu button `Actions for {name}`; switch
  `Visibility for {name}`; checkboxes `Select {name}`.
- Create/edit: `role="radiogroup"` named `Visibility` under the **Visible to**
  heading; radios include explanatory labels (e.g. `Public — everyone`),
  never Hidden. The header button has accessible name `Hide Collection from students`
  or `Show Collection to students`; category-hidden collections instead show a
  disabled `Hidden by Category` button. A filed edit disables Private;
  a Private create clears filing. Create defaults to **Private** for every
  role (#2047); widening the audience restores the Browse scope
  the dialog opened from. The API's omitted-`visibility` fallback is unchanged.
  Authorized curators can edit retained Restricted picks and audience while hidden.
  Private and Hidden disable each other's controls without auto-flipping the
  audience; changing audience preserves hidden. Bulk show/hide labels are
  `Shown — visible to students` / `Hidden — staff/instructors only, not students`, or
  `Hidden (hidden by category)` when locked. The collection detail header
  carries no Hide/Show button (#2051): hiding/showing lives in the edit-dialog
  header (`HideShowButton`, where unhiding a non-Private draft gates **Save**
  behind `ShowItemConfirmDialog` — Cancel restores the staged hidden flag and
  Confirm commits — while a Private draft saves directly without confirmation,
  #2052) and in the Collections table's per-row Visibility switch.
- Detail: `[data-testid="collection-detail"]`, shared access cue
  `[data-testid="access-cue"]` with `data-access-level` (Private lock / Hidden
  eye-off; Public absent, Restricted suppressed beside scope chips), restricted scope chips
  `detail-program-chip` / `detail-group-chip`.
  Student cues are shown only on user-owned items. Hidden collection tiles
  keep the eye-off by the name rather than adding a duplicate metadata cue.
- Owners dialog: `aria-labelledby="collection-owners-title"`; scope tabs
  `aria-label="Owner search scope"`; user picker `owners-select` labelled
  `User owners`; student program filter `owners-program-filter`; program
  select `owners-program-select` labelled `Owning program`; confirm
  `owners-confirm`; error `owners-error`.
- Browse tiles: collection tiles are `SortableTile` items inside
  `[aria-label="Sortable tile grid"]`; the near-half drop zones are
  `role="region"` labelled `Move into category` (category tiles) and
  `Add to collection` (editable collection tiles).
- Sequence viewer: `[data-testid="sequence-collection-viewer"]`;
  synchronized viewer: `[data-testid="synchronized-collection-viewer"]`.
  Sequence navigation buttons are named **Previous image** and **Next image**;
  overflowing thumbnail strips expose **Scroll thumbnails left** and
  **Scroll thumbnails right** buttons only toward off-screen thumbnails.
  Viewer drawers (`SequenceInfoDrawer` — used on both sequence and standalone
  image views, persisted per user as `image-info-drawer` on standalone views,
  default open, fullscreen-capable, closed with toggle disabled during canvas
  edit mode — `ViewerSidePanel`, `ImageMarkersDrawer`,
  synchronized per-pane details) persist `open`+`pinned` per user in
  `localStorage` across remounts, image changes and reloads (#2048, #2053).
  Standalone image views no longer have an under-viewport info bar (#2053):
  collection memberships live in `ViewerSidePanel`'s **Links** tab (markers
  flag on) or `ImageDetailsDrawer`'s `membership` slot (markers flag off).

### Orphan round-trip without the API

The shortest UI-only way to produce an orphan is still the API (delete a
program that owns a collection — see `docs/TESTING.md` Test Case 10). With
the UI seeded: create a collection as an instructor, transfer it to a
program the instructor belongs to, delete that program as admin (People →
Programs), then find the card under **Owner → No owner (orphaned)** and
reassign it.
