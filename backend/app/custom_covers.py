"""Standalone Browse covers. Only a bounded JPEG survives the PATCH."""

import asyncio
import base64
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import jwt
import pyvips
from fastapi import HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .auth import auth_settings
from .models import Category, Collection

MAX_BYTES = 5 * 1024 * 1024
MAX_EDGE = 512
CoverOwner = Category | Collection


def _thumbnail(data_url: str) -> bytes:
    header, _, encoded = data_url.partition(",")
    loaders = {
        "data:image/jpeg;base64": pyvips.Image.jpegload_buffer,
        "data:image/png;base64": pyvips.Image.pngload_buffer,
        "data:image/webp;base64": pyvips.Image.webpload_buffer,
    }
    if header not in loaders:
        raise HTTPException(422, "Choose a JPEG, PNG or WebP cover image.")
    try:
        if len(encoded) > 4 * ((MAX_BYTES + 2) // 3):
            raise HTTPException(413, "Cover images must be 5 MB or smaller.")
        raw = base64.b64decode(encoded, validate=True)
        if len(raw) > MAX_BYTES:
            raise HTTPException(413, "Cover images must be 5 MB or smaller.")
        image = loaders[header](raw, fail_on="error")
        if image.width * image.height > 25_000_000 or max(image.width, image.height) > 16384:
            raise HTTPException(422, "Cover image dimensions are too large.")
        thumb = image.thumbnail_image(MAX_EDGE, height=MAX_EDGE, size="down")
        if thumb.hasalpha():
            thumb = thumb.flatten(background=[255, 255, 255])
        return thumb.jpegsave_buffer(Q=85, strip=True)
    except (ValueError, pyvips.Error) as exc:
        raise HTTPException(422, "Could not read the cover image.") from exc


async def prepare_cover(data_url: str | None) -> bytes | None:
    return await asyncio.to_thread(_thumbnail, data_url) if data_url is not None else None


def set_cover(owner: CoverOwner, jpeg: bytes | None) -> None:
    owner.custom_cover_key = uuid4().hex if jpeg else None
    owner.custom_cover_jpeg = jpeg


async def copy_cover(db: AsyncSession, source: CoverOwner, target: CoverOwner) -> None:
    await db.refresh(source, ["custom_cover_jpeg"])
    set_cover(target, source.custom_cover_jpeg)


def export_cover(owner: CoverOwner) -> dict[str, str]:
    if not getattr(owner, "custom_cover_key", None):
        return {}
    return {"custom_cover": base64.b64encode(owner.custom_cover_jpeg).decode("ascii")}


def import_cover(owner: CoverOwner, row: dict) -> None:
    if row.get("custom_cover"):
        jpeg = base64.b64decode(row["custom_cover"], validate=True)
        if len(jpeg) > MAX_BYTES or not jpeg.startswith(b"\xff\xd8\xff"):
            raise ValueError("Invalid custom cover in database archive")
        set_cover(owner, jpeg)


def cover_url(owner: CoverOwner) -> str | None:
    """Issue only for a visible owner. Replacing the JPEG retires its URL."""
    key = getattr(owner, "custom_cover_key", None)
    if not key:
        return None
    path = f"/api/covers/{owner.__tablename__}/{owner.id}"
    token = jwt.encode(
        {
            "purpose": "custom_cover",
            "path": path,
            "key": key,
            "exp": datetime.now(timezone.utc) + timedelta(minutes=auth_settings.tile_token_ttl_minutes),
        },
        auth_settings.jwt_secret, algorithm=auth_settings.jwt_algorithm,
    )
    return f"{path}?token={token}"


async def serve_cover(
    db: AsyncSession, model: type[Category] | type[Collection], owner_id: int, token: str,
) -> Response:
    try:
        payload = jwt.decode(
            token, auth_settings.jwt_secret, algorithms=[auth_settings.jwt_algorithm],
            options={"require": ["exp", "key"]},
        )
    except jwt.PyJWTError as exc:
        raise HTTPException(401, "Invalid or expired cover token") from exc
    path = f"/api/covers/{model.__tablename__}/{owner_id}"
    if payload.get("purpose") != "custom_cover" or payload.get("path") != path:
        raise HTTPException(403, "Token does not match this cover")
    jpeg = await db.scalar(select(model.custom_cover_jpeg).where(
        model.id == owner_id, model.custom_cover_key == payload["key"],
    ))
    if not jpeg:
        raise HTTPException(404, "Cover not found")
    return Response(jpeg, media_type="image/jpeg", headers={
        "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff",
    })
