"""Admin-only recycle-bin API: list, restore, purge (epic #2084 sub-issue 3).

Every endpoint answers 404 while ``RECYCLE_BIN_ENABLED`` is off — the bin
does not exist without the flag. Instructors can delete (binning) images but
never see, restore or purge them (epic decision 3).
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import admin_access_opt_in, require_role
from ..database import get_db, settings
from ..models import Image, User
from ..recycle_bin import (
    category_path_map,
    hard_delete_images,
    restore_images,
)
from ..schemas import (
    RecycleBinImagesPageOut,
    RecycleBinImageOut,
    RecycleBinPurgeRequest,
    RecycleBinRestoreOut,
    RecycleBinRestoreRequest,
)

router = APIRouter(prefix="/admin/recycle-bin", tags=["admin"])

_admin = Annotated[User, Depends(require_role("admin"))]


def _require_recycle_bin() -> None:
    """The bin is not part of the API surface while the flag is off."""
    if not settings.recycle_bin_enabled:
        raise HTTPException(status_code=404, detail="Not found")


async def _lock_binned_images(db: AsyncSession, image_ids: list[int]) -> list[Image]:
    """Load-and-lock rows that must all be present and binned (404 otherwise).

    Locking in id order serializes restore against purge of the same image:
    whoever arrives second re-reads post-commit state and finds the row
    missing or no longer binned.
    """
    rows = list(
        (
            await db.execute(
                select(Image)
                .where(Image.id.in_(image_ids), Image.deleted_at.is_not(None))
                .order_by(Image.id)
                .with_for_update()
            )
        ).scalars()
    )
    if len(rows) != len(set(image_ids)):
        raise HTTPException(
            status_code=404, detail="One or more images not found in the recycle bin"
        )
    return rows


@router.get("/images", response_model=RecycleBinImagesPageOut)
async def list_recycle_bin_images(
    _user: _admin,
    db: AsyncSession = Depends(get_db),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
) -> RecycleBinImagesPageOut:
    _require_recycle_bin()
    total = await db.scalar(
        select(func.count()).select_from(Image).where(Image.deleted_at.is_not(None))
    )
    rows = (
        await db.execute(
            select(Image, User.name)
            .outerjoin(User, User.id == Image.deleted_by_user_id)
            .where(Image.deleted_at.is_not(None))
            .order_by(Image.deleted_at.desc(), Image.id.desc())
            .limit(limit)
            .offset(offset)
        )
    ).all()
    paths = await category_path_map(
        db, {img.category_id for img, _ in rows if img.category_id is not None}
    )
    items = []
    for img, deleter_name in rows:
        if img.category_id is not None:
            # A category the image was filed in but that no longer exists
            # leaves only the label snapshotted at deletion time.
            location = paths.get(img.category_id) or img.deleted_from_label
        else:
            # SET NULL after binning (the category was deleted since) — the
            # label snapshot still says where the image came from; no label
            # at all means it was binned at the Browse root.
            location = img.deleted_from_label or None
        items.append(
            RecycleBinImageOut(
                id=img.id,
                name=img.name,
                thumb=img.thumb or None,
                original_location=location,
                deleted_by=deleter_name,
                deleted_at=img.deleted_at,
                file_size=img.file_size,
            )
        )
    return RecycleBinImagesPageOut(items=items, total=total or 0)


@router.post("/images/restore", response_model=RecycleBinRestoreOut)
async def restore_recycle_bin_images(
    body: RecycleBinRestoreRequest,
    user: _admin,
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> RecycleBinRestoreOut:
    _require_recycle_bin()
    images = await _lock_binned_images(db, body.image_ids)
    outcome = await restore_images(
        db,
        images,
        destination_given="category_id" in body.model_fields_set,
        category_id=body.category_id,
        user=user,
        admin_access=admin_access,
        fallback_given="fallback_category_id" in body.model_fields_set,
        fallback_category_id=body.fallback_category_id,
    )
    return RecycleBinRestoreOut(
        restored=outcome.restored,
        dropped_memberships=outcome.dropped_memberships,
    )


@router.delete("/images", status_code=204)
async def purge_recycle_bin_images(
    body: RecycleBinPurgeRequest,
    user: _admin,
    x_client_synthetic: Annotated[bool, Header(alias="X-Client-Synthetic")] = False,
    db: AsyncSession = Depends(get_db),
) -> None:
    """Permanent deletion through the existing hard-delete path, plus the
    image's files — the audit difference documented in the PR."""
    _require_recycle_bin()
    if body.all:
        image_ids = list(
            (
                await db.execute(
                    select(Image.id).where(Image.deleted_at.is_not(None))
                )
            ).scalars()
        )
        if not image_ids:
            return
    else:
        image_ids = body.image_ids or []
    images = await _lock_binned_images(db, image_ids)
    await hard_delete_images(
        db, images, user=user, client_synthetic=x_client_synthetic, purge_files=True
    )
