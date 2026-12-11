# Access Control Map

## Backend Files

| Concern                            | Files                                                                                                                                                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| JWT, current user, role dependency | `backend/app/auth.py`                                                                                                                                                  |
| Scoped authorization predicates    | `backend/app/authz.py`                                                                                                                                                 |
| Student category visibility        | `backend/app/visibility.py`                                                                                                                                            |
| Category restriction attachment    | `backend/app/routers/categories.py`                                                                                                                                    |
| Image visibility enforcement       | `backend/app/routers/images.py`                                                                                                                                        |
| Group CRUD and roster rules        | `backend/app/routers/groups.py`                                                                                                                                        |
| User/program membership            | `backend/app/routers/users.py`, `backend/app/routers/programs.py`                                                                                                      |
| Access levels (collections/Boards) | `backend/app/access_levels.py`, `backend/app/routers/collections.py`, `backend/app/routers/boards.py`, `backend/app/collection_views.py`, `backend/app/board_views.py` |
| OIDC provisioning                  | `backend/app/routers/oidc.py`                                                                                                                                          |
| Models and junctions               | `backend/app/models.py`                                                                                                                                                |

## Frontend Files

| Concern                        | Files                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------- |
| User session fields            | `AuthContext.tsx`, `useAuth.ts`, `api.ts`                                       |
| Category restriction narrowing | `categoryUtils.ts`                                                              |
| Group utilities                | `groupUtils.ts`                                                                 |
| Category dialogs               | `AddCategoryDialog.tsx`, `EditCategoryDialog.tsx`, `ManageCategoriesDialog.tsx` |
| Category picker                | `CategoryPickerSelect.tsx`                                                      |
| Restriction chips/icons        | `CategoryRestrictionIcons.tsx`, `restrictionStyles.ts`, `theme.ts`              |
| Group management               | `GroupManagementModal.tsx`                                                      |
| People and programs            | `PeoplePage.tsx`, `ProgramManagementModal.tsx`                                  |

## Role Model

- `admin`: can manage users, programs, all groups, all category attachments,
  admin operations, and all content.
- `instructor`: can edit content globally, create/manage owned groups, and
  attach only their own programs plus groups they manage.
- `student`: read-only and filtered by backend visibility.

## Visibility Model

Student category visibility passes only if:

```text
(no program restriction OR category programs overlap user programs)
AND
(no group restriction OR category groups overlap user groups)
```

Then apply hidden-subtree and ancestor-cascade exclusions. Images inherit
category visibility; do not add image-level program visibility.

## Access Levels (collections and Boards, epic #1975)

Item-level access is two stored fields — `visibility`
(`private | restricted | public`) plus `hidden` — derived into
`access_level` (`private` / `hidden` / `restricted` / `public`; see
`../../../../docs/access-levels.md`). Write rules:

- Hidden and Restricted are curator-only levels; Private and Public are
  open to every role. A curator's `private` **collection** additionally
  needs `ACCESS_LEVELS_ENABLED` (Boards ignore the flag).
- `can_hide_collection` / `can_hide_board` is any admin or instructor
  (curatorial, not ownership-bound); a `hidden`-only PATCH needs hide
  authority, not edit authority; while hidden, scope fields are locked for
  callers without it.
- Private is never `hidden` (422 `private_hidden`) and a Private
  collection is never filed (422 `private_collection_filed`, checked on
  create/PATCH/move/bulk).
- Restricted requires ≥1 program or group target (422 on write); deleting
  a program/group demotes emptied Restricted items to Hidden
  (`demote_emptied_restricted` in `access_levels.py`); the read predicates
  backstop empty-scope Restricted as no-student.

Read rules (the same `can_view_collection`/`can_view_board` predicates in
`authz.py`, reached through `_ViewerContext` and `BoardViewerContext`):

- Flag off: admin/instructor/staff see every item; students see owned,
  public, and dual-gated restricted items.
- Flag on (`ACCESS_LEVELS_ENABLED`): `visibility='private'` short-circuits
  to `is_collection_owner` for **every role** — a non-owner gets 404 like a
  missing row, admins included unless they opt in with `admin_access=true`, and
  `owner_program_id` never grants Private access. Every surface —
  list/detail/graphs/owner facet/Browse embed/image membership/
  `orphaned=true`/writes — already routes through the contexts, so no
  per-endpoint filters are needed or allowed. `auth.admin_access_opt_in`
  authorizes true only for admins with the flag on (404 flag-off, 403 other
  roles); false/omitted does not elevate. Once visible, usual admin writes
  apply. Collection ETags distinguish the opt-in.
- Markers: flag on applies "image visible AND (owner OR ≥1 caller-visible
  authoritative Board)" to every role (`BoardViewerContext.can_view_marker`).
  `board_ids` lists caller-visible authoritative Boards;
  `pointer_board_ids` is presentation only and cannot widen access.
  The student drawer omits `public`-source rows unless the student saved
  a pointer to an already-visible Marker on a Board they user-own.
  Assignment PATCHes retain invisible authoritative links (naming an
  invisible Board is 404) and cannot promote pointers.

## Backend And Frontend Enforcement

- `require_role(*allowed_roles)` in `backend/app/auth.py` returns FastAPI
  dependencies for coarse role gates. Student visibility is enforced in backend
  query/tree logic — frontend filtering is UX only, never security.
- `ancestorProgramIds` lives in `frontend/src/useBrowseData.ts`; `getInheritedProgramIds`
  lives in `frontend/src/components/ManagePage.tsx`. They compute effective program
  restrictions by walking the category tree. Always pass `user_group_ids` to
  visibility helpers for student-scoped category/image calls. The narrowing
  helpers they build on are in `frontend/src/categoryUtils.ts`
  (`narrowProgramIds`, `narrowGroupIds`, `splitDirectAncestorProgramIds`).
- Frontend flags: `canManageUsers` is `true` only for admins (controls
  People/Admin tabs); `canEditContent` is `true` for admins or instructors
  (controls edit buttons, upload, Images tab, Manage dropdown).
- Tab visibility by role: all roles see Home; admin + instructor also see Images
  and Manage (Categories, Groups, Announcements); admin-only adds People, Admin,
  and Programs inside Manage; students see Home only.
- Tab visibility ≠ API access: the People tab is admin-only, but instructors may
  call `GET /api/users/` (group-management pickers). Instructors get a minimal
  projection (`id`, `name`, `email`, `role`); admins get full `UserOut`.

## Endpoint Role Map

| Minimum role | Endpoints                                                                                                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No auth      | `POST /api/auth/login`, `GET /api/health`                                                                                                                                                        |
| student      | `GET /api/categories/*`, `GET /api/images/*`                                                                                                                                                     |
| instructor   | Category/image create, patch, reorder, upload, delete; `GET /api/users/` (instructor-scoped projection/filter); `/api/groups/*`; editor admin tasks such as bulk import routed through `_editor` |
| admin        | User mutations (`POST/PATCH/DELETE /api/users/*`), `/api/admin/*`, `/api/programs/*`, and unrestricted group/program attachment                                                                  |

Password-management additions to the endpoint map:

| Credential / role                                           | Endpoint                                   | Gate                                                                                                          |
| ----------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| Admin bearer JWT                                            | `POST /api/users/{id}/password-setup-link` | Active, passwordless local target; inactive 403, OIDC 422, existing hash 409.                                 |
| Purpose-scoped setup token in JSON body; no bearer required | `POST /api/auth/password-setup`            | Active passwordless local target, valid signature/expiry/nonce; success returns `LoginResponse`.              |
| Any authenticated role                                      | `GET /api/auth/me`                         | Allowed during forced password change; flags come from the DB.                                                |
| Authenticated local user                                    | `POST /api/auth/change-password`           | Allowed while flagged; OIDC 403, wrong/missing current password 401, unchanged new password 422, success 204. |

These gates supplement roles, not replace them. Ordinary protected routes
reject `must_change_password` with 403 before their role checks. A passwordless
account cannot be flagged. Clear-password PATCH is an admin mutation; explicit
null also clears `invite_nonce` and `must_change_password`. For all error details
and independent-credential exceptions, see
`../../../../docs/password-management.md` and `../../../../docs/password-setup.md`.

Keep this in sync with `../../../../docs/TESTING.md` (the canonical endpoint →
minimum-role table) when endpoints, roles, or auth rules change.

## Groups Invariants And Gotchas

Groups are a first-class, instructor-managed visibility dimension independent of
programs (the stacked groups refactor is complete — cohort removal #601, backend
#604, frontend #645 are merged; do not treat groups as "not started").

- Group membership is role-enforced: members must be students, instructors must
  be instructors (422 on mismatch). A group's last instructor cannot be removed
  (409); a group attached to categories cannot be deleted (409).
- `program_group_intersection` warnings are non-blocking and symmetric.
- `created_by_user_id` is audit-only (`SET NULL`); role changes after membership
  are not retroactively cleaned up.
- Frontend uses the integrated `GroupManagementModal` (selection/create/rename/
  delete + student and instructor co-owner management, server-paginated search,
  program filters, bulk add, inline removal) — not the removed
  `GroupMembersDialog`.
- `GET /api/users/` accepts optional `?role=`; instructors are constrained to
  `student` or `instructor`.
- In `routers/groups.py`, register `/bulk` routes **before** parametric
  `/{user_id}` routes, or FastAPI matches `bulk` as `user_id` and returns 422.
- Preserve regression tests for route ordering, dual-gate visibility, group
  management, and admin export/import when touching this area.
- Backend models/files: `models.py` (`Group`, `group_members`,
  `group_instructors`, `category_groups`), `authz.py`, `visibility.py`,
  `routers/groups.py`, `routers/categories.py`, `routers/users.py`,
  `routers/images.py`, `admin_ops.py`.

## Local Test Credentials

The seeded local users (`db/seed.sql`) are `admin@example.ca`,
`instructor@example.ca`, and `student@example.ca`, all sharing the password
`password`. `../../../../README.md` ("Test Credentials") and
`../../../../docs/TESTING.md` are the canonical source — these are dev-only seed
accounts and must never be reused outside local development.

## Docs And Tests

- Read `../../../../docs/category-visibility-and-programs.md`.
- Read `../../../../docs/groups.md`.
- Read `../../../../docs/access-levels.md` for the collection/Board level
  model and write rules.
- Read `../../../../docs/OIDC_SETUP.md` for IdP group and role mapping.
- Read `oidc-vault-idp.md` (in this folder) for the Vault→Azure AD OIDC chain,
  issuer/redirect requirements, and troubleshooting.
- Update `../../../../README.md` and `../../../../docs/TESTING.md` when roles,
  credentials, endpoint permissions, or auth rules change.
