"""Thumbnail-only reads for signed Browse cover URLs used by img elements."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.ext.asyncio import AsyncSession

from ..custom_covers import serve_cover
from ..database import get_db, settings
from ..models import Category, Collection

router = APIRouter(prefix="/covers", tags=["covers"])


@router.get("/{kind}/{owner_id}", response_class=Response)
async def get_cover(
    kind: Literal["categories", "collections"], owner_id: int, token: str = "",
    db: AsyncSession = Depends(get_db),
) -> Response:
    if kind == "collections" and not settings.collections_enabled:
        raise HTTPException(404, "Not Found")
    model = Category if kind == "categories" else Collection
    return await serve_cover(db, model, owner_id, token)
