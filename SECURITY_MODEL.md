# HRIV Image Library — threat model

Scope: `bcit-tlu/hriv` at `main` (backend 0.48+ / frontend 0.50+). Context only (not scanned): the deployment overlays for the `latest`/`stable` environments, which live in a separate private repo.
Status: **draft inferred from code and repo docs** (first written for a Devin security scan, 2026-11). Statements are a reading of the code unless marked _(maintainer)_; edit this file as decisions are made so later scans start from it.

## System overview and trust boundaries

HRIV is a FastAPI + React SPA for viewing, curating and annotating deep-zoom microscopy images for BCIT courses.

```
browser ──▶ HAProxy gateway (overwrites XFF) ──▶ ingress-nginx ──▶ frontend nginx (charts/frontend)
                                                     │  /api/*        ─▶ FastAPI (backend/app/main.py)
                                                     │  /api/tiles/*  ─▶ tiles nginx sidecar (auth_request /api/tiles-auth)
FastAPI ─▶ PostgreSQL (CNPG, Vault dynamic creds) · Redis (arq queue, rate limit) · PVCs (source images, tiles, exports)
arq workers (worker.py, counting/worker.py) ─▶ pyvips processing, tile rebuilds, measurement/counting
backup CronJob (backup/) ─▶ Azure Blob · restore-validation (isolated namespace)
```

Boundaries, in order of importance:

1. **Internet → edge**: anything not behind `get_current_user`/`require_role` (allowlist in `docs/unauthenticated-routes.md`).
2. **Role boundary**: admin > instructor > staff > student (`auth.py`, `authz.py`, `require_role`). OIDC maps IdP groups to roles (`routers/oidc.py` `_resolve_role`, highest wins) and programs (`Program.oidc_group`).
3. **Student visibility boundary**: dual program AND group gate up the category ancestor chain (`visibility.py`, enforced in `routers/categories.py`, `routers/images.py`, `routers/collections.py`). Frontend filtering is UX only.
4. **Item-level access boundary** (epic #1975): collection/Board `visibility`+`hidden` derive Private/Hidden/Restricted/Public. With `ACCESS_LEVELS_ENABLED`, Private is user-owners-only by default for every role; program ownership never grants access. An admin may explicitly request `admin_access=true` to admit others' Private items on that request, including their Markers through visible Board membership. The shared `admin_access_opt_in` dependency returns 404 for true while the flag is off, 403 for true from non-admins. Once visible, normal admin write authority applies. False/omitted keeps default reads; flag-off keeps legacy non-student access. See [Access levels](docs/access-levels.md).
5. **Tile content boundary**: stateless HMAC `tile_token` (`tile_tokens.py`), validated DB-free by nginx `auth_request`; `thumb` purpose is restricted to `thumbnail.jpeg`; dot-segment tile paths are rejected by both the sidecar and the validator so the checked path is the served path (`docs/tile-delivery-boundary.md`).
6. **Cluster-internal**: `/api/metrics`, `/api/health/{ready,storage}`, `/api/_probe` are 404'd by frontend nginx, and the backend API NetworkPolicy (`charts/backend/templates/networkpolicy.yaml`, `networkPolicy.enabled`) is **enabled in both deployment overlays** (2026-11): deny-all ingress on the API pods except the frontend proxy (`http` + `tiles` ports) and the Prometheus metrics scraper. The chart default stays `enabled: false` because the peer selectors are deployment-specific. The latest-only counting worker additionally ships its own policy (deny-all ingress; egress only to Redis, kube-dns and the OTel collector) via `countingWorker.networkPolicy`.
7. **Worker/file boundary**: user-supplied images and admin archives are parsed by pyvips, `tarfile` (`filter="data"`), `pg_restore`/`psql` subprocesses in `admin_ops.py`.

## Components

| Component              | Code it covers                                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Frontend**           | `frontend/` (React SPA, OpenSeadragon, Fabric.js annotations, markdown rendering of announcements)                                                                                                                                    |
| **Auth**               | `backend/app/auth.py`, `authz.py`, `password_tokens.py`, `rate_limit.py`, `middleware.py` (`get_client_ip`), `routers/auth.py`, `routers/oidc.py`, `routers/users.py`                                                                 |
| **API**                | other `backend/app/routers/*` (categories, images, collections, groups, programs, measurements, counts, issues, telemetry, announcements, media, boards, markers, jobs, tile_order), `visibility.py`, `serializers.py`, `feedback.py` |
| **Tile delivery**      | `tile_tokens.py`, `routers/tiles.py`, `charts/backend/templates/configmap-nginx-tiles.yaml`, fallback tile serving via `routers/tiles.py` (no `StaticFiles` mount in `main.py`)                                                       |
| **Workers**            | `worker.py`, `processing.py`, `upload_staging.py`, `image_validation.py`, `routers/upload.py`, `counting/`, `measurement/`, `tile_rebuild_*.py`                                                                                       |
| **Admin operations**   | `routers/admin.py`, `admin_ops.py`, `routers/bulk_import.py`, `backup_access.py`, `maintenance.py`, `reconciliation.py`                                                                                                               |
| **Backup and restore** | `backup/`, `restore-validation/`, `charts/backup`, `charts/restore-validation`                                                                                                                                                        |
| **Infrastructure**     | `charts/frontend` (edge nginx `files/default.conf.template`, ingress, NetworkPolicy), `charts/backend`, `docker-compose*.yml`, `docker/`, `.github/workflows/`, Dockerfiles                                                           |

## Entry points and who can reach them

- **Image instructor notes**: `description` is public image text (the former
  `note` column); `instructor_note` is readable by admin/instructor/staff and
  editable, like description, only by admin/instructor. Student image payloads
  receive `instructor_note: null` server-side via `collection_views.image_out`,
  including nested collection images; hiding UI fields alone is insufficient.
  Captions and description dialogs never display instructor notes, even for
  curators sharing a screen. See [image metadata](docs/image-metadata-and-versioning.md).

- **Image upload attribution**: `GET /api/images/` returns
  `uploaded_by_name` only as a non-null value for admins and instructors when
  the latest completed source has a known uploader. Staff and students
  receive `null` server-side. The same role gate applies to the uploader
  fields on `GET /api/images/{id}/source-info`.

- **Board visibility** (`MARKERS_ENABLED`): `BoardViewerContext.can_view_board`
  in `board_views.py` rejects hidden Boards for students who do not own them
  before applying `authz.can_view_board`'s owner/public/restricted dual gate.
  Admins, instructors and staff can read all Boards with the access-level
  flag off; with `ACCESS_LEVELS_ENABLED`, Private requires user ownership
  for every role, except an admin explicitly opting in with `admin_access=true`.
  Student owners retain access to hidden
  Boards. Marker reads still require image visibility and Marker ownership
  or a visible authoritative Board (students always; every role with the
  flag on). A saved pointer never grants Marker or image access. The low-level authz
  helper alone does not enforce the hidden flag.
  Hidden Boards contribute no instructor/public Marker drawer source, even
  for curators; this does not revoke direct read access to an otherwise
  visible Marker. See [access levels](docs/access-levels.md).

- **Marker favourites and saved pointers**: any caller who can read a Marker
  can star or unstar it for themselves via `PUT/DELETE /api/markers/{id}/favourite`,
  without Marker edit authority or a Marker version bump. The versioned
  `POST /api/boards/{id}/markers` requires a visible, editable destination
  Board and a visible Marker. A caller without Marker edit authority must
  user-own the destination Board and have favourited the Marker; that link
  is a pointer, not an authoritative membership.

- **Board and Marker reorder writes** (`MARKERS_ENABLED`):
  `PUT /api/boards/{id}/markers/order` requires a visible, editable Board
  and the Board's version, not ownership of the individual Markers.
  `PUT /api/images/{id}/markers/order` requires a visible image, and each
  submitted Marker must be visible, belong to that image, and be editable by
  the caller (Marker owner or admin) with a matching version. The image
  write only changes submitted rows; it does not renumber invisible or
  non-editable Markers. See [Marker and Board writes](docs/markers-and-boards.md#write-api-1769).

- Public: `POST /api/auth/login` (Redis rate limit per IP+email and per email), OIDC login/callback, `GET /api/auth/oidc/enabled`, password-setup redemption (purpose-scoped token in body), `/version`, `/runtime-config.js`, health/liveness. `POST /api/telemetry/synthetic-result` takes a static `X-Synthetic-Ingest-Token` or synthetic-account JWT.
- Signed-credential: `/api/tiles/**` (`tile_token` query string), admin task download (`download-token` cookie).
- Any authenticated user: browse tree, images, collections (student access gated by `COLLECTIONS_STUDENT_ACCESS`, a deployment-configurable switch), issue reports, telemetry events, profile/password change.
- Instructor/admin: uploads (`/api/source-images/upload`, image replace), bulk import, categories/groups/programs management, measurements review.
- Admin only: DB export/import, files export/import, chunked uploads, tile rebuilds, file restore, backup archives/snapshots, maintenance mode, user management, source-image download.
- In-cluster: `/api/metrics` (Prometheus), probes, Redis, Postgres.

## Assets and sensitivity

- Course image content (source images, DZI tiles, thumbnails) hidden from students by program/group/hidden-subtree rules — the main confidentiality asset. Exception: category card covers (`card_thumb`) may show a thumbnail of an otherwise hidden image via a thumbnail-only `thumb` token; full tiles stay hidden.
- User records: names, emails, roles, program/group memberships, password hashes, password-setup tokens.
- Credentials: `JWT_SECRET` (signs sessions, tile tokens, download tokens), OIDC client secret, SMTP relay, Vault DB creds, Azure backup credentials, synthetic ingest token.
- Integrity of the catalogue: categories, annotations/`metadata_` JSONB, measurement scale, collections.
- Availability of the production (`stable`) deployment during teaching.

## Attacker profiles (inferred)

1. **Anonymous internet user** — login brute force, unauthenticated routes, tile URL enumeration, token forgery.
2. **Authenticated student** — sees hidden categories/images/tiles/collections, IDOR on numeric IDs, privilege escalation to instructor/admin, abusing collections/issue reports/telemetry.
3. **Instructor or staff** — exceeding scoped authority (attaching programs/groups they don't own, editing others' collections, reaching admin-only operations).
4. **Malicious file** uploaded by an instructor — parser bugs in pyvips/tar, path traversal, resource exhaustion in workers.
5. Admins: assumed trusted (inferred; not confirmed).

## Existing controls

- Default-authenticated routes with a documented allowlist (`docs/unauthenticated-routes.md`); no optional-auth pattern.
- `require_password_changed` on `get_current_user`; JWT epoch for session rotation; `REQUIRE_JWT_SECRET` in charts.
- Login rate limiting (Redis, fails open) with right-anchored XFF parsing (hop count configured per deployment via `TRUSTED_PROXY_HOPS`).
- CORS: explicit origin list with credentials; wildcard rejected in `required` mode.
- Tile HMAC tokens scoped to one `source_image_id`, ~15 min TTL, `Cache-Control: private`.
- Ordinary image reads and writes treat binned images as missing for every role, even with the recycle-bin flag off. The flag-gated admin bin list alone can issue thumbnail-only tokens for those images; it never issues full tile tokens.
- Only admins can list, restore, or purge binned images. Restore reports redact Private collection identity for non-owner admins without per-request `admin_access=true` when access levels are enabled.
- Category deletion and its unflagged delete-impact count endpoint require admin or instructor; the recycle-bin flag changes the fate of live subtree images, not who can delete categories.
- Archive extraction with `tarfile` `filter="data"` and manifest validation; upload size caps enforced by backend streaming middleware (`_upload_body_limits` in `middleware.py`) for source-image upload/replace and bulk import; frontend nginx sets `client_max_body_size 0` on upload routes. Admin import uploads (`/api/admin/tasks/db-import`, `files-import`, `PUT tasks/<id>/upload`; chunked `PATCH` uploads are capped at 512 MiB per request) have no body cap and rely on admins being trusted.
- Trivy image scanning + Dependabot (`docs/security-scanning.md`).

## Out of scope / accepted risk

- None recorded from the user yet.
- Documented residual (repo docs, not a user statement): `tile_token` travels in the query string.
- Already-issued, unexpired tokens can still serve existing tiles for a binned image; the [tile delivery boundary](docs/tile-delivery-boundary.md) stays DB-free.

## Open questions

- Which assets matter most; which attackers count; whether admins are trusted.
- Whether dev-only docker-compose exposure, synthetic-monitoring and restore-validation are in scope.
- The backend API NetworkPolicy is enabled in both overlays (2026-11); keep the overlay's `metricsScraper` pod selectors aligned with the actual Prometheus deployment or scraping silently degrades (the policy matches zero peers rather than failing open).
