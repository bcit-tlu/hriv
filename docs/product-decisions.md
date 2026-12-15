# Product and UI decisions

Rulings by the product owner that are not derivable from the code. They are
conventions, not suggestions: a change that contradicts one needs an explicit
decision first. Each entry links to the feature doc where the behaviour is
specified in detail.

## Access and visibility

- Board Sections were shelved; saved-view organization is by Boards only. See
  [`markers-and-boards.md`](markers-and-boards.md).

- Only admins can see or download source images; instructors and students
  never can. See [`category-visibility-and-programs.md`](category-visibility-and-programs.md).
- Every signed-in role sees the deployed component versions (frontend,
  backend, backup) in the About dialog, so anyone reporting an issue can quote
  them (#1963). The footer versions stay admin-only. See
  [`feedback-subsystem.md`](feedback-subsystem.md).
- Program membership for OIDC users is driven by the OIDC group → program
  mapping (`Program.oidc_group`): login sync adds and removes mapped programs,
  while assignments to programs that have no `oidc_group` are manual and are
  preserved by sync. Do not add other automatic sources of membership.
  Programs and groups remain independent dimensions. See
  [`groups.md`](groups.md) and [`OIDC_SETUP.md`](OIDC_SETUP.md).
- Instructor-set collection visibility overrides student scope.
  See [`collections.md`](collections.md).
- The staff-only instructor note never shows on or under the image viewport
  (the synchronized viewer's caption row, the viewers' info card and the
  **…more** dialog): instructors share the viewer on
  a projector in class. It shows only in the image details, in its own section
  below the metadata. See
  [`image-metadata-and-versioning.md`](image-metadata-and-versioning.md).
- Collections and Boards share one access-level vocabulary — Private,
  Hidden, Restricted, Public — stored as `visibility` + `hidden` and
  derived into `access_level`. The rulings behind the write rules (epic
  #1975 / #1981):
  - **Levels by role:** Hidden and Restricted are curator-only; Private
    and Public are open to every role (curator-to-Private shipped behind
    the rollout flag until #1986 removed it).
    The create dialog's default audience is Private for every role —
    going public is a deliberate pick (#1986 QA); an API create
    that omits `visibility` likewise lands Hidden for a curator. Private
    on create clears the category pick so the new collection stays
    unfiled; widening the audience again restores the Browse scope the
    dialog was opened from.
  - **One Visible to ladder** (#1982): category, collection and Board dialogs
    share `AccessLevelField`; categories never offer Private. Collection/Board
    header Show actions confirm the restored audience; category/image shows
    remain one-click. Hide stays one-click, separate from scope-edit
    authority.
  - **Hidden split out of the ladder** (#2028): the four-level radio conflated
    `hidden` (an overlay flag) with `visibility` (the audience), so a
    Hidden-restricted item showed live-looking kept scope under a level that
    claimed staff-only. `AccessLevelField` now lists audiences only —
    Private/Public/Restricted (Restricted last so its program/group picks
    render directly beneath it) — and `hidden` rides a `HideShowButton` in each
    dialog's header, the Edit Image convention (eye + primary "Hide" ↔
    greyscale eye-off "Show"). Audience and picks stay editable while hidden;
    `private × hidden` is unreachable via mutual exclusion (Private greys
    while hidden, the Hide button greys while Private is selected) — no
    auto-flip, no reason captions. Disabled radio labels render in the
    distinguishable grey (`text.disabled`), and locked hidden states report
    as a disabled reason-labelled button ("Hidden by Category").
  - **A curator's hide overrides an owner on Boards too:** hide authority
    (`can_hide_collection`/`can_hide_board`) is any admin or instructor —
    never ownership-bound — and while an item is `hidden`, callers without
    it get 403 on scope fields (content edits stay open).
  - **Private is never in Browse:** a Private collection never has a
    `category_id` (curator-created Private collections are exempt from
    the curators-must-file rule and stay unfiled), and every path that
    would file one — create, PATCH, move, bulk — is 422
    `private_collection_filed`.
  - **Restricted needs a target:** at least one program or group at all
    times; deleting a program/group demotes emptied Restricted items to
    Hidden instead of silently opening them to every student.
  - **List filters read stored fields** (`visibility`, `hidden`), never
    the derived level; `sort=visibility` orders by the derived level.
  - **Private means user owners only (epic decision 2, #1983):** a
    Private collection or Board is visible by default only
    to its user-owner rows — program ownership never grants Private
    access, and non-owners of every role get 404, never 403. An admin can
    explicitly opt in with `admin_access=true` to admit others' Private items
    on that request only (#1984), using the UI's session-only
    "Admin view" toggle (#1985). Pickers never offer
    elevated rows as destinations. False/omitted does not elevate. True returns
    404 while the flag is off and 403 for non-admins with the flag on. A Marker
    reachable only through another owner's private Board is likewise
    invisible to them unless they use that opt-in. Marker `board_ids` discloses
    only caller-visible authoritative Boards. The student drawer omits
    `public`-source rows unless saved as a pointer on a Board the student
    owns. Pointers never grant access, and assignment PATCHes retain links
    to Boards the caller cannot see.
    See [`access-levels.md`](access-levels.md) and
    [`markers-and-boards.md`](markers-and-boards.md).

## Browse image navigation

- Previous / Next follows only the current category's own images, or root
  uncategorized images, in grid order; it is not a collection, does not wrap
  and has no filmstrip. Offer it only when the selected image is in a scope
  with at least two images. See
  [UI behaviour](ui-behaviour-spec.md#image-viewer-image-details-drawer-and-info-drawer-imagedetailsdrawertesttsx-apptesttsx).

## Collections

- Student caps: at most 10 owned collections per type and at most 20 images
  in a student's sequence collection; admins and instructors are not capped.
  See [`collections.md`](collections.md).
- Concurrent edits use validate-then-compare-and-swap; no server-side sync of
  `hrivpref:` browser preferences.
- Annotations on collection member images are **shared**: they live on the
  image record and appear everywhere the image does — never stored
  per-collection or per-member. Editing them inside a collection viewer is
  gated on the auth `canEditContent` role gate (admin/instructor) — a
  student's `permissions.canEdit` on the collection grants curation, not
  image annotation rights (#1861, #1863). See
  [`collections.md`](collections.md).

## Measurement review

- Detector findings are promoted to `measurement_scale` / `measurement_unit`
  only when a reviewer approves them (optionally corrected); nothing is
  written automatically.
- Existing values are authoritative (very high confidence): never re-detected
  or overwritten. `objective_power` is authoritative once present; approval
  writes it only when absent and records ownership in
  `measurement_findings.approved_objective` so a reset can undo it.
- Objective ↔ scale auto-coordination exists only in Measurement review; Edit
  image keeps the two fields independent. Review and Edit image share one
  scale + unit component. See [`measurement-review.md`](measurement-review.md).
- Detection tuning is a small **semantic** set (`DetectionTuning`:
  sensitivity, min cell size, exclude nuclei) persisted on the finding's
  `params`; raw `DetectorParams` constants never cross the API. The semantic
  defaults map exactly onto the shipped constants, so tuning is opt-in and
  `detector_version` stays put.
- The instructor surface is exactly those three controls
  (`DetectionReviewDialog`, opened from a pending row's thumbnail) — a bare
  OSD view, debounced read-only preview, Apply → PATCH, "Open in viewer" for
  full inspection. `advanced` overrides stay API-only; Apply preserves a
  saved `advanced` rather than wiping it. Reviewed rows keep thumbnail →
  viewer navigation because reviewed params are immutable.
- Approval promotes `params` to `metadata.detection_params` even when the
  reviewer corrected scale or objective — tuning describes detection, not
  the promoted value, so a correction never holds it back. Reset removes it
  only while the stored value still equals the finding's `params` (#1869).
- Counting preprocessing (#1870) ships as a subtractive flat-field behind
  one ops-level boolean `counting_preprocess` — deliberately the only
  knob; per-image tuning arrives only via `metadata.detection_params`.
  Division flat-field and percentile stretch were evaluated and rejected
  (noise amplification; Otsu-invariance). `scripts/counting_regress.py`
  diffs masks/counts across variants on a small corpus — the safety net
  for any future preprocessing change.
- Removing an outline in the count report is permanent until **Reset**
  (#1977): removed outlines are not drawn, so the spot can be redrawn. This
  replaces #1746's click-again-to-restore; there is no per-outline undo. See
  [`object-counting.md`](object-counting.md).

## UI conventions

- Colours come from theme palette tokens, never hard-coded, except the
  approved static OpenSeadragon active/pressed SVG fills.
- Sentence-case headings; copy says "categorize", not "file".
- Controls the user cannot use are hidden, not rendered translucent.
- Buttons are themed MUI `Button`s, not pill `Fab`s.
- Page headers keep actions visible — no `⋮` overflow on page headers
  (owner ruling, #2150; the #2139 `HeaderActionsMenu` pattern was reverted
  on Browse, image view, and collection detail). Edit affordances are
  breadcrumb pencils on the current crumb, not header buttons. The Browse
  toolbar orders its actions by intent (#2150): the left cell is category
  metadata — crumbs + pencil, the state-oriented visibility trigger
  (Visible/Hidden/Hidden by parent → a one-action menu), then the
  restriction chips — and the right cell is pure action: a low-emphasis
  text **Upload Images**, then a `CREATE:` group with
  **Category** (outlined) and **Collection** (contained — the only primary
  action, so collection creation stays the preferred workflow). Below the
  `lg` breakpoint the whole action area drops to a right-aligned second
  row via a CSS grid — no JS width measurement. Structure verbs
  (category/collection convert, move, delete) live in Manage structure:
  the category row `⋮`, the collection row `⋮`, and the per-row trash
  icon. See [`ui-behaviour-spec.md`](ui-behaviour-spec.md).
- **The visibility state trigger is the shared hide/show surface**
  (owner ruling, #2150 follow-up): `VisibilityStateMenu` renders the
  state pill + one-action menu on the Browse toolbar, the
  collection-detail and image-view headers (metadata column — after the
  crumb pencil, before the restriction chips), and the collection/image
  edit dialogs' header slot. Its accessible name is `{Item} visibility:
{state}` and its menu items are sentence-case verbs (**Hide
  collection**, **Show image**); ancestor-locked states degrade to a
  disabled reason pill ("Hidden by parent", "Hidden by Category") and
  non-inherited locks (Private audience, busy dialog) disable the pill
  with no chevron. `HideShowButton` survives only on the Board, Marker
  and category dialogs.
- **Action groups pair a muted caption with buttons** (#2150): `CREATE:`
  on the Browse toolbar, `ADD TO:` on the image-view header
  (`ADD TO:` + outlined **Collection**, accessible name `Add to
collection`). The caption is `variant="button"` typography at
  `0.8125rem` (13px — matching `size="small"` button text), in
  `text.secondary`, outside the button.
- **"Upload Images" is the image-intake verb** (owner ruling, #2139) —
  everywhere intake is offered: the upload modal's title, the
  Manage-images title-row button, the Manage-page header, and the Browse
  toolbar's text action. Naming the mechanism keeps it
  unambiguous beside **Search for images**, which adds _existing_ images
  to a collection draft. Its glyph is `AddPhotoAlternate`. The
  collection-detail header dropped its button (#2150 follow-up) — intake
  lives inside the member manager, whose far-right contained **Search
  for images** is the primary action.
- **Consequence copy surfaces on selection, not as captions** (owner
  ruling, #2150 follow-up): picking **Private** on a filed collection
  reveals an info box under the option ("Collection will move from this
  category to your Personal Collections ⬚ page") the way Restricted
  reveals its scope picks — no subtext sits under the unselected option.
  The member
  manager's counts line names homes precisely: "N images exist only in
  this collection · M images are ↗ linked from elsewhere".
- **Conflicting combinations are selectable, noted, and blocked at Save**
  (owner ruling, #2150 follow-up): on `CollectionEditDialog` the audience
  options no longer disable for state conflicts — a filed pick without
  the unfile verb, a holder going Private, hidden × Private all stay
  selectable; the pick reveals an info note under the option explaining
  why the combination can't be saved, and Save greys until it resolves
  (the header trigger stays live — unhiding is one resolution path).
  `AccessLevelField`'s `conflictNotes` prop carries the pattern;
  authority locks (`canChangeScope`) still disable outright. The edit
  dialog's picker renders under every filing-capable audience (owner
  ruling, final): Public and Restricted alike — both are filed course
  collections — so a staged pick stays visible and editable across the
  flip; only Private hides the control (a private collection can never
  be filed). Create shows the same under whichever non-Private audience
  is selected — a curator's Restricted create requires a filing. The
  picker renders nested under the selected radio
  option (`AccessLevelField`'s `selectionChildren` slot), not as a
  sibling section — the filing reads as part of the audience choice it
  applies to (owner ruling). And collections never sit top-level: a
  Public audience plus the None pick greys Save with an explanatory note,
  even on a record that already is public and unfiled — it must file or
  change audience to save (owner ruling; the gate is waived only for
  callers without filing authority, who get no picker). The root row
  follows the same principle: the
  standard selectable **None (top-level) category** stages the unfile on
  edit, matching create and the image dialogs — the blank anchor row
  survives only on the move dialogs, where unfiling is structural, not
  staged.
- Glyph conventions: the **Collection** create action uses `LibraryAdd`
  (a stack with a plus — the collections glyph family, not a bare `+`) and
  **Add to Collection** uses `AddToPhotos` (the photo-stack-with-plus glyph).
- Menu-item copy conventions (owner ruling, #2139): `⋮` menu items are
  sentence case (**Add category**, **Upload images**, **Move collection**,
  not title case) and destructive verbs name their object (**Delete
  category**, **Delete image**, **Delete collection**, **Delete marker**).
  Named features keep their capitalization — **Share View**, **Graph
  View**. Row-level menus inside dialogs follow the same verbs so the
  affordance reads identically on both surfaces.
- On viewer pages at the `md` breakpoint and up, the OpenSeadragon viewer is
  the only flexible element; tile sizes never jump while resizing (fixed
  minimum, then scroll). Plans for layout changes state concrete pixel values.
- Expand/collapse motion scrolls first, then animates.
- Tables use plain-text name cells with row click; view toggles show icon and
  label.
- The signed-in theme picker lives in a **Preferences** dialog opened from the
  top of the profile menu — a Light / Dark / **System** toggle-button group
  applying immediately (operator picks, 2026-12-12), not in the app bar. The
  signed-out login screen keeps the cycling `ColorModeToggle` button.
- Chromatic: frontend PRs include stories; baselines are accepted by the
  product owner; no white icon backgrounds.
- Announcements (epic #1832) are one stream for every role: one bell with a
  peek + "See all", one page (one stream for all; admins/instructors add filter chips incl. "My announcements"), one composer
  dialog. Release notes are announcements (`kind=release`, default audience
  `staff`), not a separate changelog surface. The Admin page has no Changelog tab.
- Only posts flagged `banner` take the app-bar banner slot (warnings first, then
  pinned, then newest); closing the banner marks the post seen. Pin and banner may
  be combined, but the banner never repeats a post already on screen: none on the
  Announcements page, and none on Home for posts on the Notices shelf (#1953). The Home
  **Notices** shelf shows at most three pinned posts, each in full (never
  truncated) until the reader has seen it, then collapsed to its title (**Close** /
  **Expand** at the top right) — readers collapse, they do not dismiss; the welcome message (#1655) is a seeded pinned `everyone`
  announcement, not bespoke UI. Published pinned posts require an expiry so
  they cannot go stale; drafts are exempt (#1953).
- Announcements are _seen_, never dismissed: the Inbox is the record; an edit
  only resurfaces a post when the author ticks "Notify readers again" (a full
  reset: unseen for everyone, back in every bell and banner slot). The
  Announcements page never auto-marks the viewer's _own_ posts seen, so authors
  see their banner and bell entry exactly as readers do until they dismiss them.
- Announcement kind is a controlled icon set and the icon _is_ the kind
  (Release and Warning are admin-only); emoji are reactions only. "Seen by N
  of M" shows counts to admin/instructor/staff only, never names.
- Board tiles share one compact horizontal card everywhere — the My Boards
  row and the All Boards dialog (#1978): a flush-left square cover, a one-line
  h6 name, and a Marker-count/access-cue row inside a thick 2px Marker-accent
  border that turns brand red on the open Board's tile. Owner names live in
  All Boards' Table view and Owner filter, not on the cards. See
  [`markers-and-boards.md`](markers-and-boards.md).
- Marker ordering is three independent fields, not one shared order
  (#2040): `sort_order` orders the "My Markers" list, `board_markers.sort_order`
  orders members inside a Board, and `image_sort_order` orders the Markers
  drawer on a single image — a marker lives on exactly one image, so drawer
  order is per-image by construction. Reordering in the drawer can never
  surprise-reshuffle the flat list or any Board, and since the drawer still
  partitions by source (mine → instructor → public), only `can_edit` rows get
  handles and a caller's own rows permute only within `mine`. Member reorder
  inside the standalone Board dialog (drawer heading or AppBar popover)
  mirrors the Boards page: whole-card drag plus "Order saved" + Undo.
- Mouse click-to-zoom is disabled in the image viewer — user testing found it
  useless, and it would fire on every laser-pointer/ink click. Scroll, pinch
  and touch double-tap zoom remain. The zoom +/- toolbar buttons stay in
  normal view but hide in full-page mode (#1877).
- Presentation pointer tools (laser pointer, freehand ink) exist only in OSD
  full-page mode, are available to every role, and are strictly ephemeral:
  ink fades ~10s after each stroke and is never persisted to image metadata,
  share links, or exports (#1876).
- Tile overlay action icons (top-right of image/collection/category/board/marker
  tiles) sit on a 55% black disc, 75% on hover — translucent enough to read the
  thumbnail, opaque enough to discern the glyph. The favourite star norm is
  one face everywhere (operator ruling, 2026-12-08): off = a plain outline
  star in the surrounding default icon colour; on = a marker-blue filled
  star on a grey round fill (#E0E0E0 light / #424242 dark, state fills
  #D6D6D6 / #3D3D3D) via `markerFavouriteButtonSx`. Image overlay clusters
  are the one exception: an unfavourited star keeps the cluster's
  translucent black disc with a white outline — a bare outline is
  unreadable on tissue (#2043) — while the favourited state keeps the grey
  disc + blue star norm.
- Marker multi-select bulk actions mirror the row/card menus across every
  surface — Favourite/Unfavourite, Move to Board, Delete — acting on the
  permissioned subset of picks; Collection seeds stay extra where Collections
  are enabled, and Multi-select itself is no longer Collections-gated (#2043).
  Since #2066 the star is per-user: bulk Favourite/Unfavourite covers every
  selected Marker, and Move to Board additionally accepts read-only starred
  Markers as pointer saves.
- The favourite star is a per-user toggle open to every role (#2066): every
  star control calls `PUT/DELETE /api/markers/{id}/favourite` — silently, no
  snackbar — rather than a versioned PATCH, so read-only Markers are
  starrable and there is no favourite OCC path. The static read-only star
  badge is gone. The Marker form's favourite field stays owner-only PATCH.
  The one exception narrows the silent rule (operator ruling 2026-12-09):
  unstarring a Marker the caller doesn't own, outside elevated view-all,
  prunes their saved-Board pointers, so Boards & Markers shows a
  "Favourite removed" snackbar whose Undo re-stars and re-links.
- Starred Markers appear in the My Markers overview regardless of ownership
  (#2066), and the Owner facet's "Mine" option and chip now read
  "My markers". A virtual **Favourites** card leads the Boards row while at
  least one Marker is starred and opens a client-only view (star toggle,
  Edit/Delete per permission, Add to Board… on every row, no Move switch,
  self-closing at zero); it is never a real Board — absent from pickers,
  recent lists, All Boards and `?board=` links.
- Read-only starred Markers save as Board pointers (#2066): they are
  draggable but not list-sortable (the overview reorder submits editable
  rows only), drop targets are limited to Boards the caller owns directly
  (the backend's `is_board_owner` accepts user-owner rows only — program-owned
  Boards are excluded), "Add to Board…" replaces Move/Save unless the open
  editable Board links the Marker via a pointer, and removing a pointer link
  never touches the star. Undoing a pointer move restores the link and its
  cover pin; the link returns at the end of the source Board (#2066).
- Marker callout cards open only on intent (operator ruling, 2026-12-08):
  a pin click, a drawer/panel row press, a newly saved Marker or a
  `?marker=` deep link mounts that Marker's card; a newly saved Marker
  carries no row override — it lands selected, focused and with its
  callout card showing, following its Board preference (#2046, #2067,
  #2068). There is no zoom gating and no assessment peek — with labels
  off, clicks never reveal a card. A repeat press on the pin whose card
  is open toggles it closed without navigating or clearing the
  selection; drawer row presses always open, never toggle. Any other
  press outside the card, any
  user pan or zoom gesture, Escape, or losing pin/label visibility
  closes it; presses inside the card or on this viewer's chrome do not.
  Hiding the open card's marker or labels — by group eye, row ⋮, label
  toggle or the Starred only filter — and showing it again restores the
  card, unless the user pressed, panned, zoomed or opened another card in
  between (operator ruling, 2026-12-08); a card that never displayed and
  a marker that left the list entirely are not remembered.
  Hover, focus and selection never reveal a card — the attention layer
  is gone. There is no
  per-Marker label choice at all (#2067): label visibility is a per-Board
  preference, toggled from the Board group's heading label toggle (or the
  Public & Shared header, which writes every shared Board with Markers on
  this image; the
  Other group writes the Board ids its rows carry plus the source-group
  fallback for unboarded rows). Precedence: hidden
  Marker > per-Board label preference —
  a card hides when ANY Board it appears under has labels off, an
  every-Board rule that deliberately favours Assessment mode so a student's
  pointer on their own Board can't re-show labels an instructor hid — >
  source-group default for markers with no visible Board. Legacy per-Marker
  `labelVisible`/`labelUserSet` rows in the stored preferences are silently
  ignored. The card carries a Favourite star in both modes and an Edit
  pencil only for editable Markers outside full page; authoring stays in
  the docked top-right panel (#2068). The viewer never auto-opens the
  markers surface on save or on marker presses:
  an amber MUI dot badge — 10px with a surface ring, matching the AppBar bell
  convention — marks the closed panel toggle / Markers tab / legacy
  drawer trigger until the list is seen (attention, not a count). The same
  surfaces carry a red `primary` dot while something on the image is hidden
  beyond its defaults — a pin hidden past its stock per-source default or a
  visible pin whose labels are off — and a marker-blue dot while Starred
  only is the only cue (operator ruling 2026-12-08): Public & Shared's
  stock-hidden markers don't count, turning them on doesn't count, and one
  dot only shows at a time — amber wins, then red, then blue. The blue
  Starred only dot appears only on the closed drawer/panel opener, never on
  the Markers tab.
- Callout card placement (#2068): each shown card anchors in a corner slot
  offset 56px past the pin's 13.5px edge — top-right first, then top-left,
  bottom-right, bottom-left — clipped by the viewer bounds and blocked by
  already-placed cards and other pins; a settled quadrant holds until an
  earlier slot fits with a 20px hysteresis margin, and a 1px white tether
  over a 3px soft-grey halo (`rgba(117,117,117,0.6)` — neither the pin disc
  nor the card has an outline, so a dark halo read as a hard edge;
  operator ruling 2026-12-08) joins the pin edge to the card corner.
- Marker provenance is colour-coded three ways (#2067): "My markers"
  (pin `#1565C0`; surface `#1565C0` light / `#2196F3` dark — the light
  surface unifies with the pin, operator ruling 2026-12-08), "Instructor
  markers" (pin `#D97706`; surface `#B45309` light / `#F59E0B` dark) and
  "Public & Shared" (pin `#546E7A`; surface `#6B6966` light / `#90A4AE` dark).
  The pin glyph on the canvas disc and a 16px Room icon in each drawer Board
  heading carry it; a marker with no source renders as public. Copy says
  "My markers", never "Mine".
- The markers drawer badges starred (favourite) rows with a small filled
  star in the marker accent blue left of the ⋮ button, and offers a
  Favourites filter chip in the header — or a
  compact header in the embedded panel list — whenever the unfiltered list
  holds a starred Marker (#2067). The filter hides non-starred pins on the
  canvas and rows in the list (the draft and the Marker being edited stay),
  is not persisted, and auto-resets when the last starred Marker is unstarred
  or when an external `?marker=` focus lands on a non-starred Marker.
  Drawer header cues (operator ruling, 2026-12-08): a group eye toggle
  reads primary red while its rows are not fully visible, and a group
  label toggle reads red while labels are not fully on — the disabled
  "Labels follow marker visibility" state keeps its grey — while the
  active Favourites chip: grey fill (#E0E0E0 light / #424242 dark) with a
  marker-blue star; text stays text.primary (AA) (the Search dialog's
  toggle-chip pattern, operator ruling 2026-12-08; #2067, #2068). The chip
  right-aligns in the legacy drawer header — left of the pin/close cluster
  with a 1u gap — and in the embedded panel's compact header row.
  Drawer Board-name headings are brand-red
  `primary.main` links in both themes; section labels that are not
  links — "Public & Shared", "Other", "Links", "Image details" — use
  neutral `text.primary`. Public & Shared is a disclosure with a right
  chevron when collapsed and down when expanded. Header rows across the
  viewer side panel, including the embedded Favourites row, share one band
  style — `background.default` on the paper
  surface plus a bottom divider — so the red clears 4.5:1 without
  introducing a new shade. The active panel tab takes the band colour
  and connects to the first band below like a folder tab (operator
  ruling 2026-12-09). The favourite star is one marker-blue motif everywhere it
  floats on the viewer: outline off, accent-blue filled star on the grey
  round fill on — tiles, tables, the Marker form and the callout card all
  share it via `markerFavouriteButtonSx`; only the drawer row badge (a
  16px indicator, not a button) is a bare marker-blue star (operator
  ruling, 2026-12-08).
  A row's own ⋮ Show/Hide writes an `individual` flag on its override —
  Board/section eye writes and programmatic reveals (select, `?marker=`
  focus) never flag — and while the flag is
  set and the row's resolved visibility differs from at least one sibling
  in the same rendered group, the ⋮ carries a red `primary` dot and the
  accessible suffix ", visibility differs from its Board" (operator
  ruling, 2026-12-08). Callout card titles centre vertically against the
  header buttons (operator ruling, 2026-12-08).
  Public & Shared pins are opt-in per image for every role and never
  remembered: every `markerVisible` write on a `public`-source Marker —
  the Public & Shared or a shared Board header eye and a row's own ⋮ —
  lands in a transient per-image layer that resets on image change and
  reload, and every programmatic reveal (row Edit/Delete, `?marker=`
  focus, marker selection) reveals the pin for that visit only, for any
  source. Only deliberate eye/⋮ choices on `mine`/`instructor`/sourceless
  Markers persist; legacy persisted `public` item rows are dropped on
  read (operator ruling, 2026-12-08).
- Marker Playback (#2069, epic-closing PR): in full-page the marker toolbar
  button becomes "Marker Playback" (a play-overlay variant of the marker
  icons, active face while open) and opens a translucent bar over the
  bottom-left canvas — skip/previous/play/next controls, a Board readout
  led by the canvas pin's white provenance disc with the `i / N` counter,
  and a 3px spark-line along the bar's top edge (in the stop's
  dark-surface provenance colour over a 1px dark underlay) sweeping the
  dwell. The bar matches the OSD toolbar (operator ruling 2026-12-09):
  `rgba(0,0,0,0.333)` face, square corners, 48px square buttons with
  ≈32px white glyphs, `#A74A4A` pressed fill, 8px readout gaps; it lifts
  past the clear-selections button while they overlap (operator ruling
  2026-12-09). While unstarted or paused the bar mirrors the OSD toolbar's
  autoFade opacity (pointer-events off at 0; hovering or focusing the bar
  re-shows the controls like OSD's own chrome), staying opaque only while
  playing (operator ruling 2026-12-09). The toolbar icon is the white pin
  glyph with a small bottom-right play badge; the pressed/active face is
  the red square holding the canvas pin's white disc in pin blue with a
  grey badge (operator ruling 2026-12-09). In full page the Playback
  surfaces scale to the Image Info drawer's body1 baseline for
  back-of-lab legibility — the bar readout and callout card at body1, a
  28px provenance disc, drawer rows at body1 with subtitle1 Board
  headings, 20px pins/star badges and medium toggles; normal view is
  unchanged (operator ruling 2026-12-09).
  The queue follows the visible drawer
  order — own Boards, instructor Boards, shared Boards, then Other — the
  same Marker under several Boards is a separate stop per Board, and only
  canvas-visible pins queue (labels-off pins stay and simply show no card at
  their stop). The bar opens unstarted; Next, Skip to first or Play moves to
  stop 0; the 5.5s dwell starts when the viewport animation settles and
  settling on the last stop stops playing with no trailing countdown.
  **Space** toggles Play/Pause and **[** / **]** step, active only in
  full-page with the bar open. A user pan/zoom gesture or arming Ink pauses
  while keeping the bar (Laser does not pause); entering full page abandons
  an open marker draft or edit, and exiting closes the bar. With zero
  playable stops and the bar closed, the button stays in place at 35% opacity with a
  not-allowed cursor and an explanatory tooltip — a deliberate carve-out
  from the "disabled controls disappear" convention so the toolbar slot
  never shifts (operator ruling, 2026-12-08).
- The Boards & Markers FilterBar stays above the surfaces it filters — its
  facets narrow both the Boards row and the Markers list — but collapses to a
  Filter by toggle button in a shared controls row (active-filter chips and
  Clear stay visible while collapsed); Multi-select / Choose columns and the
  selection toolbar align right in that same row (#2046).
- Every viewer drawer persists its open state per user in localStorage —
  an open panel, markers drawer or details drawer stays open across remounts,
  image changes and reloads until the user intentionally closes it, and an
  intentionally closed one stays closed. Where a drawer still carries a pin
  (the Markers drawer and My collections), it rides the same record:
  a pinned drawer is pinned-open and drops its close control; closing drops
  the pin. The viewer side panel carries no pin. The selected tab persists alongside on its
  own key, and a fresh storage read wins on remount so a second browser
  tab's newer choice is never clobbered. This reverses the earlier
  session-scoped ruling — remembering furniture is the preference, not a
  surprise (#2046, sequence-viewer drawer redesign).
  The standalone image and sequence collection viewers share the left info
  drawer's open state and the right panel's open state and selected tab.

## Telemetry

- Observability is recorded consistently across pages (same attributes,
  same event shapes). See [`observability-conventions.md`](observability-conventions.md).
- The `error_message` sanitizer uses a narrow DZI allowlist (`TileSize`,
  `Overlap`, `Format`, `Width`, `Height`) rather than redacting every
  `key=value`; frontend and backend sanitizers stay identical.

## Documentation for end users

- Brief, visual, friendly to non-technical readers; editable Markdown
  integrated into the app rather than a separate site.

## Recycle bin

#2105 added schema and archive support; #2106 made binned images missing on
ordinary reads and writes. #2107 added soft deletion and the
[admin bin API](recycle-bin.md); #2108 added subtree binning on category
deletion and #2109 added the Admin tab and delete confirmations. #2111
removed the rollout flag, making binning unconditional.

- Deleting an image moves it to Recently deleted — a `deleted_at` state on
  the image row, not a special category — where an admin can restore it or
  delete it permanently (epic #2084 decisions, recorded at implementation
  start; the detailed feature doc lands with the bin API sub-issue):
  - **Images only.** Categories and collections do not go into the bin.
    The later collection-homes epic blocks category deletion while
    collections are still filed in its subtree.
  - **Admins only.** The bin lives on the Admin page; instructors can
    delete images as before but cannot see, restore or purge them.
  - **Nobody can open a deleted image**, by any path — it answers 404
    like a missing image, for admins outside the bin and direct links too.
  - **Everything is kept** — source file, tiles, metadata, annotations,
    measurements, Markers, collection memberships — while binned. On
    restore, synchronized memberships that no longer fit the cap are dropped.
  - **Restore destination** defaults to the original home when it still
    exists and is eligible; otherwise the admin chooses a destination.
  - **Purge is on demand only** — per image, a selection, or Empty. No
    automatic purge or retention period.
  - **Deleting a category** moves the images in its subtree to the bin
    instead of reparenting them to the Browse root.
  - **Rollout** shipped behind the chart-level `RECYCLE_BIN_ENABLED` flag
    (default off, enabled on `latest` first); the closing issue (#2090)
    validated on `latest`, enabled it everywhere, and removed the flag.
    Hard delete now exists only as purge. The `recycle_bin` key on
    `GET /api/features` stayed as a constant `true` for one release (like
    `counting`/`announcements`) so mixed-version frontend/backend windows
    never promised recovery the deployed API could not perform; #2112
    removed the key and the SPA capability check once deployments
    converged.

## Collections that hold their own images

- A collection can be the place its images live (epic #2091 decisions,
  settled with the product owner 2026-12-09 and recorded at implementation
  start; the detailed feature doc lands with the epic's later sub-issues).
  For users: "A course collection now holds its own images, like a category
  does. A personal collection is your own set of links to images."
  - **One home.** An image's home is a category, a collection, or the
    Browse root — exactly one (`images.home_collection_id`, CHECK against
    also carrying `category_id`). A homed image is always a member of its
    home collection; other collections link to it. There is no copying.
  - **Categories are the tree.** Collections are leaves filed in a
    category; a collection never contains a category. One Manage dialog
    lists categories and their collections in the structure in which they
    exist; one destination picker lists categories and collections and
    serves Upload, Move Image, Bulk Edit Images and
    upload-from-a-collection.
  - **Kinds are not stored.** A collection filed in a category is a course
    collection; unfiled is a personal collection reached from My
    Collections. Type stays `sequence` / `synchronized`.
  - **Levels follow where an item lives.** In the tree (categories, course
    collections): Hidden, Restricted, Public. With its owner (personal
    collections, Boards): Private, Public; Restricted for instructors;
    staff can Hide. Boards are unchanged. Instructors may have personal
    collections.
  - **Containers only narrow (#1975 rule 2 stands).** Restrictions cascade
    category → sub-category → course collection → image. A course
    collection has its own level and the category chain it is filed in
    must also pass, exactly as for a sub-category. A linked image is shown
    only when the viewer passes both the image's own home restrictions and
    the linking collection's restrictions — the two combine; neither
    replaces the other. A student never opens an image they lack access
    to: adding an image the caller cannot see stays rejected, and every
    viewer is filtered per image.
  - **Only sequence collections can be homes.** `synchronized` collections
    are link-only and have no upload workflow. Student collections are
    link-only, always; only collections owned by an admin or instructor
    (or a program) can hold images. A collection that holds images can
    never be Private.
  - **Moving and converting.** A homed image leaves its home collection
    only by Move, which asks for the new home. Course ↔ personal
    conversion ("Convert to personal collection" / "Move to a course
    category") keeps the homed images, and lands as Hidden rather than
    Private. A sequence collection can convert to a category and back;
    converting to a category drops linked members (listed in the
    confirmation). On move-out the requester chooses whether the image
    stays in the old home as an ordinary link (`keep_link`, #2094);
    naming a home requires edit authority on it (not ownership), because
    homing writes its member list.
  - **Picker presentation (#2102, operator refinement of decision 12).** In
    the filing pickers (Edit/Move collection dialogs) the root row is
    blank, greyed out, and non-selectable — it only anchors the top-level
    add-category button. Unfiling is deliberately not offered there: it is
    a structural operation reached through the manage-structure dialog
    (which keeps the decision-12 conversion verbs). The picker's unfiled
    state is named neutrally — "No category" — because personal
    collections exist only behind the Collections app-bar icon and should
    not be named as a species in course-category surfaces. A dedicated
    move/conversion surface is a possible future follow-up.
  - **Private pick unfiles (#2102, operator refinement pre-merge).** The
    Edit Collection dialog gains one carve-out to "unfiling is not offered
    in pickers": on a filed edit, picking **Private** in Visible to IS the
    unfile — staged until Save, using the hide-first/unfile/visibility
    chain (#1982), and re-widening the audience before Save restores the
    original category. The Private option there drops its "only you" /
    "only owners" descriptor and carries the consequence caption
    ("Collection will move from this category to the My Collections
    page") instead. The picker itself still offers no unfile verb; the
    manage-structure conversion verbs are unchanged.
  - **New Collection picker root row (#2102, operator refinement).** The
    create dialog's picker opens on the standard selectable root row —
    "None (top-level) category" with its add-child button on the right —
    matching the image pickers instead of the legacy "+ New top-level
    category" row, and the collapsed select names the unfiled default
    with that label (no "Select a category" placeholder). A Public or
    Restricted create still requires a real category, so the None row is
    a truthful display of the unfiled default rather than a submittable
    choice. The shared picker default label was standardized to "None
    (top-level) category" across the image and collection pickers in the
    same pass; Edit/Move filing pickers keep the blank non-selectable
    anchor row.
  - **Warnings.** Converting or deleting a collection warns when its
    images are linked from other collections.
  - **Deletion.** Deleting a collection that holds images sends them to
    the recycle bin. A category cannot be deleted while it or any of its
    sub-categories contains a collection; otherwise the whole subtree is
    deleted and its images go to the bin, with counts and a
    linked-elsewhere warning in the confirmation.
  - **Ownership continuity.** Deleting a user or program that is the only
    owner of a collection holding images requires choosing a new owner in
    the same step — including every bulk action that removes users,
    programs or owners. Link-only collections a user solely owns are
    deleted with the user, as today. Ownerless collections are flagged to
    admins.
  - **No automatic conversion.** Existing one-category collections are not
    converted automatically; a report lists them with a one-step
    conversion an instructor confirms.
  - **Duplicates report shape (#2103, settled at implementation).** The
    report lives behind the **One-category duplicates…** button in the
    Manage structure dialog and lists every filed sequence collection
    whose members all share one home category. Only an **exact copy** —
    same image set, and the category has no sub-categories or other
    collections — gets the one-step Convert; every other pair just
    describes what differs. Conversion absorbs the category _into_ the
    collection (member order, saved views and labels survive because the
    membership rows are never rewritten), carries the category's
    restrictions and Hidden state without widening, refiles the
    collection where the category sat, and deletes the emptied category.
    Both endpoints are role-scoped (admin/instructor), matching the other
    conversions — the fleet-wide report is curatorial cleanup data, and
    the absorb touches only globally-curatorial operations. Non-widening
    guards keep role-only authority safe: absorb 422s unless the
    collection is filed beside the category, has no student/staff user
    owners (homing course images would hand them recycle-bin authority,
    and a student co-owner would bypass a carried Hidden/Restricted
    gate), and its own audience is open or already identical to the
    category's; a concurrent member edit mid-validation answers 409.
  - **Surfaces.** The Collections tab is removed; the My Collections
    drawer becomes a My Collections page opened from an app-bar icon to
    the right of Search. Homed images carry no mark; only linked images
    are distinguished — the link icon already means "this pane is
    synchronized".
  - **My Collections page shape (#2102, settled at implementation start
    2026-12-12).** The drawer's owned feed becomes the page's primary
    content: Personal / Course sections with category-path captions,
    client-side search/sort, and a per-card Manage-images affordance —
    not the fleet facets. Non-students keep the full fleet Table (all
    facets, bulk actions) and the fleet Graph one toggle away; students
    get only the flat owned grid, with create caps computed from the
    feed. Ownerless triage moves to the Admin page as an inline list
    with per-row open/reassign (not a deep link into the pre-filtered
    fleet table). Student collections stay reachable via the fleet
    table's Owner facet on the same page. URLs spell the page
    `?page=my-collections` while the internal page id stays
    `collections`; both spellings deep-link, and telemetry keeps the
    internal id.
  - **Collections page refinements (#2102, operator pass pre-merge
    2026-12).** The page and its app-bar icon are named **Collections**;
    the owned feed organizes under **My Collections** / **Course
    Collections** tabs (the toggle's Mine/Cards entry is retired —
    Table/Graph stay as the staff-only fleet toggle beside the tabs),
    and My Collections tiles carry no move affordance (filing happens in
    the Edit dialog). The New/Edit Collection dialog puts Visible to
    beneath the description and renders the category picker nested under
    the selected option — under Public on edit, under any non-Private
    audience on create. The Add/Edit Images dialogs order fields
    dropzone → name → description → copyright → instructor note →
    [category picker] → measurement → metadata, move visibility to a
    Hide/Show button in the dialog header (the Edit Image convention),
    and render no category picker when the upload was opened from a
    collection (the destination is fixed to it).
  - **Linked-member mark (#2100, picked 2026-12-11).** Linked members carry
    a small circular badge with the `Share` glyph pinned to the tile's
    top-left corner — the share metaphor for "shown here, lives elsewhere".
    In the collection Manage dialog it renders in the outer tile box at the
    exact mirror of the top-right remove control (same 22×22 disc, same
    height); in the filmstrip it is a smaller 18px badge inside the thumb,
    clear of the bottom-right position chip. No per-tile text labels; a
    tooltip names the home. Synchronized collections show no marks (they
    can never be homes, so every member is linked). Students see none of
    it. "Also in" lists render linked collection names as links that open
    them, with a count for the rest.
  - **Rollout** shipped behind the chart-level `COLLECTION_HOMES_ENABLED`
    flag (default off, enabled on `latest` first), enabled on `stable`
    once the product owner signed off, and removed by the closing
    issue (#2104) — the `/api/features` `collection_homes` key keeps
    reporting `true` for one release as a compat constant. Production
    keeps student access to collections off until a separate decision.

## Delivery

- Epics that span releases ship trunk-based behind a chart-level runtime flag
  (env var, default off, enabled on `latest` first) and the flag is removed by
  the epic's closing issue. The SPA reads flags from `GET /api/features`.
