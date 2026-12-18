# HRIV

High-resolution image viewer powered by [OpenSeadragon](https://openseadragon.github.io/).

Built with Vite, React 19, TypeScript, Material UI, FastAPI, and PostgreSQL.

## Quick Start

```bash
docker compose up --build
```

Open [http://localhost:5173](http://localhost:5173) to view the app.

Source files in `frontend/src/` and `backend/app/` are bind-mounted into the containers, so edits are reflected immediately via hot-reload. The local compose seed also generates a `Synthetic Monitoring Image` tile set from `db/seed-assets/synthetic-monitoring-image.jpeg` for the synthetic Playwright journey.

## Test Credentials

All seed users share the password `password`.

No passwordless guest is seeded. Create a disposable guest through People or the
API for the [password-management validation flow](docs/password-management.md).

| **User**              | **Email**                    | **Password** | **Role**   |
| --------------------- | ---------------------------- | ------------ | ---------- |
| Haruki Tanaka         | admin@example.ca             | password     | admin      |
| Carlos Henrique Souza | instructor@example.ca        | password     | instructor |
| Devon Staff           | staff@example.ca             | password     | staff      |
| Mira Patel            | student@example.ca           | password     | student    |
| Synthetic Student     | synthetic.student@example.ca | password     | student    |

### Role Capabilities

| Capability                                               | Admin | Instructor | Staff | Student |
| -------------------------------------------------------- | ----- | ---------- | ----- | ------- |
| Browse categories & view images                          | Yes   | Yes        | Yes   | Yes†    |
| Count objects in a selection                             | Yes   | Yes        | Yes   | Yes†    |
| Search visible Boards/Markers (Markers flag)             | Yes   | Yes        | Yes   | Yes†    |
| Seed Collections from saved views (Markers flag)         | Yes   | Yes        | Yes   | Yes¶    |
| View Boards and Markers (feature-gated API)              | Yes   | Yes        | Yes   | Yes†    |
| Favourite visible Markers & add pointers to own Boards   | Yes   | Yes        | Yes   | Yes†    |
| All Boards discovery, including others' private Boards¹  | Yes   | Yes        | Yes   | No      |
| Create/edit owned Boards and Markers (feature-gated API) | Yes   | Yes        | Yes   | Yes     |
| View image uploader name                                 | Yes   | Yes        | No    | No      |
| View image instructor notes                              | Yes   | Yes        | Yes   | No      |
| Edit image description / instructor note                 | Yes   | Yes        | No    | No      |
| View collections (API; student deployment gate¶)         | Yes   | Yes        | Yes   | Yes¶    |
| Personal Collections gallery (domains enabled)           | Yes   | Yes        | Yes   | Yes¶    |
| Manage > Collections inventory (domains enabled)         | Yes   | Yes        | Yes   | No      |
| Create collections (all roles can create Personal)‖      | Yes   | Yes        | Yes   | Yes     |
| Edit co-owned collections‖                               | Yes   | Yes        | Yes   | Yes     |
| Delete own collections‖                                  | Yes   | Yes        | Yes\* | Yes\*   |
| Restrict collections to programs/groups‖                 | Yes   | Yes\*      | No    | No      |
| Restrict Boards to programs/groups‖                      | Yes   | Yes\*      | No    | No      |
| Set a collection or Board to Private or Public‖          | Yes   | Yes††      | Yes   | Yes     |
| Manage collection owners‖                                | Yes   | Yes\*      | No    | No      |
| Hide/show collections‖                                   | Yes   | Yes        | No    | No      |
| Hide/show Boards‖                                        | Yes   | Yes        | No    | No      |
| Manage any collection (incl. orphaned)‖                  | Yes   | No         | No    | No      |
| Ownerless-collections notice & summary (Admin page)‖     | Yes   | No         | No    | No      |
| Create/update categories                                 | Yes   | Yes        | No    | No      |
| Upload a custom tile cover on an editable item           | Yes   | Yes        | No    | No      |
| Delete categories                                        | Yes   | Yes        | No    | No      |
| Move originals to editable linked collections            | Yes   | Yes        | No    | No      |
| Manage page (image table)                                | Yes   | Yes        | No    | No      |
| Bulk import images                                       | Yes   | Yes        | No    | No      |
| Delete images (moved to the recycle bin)                 | Yes   | Yes        | No    | No      |
| Recycle bin: list / restore / purge deleted images       | Yes   | No         | No    | No      |
| Manage programs                                          | Yes   | No         | No    | No      |
| Manage groups                                            | Yes   | Yes\*      | No    | No      |
| Restrict categories to groups                            | Yes   | Yes\*      | No    | No      |
| Manage announcement                                      | Yes   | Yes        | No    | No      |
| Read announcements (bell, Inbox, reactions)              | Yes   | Yes        | Yes   | Yes     |
| Author announcements (Mine, composer)                    | Yes   | Yes        | No    | No      |
| View component versions (About)                          | Yes   | Yes        | Yes   | Yes     |
| Post release notes / warning announcements               | Yes   | No         | No    | No      |
| Post announcements (targeted to own programs/groups)     | Yes   | Yes        | No    | No      |
| Post `everyone`/`staff`/release/warning announcements    | Yes   | No         | No    | No      |
| Read + react to announcements in their audience          | Yes   | Yes        | Yes   | Yes     |
| See announcement seen counts                             | Yes   | Yes        | Yes   | No      |
| Admin tab (backups)                                      | Yes   | No         | No    | No      |
| User management (add/delete)                             | Yes   | No         | No    | No      |
| Mint local password-setup links (People and API)         | Yes   | No         | No    | No      |
| Change own password (local accounts)                     | Yes   | Yes        | Yes   | Yes     |
| Set/regenerate/force another local password (People)     | Yes   | No         | No    | No      |
| People tab (view users)                                  | Yes   | No         | Yes‡  | No      |
| List users (API)                                         | Yes   | Yes§       | Yes‡  | No      |

\* Instructors manage only the groups they co-own and may attach only groups
they manage; admins manage and attach any group. Inherited program and group
restrictions are treated as pre-existing when an instructor creates a child
category, so carrying an ancestor restriction does not require new attach
authority. See [docs/groups.md](docs/groups.md).

† Students are subject to the program/group dual-gate visibility filter.

¶ Students see collections they co-own, public collections, and restricted
collections that pass both the program and group gates — except
curatorially hidden ones, which drop out of student view unless the student
co-owns them; images they cannot
open are omitted from collection responses. Admins, instructors and staff see
every non-Private collection (private collections are owners-only for them
too — see ¹). Edit/delete/owner-management authority
(admin, co-owner, or instructor in the owning program) is described in
[docs/collections.md](docs/collections.md).

All collections capabilities require `COLLECTIONS_ENABLED=true`; student
capabilities additionally require `COLLECTIONS_STUDENT_ACCESS=true` (default).
The stable overlay pins student access off: students receive 404 even for
owned collections and see no collections UI; other roles are unchanged.

Collection and Board summaries expose a read-only `access_level`: `private`
when visibility is private, otherwise `hidden` when the hidden flag is set,
otherwise `restricted` or `public`. Private items cannot be hidden, and private
collections cannot be filed in categories. With `MARKERS_ENABLED=true`, Board
read capabilities follow the same role rule: admins, instructors and staff see
all non-Private Boards; Private Boards are user-owners-only by default, and
admins can opt in per request with `admin_access=true` (see ¹). Students see owned Boards, or non-hidden public/restricted Boards
whose audience admits them. See [docs/markers-and-boards.md](docs/markers-and-boards.md).

‖ With [collection domains](docs/collections.md#collection-domains-2153)
enabled, shared ownership, program ownership, Restricted audiences and new
image homes are Course-only. Instructors and admins create Course collections.
Personal collections have one individual owner, start Private, and can be
shared publicly without filing. Curators can moderate Public student sets;
owners cannot hide Personal sets. A non-owner admin can release a hold
that remains after the student changes roles.

By default, collections support multiple user co-owners plus, or instead of, a program
owner. Every role may create collections (the creator becomes the first user
owner). Students may own at most 10 collections of each type and may add at
most 20 images to a sequence collection; synchronized collections keep the
four-image cap for every role. Admins and instructors may edit/delete
collections they co-own or whose owning program they belong to; students and
staff share one rule —
they may edit collections they co-own, but may change scope or delete only
when they are the sole user owner and no program owns the collection (`*`
on the student delete cell; staff follow the same rule). Staff also see
every non-Private collection like instructors (Private is user-owners-only),
and create collections like students.
While a collection is hidden, callers without curatorial hide authority
cannot change scope even as sole owners; content edits and deletion retain
their existing authority rules. See [access-level write rules](docs/access-levels.md).
Instructor authority is program-bound (the `*` rows):
an instructor may restrict a collection to programs/groups only when they
belong to the program or manage the group, and may manage owners only for a
collection they co-own or one owned by a program they belong to — and may
assign only a program they belong to. Only admins can reassign collections
**orphaned** by a program deletion (no user owners and no program owner).
Staff and students can never manage the owner set, even on their own
collections. A collection that **holds** images (epic #2091) may never lose
its last active admin/instructor owner: deleting, demoting or deactivating a
user — or deleting a program — that would strand one fails with `409
reassign_required` until the request names an active admin/instructor
transfer target (`reassign_to_user_id`), who becomes a co-owner in the same
write. Admins can audit ownerless rows via
`GET /api/collections/ownerless-summary` and the Admin page notice. See
[docs/collections.md](docs/collections.md).

†† Collections and Boards have one unified access model — **Private,
Hidden, Restricted, Public** — stored as `visibility` + `hidden` and
derived into `access_level`. Hidden and Restricted are curator-only
levels; Private and Public are open to every role.
Hide authority is curatorial: any admin or instructor may hide/show any
collection or Board, and a curator's hide locks the level for owners
without hide authority. Private never enters Browse; Restricted must name
at least one program or group. See
[docs/access-levels.md](docs/access-levels.md).

¹ A private Board or collection is visible only to its user owners — for
every role, admins included, unless the admin passes `admin_access=true`
on the request (the opt-in admits Private items and applies the usual
admin write authority; 403 for non-admins; program ownership never grants
Private access).

‡ Staff are a mostly view-only role for authenticated non-students. They see
all content (no program/group visibility filter) and get a **read-only**
People tab — the full user list with filters, but no add/edit/delete, bulk
actions, or selection controls. They cannot be group members or group
instructors. Collections are the exception: staff create them and hold the
same owner rights as students (see ‖).

§ Instructors list only students and other instructors, with a minimal
projection (no metadata/last_access) — enough to populate group pickers.

### Programs

A **program** is a flat, admin/OIDC-managed access-control unit that gates category/image visibility for students. Only admins create, rename, and delete programs; a program may carry an `oidc_group` so membership is provisioned automatically by the IdP. A category tagged with one or more programs is visible to a student only if they belong to at least one of those programs (enforced by the student visibility filter). Programs are not hierarchical.

### Groups

A **group** is an instructor-managed visibility dimension, independent of programs. Any admin or instructor can create a group and add student members (and instructor co-owners); a category restricted to one or more groups is visible to a student only if they belong to at least one of them. Visibility is a **dual gate**: a student sees a category only if it passes _both_ the program gate **and** the group gate. Group memberships also surface as read-only chips in the student profile menu. See [docs/groups.md](docs/groups.md) for the model, authorization rules, API, and frontend behaviour, and [docs/category-visibility-and-programs.md](docs/category-visibility-and-programs.md) for the combined visibility evaluation.

### Announcements

Announcements are one stream for every role (epic #1832): a bell with a peek of
the newest unseen posts, an **Announcements** page (Inbox for everyone, Mine for
admins and instructors), a composer dialog with Markdown, media and emoji
reactions, a banner slot for posts flagged `banner`, a Home **Notices** shelf of
pinned posts and a login-screen broadcast. Release notes are announcements of
`kind='release'` (default audience admins + instructors + staff) — there is no
separate changelog. See
[docs/announcements.md](docs/announcements.md).

### CLI Access via curl

```bash
# Get a JWT token
TOKEN=$(curl -s http://localhost:8000/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.ca","password":"password"}' \
  | python3 -c "import sys,json; print(json.load(sys.stdin)['access_token'])")
```

```bash
# Use the token on any protected route
curl -s http://localhost:8000/api/categories/ -H "Authorization: Bearer $TOKEN"
```

## Development Without Docker

```bash
cd frontend
npm ci
npm run dev
```

Note: the Vite proxy target uses the Docker service name (`http://backend:8000`). For local development without Docker, you need to run the backend separately and update the proxy target.

## Testing

See [docs/TESTING.md](docs/TESTING.md) for the full test plan and verification procedures.

## Release & deploy flow

See [docs/RELEASE_AND_DEPLOY_FLOW.md](docs/RELEASE_AND_DEPLOY_FLOW.md) for how
a merged PR becomes a running pod in `latest` or `stable`: PR-title →
release-please, image/chart artifact contract, and the `flux-fleet`
reconciliation model for both environments.

## Documentation

| Doc                                                                                        | Covers                                                                           |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| [docs/groups.md](docs/groups.md)                                                           | Groups model, authorization, API surface, and frontend behaviour                 |
| [docs/collections.md](docs/collections.md)                                                 | Collections model, ownership, visibility/authorization rules, and API surface    |
| [docs/access-levels.md](docs/access-levels.md)                                             | Unified access levels (Private/Hidden/Restricted/Public) for collections+Boards  |
| [docs/markers-and-boards.md](docs/markers-and-boards.md)                                   | Marker and Board schema, API, visibility, reorder, thumbnails and runtime flag   |
| [docs/announcements.md](docs/announcements.md)                                             | Announcements model, audience union rule, kinds, seen-state, reactions, API      |
| [docs/object-counting.md](docs/object-counting.md)                                         | Object counting: selection stitching, ephemeral Redis jobs, count-job API        |
| [docs/presentation-tools.md](docs/presentation-tools.md)                                   | Full-screen laser pointer, ephemeral ink and Marker Playback controls            |
| [docs/user-deactivation.md](docs/user-deactivation.md)                                     | Admin user deactivation flow, API, auth enforcement, and People page behavior    |
| [docs/recycle-bin.md](docs/recycle-bin.md)                                                 | Image recycle bin: soft delete, admin restore/purge API, visibility rules        |
| [docs/feedback-subsystem.md](docs/feedback-subsystem.md)                                   | In-app feedback routing, provider contract, and environment policy               |
| [docs/category-visibility-and-programs.md](docs/category-visibility-and-programs.md)       | Dual-gate student visibility (programs AND groups), cascade rules, tree loading  |
| [docs/domain-model.md](docs/domain-model.md)                                               | Data model reference (entities, junctions, conventions)                          |
| [docs/jobs.md](docs/jobs.md)                                                               | Durable supervisor/child job model for long-running operations                   |
| [docs/admin-import-export.md](docs/admin-import-export.md)                                 | Admin import/export task lifecycle and data round-trip                           |
| [docs/agent-feature-map.md](docs/agent-feature-map.md)                                     | "Where to change what" map across frontend/backend/tests/docs                    |
| [docs/agent-test-matrix.md](docs/agent-test-matrix.md)                                     | "I changed X → run Y" decision tree for targeted test runs                       |
| [docs/TESTING.md](docs/TESTING.md)                                                         | Test plan, API endpoint → minimum-role table                                     |
| [docs/OIDC_SETUP.md](docs/OIDC_SETUP.md)                                                   | OIDC / auth configuration                                                        |
| [docs/password-setup.md](docs/password-setup.md)                                           | Admin-issued, single-use local password setup links                              |
| [docs/password-management.md](docs/password-management.md)                                 | Credential states, administrator password runbook, and stable rollout            |
| [docs/tile-delivery-boundary.md](docs/tile-delivery-boundary.md)                           | ADR: authorized tile delivery via HMAC tile tokens + nginx auth_request          |
| [docs/unauthenticated-routes.md](docs/unauthenticated-routes.md)                           | Standing rule and audit for unauthenticated routes and enforcement layers        |
| [docs/drag-and-drop.md](docs/drag-and-drop.md)                                             | Browse tile move-vs-reorder and Board/Marker drag-and-drop contracts             |
| [docs/reorder-fixture.md](docs/reorder-fixture.md)                                         | Production-scale reorder fixture and regression scaffolding (epic #975)          |
| [docs/reorder-telemetry.md](docs/reorder-telemetry.md)                                     | Reorder operation correlation, timing, and diagnostic telemetry (epic #975)      |
| [docs/tile-ordering.md](docs/tile-ordering.md)                                             | Atomic, revisioned tile-order API and ordering normalization (epic #975)         |
| [frontend/guide/](frontend/guide/)                                                         | Instructor/admin user guide (Markdown rendered in-app at `?page=guide`)          |
| [docs/browse-state.md](docs/browse-state.md)                                               | Monotonic browse revision and `GET /categories/tree` `304` short-circuit (#1066) |
| [docs/reorder-performance.md](docs/reorder-performance.md)                                 | Browse drag-and-drop profiling results and optimization record (epic #975)       |
| [docs/image-metadata-and-versioning.md](docs/image-metadata-and-versioning.md)             | Image metadata, versioning, and optimistic concurrency control                   |
| [docs/measurement-review.md](docs/measurement-review.md)                                   | Measurement-scale findings: RBC detector, review/approve API, metadata promotion |
| [docs/image-processing-lifecycle.md](docs/image-processing-lifecycle.md)                   | Image processing pipeline stages, tile generation, and worker configuration      |
| [docs/tile-cache-provenance.md](docs/tile-cache-provenance.md)                             | Tile-cache provenance fields and current/missing/stale/failed status rules       |
| [docs/backup-and-disaster-recovery.md](docs/backup-and-disaster-recovery.md)               | Production backup and DR strategy, volume layout, restore order, and runbook     |
| [docs/longhorn-storage-classes.md](docs/longhorn-storage-classes.md)                       | Longhorn StorageClass guidance per HRIV volume, tradeoffs, and example manifests |
| [docs/recovery-set-contract.md](docs/recovery-set-contract.md)                             | Normative backup boundary, mismatch policy, recovery metadata, and restore rules |
| [docs/ui-behaviour-spec.md](docs/ui-behaviour-spec.md)                                     | UI behaviour spec (role gating, browse, dialogs, viewer, file drop)              |
| [docs/RELEASE_AND_DEPLOY_FLOW.md](docs/RELEASE_AND_DEPLOY_FLOW.md)                         | Release-please + Flux deploy flow                                                |
| [docs/security-scanning.md](docs/security-scanning.md)                                     | Trivy code-scanning sources, `.trivyignore` review, Dependabot PR handling       |
| [docs/deployment-proxy-chain.md](docs/deployment-proxy-chain.md)                           | Proxy chain, `TRUSTED_PROXY_HOPS` client-IP resolution, login rate-limit buckets |
| [docs/observability-conventions.md](docs/observability-conventions.md)                     | OTel spans, telemetry ingestion, canonical auth logs, usage dashboard            |
| [docs/observability-operations.md](docs/observability-operations.md)                       | Alert catalogue, routing policy, validation drills, and readiness checklist      |
| [docs/observability-runbooks.md](docs/observability-runbooks.md)                           | Alert-linked operator runbooks for availability, storage, backups, and load      |
| [docs/synthetic-monitoring.md](docs/synthetic-monitoring.md)                               | Synthetic Playwright journey, configuration, and operator runbook                |
| [docs/per-file-restore-design.md](docs/per-file-restore-design.md)                         | Per-file restore design and implemented backend/UI shape                         |
| [docs/rebuild-architecture-design.md](docs/rebuild-architecture-design.md)                 | Design plan for scalable, parallel tile rebuilds after backup restores           |
| [docs/3d-slice-reconstruction-exploration.md](docs/3d-slice-reconstruction-exploration.md) | Exploratory RFC for 2D slice-stack navigation and 3D anatomical reconstruction   |
| [AGENTS.md](AGENTS.md)                                                                     | Contributor setup, workflow, and **Critical Invariants**                         |

## License

HRIV is licensed under the [Mozilla Public License 2.0](LICENSE) (`MPL-2.0`).

Third-party open-source software distributed with HRIV is acknowledged in
per-component `THIRD-PARTY-LICENSES.txt` files, generated from each component's
production/runtime dependency tree:

| Component          | Notices file                                                                                 | Regenerate                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Frontend           | [`frontend/public/THIRD-PARTY-LICENSES.txt`](frontend/public/THIRD-PARTY-LICENSES.txt)       | `cd frontend && npm run licenses:generate`                                            |
| Backend            | [`backend/THIRD-PARTY-LICENSES.txt`](backend/THIRD-PARTY-LICENSES.txt)                       | `cd backend && poetry run python scripts/generate_third_party_licenses.py`            |
| Backup             | [`backup/THIRD-PARTY-LICENSES.txt`](backup/THIRD-PARTY-LICENSES.txt)                         | `cd backup && poetry run python scripts/generate_third_party_licenses.py`             |
| Restore validation | [`restore-validation/THIRD-PARTY-LICENSES.txt`](restore-validation/THIRD-PARTY-LICENSES.txt) | `cd restore-validation && poetry run python scripts/generate_third_party_licenses.py` |

The frontend file is bundled into the production image and served at
`/THIRD-PARTY-LICENSES.txt` (linked from the in-app About dialog); the backend
and backup files are copied into their respective images. Regenerate and commit
the relevant file whenever dependencies change — CI verifies the frontend file
is in sync (`npm run licenses:check`).
