# Category visibility & program restriction

Category (and image) visibility for **students** is governed by a small set of
rules that are enforced in the backend and _mirrored_ — for UX only — in the
frontend. This page is the single reference for those rules. It covers the
**dual-gate** model: visibility is gated independently by **programs** (admin/
OIDC-managed) and **groups** (instructor-managed), combined with **AND**.

- Programs: see [README → Programs](../README.md#programs).
- Groups: see [Groups](groups.md) for the groups-specific model, authz, and API.
- Collections and Boards share a separate unified model — Private / Hidden /
  Restricted / Public — that reuses this same dual gate for its Restricted
  level: see [Access levels](access-levels.md).

> **Security note.** Frontend filtering is presentation only. Student visibility
> **must** be enforced in the backend (`backend/app/visibility.py`,
> `routers/categories.py`, `routers/images.py`). Never rely on the client to
> hide restricted content.

## The dual gate

A student sees a category only when **both** gates pass:

```
visible  ⇔  (category has no programs  OR  category.programs ∩ user.programs ≠ ∅)
        AND (category has no groups    OR  category.groups   ∩ user.groups   ≠ ∅)
```

An empty restriction list on a dimension means **unrestricted** on that
dimension (visible to everyone) — _not_ "no access". Each gate is evaluated the
same way; groups were added as a second, independent dimension alongside the
pre-existing program gate.

### Truth table

`P` = program gate result, `G` = group gate result. A gate "passes" if the
category is unrestricted on that dimension _or_ the user overlaps it.

| Program gate | Group gate | Visible? |
| ------------ | ---------- | -------- |
| pass         | pass       | ✅ yes   |
| pass         | fail       | ❌ no    |
| fail         | pass       | ❌ no    |
| fail         | fail       | ❌ no    |

Both gates must pass. This is implemented by `_passes_gates()` in
`visibility.py`.

### Hidden status & ancestor cascade

Two further rules apply on top of the dual gate, both enforced by
`compute_excluded_category_ids()` (used for the tree) and
`is_category_visible_to_student()` (used for single-item checks):

1. **Hidden subtree.** A category with `status == "hidden"` is excluded, and so
   is its **entire descendant subtree**.
2. **Restriction cascade.** If any **ancestor** is excluded (hidden, or failing
   either gate), all of its descendants are excluded too — regardless of the
   descendant's own restrictions. The group gate cascades **identically** to the
   program gate.

Admins, instructors, and staff **bypass** all student visibility filtering
entirely (guarded by `if user.role == "student"` in the routers); they always
see every category and image, including hidden ones. Staff are read-only —
they get unrestricted browse visibility but none of the editor routes.

## Collection homes (epic #2091)

An image's **home** is exactly one of: a category (`images.category_id`), a
collection (`images.home_collection_id`), or the Browse root (both null — the
DB CHECK `ck_images_single_home` forbids both being set). The student
image-access rule **follows the home**:

- **Category home** — the dual gate + cascade above, unchanged.
- **Browse root** — unrestricted, unchanged.
- **Collection home** — the home collection's derived
  [access level](access-levels.md) must admit the student exactly as it does
  on the collections surface (Hidden admits no student unless they own it;
  Restricted needs both gates on the collection's own program/group scope;
  Public admits everyone; a Private collection can never hold images), **and**
  when the collection is filed in a category, that category's chain must pass
  the dual gate too — containers only narrow, never widen. An unfiled
  (personal) collection passes on its own level alone. The collections-feature
  availability check does **not** gate image access: a home is where content
  lives, not the collections UI.

Because access follows the home, a second collection that merely **links** an
image never widens its audience: a Public collection linking a
restricted-home image does not leak it. Conversely, a collection-homed image
is **not** Browse-root content — it never appears in `uncategorized=true`
listings regardless of role.

One shared enforcement point decides all of this; routers must not test
`Image.category_id` for student visibility inline:

- `can_student_open_image(db, image, user, program_ids, group_ids)` — the
  loaded-row predicate behind `GET /api/images/{id}` and every other
  single-image path (`_get_visible_image`).
- `image_row_visible_to_student(image, excluded_ids, visible_home_ids)` — the
  in-memory twin evaluated by the viewer contexts
  (`collection_views._ViewerContext`, `board_views.BoardViewerContext`) over
  request-scoped sets.
- `student_visible_images_clause(excluded_ids, visible_home_ids)` — the SQL
  twin for list/count queries (`list_images`,
  `_caller_visible_image_counts`). All three are kept in lockstep by the
  matrix tests in `backend/tests/test_image_home_access_db.py`.

The request-scoped sets come from `get_student_excluded_category_ids` plus
`get_student_visible_home_collection_ids` (one flat collection query per
student-scoped request, evaluated against the collection's programs, groups,
owners, `hidden` and filing). Until the epic's destination sub-issue writes
`images.home_collection_id` the collection-home branch is unreachable and
results are identical to the pre-epic rule on every row.

**Listings and counts follow the home too (#2095).** A homed image is absent
from its former category's grid, the Browse-root bucket, category fallback
covers and category tile-order scopes for every role — its order is the
collection's member order, and a reorder naming it in a category scope is
rejected exactly like an unknown id. Read models carry a resolved `location`
object (`category_path` of the filing category — for homed images the home
collection's filing — plus the home collection's id/name), so clients never
rebuild it from the tree; per-category tree counts (`child_count`,
`collection_count`, `image_count`) count direct members only, never rolling
up sub-category images or images inside collections.

### Standalone Browse covers

Instructors and admins can PATCH an editable category or collection with
`custom_cover`, a base64 JPEG, PNG or WebP data URL (5 MiB maximum;
25 million pixels and 16,384 pixels per side). The usual category `If-Match`
or collection `version` applies. The server stores only a resized JPEG,
not an Image, source file or membership. Uploading replaces the previous
cover and clears the member pin. Category **Clear** writes a null
`metadata_extra.card_image_id` and removes any upload. A non-null pin
and an upload in the same request are rejected.

Visible tiles with `has_custom_cover: true` receive `card_thumb` or
`cover_thumb` as `/api/covers/{kind}/{id}/{key}#token=...`. The SPA extracts
the short-lived token from the fragment, requests the path with
`Authorization: Bearer <cover token>` and displays the JPEG via a temporary
blob URL. The HTTP request target contains no credential. The token is
scoped to `categories` or `collections`, the specific row and the current
upload. Replacement invalidates the previous reference.
Renew through the category or collection detail, never an image endpoint.

### Category card image exemption (#1609)

The category tile "card image" is a **deliberate, narrow exception** to the
hidden-content rules above — do not "fix" it back into the filtered set. A
category's cover pin is stored as `metadata.card_image_id` and resolved
**server-side** (`resolve_card_image` in `routers/categories.py`) against
**all** images in the category's subtree — regardless of `active`, hidden
status, or program/group gates — using the same flat result sets the tree
already loads (no extra queries).

What students receive:

- `card_thumb`: a thumbnail URL tokenized with a **thumbnail-only** tile
  token (`purpose="thumb"`, restricted to `thumbnail.jpeg` — see
  [tile-delivery-boundary](tile-delivery-boundary.md)). It renders the cover
  but cannot unlock `image.dzi` or `image_files/…` tiles, so students gain a
  thumbnail, never full image access.
- `card_image_id`: the resolved pin id (null when unresolvable). The raw
  `card_image_id` key is **scrubbed from `metadata_extra`** in student tree,
  list (`GET /api/categories/`), and detail (`GET /api/categories/{id}`)
  responses so the id alone does not disclose an image they cannot list.
- An unresolvable pin — deleted image, or an image outside the category's
  subtree — yields `null`/`null` and the tile renders the folder icon.

All four category responses (tree, list, detail, and the `POST`/`PATCH`
return bodies) resolve the pin through the same helper, so a valid pin is
never returned as `null`/`null`. `PATCH /api/categories/{id}` rejects (422)
a non-null `card_image_id` that is not an int, does not exist, or points
outside the category's subtree; `POST /api/categories/` rejects (422) any
non-null pin because a brand-new category has no subtree images. `null`
(unpin) is always allowed.

## Worked examples

Assume a student in program `P1` and group `G1`.

| Scenario                               | Parent                         | Child           | Child visible? | Why                                                      |
| -------------------------------------- | ------------------------------ | --------------- | -------------- | -------------------------------------------------------- |
| Unrestricted parent / restricted child | (none)                         | programs `{P1}` | ✅             | Child program gate passes; no group restriction.         |
| Restricted parent / unrestricted child | programs `{P2}`                | (none)          | ❌             | Parent program gate fails → subtree cascades out.        |
| Hidden parent                          | `status=hidden`                | (any)           | ❌             | Hidden subtree rule hides all descendants.               |
| Dual restriction, member of both       | programs `{P1}`, groups `{G1}` | (none)          | ✅             | Both gates pass.                                         |
| Dual restriction, group only           | programs `{P2}`, groups `{G1}` | (none)          | ❌             | Program gate fails even though group gate passes (AND).  |
| Conflicting nested restrictions        | programs `{P1}`                | programs `{P2}` | ❌             | Ancestor passes, but the child's own program gate fails. |

The "dual restriction, group only" row is exactly the case the
[`program_group_intersection` warning](groups.md#intersection-warning) advises
about at edit time: group members who are in none of the selected programs lose
access because the gates are combined with AND.

## Frontend narrowing (editing) vs. backend enforcement (visibility)

These are two different concerns and use different code:

- **Backend enforcement** (`visibility.py`) decides what a _student_ may see at
  request time, using the dual-gate + cascade rules above.
- **Frontend narrowing** (`frontend/src/categoryUtils.ts`) shapes what an
  _editor_ can pick in the category dialogs. It uses **narrowing / intersection
  semantics**: a child can never _widen_ a restriction beyond what its ancestors
  allow.
  - `narrowProgramIds(ancestors)` — walks the ordered (top-down) ancestor chain;
    the first ancestor with `programIds` initialises the effective set, and each
    subsequent ancestor with `programIds` intersects (narrows) it.
  - `narrowGroupIds(ancestors)` — the group analogue, with identical semantics
    on the independent group dimension.
  - `splitDirectAncestorProgramIds(fullPath)` — a display helper that returns
    "direct" IDs from the leaf category and "ancestor" IDs from the narrowed
    ancestor path above the leaf, excluding duplicates already set on the leaf.
    This keeps inherited pills visible even when the leaf category narrows the
    actual effective visibility set.
  - `splitDirectAncestorGroupIds(fullPath)` — the group analogue for displaying
    direct and inherited group pills. These split helpers do not decide backend
    visibility; use the full-path narrowing helpers for enforcement semantics.

Used by `App.tsx`, `ManageCategoriesDialog`, `CategoryPickerSelect`, and
`ManagePage`.

## Tree loading & ETag caching

The category tree is loaded in **exactly two database queries** regardless of
depth (`backend/app/routers/categories.py`, `_load_tree()`) — three when
`COLLECTIONS_ENABLED` is on:

1. Fetch **all** categories in one query.
2. Fetch **all** images in one query.
3. Fetch **all** collections in one query (skipped entirely when the flag is
   off, so flag-off deployments keep the two-query shape).

The tree is then assembled in memory by indexing images and collections by
`category_id` and categories by `parent_id`. For students, excluded
categories and inactive images are filtered out during assembly (using
`compute_excluded_category_ids`), and a filed collection surfaces only when
the collection's own visibility gate AND its category's ancestor gate both
pass (`collection_views._ViewerContext`). Query 3's already-loaded
collections also feed the collection-home evaluation (epic #2091):
`visible_home_collection_ids` reuses them in memory — no extra query — so
member counts/covers in the tree follow the shared image-access rule. When
modifying the category/image models, keep this flat-query assembly working.

The tree endpoint also supports **conditional requests**:

- The weak `ETag` is `W/"browse-<revision>-<viewer hash>"` — the global
  browse revision plus an MD5 fragment of the caller's visibility context
  (`_viewer_etag_fragment`): role, program ids, group ids, the effective
  collections flag, **and the user id** (epic #1975 §9, so two viewers who
  differ only in private-item ownership never share a cached tree).
- `Cache-Control: private, no-cache` is set (always revalidate, but avoid
  re-downloading unchanged data).
- If the client's `If-None-Match` matches (or is `*`), the endpoint returns
  **304 Not Modified** with no body.

## Where this lives

| Concern                                                                                                                    | Files                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dual-gate + cascade enforcement                                                                                            | `backend/app/visibility.py`                                                                                                                                                                                                               |
| Collection-home image access (epic #2091)                                                                                  | `backend/app/visibility.py` (`can_student_open_image`, `image_row_visible_to_student`, `student_visible_images_clause`), matrix tests in `backend/tests/test_image_home_access_db.py`                                                     |
| Student guards on tree/images                                                                                              | `backend/app/routers/categories.py`, `backend/app/routers/images.py`                                                                                                                                                                      |
| Card-image exemption (#1609)                                                                                               | `backend/app/routers/categories.py` (`resolve_card_image`), `backend/app/tile_tokens.py` (thumb purpose), `frontend/src/components/CategoryTile.tsx` (`cardThumb`)                                                                        |
| Collection visibility + category-gate (tree embed)                                                                         | `backend/app/collection_views.py` (`_ViewerContext`), `backend/app/routers/categories.py` (query 3), `backend/app/authz.py` (`can_view_collection`)                                                                                       |
| Intersection warning                                                                                                       | `backend/app/routers/categories.py` (`_intersection_warnings`)                                                                                                                                                                            |
| Frontend narrowing                                                                                                         | `frontend/src/categoryUtils.ts`                                                                                                                                                                                                           |
| Frontend visibility cascade helpers                                                                                        | `frontend/src/treeUtils.ts` (`isCategoryHiddenInTree`)                                                                                                                                                                                    |
| Frontend visibility UI (3-state buttons, the `AccessLevelField` "Visible to" ladder in the category dialogs, desaturation) | `frontend/src/App.tsx`, `AccessLevelField`, `EditCategoryDialog`, `AddCategoryDialog`, `EditImageModal`, `CategoryPickerSelect`, `ManageCategoriesDialog`, `ManagePage`, `SortableTileGrid`                                               |
| Tree → camelCase mapping                                                                                                   | `frontend/src/useBrowseData.ts`                                                                                                                                                                                                           |
| Tests                                                                                                                      | `backend/tests/test_visibility.py`, `test_categories.py`, `test_router_groups.py`, `test_router_images.py`; `frontend/tests/.../categoryUtils.test.ts`, `useBrowseData.test.ts`, `EditImageModal.test.tsx`, `EditCategoryDialog.test.tsx` |

Across the frontend, restriction and visibility affordances follow two separate
emphasis rules:

- Breadcrumb/header chips show the **effective** program/group restriction for
  the current category or image, computed with full-path narrowing. The path is
  resolved against the live category tree (not the navigation-time `path`
  snapshot), so background refreshes — including a reparented current
  category — keep the chips current. A restriction ID in that effective set
  renders at full strength when it is attached directly to the current
  category/path segment, or at **0.6 opacity** when it is only inherited from
  an ancestor. Ancestor IDs narrowed away by the current category do not
  render in the breadcrumb/header chips.
- Other surfaces that need restriction provenance, such as browse tile chips,
  ManagePage restriction chips, inherited-only category dialog chips, and
  category restriction lock icons, may show direct vs inherited restrictions
  distinctly. Use `frontend/src/restrictionStyles.ts` for inherited restriction
  opacity so this treatment stays consistent.
- Hidden or inactive category/image state does **not** add whole-element opacity
  reduction. It may be indicated with grayscale treatment, inactive colors,
  disabled/read-only controls, and visibility icons, but child tiles, breadcrumb
  chips, buttons, and inherited-hidden indicators should stay at the same
  opacity as the hidden parent element. This keeps hidden-state styling separate
  from inherited restriction emphasis.
- Components that render category option rows, such as `CategoryPickerSelect`
  and `ManageCategoriesDialog`, should pass the **effective** hidden state
  (direct hidden or hidden by ancestor) to shared stateful affordances so child
  rows hidden by a parent do not render as active categories.
- The category "no chip" rule now applies to collections and Boards too
  (#1979): a Public item renders no access cue — no chip means the item has
  no restriction of its own. The shared `AccessCue` component
  (`frontend/src/components/AccessCue.tsx`, level derived by
  `frontend/src/accessLevel.ts`) renders a grey lock cue for Private, a
  grey eye-off cue for Hidden, nothing for Public, and nothing for
  Restricted when program/group chips render beside it (an unscoped
  restricted item keeps the fallback cue). Dense list rows (the
  Collections table Scope cell, the Marker-form Board picker) use the
  compact icon variant, and students see cues only on items they own.

In the Add/Edit category dialogs, program chips also respect the current
instructor's membership: chips outside the instructor's programs are disabled,
while inherited or already-selected/current program chips stay enabled so they
can still be removed. When the backend rejects an invalid program (or group)
attach, the error names the program/group instead of only showing its numeric
ID.

See also: [Groups](groups.md), [Domain model](domain-model.md),
[`docs/TESTING.md`](TESTING.md), and the
[agent feature map](agent-feature-map.md).

## Creating children under restricted ancestors

When an instructor creates a child category, the backend treats program and
group IDs inherited from the parent path as pre-existing restrictions. The
create flow computes those inherited IDs using the same top-down narrowing
rules described above: unrestricted ancestors are skipped, the first
restricted ancestor initializes the effective set, and each later restricted
ancestor intersects it. This allows instructors to create children beneath
ancestors restricted to programs they do not belong to or groups they do not
manage, while still requiring attach authority for any additional,
non-inherited program or group IDs submitted on the new category.
