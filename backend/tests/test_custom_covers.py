import base64
from unittest.mock import AsyncMock
from urllib.parse import parse_qs, urlsplit

import pytest
import pyvips
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app.custom_covers import (
    MAX_BYTES, cover_url, export_cover, import_cover, prepare_cover, validate_cover_token,
)
from app.database import get_db
from app.models import Category, Collection
from app.routers.covers import get_cover, router


@pytest.mark.parametrize("format", ["png", "jpeg", "webp"])
async def test_cover_round_trip(format: str) -> None:
    image = pyvips.Image.black(64, 32, bands=3)
    raw = image.write_to_buffer(f".{format}")
    jpeg = await prepare_cover(f"data:image/{format};base64," + base64.b64encode(raw).decode())
    assert jpeg.startswith(b"\xff\xd8\xff")
    cat = Category(custom_cover_jpeg=jpeg, custom_cover_key="old")
    restored = Collection()
    import_cover(restored, export_cover(cat))
    assert restored.custom_cover_jpeg == jpeg
    assert restored.custom_cover_key and restored.custom_cover_key != cat.custom_cover_key


@pytest.mark.parametrize("data", [
    "https://example.org/image.jpg", "data:image/svg+xml;base64,AAAA",
    "data:image/png;base64,invalid!", "data:image/jpeg;base64,AAAA",
])
async def test_invalid_cover(data: str) -> None:
    with pytest.raises(HTTPException) as exc:
        await prepare_cover(data)
    assert exc.value.status_code == 422


async def test_cover_size_limit() -> None:
    oversized = "data:image/png;base64," + "A" * (4 * ((MAX_BYTES + 2) // 3) + 4)
    with pytest.raises(HTTPException) as exc:
        await prepare_cover(oversized)
    assert exc.value.status_code == 413


async def test_cover_requires_authorization_header() -> None:
    db = AsyncMock()
    with pytest.raises(HTTPException) as exc:
        await get_cover("categories", 1, "first", db=db)
    assert exc.value.status_code == 401
    db.scalar.assert_not_awaited()


async def test_cover_path_authorized_before_storage_read() -> None:
    url = urlsplit(cover_url(Category(id=1, custom_cover_key="first")))
    assert not url.query
    token = parse_qs(url.fragment)["token"][0]
    validate_cover_token(url.path, token)
    db = AsyncMock()
    with pytest.raises(HTTPException) as exc:
        await get_cover("categories", 1, "second", f"Bearer {token}", db)
    assert exc.value.status_code == 403
    db.scalar.assert_not_awaited()


def test_cover_route_only_accepts_header_credentials() -> None:
    app = FastAPI()
    app.include_router(router, prefix="/api")
    db = AsyncMock()
    db.scalar.return_value = b"jpeg"
    app.dependency_overrides[get_db] = lambda: db
    url = urlsplit(cover_url(Category(id=1, custom_cover_key="first")))
    token = parse_qs(url.fragment)["token"][0]
    with TestClient(app) as client:
        assert client.get(url.path, params={"token": token}).status_code == 401
        db.scalar.assert_not_awaited()
        response = client.get(url.path, headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200
    assert response.content == b"jpeg"
    assert not response.request.url.query
    assert "no-store" in response.headers["cache-control"]
