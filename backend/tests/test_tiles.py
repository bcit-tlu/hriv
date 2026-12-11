"""Tests for the authorized tile-delivery boundary (issues #1069 / #1064).

Covers the stateless tile-token module, token issuance at image
serialization time (``ImageOut``), the FastAPI-authorized tile route that
replaced the unauthenticated ``StaticFiles`` mount, and the nginx
``auth_request`` validator ``GET /api/tiles-auth``.
"""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
from fastapi import FastAPI, HTTPException
import jwt

import app.auth as auth
from app.routers import images as images_router
from app.routers import tiles as tiles_router
from app.schemas import ImageOut
from app.tile_tokens import (
    TileTokenError,
    append_tile_token,
    append_thumb_token,
    append_marker_thumb_token,
    issue_tile_token,
    issue_thumb_token,
    issue_marker_thumb_token,
    source_image_id_from_tile_url,
    validate_tile_token,
)


def _expired_token(source_image_id: int) -> str:
    payload = {
        "purpose": "tile",
        "sid": source_image_id,
        "exp": datetime.now(timezone.utc) - timedelta(minutes=1),
    }
    return jwt.encode(
        payload,
        auth.auth_settings.jwt_secret,
        algorithm=auth.auth_settings.jwt_algorithm,
    )


def _wrong_purpose_token(source_image_id: int) -> str:
    payload = {
        "purpose": "task-download",
        "sid": source_image_id,
        "exp": datetime.now(timezone.utc) + timedelta(minutes=5),
    }
    return jwt.encode(
        payload,
        auth.auth_settings.jwt_secret,
        algorithm=auth.auth_settings.jwt_algorithm,
    )


# ── tile_tokens module ────────────────────────────────────


def test_issue_and_validate_roundtrip() -> None:
    token = issue_tile_token(42)
    validate_tile_token(token, 42)  # does not raise


def test_validate_rejects_wrong_image_id_with_403() -> None:
    token = issue_tile_token(42)
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(token, 43)
    assert exc.value.status_code == 403


def test_validate_rejects_expired_token_with_401() -> None:
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(_expired_token(42), 42)
    assert exc.value.status_code == 401


def test_validate_rejects_tampered_token_with_401() -> None:
    token = issue_tile_token(42) + "x"
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(token, 42)
    assert exc.value.status_code == 401


def test_validate_rejects_wrong_purpose_with_401() -> None:
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(_wrong_purpose_token(42), 42)
    assert exc.value.status_code == 401


def test_source_image_id_from_tile_url() -> None:
    assert source_image_id_from_tile_url("/api/tiles/42/image.dzi") == 42
    assert (
        source_image_id_from_tile_url(
            "/api/tiles/7/image_files/12/3_4.jpeg?tile_token=abc"
        )
        == 7
    )
    assert source_image_id_from_tile_url("/api/tiles/abc/image.dzi") is None
    assert source_image_id_from_tile_url("/thumb.jpg") is None
    assert source_image_id_from_tile_url("/tiles/reorder-fixture/1") is None


def test_append_tile_token_tokenizes_tile_urls() -> None:
    url = append_tile_token("/api/tiles/42/image.dzi")
    assert url.startswith("/api/tiles/42/image.dzi?tile_token=")
    token = url.split("tile_token=", 1)[1]
    validate_tile_token(token, 42)


def test_append_tile_token_uses_ampersand_with_existing_query() -> None:
    url = append_tile_token("/api/tiles/42/image.dzi?v=1")
    assert url.startswith("/api/tiles/42/image.dzi?v=1&tile_token=")


def test_append_tile_token_replaces_existing_token_param() -> None:
    stale = append_tile_token("/api/tiles/42/image.dzi")
    refreshed = append_tile_token(stale)
    assert refreshed.count("tile_token=") == 1
    token = refreshed.split("tile_token=", 1)[1]
    validate_tile_token(token, 42)


def test_tile_token_ttl_is_bounded() -> None:
    from pydantic import ValidationError

    assert auth.AuthSettings(tile_token_ttl_minutes=1).tile_token_ttl_minutes == 1
    assert (
        auth.AuthSettings(tile_token_ttl_minutes=1440).tile_token_ttl_minutes == 1440
    )
    with pytest.raises(ValidationError):
        auth.AuthSettings(tile_token_ttl_minutes=0)
    with pytest.raises(ValidationError):
        auth.AuthSettings(tile_token_ttl_minutes=1441)


def test_append_tile_token_leaves_non_tile_urls_unchanged() -> None:
    assert append_tile_token("/thumb.jpg") == "/thumb.jpg"
    assert append_tile_token("/tiles/reorder-fixture/1") == "/tiles/reorder-fixture/1"


# ── Issuance at serialization time (ImageOut) ─────────────


def _make_image(
    id: int = 1,
    name: str = "test-img",
    category_id: int | None = None,
    active: bool = True,
    thumb: str = "/api/tiles/9/thumbnail.jpeg",
    tile_sources: str = "/api/tiles/9/image.dzi",
) -> SimpleNamespace:
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=id,
        name=name,
        thumb=thumb,
        tile_sources=tile_sources,
        category_id=category_id,
        home_collection_id=None,
        copyright=None,
        description=None,
        active=active,
        sort_order=0,
        metadata_=None,
        deleted_at=None,
        version=1,
        width=None,
        height=None,
        file_size=None,
        created_at=now,
        updated_at=now,
    )


def test_image_out_serialization_appends_tile_token() -> None:
    data = ImageOut.model_validate(_make_image()).model_dump()
    assert data["tile_sources"].startswith("/api/tiles/9/image.dzi?tile_token=")
    assert data["thumb"].startswith("/api/tiles/9/thumbnail.jpeg?tile_token=")
    validate_tile_token(data["tile_sources"].split("tile_token=", 1)[1], 9)
    validate_tile_token(data["thumb"].split("tile_token=", 1)[1], 9)


def test_image_out_serialization_keeps_non_tile_urls() -> None:
    img = _make_image(thumb="/thumb.jpg", tile_sources="/tiles/legacy/1")
    data = ImageOut.model_validate(img).model_dump()
    assert data["thumb"] == "/thumb.jpg"
    assert data["tile_sources"] == "/tiles/legacy/1"


def test_image_out_does_not_mutate_persisted_columns() -> None:
    img = _make_image()
    ImageOut.model_validate(img).model_dump()
    assert img.tile_sources == "/api/tiles/9/image.dzi"
    assert img.thumb == "/api/tiles/9/thumbnail.jpeg"


# ── End-to-end: issuance sits behind auth + visibility ────


def _make_user(
    role: str = "admin",
    programs: list | None = None,
    groups: list | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=1,
        role=role,
        email=f"{role}@example.com",
        programs=programs or [],
        groups=groups or [],
    )


def _images_test_app(user_role: str, db: AsyncMock) -> FastAPI:
    app = FastAPI()
    app.include_router(images_router.router, prefix="/api")

    async def override_db():
        yield db

    app.dependency_overrides[auth.get_current_user] = lambda: _make_user(user_role)
    app.dependency_overrides[images_router.get_db] = override_db
    return app


async def test_visible_student_receives_tokenized_urls() -> None:
    img = _make_image(id=1, category_id=None, active=True)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    # The location resolver's category scan (#2095) reads empty.
    empty = MagicMock()
    empty.scalars.return_value.all.return_value = []
    db.execute = AsyncMock(return_value=empty)

    transport = httpx.ASGITransport(app=_images_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/images/1")
    assert resp.status_code == 200
    body = resp.json()
    assert body["tile_sources"].startswith("/api/tiles/9/image.dzi?tile_token=")
    assert body["thumb"].startswith("/api/tiles/9/thumbnail.jpeg?tile_token=")
    validate_tile_token(body["tile_sources"].split("tile_token=", 1)[1], 9)


async def test_hidden_category_student_receives_no_token() -> None:
    """A student behind a hidden ancestor gets a 404, never a token."""
    img = _make_image(id=1, category_id=5)
    cat = SimpleNamespace(id=5, status="hidden", programs=[], groups=[], parent_id=None)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=[img, cat])

    transport = httpx.ASGITransport(app=_images_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/images/1")
    assert resp.status_code == 404
    assert "tile_token" not in resp.text


async def test_program_restricted_student_receives_no_token() -> None:
    """Wrong program → 404 on detail, no token in the response."""
    img = _make_image(id=1, category_id=5)
    cat = SimpleNamespace(
        id=5,
        status="active",
        programs=[SimpleNamespace(id=77)],
        groups=[],
        parent_id=None,
    )

    db = AsyncMock()
    db.get = AsyncMock(side_effect=[img, cat])

    transport = httpx.ASGITransport(app=_images_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/images/1")
    assert resp.status_code == 404
    assert "tile_token" not in resp.text


async def test_group_restricted_student_receives_no_token() -> None:
    """Wrong group → 404 on detail, no token in the response."""
    img = _make_image(id=1, category_id=5)
    cat = SimpleNamespace(
        id=5,
        status="active",
        programs=[],
        groups=[SimpleNamespace(id=88)],
        parent_id=None,
    )

    db = AsyncMock()
    db.get = AsyncMock(side_effect=[img, cat])

    transport = httpx.ASGITransport(app=_images_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/images/1")
    assert resp.status_code == 404
    assert "tile_token" not in resp.text


async def test_inactive_image_student_receives_no_token() -> None:
    img = _make_image(id=1, active=False)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)

    transport = httpx.ASGITransport(app=_images_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/images/1")
    assert resp.status_code == 404
    assert "tile_token" not in resp.text


async def test_list_images_student_only_visible_images_tokenized() -> None:
    """List responses carry tokens only for images that pass the filter."""
    imgs = [_make_image(id=1, active=True)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    # Visibility helper's categories query: no exclusions. Then the
    # collection-home scan (#2093): no collections.
    cat_result = MagicMock()
    cat_result.scalars.return_value.unique.return_value.all.return_value = []
    coll_result = MagicMock()
    coll_result.scalars.return_value.all.return_value = []

    # The location resolver's trailing category scan (#2095) reads empty.
    resolver_result = MagicMock()
    resolver_result.scalars.return_value.all.return_value = []

    db = AsyncMock()
    db.execute = AsyncMock(
        side_effect=[cat_result, coll_result, mock_result, resolver_result]
    )

    transport = httpx.ASGITransport(app=_images_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.get("/api/images/")
    assert resp.status_code == 200
    body = resp.json()
    assert len(body) == 1
    assert "tile_token=" in body[0]["tile_sources"]


# ── Tile route (StaticFiles replacement) ──────────────────


@pytest.fixture()
def tiles_app(tmp_path, monkeypatch: pytest.MonkeyPatch) -> FastAPI:
    tiles_dir = tmp_path / "tiles"
    image_dir = tiles_dir / "42"
    (image_dir / "image_files" / "0").mkdir(parents=True)
    (image_dir / "image.dzi").write_text("<?xml version='1.0'?><Image/>")
    (image_dir / "thumbnail.jpeg").write_bytes(b"\xff\xd8jpegdata")
    (image_dir / "markers").mkdir()
    (image_dir / "markers" / "7.jpg").write_bytes(b"\xff\xd8marker")
    (image_dir / "image_files" / "0" / "0_0.jpeg").write_bytes(b"\xff\xd8tile")
    # A file outside the image directory that traversal must not reach.
    (tiles_dir / "secret.txt").write_text("secret")
    monkeypatch.setattr(tiles_router.settings, "tiles_dir", str(tiles_dir))

    app = FastAPI()
    app.include_router(tiles_router.router, prefix="/api")
    return app


def _client(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    )


async def test_tile_route_without_token_returns_401(tiles_app: FastAPI) -> None:
    async with _client(tiles_app) as client:
        resp = await client.get("/api/tiles/42/image.dzi")
    assert resp.status_code == 401


async def test_tile_route_wrong_image_token_returns_403(tiles_app: FastAPI) -> None:
    token = issue_tile_token(43)
    async with _client(tiles_app) as client:
        resp = await client.get(f"/api/tiles/42/image.dzi?tile_token={token}")
    assert resp.status_code == 403


async def test_tile_route_expired_token_returns_401(tiles_app: FastAPI) -> None:
    token = _expired_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(f"/api/tiles/42/image.dzi?tile_token={token}")
    assert resp.status_code == 401


async def test_tile_route_serves_dzi_with_private_cache(tiles_app: FastAPI) -> None:
    token = issue_tile_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(f"/api/tiles/42/image.dzi?tile_token={token}")
    assert resp.status_code == 200
    assert resp.headers["content-type"].startswith("application/xml")
    assert resp.headers["cache-control"] == "private, max-age=2592000"
    assert "<Image/>" in resp.text


async def test_tile_route_serves_jpeg_tile(tiles_app: FastAPI) -> None:
    token = issue_tile_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(
            f"/api/tiles/42/image_files/0/0_0.jpeg?tile_token={token}"
        )
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/jpeg"
    assert resp.headers["cache-control"] == "private, max-age=2592000"


async def test_tile_route_missing_file_returns_404(tiles_app: FastAPI) -> None:
    token = issue_tile_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(f"/api/tiles/42/missing.jpeg?tile_token={token}")
    assert resp.status_code == 404


async def test_tile_route_blocks_path_traversal(tiles_app: FastAPI) -> None:
    token = issue_tile_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(
            f"/api/tiles/42/%2e%2e/secret.txt?tile_token={token}"
        )
    assert resp.status_code in (400, 404)
    assert "secret" not in resp.text


async def test_tile_route_traversal_helper_direct() -> None:
    """Belt-and-braces: the handler rejects traversal even if a raw ``..``
    path segment reaches it (bypassing HTTP-layer normalization)."""
    with pytest.raises(HTTPException) as exc:
        await tiles_router.serve_tile(
            42, "../secret.txt", tile_token=issue_tile_token(42)
        )
    assert exc.value.status_code == 404


@pytest.mark.parametrize(
    "bad_path",
    [
        "/etc/passwd",
        "..\\secret.txt",
        "image_files\\0\\0_0.jpeg",
        "image.dzi\x00.jpeg",
        "nested/../../secret.txt",
    ],
)
async def test_tile_route_rejects_suspicious_paths(bad_path: str) -> None:
    """Absolute paths, backslashes, null bytes and ``..`` segments → 404."""
    with pytest.raises(HTTPException) as exc:
        await tiles_router.serve_tile(
            42, bad_path, tile_token=issue_tile_token(42)
        )
    assert exc.value.status_code == 404


# ── GET /api/tiles-auth (nginx auth_request contract) ─────


@pytest.fixture()
def auth_app() -> FastAPI:
    app = FastAPI()
    app.include_router(tiles_router.router, prefix="/api")
    return app


async def test_tiles_auth_valid_token_in_original_uri_returns_204(
    auth_app: FastAPI,
) -> None:
    token = issue_tile_token(42)
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": f"/api/tiles/42/image.dzi?tile_token={token}"
            },
        )
    assert resp.status_code == 204


async def test_tiles_auth_valid_token_in_header_returns_204(
    auth_app: FastAPI,
) -> None:
    token = issue_tile_token(42)
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": "/api/tiles/42/image_files/0/0_0.jpeg",
                "X-Tile-Token": token,
            },
        )
    assert resp.status_code == 204


async def test_tiles_auth_valid_token_in_query_returns_204(
    auth_app: FastAPI,
) -> None:
    token = issue_tile_token(42)
    async with _client(auth_app) as client:
        resp = await client.get(
            f"/api/tiles-auth?tile_token={token}",
            headers={"X-Original-URI": "/api/tiles/42/image.dzi"},
        )
    assert resp.status_code == 204


async def test_tiles_auth_missing_original_uri_returns_401(
    auth_app: FastAPI,
) -> None:
    async with _client(auth_app) as client:
        resp = await client.get("/api/tiles-auth")
    assert resp.status_code == 401


async def test_tiles_auth_missing_token_returns_401(auth_app: FastAPI) -> None:
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={"X-Original-URI": "/api/tiles/42/image.dzi"},
        )
    assert resp.status_code == 401


async def test_tiles_auth_expired_token_returns_401(auth_app: FastAPI) -> None:
    token = _expired_token(42)
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": f"/api/tiles/42/image.dzi?tile_token={token}"
            },
        )
    assert resp.status_code == 401


async def test_tiles_auth_wrong_image_returns_403(auth_app: FastAPI) -> None:
    token = issue_tile_token(43)
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": f"/api/tiles/42/image.dzi?tile_token={token}"
            },
        )
    assert resp.status_code == 403


async def test_tiles_auth_non_tile_uri_returns_403(auth_app: FastAPI) -> None:
    token = issue_tile_token(42)
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": f"/api/admin/export?tile_token={token}"
            },
        )
    assert resp.status_code == 403


@pytest.mark.parametrize(
    ("original_uri", "expected"),
    [
        ("/api/tiles/42/image.dzi?tile_token=x", (42, "image.dzi")),
        ("/api/tiles/42/image_files/0/0_0.jpeg", (42, "image_files/0/0_0.jpeg")),
        ("/api/tiles/42/thumbnail.jpeg", (42, "thumbnail.jpeg")),
        ("/api/tiles/42", (42, "")),
        ("/api/tiles/%34%32/image%5Ffiles/0/0_0.jpeg", (42, "image_files/0/0_0.jpeg")),
        ("/api/tiles/42/%252e%252e/image.dzi", (42, "%2e%2e/image.dzi")),
        ("/api/tiles/42/../43/image.dzi", None),
        ("/api/tiles/42/%2e%2e/43/image.dzi", None),
        ("/api/tiles/42/./image.dzi", None),
        ("/api/tiles/42/", None),
        ("/api/tiles/42//image.dzi", None),
        ("/api/tiles/42/a\\b", None),
        ("/api/tiles/42/a%00b", None),
        ("/api/tiles/abc/image.dzi", None),
        ("/api/tiles/%D9%A4%D9%A2/image.dzi", None),
        ("/api/admin/export", None),
    ],
)
def test_tile_target_from_original_uri(
    original_uri: str, expected: tuple[int, str] | None
) -> None:
    assert tiles_router._tile_target_from_original_uri(original_uri) == expected


@pytest.mark.parametrize(
    "uri_path",
    [
        "/api/tiles/42/../43/image.dzi",
        "/api/tiles/42/%2e%2e/43/image.dzi",
        "/api/tiles/42/%2E%2e/43/image.dzi",
        "/api/tiles/42/.%2e/43/image.dzi",
        "/api/tiles/42%2f..%2f43/image.dzi",
        "/api/tiles/42/image_files/../../43/image.dzi",
        "/api/tiles/42/./image.dzi",
        "/api/tiles/42//image.dzi",
        "/api/tiles//42/image.dzi",
        "/api/tiles/42/image_files\\..\\..\\43/image.dzi",
        "/api/tiles/42/image%5c..%5c..%5c43/image.dzi",
        "/api/tiles/42/image.dzi%00",
        "/api/tiles/%D9%A4%D9%A2/image.dzi",
    ],
)
async def test_tiles_auth_rejects_dot_segment_and_suspicious_paths(
    auth_app: FastAPI, uri_path: str
) -> None:
    # nginx serves the decoded, dot-segment-resolved path, so a token for
    # image 42 must never authorize a raw URI that resolves elsewhere.
    token = issue_tile_token(42)
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={"X-Original-URI": f"{uri_path}?tile_token={token}"},
        )
    assert resp.status_code == 403


async def test_tiles_auth_decodes_percent_encoded_path_like_nginx(
    auth_app: FastAPI,
) -> None:
    # nginx decodes ``%34%33`` to ``43`` before serving, so the validator
    # must bind the token to 43, not accept a token for another image.
    async with _client(auth_app) as client:
        allowed = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": (
                    f"/api/tiles/%34%33/image.dzi?tile_token={issue_tile_token(43)}"
                )
            },
        )
        denied = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": (
                    f"/api/tiles/%34%33/image.dzi?tile_token={issue_tile_token(42)}"
                )
            },
        )
    assert allowed.status_code == 204
    assert denied.status_code == 403


# ── Thumbnail-only tokens (issue #1609) ───────────────────
#
# ``purpose="thumb"`` tokens are issued for category card covers so the
# thumbnail renders even when the pinned image is hidden from the viewer.
# They must authorize ``thumbnail.jpeg`` only — never ``image.dzi`` or
# ``image_files/...`` tiles.


def test_thumb_token_validates_thumbnail_path() -> None:
    token = issue_thumb_token(42)
    validate_tile_token(token, 42, "thumbnail.jpeg")


def test_thumb_token_validates_marker_and_serializes_thumb_purpose() -> None:
    url = append_marker_thumb_token("/api/tiles/42/markers/7.jpg?tile_token=stale")
    assert "?tile_token=" in url
    token = url.split("tile_token=")[1]
    payload = jwt.decode(token, auth.auth_settings.jwt_secret, algorithms=[auth.auth_settings.jwt_algorithm])
    assert payload["purpose"] == "thumb" and payload["mid"] == 7
    validate_tile_token(token, 42, "markers/7.jpg")
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(token, 43, "markers/7.jpg")
    assert exc.value.status_code == 403


@pytest.mark.parametrize("path", [
    "markers/8.jpg", "thumbnail.jpeg", "image_files/0/0_0.jpeg",
    "markers/../thumbnail.jpeg", "markers/07.jpg",
])
def test_marker_token_rejects_other_paths(path: str) -> None:
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(issue_marker_thumb_token(42, 7), 42, path)
    assert exc.value.status_code == 403


@pytest.mark.parametrize("mid", [None, True, "7", 7.0, 0, -1])
def test_marker_token_rejects_malformed_claim(mid) -> None:
    token = jwt.encode(
        {"purpose": "thumb", "sid": 42, "mid": mid,
         "exp": datetime.now(timezone.utc) + timedelta(minutes=5)},
        auth.auth_settings.jwt_secret, algorithm=auth.auth_settings.jwt_algorithm,
    )
    for path in ("markers/7.jpg", "thumbnail.jpeg"):
        with pytest.raises(TileTokenError) as exc:
            validate_tile_token(token, 42, path)
        assert exc.value.status_code == 403


@pytest.mark.parametrize("mid", [True, "7", 0, -1])
def test_marker_token_mint_rejects_invalid_id(mid) -> None:
    with pytest.raises(ValueError):
        issue_marker_thumb_token(42, mid)


def test_legacy_iid_marker_token_keeps_crop_scope() -> None:
    # Tokens minted before the Marker rename carry ``iid``; they stay bound
    # to their single JPEG rather than widening to the whole-image thumb.
    token = jwt.encode(
        {"purpose": "thumb", "sid": 42, "iid": 7,
         "exp": datetime.now(timezone.utc) + timedelta(minutes=5)},
        auth.auth_settings.jwt_secret, algorithm=auth.auth_settings.jwt_algorithm,
    )
    validate_tile_token(token, 42, "markers/7.jpg")
    for denied in ("thumbnail.jpeg", "markers/8.jpg", "image_files/0/0_0.jpeg"):
        with pytest.raises(TileTokenError) as exc:
            validate_tile_token(token, 42, denied)
        assert exc.value.status_code == 403


@pytest.mark.parametrize("url", ["", "/thumb.jpg", "/api/tiles/42/thumbnail.jpeg", "/api/tiles/42/markers/../7.jpg"])
def test_marker_tokenize_nonmatching_urls_unchanged(url: str) -> None:
    assert append_marker_thumb_token(url) == url


@pytest.mark.parametrize(
    "path",
    [
        "image.dzi",
        "image_files/0/0_0.jpeg",
        "thumbnail.jpeg.dzi",
        "image_files/0/thumbnail.jpega",
        # Exact-match rule: nested paths ending in thumbnail.jpeg are tile
        # paths, not the thumbnail.
        "foo/thumbnail.jpeg",
        "image_files/0/thumbnail.jpeg",
        "markers/../x",
        "markers/../thumbnail.jpeg",
        "markers/%2e%2e/thumbnail.jpeg",
        "markers/7.jpg/extra",
        "markers/-1.jpg",
        "markers/name.jpg",
        "markers/7.jpg",
    ],
)
def test_thumb_token_rejects_tile_paths_with_403(path: str) -> None:
    token = issue_thumb_token(42)
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(token, 42, path)
    assert exc.value.status_code == 403


def test_thumb_token_rejects_missing_path_with_403() -> None:
    token = issue_thumb_token(42)
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(token, 42)
    assert exc.value.status_code == 403


def test_thumb_token_wrong_image_id_returns_403() -> None:
    token = issue_thumb_token(42)
    with pytest.raises(TileTokenError) as exc:
        validate_tile_token(token, 43, "thumbnail.jpeg")
    assert exc.value.status_code == 403


def test_tile_token_still_validates_all_paths() -> None:
    token = issue_tile_token(42)
    validate_tile_token(token, 42, "thumbnail.jpeg")
    validate_tile_token(token, 42, "image.dzi")
    validate_tile_token(token, 42, "image_files/0/0_0.jpeg")
    validate_tile_token(token, 42)  # path optional for tile tokens


def test_append_thumb_token_issues_thumb_purpose() -> None:
    url = append_thumb_token("/api/tiles/42/thumbnail.jpeg")
    assert url.startswith("/api/tiles/42/thumbnail.jpeg?tile_token=")
    token = url.split("tile_token=", 1)[1]
    payload = jwt.decode(
        token,
        auth.auth_settings.jwt_secret,
        algorithms=[auth.auth_settings.jwt_algorithm],
    )
    assert payload["purpose"] == "thumb"
    assert payload["sid"] == 42
    validate_tile_token(token, 42, "thumbnail.jpeg")


def test_append_thumb_token_leaves_non_tile_urls_unchanged() -> None:
    assert append_thumb_token("/thumb.jpg") == "/thumb.jpg"
    assert append_thumb_token("/tiles/reorder-fixture/1") == "/tiles/reorder-fixture/1"


async def test_tile_route_thumb_token_serves_thumbnail(
    tiles_app: FastAPI,
) -> None:
    token = issue_thumb_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(
            f"/api/tiles/42/thumbnail.jpeg?tile_token={token}"
        )
    assert resp.status_code == 200
    assert resp.headers["content-type"] == "image/jpeg"


async def test_tile_route_thumb_token_rejects_dzi(tiles_app: FastAPI) -> None:
    token = issue_thumb_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(f"/api/tiles/42/image.dzi?tile_token={token}")
    assert resp.status_code == 403


async def test_tile_route_thumb_token_serves_marker(tiles_app: FastAPI) -> None:
    token = issue_marker_thumb_token(42, 7)
    async with _client(tiles_app) as client:
        response = await client.get(f"/api/tiles/42/markers/7.jpg?tile_token={token}")
    assert response.status_code == 200
    assert response.content == b"\xff\xd8marker"
    assert response.headers["content-type"] == "image/jpeg"


async def test_tile_route_thumb_token_rejects_image_files(
    tiles_app: FastAPI,
) -> None:
    token = issue_thumb_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(
            f"/api/tiles/42/image_files/0/0_0.jpeg?tile_token={token}"
        )
    assert resp.status_code == 403


async def test_tile_route_thumb_token_rejects_nested_thumbnail(
    tiles_app: FastAPI,
) -> None:
    """A nested ``.../thumbnail.jpeg`` is a tile path — exact match only."""
    token = issue_thumb_token(42)
    async with _client(tiles_app) as client:
        resp = await client.get(
            f"/api/tiles/42/image_files/0/thumbnail.jpeg?tile_token={token}"
        )
    assert resp.status_code == 403


async def test_tiles_auth_thumb_token_allows_thumbnail(
    auth_app: FastAPI,
) -> None:
    token = issue_thumb_token(42)
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": (
                    f"/api/tiles/42/thumbnail.jpeg?tile_token={token}"
                )
            },
        )
    assert resp.status_code == 204


@pytest.mark.parametrize("path,status", [
    ("markers/7.jpg", 204),
    ("markers/8.jpg", 403),
    ("thumbnail.jpeg", 403),
    ("image_files/0/0_0.jpeg", 403),
    ("markers/../thumbnail.jpeg", 403),
    ("markers/%2e%2e/thumbnail.jpeg", 403),
    ("markers/../image_files/0/0_0.jpeg", 403),
])
async def test_tiles_auth_marker_paths(auth_app: FastAPI, path: str, status: int) -> None:
    token = issue_marker_thumb_token(42, 7)
    async with _client(auth_app) as client:
        response = await client.get(
            "/api/tiles-auth",
            headers={"X-Original-URI": f"/api/tiles/42/{path}?tile_token={token}"},
        )
    assert response.status_code == status


@pytest.mark.parametrize(
    "uri_path",
    [
        "/api/tiles/42/image.dzi",
        "/api/tiles/42/image_files/0/0_0.jpeg",
        "/api/tiles/42/image_files/0/thumbnail.jpeg",
        "/api/tiles/42/markers/7.jpg",
    ],
)
async def test_tiles_auth_thumb_token_rejects_tile_paths(
    auth_app: FastAPI, uri_path: str
) -> None:
    token = issue_thumb_token(42)
    async with _client(auth_app) as client:
        resp = await client.get(
            "/api/tiles-auth",
            headers={
                "X-Original-URI": f"{uri_path}?tile_token={token}"
            },
        )
    assert resp.status_code == 403
