# Observability Conventions

This document is HRIV's authoritative observability contract. It defines the
stable names, fields, privacy constraints, and aggregation rules that new
metrics, traces, structured logs, frontend events, dashboards, and runbooks
must follow.

For operator response, alert routing, validation drills, and alert-linked
runbooks, use [`observability-operations.md`](observability-operations.md) and
[`observability-runbooks.md`](observability-runbooks.md) alongside this
contract.

## Stack Overview

| Layer                  | Technology                                                                 | Role                                                       |
| ---------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------- |
| SDK bootstrap          | `otel_bootstrap.py`                                                        | Ensures the OTel SDK is active under `uvicorn --reload`    |
| Auto-instrumentation   | `opentelemetry-instrumentation-fastapi`, `-sqlalchemy`, `-redis`, `-httpx` | Captures HTTP, DB, cache, and outbound spans automatically |
| Backend exporter       | OTLP (gRPC) → Tempo                                                        | Ships backend traces to the cluster collector              |
| Browser trace exporter | `frontend/src/observability.ts` → OTLP/HTTP                                | Ships browser spans to the configured public OTLP gateway  |
| Frontend usage events  | Authenticated backend ingestion → structured logs                          | Validates and enriches approved browser activity events    |
| Dashboards             | Grafana (Tempo data source)                                                | Query and alert on traces                                  |
| Structured logs        | `AuditMiddleware` → NDJSON stdout → Loki                                   | Request-level audit trail with `X-Request-ID` correlation  |

Backend configuration uses `OTEL_*` environment variables set in the Helm chart
values. When all backend exporters are `"none"`, the SDK stays in no-op mode
with zero runtime overhead. Browser trace export is configured separately at
frontend deployment time through the frontend chart's
`observability.browserTraceEndpoint` value.

## Canonical Resource Attributes

Every emitted signal must identify the component and deployment using the same
base resource attributes.

| Attribute                     | Requirement                             | Notes                                                                                                 |
| ----------------------------- | --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `service.name`                | Required                                | Canonical service identifier used for dashboards and correlation                                      |
| `service.version`             | Required                                | Runtime application version, not a build-time placeholder                                             |
| `deployment.environment.name` | Required                                | Environment name such as `development`, `latest`, or `stable`                                         |
| `service.instance.id`         | Required where the runtime provides one | Backend pods, workers, and backup jobs should expose this through the runtime or collector enrichment |

Canonical service names:

- `hriv-frontend`
- `hriv-backend`
- `hriv-backend-worker`
- `hriv-backup`
- `hriv-synthetic`

`service_name` is the canonical aggregate field name for Prometheus and Loki
queries. Avoid mixing `service`, `service.name`, and custom aliases inside
dashboards unless a datasource adapter forces a different field name.

## Metric Label Allowlist

Prometheus labels must stay bounded and low-cardinality.

Allowed for aggregate metrics:

- `service_name`
- `component`
- `http_method`
- `http_route`
- `http_status_code`
- `status_class`
- `outcome`
- `operation`
- `entity` (reorder metrics: `tile`; `category` / `image` are historical, and unknown values are coerced to `other`)
- `state` (reorder client-operation lifecycle states; bounded, coerced server-side)
- `job_type`
- `mode`
- `reason`
- `backup_type`
- `restore_type`
- `purpose`
- `step`
- `user_role`

Prohibited in Prometheus labels:

- `user_id`
- `user_email`
- `session_id`
- `request_id`
- `trace_id`
- `image_id`
- `category_id`
- `client_ip`
- `raw_path`
- `raw_url`
- `tile_coordinate`
- `zoom_level`
- `filename`
- `exception_message`
- `error_message`
- `user_agent`

High-cardinality values belong in traces or structured logs. If a proposed
metric dimension is not on the allowlist, treat it as disallowed until this
document is intentionally updated.

## Component build identity (#2035)

`/api/metrics` publishes `hriv_build_info{component,version,commit_sha}=1`
for backend, worker, backup, frontend and synthetic. `version` and `commit_sha`
are allowed only on this build-identity gauge, not as general metric dimensions.
For frontend, optional `FRONTEND_VERSION_URL` reads the running frontend's
`/version` JSON (`frontend`) and `X-HRIV-Commit-SHA` response header. The header
must be 40 lowercase hexadecimal characters; the metric uses its first seven.
The fetch has a one-second timeout and ignores environment proxy settings.
Unset/unreachable URLs or invalid metadata fall back to the existing component
version/commit resolvers, whose missing identity is `unknown`.

Synthetic results may send the same header on `POST /api/telemetry/synthetic-result`.
It is an optional request header, not an authentication credential; malformed
values fail validation (422). A supplied header overrides the submitted payload's
`commit_sha`; the latest accepted result supplies the metric's seven-character
commit, with the configured synthetic commit/tag fallback for older results.
See [synthetic monitoring](synthetic-monitoring.md).

## Canonical Event Names

Event names use dot-separated verbs and remain stable once published.

Implemented frontend-ingestion events:

- `annotation.created`
- `annotation.deleted`
- `application.session_heartbeat`
- `application.session_started`
- `auth.login_succeeded`
- `auth.logout_selected`
- `category.created`
- `feedback.report_issue_opened`
- `feedback.report_issue_submitted`
- `frontend.error`
- `frontend.performance`
- `image.share_selected`
- `image.upload.completed`
- `image.view.started`
- `image.view.ready`
- `image.view.ended`
- `image.view.failed`
- `navigation.page_changed`
- `reorder.operation`
- `ui.toolbar_action`

Reserved names for follow-on observability issues:

- `auth.login_failed`
- `navigation.category_viewed`
- `backup.completed`
- `backup.failed`
- `restore.completed`
- `restore.failed`

New events must not introduce alternate spellings or separator styles.

## Backend lifecycle events

Backend-only structured-log events emitted by routers and processing:

- `image.upload.processed` — a `SourceImage` finished tiling and the `Image`
  record was saved.
- `image.deleted` — one or more `Image` records were deleted.
- `category.deleted` — a `Category` was deleted.

These logs include `user.id`, `user.role`, `event.synthetic`, and (for deletion
endpoints) `event.client_synthetic`.

### Actor attribution in lifecycle logs

`SourceImage.uploaded_by` and `BulkImportJob.requested_by` are nullable FKs to
`users`. When `image.upload.processed` is emitted, the worker resolves the
uploader at processing time and adds `user.id`, `user.role`, and
`event.synthetic` (from `is_synthetic_user`). If the uploader is missing or has
been deleted, `user.id` and `user.role` are omitted and `event.synthetic` is
`false`.

`image.deleted` and `category.deleted` also derive `event.synthetic` from the
calling user. `image.deleted` accepts the `X-Client-Synthetic` header and stores
it as `event.client_synthetic`; it never overrides the server-authoritative
`event.synthetic`.

## Frontend Event Envelope

The browser payload schema is versioned by `schema_version`. The backend
enriches accepted events into a structured-log envelope for Loki.

| Concept                  | Browser field                          | Structured log field                            | Notes                                                                                                                                                                                                                                                                                                                                       |
| ------------------------ | -------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Event name               | `event`                                | `event.name`                                    | Required, dotted, allowlisted                                                                                                                                                                                                                                                                                                               |
| Event version            | `schema_version`                       | `schema.version`                                | Omitted means current version; unsupported explicit versions are rejected                                                                                                                                                                                                                                                                   |
| Outcome                  | `outcome`                              | `event.outcome`                                 | Defaults to `unknown`                                                                                                                                                                                                                                                                                                                       |
| Duration                 | `duration_ms`                          | `event.duration_ms`                             | Milliseconds                                                                                                                                                                                                                                                                                                                                |
| Action                   | `action`                               | `event.action`                                  | Low-cardinality only                                                                                                                                                                                                                                                                                                                        |
| Page                     | `page`                                 | `event.page`                                    | Low-cardinality only                                                                                                                                                                                                                                                                                                                        |
| Error code/category      | `error`                                | `error.type`                                    | Never free-text exception bodies                                                                                                                                                                                                                                                                                                            |
| Diagnostic message       | `error_message`                        | `error.message`                                 | Sanitized single line; URL/path/query tokens → `[url]`, except allowlisted DZI assignments (`TileSize`, `Overlap`, `Format`, `Width`, `Height` with a ≤16-char alphanumeric value); all other `key=value` tokens → `[url]`; ≤256 chars; `frontend.error` and `image.view.failed` only; never a metric label or dashboard group-by dimension |
| Session id               | Header `X-Session-ID`                  | `browser.tab.session_id`                        | Stable per browser tab                                                                                                                                                                                                                                                                                                                      |
| Request correlation      | Request `traceparent` / `X-Request-ID` | `trace.parent`, request logs carry `request_id` | Used for Loki and Tempo drill-down                                                                                                                                                                                                                                                                                                          |
| User identity            | not emitted by browser                 | `user.id`, `user.role`                          | Derived from the authenticated backend user                                                                                                                                                                                                                                                                                                 |
| Synthetic classification | `synthetic` hint                       | `event.synthetic`                               | Server-authoritative from user metadata                                                                                                                                                                                                                                                                                                     |
| Client synthetic         | Header `X-Client-Synthetic`            | `event.client_synthetic`                        | `true`/`false`; recorded but does **not** override `event.synthetic`                                                                                                                                                                                                                                                                        |
| Route                    | not emitted by browser                 | request logs carry `route`                      | Aggregate on normalized routes only                                                                                                                                                                                                                                                                                                         |
| Service version          | not emitted by browser                 | resource `service.version`                      | Derived from runtime config                                                                                                                                                                                                                                                                                                                 |
| Environment              | not emitted by browser                 | resource `deployment.environment.name`          | Derived from runtime config                                                                                                                                                                                                                                                                                                                 |
| Browser / OS / device    | bounded fields                         | `client.*` fields                               | Re-bounded server-side                                                                                                                                                                                                                                                                                                                      |
| Domain ids               | `image_id`, `category_id`              | `image.id`, `category.id`                       | Structured logs only, never metric labels                                                                                                                                                                                                                                                                                                   |

Reserved envelope concepts for later event families include `timestamp`,
`trace_id`, `value`, `unit`, and `error_code`. When those are implemented they
must extend this contract additively and bump the schema version if the wire
shape changes incompatibly.

## Route Normalization

Use normalized routes for every aggregate query or metric label. Raw request
paths remain diagnostic-only.

Rules:

- Prefer the framework route template when available, for example
  `/api/images/{image_id}/replace`.
- Mounted static tile requests normalize to the actual DZI artifacts HRIV
  serves, such as `/api/tiles/{image_id}/image.dzi`,
  `/api/tiles/{image_id}/thumbnail.{format}`, and
  `/api/tiles/{image_id}/image_files/{level}/{col}_{row}.{format}`.
- If no template is available, replace numeric or UUID-like path segments with
  `{id}` before using the route in logs, labels, or dashboards.
- Keep raw `path` only in restricted request logs for request-by-request
  debugging.
- Set `http.route` on spans and emit `route` on request logs.

Examples:

| Raw path                                                             | Normalized route                                                 |
| -------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `/api/images/42/replace`                                             | `/api/images/{image_id}/replace`                                 |
| `/api/admin/tasks/123e4567-e89b-12d3-a456-426614174000/artifacts/42` | `/api/admin/tasks/{id}/artifacts/{id}`                           |
| `/api/tiles/123/image.dzi`                                           | `/api/tiles/{image_id}/image.dzi`                                |
| `/api/tiles/123/image_files/4/2_2.jpeg`                              | `/api/tiles/{image_id}/image_files/{level}/{col}_{row}.{format}` |

## Tile Delivery Metrics

Tile delivery must be measured separately from general API traffic because a
student-visible incident can be isolated to DZI manifests or image tile fetches
while the rest of the backend appears healthy.

Authoritative source:

- Emit tile-delivery metrics once, in the backend ASGI audit middleware, after
  the response completes. Do not add a second counter in the static-file mount,
  tile-generation worker, or dashboard query layer.

Metric contract:

- `hriv.tile.requests`: counter for all tile responses.
- `hriv.tile.errors`: counter for tile responses with `http.status_code >= 400`.
- `hriv.tile.response.duration`: histogram in seconds.
- `hriv.tile.response.size`: histogram in bytes.

Required dimensions:

- `http.method`
- `http.route`
- `http.status_code`
- `status_class`
- `outcome`

Rules:

- Use normalized tile routes such as `/api/tiles/{image_id}/image.dzi`,
  `/api/tiles/{image_id}/thumbnail.{format}`, and
  `/api/tiles/{image_id}/image_files/{level}/{col}_{row}.{format}`.
- Emit tile metrics only for those known artifact routes. Unexpected paths under
  the static tile mount should remain visible in request logs but must not
  create new metric label values.
- Distinguish missing content (`404`) from access-control denials (`401`/`403`)
  and server failures (`5xx`) through `http.status_code`, `status_class`, and
  the bounded `outcome` attribute.
- Never use raw paths, image ids, tile coordinates, or zoom levels as metric
  labels.
- Count response bytes from streamed ASGI body chunks; do not buffer the body
  solely for observability.

## Task Queue Metrics

The task queue gauges are read from arq's queue sorted set. arq retains a job
there until it finishes, so `hriv_task_queue_depth` measures the number of
queued **or actively executing** jobs, not only workers waiting for a slot.
Likewise, `hriv_task_queue_oldest_pending_age_seconds` measures the age of the
oldest queued-or-executing job, not pure queue latency. Do not use either
gauge as a backlog-only alert without accounting for actively running work.
`hriv_task_queue_worker_up` is the boolean liveness signal for the dedicated
worker: it is `1` when arq's health key exists, `0` when the key is absent, and
`NaN` only when Redis itself cannot be queried. The heartbeat-age gauge remains
diagnostic detail rather than the worker-down alert signal.
In local execution mode, a missing dedicated-worker heartbeat is expected and
does not make the queue health endpoint degraded; use the worker liveness signal
for required-mode deployments.

## Browse Tree Cache Metrics

`GET /api/categories/tree` short-circuits to `304` when the client's ETag
matches the current browse revision (`docs/browse-state.md`). The endpoint
emits two OTel meter series so the saved work is measurable (issue #1100):

- `hriv.browse_tree.requests` — counter, attribute `outcome` ∈
  `full` | `not_modified`. `not_modified` marks a 304 short-circuit; `full`
  counts only completed builds (build failures surface via `http.request`
  5xx, keeping the two series consistent).
- `hriv.browse_tree.build.duration` — histogram (seconds) recorded only for
  full builds; multiplying `not_modified` volume by its mean approximates the
  backend work the short-circuit avoids.

`outcome` is the only label (bounded, on the allowlist). Revisions, viewer
hashes, and request IDs stay in logs/traces. Client-side, the equivalent
poll-outcome counters are dev-mode only (`window.__hrivBrowseStats`,
`docs/drag-and-drop.md` → Instrumentation) — they are not telemetry events.

`GET /api/collections` short-circuits on the same revision (#1619) and emits
the equivalent pair:

- `hriv.collections_list.requests` — counter, `outcome` ∈
  `full` | `not_modified`.
- `hriv.collections_list.build.duration` — histogram (seconds), recorded
  only on the non-short-circuited path.

`outcome` remains the only label.

## Tile Rebuild Metrics

The durable parallel tile-rebuild scheduler (issue #1189) emits the
`hriv.tile_rebuild.*` instrument contract from `tile_rebuild_metrics.py`.
Counters and histograms are recorded in whichever process runs the code path —
the arq worker for pump and child execution, the API for creation and
cancellation — and exported via OTLP. Durable-state gauges are rendered at
`/api/metrics` from PostgreSQL so worker-side execution is visible on the API
pod's scrape endpoint.

OTel instruments:

- `hriv.tile_rebuild.item.duration` — histogram (seconds), execution
  reservation to terminal outcome.
- `hriv.tile_rebuild.item.queue_wait` — histogram (seconds), claim commit
  (`job_items.metadata.claimed_at`) to execution reservation.
- `hriv.tile_rebuild.supervisor.duration` — histogram (seconds), supervisor
  start to terminal status.
- `hriv.tile_rebuild.cancellation.latency` — histogram (seconds),
  `jobs.metadata.cancel_requested_at` to `cancelled` status.
- `hriv.tile_rebuild.items.completed` — counter; `outcome` ∈ `completed` |
  `skipped` | `failed` | `cancelled`.
- `hriv.tile_rebuild.item.retries` — counter; `reason` ∈ `transient` |
  `lease_expired` | `dispatch` | `manual`.
- `hriv.tile_rebuild.item.timeouts` — counter; failures whose exception chain
  contains a timeout.
- `hriv.tile_rebuild.lease.reclaims` — counter; `state` ∈ `claimed` |
  `started`.
- `hriv.tile_rebuild.pump.runs` — counter; `outcome` ∈ `dispatched` | `idle` |
  `locked` | `failed`.
- `hriv.tile_rebuild.enqueue.failures` — counter; `reason` ∈
  `queue_unavailable` | `submission_error`.
- `hriv.tile_rebuild.duplicate_deliveries` — counter; deliveries that found
  their claim already superseded.

`/api/metrics` gauges (PostgreSQL-derived, `NaN` on read failure):

- `hriv_tile_rebuild_jobs_active` — active supervisors.
- `hriv_tile_rebuild_active_children` — executing items (`running` with a
  stamped `started_at`) under active supervisors; the effective parallelism
  gauge.
- `hriv_tile_rebuild_queued_items` — items under active supervisors that are
  queued or claimed but not yet delivered (`running` with `started_at`
  still NULL).

Structured-log events (`rebuild.*`): `rebuild.job_created`,
`rebuild.job_terminal`, `rebuild.cancel_requested`,
`rebuild.items_bulk_cancelled`, `rebuild.retry_requested`,
`rebuild.item_reserved`, `rebuild.item_terminal`, `rebuild.leases_reclaimed`,
`rebuild.duplicate_delivery`.

Rules:

- Metric labels carry only the bounded `outcome`/`reason`/`state` values
  above. Job IDs, item IDs, source-image IDs, and filenames belong in
  `rebuild.*` log events and span attributes — never in metric labels.
- Throughput (images/hour) and per-item percentiles are derived dashboard
  values from `hriv.tile_rebuild.items.completed` and
  `hriv.tile_rebuild.item.duration`, not dedicated instruments.
- Terminal metrics and durable state-transition events are emitted only after
  the owning transaction commits. Hooks scoped to HRIV's required `AppSession`
  emit callbacks only on the outer commit, discard all callbacks on an outer
  rollback, and remove only savepoint-scoped callbacks on a nested rollback;
  rebuild helpers reject independent plain `AsyncSession` factories.

## Database Pool Metrics

Each backend pod owns one SQLAlchemy `QueuePool` behind `database.get_engine()`
— the API Deployment (`api.db.*` chart values) and the arq worker Deployment
(`redis.worker.db.*`) are independent pools. `db_pool_metrics.py` (issue #1072)
exposes both through OpenTelemetry observable gauges exported via OTLP, so the
`service_name` resource label (`hriv-backend` vs `hriv-backend-worker`)
distinguishes them.

OTel instruments (no metric labels beyond resource attributes):

- `hriv.db.pool.size` — configured `pool_size` capacity.
- `hriv.db.pool.checked_out` — connections currently lent out.
- `hriv.db.pool.overflow` — raw live `QueuePool` overflow counter
  (`open_connections − pool_size`): positive counts connections open beyond
  `pool_size`; negative means fewer than `pool_size` connections exist yet.
  Note `size + overflow` equals _currently open_ connections, not the ceiling —
  use `max_overflow` for the ceiling.
- `hriv.db.pool.checked_in` — idle connections held by the pool.
- `hriv.db.pool.max_overflow` — _configured_ `max_overflow`
  (`settings.db_max_overflow`), a static ceiling component. The real per-pod
  connection ceiling is `size + max_overflow`; saturation is `checked_out`
  approaching that sum.

In Prometheus these remote-write as `hriv_db_pool_size`,
`hriv_db_pool_checked_out`, `hriv_db_pool_overflow`, `hriv_db_pool_checked_in`,
and `hriv_db_pool_max_overflow`.

`/api/metrics` also renders the same `hriv_db_pool_*` names as scrape-time
gauges — cheap redundancy for the API pod's own pool when the OTLP collector
path is down. The worker Deployment does not serve the scrape endpoint, so
those series carry no component label and never cover the worker pool. Gauges
report `NaN` until the pod's lazily created engine exists (first DB use) or if
pool introspection fails; the OTel observers simply emit nothing then.

There is deliberately no checkout-wait histogram: SQLAlchemy's `checkout` pool
event fires only _after_ the pool grants a connection, and no checkout-requested
hook precedes it, so queueing latency cannot be measured from pool events.
Pool exhaustion instead surfaces in logs and span errors as
`TimeoutError: QueuePool limit ... reached`.

## Privacy, Access, and Retention

Observability data serves two different uses and must be treated differently:

- Aggregate operational dashboards for broad operator visibility.
- Restricted investigation data in logs and traces for incident response.

Default privacy rules:

- Frontend telemetry never emits emails, access tokens, free-text feedback,
  share URLs, search text, or API payload bodies.
- Request logs may retain `client_ip`, `user_email`, and raw `path` for
  restricted operational diagnosis, but provisioned dashboards must not expose
  named-user or raw-path panels.
- Aggregate dashboards must prefer internal ids and bounded buckets over user
  names or free text.
- Synthetic traffic must be filtered using the server-authoritative synthetic
  flag, not browser-only hints.

Recommended retention:

| Signal                               | Recommendation                         | Notes                                               |
| ------------------------------------ | -------------------------------------- | --------------------------------------------------- |
| Metrics                              | 30 days minimum                        | Supports week-over-week operational comparisons     |
| Structured logs                      | 14 days minimum                        | Covers incident review and short operational audits |
| Traces                               | 7 days minimum                         | Enough for recent latency and dependency diagnosis  |
| Restricted named-user investigations | Shortest retention permitted by policy | Prefer ad-hoc queries over provisioned dashboards   |

These are repository-level recommendations. The Flux observability stack and
institutional policy remain the source of truth for actual retention settings
and access controls.

## Dashboard Authoring Rules

When adding or updating Grafana content:

- Use `service_name` consistently for service filtering.
- Aggregate HTTP activity by normalized `route`, not raw `path`.
- Exclude synthetic traffic with the server-marked synthetic fields.
- Keep named-user panels out of provisioned shared dashboards.
- Use datasource UIDs or variables rather than environment-specific URLs.
- Treat request logs, traces, and metrics as complementary signals rather than
  duplicating high-cardinality data into Prometheus.

## Contract Verification

Minimum validation for contract changes:

- Backend route-normalization and telemetry-schema tests:
  `cd backend && poetry run pytest tests/test_middleware.py tests/test_telemetry.py`
- Frontend event-contract tests:
  `cd frontend && npm test -- observability.test.ts`
- Manual cardinality review for new metrics or log fields:
  confirm proposed labels do not include ids, emails, raw URLs, user agents, or
  other open-ended values.

## Span Error Semantics

### Rule: only 5xx and non-HTTP exceptions are span errors

A span's `StatusCode` is set to `ERROR` **only** when:

1. The exception is **not** an `HTTPException`, OR
2. The exception is an `HTTPException` with `status_code >= 500`

4xx `HTTPException`s (400 Bad Request, 404 Not Found, 409 Conflict, 422
Unprocessable Entity, etc.) are **expected application behaviour** — they
represent client errors, not server failures. Recording them as span errors
would inflate error-rate metrics and make real 5xx incidents harder to spot.

### Implementation

The shared helper in `backend/app/tracing.py`:

```python
from fastapi import HTTPException
from opentelemetry.trace import Span, StatusCode


def record_exception_if_server_error(span: Span, exc: Exception) -> None:
    if isinstance(exc, HTTPException) and exc.status_code < 500:
        return
    span.record_exception(exc)
    span.set_status(StatusCode.ERROR, str(exc))
```

### Where to use it

| Context                                                   | Pattern                                                                          | Rationale                                                                                                                                                 |
| --------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Endpoint handlers** (FastAPI route functions)           | `record_exception_if_server_error(span, exc)`                                    | May raise 4xx `HTTPException`s that should not be errors                                                                                                  |
| **Background tasks** (`_process_bulk_import`, arq worker) | `span.record_exception(exc)` + `span.set_status(StatusCode.ERROR, ...)` directly | These only encounter internal processing exceptions (RuntimeError, OSError, SQLAlchemy errors) — never `HTTPException`s — so the 4xx filter adds no value |
| **OIDC / auth flows**                                     | Direct `span.set_status(StatusCode.ERROR, ...)` with error-code attributes       | Auth failures need distinct error codes for diagnosis (see below)                                                                                         |

## Span Attributes

### Naming conventions

Attributes use a dot-separated namespace:

```
<domain>.<field>
```

Examples: `bulk_import.category_id`, `image.id`, `source_image.file_size`,
`oidc.error_code`, `oidc.user_id`.

### Sentinel values

When an attribute's natural value is `None`/null (which OTel span attributes
do not support), use a descriptive string sentinel rather than a numeric zero:

```python
# Good — unambiguous in dashboards
span.set_attribute("bulk_import.category_id", category_id if category_id is not None else "none")

# Bad — 0 could be confused with a real ID
span.set_attribute("bulk_import.category_id", category_id or 0)
```

### OIDC error codes

OIDC spans use structured error codes (module-level constants prefixed with
`_OIDC_ERR_`) to distinguish failure modes without parsing exception messages:

```python
span.set_attribute("oidc.error_code", _OIDC_ERR_PROVIDER_UNREACHABLE)
span.set_status(StatusCode.ERROR, str(exc))
```

## Querying 4xx in Dashboards

4xx responses are **not** lost — they are still captured by the FastAPI
auto-instrumentation as the `http.response.status_code` span attribute on the
root HTTP span. To query them:

### TraceQL (Tempo)

```traceql
# All 4xx responses
{ span.http.response.status_code >= 400 && span.http.response.status_code < 500 }

# Specific: 409 Conflicts (OCC contention)
{ span.http.response.status_code = 409 }

# Only real server errors
{ status = error }
```

### Grafana dashboard panels

| Panel                 | Query approach                                                                                                    |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| **Server Error Rate** | `rate(traces_spanmetrics_calls_total{status_code="STATUS_CODE_ERROR"}[5m])` or TraceQL `{ status = error }` count |
| **Client Error Rate** | Filter on `http.response.status_code >= 400 && < 500`; this is informational, not alertable by default            |
| **OCC Contention**    | Count of `{ span.http.response.status_code = 409 }` — useful for detecting hot categories/images                  |
| **Auth Failures**     | Filter on `{ span.oidc.error_code != "" }`                                                                        |

The Data and Recovery dashboard's image-processing panels require the backend
and worker OTel metrics exporter. Set
`observability.openTelemetry.exporter.metrics=otlp` when enabling the OTel
collector; the chart default is `none` so deployments do not emit metrics
unless explicitly configured. When OpenTelemetry is enabled, both the API and
worker deployments pass `loggingAutoInstrumentation` to
`OTEL_PYTHON_LOGGING_AUTO_INSTRUMENTATION_ENABLED`, ensuring stdlib lifecycle
logs are bridged to the configured OTLP logs exporter.

Prometheus scrapes `/api/metrics` directly from the backend ClusterIP through
the ServiceMonitor. The frontend nginx configuration returns `404` for the
exact `/api/metrics` path so the unauthenticated scrape endpoint is not exposed
through the public application ingress.

Backup recovery metrics are split by `backup_type="database|filesystem"`.
Prometheus uses the latest versioned `BACKUP_STATE.json` result marker for
attempt/success state and a cached retained-archive classification pass for
archive counts and oldest/newest timestamps.

Published backup gauges:

- `hriv_backup_last_attempt_timestamp_seconds{backup_type}`
- `hriv_backup_last_success_timestamp_seconds{backup_type}`
- `hriv_backup_last_outcome{backup_type}`
- `hriv_backup_attempt_in_progress{backup_type}`
- `hriv_backup_last_duration_seconds{backup_type}`
- `hriv_backup_last_size_bytes{backup_type}`
- `hriv_backup_archives_retained{backup_type}`
- `hriv_backup_oldest_archive_timestamp_seconds{backup_type}`
- `hriv_backup_newest_archive_timestamp_seconds{backup_type}`

`hriv_backup_last_size_bytes` reports the latest successful size rather than
the latest attempt's size, so a failed or interrupted attempt does not erase a
previous success from the dashboard. In production mode the database component
has no payload of its own — CNPG owns the database backup and the published
archive is bound to that recovery point — so the database series reports the
shared recovery archive's payload size. For markers written before that size
was recorded, the exporter uses the filesystem success size only when both
components have the same completion time and the database success is CNPG-bound.
The retained success fields provide this evidence independently of the latest
attempt's top-level mode. Retained-archive classification counts CNPG-bound (format-2,
`capture_boundary_lsn`) archives toward both `database` and `filesystem` even
though they contain no `db.sql` member.

`hriv_backup_archive_listing_last_refresh_timestamp_seconds` records when the
retained-archive classification cache was last refreshed successfully, and
`hriv_backup_archive_listing_last_outcome` distinguishes success, failure, and
not-configured states. Archive listing failures must not be rendered as zero
retained archives.

The Azure fetches behind the backup section can take several seconds when the
caches expire together, so the scrape path bounds and de-duplicates them:
`render_metrics` waits at most `_BACKUP_RENDER_TIMEOUT_SECONDS` (5s) for the
backup renderer before serving the last rendered payload (or omitting the
backup section before the first render completes), and a single-flight gate
inside `render_backup_metrics` keeps at most one refresh in flight — renders
arriving during a refresh return the last payload instead of queueing behind
Azure calls. The abandoned render keeps running to completion and repopulates
the payload cache, so a slow storage window costs at most stale gauges rather
than a timed-out scrape. Retained-archive manifests are classified
concurrently (bounded worker pool) to keep the refresh itself short, and the
prefix scan only classifies archives stored directly under the environment's
backup prefix — archives under nested sub-prefixes (for example
`stable/<cluster>/`) belong to other environments and are ignored.

`hriv_backup_last_outcome` reads `-1` ("unknown") while an attempt is in flight
because the attempt state records `success` only at completion; the same `-1`
covers a run that crashed before writing its outcome. Consumers must therefore
not treat `-1` as failure. `hriv_backup_attempt_in_progress` disambiguates: it
is `1` whenever an attempt has `started_at` but no recorded outcome, which
covers both a healthy in-flight run and an interrupted attempt, and `NaN` when
the attempt state itself cannot be read so that "unknown" is never rendered as
idle. Alerting should
fire on `last_outcome == 0` for recorded failures and on
`attempt_in_progress == 1` persisting beyond the maximum expected backup
duration for interrupted runs.

Backup freshness is measured from the time a snapshot became restorable, not
from the time its run started: `LAST_SUCCESS.json` carries `completed_at`
alongside the snapshot-naming `created_at`, and `backup status` and the
marker-derived backend fallback both prefer `completed_at`, using `created_at`
only for markers written before that field existed. Reported age therefore drops
by roughly one backup duration compared with earlier releases;
`BACKUP_STALE_HOURS` is unchanged at `26`.

Concurrent backup runs merge into the shared marker files rather than
overwriting them, keyed on completion time then start time then run id, so a
slower or older run cannot regress the published attempt state and a
late-finishing failure cannot erase a newer success. See
[`backup/README.md`](../backup/README.md) for the merge and locking rules.

For compatibility, `hriv_backup_age_seconds` remains the worst-case age across
the database and filesystem last-success timestamps. It is `+Inf` when backup
access is configured but either backup type lacks a valid successful timestamp.
This keeps the age gauge in its red threshold state instead of presenting a
missing or malformed backup as fresh.

### Alerting recommendations

| Alert                   | Condition                                                      | Severity                                                                  |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------- |
| High 5xx rate           | Span error rate > 1% over 5 min                                | Critical                                                                  |
| Sustained 409 spike     | 409 count > 50/min for 10 min                                  | Warning (OCC contention — possible UI bug or concurrent batch operations) |
| OIDC provider down      | `oidc.error_code = PROVIDER_UNREACHABLE` > 0 for 2 min         | Critical                                                                  |
| Background task failure | Span error in `_process_bulk_import` or `process_source_image` | Warning                                                                   |

## Frontend Telemetry Ingestion

Frontend usage events (session start, logout intent, image viewer lifecycle,
share/report-issue actions, bounded frontend errors, page navigation, and a
small browser-performance set) are **not** sent directly to the OpenTelemetry
collector. Instead, the browser batches them and POSTs them to the
authenticated backend endpoint:

```
POST /api/telemetry/events
Authorization: Bearer <JWT>
X-Session-ID: <tab-session-id>
Content-Type: application/json

{"events": [{"event": "image.view.ready", "outcome": "success", "schema_version": 2, "event_version": 1, ...}]}
```

The endpoint validates each event name against an allowlist and emits a
structured log that the OTel logging handler forwards to the collector. This
keeps structured event ingestion behind application authentication and lets the
backend enforce schema validation and payload-size limits.

**Versioning.** Every event carries a `schema_version` (currently `2`) and an
`event_version` (currently `1`), emitted in logs as `schema.version` and
`event.version`. `schema_version` describes the top-level payload envelope;
`event_version` describes the event-specific field contract. Bump
`TELEMETRY_SCHEMA_VERSION` (frontend `observability.ts` and backend
`routers/telemetry.py` in lockstep) whenever the payload shape changes so log
parsers and dashboards can branch on the version rather than silently
misreading older records.

**Per-tab session id.** `X-Session-ID` is persisted in `sessionStorage`
(`hriv.session_id`), so it stays stable across in-tab reloads and SPA remounts
while remaining distinct per browser tab — giving a durable notion of a
"session" for usage analytics without any server-side session store.

**Rate limiting.** The endpoint enforces **two** shared-Redis sliding-window
budgets over the same window (`rate_limit_telemetry_window`, default 60 s):

- a **per-tab** budget keyed by authenticated user **plus a digest of the
  per-tab `X-Session-ID`** (`rate_limit_telemetry_max`, default 60 req/window),
  falling back to a user-only key when the header is absent; and
- a higher **per-user aggregate** budget keyed by user id alone
  (`rate_limit_telemetry_user_max`, default 600 req/window).

HRIV intentionally supports many students sharing a single account, so keying by
user id alone would let independent tabs collectively exhaust one budget and
throttle each other; the per-tab key gives each tab its own budget. The digest
bounds the key length and hides the raw session id (it does not reduce the
number of distinct keys). The per-user aggregate cap ensures a client that
**rotates `X-Session-ID`** on every request cannot mint unlimited per-tab
budgets and flood the log pipeline, while legitimately shared accounts keep
generous headroom. The per-tab budget is checked **first** and short-circuits:
if a tab is over its own budget it gets `429` immediately and the shared
per-user aggregate is **not** checked or incremented, so one throttled tab
hammering retries cannot exhaust the shared-account cap for everyone else. The
aggregate is only consulted for requests that pass their per-tab budget.
Exceeding either returns `429 Too Many Requests` with a `Retry-After` header.
Consistent with the login limiter, the limiter is **fail-open**: if Redis is
unavailable the request is allowed rather than rejected.

Browser trace spans are a separate signal and are exported directly to the
OTLP/HTTP gateway configured by the frontend chart's
`observability.browserTraceEndpoint`. The chart injects it at container startup
through `/runtime-config.js`, allowing Flux environment values to configure an
existing image digest without rebuilding it. Its default is empty, which
intentionally disables browser trace export in production; local development
continues to use `http://localhost:4318`. Because this endpoint accepts browser
traffic, the gateway must enforce CORS, request-size limits, and rate limits,
and downstream systems must not trust browser-supplied identity attributes.
Structured usage events never use this direct path.

### Frontend event contract

Approved event names:

- `annotation.created`
- `annotation.deleted`
- `application.session_heartbeat`
- `application.session_started`
- `auth.login_succeeded`
- `auth.logout_selected`
- `category.created`
- `feedback.report_issue_opened`
- `feedback.report_issue_submitted`
- `frontend.error`
- `frontend.performance`
- `image.share_selected`
- `image.upload.completed`
- `image.view.started`
- `image.view.ready`
- `image.view.ended`
- `image.view.failed`
- `navigation.page_changed`
- `ui.toolbar_action`

Common fields:

- `event_version`
- `outcome`
- `duration_ms`
- `action`
- `page`
- `image_id`
- `category_id`
- `request_id`
- `trace_id`
- bounded client environment fields:
  `browser_family`, `browser_major`, `os_family`, `device_class`,
  `viewport_bucket`, `touch_capable`

Additional frontend-error fields:

- `error`
- `error_code`
- `error_message` — sanitized diagnostic message; also accepted on
  `image.view.failed`

Allowed `error_code` values:

- `api_http_4xx`
- `api_http_5xx`
- `api_network_error`
- `image_viewer_init_failed`
- `image_viewer_open_failed`
- `react_render_error`
- `unhandled_promise_rejection`
- `window_runtime_error`

Additional frontend-performance fields:

- `value`
- `unit`

Additional upload fields (`image.upload.completed`):

- `upload_mode` — bounded to `single` / `bulk` (logged as `upload.mode`)
- `file_type` — bounded to
  `jpg`/`jpeg`/`png`/`gif`/`webp`/`tif`/`tiff`/`svs`/`zip`/`mixed`/`other`
  (logged as `file.type`); `mixed` means a multi-file batch with more than one
  extension. `value` carries the file count.

Event-specific `action` semantics:

- `ui.toolbar_action` — `action` is the bounded toolbar button identifier
  (`clear_overlays`, `selection_mode_on`/`off`, `overlays_lock`/`overlays_unlock`,
  `canvas_edit_on`/`off`, `home`, `full_screen`).
- `annotation.created` / `annotation.deleted` — `action` is the bounded
  annotation type (`rect`, `circle`, `arrow`, `text`, `link`, or `mixed` for
  multi-object operations); `value` carries the object count.
- `application.session_heartbeat` — emitted every 5 minutes while the tab is
  visible and authenticated; dashboards approximate active session time per
  role from heartbeat counts.
- `image.view.ended` — emitted when the viewer unmounts; `duration_ms` is the
  image dwell time.

`frontend.performance` uses `action` as the metric name. Approved metrics are:

- `application_load`
- `lcp`
- `inp`
- `cls`
- `image_ready`

`unit` is bounded to:

- `ms`
- `score`

Privacy rules for frontend telemetry:

- Never include free-text report-issue descriptions.
- Never include full URLs or search-query values in events.
- Never include image names, category labels, email addresses, or access
  tokens. (The _client_ must not send these; the backend resolves image names
  and category labels itself from the event's numeric ids — see the
  server-authoritative `image.name` / `category.label` enrichment below.)
- `error_message` carries only the sanitized viewer/library diagnostic
  (OpenSeadragon `open-failed` message today); the client and backend both
  redact URL/path/query tokens and cap length. Allowlisted DZI attribute
  assignments (`TileSize`, `Overlap`, `Format`, `Width`, `Height` with a
  ≤16-character alphanumeric value) are kept; every other `key=value` token is
  redacted. It lives in structured logs only.
- Preserve `request_id` only when the backend already generated it.
- Browser and device fields must stay inside the documented bounded sets.

When `VITE_API_URL` is set (production and staging), the frontend posts to
`${VITE_API_URL}/api/telemetry/events`. In local development, when `VITE_API_URL`
is unset, the frontend falls back to the same-origin relative path
`/api/telemetry/events` so the Vite dev proxy forwards events to the backend.

### Allowed event names

- `annotation.created`
- `annotation.deleted`
- `application.session_heartbeat`
- `application.session_started`
- `auth.login_succeeded`
- `auth.logout_selected`
- `category.created`
- `feedback.report_issue_opened`
- `feedback.report_issue_submitted`
- `frontend.error`
- `frontend.performance`
- `image.share_selected`
- `image.upload.completed`
- `image.view.started`
- `image.view.ready`
- `image.view.ended`
- `image.view.failed`
- `navigation.page_changed`
- `ui.toolbar_action`

### Event fields

| Field              | Type                                  | Purpose                                                                                  |
| ------------------ | ------------------------------------- | ---------------------------------------------------------------------------------------- |
| `event`            | string (required)                     | One of the allowed event names above                                                     |
| `schema_version`   | integer                               | Event payload version (logged as `schema.version`)                                       |
| `event_version`    | integer                               | Event-specific contract version (logged as `event.version`)                              |
| `outcome`          | `"success"`, `"failure"`, `"unknown"` | Result of the operation                                                                  |
| `duration_ms`      | number                                | End-to-end duration in milliseconds, when meaningful                                     |
| `action`           | string                                | Low-cardinality action label (e.g. `view`, `navigate`)                                   |
| `page`             | string                                | Low-cardinality page identifier for navigation events                                    |
| `from_page`        | bounded string                        | Previous page for navigation transitions (bounded to page names)                         |
| `direction`        | bounded string                        | `down`/`up`/`jump` for `navigate_category` transitions                                   |
| `guide_doc`        | bounded string                        | Guide page slug for `navigate_guide_doc` hits (kebab-case only)                          |
| `admin_tab`        | bounded string                        | Admin tab for `navigate_admin_tab` hits (`backups`)                                      |
| `error`            | string                                | High-level error category, never free-text or PII                                        |
| `error_code`       | bounded string                        | Stable error code for `frontend.error` events                                            |
| `error_message`    | string                                | Sanitized diagnostic for `frontend.error` and `image.view.failed` (structured logs only) |
| `synthetic`        | boolean                               | Client hint only; server metadata is authoritative (see below)                           |
| `image_id`         | integer                               | Structured domain id for image events (never a Prometheus label)                         |
| `category_id`      | integer                               | Structured domain id for category context (never a label)                                |
| `from_category_id` | integer                               | Previous category id for `navigate_category` transitions                                 |
| `request_id`       | string                                | Backend request identifier when already generated server-side                            |
| `trace_id`         | string                                | Active trace identifier when available                                                   |
| `value`            | number                                | Numeric value for `frontend.performance` events                                          |
| `unit`             | bounded string                        | Unit for `value` (`ms` or `score`)                                                       |
| `upload_mode`      | bounded string                        | `single`/`bulk` for `image.upload.completed`                                             |
| `file_type`        | bounded string                        | Bounded upload file-type bucket (see above)                                              |
| `browser_family`   | bounded string                        | `chrome`/`firefox`/`safari`/`edge`/`opera`/`samsung`/`other`                             |
| `browser_major`    | string                                | Major browser version only (e.g. `128`)                                                  |
| `os_family`        | bounded string                        | `windows`/`macos`/`ios`/`android`/`linux`/`chromeos`/`other`                             |
| `device_class`     | bounded string                        | `desktop`/`mobile`/`tablet`/`other`                                                      |
| `viewport_bucket`  | bounded string                        | `xs`/`sm`/`md`/`lg`/`xl` (Material UI breakpoints)                                       |
| `touch_capable`    | boolean                               | Whether the device reports touch capability                                              |

Domain identifiers (`image_id`, `category_id`) are emitted only as **structured
event fields**, never as Prometheus metric labels, to keep metric cardinality
bounded. Client-environment fields are reduced to small enumerated buckets and
the backend **re-bounds** them against allowlists (coercing anything unknown to
`other`), so a client cannot inject high-cardinality or free-text values.

`page` fields reflect the **rendered** page after role gating: a deep link to a
page the user's role cannot open (e.g. a student on `?page=guide`) falls back
to the browse view, and telemetry reports `browse` so visits are not attributed
to content that was never shown.

Client-environment values are detected once per tab (on the first telemetry
event) and cached for the tab lifetime. In particular `viewport_bucket`
reflects the **session-initial** viewport; a mid-session browser resize is not
re-sampled. Treat these fields as "environment the session started in", not a
live measurement.

### Image lifecycle logs

The backend emits these authoritative structured-log events for operator-facing
image lifecycle panels. They are distinct from the browser's aggregate
`image.upload.completed` event, which records source-file submission before
asynchronous processing finishes.

| Event                    | Emitted when                                                                            | Fields                                                                                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `image.upload.processed` | A source image has successfully generated tiles and the final `Image` row has committed | `image.id`, `image.name`, `category.id`, `source_image.id`, `source_image.original_filename`, `event.duration_ms`, `user.id`, `user.role`, `event.synthetic` |
| `image.deleted`          | A single or bulk image deletion has committed                                           | `image.id`, `image.name`, `category.id`, `user.id`, `user.role`, `event.synthetic`, `event.client_synthetic`                                                 |

A bulk deletion emits one `image.deleted` record per image so dashboard tables
can identify every deleted item. These fields are structured logs for Loki
only; image identifiers and names must never become Prometheus labels. The
`image.upload.processed` event resolves the uploader when the event is emitted
so the recorded `user.id`, `user.role`, and `event.synthetic` reflect the user's
current state at processing completion.

### Backend enrichment

The endpoint enriches each event with:

- `schema.version` — the accepted event schema version
- `user.id` and `user.role` from the authenticated JWT
- `browser.tab.session_id` from the `X-Session-ID` header
- `event.synthetic` — **server-authoritative**: derived from the authenticated
  user's stored `metadata_.synthetic` flag. The client `synthetic` field can
  only ever _set_ this true (e.g. a real user running a manual synthetic
  journey); it can never clear a server-marked synthetic account. This lets
  reports reliably exclude synthetic-monitor traffic.
- `image.id` / `category.id` from the event's structured ids
- `image.name` / `category.label` — server-resolved display names for the
  event's structured ids, so dashboards can present human-readable names
  alongside the numeric ids (omitted when the id no longer resolves)
- `event.from_page` — bounded previous-page bucket for navigation transitions
- `category.from_id` / `category.from_label` — previous category (id and
  server-resolved label) for `navigate_category` transitions, powering the
  navigation-path panels on the usage dashboard
- `guide.doc` — bounded guide-page slug for `navigate_guide_doc` transitions,
  powering per-page hit counts on the usage dashboard
- `admin.tab` — bounded admin tab for `navigate_admin_tab` transitions
  (`backups`; `changelog` is still accepted for older clients), powering per-section hit counts on the usage
  dashboard
- `event.direction` — bounded navigation direction (`down`, `up`, or `jump`,
  derived client-side from the breadcrumb path change); the usage dashboard's
  Sankey funnel keeps only `down` edges so the flow stays acyclic
- `client.browser.family` / `client.browser.major` / `client.os.family` /
  `client.device.class` / `client.viewport.bucket` / `client.touch_capable` —
  bounded
  client-environment buckets
- `trace.parent` from the incoming `traceparent` header, if present

## Canonical Authentication Log Fields

Local password and OIDC login flows keep their existing per-flow event names
(`auth.login_success`, `auth.login_failed`, `oidc.login_success`,
`oidc.user_created`, …) but now **additively** emit a canonical `auth.*` field
set (see `backend/app/auth_events.py`) so a single Loki query can report on
logins across every flow:

| Field            | Meaning                                                 |
| ---------------- | ------------------------------------------------------- |
| `auth.method`    | `local` or `oidc`                                       |
| `auth.outcome`   | `success` or `failure`                                  |
| `auth.user_id`   | Internal (database) user id, when known                 |
| `auth.role`      | Internal role of the user, when known                   |
| `auth.synthetic` | `true` when the account is a synthetic monitor identity |

Because new OIDC users are logged with the same canonical fields as returning
users, login reports include first-time OIDC logins; filtering
`auth.synthetic != "true"` excludes synthetic-monitor logins.

## Usage Analytics Dashboard (`HRIV Usage and Experience`)

`HRIV Usage and Experience` is a Loki-backed, aggregate-only dashboard for
decision makers, provisioned from the external Grafana git-sync repository
(rather than this Helm chart). Panels cover active users, sessions,
successful/failed logins, successful image views, unique images, image-view
success rate, activity by role, image views vs failures, the bounded
client-environment distributions, and operator-facing processed-upload/deletion
image tables. Browser usage-event panels exclude synthetic traffic via the
server-marked `event_synthetic` / `auth_synthetic` flag. Processing and deletion
lifecycle panels do not require synthetic filtering because synthetic monitoring
only verifies student operations and does not upload or delete images.

**No named-user panels are provisioned.** Grafana dashboard provisioning is
broadly readable, so listing individual users on a provisioned dashboard would
expose per-person activity to everyone with dashboard access. Per-user
drill-down is intentionally left to ad-hoc, access-controlled log queries
(`user.id` / `auth.user_id` are present in the logs). If a safe, restricted
provisioning mechanism (a separate access-scoped Grafana folder or organization)
is later established, named-user panels can be added there.

> Field-name note: the queries assume OTLP→Loki ingestion, which sanitizes
> attribute dots to underscores (`event.name` → `event_name`,
> `client.browser.family` → `client_browser_family`, etc.). Adjust the label
> names / `component` template variable if your Loki label pipeline differs.

## Structured Logging vs Tracing

HRIV uses **both** structured logs and distributed traces. They serve different
purposes:

| Signal              | Tool                     | Best for                                                                                                |
| ------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------- |
| **Traces** (spans)  | OTel → Tempo             | Latency analysis, dependency mapping, error attribution across services                                 |
| **Structured logs** | `AuditMiddleware` → Loki | Audit trail (who did what), request correlation via `X-Request-ID`, session tracking via `X-Session-ID` |

The `X-Request-ID` header (generated by `AuditMiddleware`) can be used to
correlate a log entry with its corresponding trace if both are indexed by the
same value. The OTel trace ID is separate but can be joined in Grafana via
Tempo↔Loki correlation.

## Adding New Spans

When instrumenting a new operation:

1. Use the `tracer` from `opentelemetry.trace.get_tracer(__name__)`
2. Wrap the operation in `with tracer.start_as_current_span("operation.name"):`
3. Set relevant attributes immediately after opening the span
4. Use `record_exception_if_server_error(span, exc)` in endpoint handlers
5. Use direct `span.record_exception(exc)` in background tasks
6. Never set `StatusCode.ERROR` for expected 4xx client errors

```python
from opentelemetry import trace
from opentelemetry.trace import StatusCode
from app.tracing import record_exception_if_server_error

tracer = trace.get_tracer(__name__)

async def my_endpoint(...):
    with tracer.start_as_current_span("my_operation") as span:
        span.set_attribute("my_domain.entity_id", entity_id)
        try:
            result = await do_work()
            span.set_attribute("my_domain.result_count", len(result))
            return result
        except Exception as exc:
            record_exception_if_server_error(span, exc)
            raise
```

## Adding New Telemetry

Before adding a new metric, span attribute, log field, or frontend event:

1. Reuse an existing canonical service name, event name family, and route rule.
2. Check the metric-label allowlist before introducing any new dimension.
3. Keep identifiers, raw paths, and free text out of Prometheus labels.
4. Prefer backend enrichment over trusting browser-supplied identity or
   synthetic state.
5. Update this document if the contract changes, then add or extend targeted
   tests in `backend/tests/test_middleware.py`, `backend/tests/test_telemetry.py`,
   or `frontend/tests/observability.test.ts`.

## Object Counting Metrics

Ephemeral Redis-backed count jobs (#1661/#1669). OTel instruments are
recorded in whichever process runs the code path — the dedicated counting
worker for wait/run/objects/pixels and the API for enqueue/reject/cancel —
and exported via OTLP. Queue-state gauges render on `/api/metrics` from the
API's single atomic Redis read, mirroring the task-queue semantics.

### `hriv.count_jobs` counter

`{mode, outcome}`, plus `reason` on `failed` (the job error code:
`timeout`/`too_large`/`too_many_objects`/`no_tiles`/`internal`) and on
`rejected_*`/`queue_unavailable` outcomes (the API detail code).
`outcome` ∈ `enqueued`/`done`/`failed`/`cancelled`/`expired`/`rejected_too_large`/
`rejected_rate_limited`/`queue_unavailable`. `cancelled` counts only a
DELETE of a queued/running job; deleting a finished (done/failed) job is
a "clear" — logged as `count.cleared`, not counted.

`expired` counts a worker dequeue whose Redis job record has vanished, with
a matching `count.expired` event (`job_id`, `image_id`, `mode`). New enqueues
carry mode/image ID separately from the expiring record; older queued jobs
use bounded mode `unknown` and a null image ID. Redis deletion and TTL expiry
are indistinguishable here: a cancelled job that still reaches the worker
can also emit `expired`. This is an observation counter, not an exclusive
terminal-state ledger. Poll/DELETE of an unknown ID cannot distinguish TTL
expiry from an invented ID or a cancelled job, so they do not count expiry.

### `hriv.count.wait` histogram (s, `{mode}`)

Enqueue → worker start latency, derived from the `enqueued_at` epoch float
stored on the job record (`created_at` is only second-precision).

### `hriv.count.run` histogram (s, `{mode, step}`)

Per-step pipeline duration. `step` ∈ `plan` (size-driven level rule incl.
the probe stitch), `stitch`, `outline`, `objects` (objects_from_labels +
filters), `group`, `preview`, `serialise`, `total`.

`serialise` measures result JSON serialization and its Redis write in the
worker, including failed writes, with a `count.serialise` child span.
The existing `total` step remains pipeline-only; the completed event's
`duration_ms` includes the result write and `timings_ms.serialise` reports
that step separately. Instrument names and the `step` label are unchanged.

### `hriv.count.objects` / `hriv.count.pixels` histograms (`{mode}`)

Object count and processed stitched-pixel count per done job.

### `/api/metrics` counting gauges

Rendered lazily on first scrape. `hriv_count_worker_up` is `0` when the
state read succeeds but no worker heartbeat exists (no worker deployed or
worker down — the `HRIVCountingWorkerDown` alert relies on exactly this),
and `NaN` when the read itself fails (Redis unreachable, timeout, or a
command error):

- `hriv_count_queue_depth` — queued + executing arq count jobs (the
  arq sorted set holds executing jobs too, exactly as for the task queue)
- `hriv_count_queue_oldest_pending_age_seconds`
- `hriv_count_worker_up` — 1/0; NaN only when Redis can't be queried,
  mirroring `hriv_task_queue_worker_up`
- `hriv_count_worker_heartbeat_age_seconds`

### Tracing

Child spans `count.<step>` under the `count_objects_task` task span, with
attributes `count.mode`, `count.level`, `count.downsample`, `count.pixels`,
`count.objects`, `count.groups`, `count.outliner`. No image content or user
PII; `image.id`/`count.job_id` follow the existing span conventions.

### Lifecycle log timings

`count.started.wait_seconds` is enqueue-to-start latency, matching the wait
histogram. `count.cancelled.duration_ms` is the job's age since enqueue
(including queue wait), not just worker execution time. Both are null if a
legacy record has no `enqueued_at` timestamp, and non-negative otherwise.
`count.completed` retains `duration_ms` and per-step `timings_ms`;
`count.failed` retains `duration_ms`. Enqueued/rejected events are unchanged.
