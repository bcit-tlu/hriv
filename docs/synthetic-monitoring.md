# Synthetic Monitoring

HRIV ships a Playwright-based synthetic journey that continuously exercises the
critical "student can log in, browse, and view a deep-zoom image" path from the
outside, the same way a real user would. It is the fastest signal that the full
stack — auth, API, deep-zoom tile pipeline, and frontend — is healthy end to
end, independent of internal metrics.

The journey now also publishes an **authoritative latest-result snapshot** to
the backend at `POST /api/telemetry/synthetic-result`. The backend persists the
latest result in Redis and exposes durable gauges through `/api/metrics`, so
Prometheus can query the most recent run outcome without inferring health from
retained Kubernetes Job objects.

- **Source:** `synthetic-monitoring/`
- **Journey:** `synthetic-monitoring/tests/student-journey.spec.ts`
- **Image:** `ghcr.io/bcit-tlu/hriv/hriv-synthetic-monitoring`
- **Released as:** the `synthetic-monitoring` Release Please component (image
  only — no Helm chart).
- **Deployed by:** the `hriv-synthetic-monitoring` CronJob in flux-fleet
  (`apps/base/hriv/synthetic-monitoring/`). The `latest` overlay tracks the
  rolling `main` tag, updated when CI publishes a new monitor image from
  `main`; **stable is pinned to a released semver** with
  `imagePullPolicy: IfNotPresent` in
  `apps/overlays/stable/hriv/synthetic-monitoring-pin.yaml` — when a
  `synthetic-monitoring-vX.Y.Z` release ships, bump that pin (otherwise stable
  keeps running the old image; tracking `latest` orphaned ~1 GiB per retag,
  see flux-fleet#284).

## What the journey asserts

1. Loads the app in synthetic mode (`/?synthetic=1`) so the frontend tags its
   telemetry as synthetic.
2. Logs in with local credentials.
3. Navigates the configured category path and opens the configured image.
4. Confirms the OpenSeadragon `<canvas>` renders.
5. **Asserts a successful deep-zoom response** by observing the network: it
   waits for a `200` `.dzi` descriptor under `/api/tiles/...` and verifies that
   no tile/descriptor response returned a `4xx`/`5xx`. A visible canvas alone
   is not sufficient — tiles can 404 while the canvas still appears — so this
   network assertion is the authoritative "viewer is genuinely healthy" check.

Each step is wrapped in `test.step(...)` and logs a `[synthetic] …` line, so CI
logs and the Playwright report show a readable, timed breakdown and the session
id used to correlate the run's frontend events in Loki. The runner also records
bounded step durations and submits the result from `finally`, so failed journeys
still attempt to publish their last known state before the Job exits. The
submission posts through a standalone Playwright `APIRequestContext` rather
than `page.request`, so it still runs when Playwright tears the browser context
down on a hard journey timeout (#1495).

## Authoritative result schema

The runner submits the following bounded payload:

```json
{
  "event_version": 1,
  "started_at": "2026-07-13T18:00:00Z",
  "completed_at": "2026-07-13T18:00:03Z",
  "success": true,
  "duration_ms": 3124,
  "failure_code": null,
  "component_version": "1.2.3",
  "steps": [
    { "name": "frontend", "success": true, "duration_ms": 350 },
    { "name": "login", "success": true, "duration_ms": 420 },
    { "name": "category", "success": true, "duration_ms": 300 },
    { "name": "image", "success": true, "duration_ms": 850 },
    { "name": "dzi", "success": true, "duration_ms": 480 },
    { "name": "tile", "success": true, "duration_ms": 310 }
  ]
}
```

Allowed step names are fixed:

- `frontend`
- `login`
- `category`
- `image`
- `dzi`
- `tile`

Allowed failure codes are fixed:

- `frontend_unreachable`
- `login_failed`
- `category_unavailable`
- `image_unavailable`
- `dzi_failed`
- `tile_failed`
- `timeout`
- `result_submission_failed`
- `unexpected_error`

The endpoint accepts two credential classes, and every caller must present one:

1. **`X-Synthetic-Ingest-Token`** — a shared static secret delivered to the
   monitor CronJob and the backend from the same secret source (the
   `hriv-synthetic-ingest` VaultStaticSecret in flux-fleet; env var
   `SYNTHETIC_INGEST_TOKEN` on both). Validation is a constant-time compare
   requiring **no database access**, so failure reports still land during
   auth/DB outages — precisely when the monitor cannot obtain a user JWT
   (#1495).
2. **Synthetic-account Bearer JWT** — the monitor account's `hriv_token`, kept
   for local development and monitor images that predate the ingest token. The
   account's `metadata_.synthetic` flag must be `true`.

When both are present the ingest token wins; an invalid token is a 401, never
a silent fallback to the JWT path. Both paths share a sliding-window rate
limit (`rate:synthetic-ingest`, 30 requests per 60 s) bounding abuse of a
leaked token, and the stored log records which credential was used
(`synthetic.credential`: `ingest_token` or `user_jwt`).

Stale results older than the currently stored latest run are rejected, so
out-of-order Job completions cannot roll the authoritative gauges backward.

## Configuration

| Variable                      | Default                        | Purpose                                                                                   |
| ----------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------- |
| `BASE_URL`                    | `http://localhost:5173`        | Target environment base URL                                                               |
| `SYNTHETIC_EMAIL`             | `synthetic.student@example.ca` | Login email for the monitor account                                                       |
| `SYNTHETIC_PASSWORD`          | `password`                     | Login password for the monitor account                                                    |
| `SYNTHETIC_CATEGORY_PATH`     | `Synthetic Monitoring`         | Slash-separated category labels to navigate                                               |
| `SYNTHETIC_IMAGE_NAME`        | `Synthetic Monitoring Image`   | Exact image name to open                                                                  |
| `SYNTHETIC_COMPONENT_VERSION` | package version                | Version string attached to logs and results                                               |
| `SYNTHETIC_INGEST_TOKEN`      | unset                          | Shared secret for `X-Synthetic-Ingest-Token` result submission; unset → user-JWT fallback |

The monitor account should be a dedicated user whose database `metadata_`
carries `{"synthetic": true}`. The backend uses that flag to mark the account's
telemetry and login events as synthetic server-side, so dashboards and reports
can exclude monitor traffic (see
[`observability-conventions.md`](observability-conventions.md)).

Local `docker compose up --build` development seeds a dedicated `Synthetic Monitoring`
root category and generates local DZI tiles for `Synthetic Monitoring Image` from
`db/seed-assets/synthetic-monitoring-image.jpeg` via the `seed-media` compose
service. Production environments must use a dedicated, stable category and image
rather than the development seed data. The image must be active, visible to the
monitor account, and uploaded through HRIV so processing produces a
`/api/tiles/...` DZI descriptor and tile set. Category labels in
`SYNTHETIC_CATEGORY_PATH` must not contain `/`.

## Running locally

```bash
cd synthetic-monitoring
npm ci
npx playwright install --with-deps chromium
BASE_URL=http://localhost:5173 \
SYNTHETIC_EMAIL=synthetic.student@example.ca \
SYNTHETIC_PASSWORD=password \
SYNTHETIC_CATEGORY_PATH='Synthetic Monitoring' \
SYNTHETIC_IMAGE_NAME='Synthetic Monitoring Image' \
  npm test
```

Or via the published image:

```bash
docker run --rm \
  -e BASE_URL=https://hriv.example.ca \
  -e SYNTHETIC_EMAIL=synthetic.student@example.ca \
  -e SYNTHETIC_PASSWORD='<password>' \
  -e SYNTHETIC_CATEGORY_PATH='Synthetic Monitoring' \
  -e SYNTHETIC_IMAGE_NAME='Synthetic Monitoring Image' \
  ghcr.io/bcit-tlu/hriv/hriv-synthetic-monitoring:latest
```

Type-check the journeys without running them (matches the `synthetic-checks` CI
job): `npm run typecheck`.

## Operator runbook

**A synthetic run failed — what do I do?**

1. Open the failing run's logs / Playwright report and find the last passing
   `[synthetic]` step to localize the failure:
   - **Fails at login** → auth outage or the monitor account's credentials /
     enablement changed. Verify the account exists, is enabled, and the
     `SYNTHETIC_EMAIL`/`SYNTHETIC_PASSWORD` secrets are current.
   - **Fails opening the category or image** → the configured category/image
     is missing, renamed, inactive, or not visible to the monitor account.
     Verify `SYNTHETIC_CATEGORY_PATH`, `SYNTHETIC_IMAGE_NAME`, and the account's
     program/group access.
   - **Fails at "assert a successful DZI/tile response"** → the deep-zoom tile
     pipeline is unhealthy. Check that tiles exist on the tiles volume, the
     backend `/api/tiles/` route and the nginx tile proxy are serving, and that
     image processing completed for the configured image.
2. Cross-reference the logged session id against Loki (`browser.tab.session_id`)
   and traces in Tempo for the same window to see the backend-side error.
3. If the failure is environmental (target down, network), re-run once the
   dependency recovers; the journey is idempotent.
4. If Prometheus shows a stale `hriv_synthetic_result_age_seconds`, the Job may
   have stopped running entirely or the authoritative result submission may no
   longer be reaching the backend.

## Published metrics

The backend exposes these gauges on `/api/metrics` from the latest stored
synthetic result:

- `hriv_synthetic_last_run_timestamp_seconds`
- `hriv_synthetic_last_success_timestamp_seconds`
- `hriv_synthetic_journey_success`
- `hriv_synthetic_journey_duration_seconds`
- `hriv_synthetic_result_age_seconds`
- `hriv_synthetic_step_success{step="frontend|login|category|image|dzi|tile"}`
- `hriv_synthetic_step_duration_seconds{step="frontend|login|category|image|dzi|tile"}`

The image sends its build commit in the `X-HRIV-Commit-SHA` result-ingest
header. On the next accepted run, `hriv_build_info{component="synthetic"}`
reports that commit's first seven characters as `commit_sha`. Reports from
older images without the header are still accepted.

The gauges never label by account email, image id, category id, URL, or raw
failure message.

**Deployment prerequisites** (out of scope for this repo — configured in
`bcit-tlu/flux-fleet`): a scheduler (e.g. a `CronJob`) to run the image on an
interval, the `BASE_URL` for the target environment, the monitor account
credentials delivered as a secret, and the `hriv-synthetic-ingest` shared
result-ingest token delivered to both the CronJob and the backend. The monitor
account itself must be seeded with `metadata_.synthetic = true` in the target
database.

### Creating the synthetic monitor account

The admin UI cannot set `metadata_.synthetic`, so the monitor account must be
created (or flagged) directly in the target database via `psql` — connect to
the `pg-core` cluster (NodePort `31432`, database `hriv`), or `kubectl exec`
into the pg-core primary pod.

1. Generate a bcrypt password hash (same scheme as `backend/app/auth.py`):

   ```bash
   cd backend && poetry run python -c "import bcrypt,getpass; print(bcrypt.hashpw(getpass.getpass('password: ').encode(), bcrypt.gensalt()).decode())"
   ```

2. Create the user with the synthetic flag:

   ```sql
   INSERT INTO users (name, email, password_hash, role, metadata)
   VALUES ('Synthetic Student', 'synthetic.student@example.ca',
           '<bcrypt-hash>', 'student', '{"synthetic": true}'::jsonb);
   ```

3. Assign it to the `Administration` program:

   ```sql
   INSERT INTO user_programs (user_id, program_id)
   SELECT u.id, p.id FROM users u, programs p
   WHERE u.email = 'synthetic.student@example.ca'
     AND p.name = 'Administration';
   ```

If the account already exists and only the flag is missing:

```sql
UPDATE users
SET metadata = COALESCE(metadata, '{}'::jsonb) || '{"synthetic": true}'::jsonb
WHERE email = 'synthetic.student@example.ca';
```

Store the credentials in Vault at `apps/data/hriv/<env>/synthetic-monitoring`
so the CronJob secret (see `bcit-tlu/flux-fleet`) picks them up.

The result-ingest token is a separate Vault entry: populate key `token` at
`apps/data/hriv/<env>/synthetic-ingest` (e.g. `openssl rand -hex 32`). The
`hriv-synthetic-ingest` VaultStaticSecret delivers it to both the CronJob
(`SYNTHETIC_INGEST_TOKEN`) and the backend Deployment via
`syntheticMonitoring.ingestTokenSecret` — a dedicated secret rather than a key
on the login-credentials secret, so rotating monitor credentials does not
restart the backend. Keeping it on its own path also means the backend's
`rolloutRestartTargets` restart only fires on ingest-token rotation.

### Provisioning the production test target

For each environment:

1. Use the `Administration` program for the synthetic monitor.
2. Create a stable root category such as `Synthetic Monitoring`, restrict it
   to the `Administration` program, and keep it active.
3. Upload a small supported source image into that category with a unique,
   stable name such as `Synthetic Monitoring Image`.
4. Wait for processing to complete and verify the image's `tile_sources` uses
   `/api/tiles/`; an external DZI URL does not exercise HRIV's tile pipeline.
5. Assign the synthetic student to the `Administration` program and retain
   `metadata_.synthetic = true`.
6. Set `SYNTHETIC_CATEGORY_PATH` to the exact slash-separated category labels
   and `SYNTHETIC_IMAGE_NAME` to the exact image name.
7. Run the journey once manually before enabling or resuming the CronJob.

To rotate the target, provision and validate the replacement image first,
update both configuration values, run a one-off smoke Job, and only then remove
the old image or category.
