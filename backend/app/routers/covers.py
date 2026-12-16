"""Thumbnail-only reads using a version-scoped cover credential."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from fastapi.security.utils import get_authorization_scheme_param
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..custom_covers import validate_cover_token
from ..database import get_db, settings
from ..models import Category, Collection

router = APIRouter(prefix="/covers", tags=["covers"])


@router.get("/{kind}/{owner_id}/{key}", response_class=Response)
async def get_cover(
    kind: Literal["categories", "collections"], owner_id: int, key: str,
    authorization: Annotated[str | None, Header()] = None,
    db: AsyncSession = Depends(get_db),
) -> Response:
    if kind == "collections" and not settings.collections_enabled:
        raise HTTPException(404, "Not Found")
    scheme, token = get_authorization_scheme_param(authorization)
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "Cover token required")
    validate_cover_token(f"/api/covers/{kind}/{owner_id}/{key}", token)
    model = Category if kind == "categories" else Collection
    jpeg = await db.scalar(
        select(model.custom_cover_jpeg).where(
            model.id == owner_id, model.custom_cover_key == key,
        )
    )
    if not jpeg:
        raise HTTPException(404, "Cover not found")
    return Response(jpeg, media_type="image/jpeg", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })
