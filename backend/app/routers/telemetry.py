"""Authenticated ingestion endpoint for frontend telemetry events.

Frontend events are sent here instead of directly to the OpenTelemetry collector
so that the backend can authenticate the caller, validate the event schema, and
prevent arbitrary event injection into the observability pipeline. The endpoint
returns quickly (202 Accepted) and emits structured logs that the OTel logging
handler forwards to the collector.

Design constraints for decision-maker analytics:

- Events are **versioned** (``schema_version``) so dashboards and log parsers
  can evolve without silently misreading older records.
- Domain identifiers (image id, category id) are emitted as **structured event
  fields**, never as Prometheus labels, to keep cardinality out of metrics.
- Client environment is reduced to **bounded, low-cardinality buckets**
  (browser family/major, OS family, device class, viewport bucket, touch) and
  coerced against allowlists so a client cannot inject high-cardinality or
  free-text values.
- ``synthetic`` is decided **server-side** from the authenticated user's stored
  metadata; the client-supplied flag can only ever add to (never clear) that.
"""

from __future__ import annotations

import logging
import re
import secrets
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from pydantic.config import ConfigDict
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import (
    get_current_user,
    get_user_from_token,
    oauth2_scheme_optional,
    require_password_changed,
)
from ..auth_events import is_synthetic_user
from ..database import get_db, settings
from ..models import Category, Image, User
from ..rate_limit import check_rate_limit, check_telemetry_rate_limit
from ..reorder_metrics import REORDER_CLIENT_STATES, record_client_reorder_operation
from ..reorder_telemetry import sanitize_reorder_operation_id
from ..synthetic_result import (
    StaleSyntheticResultError,
    StoredSyntheticJourneyState,
    SyntheticJourneyResult,
    SyntheticResultStorageUnavailableError,
    store_synthetic_result,
)
from ..visibility import live_images_clause

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/telemetry", tags=["telemetry"])


# Bump when the wire/log shape changes in a backward-incompatible way.
TELEMETRY_SCHEMA_VERSION = 2


# Event names the frontend is allowed to emit. Keep this allowlist small and
# review any new event for privacy/PII implications before adding it.
_ALLOWED_EVENTS = frozenset({
    "annotation.created",
    "annotation.deleted",
    "application.session_heartbeat",
    "application.session_started",
    "auth.login_succeeded",
    "auth.logout_selected",
    "category.created",
    "feedback.report_issue_opened",
    "feedback.report_issue_submitted",
    "frontend.error",
    "frontend.performance",
    "image.share_selected",
    "image.upload.completed",
    "image.view.started",
    "image.view.ready",
    "image.view.ended",
    "image.view.failed",
    "navigation.page_changed",
    "reorder.operation",
    "ui.toolbar_action",
})

# Hard limits to prevent accidental or malicious payload abuse. These are
# per-request guards; per-user rate limiting is enforced separately below via
# the shared Redis rate limiter.
# NOTE: the frontend batches flushes to this cap
# (frontend/src/observability.ts MAX_EVENTS_PER_REQUEST); keep them in sync
# or larger client batches will be rejected wholesale with a 422.
_MAX_EVENTS_PER_REQUEST = 10
_MAX_ATTRIBUTE_LENGTH = 1000
_MAX_ERROR_MESSAGE_LENGTH = 256

_ERROR_MESSAGE_EVENTS = frozenset({"frontend.error", "image.view.failed"})
_ERROR_MESSAGE_WHITESPACE_RE = re.compile(r"[\s\x00-\x1f\x7f]+")
_ERROR_MESSAGE_ATTRIBUTE_RE = re.compile(
    r"""[("'\[]?(?:TileSize|Overlap|Format|Width|Height)=[A-Za-z0-9]{1,16}[)"'\],;.:]?""",
    re.IGNORECASE,
)
_ERROR_MESSAGE_URL_PATH_RE = re.compile(
    r"""\S*(?::\/\/|[?=])\S*|(?<![^\s"'(\[<{:,])\.{0,2}\/\S*"""
)

# Bounded allowlists for client-environment buckets. Anything outside these
# sets is coerced to "other" so metrics/dashboards stay low-cardinality and a
# client cannot inject arbitrary strings into the analytics pipeline.
_BROWSER_FAMILIES = frozenset({
    "chrome", "firefox", "safari", "edge", "opera", "samsung", "other",
})
_OS_FAMILIES = frozenset({
    "windows", "macos", "ios", "android", "linux", "chromeos", "other",
})
_DEVICE_CLASSES = frozenset({"desktop", "mobile", "tablet", "other"})
_PAGES = frozenset(
    {"browse", "boards", "manage", "measurement", "people", "admin", "guide", "unknown", "other"}
)
_NAV_DIRECTIONS = frozenset({"down", "up", "jump"})
_VIEWPORT_BUCKETS = frozenset({"xs", "sm", "md", "lg", "xl"})
_UNITS = frozenset({"ms", "score"})
_UPLOAD_MODES = frozenset({"single", "bulk"})
_FILE_TYPES = frozenset({
    "jpg", "jpeg", "png", "gif", "webp", "tif", "tiff", "svs", "zip",
    "mixed", "other",
})
# Client-side reorder lifecycle states; kept in lockstep with
# ``frontend/src/reorderDiagnostics.ts`` and ``app.reorder_metrics``.
_REORDER_STATES = REORDER_CLIENT_STATES
_REORDER_ITEM_TYPES = frozenset({"category", "collection", "image", "mixed", "other"})
_ERROR_CODES = frozenset({
    "api_http_4xx",
    "api_http_5xx",
    "api_network_error",
    "image_viewer_init_failed",
    "image_viewer_open_failed",
    "react_render_error",
    "unhandled_promise_rejection",
    "window_runtime_error",
    "other",
})


def _sanitize_error_message(value: str | None) -> str | None:
    if not isinstance(value, str):
        return None

    normalized = _ERROR_MESSAGE_WHITESPACE_RE.sub(" ", value).strip()
    if not normalized:
        return None

    redacted = _ERROR_MESSAGE_URL_PATH_RE.sub(
        lambda match: (
            match.group(0)
            if _ERROR_MESSAGE_ATTRIBUTE_RE.fullmatch(match.group(0))
            else "[url]"
        ),
        normalized,
    )
    if not redacted:
        return None

    return (
        redacted[: _MAX_ERROR_MESSAGE_LENGTH - 1] + "…"
        if len(redacted) > _MAX_ERROR_MESSAGE_LENGTH
        else redacted
    )


def _bounded(value: str | None, allowed: frozenset[str]) -> str | None:
    """Return *value* when in *allowed*, else ``"other"`` (or ``None`` if unset)."""
    if value is None:
        return None
    return value if value in allowed else "other"


_GUIDE_DOC_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")

# Admin page tabs for 'navigate_admin_tab' page hits.
_ADMIN_TABS = frozenset({"changelog", "backups"})


def _bounded_slug(value: str | None) -> str | None:
    """Return *value* when it is a lowercase URL slug, else ``"other"``.

    Guide doc slugs are low-cardinality kebab-case strings; anything else is
    coerced to ``"other"`` so clients cannot inject arbitrary text.
    """
    if value is None:
        return None
    return value if _GUIDE_DOC_RE.fullmatch(value) else "other"


def _bounded_major(value: str | None) -> str | None:
    """Return a browser major version as a bare number string, else ``"other"``.

    Browser majors are inherently low-cardinality numeric strings; anything a
    client sends that is not a short run of digits is coerced to ``"other"`` so
    the field cannot carry arbitrary text into the analytics pipeline.
    """
    if value is None:
        return None
    return value if value.isdigit() and len(value) <= 4 else "other"


class TelemetryEvent(BaseModel):
    """A single frontend telemetry event."""

    model_config = ConfigDict(extra="ignore")

    event: str = Field(..., max_length=100, description="Stable, dotted event name")
    # Only the current schema version is accepted; an omitted version is treated
    # as the current one for backward compatibility, but an explicit unsupported
    # version is rejected (422) so the log shape stays well-defined.
    schema_version: Literal[1, 2] | None = None
    event_version: Literal[1] | None = None
    outcome: Literal["success", "failure", "unknown"] | None = None
    duration_ms: float | None = None
    error: str | None = Field(None, max_length=_MAX_ATTRIBUTE_LENGTH)
    error_code: str | None = Field(None, max_length=64)
    error_message: str | None = Field(None, max_length=_MAX_ATTRIBUTE_LENGTH)
    action: str | None = Field(None, max_length=_MAX_ATTRIBUTE_LENGTH)
    page: str | None = Field(None, max_length=_MAX_ATTRIBUTE_LENGTH)
    from_page: str | None = Field(None, max_length=32)
    direction: str | None = Field(None, max_length=16)
    synthetic: bool | None = None
    request_id: str | None = Field(None, max_length=128)
    trace_id: str | None = Field(None, max_length=64)
    value: float | None = None
    unit: str | None = Field(None, max_length=16)
    upload_mode: str | None = Field(None, max_length=16)
    file_type: str | None = Field(None, max_length=16)

    # Structured domain identifiers (never used as Prometheus labels).
    image_id: int | None = None
    category_id: int | None = None
    from_category_id: int | None = None

    # Guide doc slug for 'navigate_guide_doc' page hits; bounded to slug shape
    # server-side so it stays low-cardinality for dashboards.
    guide_doc: str | None = Field(None, max_length=64)

    # Admin tab for 'navigate_admin_tab' page hits; bounded server-side.
    admin_tab: str | None = Field(None, max_length=32)

    # Reorder operation diagnostics (``reorder.operation`` events). Only the
    # bounded ``state`` ever feeds a metric label; everything else stays in
    # structured logs and traces.
    operation_id: str | None = Field(None, max_length=64)
    state: str | None = Field(None, max_length=32)
    item_type: str | None = Field(None, max_length=16)
    item_id: int | None = None
    from_index: int | None = None
    to_index: int | None = None
    category_count: int | None = None
    collection_count: int | None = None
    image_count: int | None = None
    queue_depth: int | None = None
    local_revision: int | None = None

    # Bounded client-environment buckets.
    browser_family: str | None = Field(None, max_length=32)
    browser_major: str | None = Field(None, max_length=16)
    os_family: str | None = Field(None, max_length=32)
    device_class: str | None = Field(None, max_length=32)
    viewport_bucket: str | None = Field(None, max_length=8)
    touch_capable: bool | None = None
    touch: bool | None = None


class TelemetryBatch(BaseModel):
    """Batch of frontend telemetry events."""

    model_config = ConfigDict(extra="ignore")

    events: list[TelemetryEvent] = Field(..., max_length=_MAX_EVENTS_PER_REQUEST)


class SyntheticResultIngestResponse(BaseModel):
    """Response schema for accepted authoritative synthetic journey results."""

    model_config = ConfigDict(extra="forbid")

    status: Literal["stored"]
    completed_at: str


async def _lookup_display_names(
    db: AsyncSession, events: list[TelemetryEvent]
) -> tuple[dict[int, str], dict[int, str]]:
    """Resolve image names and category labels for the ids in *events*.

    Dashboards present these human-readable names alongside the numeric ids.
    Ids that no longer resolve (deleted rows) are simply absent from the maps.
    """
    allowed = [e for e in events if e.event in _ALLOWED_EVENTS]
    image_ids = {e.image_id for e in allowed if e.image_id is not None}
    category_ids = {
        cid
        for e in allowed
        for cid in (e.category_id, e.from_category_id)
        if cid is not None
    }
    image_names: dict[int, str] = {}
    category_labels: dict[int, str] = {}
    if image_ids:
        rows = await db.execute(
            select(Image.id, Image.name).where(Image.id.in_(image_ids), live_images_clause())
        )
        image_names = {row.id: row.name for row in rows}
    if category_ids:
        rows = await db.execute(
            select(Category.id, Category.label).where(Category.id.in_(category_ids))
        )
        category_labels = {row.id: row.label for row in rows}
    return image_names, category_labels


@router.post("/events", status_code=202)
async def ingest_telemetry_events(
    batch: TelemetryBatch,
    request: Request,
    user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db)],
    x_session_id: Annotated[str | None, Header(alias="X-Session-ID")] = None,
) -> Response:
    """Accept a batch of validated frontend telemetry events.

    Events are emitted as structured logs so the OTel logging handler can
    forward them to the collector. Invalid or unknown events are dropped silently
    to keep the endpoint fast and resilient. Per-user + per-tab rate limiting
    protects the log pipeline from a misbehaving client without letting tabs of a
    shared student account throttle one another.
    """
    retry_after = await check_telemetry_rate_limit(user.id, x_session_id)
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Telemetry rate limit exceeded.",
            headers={"Retry-After": str(retry_after)},
        )

    # Synthetic classification is authoritative from the authenticated user's
    # stored metadata. A client-supplied ``synthetic`` flag is never trusted to
    # decide this (it could otherwise hide a real user's traffic from reports);
    # it is recorded separately below purely as a non-authoritative hint for
    # monitor correlation.
    server_synthetic = is_synthetic_user(user)

    # Propagate any trace context from the incoming request so frontend spans
    # and backend logs stay correlated. Computed once per request.
    traceparent = request.headers.get("traceparent")

    # Name enrichment is cosmetic and must never fail ingestion: on any DB
    # error, degrade to id-only logging so the batch is still recorded.
    try:
        image_names, category_labels = await _lookup_display_names(db, batch.events)
    except Exception:
        logger.warning("telemetry display-name lookup failed", exc_info=True)
        image_names, category_labels = {}, {}

    for event in batch.events:
        if event.event not in _ALLOWED_EVENTS:
            continue

        extra: dict[str, object] = {
            "schema.version": event.schema_version or TELEMETRY_SCHEMA_VERSION,
            "event.version": event.event_version or 1,
            "event.name": event.event,
            "event.outcome": event.outcome or "unknown",
            "event.synthetic": server_synthetic,
            "browser.tab.session_id": x_session_id or "unknown",
            "user.id": user.id,
            "user.role": user.role,
        }
        # Non-authoritative client hint, kept only for monitor correlation and
        # never used as the analytics synthetic dimension.
        if event.synthetic is not None:
            extra["event.client_synthetic"] = event.synthetic
        if event.duration_ms is not None:
            extra["event.duration_ms"] = event.duration_ms
        if event.action:
            extra["event.action"] = event.action
        page = _bounded(event.page, _PAGES)
        if page is not None:
            extra["event.page"] = page
        from_page = _bounded(event.from_page, _PAGES)
        if from_page is not None:
            extra["event.from_page"] = from_page
        direction = _bounded(event.direction, _NAV_DIRECTIONS)
        if direction is not None:
            extra["event.direction"] = direction
        if event.error:
            extra["error.type"] = event.error
        error_code = _bounded(event.error_code, _ERROR_CODES)
        if error_code is not None:
            extra["error.code"] = error_code
        if event.event in _ERROR_MESSAGE_EVENTS:
            error_message = _sanitize_error_message(event.error_message)
            if error_message is not None:
                extra["error.message"] = error_message
        if event.image_id is not None:
            extra["image.id"] = event.image_id
            image_name = image_names.get(event.image_id)
            if image_name is not None:
                extra["image.name"] = image_name
        if event.category_id is not None:
            extra["category.id"] = event.category_id
            category_label = category_labels.get(event.category_id)
            if category_label is not None:
                extra["category.label"] = category_label
        if event.from_category_id is not None:
            extra["category.from_id"] = event.from_category_id
            from_category_label = category_labels.get(event.from_category_id)
            if from_category_label is not None:
                extra["category.from_label"] = from_category_label
        guide_doc = _bounded_slug(event.guide_doc)
        if guide_doc is not None:
            extra["guide.doc"] = guide_doc
        admin_tab = _bounded(event.admin_tab, _ADMIN_TABS)
        if admin_tab is not None:
            extra["admin.tab"] = admin_tab
        if event.event == "reorder.operation":
            if event.state is None:
                # Distinguish "client sent no state" from "client sent an
                # unrecognized state" (the ``other`` bucket) and keep absent
                # states out of the metric entirely.
                extra["reorder.state"] = "missing"
            else:
                state = _bounded(event.state, _REORDER_STATES) or "other"
                extra["reorder.state"] = state
                # Synthetic-monitor traffic is excluded from the client
                # lifecycle counter so dashboards reflect real users only;
                # structured logs keep ``event.synthetic`` for both.
                if not server_synthetic:
                    record_client_reorder_operation(state)
            operation_id = sanitize_reorder_operation_id(event.operation_id)
            if operation_id is not None:
                extra["reorder.operation_id"] = operation_id
            item_type = _bounded(event.item_type, _REORDER_ITEM_TYPES)
            if item_type is not None:
                extra["reorder.item_type"] = item_type
            if event.item_id is not None:
                extra["reorder.item_id"] = event.item_id
            if event.from_index is not None:
                extra["reorder.from_index"] = event.from_index
            if event.to_index is not None:
                extra["reorder.to_index"] = event.to_index
            if event.category_count is not None:
                extra["reorder.category_count"] = event.category_count
            if event.collection_count is not None:
                extra["reorder.collection_count"] = event.collection_count
            if event.image_count is not None:
                extra["reorder.image_count"] = event.image_count
            if event.queue_depth is not None:
                extra["reorder.queue_depth"] = event.queue_depth
            if event.local_revision is not None:
                extra["reorder.local_revision"] = event.local_revision
        if event.request_id:
            extra["request.id"] = event.request_id
        if event.trace_id:
            extra["trace.id"] = event.trace_id
        if event.value is not None:
            extra["event.value"] = event.value
        unit = _bounded(event.unit, _UNITS)
        if unit is not None:
            extra["event.unit"] = unit
        upload_mode = _bounded(event.upload_mode, _UPLOAD_MODES)
        if upload_mode is not None:
            extra["upload.mode"] = upload_mode
        file_type = _bounded(event.file_type, _FILE_TYPES)
        if file_type is not None:
            extra["file.type"] = file_type

        browser_family = _bounded(event.browser_family, _BROWSER_FAMILIES)
        if browser_family is not None:
            extra["client.browser.family"] = browser_family
        browser_major = _bounded_major(event.browser_major)
        if browser_major is not None:
            extra["client.browser.major"] = browser_major
        os_family = _bounded(event.os_family, _OS_FAMILIES)
        if os_family is not None:
            extra["client.os.family"] = os_family
        device_class = _bounded(event.device_class, _DEVICE_CLASSES)
        if device_class is not None:
            extra["client.device.class"] = device_class
        viewport_bucket = _bounded(event.viewport_bucket, _VIEWPORT_BUCKETS)
        if viewport_bucket is not None:
            extra["client.viewport.bucket"] = viewport_bucket
        touch_capable = (
            event.touch_capable if event.touch_capable is not None else event.touch
        )
        if touch_capable is not None:
            extra["client.touch_capable"] = touch_capable

        if traceparent:
            extra["trace.parent"] = traceparent

        logger.info("frontend telemetry event", extra=extra)

    return Response(status_code=202)


@router.post("/synthetic-result", status_code=202, response_model=SyntheticResultIngestResponse)
async def ingest_synthetic_result(
    result: SyntheticJourneyResult,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    bearer_token: Annotated[str | None, Depends(oauth2_scheme_optional)] = None,
    x_synthetic_ingest_token: Annotated[str | None, Header()] = None,
    x_hriv_commit_sha: Annotated[str | None, Header(pattern=r"^[0-9a-f]{40}$")] = None,
) -> SyntheticResultIngestResponse:
    """Persist the latest authoritative synthetic journey result for Prometheus.

    Two credential classes are accepted, and every caller must present one:

    1. ``X-Synthetic-Ingest-Token`` — a shared static secret delivered to the
       monitor CronJob out-of-band (``SYNTHETIC_INGEST_TOKEN``). Validation is
       a constant-time compare needing **no database access**, so failure
       reports still land during auth/DB outages — precisely when the monitor
       cannot obtain a user JWT (#1495).
    2. Synthetic-account Bearer JWT — the original path, kept for local
       development and monitor images that predate the ingest token.

    When both are present the ingest token wins; an invalid token is a 401,
    never a silent fallback to the JWT path.
    """
    user: User | None = None
    credential: str
    if x_synthetic_ingest_token is not None:
        # .strip() matches the monitor's handling: a secret provisioned with a
        # trailing newline must still compare equal (headers can't carry it).
        configured = settings.synthetic_ingest_token.strip()
        if not configured or not secrets.compare_digest(
            x_synthetic_ingest_token, configured
        ):
            logger.warning(
                "Rejected synthetic result: invalid or unconfigured ingest token",
                extra={"event": "synthetic.ingest_auth_failed"},
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid synthetic ingest token.",
            )
        credential = "ingest_token"
    else:
        if bearer_token is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Not authenticated",
                headers={"WWW-Authenticate": "Bearer"},
            )
        user = await get_user_from_token(bearer_token, db)
        require_password_changed(user)
        if not is_synthetic_user(user):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Synthetic result ingestion requires a synthetic account.",
            )
        credential = "user_jwt"

    # Bounds abuse of a leaked ingest token and monitor misbehaviour alike;
    # the limiter is fail-open when Redis is down, matching check_rate_limit.
    retry_after = await check_rate_limit(
        "rate:synthetic-ingest",
        settings.rate_limit_synthetic_ingest_window,
        settings.rate_limit_synthetic_ingest_max,
    )
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Synthetic result rate limit exceeded.",
            headers={"Retry-After": str(retry_after)},
        )

    if x_hriv_commit_sha is not None:
        result = result.model_copy(update={"commit_sha": x_hriv_commit_sha})
    try:
        stored_state = await store_synthetic_result(result)
    except StaleSyntheticResultError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "Synthetic result is stale compared with the stored latest run: "
                f"{exc.latest_completed_at.isoformat()}"
            ),
        ) from exc
    except SyntheticResultStorageUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Synthetic result storage is unavailable.",
        ) from exc

    _log_synthetic_result(result, stored_state, request, user, credential)
    return SyntheticResultIngestResponse(
        status="stored",
        completed_at=stored_state.latest_result.completed_at.isoformat(),
    )


def _log_synthetic_result(
    result: SyntheticJourneyResult,
    stored_state: StoredSyntheticJourneyState,
    request: Request,
    user: User | None,
    credential: str,
) -> None:
    """Emit the authoritative synthetic result as a structured backend log."""
    step_names = [step.name for step in result.steps]
    failed_steps = [step.name for step in result.steps if not step.success]
    extra: dict[str, object] = {
        "schema.version": result.event_version,
        "event.name": "synthetic.journey.result",
        "event.outcome": "success" if result.success else "failure",
        "event.synthetic": True,
        "synthetic.component_version": result.component_version or "unknown",
        "synthetic.credential": credential,
        "synthetic.started_at": result.started_at.isoformat(),
        "synthetic.completed_at": result.completed_at.isoformat(),
        "synthetic.duration_ms": result.duration_ms,
        "synthetic.step_count": len(result.steps),
        "synthetic.steps": ",".join(step_names),
        "synthetic.failed_steps": ",".join(failed_steps),
        "synthetic.last_success_completed_at": (
            stored_state.last_success_completed_at.isoformat()
            if stored_state.last_success_completed_at is not None
            else ""
        ),
    }
    if user is not None:
        extra["user.id"] = user.id
        extra["user.role"] = user.role
    if result.failure_code is not None:
        extra["error.type"] = result.failure_code

    traceparent = request.headers.get("traceparent")
    if traceparent:
        extra["trace.parent"] = traceparent

    logger.info("synthetic journey result stored", extra=extra)
