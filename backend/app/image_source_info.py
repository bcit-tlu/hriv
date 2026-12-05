import os

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from .models import SourceImage, User
from .schemas import ImageSourceInfoOut

# Only staff who manage images see who uploaded them.
UPLOADER_NAME_ROLES = ("admin", "instructor")


async def uploader_names_by_image(db: AsyncSession) -> dict[int, str]:
    """Map image id -> uploader name of its latest completed source, in one query.

    Same source as ``build_image_source_info``; images whose latest completed
    source has no (or a deleted) uploader are absent.
    """
    latest = (
        select(func.max(SourceImage.id))
        .where(SourceImage.status == "completed", SourceImage.image_id.is_not(None))
        .group_by(SourceImage.image_id)
    )
    rows = await db.execute(
        select(SourceImage.image_id, User.name)
        .join(User, User.id == SourceImage.uploaded_by)
        .where(SourceImage.id.in_(latest))
    )
    return {image_id: name for image_id, name in rows.all()}


async def latest_completed_source(db: AsyncSession, image_id: int) -> SourceImage | None:
    stmt = (
        select(SourceImage)
        .where(SourceImage.image_id == image_id, SourceImage.status == "completed")
        .order_by(SourceImage.id.desc())
        .limit(1)
    )
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def build_image_source_info(
    db: AsyncSession, image_id: int, viewer: User
) -> ImageSourceInfoOut:
    src = await latest_completed_source(db, image_id)
    if src is None:
        return ImageSourceInfoOut()

    uploaded_by_name = None
    uploaded_by_role = None
    if viewer.role in UPLOADER_NAME_ROLES and src.uploaded_by is not None:
        uploader = await db.get(User, src.uploaded_by)
        if uploader is not None:
            uploaded_by_name = uploader.name
            uploaded_by_role = uploader.role

    file_type = os.path.splitext(src.original_filename)[1].lstrip(".").upper() or None
    return ImageSourceInfoOut(
        original_filename=src.original_filename,
        file_type=file_type,
        uploaded_by_name=uploaded_by_name,
        uploaded_by_role=uploaded_by_role,
    )
