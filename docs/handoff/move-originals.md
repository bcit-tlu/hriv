# Move linked originals - 2026-12-16

Local worktree `move-originals`, branch `feat/move-linked-originals` based
on `396b62c6`. Initial implementation notes. No pending operator
decision. See [decisions](../decisions.md) and the
[API contract](../collections.md#moving-linked-originals).

1. Category deletion now explains what disappears and offers a separate
   move review for eligible originals. Never delete on move.
2. Manage Images supports one, selected or all linked originals. Existing
   views, labels, order and other links survive.
3. The backend validates the destinations, source homes, existing memberships
   and destination versions in one transaction. No migration required.

Targeted checks passed: 477 backend tests with disposable PostgreSQL,
700 frontend tests, 17 Chromium stories, production and Storybook builds,
changed-file ESLint and Prettier. The disposable database has been stopped.

Next: exercise the full instructor flow on a disposable app stack. Use a
category with one unlinked image, one linked to two sequences and one with
two saved views. Verify student access before and after moving to a restricted
sequence. Confirm the category remains and a new deletion check excludes
the moved originals. No live user data is needed.

From this worktree:

```sh
nix-shell --run 'cd frontend && npm run storybook'
nix-shell --run 'cd frontend && npm test -- tests/App.test.tsx tests/components/{CollectionManageDialog,ManageCategoriesDialog,CollectionsPage}.test.tsx tests/api.test.ts'
```

## 2026-12-17 - Review adjustments

Local only. The move review groups by route, distinguishes Hidden from
named audience changes and drops generic warnings. Location links to
the home collection in Images and to resolved categories and collections
in viewer details. The Browse cache now preserves the location payload.

851 focused frontend tests and 24 Chromium stories passed, as did the
frontend and Storybook builds, changed-file lint and repo formatting.
No backend change in this pass. The disposable-stack check above remains.
Also try both Location links and Back from an open image and collection.

```sh
nix-shell --run 'cd frontend && npm run test:storybook -- --run src/components/{MoveOriginalsDialog,ImageDetailsDrawer,CollectionLink,ManageCategoriesDialog,CollectionManageDialog}.stories.tsx'
```

## 2026-12-17 - Vertical review and Images table links

Local only. Location now shares real category links with the drawer. The
move dialog now puts the total in the heading and adds spacing around
the arrow and access text. Only multi-route moves keep counts beside
the arrows. Verified at desktop and 320px; 161 dialog tests and six
move stories passed after this adjustment. Check
the `HiddenAndRestricted` and `ImageLocation` stories. 555 focused unit
tests and 27 Chromium stories passed, plus both builds, lint and formatting.
The full-stack check is still outstanding; no new operator decision needed.

```sh
nix-shell --run 'cd frontend && npm test -- tests/components/{ManagePage,CategoryBreadcrumb,ImageDetailsDrawer,ManageCategoriesDialog,CollectionManageDialog}.test.tsx'
```

## 2026-12-17 - Move arrow and restriction chips

Local UI refinement only. `MixedRestrictions` shows both chip types and
assignment states. Inherited fills use the shared 60% emphasis against
theme paper, not translucent labels. Verified light and dark contrast,
320px layout, 244 unit tests, seven Chromium stories and both builds.
No new pending decision. The disposable-stack walkthrough remains open.
Collection confirmations center the heading and summary at up to 520px,
with 20px above and below the arrow. Category cleanup stays left-aligned.
Verified desktop and 320px layouts; all seven move stories still pass.

```sh
nix-shell --run 'cd frontend && npm run test:storybook -- --run src/components/MoveOriginalsDialog.stories.tsx'
```

## 2026-12-17 - [PR #2171](https://github.com/bcit-tlu/hriv/pull/2171)

Integrated the visibility switches from main. Check hiding immediately
after moving. The first review called out inactive curator owners and
student co-owner access. Check the `StudentCoOwner` story and the
`home_eligible` hint in both move entry points. Use a fresh migrated
PostgreSQL fixture for each full backend run (the reorder fixture leaves
images behind). No operator decisions pending; no merge requested.

```sh
nix-shell --run 'gh pr checks 2171 --repo bcit-tlu/hriv'
```
