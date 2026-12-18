---
name: hriv-frontend-ui
description: Work on HRIV frontend React/Vite TypeScript code, Material UI screens, OpenSeadragon viewer UI, category trees, image management, API client wrappers, frontend state hooks, frontend tests, and UX behavior under frontend/src or frontend/tests. Use when changing UI workflows, component behavior, API mapping, browse/manage pages, drag-and-drop tiles, or frontend docs.
---

# HRIV Frontend UI

Use this skill for frontend changes in `frontend/src`, `frontend/tests`, and
frontend-facing behavior described in docs.

## Start Here

1. Read `references/frontend-map.md` for component boundaries, state hooks, and
   fragile UI contracts.
2. Read `../../../docs/ui-behaviour-spec.md` when changing user-visible UI.
3. Read `../../../docs/agent-test-matrix.md` to choose tests.
4. For category/program/group visibility UI, also use `$hriv-access-control`.
5. For viewer, annotations, upload, replacement, or metadata UX, also use
   `$hriv-image-workflows`.

## Frontend Rules

- Use strict TypeScript and functional React components.
- Prefer existing hooks and API wrappers in `api.ts`; keep snake_case to
  camelCase mapping centralized and deliberate.
- `npm ci` installs the repo-local `.githooks/pre-commit` hook unless
  `core.hooksPath` is already customized; the hook runs Prettier on staged
  files before commit.
- Do not treat frontend filtering as security. Mirrored filtering is UX only;
  backend routers enforce student visibility. Category card covers are the
  sanctioned exception (#1609): `CategoryTile` renders the server-emitted
  `cardThumb` verbatim (thumbnail-only token, renewed via `fetchCategory`,
  never `GET /api/images/{id}`) and `useBrowseData` maps `card_image_id` /
  `card_thumb` from server fields — never from `metadata_extra`, which the
  backend scrubs for students.
- Do not change drag-and-drop collision logic, drop zones, collision priority,
  or activation constraints without reading `../../../docs/drag-and-drop.md`
  and planning a human feel-test.
- BoardsPage and BoardDialog share the frames in `boardDnd.tsx`; those
  surfaces and the viewer's Marker list share the sensors in
  `boardDndUtils.ts`. Keep Save-to-Board drop areas on BoardsPage only.
  Drawer/panel grips are for editable rows, scoped to one group and source
  tier; merge that segment into the stored per-image order, not the
  source-tier display order. Undo uses the versions returned by the save.
- Preserve stable dimensions for tile grids, toolbar controls, and viewer
  surfaces so dynamic labels and hover states do not shift layout.
- New components in `src/components/` require a `*.stories.tsx` covering each
  meaningfully distinct visual state; new UI inside existing pages/containers
  requires one only when the change is extractable into a component worth
  isolating, and behavior changes to already-storied components need no new
  stories. Stories are permanent Chromatic baselines — target real visual
  variance, not one story per code path.
- Story conventions: `Components/<Name>` title, `Basic` first, attached
  `<Name>.docs.mdx` page, `play` functions for small deterministic
  interactions, deterministic fixtures, `parameters.chromatic.modes` for
  theme/viewport variants, and `parameters.chromatic` tuning for noisy
  stories. See `../../../docs/storybook-chromatic.md`.

## Validation

For linked-original moves, run the `MoveOriginalsDialog` stories and the
`ManageCategoriesDialog`, `CollectionManageDialog` and `CollectionsPage`
tests. Check a partial category match and a repeated saved view. No move
should trigger a category delete or a staged membership save.

For recycle-bin surfaces, deletes always bin and the temporary
`recycleBin` capability check was removed in #2112.
The restore picker sends
`fallback_category_id` for missing originals, and **Empty** confirms
explicit IDs rather than sending `all: true`. See
[Recycle bin](../../../docs/recycle-bin.md).

Collection/Board access presentation is shared: `accessLevel.ts` derives the
level (server `accessLevel` wins; fallback is Private before Hidden before
stored visibility), gates student cues to user-owned items, and exposes
`accessCueRenders` for flex-wrapper gating. Use `components/AccessCue.tsx`,
not local visibility chips: Private lock, Hidden eye-off, no Public cue;
Restricted has no cue beside scope chips but retains a fallback without them.
Pass viewer/ownership context at role-aware call sites; an absent viewer is
treated as non-student. Board call sites pass `hidden` and server `access_level`
as well as `visibility`, so hidden Boards get an eye-off cue. Collection tiles avoid duplicating their hidden
eye-off-by-name treatment. Table Scope sorting uses `sort=access_level` via
`useCollectionsData.ts`; the server's `sort=visibility` is now an alias for
the same level ladder, not stored-audience sorting. See the access-cue entry in
`docs/agent-test-matrix.md` for unit, story and server-sort checks.

Use `AccessLevelField` for category, collection and Board create/edit access
(#1982, split in #2028): Visible to is audience-only — Private/Restricted/Public.
Categories never offer Private; Restricted and hiding are curatorial, and Private
collections are flag-gated for curators and disabled on filed edits. Hidden uses
the dialog-header `HideShowButton`; authorized curators can edit audience and
Restricted scope picks while hidden. Private and Hidden are mutually exclusive:
Private is disabled while hidden and Hide is disabled while Private, with no
automatic Private-to-Public conversion. Audience changes keep hidden. Preserve hide-only and
pure-show authority separately from scope edits. Collection models map
`access_level` to `accessLevel`; Boards retain the API's snake_case field.
Use `ShowItemConfirmDialog` for direct collection/Board Show controls, naming
the restored audience; hide stays one-click. Bulk Edit and edit-level changes
write on Save without that confirmation. Category/image shows stay one-click.
The collections Hidden facet sends `hidden=true/false` independently of
visibility. Boards filter the overview locally; All Boards discovery and
assignment pickers receive the unfiltered, caller-visible list. All Boards
has its own independent filters in `AllBoardsDialog` (#1997), including Hidden;
do not apply the overview filter state to discovery or assignment pickers.

Access levels are unconditional (#1986 removed the rollout flag;
`GET /api/features` keeps `access_levels: true` for one release as a
compat key and the SPA still reads it — an older API reporting
`access_levels: false` keeps flag-off UI until the key drops).
Owners-only Private reads
apply to every role,
including admins by default; `admin_access=true` is an explicit per-request
admin opt-in wired to the Collections and Boards & Markers filter bars as
**Admin view** (#1985), not an AccessCue. The toggle is
in-memory only; list requests use it and elevated-row follow-ups retain access
after it is switched off. Opened elevated items show an information banner.
Keep destination pickers and image-viewer Marker surfaces unelevated; see
`docs/access-levels.md` for the isolation contract and the test matrix for
session-reset and request-propagation checks.
True is 403 for other roles; false/omitted is not
elevated. Program ownership is not user ownership. The API applies
Marker ownership-or-visible-authoritative-Board reads to every role.
Use `markerBoardIds` / `markerOnBoard` for presentation or duplicate
checks; keep `pointer_board_ids` out of assignment PATCHes. Invisible
authoritative links survive assignment PATCHes; never infer removal from
absent `board_ids`. Student drawers omit `public`-source rows unless the
caller has a saved pointer on their own Board. These are backend gates,
not AccessCue presentation rules. `MarkerOut.favourite` is the viewer's star,
not a shared Marker field. View-mode stars use `setMarkerFavourite` rather
than a versioned Marker PATCH, including for read-only rows. Keep virtual
Favourites out of Board pickers, URLs and DnD. Use `saveMarkerOrPointer`
for Board saves and the resulting Undo kind; add-only flows use
`MarkerSaveToDialog` with `mode="add"`.

Keep the viewer's **Favourites** filter local to `ImageViewer`, separate
from persisted visibility preferences. Resolve label visibility in
`useMarkerVisibilityPrefs` against all visible Board IDs, including pointers
via `markerBoardIds.ts`. One Board with labels off suppresses the callout;
hover, focus and selection never open it. Keep view-mode stars in
`MarkerCalloutCard` and editing in `MarkerEditDock`, mounted only while
editing. Do not add per-row label overrides. Use `getMarkerSourceColor`
from `theme.ts` for canvas pins and drawer headings.

For Marker Playback, reuse `markerDrawerGroups.ts` for drawer order and
queue construction. Keep the full-page state, timer and shortcuts in
`ImageViewer` and the controls and dwell spark-line in `MarkerPlaybackBar`.
Keep the full-page toolbar slot dimmed when the bar is closed and no stops
can play. Ink or viewport gestures pause playback; Laser does not.

Use `panelHeadingBandSx` for the viewer's section headers and embedded
Favourites row. Only Board-name links are brand red; keep disclosure and
section labels neutral. Host the Saved-to Board dialog above the mounted
`MarkerFormDialog` via `onOpenBoard`; only persisted rows link, excluding
the hosting Board (`selfBoardId`).

Clients must omit locked scope fields during hidden-item content edits;
`permissions.can_change_scope` is false for callers without hide authority.
See `docs/access-levels.md` and the flag/write tests in the test matrix.

Run focused Vitest targets for touched components or hooks:

Image text is `description` plus `instructor_note` (#1925), not `note`.
Keep instructor notes out of captions and the Description dialog in all three
viewers, even for curators; within viewers, display them in image details'
separate locked section below metadata. Manage also has an Instructor note
column with sorting/filtering, and Search has an Instructor note scope.
Students have no instructor-note field/filter/column;
staff can read but not edit it. Reuse `InstructorNoteField` for editable forms
and preserve Edit Details order: Name, Description, Category, Instructor note,
Copyright. Both fields have a 500-character limit. See
`docs/image-metadata-and-versioning.md` and the image-text test-matrix entry.

Manage Images' **Uploaded by** column uses `uploaded_by_name` from
`GET /api/images/`, not per-row source-info requests. Keep it hidden by
default and sortable when enabled through **Choose columns**, with `—`
for an unknown uploader.

```bash
npm test -- <test file or pattern>
```

Check repo formatting when you touch frontend files or docs:

Password-management/session changes are covered by `passwordSession.test.tsx`,
`passwordErrors.test.ts`, `components/PasswordSetupScreen.test.tsx`,
`components/ChangePasswordDialog.test.tsx`, `components/ForcedPasswordChangeScreen.test.tsx`, and
`components/AppShell.test.tsx`. Preview the setup, change dialog, and forced-change
Storybook states; the auth gate lives above the shell in `AuthContext.tsx`.

Admin invitation changes also require `components/PeoplePage.test.tsx`,
`components/AddEditPersonModal.test.tsx`, `components/PasswordSetupLinkDialog.test.tsx`
and User API cases in `api.test.ts`. Check both create modes, disabled SSO/inactive
actions, direct password edits/blank preservation, mint retry from Edit Person, and clipboard
feedback. Never persist or log the setup credential; its state belongs only to
the mounted link dialog.

People credential chips live in the hideable Sign-in column. Admin setup-link
controls belong in Edit Person for another saved active passwordless local user;
self-profile and own-row editors hide them. There is no Clear password button
or confirmation. Admins type a new Password or leave blank to keep it. Regenerate
password link is a switch for another active local-password user: disable
Password/forced change, save explicit null without the forced flag, then mint.
Mint failure leaves the saved passwordless account eligible for Edit Person retry.

```bash
npm run format:check
```

When touching `*.stories.*` or `*.docs.mdx`, also verify the Storybook build
and story tests (play functions run in Chromium; the script runs files
serially by default because dialog/popover stories can time out in parallel):

```bash
npm run build-storybook
npx playwright install chromium  # once per machine
npm run test:storybook -- --run
```

Run the frontend suite before a PR when practical:

```bash
npm test
```
