# Unauthenticated Routes and Enforcement Layers

Standing rule and route-by-route audit for every HTTP path reachable without
authentication, resolving [#1079](https://github.com/bcit-tlu/hriv/issues/1079).
Until this page, each unauthenticated route was decided locally in the PR that
added it; this page is now the single answer to _"who may reach this route, and
which layer enforces that?"_

Audited at backend 0.48.0 / frontend 0.50.0 (2026-08-31). Amended 2026-09-22
for #1302 (admin task-download moved to a cookie credential; CORS wildcard +
credentials removed as a default).

## The standing rule

1. **Authenticated by default.** Every route requires application
   authorization (`Depends(get_current_user)` or `require_role`, see
   `backend/app/auth.py`) unless it appears in the allowlist below. There is
   deliberately no optional-auth pattern in the codebase (an endpoint either
   401s or ignores identity); do not introduce one — resolving a user "just to
   add detail" creates DB sessions on probe paths and 401 asymmetry for
   expired tokens (see the `/api/health/queue` history in #1077).
2. **Adding an unauthenticated route requires updating this page** in the same
   PR, classifying it as one of the three enforcement layers below. A route
   not listed here that skips auth is a bug.
3. **Content-bearing resources are never public.** Anything that serves user
   or course content (images, tiles, thumbnails, exports, metadata) must be
   enforced at the application layer or by an application-issued credential —
   never by obscurity of the URL. Numeric IDs in URLs are enumerable.
4. **"Cluster-internal" must be enforced, not just documented.** A route
   intended for in-cluster consumers (metrics scrapers, probes) must be
   blocked at the public edge (frontend nginx and/or ingress) _and_ the
   backend Service must not be otherwise exposed. Documentation alone is not
   an enforcement layer.
5. **Signed-credential routes** (no user session required) are permitted when a
   browser navigation or high-volume delivery path cannot carry or should
   not need a user session. Prefer the `Authorization` header when using
   a scoped credential with `fetch`. Credentials must be short-lived, purpose-scoped,
   and resource-bound (e.g. the admin task-download cookie; the tile token
   designed in #1069). Validation must not require a DB query on hot paths.
   When a browser navigation _can_ carry a cookie, prefer that transport —
   query-string credentials leak into access logs, trace spans, and browser
   history (see the tile-token residual under "Gaps and owners").

### Enforcement layers

| Layer                    | Meaning                                                       | Where it lives                                                        |
| ------------------------ | ------------------------------------------------------------- | --------------------------------------------------------------------- |
| **app-authz**            | FastAPI dependency enforces identity/role                     | `backend/app/auth.py`, per-endpoint                                   |
| **app-credential**       | Application-issued signed, short-lived, resource-scoped token | issuing endpoint + validator                                          |
| **edge-restricted**      | Blocked or filtered before reaching the app                   | `charts/frontend/files/default.conf.template`, ingress, NetworkPolicy |
| **intentionally public** | Anyone may call it; response must be safe for the world       | this page                                                             |

## Route-by-route classification

### FastAPI — intentionally public

| Route                                          | Purpose                                                                                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/auth/login`                         | Local login                                                                                  | By design (`routers/auth.py`)                                                                                                                                                                                                                                                                                                                                                                                                   |
| `GET /api/auth/oidc/enabled`                   | Login-screen feature probe                                                                   | Boolean only (`routers/oidc.py`)                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET /api/auth/oidc/login`                     | OIDC redirect                                                                                | By design                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `GET /api/auth/oidc/callback`                  | OIDC callback                                                                                | OAuth state validated via session middleware                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET /api/status`                              | Maintenance-overlay polling (`MaintenanceBanner` via `fetchStatus`) and synthetic monitoring | Leaks version string; accepted                                                                                                                                                                                                                                                                                                                                                                                                  |
| `GET /api/announcements/broadcast`             | Login-screen announcement banner (newest live `everyone` banner post)                        | Public **by design** — `LoginScreen.tsx` renders it pre-auth. Write path (`PUT`) is admin/instructor.                                                                                                                                                                                                                                                                                                                           |
| `GET /api/media/{id}?token=…`                  | Announcement images/videos                                                                   | **Token-gated, not public** — same model as `/api/tiles/`: a signed, expiring, media-id-bound HMAC minted inside announcement feed responses and the public broadcast response (`media_tokens`; broadcast covers embed-position refs only, so plain-text/code mentions can't mint one). No bearer required because `<img>`/`<video>` cannot send one. 401/403 without a matching token; 404 for unknown ids or path rejections. |
| `GET /api/announcements/broadcast`             | Login-screen broadcast (epic #1832 successor of the row above)                               | Public **by design** — only live `audience='everyone'` ∧ `banner=true` posts, minimal shape (`AnnouncementBroadcastOut`: no author, no reactions, no seen data) plus `media_tokens` so embedded media renders pre-auth. Every other `/api/announcements` route requires a bearer token.                                                                                                                                         |
| `GET /api/health`                              | Liveness probe                                                                               | Static response                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `GET /api/features`                            | Deployment feature flags (see `FeaturesOut` for the response fields)                         | Booleans only; the recycle bin is always enabled and is not reported as a feature flag.                                                                                                                                                                                                                                                                                                                                         |
| `GET /api/health/queue`                        | Queue probe                                                                                  | Returns only `ok`/`degraded`; detail lives on `/api/metrics` (see #1077)                                                                                                                                                                                                                                                                                                                                                        |
| `GET /docs`, `GET /redoc`, `GET /openapi.json` | FastAPI auto-generated API docs/schema (defaults not disabled in `main.py`)                  | Unreachable through the frontend nginx (unprefixed paths fall into the SPA location), but exposed on any direct backend access (dev compose `:8000`, in-cluster Service). Schema reveals route surface only, no data; acceptable once the backend Service is edge/NetworkPolicy-restricted (see below).                                                                                                                         |

### FastAPI — app-credential

| Route                                     | Credential                                                                                                                                                                                                                                          | Notes                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/tasks/{task_id}/download` | Short-lived JWT in a path-scoped `HttpOnly` cookie, `purpose=task-download`, task-bound, 60 s TTL, cleared on successful download (`routers/admin.py`); minted by `POST /api/admin/tasks/{task_id}/download-token` (app-authz, admin)               | Cookie transport keeps the credential out of URLs — no access-log, trace-span, referer, or browser-history exposure (#1302, closing #1153). `SameSite=Strict`; `Secure` per `SECURE_COOKIES` (default `true`; docker-compose sets `false`). Requires a same-site SPA/API pair (true for the production nginx proxy and the Vite dev proxy); a cross-site `VITE_API_URL` deployment cannot carry the cookie. |
| `GET /api/tiles/{source_image_id}/{path}` | Short-lived JWT in query string, `purpose=tile`, scoped to `source_image_id`                                                                                                                                                                        | FastAPI fallback route added by PR [#1159](https://github.com/bcit-tlu/hriv/pull/1159); responses use `Cache-Control: private, max-age=2592000`.                                                                                                                                                                                                                                                            |
| `GET /api/tiles-auth`                     | Same tile token, supplied by query string, `X-Tile-Token`, or `X-Original-URI` from nginx `auth_request`                                                                                                                                            | DB-free validator added by PR [#1159](https://github.com/bcit-tlu/hriv/pull/1159); sidecar enforcement/cache wiring added by PR [#1163](https://github.com/bcit-tlu/hriv/pull/1163).                                                                                                                                                                                                                        |
| `POST /api/telemetry/synthetic-result`    | `X-Synthetic-Ingest-Token` header — operator-provisioned shared static secret (Vault `synthetic-ingest` path → `SYNTHETIC_INGEST_TOKEN`), validated by constant-time compare with no database access; OR the synthetic monitor account's Bearer JWT | Dual credential added for #1495 so the monitor can publish failure results during auth/DB outages, when a user JWT cannot be obtained. Token is scoped to this endpoint only — it unlocks no user or content surface — and the path carries its own rate limit (`rate:synthetic-ingest`, 30/60 s) independent of the per-IP defaults.                                                                       |
| `POST /api/auth/password-setup`           | Signed JWT with `purpose=password_setup`, expiry, user subject, and matching persisted invite nonce                                                                                                                                                 | Admin-delivered single-use credential for active, passwordless local guests. The IP Redis budget runs before validation; the subject budget is charged only after signature/claims validation. Setup tokens are rejected as bearer JWTs. See [password setup](password-setup.md).                                                                                                                           |
| `GET /api/covers/{kind}/{id}/{key}`       | Short-lived cover JWT (`purpose=custom_cover`, tile-token TTL) in `Authorization: Bearer`, not a session JWT. Signed for the exact thumbnail path and upload version.                                                                               | Issued only with visible tiles. The SPA extracts the token from the reference fragment before fetching the JPEG, so request URLs never carry credentials. `validate_cover_token` checks signature, expiry, purpose and path before storage access. Replaced or removed versions return 404.                                                                                                                 |

### FastAPI — cluster-internal (edge-restricted)

| Route                     | Current enforcement                                                                                                       | Status                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/metrics`        | Frontend nginx returns 404 (`default.conf.template`); scraped in-cluster via ServiceMonitor against the ClusterIP Service | ⚠ **Partial.** The app itself is unauthenticated and there is no NetworkPolicy restricting the backend Service, so any in-cluster or port-forwarded client (and dev compose on `:8000`) reads queue depth, worker heartbeat age, and execution mode. Enforcement fix: opt-in backend NetworkPolicy in PR [#1160](https://github.com/bcit-tlu/hriv/pull/1160) (enable per deployment overlay). |
| `GET /api/health/ready`   | Frontend nginx returns 404 (`default.conf.template`); kubelet probes the backend pod directly                             | The readiness handler remains unauthenticated for kubelet access, but public frontend-ingress requests are blocked before they reach the DB and storage checks. Its DB check establishes a _fresh_ `NullPool` connection per probe (`SELECT 1`, then close) so revoked/rotated credentials surface as unready rather than hiding behind a warm pooled session (#1496).                        |
| `GET /api/health/storage` | Frontend nginx returns 404 (`default.conf.template`); kubelet probes the backend pod directly                             | The storage liveness handler remains unauthenticated for kubelet access, but public frontend-ingress requests are blocked before they reach the storage check.                                                                                                                                                                                                                                |
| `GET /api/_probe`         | Frontend nginx returns 404 (`default.conf.template`); kubelet probes the backend pod directly                             | The readiness canary handler remains unauthenticated for kubelet access and travels the included-router request path (#1473), but public frontend-ingress requests are blocked before they reach the DB and storage checks. Its DB check uses the same fresh `NullPool` connection per probe as `/api/health/ready` (#1496).                                                                  |

### FastAPI — mismatches (violate rule 3)

No known mismatches. Tile delivery moved to **app-credential** in PR
[#1159](https://github.com/bcit-tlu/hriv/pull/1159) (backend fallback route and
validator) plus PR [#1163](https://github.com/bcit-tlu/hriv/pull/1163) (nginx
sidecar enforcement and private cache headers).

All other FastAPI routes (admin, announcements, bulk-import, categories, groups,
images, issues, programs, telemetry, tile-order, upload, users) are
**app-authz**; `docs/TESTING.md` carries the endpoint → minimum-role table.
(`POST /api/telemetry/synthetic-result` also lives in the app-credential table
above — it accepts a shared ingest token _in addition to_ its user-JWT path.)

### Frontend nginx (production image / chart)

`charts/frontend/files/default.conf.template` (also baked into the image by
`frontend/Dockerfile`):

| Location                            | Behaviour                                                                                                                                                                                                                | Classification                                            |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `/assets/`, `/` (SPA), `= /version` | Static app shell. The SPA root also serves everything in `frontend/public/` verbatim (`THIRD-PARTY-LICENSES.txt`, logos, splash images) — treat that directory as world-readable and never place non-public files in it. | Intentionally public                                      |
| `/api/`                             | Proxy to backend                                                                                                                                                                                                         | Auth enforced by the app (layer: app-authz)               |
| upload regex location               | Proxy to backend with larger body cap                                                                                                                                                                                    | app-authz                                                 |
| `/api/tiles/`                       | Proxy to the tiles sidecar when enabled, otherwise backend fallback; query string is preserved so the image-scoped `tile_token` reaches the validator; upstream sends `Cache-Control: private, max-age=2592000`          | app-credential (#1159/#1163)                              |
| `= /api/metrics`                    | `return 404`                                                                                                                                                                                                             | Edge restriction for the cluster-internal route above     |
| `= /api/health/ready`               | `return 404`                                                                                                                                                                                                             | Edge restriction; kubelet probes the backend pod directly |
| `= /api/health/storage`             | `return 404`                                                                                                                                                                                                             | Edge restriction; kubelet probes the backend pod directly |
| `= /api/_probe`                     | `return 404`                                                                                                                                                                                                             | Edge restriction; kubelet probes the backend pod directly |

### Kubernetes / ingress

- `charts/frontend/templates/ingress.yaml` annotations are values-driven; the
  chart itself imposes no path allowlist. The frontend nginx configuration
  explicitly blocks `/api/health/ready`, `/api/health/storage`, and
  `/api/_probe` before the generic API proxy. Kubelet probes continue to call
  those paths directly on the backend pod.
- PR [#1160](https://github.com/bcit-tlu/hriv/pull/1160) adds an opt-in
  NetworkPolicy to `charts/backend` restricting ingress to the frontend proxy
  and the metrics-scraper — required for rule 4 to hold for `/api/metrics`.
  The policy is disabled by default and must be enabled in the deployment
  overlay; when disabled, no NetworkPolicy restricts direct access to the
  backend Service (the frontend chart ships one for itself only).

### Development-only exposure (docker-compose)

Not a production surface, listed for completeness: Postgres `:5432`, Redis
`:6379`, and the backend `:8000` (which bypasses the frontend nginx, so
`/api/metrics` is directly reachable and `/api/tiles/**` uses the FastAPI
tile-token fallback route) are bound to the host in `docker-compose.yml`. The
Vite dev server (`:5173`) is dev-only; the production image serves via nginx.

### Cross-cutting note — CORS

`backend/app/main.py` resolves CORS via `_resolve_cors_config` (#1302,
closing #1154):

- An explicit `CORS_ORIGINS` list is honoured with `allow_credentials=True`.
- Unset or wildcard under `TASK_EXECUTION_MODE=required` fails fast at
  startup — a production-shaped deployment can never silently serve
  credentialed wildcard CORS.
- In `local` mode an unset/wildcard value serves `*` **without** credentials
  and logs a prominent warning, so dev compose and the Vite proxy (both
  same-origin) keep working with zero configuration.

`charts/backend` renders `CORS_ORIGINS` unconditionally on the backend pod
from the top-level `corsOrigins` value (the nested
`auth.openidConnect.corsOrigins` remains only as a deprecated fallback for
existing overlays), and the chart fails to render in `required` mode with an
empty or wildcard value.

## Gaps and owners

| Gap                                                                                                                                                                                            | Owner                                                                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `/api/metrics` cluster-internal not enforced beyond frontend nginx 404                                                                                                                         | PR [#1160](https://github.com/bcit-tlu/hriv/pull/1160) (chart NetworkPolicy; enable in overlays) |
| `tile_token` still travels in the query string — same `http.url` span / access-log exposure the admin download credential shed in #1302; deliberate for `<img>` delivery, but worth revisiting | residual follow-up to #1153                                                                      |

## Related

Password setup’s app-credential row above accepts the purpose-scoped token in
the JSON request body (`token`), not a bearer login JWT or a public recovery
request. Successful redemption returns a login response and consumes the nonce.
See the [password-management runbook](password-management.md) for the final
invite/re-invite and rollout workflow.

- [`docs/category-visibility-and-programs.md`](category-visibility-and-programs.md) — the visibility model tile delivery must honour
- [`docs/TESTING.md`](TESTING.md) — endpoint → minimum-role table
- [`docs/observability-conventions.md`](observability-conventions.md) — metrics/scrape conventions
- #1069 — authorized tile-delivery boundary design (ADR)
- #1064 — tile/thumbnail authorization enforcement
