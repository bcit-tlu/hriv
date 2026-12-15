# Collection compatibility and creation paths (#2152)

The [approved rules](product-decisions.md#personal-and-course-collections-approved-redesign-2151)
are the target. This is a read-only assessment of `84834eca` and the
overlapping changes in #2140 (`340f3092`), not a migration or a rollout.

## Read-only inventory

Run the [single aggregate query](../backend/scripts/audit_collection_domains.sql)
against each authoritative environment separately, on a connection with
read access to all relevant rows. Use a current migrated HRIV schema with
collection homes. From the repository root, with a configured PostgreSQL
service and `psql`:

```sh
nix-shell -p postgresql --run 'psql -X -x -v ON_ERROR_STOP=1 \
  -c "BEGIN READ ONLY" -c "SET LOCAL statement_timeout = 30000" \
  -f backend/scripts/audit_collection_domains.sql -c ROLLBACK'
```

Check the target service before running. Stop on schema or permission errors;
do not interpret a failed query as zero. Capture the environment, timestamp,
schema revision and aggregate counts only. No names, content or IDs in tickets.

- Each row counts **collections**, not images or owners. An absent location
  has no rows. `review_total` counts each flagged collection once per location;
  other columns overlap. Public and Restricted include Hidden records.
- `holders` includes original images and pending/processing uploads or imports,
  matching `collection_holds_images`. Terminal jobs, links and a binned
  image's remembered destination are not current homes. `invalid_home`
  checks filing, type and ownership. Rerun after pending work completes.
- Ownership uses `collection_owners` plus program ownership, not the creator.
  `shared` counts multiple individual owners. Program ownership can overlap
  any user role. `inactive_only` excludes program-owned sets. A filed student
  or staff owner is a review signal, not an instruction to revoke access.
- `scope_mismatch` means Restricted without a target or another audience with
  targets. Hidden counts describe the collection itself, not inherited hiding.
  `hidden_student_owned` and `hidden_holder` are clues, **not** proof of
  moderation or conversion. A removed last scope target can also leave a
  Public + Hidden record. No cause or moderator is recorded on the collection.

### Local baseline, not deployed counts

On 2026-12-15 a fresh PostgreSQL 16 database migrated to `0058_bin_home_memory`
and loaded with `db/seed.sql` produced:

| Location | Total | Review | Private | Public | Restricted | Hidden | Holders | Shared / program / ownerless |
| -------- | ----: | -----: | ------: | -----: | ---------: | -----: | ------: | ---------------------------: |
| Unfiled  |     3 |      2 |       1 |      1 |          1 |      1 |       0 |                    0 / 0 / 0 |
| Filed    |     1 |      0 |       0 |      1 |          0 |      0 |       0 |                    0 / 0 / 0 |

The two exceptions are distinct: one Hidden Public and one targeted Restricted
set. Preserve these cases as compatibility fixtures, not examples of valid
new Personal writes. No conclusion about a deployed migration follows from
this seed. The [database test](../backend/tests/test_collection_domain_audit.py)
uses temporary tables on a migrated `TEST_DATABASE_URL`, including overlapping
ownership, pending jobs, a valid program-owned home and an invalid home.

### Deployed snapshot (2026-12-15, 18:03 UTC)

The same read-only query ran on four deployments at `0058_bin_home_memory`.
These are separate snapshots, not a combined inventory. Two additional
target deployments had zero collection rows; they do not represent the
populated environments below. Repeat the audit before rollout.

| Environment | Location | Total | Review | Private | Public | Restricted | Hidden | Holders | Shared / program / ownerless |
| ----------- | -------- | ----: | -----: | ------: | -----: | ---------: | -----: | ------: | ---------------------------: |
| Stable      | Filed    |    14 |      0 |       0 |     14 |          0 |      1 |       6 |                    0 / 0 / 0 |
| Stable      | Unfiled  |     0 |      0 |       0 |      0 |          0 |      0 |       0 |                    0 / 0 / 0 |
| Latest      | Filed    |    22 |      2 |       0 |     22 |          0 |      4 |       2 |                    1 / 2 / 0 |
| Latest      | Unfiled  |     4 |      1 |       2 |      2 |          0 |      0 |       0 |                    1 / 0 / 0 |

No pending destinations, invalid homes or scope mismatches were found.
An aggregate ownership cross-check on Latest distinguished three cases,
all link-only or empty:

1. One unfiled Public collection has both a student and an active curator
   among its owners. This conflicts with single ownership. Preserve access
   for all existing owners until the operator approves a disposition.
2. One filed Hidden collection has student and active curator co-ownership.
   Student owners can retain access despite collection hiding, subject to
   ancestor checks. Confirm intent; do not change the audience or owners.
3. One filed collection has only an inactive individual owner and no program.
   It is not ownerless. Review stewardship separately from orphan recovery.

Only the first is an established conflict with the new ownership rule.
The two filed records warrant review, not automatic remediation. There is
no evidence here for a bulk rewrite or image migration.

### Manual staging review (operator action, not a migration)

Use the existing Collections table on staging. Clear filters and show Category,
Owner, Scope and Visibility. The three cases above are non-Private; they do
not need Admin view. Use an administrator for the stewardship review.

1. Find the unfiled Public set with multiple owners. Inspect **Manage owners**
   without saving. Ask the owners who should retain the Personal set and
   confirm what the other owner would lose. Do not assume the creator is
   the right owner. If unresolved, preserve the exception and hold enforcement.
2. Filter to Hidden and student-curated, then check the filed result's
   current owners. The student-curated badge can reflect a former creator.
   Confirm whether a student should have owner access while the lab is
   Hidden. Do not show the lab to resolve this question.
3. Clear filters. Cross-check sole individual owners of filed collections
   against People for inactive status. Confirm an active successor with the
   program before deciding whether to reassign. An inactive owner will not
   appear in the ownerless queue.

Record the disposition privately. Require explicit approval for each change
and recheck current ownership before saving. Rerun the aggregate report and
verify access after any approved repair. A reviewed Course exception can
remain in `review_total`; getting to zero is not the goal.

## Compatibility plan for #2153

Apply the existing read checks before any inventory or repair view. Keep
direct links, existing authorized owners' access and current restrictions.
Never treat "unfiled" alone as proof that a record is safe to rewrite. The
following are proposed handling rules, not actions performed by the audit.

| Observation                                                                | Proposed handling until resolved                                                                                                                                                                  |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One active owner, unfiled, links only, Private or shown Public, no targets | Compatible, including Public instructor sets. No filing or conversion needed.                                                                                                                     |
| Hidden unfiled                                                             | Preserve the hold, scope lock and owner access. Allow curator review without making owner Hide available. Do not infer release from a rename or owner change.                                     |
| Restricted unfiled or inconsistent scope                                   | Preserve access checks and existing targets. Require explicit review of intended destination and audience. Never fall back to shown Public.                                                       |
| Unfiled originals, active jobs, or ineligible filed home                   | Retain the home and membership. Block new homing there, recheck after jobs finish and seek an approved repair. Check restore eligibility again, including remembered destinations.                |
| Shared, program-owned or inactive-only unfiled                             | Preserve authorized access and current ownership; no automatic selection of a sole owner. Use the existing ownerless recovery path for orphans, including explicit admin access for Private work. |
| Filed with student/staff owners, or no active steward                      | Review edit and owner exceptions, especially access to Hidden items. Preserve existing ownership pending a decision. Program ownership alone is valid on Course.                                  |

Keep exceptions reachable under their current permissions via inventory,
authorized detail links and an owner recovery route before removing the old
tabs. Never expose another person's Private work via a shared list. Permit
unrelated edits without resending locked scope; reject invalid transitions
before changing anything. Check move, bulk, ownership, category deletion,
conversion in both directions, uploads and restore, not just the form.

For older exports, evaluate legacy access conversion and owner reconstruction
before replacing any data. Pre-home archives have no original-image homes.
If compatibility cannot be guaranteed, stop before destructive import and
report aggregate exceptions. Test round-trip on an isolated copy.

Introduce flag-off compatibility first. A legacy curator request explicitly
setting Public without `hidden` can mean **shown**, not the new Hidden default.
Test omitted fields separately from explicit choices. Do not let stale clients
publish drafts or run the old multi-request hide/unfile/edit sequence against
new rules. Review client/server compatibility before enabling writes; use a
version guard or coordinated cutover if needed. Rehearse turning the flag
off against post-change records, including editing an unfiled Public set in
the #2140 UI. Rollback must not depend on undoing data transformations.

## Creation map for #2156

Today `CollectionEditDialog` starts Private with no category. Browse remembers
the current category only for a later non-Private pick. `create_collection`
requires curators to file non-Private creates; #2140 also blocks some edits
of unfiled Public records. Both conflict with the approved Personal contract.

| Entry point and code                                                           | Current path                                                                                                               | Redesign                                                                                                                                 |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Home or category (`App.openBrowseCollectionCreate`)                            | Shared empty form with `defaultCategoryId` null or current category                                                        | Course, Public + Hidden. Home requires a real destination; preselect the current category otherwise.                                     |
| Collections header or empty state (`CollectionsPage.openCreate`)               | Both tabs, Table and Graph open the same form without passing origin                                                       | Personal page: Private, no filing. Inventory: use scope. Retire the legacy `MyCollectionsDrawer` create path when compatibility permits. |
| Image viewer (`App` → `AddToCollectionDialog`)                                 | Existing editable destination or New via `createCollectionWithImages`; IDs or slots                                        | Link, never move the original. Use the context-first rule below for New.                                                                 |
| Top-bar Search (`App.openSearch`, `SearchModal`)                               | Opens results; selection mode is off. Opening an image or Board leads to its own actions.                                  | No new global creation action. Keep ordinary discovery.                                                                                  |
| Manage Images → Search (`requestCollectionImageSearch`)                        | `handleSearchAddToCollection` stages images, category selections or saved views into the existing draft. Done persists it. | Existing destination only. The fallback picker callback is not a separate global Search button.                                          |
| Board → Create Collection (`BoardsPage.beginCollection`)                       | `source_board_id` through `createCollectionFromSources`                                                                    | Neutral source. Preserve saved views and order; do not inherit audience or owners.                                                       |
| Selected Markers on Boards page                                                | Create directly or Add to Collection → New with `marker_ids`; existing targets use `addSourcesToCollection`                | Same neutral policy, preserve selected views. Elevated source access never elevates destination discovery.                               |
| Manage > Categories → Convert to collection (`convert_category_to_collection`) | Replaces an eligible non-root leaf with a filed sequence                                                                   | Course. Preserve parent, tile position, cover, order, original images, audience and Hidden state; do **not** apply new-draft defaults.   |
| Duplicate absorption / member management / upload                              | Operate on an existing collection, not a new one                                                                           | Preserve domain. Personal is never an upload, move-home or restore destination.                                                          |
| API and admin import                                                           | Empty, image and saved-view creates all call `POST /api/collections`; import reconstructs stored records separately        | Enforce approved rules at the API. Restore historical state through compatibility checks, not new-draft defaults.                        |

### Context-first creation

Resolve the destination once, before opening the form. Do not add a prompt
to a path that already specifies the destination.

| Context                                   | Instructor or administrator                                | Student or staff                                                                |
| ----------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Personal Collections                      | Personal                                                   | Personal                                                                        |
| Browse Home or category                   | Course                                                     | No Browse create action                                                         |
| Inventory: Course / Personal              | Match the selected scope                                   | No creation on behalf of others; staff can create Personal from their workspace |
| Inventory: All                            | Offer Personal and Course                                  | No curator actions                                                              |
| New from image, Board or selected Markers | Offer Personal and Course                                  | Personal                                                                        |
| Existing collection selected              | Add to or edit that collection if authorized; never create | Same                                                                            |

Apply the same routing to empty states. An explicit destination takes
precedence over where the source material came from. Preserve the selection
and its order across the choice and cancellation. Never infer ownership
from an owner filter, grant access from the source, or treat a single shared
image home as intent to publish a course resource. A future shortcut could
suggest a category **after** Course is chosen; no heuristic is required for
the January release. Edits always follow stored filing, not the route.

### Instructor walkthrough (pending)

1. From Home create a lab in a chosen terminal category. Repeat from inside
   that category. Both should start Public + Hidden, with no surprise Personal
   set and no automatic addition of existing category images.
2. Start a Personal set, share it publicly without filing, then return it to
   Private. Compare the student's experience and verify original access.
3. Convert a different eligible leaf in place. Confirm one tile, ordered
   thumbnails, preserved restrictions and no loss of original images.
4. Try a saved view and an image from outside Browse. Confirm which creation
   actions instructors expect, then check inventory, staff and student paths.
