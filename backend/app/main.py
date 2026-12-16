import app.otel_bootstrap  # noqa: F401, I001 — side-effect: MUST run before any framework import

import asyncio
import logging
import os
import uuid
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, HTTPException, Request, status as http_status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from sqlalchemy import text
from starlette.middleware.sessions import SessionMiddleware

from .admin_ops import _ensure_tasks_dir
from .auth import auth_settings
from .database import dispose_probe_engine, get_probe_engine, settings
from .logging_config import setup_logging
from .marker_thumbs import rename_legacy_thumbnail_dirs
from .metrics import render_metrics
from .queue_metrics import queue_health
from .rebuild_fixture import ensure_archive_lock_file
from .reconciliation import run_reconciliation_sweep
from .schemas import FeaturesOut
from .worker import TaskQueueUnavailableError, get_pool
from .maintenance import is_maintenance_mode
from .upload_staging import UPLOAD_SPOOL_DIR_NAME
from .middleware import AuditMiddleware, CollectionsFeatureMiddleware, MarkersFeatureMiddleware, MaintenanceMiddleware, UploadBodyLimitMiddleware
from .routers import (
    admin,
    announcements,
    media,
    auth,
    bulk_import,
    categories,
    collections,
    covers,
    boards,
    markers,
    counts,
    groups,
    images,
    issues,
    measurements,
    jobs,
    oidc,
    probe,
    programs,
    recycle_bin,
    telemetry,
    tile_order,
    tiles,
    upload,
    users,
)

logger = logging.getLogger(__name__)


def _check_storage_writable() -> bool:
    """Verify the admin tasks directory is actually writable.

    This catches a Longhorn share-manager or NFS client that is returning
    EIO for writes: the directory may still exist and be mountable, but
    creating a new file will fail. The check creates and then immediately
    removes a uniquely named dotfile so it never collides with real task
    files.
    """
    tasks_dir: str | None = None
    try:
        tasks_dir = _ensure_tasks_dir()
        path = os.path.join(tasks_dir, f".healthcheck-{uuid.uuid4().hex}")
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
        try:
            os.close(fd)
        finally:
            os.unlink(path)
    except OSError:
        logger.exception(
            "Storage health check failed for %s",
            tasks_dir or "unknown",
            extra={"event": "health.storage_failed"},
        )
        return False
    return True


async def _check_storage_ready(timeout: float = 5.0) -> bool:
    """Run the storage write check in a thread with a bounded timeout."""
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(_check_storage_writable),
            timeout=timeout,
        )
    except asyncio.TimeoutError:
        logger.warning(
            "Storage health check timed out after %s seconds", timeout,
            extra={"event": "health.storage_timeout"},
        )
        return False


async def _check_db_ready(timeout: float = 5.0) -> bool:
    """Open a *fresh* database connection and run ``SELECT 1`` on it.

    The check uses a dedicated unpooled (``NullPool``) engine rather than the
    request-path session pool: a pooled checkout can reuse a connection that
    authenticated before Vault revoked or rotated the dynamic PostgreSQL
    credentials, which reported pods Ready through the 2026-10-02 outage
    while every new connection failed authentication (#1496). Establishing a
    new session per probe proves the app can still connect — the property
    Kubernetes readiness actually needs.

    Scope note: this check deliberately does NOT reflect request-pool
    saturation — an exhausted pool means the pod is busy, not broken, and
    flapping readiness under load would cascade failures. Pool occupancy is
    monitored via the ``hriv_db_pool_*`` metrics instead.
    """
    async def _roundtrip() -> None:
        engine = get_probe_engine()
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))

    try:
        await asyncio.wait_for(_roundtrip(), timeout=timeout)
        return True
    except Exception:
        logger.warning(
            "Database readiness check failed — cannot establish a fresh connection",
            exc_info=True,
            extra={"event": "health.db_unready"},
        )
        return False


async def _check_oidc_connectivity() -> None:
    """Best-effort startup probe for the OIDC provider.

    Fetches the OpenID Connect discovery document so operators see a clear
    log message immediately at boot when the pod cannot reach the IdP,
    rather than discovering the problem only when a user clicks *Sign in*.
    """
    metadata_url = (
        f"{settings.oidc_issuer.rstrip('/')}/.well-known/openid-configuration"
    )
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            resp = await client.get(metadata_url)
            resp.raise_for_status()
        logger.info(
            "OIDC provider is reachable",
            extra={
                "event": "oidc.connectivity_ok",
                "metadata_url": metadata_url,
            },
        )
    except (httpx.ConnectError, httpx.TimeoutException):
        logger.error(
            "OIDC provider is UNREACHABLE — login will fail. "
            "Verify that the pod can connect to %s "
            "(DNS resolution, network policies, firewall rules).",
            settings.oidc_issuer,
            extra={
                "event": "oidc.connectivity_failed",
                "metadata_url": metadata_url,
                "issuer": settings.oidc_issuer,
            },
        )
    except httpx.HTTPStatusError as exc:
        logger.warning(
            "OIDC metadata endpoint returned HTTP %s — "
            "the provider may be misconfigured.",
            exc.response.status_code,
            extra={
                "event": "oidc.metadata_http_error",
                "metadata_url": metadata_url,
                "status": exc.response.status_code,
            },
        )
    except Exception as exc:
        logger.warning(
            "OIDC connectivity check failed: %s",
            exc,
            extra={
                "event": "oidc.connectivity_error",
                "metadata_url": metadata_url,
                "error": str(exc),
            },
        )


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialise structured JSON logging inside the lifespan handler so it
    # runs *after* uvicorn has applied its default logging.config.dictConfig.
    # This ensures our JSON formatter and level overrides stick.
    setup_logging()

    logger.info(
        "Application started (version %s)",
        os.environ.get("APP_VERSION", "dev"),
        extra={
            "event": "app.started",
            "version": os.environ.get("APP_VERSION", "dev"),
            "tiles_dir": settings.tiles_dir,
            "source_images_dir": settings.source_images_dir,
        },
    )

    # The backup service shares this lock from a different uid on the same
    # volume; only the backend (the directory owner) can guarantee the file
    # exists with a mode that uid can open.
    try:
        await asyncio.wait_for(asyncio.to_thread(ensure_archive_lock_file), timeout=5.0)
    except (OSError, asyncio.TimeoutError):
        logger.warning(
            "Could not pre-create the rebuild fixture archive lock",
            exc_info=True,
            extra={"event": "rebuild_fixture.archive_lock_unavailable"},
        )

    # One-shot migration of on-disk thumbnails written before the Marker
    # rename; the Alembic revision rewrote DB paths but cannot see the volume.
    try:
        renamed = await asyncio.to_thread(rename_legacy_thumbnail_dirs)
        if renamed:
            logger.info(
                "Renamed %d legacy marker thumbnail directories",
                renamed,
                extra={"event": "marker.legacy_thumbs_renamed", "renamed": renamed},
            )
    except OSError:
        logger.warning(
            "Could not rename legacy marker thumbnail directories",
            exc_info=True,
            extra={"event": "marker.legacy_thumbs_rename_failed"},
        )

    if settings.oidc_enabled:
        await _check_oidc_connectivity()

    if settings.task_execution_mode == "required":
        if await get_pool() is None:
            logger.error(
                "Required task queue is unreachable; task-producing endpoints will return 503",
                extra={"event": "worker.queue_unavailable"},
            )

    # .strip() matches the endpoint's compare: a whitespace-only configured
    # value is effectively unconfigured and must not suppress the warning.
    if not settings.synthetic_ingest_token.strip():
        log_missing_token = (
            logger.warning
            if settings.task_execution_mode == "required"
            else logger.info
        )
        log_missing_token(
            "SYNTHETIC_INGEST_TOKEN is not configured — the synthetic monitor "
            "can only report results with its user JWT, which fails during "
            "auth/DB outages exactly when the report matters (#1495). "
            "Configure the shared ingest token for deployed environments.",
            extra={"event": "synthetic.ingest_token_missing"},
        )

    # In "required" mode a dedicated arq worker pod is guaranteed, so the
    # reconciliation sweep runs there instead (see
    # ``worker.WorkerSettings.cron_jobs``) — periodically, not just once at
    # boot. In "local" mode (dev/compose, no separate worker pod) the API
    # process is the only one running, so it must self-heal at startup.
    if settings.task_execution_mode == "local":
        await run_reconciliation_sweep()

    # Resumable bulk-import coordination (#1173): every API replica sweeps
    # for active durable imports whose supervisor lease is free and nudges
    # a coordinator. The CAS claim inside ``_process_bulk_import`` keeps
    # this single-flight across replicas.
    coordinator_sweep_task = asyncio.create_task(
        bulk_import.bulk_import_coordinator_sweep_loop()
    )

    try:
        yield
    finally:
        coordinator_sweep_task.cancel()
        try:
            await coordinator_sweep_task
        except asyncio.CancelledError:
            # Expected: the sweep loop only exits via cancellation on
            # shutdown; swallow it so lifespan teardown stays clean.
            pass
        await dispose_probe_engine()
        logger.info("Application shutting down", extra={"event": "app.shutdown"})


app = FastAPI(
    title="HRIV Image Library API",
    version=os.environ.get("APP_VERSION", "dev"),
    lifespan=lifespan,
)


@app.exception_handler(TaskQueueUnavailableError)
async def task_queue_unavailable_handler(
    request: Request, exc: TaskQueueUnavailableError
) -> JSONResponse:
    """Return one stable response for required queue submission failures."""
    return JSONResponse(
        status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
        content={"detail": "Task queue unavailable"},
        headers={"Retry-After": "30"},
    )

# CORS: read allowed origins from the CORS_ORIGINS env var (comma-separated).
# Unset or "*" is a dev convenience only — it must never carry credentials
# (browsers reject "Access-Control-Allow-Origin: *" with credentials, so
# Starlette mirrors the request Origin instead, silently allowing any site
# to make credentialed requests). TASK_EXECUTION_MODE=required marks a
# production-shaped deployment, where a concrete frontend origin is
# mandatory; refusing to boot surfaces the misconfiguration immediately,
# like REQUIRE_JWT_SECRET does for JWT_SECRET.
def _resolve_cors_config(
    cors_origins: str, task_execution_mode: str
) -> tuple[list[str], bool]:
    """Return ``(allow_origins, allow_credentials)`` for CORSMiddleware.

    An explicit comma-separated origin list is honoured as-is (credentials
    enabled). An empty or wildcard-containing value is dev-only: it serves
    ``*`` *without* credentials in ``local`` mode and fails fast in
    ``required`` mode.
    """
    origins = [o.strip() for o in cors_origins.split(",") if o.strip()]
    if origins and "*" not in origins:
        return origins, True
    if task_execution_mode == "required":
        raise RuntimeError(
            "CORS_ORIGINS must name the frontend origin(s) (e.g. "
            '"https://hriv.example.ca") when TASK_EXECUTION_MODE=required — '
            "wildcard or empty CORS with credentials is not permitted."
        )
    logger.warning(
        "CORS_ORIGINS unset or wildcard — serving wildcard CORS with "
        "credentials DISABLED (dev mode). Set CORS_ORIGINS to the frontend "
        "origin (e.g. http://localhost:5173) for credentialed cross-origin "
        "requests.",
        extra={"event": "cors.wildcard_dev"},
    )
    return ["*"], False


_cors_origins, _cors_allow_credentials = _resolve_cors_config(
    settings.cors_origins, settings.task_execution_mode
)

# Innermost custom middleware: caps the streamed upload body on the
# multipart upload routes before python-multipart's temp-file spool can
# absorb an oversized request (#1432). Registered first so its 413 still
# flows back through the audit/CORS layers for logging and headers.
app.add_middleware(UploadBodyLimitMiddleware)
# Registered inside MaintenanceMiddleware (Starlette runs the last-added
# middleware first) so maintenance 503s win over the collections 404.
app.add_middleware(CollectionsFeatureMiddleware)
app.add_middleware(MarkersFeatureMiddleware)
app.add_middleware(MaintenanceMiddleware)
app.add_middleware(AuditMiddleware)

# Starlette session middleware — required by authlib's OIDC client to store
# the OAuth state/nonce between the login redirect and the callback.
app.add_middleware(SessionMiddleware, secret_key=auth_settings.jwt_secret)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=_cors_allow_credentials,
    allow_methods=["*"],
    allow_headers=["*", "X-Request-ID", "X-Session-ID", "If-None-Match"],
    expose_headers=["X-Request-ID", "X-Total-Count", "ETag", "X-Browse-Revision"],
)

app.include_router(auth.router, prefix="/api")
app.include_router(oidc.router, prefix="/api")
app.include_router(admin.router, prefix="/api")
app.include_router(bulk_import.router, prefix="/api")
app.include_router(announcements.router, prefix="/api")
app.include_router(media.router, prefix="/api")
app.include_router(collections.router, prefix="/api")
app.include_router(covers.router, prefix="/api")
app.include_router(boards.router, prefix="/api")
app.include_router(markers.router, prefix="/api")
app.include_router(counts.router, prefix="/api")
app.include_router(categories.router, prefix="/api")
app.include_router(groups.router, prefix="/api")
app.include_router(images.router, prefix="/api")
app.include_router(issues.router, prefix="/api")
app.include_router(measurements.router, prefix="/api")
app.include_router(jobs.router, prefix="/api")
app.include_router(programs.router, prefix="/api")
app.include_router(recycle_bin.router, prefix="/api")
app.include_router(telemetry.router, prefix="/api")
app.include_router(tile_order.router, prefix="/api")
app.include_router(tiles.router, prefix="/api")
app.include_router(upload.router, prefix="/api")
app.include_router(users.router, prefix="/api")
app.include_router(probe.router, prefix="/api")

# DZI tiles are served by the authorized tiles router (token-validated
# FileResponse) — see docs/tile-delivery-boundary.md. The previous
# unauthenticated StaticFiles mount of settings.tiles_dir is intentionally
# gone; only the directory bootstrap remains.
os.makedirs(settings.tiles_dir, exist_ok=True)

# The deployment points TMPDIR at this directory so python-multipart's
# SpooledTemporaryFile and other tempfile artifacts land on the
# source-images PVC instead of pod-local /tmp (#1365). It must exist
# before the first tempfile call resolves TMPDIR, so create it at import;
# the startup reconciliation sweep then removes aged leftovers (a dead
# request's spool files on the shared RWX volume).
os.makedirs(
    os.path.join(settings.source_images_dir, UPLOAD_SPOOL_DIR_NAME),
    exist_ok=True,
)


@app.get("/api/health")
async def health():
    return {"status": "ok", "version": app.version}


@app.get("/api/features", response_model=FeaturesOut)
async def features() -> FeaturesOut:
    """Deployment feature flags (unauthenticated; see docs/collections.md)."""
    return FeaturesOut(
        collections=settings.collections_enabled,
        collection_domains=settings.collections_enabled and settings.collection_domains_enabled,
        markers=settings.markers_enabled,
        access_levels=True,
        collections_student_access=settings.collections_student_access,
        # Homes and its shelf are sub-features of Collections — emit false
        # where Collections is off so SPAs built before the gate's removal
        # don't offer conversion affordances that 404.
        collections_home_shelf=settings.collections_enabled,
        collection_homes=settings.collections_enabled,
        announcements=True,
    )


@app.get("/api/health/queue")
async def queue_health_endpoint():
    """Report Redis reachability and dedicated-worker liveness."""
    state = await queue_health()
    if settings.task_execution_mode == "required" and state["degraded"]:
        raise HTTPException(
            status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={"status": "degraded"},
        )
    return {"status": "degraded" if state["degraded"] else "ok"}


@app.get("/api/health/ready")
async def readiness():
    """Readiness probe: verifies fresh DB connectivity and storage are alive."""
    if not await _check_db_ready():
        raise HTTPException(
            status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database unreachable",
        )
    if not await _check_storage_ready():
        raise HTTPException(
            status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Storage not writable",
        )
    return {"status": "ready", "version": app.version}


@app.get("/api/health/storage")
async def storage_health():
    """Storage liveness probe: verifies /data/admin_tasks is writable.

    Kubernetes liveness probes can be pointed here so a pod whose
    source-images volume is returning EIO is restarted automatically.
    """
    if not await _check_storage_ready():
        raise HTTPException(
            status_code=http_status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Storage not writable",
        )
    return {"status": "ok", "version": app.version}


@app.get("/api/status")
async def status():
    """Public endpoint for the frontend to check maintenance mode."""
    return {"maintenance": is_maintenance_mode(), "version": app.version}


@app.get("/api/metrics")
async def metrics():
    """Prometheus metrics endpoint for durable operational state.

    Exposes backup and authoritative synthetic-monitor state as gauges.
    Operational RED metrics are emitted via OpenTelemetry OTLP and stored in
    Prometheus via remote write; this endpoint covers the low-frequency durable
    state that must survive the originating job or process.

    This endpoint is intentionally unauthenticated so in-cluster Prometheus
    scrapes work without per-pod credentials. It should only be reachable
    inside the cluster via the ServiceMonitor; do not expose it on a public
    ingress.
    """
    content, media_type = await render_metrics()
    return Response(content=content, media_type=media_type)
