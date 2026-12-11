"""Collection homes (epic #2091): write-side helpers for homing images.

The read side ("may this viewer open this image") lives in
``visibility.py``. This module owns the write side (#2094):

- one home-eligibility validator (epic rule 8) used by every destination
  write — upload, bulk import, Move Image and Bulk Edit;
- the membership invariant (epic rule 6): a homed image is always a member
  of its home collection, created in the same transaction, and it leaves
  only by Move (decision 8);
- the level/ownership guards (decision 11): a collection that holds images
  can never become Private or student-only-owned.

All behaviour is behind ``COLLECTION_HOMES_ENABLED``; with the flag off any
request naming a collection home is a 422 (``collection_homes_disabled``).
"""

from fastapi import HTTPException
from sqlalchemy import func, select, update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from .authz import can_edit_collection
from .database import settings
from .models import Collection, CollectionImage, Image, SourceImage, User

# Stable machine-readable codes the UI keys on (mirrors the
# ``private_collection_filed`` convention in routers/collections.py).
COLLECTION_HOMES_DISABLED = "collection_homes_disabled"
INVALID_HOME_COLLECTION = "invalid_home_collection"
MOVE_REQUIRED = "move_required"
COLLECTION_HOLDS_IMAGES = "collection_holds_images"


def collection_homes_disabled_detail() -> dict:
    """422 detail when a request names a collection home while the flag is off."""
    return {
        "code": COLLECTION_HOMES_DISABLED,
        "message": "Collection homes are not enabled on this deployment",
    }


def invalid_home_collection_detail(message: str, collection_id: int) -> dict:
    """422 detail for an epic-rule-8 violation: the named collection cannot
    be a home. ``message`` names the specific rule broken."""
    return {
        "code": INVALID_HOME_COLLECTION,
        "message": message,
        "collection_id": collection_id,
    }


def move_required_detail(image_ids: list[int]) -> dict:
    """422 detail when a write would remove a homed member other than by
    Move Image (epic decision 8)."""
    return {
        "code": MOVE_REQUIRED,
        "message": (
            "An image homed in this collection leaves only by Move Image — "
            "it cannot be removed from the member list directly"
        ),
        "image_ids": sorted(image_ids),
    }


def collection_holds_images_detail(message: str, **context: object) -> dict:
    """422 detail for decision-11 guards: the collection holds images, so
    the requested level/ownership change is not allowed."""
    return {
        "code": COLLECTION_HOLDS_IMAGES,
        "message": message,
        **context,
    }


def home_eligibility_error(collection: Collection) -> str | None:
    """Return why *collection* cannot be a home (epic rule 8), or ``None``.

    Only ``sequence`` collections owned by an admin or instructor user (or
    by a program) that are not Private may hold images. Pure predicate so
    the picker-side checks and the validator share one rule.
    """
    if collection.type != "sequence":
        return "Only sequence collections can hold images"
    if collection.visibility == "private":
        return "A collection that holds images can never be Private"
    if collection.owner_program_id is not None:
        return None
    if any(o.role in ("admin", "instructor") for o in collection.owners):
        return None
    return (
        "Only collections owned by an admin or instructor (or by a "
        "program) can hold images"
    )


async def validate_home_collection(
    db: AsyncSession, user: User, home_collection_id: int
) -> Collection:
    """Resolve and validate a collection as a home destination for *user*.

    422 ``collection_homes_disabled`` while the flag is off; 422
    ``invalid_home_collection`` when the collection is missing or fails
    epic rule 8; 403 when the caller may not edit it (homing writes its
    member list, so edit authority is the right bar).
    """
    if not settings.collection_homes_enabled:
        raise HTTPException(
            status_code=422, detail=collection_homes_disabled_detail()
        )
    collection = (
        await db.execute(
            select(Collection)
            .options(selectinload(Collection.owners))
            .where(Collection.id == home_collection_id)
        )
    ).scalars().one_or_none()
    if collection is None:
        raise HTTPException(
            status_code=422,
            detail=invalid_home_collection_detail(
                f"Collection {home_collection_id} does not exist",
                home_collection_id,
            ),
        )
    reason = home_eligibility_error(collection)
    if reason is not None:
        raise HTTPException(
            status_code=422,
            detail=invalid_home_collection_detail(reason, home_collection_id),
        )
    if not can_edit_collection(user, collection):
        raise HTTPException(
            status_code=403, detail="You may not edit this collection"
        )
    return collection


async def collection_holds_images(db: AsyncSession, collection_id: int) -> bool:
    """True when the collection holds images now or has in-flight uploads
    homed to it.

    The in-flight half closes the race between upload validation and
    processing completion: without it a collection could be made Private
    (or student-only-owned) in the seconds before its first homed image
    lands.
    """
    homed = await db.scalar(
        select(
            select(Image.id)
            .where(Image.home_collection_id == collection_id)
            .exists()
        )
    )
    if homed:
        return True
    inflight = await db.scalar(
        select(
            select(SourceImage.id)
            .where(
                SourceImage.home_collection_id == collection_id,
                SourceImage.status.in_(("pending", "processing")),
            )
            .exists()
        )
    )
    return bool(inflight)


async def ensure_home_membership(
    db: AsyncSession, image: Image, collection_id: int
) -> None:
    """Guarantee the rule-6 invariant: *image* is a member of its home.

    Creates the ``collection_images`` row appended to the end of the member
    order when absent; an already-linked image keeps its existing row and
    position. Bumps the collection's ``version`` only when membership
    actually changes.
    """
    link = await db.scalar(
        select(CollectionImage.id).where(
            CollectionImage.collection_id == collection_id,
            CollectionImage.image_id == image.id,
        )
    )
    if link is not None:
        return
    next_position = await db.scalar(
        select(
            func.coalesce(func.max(CollectionImage.sort_order) + 1, 0)
        ).where(CollectionImage.collection_id == collection_id)
    )
    db.add(
        CollectionImage(
            collection_id=collection_id,
            image_id=image.id,
            sort_order=next_position,
        )
    )
    await db.execute(
        sql_update(Collection)
        .where(Collection.id == collection_id)
        .values(version=Collection.version + 1)
    )


async def drop_home_membership(
    db: AsyncSession, image: Image, *, keep_link: bool
) -> None:
    """Undo the rule-6 invariant on move-out: the homed membership row is
    removed unless the request keeps the image as a linked member."""
    if keep_link or image.home_collection_id is None:
        return
    home_id = image.home_collection_id
    link = await db.scalar(
        select(CollectionImage).where(
            CollectionImage.collection_id == home_id,
            CollectionImage.image_id == image.id,
        )
    )
    if link is not None:
        await db.delete(link)
    await db.execute(
        sql_update(Collection)
        .where(Collection.id == home_id)
        .values(version=Collection.version + 1)
    )


def dropped_homed_member_ids(
    collection: Collection, kept_image_ids: set[int]
) -> set[int]:
    """Membership rows the write would drop that are homed in *collection*.

    Pure predicate over the already-loaded ``image_links``; the router
    raises ``move_required`` when it returns non-empty. Callers must pass
    the full kept set — submitted ids plus retained members the caller
    cannot view — so retention never reads as removal.
    """
    return {
        link.image_id
        for link in collection.image_links
        if link.image is not None
        and link.image.home_collection_id == collection.id
        and link.image_id not in kept_image_ids
    }
