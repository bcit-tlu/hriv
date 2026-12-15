# UI behaviour specification

A behavioural spec for HRIV's frontend, so agents modifying UI components have a
contract to validate against (beyond reading code + tests). Uses **Given / When /
Then** where helpful. For tile drag-and-drop reordering specifically, see
[drag-and-drop.md](drag-and-drop.md) — this doc does not re-specify it.

Component tests referenced below live in `frontend/tests/components/`; hook/util
tests live in `frontend/tests/`. See the [agent test matrix](agent-test-matrix.md)
for which tests to run per change, and the [agent feature map](agent-feature-map.md)
for where each feature lives.

---

## Login and local-password session UX

- **Given** a `#password_setup=<token>` fragment, **Then** bootstrap captures it
  before URL synchronization, strips it from the URL, and replaces the current
  session with the password-setup screen in the shared login layout. The setup
  token is never written to persistent storage.
- **When** new and confirmation passwords match and satisfy eight Unicode
  characters / 72 UTF-8 bytes, **Then** setup can be submitted. Success establishes
  the returned session directly. **Sign in instead** discards setup. Error copy
  distinguishes expired/replaced links, disabled accounts, existing passwords,
  validation, and throttling; see [password management](password-setup.md).
- **Given** a local-password, non-OIDC-linked user, **Then** the profile menu
  offers **Change password**, regardless of role. OIDC-linked and passwordless
  users do not see it. The admin-only **Update** action is unchanged.
- **When** a password change succeeds, **Then** refresh `/auth/me`, close the
  dialog, and show a success snackbar. Inline errors preserve the form. If only
  the refresh fails, retry refresh rather than submitting the old password again.
- **Given** `must_change_password` at login/reload, or a protected API response
  with 403 `password_change_required` mid-session, **Then** replace the shell
  with the forced-change screen: no navigation, only password change or sign out.
  An unrelated 403 must not trigger this gate. The same form validation applies;
  successful change plus profile refresh restores the normal shell.

## Role-gated behaviour (who sees what)

Three capability flags in `AuthContext.tsx` drive all gating:

- `canEditContent = role ∈ {admin, instructor}`
- `canManageUsers = role === admin`
- `canViewPeople = role ∈ {admin, staff}`

### Tab / navigation visibility (`AppShell.tsx` — `AppShell.test.tsx`)

| Surface                        | Student | Staff | Instructor | Admin |
| ------------------------------ | ------- | ----- | ---------- | ----- |
| Home                           | ✓       | ✓     | ✓          | ✓     |
| Collections tab                | ✓       | ✓     | ✓          | ✓     |
| Images tab                     | —       | —     | ✓          | ✓     |
| Manage dropdown                | —       | —     | ✓          | ✓     |
| Manage → Categories            | —       | —     | ✓          | ✓     |
| Manage → Programs              | —       | —     | —          | ✓     |
| Manage → Groups                | —       | —     | ✓          | ✓     |
| Manage → Announcement          | —       | —     | ✓          | ✓     |
| Announcements bell / page¹     | ✓       | ✓     | ✓          | ✓     |
| Announcements → filters / New¹ | —       | —     | ✓          | ✓     |
| Manage → Measurement review    | —       | —     | ✓          | ✓     |
| People tab                     | —       | ✓     | —          | ✓     |
| Admin tab                      | —       | —     | —          | ✓     |

¹ Epic #1832; the filter chips / New announcement follow `canEditContent`.

- **Given** a student is logged in, **When** the app bar renders, **Then** only
  Home and **Collections** are shown (no Images, Manage, People, or Admin).
- **Given** the Collections tab, **When** clicked, **Then** it opens the
  unified Collections page (#1629) — a real page tab, no sub-menu; the
  compact drawer shows one **Collections** item. `?page=collections&type=`
  seeds the shared **Type** filter (a missing/invalid `type` means all
  types). Clicking the tab while already on the page clears an open
  collection and refreshes the list.
- **Given** a staff user or a student, **Then** no Manage surface renders
  (every Manage item is edit-content-only; the all-collections table lives
  in the Collections tab's Table view).
- **Given** the deployment has `COLLECTIONS_ENABLED=false` (`GET /api/features`
  → `collections: false`), **Then** the Collections tab/drawer entry is absent
  for every role and `?collection=` / `?page=collections` /
  `?page=manage-collections` open Home instead
  (see [collections.md](collections.md)).
- **Given** a student on a compact (mobile) viewport, **Then** Home and
  Collections stay inline in the app bar (two tabs never collapse behind a
  lone hamburger).
- **Given** a staff, instructor, or admin on a compact (mobile) viewport,
  **Then** every tab — Home and Collections included — collapses into the
  hamburger drawer (the #1121 layout; Manage items are flattened into it).
- **Given** a staff user, **Then** Home + **Collections** + **People** appear — the People page
  renders read-only (no add/edit/delete/bulk controls; filters, sorting, and
  pagination still work).
- **Given** an instructor, **Then** Images + the Manage dropdown appear, but the
  **Programs** item inside Manage is hidden (admin-only) while **Groups** is shown.
- **Given** an admin, **Then** all tabs and all Manage items appear.

> **This table covers navigation/tab visibility only — not API-level access.**
> Tab gating and API authorization are independent. Notably, the **People** tab
> is gated by `canViewPeople` (`AppShell.tsx`), but instructors _can_ still
> list users via the API (`GET /api/users/` is gated by
> `require_role("admin", "instructor", "staff")` in `backend/app/routers/users.py`) — the
> Manage Groups detail panel relies on this. So an instructor not seeing the People
> tab does **not** mean they cannot list users. For the authoritative
> endpoint → minimum-role mapping, see
> [`docs/TESTING.md`](TESTING.md) and the README Role Capabilities table.

> Editor-only actions (edit buttons, upload, bulk operations) are likewise gated
> by `canEditContent`; these are UX gates — actual authorization is enforced
> server-side (see [category-visibility-and-programs.md](category-visibility-and-programs.md)).

---

## Student-visible behaviour

### Browse path & breadcrumbs (`useNavigationHistory.ts` — `useNavigationHistory.test.ts`)

- The current location is a `path` array of category ids from root to the
  current node; breadcrumbs render one crumb per entry.
- **Given** a student viewing a nested category, **When** they click an ancestor
  breadcrumb, **Then** the `path` truncates to that ancestor and the grid shows
  its children. **When** they click a child tile, **Then** its id is appended to
  `path`.
- The rightmost (current) breadcrumb segment shows the category's total
  descendant sub-category and image count in the same `<N sub-categories · M
images> / Empty` format used on category tiles.
- **Given** a background refresh that renames, re-restricts, hides, or
  reparents the current category or an ancestor, **Then** the grid, inherited
  program/group chips and narrowing, hidden state, the Hide/Show Category
  control, the Add Category depth limit, and the Edit Category context
  (including its descendant-incompatibility warning) follow the leaf's live ancestry (`useBrowseData.liveCategoryPath`,
  resolved by leaf id), not the navigation-time `path` entries. If the leaf has
  left the tree (deleted or no longer visible), the scope resolves empty rather
  than falling back to root and the stale `path` is kept (no implicit
  navigation). Otherwise the stored `path` is reconciled to the leaf's live
  ancestry when the tree changes, so breadcrumb labels, the `?cat=` URL, and
  the current history entry follow renames/reparents without adding a history
  entry; links and history entries recorded with stale ancestor ids still open
  the leaf via leaf-id resolution (#1590).

### Category visibility (dual gate)

- A student sees a category only if it passes **both** the program gate and the
  group gate up the ancestor chain (plus the hidden-subtree rule). Empty
  programs/groups on a category = unrestricted on that dimension. Full semantics:
  [category-visibility-and-programs.md](category-visibility-and-programs.md).
- Profile menu shows the student's own **program** and **group** memberships as
  read-only chips (`useUserProfile.ts` — `useUserProfile.test.ts`).

### Image viewer: image details drawer and info drawer (`ImageDetailsDrawer.test.tsx`, `App.test.tsx`)

- **Given** an image opened from Browse in a category, **When** the viewer
  offers Previous / Next, **Then** the sequence contains only that category's
  own images, ordered as in the grid by `sortOrder` and then id; it excludes
  child-category images and collection tiles. At Browse root it instead uses
  `uncategorizedImages` in the same grid order. The sequence is client state,
  not a persisted collection.
- **Given** fewer than two images in that scope, or the selected image is not
  present in it, **Then** no Previous / Next navigation is offered. Otherwise
  the edge buttons and Left / Right keys step without wrapping; there is no
  filmstrip. Endpoints cannot step beyond the first or last image.
- **Given** the shared `ViewerEdgeNav` overlay, **Then** it fades with viewer
  activity and is revealed on keyboard focus, including in OSD fullscreen.
  Fullscreen persists across steps. The document capture listener yields to
  editable controls, focused roving-focus widgets, and open dialogs, menus or
  listboxes; otherwise it handles Left / Right before OSD panning.
- **Given** unsaved canvas edits, **When** a step is requested, **Then** the
  existing unsaved-changes guard applies before navigation. Each completed step
  updates the image URL and browser history, so Back returns to the preceding
  image. Student navigation uses only images already visible to that student;
  backend visibility remains authoritative.
- **Given** a zoomed image with selection rectangles, **When** a step is
  accepted, **Then** the destination opens fitted with its own saved rectangles,
  not the previous image's view. Back restores the preceding image's URL,
  viewport and URL rectangles; cancelling the discard guard keeps the current
  view and edits.

- **Given** the regular image viewer page, **Then** an "i" button sits in the
  top-right corner of the OSD viewport. The "i" matches the bottom-left toolbar icons
  (48px svg with rest/hover/pressed states and a native `title` tooltip) and
  is an OSD control (`ImageViewer`'s `viewportControl`), so it fades with the
  toolbar when the pointer is idle and stays visible while keyboard-focused.
- The "i" button is portaled into a top-right OSD control wrapper and the
  **Image details** panel it opens is portaled into the
  OSD container (`viewer.container` via `ImageViewer`'s `viewportOverlay` prop),
  so they stay usable in OSD full-page mode. Both carry `data-hriv-canvas-ui`
  so the selection tracker skips presses inside them.
- **When** opened, **Then** a right-anchored panel slides in over the viewport
  (it does not resize OSD) listing one field per non-wrapping line — ellipsis
  with the full value in `title`: Copyright, Program(s), Group(s), Created,
  Modified, Dimensions, Size, Measurement, Objective, Original file, File type, and (for
  admins and instructors) Uploaded by. Empty fields are omitted; "No details
  available." shows when none render. The field list is the only scroll
  region; the viewer instructions (a bulleted list: "Scroll or tap to
  zoom", "Drag to move/pan", "Bottom left buttons control view", "Bottom
  right mini-map shows current view") sit under a
  "Viewer controls" heading in a footer pinned to the bottom of the drawer
  and wrap without widening the panel. Created and Modified show
  the long-form date (e.g. "October 15, 2026"); the exact timestamp shows
  in a tooltip on hover, tap or focus (the value is `tabIndex={0}`; other
  fields keep their `title`). When the API sends an instructor note (never
  to students), it follows the field list as its own wrapping
  **Instructor note:** section below a divider, whose lock icon carries the accessible title "Visible to
  instructors, staff and admins"; it replaces the "No details available."
  state when it is the only detail. The panel does not contain the
  description (the info drawer holds it); the standalone view may pass
  collection-membership links via `membership`, rendered below the field
  list after a divider (used with the Markers flag off, where no side
  panel exists).
- **When** the drawer opens, **Then** focus moves to its close button; it
  closes via the ✕ button, the "i" button, or Escape, returning focus to the
  trigger. It does not close on viewport clicks, so users can keep panning.
- **When** the drawer first opens for an image, **Then** source information is
  fetched lazily; closing and re-opening the same image version reuses the
  cached result, while a version change fetches fresh information without
  exposing stale data.
- The drawer's open state persists per user like every viewer drawer: it
  stays open across image changes — rows refreshing to the current image —
  and across remounts/reloads until intentionally closed. In canvas edit
  mode the "i" button is disabled and an open drawer closes; it stays
  closed when edit mode exits.
- The image title and description ride a left-anchored drawer inside the
  viewport — the same `SequenceInfoDrawer` the sequence viewer uses,
  sharing its open state with that viewer, persisted per user as
  `image-info-drawer` and default-open on a fresh
  stack. The mirrored `ViewerPanelToggle` sits in the OSD top-left control
  via `viewportControlLeft` (fading with the toolbar like every canvas
  control) and the card portals into `.openseadragon-container`, so the
  title (`h2`) and full scrollable description stay visible while open in
  normal and full-page mode alike. When closed the card rests translated
  fully off the viewport's left edge; opening slides it in under the icon.
  Canvas edit mode disables the icon and closes the card on entry; it
  stays closed when edit mode exits.
- The collections the image belongs to show as links under "This image is
  in these collections:" — in the side panel's Links tab with the Markers
  flag on (`sidePanelLinksMembership`, like the sequence viewer), or in the
  image details drawer's `membership` slot with the flag off (see
  [collections.md](collections.md)). Each name is a real `?collection={id}`
  anchor: a plain click navigates in-app; a modifier/middle click opens a
  new tab.
- The staff-only instructor note never shows in the info drawer:
  instructors share the viewer on a projector. It shows only in the image
  details (the **i** drawer and the viewer sidebar), in its own section below
  the metadata.
- On the regular image viewer and open collection detail, a closed My
  collections drawer reserves an opaque trigger row in the footer dock and
  `<main>` adds 4px of bottom padding, leaving a 16px gap above the button.
  On every other page where the shelf is visible, `<main>` reserves 68.5px of
  bottom padding at all widths.
- At `md` and up, regular image and loaded collection-detail pages fill the
  viewport; only the OSD viewer frame flexes, with a 260px minimum. If fixed
  content needs more space, the page grows and scrolls. Below `md`, the existing
  70vh / 60vh / 55vh / 34vh viewer heights and page scrolling are unchanged.
- An image at Home stays fitted when its viewer frame resizes, including
  full-screen entry and exit; zoomed, panned, rotated, or flipped views are not
  refitted.

### Viewer: annotations, overlays, measurement (`CanvasOverlay.test.tsx`, `useCanvasAnnotations.test.ts`, `useOverlayPersistence.test.ts`)

- Students view locked overlays and annotations read-only; edit mode and
  measurement tools are gated by `canEditContent`.
- Canvas annotation editing is draft-only until the user clicks **Save & Exit**.
  Fabric changes update the local draft but never autosave. Save collects one
  exact snapshot, persists only `metadata_extra_merge.canvas_annotations`, and
  exits edit mode only after the request succeeds; a failed save keeps the
  draft editable for retry.
- **Cancel**, the canvas pencil toggle, and navigation away from a dirty draft
  discard locally after confirmation. The confirmation offers **Keep Editing**
  and **Discard Changes**. Browser unloads also receive the native unsaved
  changes warning while a draft is dirty. Overlay lock/clear actions do not
  implicitly save a canvas draft.
- View mode renders annotations without bounding boxes. Edit mode renders subtle
  dotted, presentation-only bounding boxes for unselected annotations; selected
  Fabric objects use the solid selection border with visible handles while
  unselected annotations retain their dotted boxes. Presentation guides are not
  persisted in `metadata_extra.canvas_annotations`. The selection chrome
  (`ANNOTATION_SELECTION_STYLE` in `CanvasOverlay.tsx`: 2px black border,
  filled `#263238` corner handles with a white stroke) is applied to every
  annotation object — loaded, drawn, pasted, or toolbar-created — so selected
  objects stay legible over imagery. The dashed guides are black and wrap the
  annotation's painted bounds including its stroke. Arrow annotations inflate
  their Fabric bounding box to include the arrowhead (`ArrowLine` in
  `src/components/arrowLine.ts`), so the selection box and hit area cover the
  whole painted glyph and stay grabbable.
- The canvas annotation toolbar starts flush against the top of the viewer
  frame, horizontally centred. Its left-edge grip handle moves it anywhere
  inside the frame: drag with a pointer (grab/grabbing cursor,
  `touch-action: none`), or focus it and nudge with arrow keys (8px, 32px with
  Shift). The toolbar is clamped so it stays fully inside the viewer bounds;
  `Home` or a double-click on the handle resets to the default position. The
  position persists for the browser session (module-level cache in
  `useDraggablePosition.ts`) and resets on page reload. Starting a drag closes
  any open tool submenu.
- The whole `CanvasOverlay` (view canvas, fabric edit canvas, toolbar, status
  label) is portaled into `viewer.container`, so an annotation session
  survives an OSD full-page transition — previously the overlay stayed under
  `#root`, which full-page hides (#1311). The pencil toggle itself hides in
  full-page, though: entering edit mode is a normal-view action. MUI submenus/dialogs portal to
  `document.body`, so they close on `full-page` transitions rather than
  ending up hidden or detached. Every top-level portaled child is tagged
  `data-hriv-canvas-ui` so the selection `MouseTracker` on `viewer.element`
  can skip gesture capture for overlay UI presses — otherwise the tracker
  captures the pointer to `viewer.element`, retargeting `pointerup`/`click`
  away from toolbar buttons and suppressing the focus that arrow-key nudging
  relies on. When the viewer container changes size during
  edit mode (window resize, full-page transitions, layout shifts) the fabric
  canvas is resized and its objects are re-projected from the viewport-space
  draft, keeping annotations glued to the image.
- The OSD bottom-left control strip and the bottom-right minimap sit flush
  with the bottom edge of the frame: `ImageViewer` applies
  `vertical-align: bottom` to bottom-dock descendants to counter the
  inline-block baseline strut that otherwise lifts them a few px. The
  strip's button order is select (with the clear button stacked directly
  above it), lock, laser, ink, then the canvas pencil-edit toggle last
  (admin/instructor only). The clear-selections button stacks directly
  above the selection button when rectangles exist (operator ruling
  2026-12-09).
- Active and pressed toolbar buttons show a solid `primary.main` red icon
  instead of a pressed tint or outline: every `*_pressed` background is solid
  `primary.main` (#A74A4A), and the selection and canvas-edit toggles swap to
  dedicated `*_active_*` icon sets (`primary.main` rest, `primary.dark`
  hover/pressed) while their mode is on. The lock button shows the locked
  state with the same filled-red scheme (`primary.main` rest, `primary.dark`
  hover/pressed); the lock and clear-overlays buttons are hidden entirely
  until unlocked rectangles exist for them to act on (the lock stays
  visible while locked so it can be unlocked). The fullscreen button swaps
  to inward `exitfullpage_*` arrows while full-page mode is on. In the
  canvas toolbar's tool popovers the fill-mode and arrowhead sub-items all
  render white — the colour swatch border and line-width highlight still
  show the current values.
- Touch pinch gestures use a per-gesture zoom-vs-rotate mode lock. The
  `ImageViewer` intercepts `canvas-pinch` and compares initial finger-line
  rotation against finger-separation change. The dominant motion wins:
  rotation locks `ROTATE` mode, suppresses native zoom, and applies the
  damped `PINCH_ROTATE_SENSITIVITY` delta; separation locks `ZOOM` mode,
  suppresses rotation, and leaves native zoom available. Before either motion
  crosses its activation threshold, both zoom and pan remain available but
  rotation is suppressed. A gap greater than `PINCH_GESTURE_GAP_MS` resets
  arbitration for the next gesture. Covered by `measurement.test.ts`
  (`pinchRotationDeltaDegrees`, `createPinchRotationTracker`).

### Viewer: presentation pointer tools (`ImageViewer.test.tsx`, `presentationTools.test.ts`)

Epic #1876 (user-testing feedback): tools for presenting an image to a room,
armed only while the viewer is in OSD full-page mode. Everything here is
ephemeral — nothing is persisted to metadata, share links, or exports.

- **Given** full-page mode is entered (OSD button or the browser-fullscreen
  handoff), **Then** the laser pointer auto-arms and two buttons — **Laser
  pointer** and **Freehand ink** — appear in the bottom-left dock, and the
  zoom +/-, rotate-left/right, and canvas-edit (pencil) buttons hide —
  full-page is presenter mode; editing happens in normal view (they stay
  in normal view).
  Exiting full-page disarms the active tool, clears all ink, and restores
  the hidden buttons.
- The laser is a glowing green dot (`#00CC00`, ~20–24px halo; green because red vanishes into H&E tissue) with a short fading trail
  (~450ms); the native cursor hides (`cursor: none`) while armed, and the
  dot stays hidden until the first pointer move and again on pointer-leave.
  Mouse navigation stays enabled so the presenter can pan/zoom while
  pointing.
- The ink tool draws solid cyan (`#00E5FF`) ~4.6px round-capped strokes while
  armed (`crosshair` cursor, mouse nav disabled like selection mode).
  Strokes are stored in viewport coordinates and reprojected every frame, so
  they track structures across pan/zoom. Each stroke holds full opacity for
  ~8s, fades linearly to gone at ~10s, and at most ~100 strokes are kept
  (oldest dropped). A press with no drag renders a round-capped dot.
- Laser / ink / selection / canvas-edit are mutually exclusive; a single
  `setMouseNavEnabled` arbiter computes navigation from the active modes. A
  pointer tool never arms over an active canvas edit — it queues behind the
  draft's discard flow and arms when edit mode exits (a "Keep editing"
  answer leaves everything as it was); entering full-page while editing
  queues the laser the same way rather than arming over the Fabric canvas.
- Tracker gestures only start inside `viewer.canvas`: **pointerdown** on the
  OSD control dock or navigator (and any `data-hriv-canvas-ui` element) is
  preprocessed away so a toolbar press can't drop a stray ink dot. The check
  is pointerdown-only on purpose — after pointer capture, move/up events
  retarget to `viewer.element` outside the canvas and must flow through or
  in-flight drags cancel.
- Laser and ink colours are theme tokens (`getPresentationColors`), not
  hard-coded hex; the overlay re-themes on palette switches.
- Mouse click-to-zoom is disabled everywhere
  (`gestureSettingsMouse.clickToZoom: false`); scroll, pinch and touch
  double-tap zoom are unchanged (#1877).
- Both tools are available to every role — presenting is a student activity
  too. Toggle telemetry rides `ui.toolbar_action`
  (`laser_pointer_on|off`, `ink_on|off`).
- Keyboard shortcuts mirror the toolbar: **H** = home, **B** = selection
  box, **L** = laser, **I** = ink — chosen to dodge OSD's own bindings
  (WASD/arrows pan, F flips, R rotates, 0 homes, J/K page). Laser/ink keys
  only respond in full-page (like their buttons); all keys are ignored
  while typing in a field, inside a dialog, or when focus/hover belongs to
  a different viewer on the page.
- The layer is a single `<svg>` appended to `viewer.canvas` at `z-index: 11`
  (above the measurement-label container, `pointer-events: none`), holding
  the ink paths, a pooled set of trail circles, and the laser dot; a
  `requestAnimationFrame` loop runs only while trail points or actively
  fading strokes remain, and opaque strokes wake it with a one-shot
  `setTimeout` at their fade start. Full detail:
  [docs/presentation-tools.md](presentation-tools.md).

### Collections pages + manage table (`CollectionsPage.test.tsx`, `CollectionCard.test.tsx`, `CollectionEditDialog.test.tsx`, `CollectionOwnersDialog.test.tsx`, `CollectionsTable.test.tsx`, `App.test.tsx`)

See [collections.md](collections.md#frontend-behaviour) for the full contract.
All roles, including students, can list, open, and create collections;
edit/delete controls are gated by `permissions.can_edit` / `can_delete`
returned by the API (UX only — the backend re-checks).

- **Given** a user picks **Sequence** or **Synchronized** in the Collections
  page's **Type** filter (or deep-links `?page=collections&type=`), **When**
  `GET /api/collections?type=` resolves, **Then** a fixed-width flex-wrap card grid
  (300px tiles, matching the Browse tile grid) renders one
  `CollectionCard` per summary of that type (cover, name, image count, owners,
  access cue); an empty result shows the empty state (whose
  **Create a collection** link opens the create dialog when no filters are
  active) and a failed request shows a plain error `Alert` with no action.
- **Given** the user switches to a type not yet cached, **When** its list
  request is pending, **Then** the previous type's cards are never shown and
  the list uses its loading spinner.
- **Given** a type has cached rows, **When** the user returns to it, **Then**
  those rows appear immediately while that type is revalidated.
- **Given** the user re-picks the already-active type, **When** the list
  remains open, **Then** that type is revalidated once.
- **Given** the user navigates from a collection detail back to the list with
  browser Back, **When** the list is restored, **Then** its active type is
  revalidated.
- **Given** a `CollectionCard`, **Then** the type icon sits left of the
  title (the category folder-icon spot), **Move** and **Set cover image**
  actions sit in a top-right cover overlay (the CategoryTile
  scrim convention, #1554 — Set-cover mirrors that tile's image-icon
  button), **Edit** is a pencil right of the title, and no
  Delete affordance or owner reference exists on the card (#1567).
- **Given** a card whose `permissions.can_edit` is true, **When** the user
  clicks **Set cover image**, **Then** `CollectionCoverPickerModal` radios
  over the collection's visible members (loaded via `GET
/api/collections/{id}` — summaries carry none) and **Save** PATCHes the
  cover fields: the leading **None** row sets `cover_blank` (the tile
  renders the type-logo placeholder like an uncovered category), the
  **Automatic** row clears both states back to the first-member fallback,
  and a member row pins `cover_image_id`.
- **Given** the unified Collections page, **Then** a shared `FilterBar` sits
  above the Cards/Table/Graph views with popover facets: **Name** (debounced
  server-side `q=` text over name/description/owner in Cards/Table — dims
  non-matching graph nodes), **Type** (single-select; `?type=` still seeds
  it), **Owner** (**My collections**, named owners for non-students from
  `GET /api/collections/owners`, _No owner (orphaned)_ for admins),
  **Visibility** (multi-select
  Private/Public/Restricted, server-side `visibility=`, also dims
  non-matching graph nodes), **Scope** (multi-select
  Student-curated/Instructor-admin-curated — server-side
  `student_curated=` splits the scope-cluster badge rows from the rest;
  also dims non-matching graph nodes) and **Category**
  (multi-select ancestor-aware, server-side `category_id=`). A **Clear all**
  action and deletable summary chips appear while any facet is active.
- **Given** the Cards or Table view (#1631), **Then** the list is
  server-paged — `page`/`page_size` params and the `X-Total-Count` header
  drive a shared `TablePagination` footer (also under the Cards grid),
  rows-per-page persists per user
  (`hrivpref:rows-per-page:collections:user:<id>`, options
  5/10/25/50/100/200), and filter/sort/page-size changes reset to page 1.
  Background refresh re-fetches the current page, and bulk selection
  survives page changes (the count includes off-page rows). The Graph view
  instead requests the full visible set unpaged.
- **Given** the user is on the Collections page (list or an open collection
  detail), **When** they click the already-selected **Collections** tab,
  **Then** the detail closes and the list re-renders — `onTabChange` is
  re-invoked because `Tabs onChange` cannot fire on an unchanged value.
- **Given** the Table view, **Then** the FilterBar shows **Choose columns**
  (table view only) opening the shared `ColumnVisibilityDialog`: 13 columns
  (Cover, ID, Name, Type, Scope, Description, Category, Images, Owner,
  Programs, Groups, Created, Updated) with per-user persisted
  visibility and order; default visible set is Cover, Name, Type, Category,
  Images, Owner, Updated. Every column except Cover,
  Programs and Groups sorts server-side (`sort=`/`direction=`);
  ID/Images/Created/Updated open descending and ties break on id.
- **Given** the Cards/Table/Graph toggle, **Then** the view choice is held in
  memory only — the page always loads on Cards (order and Shared-only still
  persist per user).
- **Given** the Graph view, **Then** the stats caption, order toggle,
  Shared-only toggle and an outlined **Fit graph** button sit in a toolbar
  row above the canvas (no control overlays the drawing area); the legend is
  always expanded inside the canvas ("Node size reflects image count"
  subtitle), a "Scroll or pinch to zoom, and drag to pan." hint sits
  right-aligned just below the canvas, node labels grow/shrink with zoom
  (12px floor), and the empty state and tooltip stay inside the canvas.
  While any on-screen collection is student-curated, the legend also lists
  "Student collection" with the marble-disc badge swatch — student-curated
  nodes (including the dialog hub) render the badge artwork (paper disc,
  `#5B7A8A` marbling and rim) in place of the type fill.
- **Given** the Graph View dialog, **When** the user switches the order,
  **Then** the rebuilt model refits the view (animated); the page-level graph
  keeps its transform on model rebuilds.
- **Given** the list, **When** the user picks
  **My collections** or a named owner in the **Owner** popover, **Then** the
  list re-fetches with `mine=true` / `owner_user_id=` or `owner_program_id=`;
  the facet is single-select, so selecting **My collections** clears any owner
  choice (nothing is disabled).
- **Given** a student, **Then** the **Owner** popover contains only
  **My collections** — no named-owner options — and `owner_user_id` /
  `owner_program_id` are never sent; admin, instructor and staff get the
  named-owner options.
- **Given** an admin, **Then** the Owner popover also offers _No owner
  (orphaned)_ (`orphaned=true`); **Given** any other role, **Then** that option
  is absent and `orphaned` is never sent.
- **Given** the user clicks **New collection**, **When** they enter a name,
  pick a type and a **Visible to** level and press **Create**, **Then**
  `POST /api/collections` is sent with `image_ids: []` and the new card
  appears in the list.
- **Given** the create/edit dialog, **Then** access is a **Visible to**
  audience radio — `AccessLevelField` (#1982, split in #2028): **Private**
  (only you / only owners), **Restricted** (specific programs and groups)
  and **Public** (everyone) — plus the visibility state trigger beside
  the dialog title (`VisibilityStateMenu` on the collection and image
  dialogs, `HideShowButton` on the Board, Marker and category dialogs):
  **Visible**/**Hidden** opens the Hide/Show menu. The control toggles
  `hidden`; the radio
  writes `visibility`. Audience and picks stay editable while hidden — the
  flag only suppresses from students. `private × hidden` is unreachable by
  mutual exclusion: the **Private** radio greys while hidden, the
  visibility control greys while **Private** is selected — no auto-flip,
  no captions.
  Labels carry `AccessCue` glyphs in parentheses — a lock for Private —
  after the bolded level word; none for Restricted or Public.
- **Given** a student or staff user in the dialog, **Then** the **Restricted**
  option and the Hide button are not offered; **Given** an admin or
  instructor, **When** they choose **Restricted**, **Then** program and
  group chip pickers appear and **Create**/**Save** stays disabled until at
  least one is selected. The create's default audience is **Private** —
  going public is a deliberate pick — except a curator while
  `access_levels` is off, who is not offered Private at all and whose
  create default stays hidden (staff-only).
- **Given** an instructor in the restricted pickers, **Then** only programs
  they belong to and groups they manage are selectable (others are disabled),
  except scope already attached to the collection, which stays removable.
- **Given** a card whose `permissions.can_edit` is true, **When** the user
  clicks **Edit**, **Then** the dialog opens pre-filled with the full record
  and the type is shown as a read-only chip; **Save** sends `PATCH` with the
  current `version` in the body.
- **Given** the caller lacks `can_change_scope`, **Then** the audience
  options disable — the header Hide button stays clickable when the caller
  also has `can_hide` (the hidden-only curatorial carve-out) — with a
  caption naming the roles that can change the audience.
- **Given** a filed collection's edit dialog, **Then** the **Private**
  option stays selectable (a Private item never enters Browse) and picking
  it reveals an info note under the option pointing at the **Category**
  picker while **Save** greys — the conflict-as-note rule; picking
  **Private** on an unfiled one locks the picker itself.
- **Given** a collection filed under a hidden category, **Then** the header
  button reports the inherited state disabled as "Hidden by Category" — the
  image edit dialog's locked-state contract.
- **Given** the edit `PATCH` returns **409**, **Then** the dialog shows the
  "modified by another user" message with a **Reload** action that re-seeds
  the form from the current record in the error `detail`.
- **Given** an open edit dialog on a collection whose
  `permissions.can_delete` is true, **Then** a **Delete Collection** button
  sits at the bottom of the dialog (#1554 — the `EditImageModal` pattern);
  **When** clicked once it arms ("This action cannot be undone. Click again
  to confirm."), **When** clicked again `DELETE /api/collections/{id}` is
  sent; a failure keeps the dialog open with the API message.
- **Given** the user opens a card, **Then** the URL becomes
  `?collection={id}`; a `sequence` collection mounts the sequence viewer
  (#1416, below) and a `synchronized` collection mounts the synchronized
  viewer (#1417, below).
- **Given** a `?collection={id}` URL is loaded or restored via back/forward,
  **Then** the collections page for that collection's type opens on it;
  **Given** the API
  returns **404**, **Then** the not-found `Alert` with a back-to-list action
  is shown instead.
- **Given** a collection whose `permissions.can_transfer` is true, **Then** an
  **Owners** action appears in its card overlay, a pencil beside the detail
  header's owner name, and its manage-table row; **Given**
  it is false, **Then** none of the affordances render.
- **Access cue (#1979).** The shared `AccessCue` component renders the
  access level on every collection and Board tile, list row and detail
  header, extending the category "no chip" rule: a **Private** item shows a
  grey lock cue, a **Hidden** item a grey eye-off cue, a **Restricted**
  item shows no cue of its own when program/group chips render beside it
  (an unscoped restricted row keeps the fallback cue), and a **Public**
  item shows no cue at all — no chip means the item has no restriction of
  its own. Dense rows (the table's Scope cell, the Marker-form Board
  picker rows) use the compact icon variant with a tooltip and an
  accessible name; tiles keep their own hidden treatment (greyscale + the
  eye-off marker by the name) so a tile suppresses the cue only when the
  derived level is Hidden itself — a hidden private tile still shows the
  lock (private ranks over hidden), matching table and detail.
  Students see cues only on items they own (a user owner-row).
- **Given** a collection created or co-owned by a student
  (`student_curated` in the API payload), **Then** the marble-disc badge
  (`#5B7A8A`, `StudentCollectionBadge`) marks it at the bottom-right
  corner of the tile's cover image — and the same disc doubles as the
  student-person marker across the app: `UserName`/`OwnerNames` prefix
  any displayed user's name with it when that user's `role` is
  `student` (the "Managed by" line, the table's Owner column, the
  owners dialog caption and user picker, owner facet options and the
  active-filter chip, search results, board owner lines, announcement
  authors, the image drawer's "Uploaded by" via `uploaded_by_role`,
  group member pickers, the People table's Name column, and the profile
  popover). `minimal` tiles (the My Collections drawer) drop every
  metadata row, so they never render it.
- **Given** any user opens the Collections tab's **Table** view, **Then** a
  table of every API-visible collection renders (cover, ID, name, type,
  compact access cue, description, category breadcrumb, image count, owner with a
  "You" chip and the student-disc name prefix, programs, groups, visibility switch,
  created, updated, actions) filtered by the shared filter bar, with
  sortable columns,
  per-user persisted column visibility and ordering via **Choose columns**
  — default cover, name, type, category, images, owner,
  updated, plus
  visibility for admins/instructors; students are never offered the
  visibility column — and pagination (#1554, #1567). Hidden and
  category-hidden rows dim; row click opens the collection; Edit and
  Manage owners sit in the row menu. **Given** an old
  `?page=manage-collections` link, **Then** the Collections page opens on
  Table and the URL becomes `?page=collections`.
- **Given** a curatorially hidden collection row, **Then** its cells render
  dimmed/greyscale like an inactive image row on Manage Images (#1567); the
  **Visibility** switch (shown where `canHide`) PATCHes `hidden` and the
  cover thumbnail always opens the collection view.
- **Given** a collection filed under a hidden category, **Then** the row
  renders the same dimmed/greyscale treatment (the hidden-subtree rule
  already keeps it out of student view); the **Visibility**
  switch is disabled — mirroring the image table's category-hidden rows —
  and the name carries no marker icon: `VisibilityOff` is reserved for the
  collection's own hidden flag (the image/category tile convention) —
  and in **Bulk Edit** the visibility switch disables when the whole
  selection is category-hidden or the chosen target category is hidden —
  a toggle flipped before the switch locked is dropped from the save, so
  only the refile applies (same rule as `BulkEditImagesModal`).
- **Given** a collection filed under a hidden category, **Then** its card
  (Browse tile grid and the collections-page grid alike) desaturates — the
  same desaturation a curatorially hidden card gets, but **without** the
  eye-off marker, which is reserved for the collection's own hidden flag —
  and its detail header greys the action
  controls (the locked **Hidden by Category** state shows in the edit
  dialog's header); the sequence
  filmstrip desaturates too.
- **Given** the `accessLevels` flag and an admin on the Collections or
  Boards & Markers page, **Then** the filter bar shows an **Admin
  view** toggle (#1985); no other role sees it, the
  state is session-only, and toggling it puts `admin_access=true` on the
  list fetches while per-row follow-ups (detail, writes, thumbnail
  renewals, the owners facet, bulk operations) carry the flag for
  elevated rows — Private items the admin does not own — even after the
  toggle is switched back off, so an opened item stays readable. An
  opened elevated collection or board shows an info banner ("only its
  owners can see it"), while pickers stay isolated: the save-to-board
  destination list, the collection member picker, and the image-viewer
  marker surfaces never emit the flag nor receive elevated rows.
- **Given** a staff user on the manage table, **Then** every API-returned row
  shows and the row's **actions** (⋮) menu follows `permissions` — View
  always, Edit only where `canEdit` or curatorial filing applies,
  and never Owners/Delete; **Given** an admin or instructor, **Then**
  (where `canTransfer`) Owners is also offered. No row carries a Move action
  — category filing lives in the edit dialog's category picker (#1566).
- **Given** the owners dialog is open (`CollectionOwnersDialog`), **Then** a
  **Program / User** radio row picks which pane edits: the **User** pane
  shows a checkbox table (Name, Email, Program) with current owners
  pre-checked under a _CURRENT OWNERS_ caption; the **Role** popover button
  scopes the list — _Students_ (default) and _Instructors_ for instructors,
  plus _Everyone_ for admins; in the _Students_ scope an optional
  **Program** filter button narrows the search
  (`GET /api/users/?role=&program_id=`). **Change Owner(s)** PUTs the
  checked set.
- **Given** the **Program** pane, **Then** the programs render as outlined
  single-select chips — clicking one stages it as the filled, deletable
  chip whose delete icon reverts it to outlined; for instructors the chips
  list only their own programs. Assigning a program clears user owners
  server-side; **Change Owner** POSTs `/transfer`.
- **Given** the staged result would leave no user owner and no program
  owner, **Then** confirm stays disabled (orphan guard); **Given** the API
  returns **403** / **409** / **422**, **Then** the message stays inline in
  the open dialog. Each pane commits only its own endpoint.
- **Given** an admin viewing the owner facet's _No owner (orphaned)_ list,
  **When** they open a card's **Owners** action and assign an owner, **Then**
  `PUT /api/collections/{id}/owners` is sent and the card leaves the
  filtered list.
- **Given** the collection detail, **Then** below the top container the
  second row shows the visibility cue on the left — there is no type pill
  on the detail header (tiles and the manage table still carry the shared
  `CollectionTypeChip`) — and — when `restricted` — a chip per
  attached program and group sits right after the breadcrumb; the owner
  line ("Managed by program _X_" or "Managed by _A, B_" —
  `describeCollectionOwners`, `No owner` when orphaned, with the
  transfer-horizontal owners icon beside it
  when `canTransfer`) sits right-aligned on the header's second row — the
  sequence-only text **Show/Hide thumbnails** toggle
  (persisted per user) at the far right —
  and the description renders on the left beside the cue. **Edit** is a
  pencil on the final
  breadcrumb item, like Edit Category — there is no right-side Edit button
  (#1567). Hidden state shows through greyscale
  plus the **Hidden** access cue — the header is a detail surface, so the
  grey eye-off cue renders there even though a tile would rely on its
  eye-off name marker alone (#1979).
- **Given** a collection detail is open (#1559, #1564), **Then** the header
  mirrors the image view's top container — no `<h1>` title; the
  `MuiBreadcrumbs` of its filed location (Home icon + category ancestors +
  the collection name as the current item followed by a muted `(N images)`
  count — matching the image viewer, which renders **Home / ‹image name›**
  at the root — and there is no "All collections" back link) shares one row
  with the action buttons on the right; each breadcrumb link navigates
  Browse to that spot. Deep paths collapse like the image view's breadcrumb:
  beyond two ancestors the leading categories hide behind a "…" crumb
  (`Skipped categories:` aria-label + tooltip naming them) and only the
  filed category stays a link; every crumb ellipsizes at the shared
  `breadcrumbItemTextSx`/`breadcrumbCurrentTextSx` caps. **Then** the
  header follows the #2150 authoritative split — state with the metadata,
  actions right: the one-click hide/show control (#2147) renders as the
  shared `VisibilityStateMenu` state trigger (`Collection visibility:
Visible` / `Hidden`, locked "Hidden by Category" under a hidden
  category, gated on `permissions.canHide`) after the edit pencil and
  before the restriction chips; the right cell holds the visible action
  buttons — **Graph View** (outlined;
  read-only, shown to everyone on a synchronized detail, #1630; on a
  sequence detail it lives in the viewer panel's **Links** tab instead)
  and **Manage Images**
  (`canEdit` — a solid contained button — opens `CollectionManageDialog`
  for reorder/add/remove, #1566). Upload-into-collection has no header
  button — it lives in the member manager's title row (#2101). The Manage-structure row-menu verbs
  (**Move collection**, **Convert to personal collection** →
  `ConvertToPersonalCollectionDialog`, **Convert to category** —
  filed sequence + canEdit → `ConvertToCategoryDialog` — the endpoint
  needs the filed parent as destination and rejects synchronized
  collections outright), and **Delete collection**
  (canDelete → `DeleteCollectionDialog`) — all reachable only from the
  Manage-structure row `⋮`, not the detail header. The header row shares the
  browse/image headers' metrics exactly — `body2` crumbs, the same
  collapsed-path "…" treatment, a 36.5px row minimum, and the same
  action-cluster gap.
  **Edit** (`canEdit`) is a pencil on the final crumb, and an owners
  pencil sits beside the owner name
  (`canTransfer`). The header's visibility control (#2147) is the shared
  `VisibilityStateMenu` state trigger — sitting after the edit pencil and
  before the restriction chips, the #2150 metadata column — gated on
  `permissions.canHide`, locked with a
  "Hidden by Category" label under a hidden category, and disabled on
  private collections; its **Hide collection** / **Show collection**
  menu items PATCH `hidden` with the OCC version and
  Show still routes through `ShowItemConfirmDialog`, naming the
  audience the show restores (a Private collection confirms nothing —
  showing restores no student audience, #1982). The Edit dialog's
  `VisibilityStateMenu` keeps the same semantics when hiding rides a draft
  Save instead. The
  table's per-row Visibility switch keeps direct hide/show on the list.
  Filing also stays in the edit dialog's category picker
  (#1566); the structure row `⋮`'s **Move collection** item opens the same
  `MoveCollectionDialog`.
- **Given** a curatorially hidden collection, **Then** non-students see it
  everywhere with the desaturated card treatment and a `VisibilityOff`
  marker (card name, Collections table Name cell); students see it only if they own it — for everyone else it is
  absent from lists/Browse/search and `GET` answers **404**.

#### Collections in the Browse tile grid (#1529)

(`SortableTileGrid.test.tsx`, `useBrowseData.test.ts`,
`useCategoryActions.test.ts`, `MoveCollectionDialog.test.tsx`,
`CategoryTile.test.tsx`, `App.test.tsx`)

- **Given** `COLLECTIONS_ENABLED` is on, **Then** collection tiles render in
  the Browse tile grid beside categories and images — filed collections
  inside their category's scope only; unfiled collections are not Browse tiles —
  using the shared `CollectionCard` inside the standard sortable tile.
- **Given** the flag is on or off, **Then** Browse never fetches an unfiled
  collection queue; the root grid has no collection tiles. Filed collection
  tiles render only inside their category's scope when the flag is on.
- **Given** the flag is off, **Then** no collection tile renders anywhere in
  the grid, and a scope containing only collections is not treated as pending
  work.
- **Retired (#2102; flag removed in #2104).** The bottom-left
  **My collections** drawer (#1608) no longer renders on any surface —
  its owned feed became the unpaged My Collections page content (the
  "Collections page" section below).
- **Given** an admin or instructor, **Then** collection tiles offer **Move**
  (`MoveCollectionDialog` or drag onto a category tile's move zone) and the
  edit dialog's category picker refiles the collection — both regardless of
  `permissions.can_edit`; **Given** a student or staff member, **Then** no
  collection move UI renders.
- **Given** a collection move (dialog or drop), **Then** an unchanged
  destination no-ops; otherwise the category tree refreshes, only non-null
  source/destination tile-order scopes invalidate, and an undo snackbar
  re-posts the previous category with the version from the move response.
  Moving to `null` unfiles the collection, removes its tile from Browse, and
  shows the snackbar **Removed “<name>” from Browse**.
- **Given** a collection opened from a Browse tile, **Then** the URL carries
  `?collection={id}&cat={path}` — or `?collection={id}&from=browse` when the
  scope is the param-less root (#1592) — and the error-state close action
  returns to the originating scope; the detail breadcrumb always shows the
  collection's _filed_ location (#1559). **Given** a
  `?collection={id}` link without `?cat=` or `?from=browse`, **Then** the
  detail opens in the Collections list context as before.
- **Given** a category containing collections, **Then** its tile detail line
  includes `N collections` summed over descendants; **Given** a Browse scope
  holding only collections, **Then** the empty-state message does not render.
- **Given** an unfiled collection, **Then** it remains available in
  collection-management views and the `uncategorized=true` API queue, but
  does not appear in Browse or the root tile-order scope. A top-level
  category such as **Featured** is the way to feature a collection near the
  top of Browse.
- **Given** a private collection is filed into a non-null category, **Then**
  the filing dialog shows a warning (not a block — the backend itself
  refuses with 422 `private_collection_filed`):
  “This collection is Private — only its owners can see it, and it cannot be
  filed in a category. Remove the category or choose a different level.”
  The warning also appears in Bulk Edit when a changed non-null destination
  includes private selections. Public collections and an unfiled destination
  show no warning. (The Edit Collection dialog no longer needs it — its
  **Private** level disables on a filed record and picking it on an
  unfiled one locks the **Category** picker, #1982.)
- **Given** a collection filing picker, **Then** its null option reads
  **None. Access in Collections.** in Move, Edit, and Bulk Edit;
  the shared picker default reads **None (top-level) category** (#2102
  follow-up — standardized across the image and collection pickers). The
  Move dialog says:
  “File “<name>” into a Browse category. Collections that aren't filed don't
  appear on Browse.”
- **Given** a private selection is filed in Bulk Edit, **Then** the warning
  reads “${privateCount} of the ${total} selected collections are Private.
  Private collections are only visible to their owners and can't be filed
  in a category.”
- **Given** a collection is unfiled, **Then** **Add to collection** remains
  available for adding images; students no longer have the former root-tile
  drag-add path onto their own collections.
- **Given** a collection whose members are all restricted (`member_count > 0`
  but no visible `images`), **Then** the detail header and both viewers show
  the "All images in this collection are currently restricted." notice;
  **Given** `member_count` is `0`, **Then** the ordinary empty-collection
  copy renders instead.
- **Given** an image dragged onto an editable collection tile's near half
  (#1530), **Then** an "Add to collection" overlay appears and the drop adds
  the image as a member with a snackbar offering **Undo**; **Given** the
  image is already a member, **Then** an informational snackbar reports it;
  **Given** the add would exceed the synchronized 4-image cap, **Then** an
  error snackbar names the limit. **Given** the collection is not editable
  (`permissions.can_edit` false) or the drag source is a category or
  collection tile, **Then** no add zone is offered — the far-half reorder
  behaviour is unchanged. The add zone is ownership-gated, not curatorial:
  a non-`canEditContent` viewer who owns a collection sees it and gets
  drag-only image tiles (draggable toward the zone, never reorder targets);
  move, reorder, and category filing stay `canEditContent`-gated.

### Sequence collection viewer (`SequenceCollectionViewer.test.tsx`, `useCollectionsData.test.ts`, `useShareableImageState.test.ts`)

See [collections.md](collections.md#sequence-collection-viewer-1416) for the
full contract. Mounted by the collection detail for `sequence` collections;
always read-only (`canEditContent={false}`).

- **Given** a sequence collection is open with no `?item=`, **Then** the
  thumbnail filmstrip renders _above_ the viewer (#1564) with the `1 of N`
  position readout right-aligned on its edge, and the first member
  renders with the left-anchored **info drawer** inside the viewport
  (member name `h2` plus the full description — the pair share one
  scrollable region so an oversized title can be scrolled past —
  the instructor note never shows here). The header's
  **Hide thumbnails** toggle removes the strip. The edge-overlay
  **Previous** button starts disabled, and the member's canvas annotations /
  locked overlays / measurement show read-only.
- **Given** the sequence info drawer, **Then** it mirrors the right viewer
  panel — a left-anchored square translucent card (the 55% black and blur
  of the viewer's translucent buttons). The mirrored panel icon sits alone
  at the corner inside the OSD top-left control — one spot opens and
  closes the drawer — and fades in and out with the OSD toolbar like every
  canvas control. The card itself hangs inside `.openseadragon-container`,
  outside the fading control, so it stays visible for as long as it is
  open; its translucent surface runs beneath the icon's corner column so
  the open unit reads as one rectangle and the button needs no surface of
  its own while open. When closed the card rests translated fully off the
  viewport's left edge. Opening slides the card in under the icon; closing
  slides it left past the icon and off the edge. A remount that finds it
  already open (image step, page load) shows it instantly. The scrollable
  text region keeps a subdued focus ring for keyboard users and a
  thin low-contrast scrollbar when text overflows. Escape or the icon
  closes it, and its open state persists per user like every viewer
  drawer (default open on a fresh stack).
- **Given** a sequence filmstrip, **Then** thumbnails show images only, with no
  visible per-thumbnail captions. Each button retains its `Go to {slot label or
image name}` accessible name, including for multiple saved views of one image;
  the info drawer inside the viewport is unchanged.
- **Given** the sequence viewer's right panel, **Then** it is the tabbed
  `ViewerSidePanel` — **Markers** (only when the markers flag is on),
  **Links**, **Image details** — opened by the viewport's right-edge
  panel toggle; its open state and last tab persist per user and are shared
  with the standalone image viewer. The paper
  alone slides over the right edge; the same panel glyph sits at the
  header row's right edge as the close control, while the corner's own
  translucent toggle shows whenever the panel is closed. **Links** stacks
  its content left-aligned: **Share View** (copies the shareable URL,
  toast inside the viewport) with its caption below, then **Graph View**
  with its own caption, then a "This image is also in these collections:"
  list linking to each OTHER collection the current member belongs to (the
  open collection is excluded — its link would reset the sequence to the
  first slide) — with no
  instructive footer; **Image details** holds the
  member metadata rows. Its header row carries an **Edit image details**
  pencil beside the heading for users with image-edit capability (opens
  the image's edit-details dialog) and the right-aligned **Open** action
  (launch icon → the normal `?image={id}` view). A panel left open
  keeps showing the current member's details as the sequence steps. When
  no member can render but the collection does hold images (all failed or
  all restricted), the empty-state alert carries the **Graph View** action
  instead so the collection graph stays reachable; a truly empty
  collection's notice renders no action — there is no graph to reach
  (#2102 follow-up).
- **Given** the sequence viewer is in OSD full-page mode, **Then** an
  independent filmstrip bands the frame's top edge to edge — always
  visible regardless of the Show/Hide thumbnails preference — with the
  same `Go to {name}` thumbnails and right-aligned position readout. The
  strip lives above the viewport: the image container insets its top edge
  below the band (`viewportTopInset`), so the corner docks, the info-drawer
  card, and everything else inside the container start at the image
  area's top; the open side panel drops to the same line (`topInset`).
- **Given** the filmstrip in either mode, **Then** each thumbnail carries
  its 1-based sequence position as a small translucent corner chip at its
  bottom-right — decorative only, `aria-hidden`.
- **Given** the filmstrip overflows its width, **Then** a round **Scroll
  thumbnails right** arrow overlays its right edge (and **Scroll thumbnails
  left** on the left once scrolled); each arrow shows only while thumbnails
  lie off-screen that way, a click smooth-scrolls 80% of the strip, and both
  stay out of the tab order (#1995). When every thumbnail fits, no arrows show.
- **Given** `?collection={id}&item={image_id}`, **Then** the viewer opens on
  that image; a non-member `item` id falls back to the first image and
  `?item=` without `?collection=` is ignored.
- **Given** a sequence collection opens, **Then** the viewer region
  autofocuses (#1564) to reveal the edge nav, and ← / → step the sequence
  from a document-level binding (#1567) — they keep working after a dialog
  closes, after clicking a chevron or thumbnail, or when focus sits
  anywhere else on the page. Switching
  images does not re-steal focus, but opening another collection focuses
  it again.
- **Given** the pointer enters or moves over the viewer frame, **Then** the
  lightbox-style **Previous** / **Next** chevrons fade in on the left/right
  edges inside the viewer container — so the right chevron rides the
  shrinking image edge in lockstep as the side panel opens and closes;
  **Then** after ~2 s idle or on pointer leave they fade out again
  (keyboard focus also reveals them).
- **Given** the sequence viewer is in full screen, **Then** the same
  **Previous** / **Next** chevrons fade in on pointer activity over the
  viewer and step the sequence without leaving full screen (#1841).
- **Given** the user clicks **Next** / **Previous**, a strip thumbnail, or
  presses ← / → while the collection page is open, **Then** the current image
  changes, the position readout and `?item=` URL update, and the viewer
  remounts (keyed by image id — no viewport bleed).
- **Given** focus is in an input / textarea / select / textbox, on a
  roving-focus widget (tablist, tree, radio group, slider), **or** a
  dialog, menu or listbox is open, **Then**
  arrow keys do not navigate.
- **Given** **Open image** is clicked, **Then** the normal `?image={id}`
  view opens where annotations can be edited.
- **Given** the current image's tiles fail mid-session, **Then** the error
  snackbar fires, that thumbnail dims/disables, and the viewer skips to the
  nearest still-available image; when all members have failed, an error
  `Alert` replaces the viewer.
- **Given** the collection has no visible images, **Then** an info `Alert`
  says "This collection has no images." Editable collections add the
  **Manage Images** instruction; collections with restricted members retain
  the restricted-member message.
- **Given** `permissions.can_edit`, **Then** a **Manage Images** button
  opens the "Manage Collection Images — {name}" dialog of filmstrip-size
  thumbnails;
  dragging reorders, the per-tile corner control removes members (tooltip
  "Remove image"), a
  **Multi-select** toggle multi-picks members for a staged
  dialog-wide **Remove N Selected Images** button, and a
  **Search for images** button opens the search picker — all staged in a local
  draft that leaves the page behind untouched until **Done** PUTs the whole
  member id list with the collection `version`; **Cancel** closes without
  saving (a dirty draft asks to discard first). Non-editors never see the
  button.
- **Given** the collection is synchronized, **When** the Manage dialog
  opens, **Then** it is narrower (`maxWidth="sm"`) and renders a position
  map mirroring the viewer — two members side by side, three or four in a
  2×2 grid with any unfilled cell shown as a dashed **Empty** slot — each
  slot numbered by pane position (#1614). **When** a member is dropped on
  another, **Then** the two swap positions and the others stay put; Done
  commits the slot order as the member id list.

### Synchronized collection viewer (`SynchronizedCollectionViewer.test.tsx`, `useCollectionsData.test.ts`, `ImageViewer.test.tsx`)

See [collections.md](collections.md#synchronized-collection-viewer-1417)
for the full contract. Mounted by the collection detail for `synchronized`
collections; both panes are read-only `ImageViewer`s
(`canEditContent={false}`) showing stored annotations, locked overlays and
measurement metadata. The view controls (Showing note, **Restore default
view**, **Set as default view**) portal into the detail header beside the
collection description rather than a blocking band above the panes (#1683).

- **Given** a synchronized collection with two or more visible members,
  **Then** up to four render as panes — side by side for two, a 2×2 grid for
  three or four (each pane captioned with the member name as an `h2`, when
  the member has a description a **Description:** label plus the text
  clamped to one line, followed for staff by a lock-marked **Instructor
  note:** cell when set — either "…more" opens the description/instructor-note
  `ViewportDialog` centered over that pane (#1686) — and an **Open image** →
  `?image={id}` action) — and, when
  more than four are stored, a "Showing _N_ of _M_" note appears.
- **Given** the user pans, zooms or rotates any pane, **Then** every other
  pane follows with `immediately=true`, shifted by that pane's offset from
  the armed baseline, and followers never lead the sync (no oscillation).
- **Given** the collection's `viewport_state` matches
  `{ "<image_id>": {zoom, x, y, rotation} }`, **Then** each pane opens at
  its saved position so every pane returns to where it was saved — the
  relative offset between saved entries is the alignment around different
  highlights; entries that don't match the shape are ignored.
- **Given** `permissions.can_edit`, **Then** a **Set as default view** button appears (#1610)
  and clicking it PUTs every rendered pane's current viewport as
  `viewport_state` with the collection `version`; a failure surfaces
  `userMessage` on the snackbar. Non-editors never see **Set as default view**.
- **Given** the **Restore default view** button (everyone), **Then** it stays
  disabled until a view has been saved (#1567); **When** clicked, **Then**
  every unlinked pane is re-linked (#1684), each pane re-applies its saved
  position and the link baselines re-arm.
- **Given** each pane's **link** button stacked under the image-details
  trigger in the viewport's top-right OSD control
  (#1564 — a link icon when linked, link-off when unlinked), **Then**
  panes start linked; **When** a pane is
  unlinked, **Then** it pans/zooms/rotates independently — it neither leads
  nor follows the linked panes; **When** re-linked, **Then** the baselines
  re-capture the current alignment so the pane rejoins without snapping.
- **Given** `(orientation: portrait)`, **Then** a full-area hint
  ("rotate your device") covers the pane area while the viewers stay mounted
  underneath, and rotating back restores the exact view.
- **Given** fewer than two visible members (or fewer than two whose tiles
  survive), **Then** a fallback alert shows the ordered member list with
  per-row **Open image** buttons; members whose tiles fail mid-session are
  skipped so the surviving panes slide forward.

### "Add to Collection" from the image view (`AddToCollectionDialog.test.tsx`, `useAddToCollection.test.tsx`, `App.test.tsx`)

See [collections.md](collections.md#add-to-collection-from-the-image-view-1415)
for the full contract. Available to every authenticated role; the dialog only
lists collections the API marks `permissions.can_edit` (UX gate — the backend
re-checks).

- **Given** the collections flag is on and an image is open, **When** the
  viewer action bar renders, **Then** an **ADD TO:** caption pairs with an
  outlined **Collection** button (accessible name `Add to collection`) —
  the same caption-plus-button grouping the browse toolbar's **CREATE:**
  uses (#2150) — beside **Share View** (outlined; present until the Links
  drawer ships behind the markers flag) for every role. The group
  is absent when the flag is off and the button is disabled while canvas
  edit mode is active ("Exit canvas edit mode first" tooltip); the actions
  desaturate
  (`grayscale(100%)`) when the image is inactive or hidden by category —
  the same rules as the breadcrumb's edit pencil and the visibility
  state trigger. Image deletion is not on the header — it lives inside the
  Edit
  Details dialog, which confirms internally before calling the viewer
  delete path.
- **Given** the dialog opens, **When** `GET /api/collections` resolves,
  **Then** editable collections render grouped as **My collections**,
  **Program collections** and **Other collections** (empty groups omitted),
  each row showing name, image count and type chip, with a name filter above;
  a spinner, a plain error `Alert`, and an empty state ("You don't have a
  collection you can add to yet.") follow the usual patterns. The filter and
  busy state reset each time the dialog opens.
- **Given** a synchronized collection, **When** it already holds four
  images, **Then** its row is disabled and hovering it shows "Synchronized
  collections hold at most 4 images." Under-cap rows stay clickable — the
  summary count cannot see which selected ids are already members, so the
  authoritative capacity check runs in `addImagesToCollection` against the
  fetched member list; a genuinely overflowing add keeps the dialog open
  with "Adding this selection to `<name>` would exceed the 4-image limit
  for synchronized collections." Sequence rows are never capped.
- **Given** a row is picked, **When** the add is in flight, **Then** every row
  and the footer buttons are disabled and the picked row shows a spinner.
- **Given** the add succeeds, **Then** the dialog closes and a success
  snackbar `Added to "<name>".` offers **View collection**, which opens
  `?collection={id}` (back returns to the image).
- **Given** the image is already in the collection, **Then** no write is
  sent, the dialog closes, and an info snackbar reads
  `This image is already in "<name>".`
- **Given** the collection turns out to be full or the API fails (409 stale
  version, 403, 404), **Then** the message goes to the error snackbar and
  the dialog stays open so another collection can be chosen.
- **Given** **New collection…** is clicked, **Then** the shared
  `CollectionEditDialog` opens in create mode; creating posts the image id(s)
  as the initial members, closes both dialogs and shows the same success
  snackbar. Form errors stay inside the create dialog.

### Search modal (`SearchModal.test.tsx`)

- Search is client-side over the currently loaded browse data (categories,
  images, programs, users); it does not call a dedicated backend search
  endpoint.
- Image results match on image name, copyright, note, parent category,
  associated program names, and text-bearing canvas annotations stored in
  `image.metadataExtra.canvas_annotations`.
- Only text-bearing annotations are searchable: text annotations, link display
  text, and link URLs. Shape-only annotations (rect/circle/arrow) do not
  create search hits.
- Field filters expose dedicated chips for `Annotation`, `Link`, and
  `Link URL`, so users can keep only annotation-derived image matches visible.
- Image `description` and `instructorNote` are searched as the `Description`
  and `Instructor note` fields, each with its own Field chip. The
  `Instructor note` chip (lock icon) is hidden for students (`excludeHidden`);
  staff still see it. Students never receive instructor notes anyway — the API
  scrubs them — so the chip gate is UX only. The `Description` chip also keeps
  board and collection results matched on their description.
- Type filter chips scope the searched fields, not just the result types: with
  a type chip active (and no Field chips selected), the query matches only the
  field(s) most closely associated with that type — `Categories` searches
  category names, `Images` searches image titles, `Programs` searches program
  names, `People` searches people names, `Guide` searches guide titles, and
  `Collections` searches collection names and descriptions. Selecting any
  Field chip overrides that default scope, so `Images` + `Description` still
  finds images whose descriptions match.
- Collections are a result kind for **every** role (unlike program/user/guide
  kinds, they are not hidden from students): the modal indexes the caller's
  `GET /api/collections` list, which the backend already access-filters, so a
  student never sees a restricted-failing collection. A collection row shows
  its type, image count, and owners, and selecting it navigates to
  `?collection={id}`.
- Multi-select covers images and categories, but only in picker mode
  (#1567): the Manage dialog's **Add** flow opens the modal with
  `initialSelectMode`, and the select layer (checkboxes, **Select all** /
  **Unselect all** at the top-left of the results list, the sticky footer)
  exists nowhere else — the normal search carries no Select affordance.
  The picker offers only the two addable kinds — **Categories** and
  **Images** type chips, pre-applied and toggleable; no other type chips or
  Field chips render (unticking both widens to all kinds), and the
  select-all/results-count header stays pinned while the result list
  scrolls.
  In picker mode, image rows gain checkboxes labelled `Select {image title}`
  and category rows `Select {category name}`; checking a category selects
  every image in its subtree (sub-categories included, hidden subtrees
  excluded) in registration order, and the box shows indeterminate when the
  subtree is only partially covered. A category whose subtree holds no
  addable images is not listed in picker mode — a disabled checkbox cannot
  explain why — while normal search still surfaces it. Row clicks toggle the check instead of
  navigating; every other kind stays navigable and is never selectable.
  Selections persist across query and filter changes — the footer count
  includes picks hidden by the current query and enumerates unique image
  objects (a checked category counts its whole subtree once). Provenance
  keeps overlap honest (#1567): an image remembers whether it was picked
  directly or pinned by a checked category, so unchecking a category only
  releases members no direct pick or other category still claims, and
  checking an already-covered nested category never shrinks the count. The
  footer lays out "N images selected" then **Cancel** (closes the picker)
  and **Add to
  collection**, which emits the ids in "order encountered" (result order
  within a query, chronological across queries) into the Manage dialog's
  staged draft. Closing the modal or handing off resets the
  selection. When the collections feature flag is off the modal hides
  collection results, the Collections chip, and the collections wording in
  the placeholder.
- Search result field labels render in a stronger secondary style so the field
  name reads as metadata rather than body text.
- Staff searches also match the user guide: each guide page is split into
  heading-delimited sections (`buildGuideIndex` in `src/guideSearch.ts`), and a
  match navigates to `?page=guide&doc=<slug>` scrolled to the section anchor.
- The `Guide` type chip limits results to guide content. Guide results and the
  chip are staff-only — students see neither, matching guide access.
- Query syntax (`parseSearchQuery` in `src/searchQuery.ts`): whitespace splits
  the query into terms and results union — a result appears when ANY term
  matches a searchable field as a case-insensitive substring. Wrapping words in
  double quotes (`"…"`, including smart `“”` quotes normalized to straight
  quotes) groups them into a single exact-phrase clause, so `"lung 2"` matches
  only fields containing the adjacent string "lung 2". A quoted phrase and bare
  terms still union together (`biopsy "lung 2"` → "biopsy" OR "lung 2"). An
  unclosed quote treats the rest of the query as the phrase, empty `""` quotes
  contribute no clause, and whitespace runs inside a phrase collapse to single
  spaces.
- The search input placeholder advertises the syntax with a
  `— "quotes" for exact phrases` suffix on both the staff and student variants.

---

## Editor / admin behaviour

### Category add / edit / delete / move (`AddCategoryDialog.test.tsx`, `EditCategoryDialog.test.tsx`, `MoveCategoryDialog.test.tsx`, `ManageCategoriesDialog.test.tsx`)

- **Add/Edit:** dialogs collect label, parent, and program/group restriction
  chips. Parent selection uses `CategoryPickerSelect`.
- **Move:** `MoveCategoryDialog` reparents a category; a category cannot be moved
  under itself or its own descendant. If moving the category would change its
  **effective** program or group restrictions (because the new ancestor path
  narrows or widens the inherited set), a `MoveRestrictionConfirmDialog` is
  shown before the API call is made. The dialog displays the before/after
  effective restriction sets (programs and/or groups, whichever changed) as
  named chips and explains that the category's own direct restrictions are
  preserved — only the inherited context changes. The editor may **Move Anyway**
  to proceed or **Cancel** to abort. This confirmation applies to the
  `MoveCategoryDialog` flow, drag-and-drop of a category tile onto another
  category (`handleDropCategoryOnCategory`), and parent-changing drags in the
  Manage Categories tree. Manage-tree drags apply the visual tree move
  optimistically, then revert it if the editor cancels the confirmation or if
  the deferred API save fails. Drag-and-drop reordering within the same parent
  never triggers the dialog because the ancestor path is unchanged.
- **Category tree surfaces:** `ManageCategoriesDialog`, `CategoryPickerSelect`,
  and flows built on the picker (including `MoveCategoryDialog`) start expanded,
  allow subtree collapse/expand, and share the same persisted collapse state for
  the current browser user. Collapsing a branch in one surface keeps it
  collapsed in the others until it is re-expanded.
- **Manage Categories dialog:** the list also renders each category label as a
  link that navigates the app to that category in Browse, and shows the category's
  total descendant sub-category and image count next to the label in the same
  `<N sub-categories · M images> / Empty` format used on category tiles. The
  dialog uses the medium desktop width so longer category titles use the
  available horizontal space before wrapping, while the category rows retain
  enough right-side space for their action icons.
- **Delete:** confirmation required; deleting a category cascades to children.
  The API bins live subtree images before detaching them, but blocks the
  delete if the subtree contains filed collections. The dialog fetches
  delete impact and shows the live
  image count when available; a failed fetch
  does not block deletion. See [Recycle bin](recycle-bin.md#deleting-a-category).

#### Manage structure with collection leaves (#2099)

The Manage structure dialog
(renamed from Manage Categories) lists filed collections as leaf rows, in
tile order among their sibling categories:

- **Leaf rows** render the collection icon, the shared access cue, an
  inherited-restriction cue shown the way a sub-category shows one, and an
  image count. Category count lines gain a collections segment
  (`2 sub-categories · 1 collection · 14 images`). Personal collections are
  not listed. Clicking a leaf's label opens the collection's member manager
  on the Collections page.
- **Category row menu:** **Convert to collection** appears only on non-root
  leaf categories with no filed collections; its confirmation states that
  the images become members of a new sequence collection filed where the
  category was, carrying its name, cover, restrictions and visibility.
  Converting the currently open Browse category truncates the Browse path
  to its parent — the same handler serves this row menu; the Browse
  toolbar itself carries no convert verb (#2150).
- **Collection row menu:** Manage, Move (the Move dialog
  files between course categories only — its root row is blank, greyed out,
  and non-selectable; unfiling is structural), **Convert to
  personal collection** (no confirmation — reversible), **Convert to
  category** (sequence only; confirmation lists the linked images that will
  be dropped and states that saved views and labels are lost), and Delete
  (confirmation states homed images go to Recently deleted and linked
  members are removed with the collection). Both destructive confirmations
  preflight their impact and keep the confirm button disabled until it
  arrives; a failed preflight degrades to count-free wording.
- **Row click-through:** a leaf's label opens the collection's member
  manager on the Collections page for curators with edit permission;
  read-only viewers land on the collection detail without the editor.
- **Guarded delete:** when the subtree holds collections, the delete
  confirmation lists them and offers no delete (epic decision 24);
  otherwise it also warns about images linked from collections elsewhere.
- **Drag-and-drop:** collection rows reorder among siblings or refile under
  another category. Nothing can be dropped into a collection (drops clamp
  to leaf siblingship), and a collection can never be dragged to the root —
  see [drag-and-drop](drag-and-drop.md#manage-structure-dialog-2099).
- **Navigation reconciliation:** converting or deleting the open collection
  rewrites the current history entry to the fallback (the parent Browse
  scope, or the bare Collections list) instead of pushing — Back can never
  reopen the removed object. The rewrite only happens while the current
  entry still identifies that collection; a stale selection left behind by
  Search navigation is simply dropped. Entries already behind/ahead in
  history (Back → delete → Forward) resolve to their fallback in place
  during traversal.
- **Flag off:** the dialog is exactly the legacy Manage Categories dialog.

### Program / group chip selection & narrowing (`categoryUtils.test.ts`)

The category dialogs enforce **narrowing (intersection)** semantics so a child can
never widen access an ancestor restricts:

- `narrowProgramIds(ancestors)` / `narrowGroupIds(ancestors)` compute the
  effective allowed set walking top-down.
- `splitDirectAncestorProgramIds(fullPath)` is a display helper: **direct**
  program ids come from the leaf category, while **ancestor-inherited** program
  ids come from the narrowed ancestor path above the leaf and exclude ids already
  set directly on the leaf. Full-path narrowing, including the leaf category, is
  still used for backend enforcement and move/change validation.
- **Given** a child category whose ancestor restricts to programs {A, B}, **When**
  the editor opens the program picker, **Then** inherited chips {A, B} render
  disabled and only a subset can be selected — selecting outside the inherited
  set is prevented (no widening). A symmetric, **non-blocking** advisory appears
  when a category is restricted by both a program and a group.

#### Direct vs inherited restriction emphasis

Breadcrumb/header chips render the **effective** program/group restriction for
the current category or image. They use full-path narrowing, including the leaf
category, so ancestor IDs narrowed away by the current category do not render.

For effective IDs shown in the breadcrumb/header and for other surfaces that
render **program** or **group** restrictions as chips or lock icons, the same
emphasis rule applies:

- **Direct restriction** on the current entity/path segment = normal full-strength
  primary/secondary treatment.
- **Inherited restriction** from an ancestor = the same visual treatment at
  **0.6 opacity**.

This applies to breadcrumb chips for IDs that remain in the effective set, browse
tile chips, ManagePage restriction chips, inherited-only category dialog chips,
and restriction lock icons in category pickers / category-management lists.

### Visibility cascade & indicators (`EditCategoryDialog.test.tsx`, `EditImageModal.test.tsx`, `CategoryPickerSelect.test.tsx`, `ManageCategoriesDialog.test.tsx`)

Category and image visibility status is surfaced in a consistent 3-state pattern
across all editor surfaces. Visibility toggles are **deferred** (local state
committed on Save) in the edit modals.

#### Category visibility — state trigger + action menu (breadcrumb bar) and the Visible to ladder (dialogs)

| State                 | Trigger                     | Behaviour                                                                        |
| --------------------- | --------------------------- | -------------------------------------------------------------------------------- |
| Visible               | "Visible" + eye + `▾`       | Opens a menu with the single action **Hide category**                            |
| Directly hidden       | Grey "Hidden" + `▾`         | Opens a menu with the single action **Show category**                            |
| Inherited from parent | Disabled "Hidden by parent" | Informational — no menu, no Show action; tooltip explains the ancestor is hidden |

- The triggers read as **state**, not verbs (#2150): accessible names are
  `Category visibility: Visible` / `Hidden` / `Hidden by parent`, while the
  menu actions keep the verb form **Hide category** / **Show category** and
  call the same `toggleCategoryVisibility` mutation the old direct buttons
  used. No control renders at the Browse root.
- **Given** a category whose ancestor is hidden, **When** the breadcrumb bar
  renders, **Then** the visibility status shows "Hidden by parent", is
  disabled, and opens no menu; the other toolbar actions desaturate
  (`grayscale(100%)`).
- **Browse toolbar hierarchy (#2150).** The toolbar is a CSS grid — at `lg`
  and up, breadcrumb and actions share one row (`minmax(0, 1fr) auto`);
  below `lg` the complete action area drops to a second right-aligned row
  instead of competing with the crumbs mid-wrap. The left cell carries the
  category's own metadata — crumbs + pencil, then the visibility state
  trigger, then the restriction chips — while the right cell is the pure
  action area: **Upload Images** (text variant —
  deliberately lower emphasis than creation, keeping the upload nudge
  toward collections), then a button-sized "CREATE:" caption grouping **Category**
  (outlined, accessible name `Create category`, under the depth limit) and
  **Collection** (contained — the toolbar's only primary action,
  accessible name `Create collection`, collections flag). `CREATE:` only
  renders when at least one creation action is available. Category
  **Convert to collection** and **Delete category** are not on this
  toolbar — they live in Manage structure (the row `⋮` and the per-row
  trash icon) under the same guards.
- **Given** an editor (`canEditContent`) on a Browse category page with the
  collections feature enabled, **When** they press **Collection**, **Then**
  `CollectionEditDialog` opens in create mode with the current Browse
  category pre-filed (`defaultCategoryId`); **When** they press
  **Category**, **Then** the existing `AddCategoryDialog` opens; **When**
  they press **Upload Images**, **Then** the existing upload flow opens.
- **Add/EditCategoryDialog** (#1982, split in #2028) carry the same
  `AccessLevelField` "Visible to" audience radio as the collection dialogs —
  minus **Private**, which categories never offer: **Restricted — specific
  programs and groups** to the program/group picks, **Public — everyone** to
  neither. The header's **Hide/Show Category** button (`HideShowButton` —
  the breadcrumb bar's control above is the newer `VisibilityStateMenu`
  state trigger, #2150)
  maps to `status='hidden'`; the radio is curator-only (admin/instructor).
  Picks stay editable while hidden, so a hidden restricted category keeps
  its audience and a show restores it unchanged. The dialogs commit locally —
  the `status` change and picks save only when Save is pressed (`onSave`'s
  fourth arg); an ancestor-hidden category reports the inherited state as a
  disabled "Hidden by parent" button.

#### Image visibility — 3-state trigger (EditImageModal, Image Viewer header)

The shared `VisibilityStateMenu` state trigger (#2150) — the trigger reads
state, the menu carries the verb:

| State           | Trigger                                                | Menu action    |
| --------------- | ------------------------------------------------------ | -------------- |
| Active          | `Image visibility: Visible` — "Visible" + chevron      | **Hide image** |
| Directly hidden | `Image visibility: Hidden` — grey "Hidden" + chevron   | **Show image** |
| Category hidden | `Image visibility: Hidden by Category` — disabled pill | None           |

- `categoryHidden` is computed reactively inside `EditImageForm` via
  `isCategoryHiddenInTree(categories, categoryId)`, so it updates when the
  user changes the category in the form.
- On the Image Viewer header the trigger sits in the metadata column —
  after the name crumb's edit pencil, before the restriction chips — and
  the header controls (pencil, trigger, the **ADD TO:** group and
  **Share View** buttons) desaturate when the image's category is hidden.

#### Tile desaturation

- **Given** a category or image tile whose parent category is hidden, **When**
  the grid renders, **Then** the tile is desaturated (`grayscale(100%)`).
- Parent visibility overrides child: if a parent is hidden, child tiles always
  appear desaturated regardless of their own status.

#### Tile titles and hover affordances (`CategoryTile.tsx`, `ImageTile.tsx`)

- Category and image tile titles wrap to a maximum of 3 lines before
  truncating, using a word-breaking clamp so long labels do not expand the
  tile horizontally.
- Category tile title rows align their action icons to the top edge of the
  title block so multi-line labels stay visually balanced.
- Category tile titles expose the full category name in a hover tooltip.
- Image tiles expose the full image name in a hover tooltip.

#### Category card covers (#1609)

- **Given** a category whose card pin resolves to an **inactive** image, an
  image under a **hidden** sub-category, or an image under a
  **program/group-restricted** sub-category the viewer lacks, **When** a
  student browses the tile grid, **Then** the tile still renders the pinned
  cover thumbnail (a deliberate exception — the backend emits `card_thumb`
  regardless of visibility; see
  [`docs/category-visibility-and-programs.md`](category-visibility-and-programs.md)).
- **Given** a pin that cannot resolve (deleted image, image outside the
  subtree), **Then** `card_image_id`/`card_thumb` are `null` and the tile
  renders the folder icon — the client never searches the filtered tree for
  the pinned image.
- **Given** an editor opening the card-image picker, **Then** rows whose
  image is inactive or filed under a hidden/restricted category (or ancestor
  within the picker walk) carry a `VisibilityOff` icon with the tooltip
  "Hidden or restricted for some students — they will still see this cover
  as the tile thumbnail.", and the same sentence appears under the dialog
  title when any row is flagged.
- **Given** a rendered cover whose thumbnail token expired, **When** the
  `<img>` errors, **Then** it renews via `GET /api/categories/{id}` (which
  returns a fresh `card_thumb`) — never `GET /api/images/{id}`, which 404s
  for students on hidden images.

#### ManagePage table row desaturation

- **Given** an image row in the ManagePage table, **When** the image is
  individually hidden **or** its category is hidden, **Then** the row's
  non-interactive cells (and the thumbnail) are dimmed via a per-cell
  `data-dimmed` attribute (independent of MUI internal class names); the
  visibility Switch is disabled when hidden by category.

#### Category dropdowns (CategoryPickerSelect, ManageCategoriesDialog)

- Categories inherit visibility from ancestors. **Given** a child category
  whose ancestor is hidden, **When** the dropdown renders, **Then**:
  - `CategoryPickerSelect`: disabled `VisibilityOff` icon, dimmed text, dimmed
    delete icon. Hidden-state indicators do not use whole-element opacity
    reduction.
  - `ManageCategoriesDialog`: disabled `VisibilityOff` icon with "Hidden by
    parent category" tooltip, dimmed text, dimmed delete icon.

### Category picker & item counts (`CategoryPickerSelect.test.tsx`)

- `CategoryPickerSelect` renders the category tree as an indented,
  collapsible list and shows each category's total descendant sub-category and
  image count in the same `<N sub-categories · M images> / Empty` format used on
  category tiles. It is used by the Upload Images, Edit Image details, and Edit
  Collection dialogs,
  which have the same medium desktop width as the Manage Categories dialog so
  the longer count suffixes still fit. Restricted categories render a lock icon —
  per accessibility convention (see [`REVIEW.md`](../REVIEW.md)), the lock is a
  non-interactive `<span role="img" aria-label="…">` **without** `tabIndex`
  (query via `getByLabelText`, not `getByTitle`).

### Destination picker with collections (#2098)

- **Given** an image-destination picker (Upload — single or
  bulk import — Move Image, Bulk Edit), **Then** home-capable collections
  (sequence type, owned by an admin/instructor user or a program, never
  Private, editable by the caller) render as selectable leaves under the
  category they are filed in, after its sub-categories, sorted
  case-insensitively, carrying the sequence icon and the shared access
  cue.
- **Given** a collection leaf, **Then** it never has children and no
  expand/collapse control; collapsing its parent category hides the leaf
  with the rest of the subtree.
- **Given** the caller owns unfiled home-capable collections that already
  hold images, **Then** they render in a **Personal** group at the bottom
  of the menu; empty/ineligible ones are omitted, and the group never
  renders for anyone else.
- **Given** any filing picker (Move/Edit/Bulk-Edit Collection, Move
  Category, Edit Image), **Then** no collection rows render. The Recently
  Deleted restore picker is the exception — it lists collections as
  restore destinations (see the #2101 section below).
- **Given** Move Image on a homed image, **Then** the picker seeds the
  home collection; once the destination moves away from it the dialog
  offers **Keep a link in ‹collection›** (default off → `keep_link`);
  the checkbox never renders for unhomed images, while the destination is
  unchanged, or in Bulk Edit.
- **Given** the Browse root destination on a move or bulk edit, **Then**
  the request carries explicit `category_id: null` and
  `home_collection_id: null` so homed images unhome.
- **Given** a shared `?image=` link whose image is homed (absent from the
  tree and the root bucket), **Then** the resolver fetches the image
  directly once; a rejection clears the pending state and the param.

### Collection-home surfaces (#2101)

- **Given** a member tile in the member manager or the viewer filmstrip
  whose home is elsewhere (a _linked_ member), **Then** it carries a
  share-glyph badge disc at its top-left (22px in the manager, mirroring
  the corner control; 18px in the filmstrip, clear of the position
  chip); the tooltip/aria-label names the home — home collection name,
  else its filing path, else the member's category path, else "Browse
  root" — with a generic fallback when nothing resolves. Homed members
  are unmarked.
- **Given** the member manager of a sequence collection, **Then** the
  bottom-left of the dialog (beside the Cancel/Done row) reads "N images
  exist only in this collection · M images are <share glyph> linked from
  elsewhere" — the share
  glyph matching the linked-member badge — and, when the caller may
  upload, the title row shows an **Upload Images** button
  that opens the upload modal fixed to file into this collection (no
  destination picker renders — #2102 pre-merge refinement). The title
  row's far-right **Search for images** is the contained primary intake
  action; the collection detail header carries no upload button —
  intake lives inside the manager. Synchronized collections never
  surface it.
- **Given** a homed member in the member manager, **Then** it has no
  remove control and never joins the staged-removal selection; its
  corner menu offers **Move image…** (Move Image dialog with the
  keep-a-link option) and **Delete image…** (recycle-bin delete with the
  homed warning). Linked members keep the plain remove control — removal
  is collection-local.
- **Given** the image details drawer or the viewer side panel, **Then**
  a **Location** row names where the image lives (home collection as a
  link plus filing path, or the category path / Browse root) and an
  **Also in** row lists the other linking collections as real links with
  a plain-text "(+N more)" tail.
- **Given** the Manage table, **Then** the Category column relabels to
  **Location** (homed rows show their home collection's filing path) while
  the Collections column keeps its name and lists every membership — the
  home included — as links that open the collection; the column filter
  becomes a Location filter with a category tree panel plus a collections
  facet that matches the cell's full membership set, and its chips read
  the resolved labels.
- **Given** a delete of a homed image (single or in a bulk selection),
  **Then** the confirmation names the home and adds an "also linked in
  …" sentence — up to three linking collections named, the rest counted —
  and nothing renders when the linking fetch fails or arrives after the
  dialog closed.
- **Given** Convert to personal on a collection that holds images,
  **Then** it is confirm-first: the dialog warns the collection becomes
  hidden — including from students — until it is filed again, notes that
  links elsewhere are unaffected, and degrades to count-free wording when
  the impact preflight fails. Choosing the Move Collection dialog's root
  destination for a holder shows the same warning inline.
- **Given** the collection edit dialog's audience control on a
  collection that holds images, **Then** Private is unavailable with an
  inline explanation — the backend rejects the write regardless.
- **Given** the Recently deleted view, **Then** binned homed images show
  their collection home as the original location, and the restore
  destination picker lists eligible collections (Personal group for
  unfiled personal homes) — a picked collection re-homes every selected
  image there (`collection_id`), while a picked category or the Browse
  root keeps the per-image fallback semantics (`fallback_category_id`).

### My Collections page (#2102)

- **Given** a signed-in user, **Then** the Collections tab is gone from the app
  bar and the compact drawer, a **Collections** icon button sits in the
  app-bar cluster immediately right of **Search**, and the drawer chrome
  (the bottom-left Fab, the footer-dock sheet, the reserved trigger
  clearance) never renders on any page.
- **Given** the page open, **Then** the title reads
  "Collections", the written URL spells `?page=my-collections` while the
  internal page id stays `collections` (both spellings deep-link to the
  page; telemetry keeps reporting `collections`), and clicking the app-bar
  icon while already on the page resets it to the list — the old tab's
  re-click contract.
- **Given** the sections view, **Then** the content is the
  caller's owned collections organized under **My Collections** /
  **Course Collections** tabs (#2102 pre-merge refinement — the tab strip
  replaces the view toggle's Mine/Cards entry): the My Collections tab
  holds unfiled rows whose tiles carry no move affordance (filing happens
  in the Edit dialog), the Course Collections tab holds filed rows whose
  cards carry a category-path caption — with client-side search and sort
  across both, a per-card Manage-images affordance that opens the member
  manager on the detail, and no FilterBar; a feed failure renders an
  explicit error alert rather than the empty state.
- **Given** a student, **Then** the sections collapse to
  one flat grid with no tabs, the view toggle is hidden entirely, and the
  per-type create caps are computed from the owned feed.
- **Given** any other role, **Then** the fleet Table and
  Graph views stay one toggle away (the staff-only toggle beside the tab
  strip), the strip stays visible with nothing selected while a fleet
  view is up, and a fleet-list failure in those views never blanks the
  sections.
- **Given** the Admin page ownerless notice, **Then**
  **Review** toggles an inline list of ownerless collections with per-row
  **Open** and **Reassign…** actions — the owners dialog doubles as the
  reassign surface, resolving the write version from a fresh detail read —
  instead of deep-linking into the pre-filtered fleet table.
- **Given** the move dialogs, **Then** filing verbs
  read "Move to a different category" (epic decision 12), and the category
  picker offers only real course categories — the root row is blank,
  greyed out, and non-selectable, the unfiled state reads "No category"
  in muted text, and unfiling is reached through the manage-structure
  dialog's **Convert to personal collection** verb instead. The **Edit**
  collection dialog differs: its picker's root row is the standard
  selectable **None (top-level) category** — picking it stages the unfile
  until Save (#2150 follow-up).
- **Given** the New/Edit Collection dialog (#2102 pre-merge refinement),
  **Then** Visible to sits beneath the description and the category
  picker nests inside the radio group under the selected option —
  aligned with the option text so the filing reads as part of that
  audience choice. On edit it renders under Public and Restricted alike
  (both are filing-capable; a staged pick stays visible and editable
  across the flip), while picking Private hides the picker, and
  on a filed edit the pick itself is the staged unfile (the option
  carries no "only you" descriptor; an info box under the option reads
  "Collection will move from this category to your Personal Collections
  page"), with the original filing restored if the audience is
  re-widened before Save. On create the picker likewise renders under
  whichever non-Private audience is selected — a curator's Restricted
  create still requires a filing. Both modes' pickers offer the standard selectable
  root row — **None (top-level) category**, its add-child button on the
  right like the image pickers — instead of the legacy "+ New top-level
  category" row or the blank anchor row, and the collapsed select names
  the unfiled default with that label rather than a "Select a category"
  placeholder. Collections never sit top-level: a Public audience plus
  the None pick shows a note ("Public collections are filed in a
  category — pick one, or choose a different audience") and greys Save —
  on edit even when the record already is public and unfiled — while a
  Public/Restricted create likewise stays disabled until a real category
  is picked. Audience picks that conflict with the item's state — filed
  without the unfile verb, a holder, hidden — stay selectable: the pick
  reveals an info note under the option explaining why it can't be saved
  (a Private pick on a hidden item reads "A Private collection can't be
  hidden.") and Save greys until the combination resolves, while the
  header visibility trigger stays live (it is how a staged hidden
  resolves). Two staged-state guards sit beside the picker: the Public
  - None block above, and a holder guard — a filed collection that
    holds images can never stage the None pick toward a non-Private
    audience, because the move endpoint forces such an unfile Hidden
    (epic #2091 decision 12) and would silently reverse a confirmed Show;
    the note names **Convert to personal collection** as the deliberate
    path (#2140 review). A baseline-Private pick also clears any staged
    filing on the way back, so a stale category can't 422 after a rename
    commits.
- **Given** the Upload/Edit Images dialogs (#2102 pre-merge refinement),
  **Then** fields order drop zone → name → description → copyright →
  instructor note → category picker → measurement settings → metadata;
  visibility rides the `VisibilityStateMenu` state trigger in the dialog
  header (#2150) instead of a switch in the form, and the Upload Images
  dialog renders no category picker when it was opened from a collection
  — the destination is fixed to that collection.

### People page filtering (`PeoplePage.tsx`)

- The People page now exposes a persistent **Filter by** bar above the table
  instead of hiding filters behind a toggle button.
- People rows include a **Status** column chip (`Active` / `Inactive`) and bulk
  account-status action so admins can deactivate/reactivate selected users
  without deleting accounts.
- The filter bar shows only controls for currently visible filterable columns
  (for example, hiding the `Groups` column also removes the `Groups` filter
  controls). Hiding a filtered column clears that column's active filter state.
- Text filters accept comma-separated terms, render one chip per term, and
  match only when every term is present.
- Filter selections persist per user between logins using localStorage, in the
  same style as table column visibility and category-tree collapse preferences.
- The signed-in user's row shows a small **You** chip after their name, matching
  the owner chip in the Collections table (#1651). It is display-only, appears in
  the read-only staff view too, and is not shown when the Name column is hidden.

### Profile popover memberships (`AppShell.tsx`)

- The profile popover caps its width so long program/group chip lists wrap
  vertically instead of forcing the menu to grow horizontally. Program and
  group memberships remain read-only chips.
- **Given** any signed-in role, **Then** the profile menu leads with
  **Preferences**, which opens the Preferences dialog hosting the theme picker —
  a Light / Dark / System toggle-button group (`PreferencesDialog.tsx`; System
  follows `prefers-color-scheme` and captions the resolved mode). Selections
  apply immediately via `setPreference`; the dialog is rendered inside the
  popover like the About dialog, so the popover stays mounted until it closes.
  The app bar carries no theme toggle on any viewport; the signed-out login
  screen keeps the cycling `ColorModeToggle` button.

### Manage page filtering & auto-refresh (`ManagePage.tsx`)

- The Images/Manage page (`ManagePage.tsx`) shows a paginated image table with a
  persistent **Filter by** bar above the table (category, program, visibility,
  etc.) instead of a toggleable filter row. The filter bar only includes
  controls for visible filterable columns, so the column chooser and filter bar
  stay in sync. Images with no
  category (`category_id == null`) render as uncategorised (`—`) and can be
  assigned a category via the row's move action.
- The `Annotations` column is available in the column chooser but is off by
  default; it indicates whether an image has canvas edit annotations in
  `metadata_extra.canvas_annotations`.
- The `Objective` column is available in the column chooser but is off by
  default; it shows `metadata_extra.objective_power` as `×40` (or `—`). The
  Edit image dialog edits the same key with an **Objective** dropdown below the
  scale and unit fields; it is independent of the scale.
- The `Description` and `Instructor note` columns are available in the column
  chooser but are off by default; each shows its text clamped to two lines
  (`NoteDisplay`, or `—`) and has a matching sort header and text filter. The
  page is editor-only, and `instructor_note` is scrubbed from student payloads
  regardless.
- **Uploaded by** is off by default. Admins and instructors can turn it on
  in **Choose columns** and sort by the uploader's display name. It shows the
  uploader of the latest completed source, or `—` if unknown; it does not add
  a filter to the **Filter by** bar.
- Manage → Measurement review (`MeasurementReviewPage.tsx`) groups Scan next
  10, Scan all, Re-scan outdated and Refresh in an **Actions** menu; **Approve
  selected** stays a standalone button. A **Category** column shows the full
  category path (or "Uncategorized") and a **Category** filter beside the
  status tabs narrows the list. Image, Category, Detected objective, Proposed
  and Confidence headers sort server-side across all pages (ties by image
  name); Scale, Evidence and Actions are not sortable.
- A pending row's thumbnail opens `DetectionReviewDialog` — a bare
  OpenSeadragon view (no navigation or toolbars) plus the three tuning
  controls; debounced `POST …/preview` gives live feedback and **Apply**
  PATCHes `params`, updating the row in place. The preview's outline mask
  paints detected components over the image (green = counted toward the
  estimate, vermillion = counted but rejected) and a live **N cells** chip
  sits at the image's top-right, matching the object-count report. Reviewed
  rows keep the old thumbnail → viewer navigation.
- The `Collections` column is available in the column chooser but is off by
  default (and only offered while `COLLECTIONS_ENABLED` is on); it lists the
  caller-visible collections each image belongs to as clickable chips —
  clicking one selects it in the `Collection` filter — sourced from
  `GET /api/images/collections-map`, fetched lazily only while the column is
  visible. Like the other faceted columns its `Collection` filter control
  only shows in the **Filter by** bar while the column is visible, and hiding
  the column clears the selection.
- Text filters accept comma-separated terms, render one chip per term, and
  match only when every term is present.
- The `Category` filter is a collapsible checkbox tree. Checking a parent
  matches the whole subtree, the tree shares its expand/collapse state with
  `ManageCategoriesDialog`, and selected categories persist per user between
  logins using localStorage. Each node shows the category's total descendant
  sub-category and image count next to its label in the same `<N sub-categories ·
M images> / Empty` format used on category tiles.
- Filter selections persist per user between logins using localStorage, in the
  same style as table column visibility and category-tree collapse preferences.
- The **Choose columns** dialog reorders as well as shows/hides: each row has
  a drag handle (pointer drag, or focus the handle and use Enter/arrow keys)
  and the chosen column order persists per user between logins; filter-bar
  controls, table headers, and row cells all render in that order (#1577).
  The People and Collections tables share the same chooser and ordering.
- **Pagination controls render at both the top and bottom of the table** so
  users can change page or rows-per-page without scrolling to the end of a long
  list. Both controls are bound to the same page / rows-per-page state, so a
  change made in one is reflected in the other.
- The rows-per-page selection persists per user between logins using
  localStorage (`useRowsPerPagePreference`), in the same style as table column
  visibility and filter preferences, so navigating away to an image and back
  keeps the chosen page size. The People page table persists its rows-per-page
  the same way. Available options are 5, 10, 25, 50, 100, and 200 rows.
- **Auto-refresh:** `ManagePage` reloads (`loadImages`) whenever the
  `imagesVersion` prop changes. **Given** a bulk import job completes, **When**
  the app bumps `imagesVersion`, **Then** the table re-fetches so newly imported
  images appear without a manual reload.

### Announcements (`AnnouncementsBell.tsx`, `AnnouncementsPage.tsx`, `AnnouncementComposer.tsx`)

Epic #1832, always on; see [announcements.md](announcements.md) for the model
and API.

- **Given** any signed-in role, **Then** the AppBar bell is visible; its badge
  is an amber dot while unseen _live_ Inbox posts exist. Opening it peeks the newest ≤5
  unseen titles with kind icon and relative time; **See all** navigates to
  `?page=announcements`; clicking a title opens the page focused on that card
  (`?id=`).
- **Given** the Inbox is on screen, **When** a live post is unseen, **Then** it
  is marked seen once per `(id, notified_at)` and remains listed, rendered
  quieter. Nothing is dismissed; the Inbox is the record.
- **Given** an admin or instructor (`canEditContent`), **Then** the page shows
  one stream (Inbox merged with their own drafts/scheduled/expired posts),
  filter chips All / My announcements / Draft / Scheduled / Live / Expired and
  **New announcement**; staff and students get the stream only. Rows with
  `can_edit` (admins: every post; instructors: their own) get Edit / Duplicate /
  Delete (delete confirms); other rows show the author and no
  actions. "Seen by N of M" shows counts only — never names.
- **Given** the composer, **Then** `To:` is one grouped multi-select. Admins
  also see an Audience group — **Everyone**, **Admins, Instructors, and Staff**,
  **Admins**, **Instructors**, **Staff** — and reserved programs (Administration,
  Synthetic Monitoring) are not listed; choosing an audience clears any program/group
  targets and vice versa. Instructors must pick at least one target. The kind
  picker is the controlled icon set; **Release** and **Warning** are hidden
  from instructors. Emoji are reactions only, never kinds.
- **Given** media is uploaded from the composer, **Then** an image inserts
  `![name](/api/media/{id})` and a video a bare `/api/media/{id}` line, each
  on its own paragraph; Preview renders with the upload's fresh token.
- **Given** the flag is on, **Then** Documentation and About live in the
  profile popover, and the legacy Manage → Announcement / View Announcement
  links are hidden. Groups → row menu gains **Post to group**, which opens the
  composer pre-targeted at that group.

### Admin tab layout (`AdminPage.tsx`)

- **Given** an admin opens the `Admin` tab, **When** the page renders,
  **Then** the `Backups` sub-tab is selected by default (release notes
  are authored from the Announcements page). **Recently deleted** is
  available on current deployments. The SPA still checks `recycle_bin`
  for compatibility with older backends.
- **Recently deleted** pages binned images and supports row and current-page
  bulk restore or confirmed permanent deletion. **Empty** confirms the
  exact IDs fetched when clicked. If an original category is gone, the
  destination picker applies only to images whose original is missing.
  Manage, Edit image and Bulk edit delete confirmations say an admin can
  restore the images when the backend advertises that capability.
  See [Recycle bin](recycle-bin.md).
- **Given** the admin is on the `Backups` sub-tab, **Then** the page
  groups backup tools in this order: a data-transfer card grid first (export
  cards, then the destructive import cards, then Rebuild Tiles), a
  `Parallel tile rebuilds` section listing durable rebuild jobs, the
  `Restore individual file` panel, `Recent Tasks` in a collapsible accordion,
  and finally the archive-history panels (`Stored export archives` and
  `Previously uploaded import archives`) side by side.
- The `Parallel tile rebuilds` section (#1191) is separate from `Recent
Tasks`: durable `Job` rows are never merged into the serial `AdminTask`
  list. Each rebuild job shows a status chip, a determinate progress bar, and
  per-status item counts (queued/running/completed/skipped/failed/cancelled).
  The jobs list loads once on mount and re-polls every 2 s only while a
  rebuild job is `queued`, `running`, or `cancelling`; polling stops itself
  once every rebuild job is terminal and never overlaps requests.
- **Given** a rebuild job is active, **Then** a `Cancel` button requests
  idempotent supervisor cancellation; **Given** a job has failed items and is
  not `cancelling`/`cancelled`/`completed`, **Then** a `Retry N failed`
  button requeues all failures. Failed items load lazily — expanding the list
  fetches the first bounded page of 50, and a `Load more` button pages forward
  via `next_after_id` until the cursor is `null`. `Completed with errors`
  renders distinctly from clean `Completed` and `Cancelled`.
- **Given** `GET /api/jobs/rebuild-tiles` reports `enabled`, **Then** the
  Rebuild Tiles button creates a durable job via `POST
/api/jobs/rebuild-tiles`; otherwise it uses the serial
  `POST /api/admin/tasks/rebuild-tiles` task path, and the section notes that
  parallel rebuilds are disabled while still listing any in-flight durable
  jobs.
- Active task alerts remain visible above the tab strip so background export or
  import progress is not hidden while the admin is working in either sub-tab.

### Image replacement & versioning (`useImageActions.test.ts`, `ImageMetadataFields.test.tsx`)

- **Given** an existing image, **When** an editor replaces its file, **Then**
  re-processing is triggered, the canvas annotations/locked overlays are cleared,
  other metadata is preserved, and `version` is bumped.
- **Optimistic concurrency:** mutations send `If-Match: <version>`; a stale
  version yields **409 Conflict**. The UI surfaces the conflict rather than
  silently overwriting. Version tracking is what prevents stale 409s across edit
  sessions.

### File drop zone (`FileDropZone.test.tsx`)

- Window-level **capture-phase** `drag*`/`drop` listeners track an in-flight file
  drag via a `fileDragCounter`; `dragenter`/`dragleave` must apply identical
  `types.includes("Files")` filters or the counter drifts.
- The `setFileDragActive(false)` reset is deferred one frame via
  `requestAnimationFrame` so React's synthetic `onDrop` fires on `FileDropZone`
  before it unmounts (otherwise dropped files are silently lost).

### Reorder notifications (`ReorderSnackbar`, `ReorderStatusIndicator`)

- Reorder save-state feedback (`Saving order…`, `Order saved`,
  `Order changed elsewhere`, `Could not save order — Retry`) appears as a
  bottom-right `Snackbar` in `App.tsx`, not inline in the page header or dialog
  title.
- The reorder snackbar stacks above the processing/upload snackbars (e.g.
  image-processing jobs) using the same 88 px vertical spacing, so a reorder
  started while an image is processing is rendered elegantly above the existing
  progress snackbar rather than overlapping it.
- A single snackbar shows the most urgent active reorder scope across both
  Browse and Manage Categories (`useMostSevereScope`), preserving the same
  conflict-recovery actions (Refresh / Keep my order / Retry).

---

## See also

- [drag-and-drop.md](drag-and-drop.md) — tile move-vs-reorder contract (human
  feel-test required before merge).
- [category-visibility-and-programs.md](category-visibility-and-programs.md) — the
  authoritative visibility model (frontend narrowing vs backend enforcement).
- [agent-feature-map.md](agent-feature-map.md) — where each feature lives.
- [agent-test-matrix.md](agent-test-matrix.md) — which tests to run per change.

## Object counting (epic #1661)

Gate: rendered only while `GET /api/features` reports `counting: true` AND
the viewer has a drawn selection rectangle; hidden during canvas edit mode
and mid-drag. All interactive elements carry `data-hriv-canvas-ui` so the
selection MouseTracker ignores their presses.

- Draw a selection → a "Count objects" button is anchored above the
  rectangle's top-right corner (repositions imperatively on every viewport
  event; it never re-renders per frame). Clicking opens a Cells/Nuclei
  menu — the tool is a **counter, not a classifier**.
- Each rectangle owns one job; overlapping selections each get their own
  outlines and legend. Re-running cancels that selection's previous job.
- While active the button is a split button ("Counting…" /
  "Queued · n ahead" + Cancel). A bottom-centre snackbar shows progress —
  "Selection n · Mode — waiting in queue (k ahead)" or "…finding and
  outlining objects…", collapsing to "Counting objects in N selections" —
  with a Cancel action. Failures surface as Alert notices (warning for
  too_large / rate_limited / too_many_objects / expired, error otherwise,
  Retry for timeout/no_tiles/internal).
- On `done` the report dialog auto-opens once (unless one is already open)
  and can be reopened via "View results (N)". It shows the stitched
  selection preview with halo+colour polygon outlines, an unnamed
  "Group n" legend, a total row, and a Learn-more link that opens the help
  in place (results are ephemeral — navigation would destroy them).
- Outlines persist on the viewer after the report closes (a dedicated
  pointer-events-none canvas clipped to each selection quad).
- Ephemerality: clear-all, image switch, unmount and pagehide all
  `DELETE` every job record — including done results — with keepalive
  fetches on `pagehide`. Nothing is persisted to localStorage or the URL.
- Everything renders inside `viewer.container` so it survives OSD
  full-page mode; dialogs receive the same container to stay above the
  canvas.

### Admin password setup in People

- Add Person defaults to setting a password now. Invite-by-link mode removes
  the password requirement and omits the password field from creation. Once
  created, minting opens a copy dialog; a mint failure leaves the account intact
  and can be retried from Edit Person without creating another person.
- A separate Sign-in column shows SSO, Local, or Invite pending, with an additional subtle
  Must change password chip for forced rotation. Staff see the same indicators
  in their read-only directory without mutation controls.
- Sign-in is visible by default and hideable/reorderable in Choose columns.
  Name cells return to their original vertical alignment without auth chips.
- Copy password-setup link lives in Edit Person, not a row action, and appears
  only for admins editing another user. It is enabled only for saved active,
  non-OIDC, passwordless accounts; unsaved changes do not affect eligibility.
  Disabled actions explain identity-provider management or required activation.
  Already-passworded accounts show the disabled tooltip “This account already has a password”.
- The dialog shows the one-use credential URL and local-time expiry. Copy uses
  the clipboard API or selection fallback, with inline success/failure feedback.
  Tokens live only within the mounted dialog, never in storage or logs; closing
  discards them and reopening creates a replacement link.
- Edit Person enables forced change only for non-OIDC accounts that already
  have a local password. There is no Clear password action or confirmation.
  Enter a new Password to change it, or leave blank to keep the current
  one; helper text states both options. Save errors retain the entered value.
- Regenerate password link is a switch for admins editing another saved active
  local user with a password. It is hidden for OIDC, inactive, passwordless and
  self-profile users. While enabled, Password and forced change are disabled.
  Save sends `password:null` without the forced-change flag, then immediately
  opens the setup-link dialog to mint. Failed saves retain the enabled switch; Cancel
  does nothing. Mint failures leave a saved passwordless account and direct the
  admin back to Edit Person’s now-enabled link button. Unsaved deactivation
  hides the switch and prevents regeneration, even after reactivation.
- The link dialog warning is “Single-use link. Share it privately.” There is no
  account-exists paragraph or dialog mint-retry action. Failed automatic minting
  after create directs the admin back to Edit Person. Credentials remain local
  to the mounted dialog and same-user mint serialization is retained.

## Board and Marker search (#1775)

### Boards & Markers overview and Board dialog

- The AppBar Boards & Markers button opens a My Boards popover listing the
  viewer's editable owned Boards (page row order, cover, name, Marker count).
  A Board opens the in-place Board dialog over the current page; the footer
  **Open Boards & Markers** link opens the page. On the Boards page the button
  navigates directly.

- The Boards and Markers page title uses Collections' h5/h1 and unpadded flex
  header exactly, with the Cards/Table toggle in the title row immediately left
  of All Boards. Under the title, one controls row holds a left-aligned
  **Filter by** toggle button (FilterList icon, `aria-expanded`) that unfolds
  the FilterBar beneath it — collapsed by default, with active-filter chips and
  Clear filters still visible in the row while collapsed — plus the
  right-aligned Multi-select button for Cards / Choose columns button for
  Table and the selection toolbar, all aligned on that same row. The facets
  (Title, Scope, Hidden, Owner, Favourite) narrow both the Boards row and the
  Markers list. The Boards & Markers navigation/tab label is unchanged.
- One horizontally scrolling owned-Board row begins with New Board (a compact
  outlined Marker-accent `+` button that stretches to the row height). Board
  tiles are 300px `BoardCard`s (#1978) — the All Boards card grid's width: a flush-left square cover/placeholder,
  a larger single-line h6 name in the Image-tile title colour that truncates
  with an ellipsis (an h2 under the page h1), and a metadata row showing the
  Marker count left-aligned with the shared access cue right-aligned (none for
  Public, #1979). Elevated tiles carry a thick 2px accent-blue border (#1565C0
  light / #2196F3 dark, the Marker blue) that turns brand red on the open
  Board's tile; clicking plays the card's ripple, with the same hover/focus
  highlight. Editable cards keep Set cover image top-right; the row hugs the
  marker grid closely below.
  Editable chips reorder by surface drag without grip icons; clicking still opens a Board. Read-only
  owned/program Boards are discoverable through the All Boards dialog's Public & Shared
  filter, not the chip row, for every role.
  The chip row requires edit permission as well as ownership, with no instructor/admin exemption.
- All Boards is an outlined, right-aligned button in the title row for every
  signed-in role (epic #1975 §7). Its large dialog lists every
  API-returned Board, including others' private and already-chipped Boards.
  It uses the page's Filter by bar (Title, Scope, Hidden, Owner, Favourites) plus
  a Show facet with two options: Public & Shared keeps API-returned public,
  program/group-restricted or co-owned/program-member Boards outside the chip
  row (other users' private Boards stay excluded for every role), and Instructor
  Boards keeps program-owned Boards or Boards owned by admin/instructor users.
  Filters toggle independently, combine and reset on each open; none active
  restores the full list, a filter that excludes everything reports “No matching
  Boards.”, and an empty list reports “No Boards available.”. A Cards/Table toggle
  sits in the dialog title row (#1978): Cards shows the same compact
  `BoardCard`s as the page row in a 300px grid; Table mirrors My Markers with sortable Name, Markers, Scope (the compact access cue plus its level text), Owners
  (owner/program names, No owner for orphans), Type (the strongest user-owner
  role, or Program for program-owned Boards), Created and Updated columns —
  with opt-in Description, Programs and Groups columns under the same Choose
  columns and paging; a filter change returns to the first page. The list is
  independent of overview filters; choosing a card or a table row (click, Enter or
  Space; the name cell is plain text) closes discovery and opens the existing Board
  dialog. UX filtering
  does not change backend visibility or establish a security boundary.
- There is no My Markers heading; the overview Multi-select button shares the
  controls row with Filter by above the Boards row, while the Table's always-on
  checkboxes surface the same selection toolbar in that spot once rows are
  picked — the row keeps clear spacing above the surfaces it governs. Marker selection
  also lives in the Board dialog's header toolbar (no Saved views heading or divider),
  where every selection action — including the Multi-select button, which reads
  Cancel selection (outlined, close icon) while active — renders on the same row
  so starting selection never pushes it downward. Selectable tiles show their checkbox on a white disc, and a selected
  tile gets a Marker-blue outline.
  The Board-level Create Collection button hides while Multi-select is on, so
  only the selection's Create Collection shows.
  The row's actions mirror the row/card menus: a contained
  Create Collection and an outlined Add to Collection (Collections-enabled only —
  the Board dialog's flow, seeding CollectionEditDialog with the selected Markers,
  and listing every editable collection, disabling full ones), plus outlined
  Favourite/Unfavourite (per-user since #2066 — flips once every pick is
  starred, regardless of `can_edit`), Move to
  Board (shared MarkerSaveToDialog; members already on the target are skipped;
  read-only starred picks save as pointers onto owned Boards)
  and Delete (confirm first) — each acting on the permitted subset
  (no permission for Favourite, `can_edit` or a starred pointer for Move,
  `can_delete` for Delete); the bar renders once at
  least one Marker is selected. In select mode each Marker card carries a
  top-left checkbox overlay on its thumbnail and a primary outline when
  checked, matching the Collection Manage Images tiles.
  The fully paginated overview keeps the saved Marker order (`sort_order`, then numeric ID),
  which drag-reorder and its Undo change; favourite/membership updates and renames do not
  affect order. Filled stars use the primary accent.
  Both views show personally owned Markers plus anything the caller starred
  (#2066), fetched in pages of 200. The Owner facet's "Mine" option and chip
  read "My markers" here (All Boards keeps "Mine" for its Board scope). Cards
  show the image's parent category below the title, or Uncategorized when absent.
  Cards are 234px wide with proportionally scaled 96px covers, including in Board dialogs.
  Marker cards carry no access cue — the shared Collections access cue lives on
  Board tiles instead, leaving Marker tiles correspondingly shorter.
  Pin and title-row edit pencil follow Collection cards; the pin and the h6
  title render in the Marker accent blue (#1565C0 light / #2196F3 dark) and the
  category line's tooltip reads In category {name}.
  Top-right Star/StarBorder favourite takes Collections' cover-picker position, beside Move/Save.
  The star is a per-user toggle every role gets (#2066): silent `PUT/DELETE
/markers/{id}/favourite`, no PATCH, no static badge — except unstarring a
  Marker the caller doesn't own outside elevated view-all, which prunes
  their saved-Board pointers and shows a "Favourite removed" snackbar with
  an Undo that re-stars and re-links them (operator ruling 2026-12-09). A
  read-only starred Marker shows Add to Board… instead of Move/Save outside
  an editable Board; inside one it keeps Move/Save and the remove action.
  The pencil opens the existing editor; Delete and Remove from this Board remain there.
  The destination picker's empty state offers a **Create a Board** link that
  opens New Board above it; a Board created that way lands selected in the
  list, and cancelling leaves the picker untouched (operator ruling,
  2026-12-08).
  The editor mimics Edit Image/Edit Collection chrome: a View Marker button sits
  at the top right of the dialog heading and Delete is a wide destructive button
  whose press opens the standard "Delete Marker?" confirmation dialog.
  Card click opens the saved view; no card overflow or drag-handle icon remains.
  Table columns are Select, Thumbnail, Title, Image, Description, Category,
  Boards, Favourite, Owner, Created, Modified and a fixed trailing Actions.
  Labelled headers sort via TableSortLabel, rows paginate with a per-user
  rows-per-page preference, and the Select column's checkboxes (with a
  Select-all header cell for the page) feed the same bulk actions (Create/Add
  Collection plus Favourite, Move to Board and Delete). Row clicks — and Enter/Space on the focused row — open the Marker
  edit dialog; the Thumbnail cell's button navigates to the saved view.
  Board names navigate; actions and filters work in both views. A Choose columns button on
  the filter row (Table view only) opens the shared reorderable visibility
  dialog; visibility and order persist per user
  (`hrivpref:table-columns:markers:user:<id>` /
  `hrivpref:table-column-order:markers:user:<id>`) and Actions stays a fixed
  trailing column.
  Program-owned Boards retain program-membership ownership semantics in the main row.
- The Collections filter bar components provide popover facets for
  title/description search (Title), Private/Restricted/Public scope
  (multi-select), Hidden (single-select Hidden only/Shown only, its
  own `hidden` facet — #1982), Owner (including **My markers**) and Favourite
  (single-select Favourites only) — on
  both the Board row and overview collage. Scope uses any visible Board
  membership, including visible saved pointers; Favourite Boards are those
  holding a Marker starred by the current viewer. Read-only Markers also
  have an interactive personal star. Active
  facets show deletable summary chips, and Clear filters resets all facets.
- A virtual Favourites tile leads the Boards row while at least one Marker
  is starred (#2066): it matches BoardCard's height in a narrower 235px
  tile slot (operator ruling 2026-12-09), with a circular favourite-active
  grey disc holding a marker-blue star in the cover — the favourite-star
  norm (operator ruling 2026-12-08) — but is client-only —
  not sortable, not a drop target, absent from pickers/recent/All Boards/
  `?board=` links and hidden at zero. It opens a Board-style dialog listing
  every starred Marker with per-row star (unstarring drops the row),
  Edit/Delete per permission and Add to Board… on every row (no Move
  switch); the view closes when the count reaches zero.
- Dragging editable overview Marker cards saves onto editable Board chips;
  read-only starred cards also drag but save as pointers — onto Boards the
  caller owns directly (program-owned Boards are excluded) — and never join
  the list reorder (#2066),
  preserving existing memberships. The dragged tile dims and gains a 3px solid
  primary outline; a valid target carries the shared Category/Image drop-zone
  treatment — a 3px dashed outline with a 3px offset, a slight scale-up, and an
  opaque "Add here" overlay that swaps the tile face while hovering. Success
  shows a snackbar. A Board the Marker already belongs to shows a muted dashed
  outline with a "not allowed" Block icon and an "Already saved" caption, so
  the denied target explains itself rather than staying silent.
  Rejected drops stay unhighlighted but show a snackbar: Already in {Board name},
  or You can't add Markers to {Board name}; no mutation is sent.
  The bottom-centre Snackbar contains the app's filled Alert, using success for
  saves, info for duplicates and warning for other refusals.
  Filled favourite stars are marker blue on a grey disc in Cards and Table —
  the shared favourite-star face (outline off, grey disc + blue star on;
  operator ruling, 2026-12-08) — the same interactive star for every role
  since #2066 (the static read-only badge is gone).
  Failures retain data and show the error. Browse collision logic is unchanged.
- A Board opens in a large dialog, full-screen below the small breakpoint. Its
  fixed heading holds title, authorized edit pencil, count and Select. The exact
  Collections access cue sits beside Managed by and the permitted owner-management
  transfer icon. The title uses Collections-style h6 typography; its count uses
  smaller secondary body2 text. A **Hide Board** / **Show Board** text button with
  the eye icon (the collections detail-header convention) renders for
  `permissions.can_hide` — Hide applies on click, Show opens
  `ShowItemConfirmDialog` first, naming the audience the show restores
  ("everyone" or the listed programs and groups, #1982); the PATCH sends
  `{hidden, version}`. Create Collection is a right-aligned outlined button
  immediately left of Close, disabled for empty Boards. There is no Board overflow.
  Delete is in Edit Board, with a second confirmation and orphan-Marker warning
  (saved pointers do not keep a Marker alive);
  version conflicts block mutations until an explicit reload. Its ordered collage
  scrolls independently and does not inherit overview filters. Editable Boards
  retain member reorder, including pointers visible to the caller. Multi-select sits at the right of each collage toolbar
  and keeps every selection action, including that button, on the same row. The
  in-place `BoardDialog` opened from a Markers drawer Board heading carries the
  same member reorder (whole-card `useSortable`, "Order saved" snackbar with
  Undo) plus the same Multi-select and the Favourite/Move/Delete bulk actions
  (no Collection seeds and no Save-to-Board drop areas — those stay on the
  page). Its snackbar mounts inside the dialog, keeping Undo reachable inside
  the modal focus trap.
- Board URL/history state is retained: Back closes the Board dialog; opening an
  image at its saved view and returning restores that dialog. Flag-off behavior
  makes no Board/Marker requests.
- Mutations refresh silently without unmounting the collage or flashing a page
  loader. Refresh failures retain loaded cards. Board dialog navigation preserves
  the overview and fetches only Board detail; opening editors does not reload it.

### Viewer saved-view interactions

- Add Marker is a persistent mode, with normal drag/scroll/pinch navigation;
  only quick clicks/taps place. Save does not disarm it. Escape cancels an open
  draft first, then disarms placement on the next press; the toolbar also disarms it.
- Placement uses a compact non-modal top-right panel: selected Title, required
  remembered Board picker and a slide-in Add Board pane, titled Add Marker.
  Description starts under collapsed More options. The view-mode star is the
  per-user favourite toggle open to every role (#2066). Favourite in the create/edit form is a tooltip-labelled
  outlined/filled title-row star with aria-pressed, not a checkbox. Cancel removes the draft marker;
  the draft also appears in a leading Unsaved drawer group. One draft is edited at a time.
- Each Marker carries a tethered callout card showing its title, optional
  description and favourite state, anchored in a corner slot beside its pin —
  top-right preferred, then top-left, bottom-right, bottom-left, with 20px
  hysteresis against slot bouncing (#2068). A 1px white tether over a 3px
  soft-grey halo (`rgba(117,117,117,0.6)`, operator ruling 2026-12-08)
  joins the pin edge to the card corner. The card opens only on intent — a
  pin click, a drawer/panel row press, a new Marker or a `?marker=` deep
  link — while its labels are on; with labels off, clicks never reveal a
  card and there is no zoom gating (operator ruling, 2026-12-08). Hover,
  focus and selection never reveal a card. A repeat press on the pin whose
  card is open toggles it closed without navigating or clearing the
  selection; drawer row presses always open. Any press outside the card or
  this viewer's chrome, any user pan/zoom gesture, or Escape closes it — a
  press on another pin opens that pin's card instead. Any drawer
  visibility control that hides the open card's marker — the group eye,
  the row ⋮, a label toggle or the Starred only filter — suspends it, and
  reversing that control restores the card, unless the user pressed,
  panned, zoomed or opened another card in between (operator ruling,
  2026-12-08). Its star is the
  shared favourite-star face: an outline star when off, a marker-blue
  filled star on the grey round fill when on — the same
  `markerFavouriteButtonSx` face as tiles, tables and the Marker form
  (operator ruling, 2026-12-08). An authorized-only pencil on the
  card (hidden in full page) opens the shared inline edit form docked
  top-right, not a central dialog;
  drawer Edit selects/focuses/pans to the same Marker and opens this editor.
  The card carries no per-Marker label toggle —
  labels are a per-Board preference set from the drawer (#2067).
  Every label control — the group icons, the Board label toggles — mirrors
  the live canvas state. Label precedence (#2067): hidden Marker
  > per-Board label preference (a card hides when ANY Board it appears
  > under has labels off) > source-group default for markers on no visible
  > Board. There is no per-Marker label choice.
  > Every viewer can toggle their personal star through the dedicated
  > favourite endpoints, without a version token or success snackbar.
  > The inline form includes title, Boards, star, Save/Cancel and permitted Delete.
  > Description starts collapsed under More options even when filled. Delete opens
  > a secondary confirmation dialog whose Cancel/Escape preserves the editor draft.
  > Outside presses keep the editor open, including presses on other markers/rows;
  > Save/Cancel finish, and explicit Escape cancels/closes. The portalled Save to Board picker remains usable.
  > OCC/error/reload behavior is shared with the existing form; BoardsPage retains its modal editor.
- New Markers save first, change after: Save uses the default (most recently used)
  Board, then a "Saved to {Board} · Change" snackbar's Change opens the inline editor;
  with no default the button reads Choose a Board and opens a Save
  to popover of editable Board rows (cover, name, Marker count, checkmark, aria-pressed)
  ordered selected, then recently used (`hrivpref:marker:recentBoards:<userId>`, falling
  back to the legacy lastBoard key), then name with ID ties; Search Boards appears above
  8 rows. With no Boards yet the popover drops the heading and list for a
  first-run prompt: "You have no Boards yet." with a "Markers are organized into
  Boards." supporting line, a centered Create Board and
  Cancel. Editing shows a Saved to list with remove × and Save to another Board (a dashed
  Choose a Board row when empty). Already-saved Board names are brand-red
  link buttons (aria-label "Open Board: {name}") that stack the Board dialog
  above the editor in the viewer, on Boards & Markers, and inside a Board
  dialog. Closing the stacked Board returns to the mounted draft.
  The current Board inside a Board dialog and newly picked, unsaved Boards
  render as plain text. The
  picker's Create Board slides a New Board
  pane in from the right over the form, reusing the Boards & Markers Add Board field
  set (name, description, and the `AccessLevelField` "Visible to" audience radio —
  Private/Public/Restricted — with the restricted Program/Group
  chips beneath the Restricted option, #1982) plus a Hide/Show Board button beside the pane title
  (#2028); a top-left
  back arrow or Escape returns with the draft preserved. Creation selects the new
  Board; empty names and incomplete restricted scopes disable creation.
- The title-only drawer leaves the bottom toolbar visible. Drawer and panel lists
  omit the redundant Markers total heading. Rows group under their associated
  Boards — a Marker on several Boards lists under each — resolved from the
  Board summaries the markers hook now fetches. The viewer's own Boards head
  the list, then instructor- or program-owned Boards; every other visible
  Board sits inside a collapsed Public & Shared section that expands on click
  or when a shared row is focused, its header carrying the same batch eye/label
  icons. Markers with no visible Board fall under a trailing Other group and a
  draft sits in a leading Unsaved
  group. Group headings are weight-500 titles (body2, or subtitle1 at the
  full-page scale), never
  collapsible and carry no
  counts — Board-name headings are brand `primary.main` links while the
  Public & Shared disclosure header is neutral `text.primary` with a
  right-pointing chevron collapsed and a down chevron expanded. Their
  band, including the embedded Favourites row, is the shared panel heading band —
  `background.default` on the paper surface with a bottom divider — so
  the red keeps 4.5:1 in both themes and a selected row under a heading
  stays distinct. The panel's active tab takes the band colour and drops
  over the tab row's divider like a folder tab; the Links and Image
  details headings share the same band with `text.primary` titles.
  Board headings render as a link that
  opens the Board dialog in place
  over the viewer — the viewer and its URL stay on the image — with an
  “Open Boards & Markers” action opening the page (no Board deep-link).
  Editable rows carry a left grip handle (`Reorder {title}`) that drags the
  row within its Board group; the drop commits the image's editable order to
  `PUT /api/images/{id}/markers/order` and shows the "Order saved" snackbar
  with Undo. Non-editable rows show no handle, and a row can only reorder
  among its own source tier (the server re-sorts mine → instructor → public
  before the per-image `image_sort_order`), so dragging your Marker below an
  instructor row leaves it last of yours.
  Group headings carry inline eye and label icon buttons (aria-pressed, Mixed
  states included) instead of an ellipsis menu; the label icon disables while
  every group marker is hidden. Board headings are preceded by a 16px `Room`
  provenance icon in the tier's surface colour (own Boards "My markers" blue,
  instructor Boards amber, Public & Shared slate) and the section carries a
  `data-provenance` attribute (#2067). The label icon writes the per-Board
  label preference: a Board group toggles that Board, the Public & Shared
  header toggles every shared Board at once, and the Other group writes every
  Board id its rows carry plus the source-group default for rows with none.
  Row menus put Show/Hide marker first, then Edit/Delete only when
  permitted — there is no per-row label item (#2067). A hidden marker always
  hides its label; a shown marker's label hides when ANY Board it appears
  under has labels off, falling back to its source-group default when it
  lists no visible Board. Public-source
  markers default to canvas-hidden (labels enabled but inert while hidden);
  opting them in is per image for every role and never remembered — eye and
  ⋮ writes on public rows land in a transient layer that resets on image
  change and reload, and mixed Board header writes persist only their
  non-public rows (operator ruling, 2026-12-08).
  Starred rows carry a marker-blue filled-star badge left of the ⋮ button; a
  Favourites filter chip — grey fill (#E0E0E0 light / #424242 dark) with a
  marker-blue star and text.primary label while active, the Search
  dialog's toggle-chip pattern (operator ruling,
  2026-12-08) — right-aligned in the drawer's
  header left of the pin/close cluster, or a compact right-aligned header
  row in the embedded panel list — filters the
  canvas pins and the list to favourites whenever the unfiltered list holds
  one, is not persisted, and auto-resets when the starred count reaches zero
  or an external marker focus lands on a non-starred Marker (#2067).
  A row's own ⋮ Show/Hide flags its override `individual` — Board/section
  eye writes and programmatic reveals never flag — and while the flag is
  set and the row differs from at least one sibling in its rendered group,
  the ⋮ carries a red dot plus the ", visibility differs from its Board"
  accessible suffix (operator ruling, 2026-12-08).
  A newly saved Marker carries no row override — labels default on and other
  Markers' preferences keep theirs. Draft-placement labels still
  update live as the title is typed.
  Other default/override/Mixed and localStorage
  semantics remain unchanged.
- Selecting a marker via an edit/delete intent or an external `?marker=`
  navigation from Boards & Markers or search reveals it for that visit only
  when the marker is canvas-hidden — a transient `markerVisible` write, for
  any source, that is never persisted and resets on image change and reload
  (operator ruling, 2026-12-08), so those selections never land
  on an invisible marker. A drawer row click only navigates and selects — a
  canvas-hidden row stays hidden and the viewer's visibility preferences are
  untouched; row clicks never write `?marker=`, so a refresh restores only
  the viewport. External focus serializes
  `?image=&marker=&x=&y=&zoom=&rotation=`; refresh and Browser Back/Forward
  restore the focused marker alongside the viewport.
- Hidden-marker row titles use text.disabled (text.secondary in light mode for
  AA contrast on the still-navigable row) and an accessible “marker hidden”
  suffix; group Mixed → Show markers writes a shown override on every row in
  that group in one batched update.
- Drawer row hover backgrounds span the full width, including the separate
  options button; it does not nest inside the row action.
- Pin/Unpin matches My collections (filled selected pin, no pinned close action,
  unpin does not close). The shared state hook keeps open+pinned per user in
  localStorage — an open drawer survives a reload and stays open until
  intentionally closed; pinning survives image/sequence
  navigation and new viewer pages. Unpinned drawers close on outside presses/clicks,
  including OSD, without consuming placement. Menu portal content is inside;
  its stable container prevents leftover modal backdrops. Pinned drawers ignore
  outside presses and Escape.
- Markers are upright constant-size 27px white discs whose `Room` glyphs are
  coloured by provenance — "My markers" `#1565C0`, "Instructor markers"
  `#D97706`, "Public & Shared" `#546E7A` in both modes — with a subtle
  contrast ring/shadow (#2067). The top-left pin matches the adjacent
  white-on-dark OSD controls; the placement tool shares all normal toolbar states.

- With `features.markers`, Search adds Boards (dashboard icon) and Markers
  (pin icon) chips and title/description matches. Saved-view requests are
  debounced, cancellable and visibility-filtered by the API; an older query's
  results must not replace a newer query. Other search kinds remain local.
- Choosing a Board opens `?page=boards&board=<id>`. Choosing a Marker uses the
  existing source-image/saved-coordinate navigation, preserving x/y/zoom/rotation.
- In Manage Collection's picker, these results instead stage saved-view slots.
  Board expansion follows the displayed member order.
  Choosing a saved-view result immediately hands its draft members to Manage;
  the existing image/category checkbox footer remains for whole-image selections.
  A request failure or an empty Board keeps the picker open with a visible error.
- The flag-off search UI and collection write payloads remain unchanged.

## Permanent image/Sequence side panel (Markers flag)

- Image and Sequence viewers carry one top-right Open/Close viewer panel
  toggle — with `features.markers` it replaces the old Details and top-left
  Markers controls; the Sequence viewer mounts the panel flag-off too
  (its Markers tab simply hides). Flag-off image viewers and Synchronized
  per-pane interfaces retain their previous behavior.
- The panel's `open` state persists per signed-in user like every viewer
  drawer — an open panel stays open across remounts, image changes and
  reloads until intentionally closed. The
  selected tab persists per signed-in user across images,
  Sequence steps and reloads; a fresh storage read wins on remount so another
  browser tab's newer choice is never overwritten. Corrupt or blocked storage
  falls back to session memory; anonymous previews never write user preferences.
- The open header places the exclusive Markers/Links/Image details content
  buttons top-left on the first row with the close toggle opposite at its
  right edge. Selection uses MUI rounded-square action states and exposes
  `aria-pressed`; toggle controls expose expanded state and their panel id.
- At sm+ the 256px permanent panel narrows OSD's image container; navigator, toolbar
  and Sequence edge arrows remain in that area. At xs it overlays the full frame.
- Only the toggle closes the panel: outside presses, selecting the current tab and
  Escape leave it open. Menus, draft cancellation and placement keep their Escape
  semantics. Canvas edit mode leaves an already-open panel in place. Its closed
  trigger retains the existing canvas-edit disabled state; the stored preference
  is unchanged. Saving a Marker never opens the panel — the closed toggle (or the
  Markers tab button, while the open panel sits on another tab) carries a 10px
  amber attention dot ringed in the surface colour (the AppBar bell convention)
  until the list is seen; the legacy Markers trigger badges the same
  way. Marker presses alone never open the panel or drawer.
  The same surfaces carry a red dot while something on the image is hidden
  beyond its defaults — a pin hidden past its stock per-source default or a
  visible pin whose labels are off — and a marker-blue dot while Starred
  only is the only cue; Public &
  Shared's default-hidden markers don't count, and one dot only shows:
  amber wins, then red, then blue (operator ruling, 2026-12-08). The blue
  Starred only dot appears only on the closed drawer/panel opener, never on
  the Markers tab.
- Existing grouped row/visibility menus, dimmed hidden titles and stable menu portal
  behavior are reused without per-item metadata; a row press selects, pans and
  zooms to the Marker's saved view, where its callout card shows. Placement floats beside the image
  and switches an open Details panel to Markers. Closed-panel floating cards leave
  room for the toggle. Details retains its metadata and Viewer controls help text.
  The panel's Details lists every metadata field (copyright, programs, groups,
  dates, dimensions, size, measurement scale, objective power, original file,
  file type, uploader), showing “—” for values not recorded.
  An empty Markers list shows a small Add Marker toolbar icon inline and says
  the button is in the image toolbar.
- Edit Image details lays out Scale, Unit and Objective on one row (stacked at xs).
- Single-image, Sequence and Synchronized viewers show only My and Instructor
  Markers in lists and markers, using the endpoint's existing ownership grouping.
  Other users' public/shared views remain discoverable through the All Boards
  dialog's Public & Shared filter;
  this display scope does not change backend visibility.
- The link icon between Markers and Image details selects the Links tab. Its left-aligned outlined
  Share View button reuses the image page clipboard action with the share caption below it, with an optional
  Graph View action and its own caption below that on sequence collections, followed there by the
  current member's collection-membership links (`GET /api/images/{id}/collections`); the old header
  Share View is hidden only with the panel enabled. Sequence copies a standalone image view with live
  viewport and selection rectangles. Flag-off and Synchronized sharing controls are unchanged.
  The tab carries no instructive footer.

### Viewer Marker polish

- Successful creation selects the returned Marker, re-orients the viewport onto
  it (matching row Edit and marker-click navigation) and shows its callout
  card — it stays open until the next press, pan, zoom or Escape. When
  the markers list is already visible, keyboard focus moves to its list row,
  expanding and scrolling the group as necessary; when it is not, the surface
  stays untouched and an amber dot badges the trigger until the list is seen —
  no auto-open on save.
  Drawer Delete opens the shared confirmation dialog alone — never the
  edit dock. Later reloads do
  not steal focus. Failed saves preserve the draft and previous selection.
- The callout card's favourite star is a named, tooltip-equipped toggle at the
  title row's right, open to every role in both modes, without a visible
  status sentence.
- Dense caption-sized list, metadata and help text follow the page footer scale;
  body2/subtitle2 titles and small form controls preserve the visual hierarchy.
- Marker Playback (#2069): entering full page swaps the marker toolbar button
  to "Marker Playback" (play-overlay icons) and pressing it opens a
  translucent bar over the bottom-left canvas — Skip to first / Previous /
  Play–Pause / Next, a Board-title readout led by the canvas pin's white
  disc in the stop's provenance pin colour with an `i / N` counter, and a
  3px spark-line along the top edge over a 1px dark underlay line, sweeping
  the 5.5s dwell in the stop's dark-surface provenance colour once the
  viewport has settled. The bar matches the OSD toolbar beneath it
  (operator ruling 2026-12-09): a `rgba(0,0,0,0.333)` face on square
  corners, 48px square buttons with ≈32px white glyphs that keep rest on
  hover and fill the primary red `#A74A4A` while pressed (focus-visible
  adds a white outline; disabled dims to 35%), and a shadowed white
  body1 readout beside a 28px white provenance disc (the Image Info
  drawer's body1 baseline, with the callout card and Markers drawer/panel
  scaled to match — operator ruling 2026-12-09); it lifts to 104px while
  the clear-selections button overlaps its lane. While unstarted or
  paused the bar mirrors the OSD toolbar's autoFade — pointer-events off
  at opacity 0, and hovering or focusing the bar re-shows the controls —
  and stays opaque only while playing (operator ruling 2026-12-09). The
  toolbar icon itself is the white pin glyph with a small bottom-right
  play badge; the pressed/active face is the red square holding the
  canvas pin's white disc in pin blue with a grey badge. The queue walks the visible drawer order
  (own Boards, instructor Boards, shared Boards, then Other); the same
  Marker under several Boards is a stop per Board, canvas-hidden pins are
  skipped, and labels-off pins keep their stop but show no callout card. The
  bar opens unstarted (`— / N`); Next, Skip to first or Play moves to stop
  0, Play at the last stop restarts, and settling on the last stop pauses
  without a trailing countdown. **Space** toggles Play/Pause and **[** /
  **]** step (full-page + bar open only, ignored in fields/dialogs); a user
  pan/zoom gesture or arming Ink pauses while keeping the bar — Laser does
  not pause. Entering full page abandons an open marker draft or edit;
  exiting closes the bar. With zero playable stops and the bar closed, the
  button stays dimmed at 35% opacity with a not-allowed cursor and a tooltip
  that says why. An open bar can still be closed if its queue empties.
