# Agent test matrix — "I changed X → run Y"

A decision tree for which tests to run after a change, so you can run a targeted
subset instead of the full suite. Find your change area below and run the listed
commands.

**How to run:**

- Backend: from `backend/`, `poetry run pytest <paths>` (the `--cov-fail-under=80`
  gate in `pyproject.toml` still applies to the full run before merge).
- Frontend: from `frontend/`, `npm test -- <pattern>` — Vitest matches `<pattern>`
  as a substring of the test file path (tests live in `frontend/tests/`).
- Storybook stories (`play` functions + axe checks): from `frontend/`,
  `npm run test:storybook -- --run <story files>`. Omit the file paths to run
  the full suite. The script runs files serially by default (see
  [Storybook and Chromatic](storybook-chromatic.md)).

All test file names below are verified against `backend/tests/` and
`frontend/tests/`. Run the **full** suite (`poetry run pytest` / `npm test`)
before opening a PR; the targeted subsets are for fast inner-loop iteration.
If you changed a component that has stories, also run its story file — CI runs
every story's `play` function and axe check (axe violations only report, not
fail, in stories marked `a11y.test: 'todo'`).

## Matrix

### Changed Browse image Previous / Next (#2082)

- Frontend: `npx vitest run --config vite.config.ts tests/browseImageNavigation.test.ts tests/components/ViewerEdgeNav.test.tsx tests/components/SequenceCollectionViewer.test.tsx tests/App.test.tsx`.
- For viewport, selection rectangle and lock handoff, also run
  `npx vitest run --config vite.config.ts tests/useShareableImageState.test.ts tests/components/CanvasOverlay.test.tsx`.
- Check category-own versus root uncategorized ordering, missing selection and
  boundary cases, no wrap/filmstrip, keyboard exclusions, fullscreen, focus
  and fade behavior, history/URL, unsaved-canvas guard, and student-visible
  images. Shared edge-control changes must preserve Sequence behavior.
- Manual: [Test Case 6b](TESTING.md#test-case-6b-browse-image-previous--next-2082).

### Changed image Description / Instructor note (#1925)

- Backend: `poetry run pytest tests/test_router_images.py tests/test_images.py tests/test_schemas.py tests/test_router_upload.py tests/test_router_bulk_import.py tests/test_bulk_import_jobs.py tests/test_processing.py tests/test_admin_ops.py tests/test_router_collections.py tests/test_router_collections_db.py tests/test_categories.py`.
- Frontend: `npx vitest run --config vite.config.ts tests/components/InstructorNoteField.test.tsx tests/components/EditImageModal.test.tsx tests/components/UploadImageModal.test.tsx tests/components/BulkEditImagesModal.test.tsx tests/components/ImageDetailsDrawer.test.tsx tests/components/ImageCaptionRow.test.tsx tests/components/SequenceCollectionViewer.test.tsx tests/components/SynchronizedCollectionViewer.test.tsx tests/components/ManagePage.test.tsx tests/components/SearchModal.test.tsx tests/useImageActions.test.ts`.
- Check trim/blank-to-null/500-character validation, both fields' update and
  replacement behavior, student scrubbing (direct and nested), staff read-only
  access, and legacy `note` import/resumed jobs. For #2032, cover `note`-only
  live JSON create/single/bulk update and multipart upload/replacement/bulk
  import, blank/null clearing where supported, and image/source-image response
  echo from `description` (never `instructor_note`). Check mutual exclusion:
  both JSON keys return 422; both nonempty multipart values return 400.
  Archive import retains its nonempty-description-first fallback.
  Captions, info drawers and Description
  dialogs must never show instructor notes for any role. Use the
  `InstructorNoteField`, `ImageDetailsDrawer`, `SequenceInfoDrawer` and
  collection-viewer stories for visual checks; see
  [image metadata](image-metadata-and-versioning.md) and TESTING case 9d.

### Changed unified access levels or legacy access conversion

- Backend: `poetry run pytest tests/test_migration_access_levels.py tests/test_collections_model.py tests/test_markers.py tests/test_markers_db.py tests/test_board_reads.py tests/test_board_authz.py tests/test_router_collections.py tests/test_schemas.py tests/test_admin_ops.py`.
- Set `TEST_DATABASE_URL` to a migrated PostgreSQL database: the migration
  suite otherwise skips. It exercises real `0051_access_levels` upgrade and
  downgrade, CHECK constraints, version bumps, and the same section-12 fixture
  through `apply_legacy_access_model` for legacy imports. Downgrade restores
  schema, not the original data; hidden Boards become private.
- Keep hidden non-owner student filtering, derived summary `access_level`,
  and marked versus unmarked archive import regressions covered.

### Changed access-level writes, list filters or rollout flag (#1981)

- Backend: `poetry run pytest tests/test_authz.py tests/test_board_authz.py tests/test_board_writes.py tests/test_board_reads.py tests/test_router_collections.py tests/test_router_collections_db.py tests/test_router_programs.py tests/test_router_groups.py tests/test_categories.py tests/test_database.py tests/test_main.py`.
- Cover role × level writes, hidden-only PATCH authority, hidden scope locks,
  private-hidden/private-filed 422s, Restricted target validation, deletion
  demotion, stored-field filters, the sort ladder and per-user ETags.
- Flag mapping and client scope omission: `npx vitest run --config vite.config.ts tests/useFeatures.test.ts tests/useCollectionsData.test.ts tests/components/CollectionEditDialog.test.tsx`.
  Verify `access_levels` in `/api/features` maps to `Features.accessLevels`,
  backend default/env parsing, and curator Private collection writes with
  the flag both off and on. Board hide/level rules remain unflagged; Private
  reads and user-owner guards now depend on the flag (see #1983 below).
- Chart wiring: `bash scripts/test-helm-chart-regressions.sh` (including
  `accessLevels.enabled` → `ACCESS_LEVELS_ENABLED`); see
  [Access levels](access-levels.md). PostgreSQL persistence tests need
  `TEST_DATABASE_URL`; program-deletion fixtures also use
  `REORDER_FIXTURE_DATABASE_URL` as described below.

### Changed owners-only Private reads or Marker visibility (#1983)

- Backend: `poetry run pytest tests/test_authz.py tests/test_board_authz.py tests/test_router_collections.py tests/test_router_collections_db.py tests/test_categories.py tests/test_board_reads.py tests/test_board_writes.py tests/test_collection_slots.py`.
- Test flag off/on for every role, including admins. With the flag on, user
  owners/co-owners retain Private access; non-owners without admin opt-in get missing-equivalent
  404s, never program ownership access. With it off, admins/instructors/staff
  retain legacy Private discovery; students remain owner-gated.
  Cover list/detail, graphs, owner facets, category embeds,
  image membership, orphaned rows, move/bulk/write payloads and saved-view
  seeding. Flag changes must invalidate collection list ETags.
- Include Private writes that would remove all user owners or transfer to a
  program (422; collections use `private_no_owners` except owner replacement
  without an owning program, which hits the plain-string orphan guard first),
  Marker ownership with
  no visible Board, visible-only `board_ids`, invisible assignment retention,
  student drawer omission of `public` sources, and unchanged image gates.
  Persistence suites require `TEST_DATABASE_URL`; see
  [Access levels](access-levels.md) for the flag contract and rollout limits.

### Changed admin opt-in Private access (#1984)

- Backend: `poetry run pytest tests/test_authz.py tests/test_board_reads.py tests/test_router_collections.py tests/test_router_collections_db.py tests/test_board_writes.py tests/test_board_authz.py tests/test_collection_slots.py tests/test_remove_board_sections.py`.
- Check absent/false/true: only true from an admin with
  `ACCESS_LEVELS_ENABLED` on elevates; true with flag off is 404, true from
  non-admins with flag on is 403. Compare list/detail/graph/owner facets,
  writes and both image-collection membership surfaces with default reads.
- Verify collection list ETags differ by opt-in; Board owner filters and
  admin-only orphan facets work; opted-in drawers include Private-linked
  source-less Markers but exclude Hidden/Restricted-only source-less rows.
  Persistence coverage needs `TEST_DATABASE_URL`; see
  [Access levels](access-levels.md).

### Changed admin view-all UI (#1985)

- Frontend: `npx vitest run --config vite.config.ts tests/useCollectionsData.test.ts tests/useBoardsData.test.ts tests/viewAllSession.test.ts tests/AuthContext.test.tsx tests/components/CollectionsPage.test.tsx tests/components/BoardsPage.test.tsx tests/components/BoardEditDialog.test.tsx tests/components/BoardOwnersDialog.test.tsx tests/components/MarkerFormDialog.test.tsx tests/components/CollectionGraphDialog.test.tsx tests/useAddToCollection.test.tsx tests/collectionMembers.test.ts`.
- Check admin/flag gating, default-off and empty lists, list/cache separation,
  owner facets, graphs, thumbnails, bulk operations and per-row writes after
  toggle-off. Verify elevated Board/Marker sources can seed collections,
  opened-item banners, destination-picker isolation and unflagged image-viewer
  Marker surfaces. Cover request failures/version conflicts without losing
  drafts, Boards toggle restoration on remount, and session/account clearing.

### Changed unified Visible to controls (#1982)

- Frontend: `npx vitest run --config vite.config.ts tests/components/AccessLevelField.test.tsx tests/components/ShowItemConfirmDialog.test.tsx tests/components/CollectionEditDialog.test.tsx tests/components/BoardEditDialog.test.tsx tests/components/MarkerFormDialog.test.tsx tests/components/AddCategoryDialog.test.tsx tests/components/EditCategoryDialog.test.tsx tests/components/CollectionsPage.test.tsx tests/components/BoardsPage.test.tsx tests/components/BulkEditCollectionsDialog.test.tsx tests/collectionUtils.test.ts tests/useAddToCollection.test.tsx tests/useCategoryActions.test.ts`.
- Check role/flag/filing option gates, category absence of Private,
  audience-only radio choices (no Hidden option), and the separate header
  `HideShowButton`. Run `npx vitest run --config vite.config.ts tests/components/HideShowButton.test.tsx tests/components/EditImageModal.test.tsx`
  alongside the frontend targets above. Check Private disables Hide and hidden
  disables Private without automatic Private-to-Public conversion; audience
  changes preserve hidden and authorized curators can edit hidden scope picks.
  Cover empty
  Restricted scope blocking save, hidden audience/pick retention, scope-lock
  and hide-only payloads, and create defaults. Verify show confirmation names
  the audience and cancel does not write; category/image show stays one-click;
  image Hide/Show is a disabled **Hidden by Category** lock under a
  hidden category; under a visible one it toggles locally and persists on Save.
  Check Hidden/Shown filters, collection graph dimming, Clear all, server-level
  mapping and Board Hidden cues. Verify students can open All Boards with
  only backend-visible rows, and the local overview Hidden facet does not
  narrow discovery. Use `AccessLevelField` and
  `ShowItemConfirmDialog` stories for presentation checks, plus
  `HideShowButton.stories.tsx` for separate hidden-state controls. See
  [Access levels](access-levels.md) and TESTING case 11.

### Changed shared access cues or collection Scope sorting (#1979)

- Frontend: `npx vitest run --config vite.config.ts tests/components/AccessCue.test.tsx tests/components/CollectionCard.test.tsx tests/components/CollectionsPage.test.tsx tests/CollectionsTable.test.tsx tests/components/BoardsPage.test.tsx tests/useCollectionsData.test.ts`.
- Browser stories: `npm run test:storybook -- --run src/components/AccessCue.stories.tsx src/components/CollectionCard.stories.tsx src/components/CollectionsTable.stories.tsx src/components/BoardsPage.stories.tsx`.
- Backend: `poetry run pytest tests/test_router_collections.py -k sort`.
  Verify Scope maps to `sort=access_level`, hidden public/restricted rows
  sort together, and `sort=visibility` uses the same derived-level ladder
  (Private → Hidden → Restricted → Public), not stored-audience ordering.
- Check Private lock, Hidden eye-off, absent Public cue, Restricted scope-chip
  suppression and fallback, student owner-only cues, and no empty flex gaps.
  Use AccessCue's light/dark stories for visual checks; hidden collection tiles
  keep their existing eye-off-by-name treatment without a duplicate cue.

### Changed Marker/Board schema or feature gating

- Backend: `poetry run pytest tests/test_markers.py tests/test_markers_db.py tests/test_main.py tests/test_router_users.py tests/test_migrations_bootstrap.py`.
- `tests/test_markers_db.py` requires `TEST_DATABASE_URL` pointing to a
  migrated PostgreSQL database. Verify fresh bootstrap, upgrade/downgrade,
  and autogenerate drift when changing the schema.
- `MARKERS_ENABLED` (default false) / Helm `markers.enabled`:
  `helm lint charts/backend` and `bash scripts/test-helm-chart-regressions.sh`.
- See [Markers and Boards](markers-and-boards.md).

### Changed category visibility or program restrictions

- backend: `poetry run pytest tests/test_visibility.py tests/test_categories.py tests/test_router_images.py`
- frontend: `npm test -- categoryUtils useBrowseData CategoryPickerSelect treeUtils`
- Category card cover / thumbnail tokens (#1609): add
  `poetry run pytest tests/test_tiles.py` (backend) and
  `npm test -- CategoryTile CardImagePickerModal` (frontend).
- See [category-visibility-and-programs.md](category-visibility-and-programs.md).

### Changed image recycle-bin fields or feature reporting (#2105, #2112)

- Backend: `poetry run pytest -o addopts='' tests/test_main.py tests/test_admin_ops.py`
  checks feature reporting, archive field round-trip, and
  legacy image rows without the fields.
- Frontend: `npx vitest run --config vite.config.ts tests/useFeatures.test.ts`
  checks feature response mapping and fallback.

### Changed the live-image gate (#2106)

- Backend: `poetry run pytest -o addopts='' tests/test_visibility.py tests/test_router_images.py tests/test_router_collections.py tests/test_board_authz.py tests/test_tiles.py`.
- With `TEST_DATABASE_URL` set to a migrated PostgreSQL test database, run
  `poetry run pytest -o addopts='' tests/test_recycle_bin_visibility_db.py`.
  Check direct 404s and nested omissions for binned images across roles,
  retained links and live-member caps, and category/Board covers.

### Changed groups (membership, ownership, category attach, dual-gate visibility)

- backend: `poetry run pytest tests/test_router_groups.py tests/test_authz.py tests/test_visibility.py tests/test_categories.py tests/test_router_images.py`
- frontend: `npm test -- GroupManagementModal groupUtils EditCategoryDialog AddCategoryDialog`
- **Any change touching the group gate in `visibility.py` MUST also run
  `tests/test_router_images.py`** — the images router is a separate caller that
  must pass `user_group_ids` (regression fixed in #604). See [groups.md](groups.md).

### Changed collections (model, authorization, read/write API, ownership transfer, Collections pages / manage table)

- backend: `poetry run pytest tests/test_collections_model.py tests/test_router_collections.py tests/test_schemas.py tests/test_authz.py tests/test_visibility.py`
- Feature flags (`COLLECTIONS_ENABLED`, `COLLECTIONS_STUDENT_ACCESS`,
  `GET /api/features`, `useFeatures`): add
  `tests/test_database.py tests/test_main.py` (backend) and
  `npm test -- useFeatures` (frontend); chart: `bash scripts/test-helm-chart-regressions.sh`.
- Student-access gating also runs `tests/test_categories.py` and
  `tests/test_router_images.py` (backend) and `npm test -- App.test.tsx`
  (frontend): assert student-owner 404s, no tree-embedded collections or
  collection query, hidden navigation/deep-link fallback, and unchanged
  non-student behavior with student access off.
- Ownership transfer / program-deletion orphaning (#1413, #1531) also runs
  `tests/test_router_programs.py` (the real `DELETE /api/programs/{id}` →
  orphan test needs `REORDER_FIXTURE_DATABASE_URL`, otherwise it skips) and
  `tests/test_router_users.py` (user deletion: sole-owned collections die,
  co-owned survive).
- `tests/test_router_collections_db.py` is the PostgreSQL-backed write-API
  persistence suite — it runs when `TEST_DATABASE_URL` is set (CI sets it;
  locally `docker compose up -d db migrate` then `export
TEST_DATABASE_URL=postgresql+asyncpg://hriv:hriv@localhost:5432/hriv`),
  otherwise it skips.
- frontend: `npm test -- CollectionsPage CollectionsTable CollectionCard CollectionEditDialog CollectionManageDialog collectionUtils useCollectionsData api.test navigation AppShell useShareableImageState useNavigationHistory App.test`
- Per-type pages / card overlay / manage table / dialog delete (#1554):
  `npm test -- CollectionsPage CollectionsTable CollectionCard CollectionEditDialog navigation AppShell App.test`
- Unified Collections page — view toggle, Table view, Graph view, view
  preference, `?type=` filter seed (#1629; graph endpoints #1628/#1633):
  `npm test -- CollectionsPage CollectionsTable collectionsGraphModel useCollectionsViewPreference useCollectionsData navigation AppShell App.test`
- Collection Graph View dialog — synchronized detail-header button / sequence
  viewer panel **Links** tab (#2048), perspective stack,
  order toggle, image/collection clicks (#1630; `CollectionGraphDialog.tsx`,
  `buildCollectionModel.ts`, `fetchCollectionGraph` in `api.ts`):
  `npm test -- CollectionGraphDialog collectionGraphModel CollectionsGraph CollectionsPage`
- "Add to Collection" from the image view (#1415: `AddToCollectionDialog.tsx`,
  `useAddToCollection.ts`, the viewer action bar in `App.tsx`):
  `npm test -- AddToCollectionDialog useAddToCollection App.test`
- Sequence collection viewer (#1416: `SequenceCollectionViewer.tsx`,
  `SequenceInfoDrawer.tsx`, `SequenceThumbnailStrip.tsx`, `ViewerSidePanel.tsx`,
  `?item=` in `useShareableImageState.ts`, `reorderImages` /
  `renewCollectionImage` in `useCollectionsData.ts`, detail mount in
  `CollectionsPage.tsx`; #1566 member manager: `CollectionManageDialog.tsx`;
  #2048 persisted drawers and thumbnail toggle):
  `npm test -- SequenceCollectionViewer ViewerSidePanel ImageViewer CollectionManageDialog useCollectionsData useShareableImageState CollectionsPage App.test`
  Check full-screen chevron and ←/→ stepping preserves full screen; Previous
  disables at the first available member and Next at the last, with no wrap.
  Check thumbnail-strip scroll buttons appear only toward off-screen thumbnails,
  scroll the strip on click and disappear when all thumbnails fit (#1995).
  Check `SequenceInfoDrawer` (left-anchored name/description, persisted open
  state), `ViewerSidePanel` mounted on every sequence viewer (**Links** stacked
  left-aligned with Share View, Graph View and "This image is also in these
  collections:" links excluding the open collection and hiding the section when
  none remain, #2052; **Image details** with metadata, **Open** action and
  curator **Edit image details** pencil; persisted open state), right-aligned
  `n of N` on `SequenceThumbnailStrip`, and the persisted text-only **Show/Hide
  thumbnails** header toggle with an always-on full-screen top-band filmstrip
  that insets the image container, corner toggles, info drawer and side panel
  below it (`viewportTopInset` / `topInset`; #2048, #2051). Also verify
  collection detail headers omit the one-click Hide/Show button and unhiding in
  `CollectionEditDialog` gates Save behind `ShowItemConfirmDialog` only for
  non-Private audiences (Private drafts save directly; #2051, #2052).
- Synchronized collection viewer (#1417: `SynchronizedCollectionViewer.tsx`,
  `onViewerReady` in `ImageViewer.tsx`, `viewportStateFromSaved` in
  `imageViewerUtils.ts`, `saveViewport` in `useCollectionsData.ts`, detail
  mount in `CollectionsPage.tsx`):
  `npm test -- SynchronizedCollectionViewer useCollectionsData ImageViewer CollectionsPage App.test`
- Ownership/admin management UI (#1419, #1531: `CollectionOwnersDialog.tsx`,
  `transfer` + `saveOwners` in `useCollectionsData.ts`, `transferCollection` +
  `replaceCollectionOwners` in `api.ts`, detail header + card affordances in
  `CollectionsPage.tsx` / `CollectionCard.tsx`):
  `npm test -- CollectionOwnersDialog CollectionsPage CollectionCard useCollectionsData api.test App.test`
- Browse integration (#1529, #1583): filed collections in
  `SortableTileGrid.tsx` and nested `currentCollections` from the category
  tree only; there is no root `uncategorizedCollections` Browse loader.
  Verify the root grid has no collection tiles, and test the separate
  flag-controlled My collections drawer and its `{ mine: true, limit: 8 }`
  request. Nested filed collections still render.
  Also cover `None. Access in Collections.` picker labels,
  unfile snackbar, private-filing warnings, and Manage Categories ordering:
  `npm test -- SortableTileGrid useBrowseData useCategoryActions ManageCategoriesDialog manageCategoriesDialogUtils MoveCollectionDialog BulkEditCollectionsDialog CollectionEditDialog CategoryPickerSelectDialogs CollectionsPage CollectionCard MyCollectionsDrawer useMyCollectionsDrawerState useMyCollectionsShelf useFeatures CategoryTile collectionUtils useCollectionsData useShareableImageState useNavigationHistory App.test`
  Backend placement/tile-order cases:
  `poetry run pytest tests/test_tile_order.py tests/test_router_collections.py tests/test_router_collections_db.py tests/test_categories.py`.
  #1530 image→collection drop-add still uses the `drop-col-` zone and
  `onDropImageOnCollection` in `SortableTileGrid.tsx`; **Add to Collection**
  remains available to add images to unfiled collections.
- Storybook (stories + a11y): `npm run test:storybook -- Collection`
- Collection visibility reuses the category dual gate — if you touched
  `visibility.py` also run the "Changed groups" set above. See
  [collections.md](collections.md).

### Changed Boards page (#1771)

- Frontend: `npm test -- boardUtils useBoardsData BoardsPage BoardEditDialog BoardOwnersDialog CollectionOwnersDialog markerApi useShareableImageState useNavigationHistory App.test AppShell`
- For #2025 popover/filter and stacked link controls, also run
  `npx vitest run --config vite.config.ts tests/components/FilterPopoverButton.test.tsx tests/components/CategoryFilterTreePanel.test.tsx tests/components/BoardDialog.test.tsx tests/components/CollectionSlotViewers.test.tsx tests/components/AccessLevelField.test.tsx`.
  Check overview Scope multi-select, Favourite single-select, popover options,
  Escape/focus return, Tab inside modal filters, active summary deletion and
  Clear filters. Check Private's decorative lock does not change its accessible
  label and synchronized panes stack Link/Unlink below Image details.
- For #1997 discovery/cards, run
  `npx vitest run --config vite.config.ts tests/components/AllBoardsDialog.test.tsx tests/components/BoardCard.test.tsx tests/components/BoardCover.test.tsx tests/components/BoardsPage.test.tsx tests/boardUtils.test.ts`.
  Cover popover facets (Title, Scope, Hidden, Owner, Favourite, Show — matching
  the overview's popovers, #2043), independent Hidden filtering, clear/reset,
  loading/error/empty states, Cards/Table, Scope sorting, filter-driven page
  reset and row keyboard opening with Name hidden. Check compact horizontal
  Board tiles (flush-left square cover, 2px Marker-accent border turning brand
  red on the open Board, accent-blue **New Board** button), the Board dialog's
  **Open Boards & Markers** link (`?page=boards` without `&board=`), the
  no-Boards **Save to** first-run prompt (with #2046's "Markers are organized
  into Boards." supporting line), amber save badge (no panel auto-open),
  Multi-select bulk actions (`MarkerSaveToDialog`, `_Select Markers to act on_`
  hint), the collapsed-by-default **Filter** toggle sharing the overview's
  controls row with Multi-select / Choose columns (#2046), and student cue
  gating (#2039, #2043, #2046).
  Browser stories: `npm run test:storybook -- --run src/components/AllBoardsDialog.stories.tsx src/components/BoardCard.stories.tsx src/components/BoardsPage.stories.tsx`.
  Include `ReorderInsideOpenBoard`: hidden save drop areas must not intercept
  member reorder inside an open Board.
- For #2073, run
  `npm test -- BoardsPage BoardDialog ImageViewer markerApi markerSave`.
  Cover read-only star toggles, bulk starring of every selection, the
  **My markers** filter, virtual Favourites and last-star dismissal, and
  direct Board ownership for pointer drops and **Add to Board…**. Check
  that a read-only card can save as a pointer but cannot reorder, and
  that Undo removes the link without un-starring the Marker.
- Browser stories: `npm run test:storybook -- --run src/components/BoardsPage.stories.tsx src/components/BoardEditDialog.stories.tsx src/components/BoardOwnersDialog.stories.tsx`
- Cover owned/shared lists, restricted attach authority, OCC reload,
  full membership order, failed membership-read safety, last-authoritative-link removal,
  orphan-deletion warning, thumbnail renewal and exact saved-view/back navigation.
- Cover the Board Multi-select hint with zero picks, its disappearance on the
  first pick and return after deselecting all, and Cancel selection clearing picks.
- For #2040 (standalone-Board member reorder + per-image drawer order), also run
  `npx vitest run --config vite.config.ts tests/components/BoardDialog.test.tsx tests/components/ImageMarkersDrawer.test.tsx tests/markerApi.test.ts` and,
  against `TEST_DATABASE_URL`, `poetry run pytest tests/test_board_writes.py -k image_marker_order`.
  Shared dnd primitives live in `src/components/boardDnd.tsx` — check
  `BoardsPage.test.tsx` still passes when touching it.
- These DnD providers are separate from Browse. Verify whole-tile Board
  and member reorder, grip-based image Marker reorder, and page-only
  cross-Board save; retain Browse's [feel-test contract](drag-and-drop.md).

### Changed Marker favourites or saved Board pointers

- backend: with `TEST_DATABASE_URL` pointing to a migrated PostgreSQL test
  database, run `poetry run pytest tests/test_board_writes.py tests/test_board_reads.py tests/test_collection_slots.py tests/test_markers_db.py`
  for per-user isolation, Board ownership, exam hide/unhide, collection seeds,
  reorder with hidden pointers, and prune/orphan lifecycle.
- For archive changes, include `tests/test_admin_ops.py`. For UI changes,
  run `npx vitest run --config vite.config.ts tests/components/MarkerFormDialog.test.tsx tests/components/ImageMarkersDrawer.test.tsx tests/components/BoardsPage.test.tsx tests/components/BoardDialog.test.tsx`.

### Changed image metadata / versioning (annotations, overlays, measurement)

- backend: `poetry run pytest tests/test_router_images.py tests/test_images.py tests/test_schemas.py`
- frontend: `npm test -- useCanvasAnnotations useOverlayPersistence useImageActions ImageMetadataFields measurement CanvasOverlay ImageViewer useDraggablePosition api.test`

### Changed image upload or processing pipeline

- backend: `poetry run pytest tests/test_processing.py tests/test_router_upload.py tests/test_worker.py`
- frontend: `npm test -- useProcessingJobs pollProcessingJob UploadImageModal FileDropZone`
- skill: [`.agents/skills/testing-image-processing/SKILL.md`](../.agents/skills/testing-image-processing/SKILL.md)

### Changed image uploader attribution or the Manage Images Uploaded by column

- backend: `poetry run pytest tests/test_router_images.py -k uploader` checks
  role-gated list and source-info responses. Run
  `poetry run pytest tests/test_image_uploader_names_db.py` with
  `TEST_DATABASE_URL` pointing to a migrated PostgreSQL test database to
  check latest-completed-source selection and missing attribution.
- frontend: `npx vitest run --config vite.config.ts tests/components/ManagePage.test.tsx`
  checks that **Uploaded by** starts hidden, shows known names and `—` for
  unknowns, and sorts when enabled.

### Changed image replacement

- backend: `poetry run pytest tests/test_router_images.py tests/test_processing.py`
- frontend: `npm test -- useImageActions`

### Changed recycle bin / image deletion (epic #2084)

- backend: `poetry run pytest -o addopts='' tests/test_router_images.py tests/test_router_recycle_bin.py tests/test_recycle_bin_api_db.py tests/test_processing.py`
- Set `TEST_DATABASE_URL` to a migrated PostgreSQL database: the
  lifecycle suite otherwise skips. It exercises the thumbnail-only bin
  list, restore and purge, synchronized cap drop reporting (including
  Private collection redaction), and permanent source/tile cleanup. For the
  unflagged visibility and archive suites, see the #2106 and #2105 entries.
- See [recycle-bin.md](recycle-bin.md).

### Changed category deletion or its impact counts (#2108)

- backend: `poetry run pytest -o addopts='' tests/test_categories.py tests/test_category_delete_bin_db.py`
- With a migrated PostgreSQL `TEST_DATABASE_URL`, check subtree binning,
  original-path restore fallback, and preflight counts that exclude
  already-binned images.

### Changed Recently deleted or delete confirmations (#2109)

- frontend: `npx vitest run --config vite.config.ts tests/{api,useFeatures}.test.ts tests/components/{AdminPage,RecentlyDeletedSection,ManagePage,ManageCategoriesDialog,EditImageModal,BulkEditImagesModal}.test.tsx`
- Cover tab visibility, paging and selection, restore fallback, exact-ID
  Empty confirmation, delete-impact count fallback, and unconditional tab
  and confirmation copy.
  The backend lifecycle suite above covers mixed restores with
  `fallback_category_id`.

### Changed bulk import

- For worker registration changes (#1998), `tests/test_worker.py` checks the
  supported task list without the removed legacy bulk-import coordinator.
  Coordination remains API-hosted; do not restore `bulk_import_task` to fix
  child processing or durable resume failures.
- backend: `poetry run pytest tests/test_router_bulk_import.py tests/test_processing.py tests/test_worker.py`
- frontend: `npm test -- ConfirmImportDialog UploadImageModal`
- skill: [`.agents/skills/testing-hriv/SKILL.md`](../.agents/skills/testing-hriv/SKILL.md) → `references/upload-processing.md` (bulk import section)

### Changed drag-and-drop (SortableTileGrid)

- frontend: `npm test -- SortableTileGrid sortableTileGridUtils`
- **manual: human feel-test required** — see [drag-and-drop.md](drag-and-drop.md).

### Changed search modal

- frontend: `npm test -- SearchModal useAddToCollection`
- See [ui-behaviour-spec.md](ui-behaviour-spec.md).

### Changed admin import/export

- backend: `poetry run pytest tests/test_admin_ops.py tests/test_router_admin.py tests/test_processing.py`
- note: include `tests/test_processing.py` when touching the rebuild-tiles task — `select_rebuild_targets` / `rebuild_source_image_tiles` live in `processing.py`.
- skill: [`.agents/skills/testing-hriv/SKILL.md`](../.agents/skills/testing-hriv/SKILL.md) → `references/admin-export-import.md` (admin export/import section)
- See [admin-import-export.md](admin-import-export.md).

### Changed durable jobs / parallel tile rebuilds

- backend: `poetry run pytest tests/test_router_jobs.py tests/test_tile_rebuild_jobs.py tests/test_tile_rebuild_jobs_postgres.py tests/test_job_state.py tests/test_tile_rebuild_metrics.py`
- note: `test_tile_rebuild_jobs_postgres.py` is gated on `REORDER_FIXTURE_DATABASE_URL` (real PostgreSQL); it runs in CI. Include `tests/test_worker.py` when touching pump/cron wiring and `tests/test_metrics.py` when touching `/api/metrics` composition. `tests/test_rebuild_fixture.py` covers the `rebuild_fixture` scale seeder; its pyvips-dependent cases skip when libvips is absent.
- frontend: `npm test -- AdminPage api` when touching the jobs panel or `api.ts` wrappers.
- See [jobs.md](jobs.md).

### Changed OIDC / auth

- backend: `poetry run pytest tests/test_auth.py tests/test_router_auth.py tests/test_router_oidc.py tests/test_migration_role_helpers.py`
- frontend: `npm test -- useAuth AuthContext LoginScreen`
- See [OIDC_SETUP.md](OIDC_SETUP.md).

### Changed user / program management

- backend: `poetry run pytest tests/test_router_users.py tests/test_router_programs.py`
- frontend: `npm test -- PeoplePage AddEditPersonModal ProgramManagementModal`

### Changed announcements

- backend: `poetry run pytest tests/test_router_announcements.py tests/test_announcements_helpers.py`
- frontend: `npm test -- announcement Announcement NoticesShelf LoginScreen AdminPage App`

### Changed the theme picker / profile popover Preferences

- frontend: `npm test -- PreferencesDialog AppShell ColorModeToggle ThemeContext`
- stories: `npm run test:storybook -- --run PreferencesDialog ColorModeToggle`
- Check desktop and compact viewports, and the signed-out login screen (the
  cycling `ColorModeToggle` still lives there; the app bar has no toggle).

### Changed maintenance mode / middleware / rate limiting

- backend: `poetry run pytest tests/test_maintenance.py tests/test_maintenance_middleware.py tests/test_middleware.py tests/test_rate_limit.py`
- frontend: `npm test -- MaintenanceBanner`

### Changed migrations / bootstrap

- backend: `poetry run pytest tests/test_migrations_bootstrap.py tests/test_migration_role_helpers.py tests/test_database.py`
- Apply locally: `DATABASE_URL=... poetry run python -m app.migrations_bootstrap`.
- See `backend/README.md` (Database migrations).

### Changed observability / tracing (OTel)

- Build identity (#2035): `poetry run pytest tests/test_build_info_metrics.py tests/test_telemetry.py`
  (from `backend/`). Cover frontend header/version preference and unreachable
  fallback, synthetic header persistence, header validation and old results
  without a commit header. Chart URL wiring is covered by
  `bash scripts/test-helm-chart-regressions.sh`. Frontend `/version` header and
  synthetic SHA build args/alias also require image/workflow validation; Python
  metric tests alone do not prove those transport/build paths.

- backend: `poetry run pytest tests/test_otel_bootstrap.py tests/test_tracing.py`
- If changing span attribute conventions or error recording in routers, also run
  the relevant router test (e.g. `tests/test_router_bulk_import.py` for bulk
  import spans, `tests/test_router_images.py` for image spans).
- See [observability-conventions.md](observability-conventions.md).

### Changed startup reconciliation / worker cron jobs

- backend: `poetry run pytest tests/test_main.py tests/test_worker.py tests/test_reconciliation.py`
- note: the shared sweep (`app/reconciliation.py`) is invoked once at API
  startup in `TASK_EXECUTION_MODE=local`, or periodically via arq
  `WorkerSettings.cron_jobs` in `required` mode — verify both paths when
  touching either.
- See [image-processing-lifecycle.md](image-processing-lifecycle.md) (Stale
  SourceImage reconciliation).

### Changed Helm charts

- lint: `for chart in charts/*/; do helm lint "$chart"; done`
- validate: `for chart in charts/*/; do helm template test "$chart" | kubeconform -strict -summary -schema-location default -ignore-missing-schemas; done`
- regression: `bash scripts/test-helm-chart-regressions.sh`
- tiles sidecar runtime: `bash scripts/test-tiles-nginx-runtime.sh` (requires docker; runs the rendered nginx config against a stub validator — covers auth_request subrequest scope and verdict caching)

### Changed release / CI workflows

- verify: review `.github/workflows/` and `release-please-config.json` /
  `.release-please-manifest.json`; confirm conventional-commit PR title (the
  `pr-title-lint.yaml` check). See [RELEASE_AND_DEPLOY_FLOW.md](RELEASE_AND_DEPLOY_FLOW.md).

### Changed backup service

- skill: [`.agents/skills/testing-backup-service/SKILL.md`](../.agents/skills/testing-backup-service/SKILL.md)

### Changed restore-validation controller or chart

- prerequisite: ensure `helm` is on `PATH` **before** running the Python suite (`nix-shell -p kubernetes-helm` if needed). `tests/test_cli_chart.py` intentionally uses the real Helm executable; a reported `helm unavailable` skip is not acceptable chart coverage.
- chart: `helm lint charts/restore-validation` and `bash scripts/test-helm-chart-regressions.sh`; the regression also lints schema-valid representative values and parses rendered profile/policy/templates with production parsers where available.
- Python (with Helm still on `PATH`): `cd restore-validation && poetry install --with dev && poetry run python -m unittest discover tests`; verify the summary contains no `helm unavailable` skip.
- compile: `cd restore-validation && poetry run python -m compileall -q hriv_restore_validation tests`
- Treat `docs/restore-validation.md` as the normative isolation and least-privilege contract. Keep invocation render-blocked until #1253 adds fixed reviewed egress/admission resources; test required digest pins, exact `recoveryTarget.targetLSN` and derived decimal `recoveryTarget.targetTLI`, fixed `app`/`app` source profile, token-free child templates, and restricted namespace-scoped RBAC.
- skill: [`.agents/skills/testing-backup-service/SKILL.md`](../.agents/skills/testing-backup-service/SKILL.md) (restore-validation section)

### Changed object counting (epic #1661 — stitch, count-job API, counting worker)

- backend: `poetry run pytest tests/test_counting_stitch.py tests/test_router_counts.py tests/test_counting_worker.py tests/test_main.py tests/test_middleware.py`
- pipeline/outliners/grouping/level rule (#1665):
  `poetry run pytest tests/test_counting_pipeline.py tests/test_counting_stitch.py`
- frontend: `npm test -- useSelectionCounts countPalette CountObjectsButton
CountProgressSnackbar CountReportDialog CountOutlinesLayer useFeatures
ImageViewer` (from `frontend/`).
- For #1996, also run `npx vitest run --config vite.config.ts tests/components/SelectionCountLayer.test.tsx`.
  Cover removed outlines disappearing and freeing their old hit area, redraw
  producing a new outline, Reset restoring originals and dropping additions,
  chosen-group additions versus All groups nearest-size assignment, dimmed
  groups blocking interaction, zero-count chips and reopen resetting the filter.
- See [object-counting.md](object-counting.md).
- **Counting metrics/tracing** (`app/counting/metrics.py`, spans in `pipeline.py`,
  counting gauges in `queue_metrics.py`) → `tests/test_counting_metrics.py` +
  `tests/test_queue_metrics.py` + `tests/test_counting_pipeline.py`.

## Notes

### Marker viewer (#1772)

- Feature/API/hooks: `npm test -- markerApi useImageMarkers useFeatures`.
- Placement, modes, markers and form: `npm test -- ImageViewer Marker`.
- App/collection viewer propagation: `npm test -- App.test CollectionsPage SequenceCollectionViewer SynchronizedCollectionViewer`.
- Full frontend: `npm test`, `npm run build`, `npm run lint`,
  `npm run format:check`, `npm run build-storybook`.
- Visually verify constant CSS sizing while zooming/rotating, independent
  marker/label visibility and create/edit in the viewer. See
  [Markers and Boards](markers-and-boards.md#imageviewer-frontend-1772).

### Markers drawer (#1773)

- Preferences, groups, independent eyes/switches, remount/storage events:
  `npm test -- useMarkerVisibilityPrefs ImageMarkersDrawer`.
- Viewer labels, provenance and starred filtering (#2072):
  `npm test -- useMarkerVisibilityPrefs ImageMarkersDrawer ImageViewer MarkersLayer theme.test`.
  Cover Board label preferences (including pointer memberships and the
  500-entry cap), ignored legacy row label overrides, provenance colours, and
  the lack of per-Marker label controls.
  Check the starred badge and filter in both headers, canvas/list parity,
  and reset on zero stars or external focus on a non-starred Marker.
- Callouts and docked editing (#2076): row presses select and focus the pin;
  check card intents and dismissal, label gating, tether placement, and
  editing through the callout or drawer with
  `npm test -- ImageViewer MarkersLayer markerCalloutLayout MarkerCalloutCard MarkerEditDock`.
- Persisted viewer drawers (#2048):
  every viewer drawer's `open`+`pinned` state persists per user in `localStorage`
  across remounts, image changes and reloads (#2048, reversing #2046's
  session-scoped ruling):
  `npm test -- usePinnedDrawerState useViewerPanelState ViewerSidePanel ImageViewer`.
- In-place Board dialog and `?marker=` focus links (#1942):
  `npm test -- BoardDialog useShareableImageState ImageViewer App.test`.
- OSD control portal, gating, navigation, single-fetch integration and embeds:
  `npm test -- ImageViewer SequenceCollectionViewer SynchronizedCollectionViewer`.
- Marker Playback (#2069) — drawer-group/queue construction, bar controls,
  the full-page button swap and dwell/shortcut/pause behaviour:
  `npm test -- markerDrawerGroups MarkerPlaybackBar ImageViewer`; stories:
  `npm run test:storybook -- --run src/components/MarkerPlaybackBar.stories.tsx`.
- Heading bands and Saved-to stacks (#2079):
  `npm test -- ViewerSidePanel ImageMarkersDrawer MarkerFormDialog ImageViewer BoardsPage BoardDialog theme.test`.
  Cover active-tab continuity, heading contrast and disclosure, saved vs
  plain-text destinations, and closing the stacked Board without losing edits.
- Browser stories: `npm run test:storybook -- --run src/components/ImageMarkersDrawer.stories.tsx src/components/ViewerSidePanel.stories.tsx src/components/MarkerFormDialog.stories.tsx`.
- Visually check open groups, label-only and collapsed Public, plus collection
  pane placement and full-page behavior. Run the full frontend/build/lint/format
  and Storybook checks listed above.

- Vitest patterns match by path substring, so `npm test -- api.test` runs
  `api.test.ts`, and `npm test -- useImageActions` runs `useImageActions.test.ts`.
- When in doubt about which files a feature touches, consult the
  [agent feature map](agent-feature-map.md).
- This matrix lists the _most relevant_ tests, not an exhaustive set — always run
  the full suite before merging.

## Board-seeded Collection slots (#1774)

For slot identity, staging, source payloads, renewal or viewport/URL changes run
from `frontend/`:

```sh
npm test -- collectionMembers collectionUtils useAddToCollection useCollectionsData useShareableImageState CollectionSlotViewers CollectionManageDialog SequenceCollectionViewer SynchronizedCollectionViewer BoardsPage CollectionsPage AddToCollectionDialog CollectionCoverPickerModal App.test
npm run test:storybook -- --run src/components/BoardsPage.stories.tsx src/components/SequenceCollectionViewer.stories.tsx src/components/SynchronizedCollectionViewer.stories.tsx src/components/CollectionManageDialog.stories.tsx
```

Then run the full frontend suite, build, lint and format checks. Visually verify
the Board selection toolbar, image-only same-image Sequence filmstrip with accessible labels and
same-image Synchronized comparison. The feature-off stories and data-hook tests
protect legacy payload compatibility; the slot stories use deterministic
saved-coordinate snapshots.

## Saved-view search and archive changes (#1775)

- Run frontend SearchModal, SearchModalSavedViews, CollectionManageDialog,
  collectionMembers and guideSearch tests. Cover feature-off requests/chips,
  title/description search, Board/saved-view navigation, Board and individual-view
  draft staging, empty results and request failures. Preview the SearchModal
  SavedViews story and capture its Board/Marker results.
- Run backend admin_ops, router_admin, collection_slots, snapshot_files and
  processing tests. Exercise all saved-view table links and timestamps with the
  flag off/on, old archives, selective JPEG restore and swap rollback, and retention
  of restored snapshots across same-source tile rebuilds.
- Finish with full backend/frontend suites, frontend build/lint/format and Helm
  lint/regressions. Backup/restore-validation suites are required if their code or
  recovery contracts change; adding admin archive records alone does not alter them.
