"""Mocked router tests for the admin recycle-bin API (#2087).

Gate and validation surface: 404 while the flag is off, admins only, purge
selection shape. Behavior coverage lives in test_recycle_bin_api_db.py.
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from fastapi import FastAPI
from pydantic import ValidationError

import app.auth as auth
from app.database import settings
from app.routers import recycle_bin as recycle_bin_router
from app.schemas import RecycleBinPurgeRequest, RecycleBinRestoreRequest


def _make_user(role: str = "admin") -> SimpleNamespace:
    return SimpleNamespace(id=1, role=role, name="test-user", programs=[], groups=[])


def _bin_test_app(user_role: str, db: AsyncMock) -> FastAPI:
    app = FastAPI()
    app.include_router(recycle_bin_router.router, prefix="/api")

    async def override_db():
        yield db

    app.dependency_overrides[auth.get_current_user] = lambda: _make_user(user_role)
    app.dependency_overrides[recycle_bin_router.get_db] = override_db
    return app


async def _request(app: FastAPI, method: str, url: str, **kwargs) -> httpx.Response:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        return await client.request(method, url, **kwargs)


# ── flag gate: 404 for everyone while the flag is off ────────


@pytest.mark.parametrize(
    "method,url,body",
    [
        ("GET", "/api/admin/recycle-bin/images", None),
        ("POST", "/api/admin/recycle-bin/images/restore", {"image_ids": [1]}),
        ("DELETE", "/api/admin/recycle-bin/images", {"image_ids": [1]}),
    ],
)
async def test_bin_endpoints_404_while_flag_off(method: str, url: str, body: dict) -> None:
    db = AsyncMock()
    response = await _request(_bin_test_app("admin", db), method, url, json=body)
    assert response.status_code == 404
    db.execute.assert_not_called()


# ── role gate: admins only ───────────────────────────────────


@pytest.mark.parametrize("role", ["instructor", "staff", "student"])
@pytest.mark.parametrize(
    "method,url,body",
    [
        ("GET", "/api/admin/recycle-bin/images", None),
        ("POST", "/api/admin/recycle-bin/images/restore", {"image_ids": [1]}),
        ("DELETE", "/api/admin/recycle-bin/images", {"image_ids": [1]}),
    ],
)
async def test_bin_endpoints_reject_non_admins(
    monkeypatch: pytest.MonkeyPatch, role: str, method: str, url: str, body: dict
) -> None:
    monkeypatch.setattr(settings, "recycle_bin_enabled", True)
    db = AsyncMock()
    response = await _request(_bin_test_app(role, db), method, url, json=body)
    assert response.status_code == 403
    db.execute.assert_not_called()


# ── purge selection validation ───────────────────────────────


def test_purge_request_requires_a_selection() -> None:
    with pytest.raises(ValidationError):
        RecycleBinPurgeRequest()


def test_purge_request_rejects_image_ids_plus_all() -> None:
    with pytest.raises(ValidationError):
        RecycleBinPurgeRequest(image_ids=[1], all=True)
    # An empty list is still a conflicting selection, not an absent one.
    with pytest.raises(ValidationError):
        RecycleBinPurgeRequest(image_ids=[], all=True)


def test_restore_request_rejects_category_id_plus_fallback() -> None:
    with pytest.raises(ValidationError):
        RecycleBinRestoreRequest(image_ids=[1], category_id=2, fallback_category_id=3)
    # Explicit null counts as given on both sides.
    with pytest.raises(ValidationError):
        RecycleBinRestoreRequest(image_ids=[1], category_id=None, fallback_category_id=None)
    # Each mode alone is fine.
    RecycleBinRestoreRequest(image_ids=[1], category_id=None)
    RecycleBinRestoreRequest(image_ids=[1], fallback_category_id=None)


def test_purge_request_shapes_accepted() -> None:
    assert RecycleBinPurgeRequest(image_ids=[1]).image_ids == [1]
    assert RecycleBinPurgeRequest(all=True).all is True


# ── mocked happy paths ───────────────────────────────────────


async def test_list_bin_images_empty(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "recycle_bin_enabled", True)
    db = AsyncMock()
    db.scalar = AsyncMock(return_value=0)
    result = MagicMock()
    result.all.return_value = []
    db.execute = AsyncMock(return_value=result)

    response = await _request(_bin_test_app("admin", db), "GET", "/api/admin/recycle-bin/images")
    assert response.status_code == 200
    assert response.json() == {"items": [], "total": 0}


async def test_restore_unknown_or_unbinned_ids_404(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "recycle_bin_enabled", True)
    db = AsyncMock()
    result = MagicMock()
    result.scalars.return_value.all.return_value = []  # nothing binned
    db.execute = AsyncMock(return_value=result)

    response = await _request(
        _bin_test_app("admin", db),
        "POST",
        "/api/admin/recycle-bin/images/restore",
        json={"image_ids": [1, 2]},
    )
    assert response.status_code == 404


async def test_restore_empty_selection_422(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "recycle_bin_enabled", True)
    db = AsyncMock()
    response = await _request(
        _bin_test_app("admin", db),
        "POST",
        "/api/admin/recycle-bin/images/restore",
        json={"image_ids": []},
    )
    assert response.status_code == 422


async def test_purge_empty_bin_all_is_noop(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "recycle_bin_enabled", True)
    db = AsyncMock()
    result = MagicMock()
    result.scalars.return_value.all.return_value = []
    db.execute = AsyncMock(return_value=result)

    response = await _request(
        _bin_test_app("admin", db),
        "DELETE",
        "/api/admin/recycle-bin/images",
        json={"all": True},
    )
    assert response.status_code == 204
    db.delete.assert_not_called()
