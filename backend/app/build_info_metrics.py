"""Prometheus-format build information metrics for deployed HRIV components."""

from __future__ import annotations

import asyncio
import os
import re
from threading import Lock

import httpx
from prometheus_client import CONTENT_TYPE_LATEST, CollectorRegistry, Gauge, generate_latest

from .component_versions import (
    get_backend_commit_sha,
    get_backend_version,
    get_backup_commit_sha,
    get_backup_version,
    get_frontend_commit_sha,
    get_frontend_version,
    get_synthetic_commit_sha,
    get_synthetic_version,
    get_worker_commit_sha,
    get_worker_version,
)
from .synthetic_result import StoredSyntheticJourneyState, load_stored_synthetic_result_state

_registry = CollectorRegistry()
_render_lock = Lock()
_STATE_NOT_PROVIDED = object()
_IMAGE_COMMIT_SHA = re.compile(r"[0-9a-f]{40}")

_build_info = Gauge(
    "hriv_build_info",
    "Build identity for deployed HRIV components with version and commit labels",
    labelnames=("component", "version", "commit_sha"),
    registry=_registry,
)


async def _read_frontend_build() -> tuple[str, str] | None:
    url = os.environ.get("FRONTEND_VERSION_URL")
    if not url:
        return None
    try:
        async with asyncio.timeout(1), httpx.AsyncClient(trust_env=False) as client:
            response = await client.get(url)
            response.raise_for_status()
            sha = response.headers.get("X-HRIV-Commit-SHA", "")
            if not _IMAGE_COMMIT_SHA.fullmatch(sha):
                return None
            payload = response.json()
            version = payload.get("frontend") if isinstance(payload, dict) else None
            if isinstance(version, str) and 0 < len(version) <= 64:
                return version, sha[:7]
    except (httpx.HTTPError, TimeoutError, ValueError):
        return None
    return None


def _render_build_info_payload(
    state: StoredSyntheticJourneyState | None,
    frontend_build: tuple[str, str] | None,
) -> tuple[bytes, str]:
    synthetic_result = state.latest_result if state is not None else None
    synthetic_version = synthetic_result.component_version if synthetic_result is not None else None
    synthetic_sha = synthetic_result.commit_sha if synthetic_result is not None else None
    synthetic_commit = synthetic_sha[:7] if synthetic_sha else get_synthetic_commit_sha()
    frontend_version, frontend_sha = frontend_build or (get_frontend_version(), get_frontend_commit_sha())

    rows = (
        ("backend", get_backend_version(), get_backend_commit_sha()),
        ("worker", get_worker_version(), get_worker_commit_sha()),
        ("backup", get_backup_version(), get_backup_commit_sha()),
        ("frontend", frontend_version, frontend_sha),
        ("synthetic", get_synthetic_version(synthetic_version), synthetic_commit),
    )

    with _render_lock:
        _build_info.clear()
        for component, version, commit_sha in rows:
            _build_info.labels(
                component=component,
                version=version,
                commit_sha=commit_sha,
            ).set(1)

        return generate_latest(_registry), CONTENT_TYPE_LATEST


async def render_build_info_metrics(
    state: StoredSyntheticJourneyState | None | object = _STATE_NOT_PROVIDED,
) -> tuple[bytes, str]:
    """Return Prometheus exposition text for HRIV component build identities."""
    if state is _STATE_NOT_PROVIDED:
        state = await load_stored_synthetic_result_state()
    frontend_build = await _read_frontend_build()
    return await asyncio.to_thread(_render_build_info_payload, state, frontend_build)
