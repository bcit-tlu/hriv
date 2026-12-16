---
name: hriv-access-control
description: Work on HRIV roles, permissions, OIDC group mapping, users, programs, groups, category visibility, student access filtering, frontend restriction chips, and backend authorization. Use when changing auth.py, authz.py, visibility.py, routers/categories.py, routers/images.py, routers/groups.py, routers/users.py, OIDC config, categoryUtils.ts, groupUtils.ts, or docs about roles, groups, programs, and visibility.
---

# HRIV Access Control

Use this skill for role, user, program, group, OIDC, and category visibility
changes.

## Required Reading

1. Read `references/access-control-map.md`.
2. Read `../../../docs/category-visibility-and-programs.md` for the dual-gate
   visibility contract.
3. Read `../../../docs/groups.md` for group ownership, membership, API, and UI
   rules.
4. Read `../../../docs/access-levels.md` for the unified collection/Board
   access model (Private / Hidden / Restricted / Public) and its
   role × level write rules.
5. Read `../../../docs/OIDC_SETUP.md` when changing OIDC, group mapping, or
   role provisioning.

## Critical Invariants

- Binned images are missing for every role on ordinary reads and writes.
  Use the shared live-image predicates
  in `visibility.py` before role or scope checks, including for nested
  image serialization and thumbnail token issuance. The admin
  bin list is the thumbnail-only exception. Keep Private collection
  identity redacted in restore overflow reports for non-owner admins
  without per-request `admin_access=true` when access levels are enabled.
  Category delete and delete-impact counts both require admin/instructor;
  neither permits instructors to list or restore binned images.
- Student visibility is backend-enforced in `visibility.py`,
  `routers/categories.py`, and `routers/images.py`; frontend filtering is only
  presentation.
- Student visibility is a dual gate: programs AND groups must pass, with hidden
  subtree and ancestor cascade rules.
- Always pass `user_group_ids` into visibility helpers for student-scoped
  callers.
- Programs and groups are independent. Group membership never implies program
  membership.
- Category edit authority is global for admins/instructors; attach authority is
  scoped to the instructor's programs and managed groups.
- Group members must be students, group instructors must be instructors, the
  last instructor cannot be removed, and attached groups cannot be deleted.
- Frontend category narrowing uses intersection semantics; children must never
  widen ancestor restrictions.
- Category card covers are the one sanctioned exception: `card_thumb` is
  resolved server-side (`resolve_card_image` in `routers/categories.py`)
  regardless of `active`/hidden/program/group gates and carries a
  thumbnail-only tile token (`purpose="thumb"` in `tile_tokens.py`); the raw
  `card_image_id` is scrubbed from student `metadata_extra`. Do not route it
  back through the filtered tree or issue it a full `tile` token (#1609).
- Access levels (epic #1975): collections and Boards store `visibility` +
  `hidden`, derive `access_level`, and enforce role × level on write —
  Hidden and Restricted are curator-only, Private/Public are open. Hide
  authority is curatorial (`can_hide_collection`/`can_hide_board`), a
  `hidden`-only PATCH is a carve-out needing hide (not edit) authority, and
  a curator's hide locks scope fields for other callers. Private is never
  hidden (422 `private_hidden`) and a Private collection is never filed in
  Browse (422 `private_collection_filed`). Restricted needs ≥1
  program/group target; program/group deletion demotes emptied Restricted
  items to Hidden (`demote_emptied_restricted`). List filters read stored
  fields; `sort=visibility` follows the derived-level ladder.
- Owners-only Private (epic #1975 §5/§7, unconditional since #1986):
  `can_view_collection` returns `is_collection_owner` for
  `visibility='private'` before any role check, so a non-owner's Private
  collection or Board is 404 by default for every role. Admins can opt in
  per request with `admin_access=true` (403 for non-admins);
  false/omitted preserves default behavior. Program ownership never grants access. The
  same gate applies the Marker's owner-or-visible-Board read rule to every
  role, drops `public`-source rows from the student drawer, and keeps
  links to invisible Boards on assignment PATCHes. The gate lives in
  `authz.py` + the shared viewer contexts; never add per-endpoint Private
  filters.

## Validation

For [collection domains](../../../docs/collections.md#collection-domains-2153)
use both flag states. Run the PostgreSQL-backed collection, home, conversion,
access matrix and import tests on a disposable database. Distinguish
curator moderation of Public student sets from an owner's audience choice.
Board permissions and student access enablement are independent.

For collection/Board access, `access_levels.py` derives `access_level` from
`visibility` and `hidden`; Private is never hidden and private collections
cannot be filed. `BoardViewerContext.can_view_board` rejects hidden Boards
for non-owner students before the audience gate; do not replace it with the
low-level `authz.can_view_board` helper. Non-students and student owners retain
access to hidden Boards; the flagged Private user-owner gate still applies
to every role. Run `test_migration_access_levels.py` with `TEST_DATABASE_URL`
alongside the collection/Marker suites in the test matrix when changing this
mapping or its shared legacy-import conversion.

Do not confuse cue visibility with read authorization: `accessLevel.ts`
(`canSeeAccessCue`) hides cues from students on items they do not user-own;
it does not hide the item itself. `AccessCue` renders no Public cue and
suppresses Restricted beside scope chips (fallback otherwise). Backend
visibility gates still decide which collection/Board rows can be returned.

Use the test matrix, then usually run targeted backend and frontend tests around:

- `backend/tests/test_visibility.py`
- `backend/tests/test_categories.py`
- `backend/tests/test_router_groups.py`
- `backend/tests/test_router_images.py`
- `backend/tests/test_router_users.py`
- Access-level work additionally: `test_authz.py`, `test_board_authz.py`,
  `test_router_collections.py`, `test_board_writes.py`,
  `test_board_reads.py`, `test_router_programs.py`
- `frontend/tests/**/*categoryUtils*`
- relevant dialog/component tests for restriction chips or category editing

## Local password management

Read `../../../docs/password-management.md` and the detailed
`../../../docs/password-setup.md` before changing guest credentials. User state
includes nullable `password_hash`, `oidc_subject`, `invite_nonce`, and non-null
`must_change_password` (migration `0038_user_auth_state`). API flags are
`has_local_password`, `oidc_linked`, and `must_change_password`; never expose the
hash, nonce, or raw subject. Invite mint/redemption and self-service password
changes require `oidc_subject IS NULL` even when a linked account retains a hash.

Admin mint, public credential-scoped redemption, and authenticated self-change
are in `references/access-control-map.md`. `get_current_user` blocks flagged
users with 403 `password_change_required`; `require_role` inherits that guard.
Only `/auth/me` and change-password use `get_user_from_token` for recovery.
Explicit password null clears the nonce and forced flag; simultaneous explicit
true is 422. OIDC linking clears the flag. Existing tile/thumbnail tokens retain
the bounded expiry exception described in the feature docs.

Run `test_password_setup.py`, `test_change_password.py`, `test_router_users.py`,
`test_router_auth.py`, and relevant People/password frontend tests. Use the
testing-hriv skill’s local password-management reference for a live curl flow;
do not claim mocked UI tests validate an IdP login or a deployed environment.

OIDC-linked accounts are SSO-only: first email-linking clears the hash, invite
nonce and forced-change flag. Migration `0040_oidc_clear_password` cleans existing
linked accounts (irreversible data cleanup; downgrade is a no-op). Password login
rejects linked users with generic 401 and reason `oidc_linked`, still charging the
normal rate limit. Admin non-null password updates return 422 `oidc_linked`;
database imports discard linked-user hashes. Credential-changing paths lock and
refresh the user row so concurrent setup/change cannot restore a hash after linking.
Test `test_router_oidc.py`, `test_migration_oidc_credentials.py`, and
`test_admin_ops.py` alongside the password/auth/user suites for this invariant.
