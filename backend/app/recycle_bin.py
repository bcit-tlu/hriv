"""Recycle-bin behavior: soft delete, restore, and purge (epic #2084).

Image delete endpoints bin rows instead of hard-deleting them; the
admin-only bin API lists, restores and purges them. While binned, a row is
invisible everywhere (sub-issue 2); restore clears the three bin columns
and returns everything that was kept — annotations, measurements, Markers
and collection memberships. Purge is the pre-bin hard delete plus removal
of the image's files (see the file audit in the PR).
"""

import asyncio
import dataclasses
import logging
import os
import shutil
from collections.abc import Sequence
from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import Text, cast, func, literal, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from .auth_events import actor_log_fields
from .board_memberships import bump_board_membership_versions
from .browse_state import bump_browse_revision
from .collection_homes import (
    ensure_home_membership,
    home_eligibility_error,
    validate_home_collection,
)
from .collection_slots import cleanup_slot_thumbs, image_slot_thumbs
from .collection_views import image_ids_in_collections
from .database import settings
from .marker_thumbs import remove_image_marker_thumbnails
from .models import (
    SYNCHRONIZED_COLLECTION_MAX_IMAGES,
    Category,
    Collection,
    CollectionImage,
    Image,
    SourceImage,
    User,
    collection_owners,
)
from .tile_order import bump_scopes, scope_key_for
from .visibility import live_images_clause

logger = logging.getLogger(__name__)

CATEGORY_PATH_SEPARATOR = " › "

# 422 detail code the UI keys on when a restore names no destination and the
# image's original category is gone.
ORIGINAL_CATEGORY_MISSING = "original_category_missing"


def _category_paths_cte():
    """Recursive CTE of ``(id, path)``, e.g. ``Hematology › Blood films``.

    Twin of the one in ``routers/measurements.py`` — kept local so the bin
    never imports a router's private helper.
    """
    root = (
        select(Category.id.label("id"), cast(Category.label, Text).label("path"))
        .where(Category.parent_id.is_(None))
        .cte("category_paths", recursive=True)
    )
    child = Category.__table__.alias()
    return root.union_all(
        select(
            child.c.id,
            cast(root.c.path + literal(CATEGORY_PATH_SEPARATOR) + child.c.label, Text),
        ).join(root, child.c.parent_id == root.c.id)
    )


async def category_path_map(db: AsyncSession, category_ids: set[int]) -> dict[int, str]:
    """Live ``category_id -> "A › B"`` path for the given ids (missing ids absent)."""
    if not category_ids:
        return {}
    paths = _category_paths_cte()
    rows = await db.execute(
        select(paths.c.id, paths.c.path).where(paths.c.id.in_(category_ids))
    )
    return {row.id: row.path for row in rows}


async def soft_delete_images(
    db: AsyncSession,
    images: Sequence[Image],
    *,
    user: User,
    client_synthetic: bool = False,
    bump_browse: bool = True,
    commit: bool = True,
) -> None:
    """Bin rows instead of deleting them: set the three columns, keep files.

    Same side effects as a hard delete that still apply — board membership
    versions and the browse revision bump — but Marker and slot thumbnails
    are kept because restore needs them. ``category_id`` is left untouched so
    Restore knows the original home; a homed image's ``home_collection_id``
    instead moves to the ``deleted_from_home_collection_id`` tombstone (the
    RESTRICT key must never pin the collection against deletion), and its
    label snapshot becomes "<category path> › <collection name>".

    ``bump_browse=False`` / ``commit=False`` let a caller fold the binning
    into a larger transaction with its own lock ordering (category delete
    bumps the browse revision after the category row lock).
    """
    ids = [img.id for img in images]
    paths = await category_path_map(
        db, {img.category_id for img in images if img.category_id is not None}
    )
    # Homed images (epic #2091/#2096): the bin remembers the home collection
    # in ``deleted_from_home_collection_id`` and NULLs the live FK so the
    # binned row never pins the collection against deletion (RESTRICT). The
    # display label becomes "<filing path> › <collection name>".
    home_ids = {
        img.home_collection_id for img in images if img.home_collection_id is not None
    }
    homes: dict[int, Collection] = {}
    if home_ids:
        homes = {
            coll.id: coll
            for coll in (
                await db.execute(
                    select(Collection).where(Collection.id.in_(home_ids))
                )
            ).scalars().all()
        }
    home_paths = await category_path_map(
        db, {c.category_id for c in homes.values() if c.category_id is not None}
    )
    browse_dirty = any(img.category_id is not None for img in images) or bool(
        await image_ids_in_collections(db, set(ids))
    )
    await bump_board_membership_versions(db, image_ids=ids)
    now = datetime.now(timezone.utc)
    for img in images:
        img.deleted_at = now
        img.deleted_by_user_id = user.id
        if img.home_collection_id is not None:
            home = homes.get(img.home_collection_id)
            img.deleted_from_home_collection_id = img.home_collection_id
            img.home_collection_id = None
            if home is not None:
                prefix = (
                    home_paths.get(home.category_id)
                    if home.category_id is not None
                    else None
                )
                img.deleted_from_label = (
                    f"{prefix}{CATEGORY_PATH_SEPARATOR}{home.name}"
                    if prefix
                    else home.name
                )
        else:
            img.deleted_from_label = (
                paths.get(img.category_id) if img.category_id is not None else None
            )
    if browse_dirty and bump_browse:
        await bump_browse_revision(db)
    if commit:
        await db.commit()
    for img in images:
        logger.info(
            "Image deleted",
            extra={
                "event.name": "image.deleted",
                "event.outcome": "success",
                "image.id": img.id,
                "image.name": img.name,
                "category.id": img.category_id,
                "image.soft_delete": True,
                **actor_log_fields(user, client_synthetic=client_synthetic),
            },
        )


async def hard_delete_images(
    db: AsyncSession,
    images: Sequence[Image],
    *,
    user: User,
    client_synthetic: bool = False,
    purge_files: bool = False,
) -> None:
    """The complete hard-delete sequence, shared by the flag-off delete
    endpoints and bin purge: rows, side effects, thumbnail cleanup, logs.

    File audit (#2087): today's delete removes the image row (cascading
    Marker, ``collection_images`` and measurement-finding rows) plus the
    Marker and slot thumbnails under the tile root — and nothing else. The
    source file (``source_images.stored_path``) and the DZI pyramid
    (``<tiles_dir>/<source_image_id>/`` — ``image.dzi``, ``image_files/``,
    ``thumbnail.jpeg``) survive, because ``source_images.image_id`` is
    ``ON DELETE SET NULL`` and no code removes tile storage. With
    ``purge_files=True`` (purge only) the authoritative ``SourceImage`` rows
    go with the image and both file trees are removed afterwards.
    """
    ids = [img.id for img in images]
    deleted = [(img.id, img.name, img.category_id) for img in images]
    # Read collection membership before the delete: the delete cascades
    # collection_images rows away (and the check's own SELECT would
    # autoflush it), so this must run first.
    browse_dirty = any(img.category_id is not None for img in images) or bool(
        await image_ids_in_collections(db, set(ids))
    )
    await bump_board_membership_versions(db, image_ids=ids)
    slot_paths = await image_slot_thumbs(db, ids)
    tile_source_ids: set[int] = set()
    sources: list[SourceImage] = []
    if purge_files:
        sources = list(
            (
                await db.execute(
                    select(SourceImage).where(SourceImage.image_id.in_(ids))
                )
            ).scalars()
        )
        tile_source_ids = {src.id for src in sources}
    for img in images:
        await db.delete(img)
    for src in sources:
        await db.delete(src)
    if browse_dirty:
        await bump_browse_revision(db)
    await db.commit()
    await cleanup_slot_thumbs(slot_paths)
    for img in images:
        await asyncio.to_thread(remove_image_marker_thumbnails, img)
    if purge_files:
        await asyncio.to_thread(remove_image_files, tile_source_ids, sources)
    for image_id, image_name, category_id in deleted:
        logger.info(
            "Image deleted",
            extra={
                "event.name": "image.deleted",
                "event.outcome": "success",
                "image.id": image_id,
                "image.name": image_name,
                "category.id": category_id,
                **actor_log_fields(user, client_synthetic=client_synthetic),
            },
        )


def remove_image_files(tile_source_ids: set[int], sources: Sequence[SourceImage]) -> None:
    """Remove a purged image's tile tree and source file (synchronous).

    Defensive: missing files are fine (external/catalogued images have no
    local tree), symlinks are unlinked rather than followed, and source
    files are only removed when they resolve inside the data volume.
    """
    data_root = os.path.realpath(settings.data_dir)
    for source_id in tile_source_ids:
        root = Path(settings.tiles_dir) / str(source_id)
        if root.is_symlink():
            root.unlink()
        elif root.is_dir():
            shutil.rmtree(root, ignore_errors=True)
    for src in sources:
        if not src.stored_path:
            continue
        real = os.path.realpath(src.stored_path)
        if not real.startswith(data_root + os.sep):
            logger.warning(
                "Skipping source file outside the data volume on purge",
                extra={"event": "recycle_bin.purge_file_skipped", "source_image_id": src.id},
            )
            continue
        try:
            os.remove(real)
        except FileNotFoundError:
            # Already gone — purge is tolerant of partially removed trees.
            pass


@dataclasses.dataclass
class RestoreOutcome:
    """Result of a restore: reinstated image ids plus dropped memberships."""

    restored: list[int]
    dropped_memberships: list[dict]


async def restore_images(
    db: AsyncSession,
    images: Sequence[Image],
    *,
    destination_given: bool,
    category_id: int | None,
    collection_id: int | None = None,
    user: User,
    admin_access: bool = False,
    fallback_given: bool = False,
    fallback_category_id: int | None = None,
) -> RestoreOutcome:
    """Clear the bin columns and re-file each image (epic rule 4).

    Destination resolution per image: an explicit ``category_id`` (or null
    for the Browse root) or ``collection_id`` (homing — epic #2091) wins
    for every image; otherwise the image returns to its original home — its
    category, or its home collection when the collection still exists and
    is still eligible to hold images. A missing or ineligible original is
    a 422 the UI keys on — unless a ``fallback_category_id`` (or null for
    the Browse root) was supplied, in which case only the orphaned images
    file there and the rest keep their original homes. Images filing into
    a category are appended to the end of its tile order; images homing
    into a collection reuse their surviving membership row or append to
    the member order (``ensure_home_membership``).
    Kept memberships that no longer fit — a synchronized collection that
    filled up while the image was binned — are dropped and reported.
    ``admin_access`` is the per-request admin opt-in (#1984): without it a
    non-owner admin's drop report redacts Private-collection identity.
    """
    # Targets are (kind, id) pairs: ("category", category_id | None) files
    # into a tile scope (None = the Browse root); ("collection", id) homes
    # the image in that collection.
    targets: dict[int, tuple[str, int | None]] = {}
    if collection_id is not None:
        await validate_home_collection(db, user, collection_id)
        targets = {img.id: ("collection", collection_id) for img in images}
    elif destination_given:
        if category_id is not None and await db.get(Category, category_id) is None:
            raise HTTPException(status_code=422, detail="category_not_found")
        targets = {img.id: ("category", category_id) for img in images}
    else:
        if fallback_given and fallback_category_id is not None and await db.get(Category, fallback_category_id) is None:
            raise HTTPException(status_code=422, detail="category_not_found")
        originals = {img.category_id for img in images if img.category_id is not None}
        existing = set(
            (
                await db.execute(select(Category.id).where(Category.id.in_(originals)))
            ).scalars()
        ) if originals else set()
        # Original home collections: still-existing and still-eligible ones
        # take the image back (epic decision 13); a deleted or demoted home
        # reads as orphaned. Eligibility reads owners — eager-load them.
        home_ids = {
            img.deleted_from_home_collection_id
            for img in images
            if img.deleted_from_home_collection_id is not None
        }
        homes: dict[int, Collection] = {}
        if home_ids:
            # populate_existing: eligibility reads owner roles, and a caller
            # may have demoted ownership earlier in this session — never
            # trust a cached owners collection on a destructive restore.
            homes = {
                coll.id: coll
                for coll in (
                    await db.execute(
                        select(Collection)
                        .options(selectinload(Collection.owners))
                        .where(Collection.id.in_(home_ids))
                        .execution_options(populate_existing=True)
                    )
                ).scalars().all()
            }
        # The original home is gone when the kept pointer no longer
        # resolves — a category deleted outright or nulled by its own
        # delete (ON DELETE SET NULL, which only the snapshotted label
        # reveals), or a home collection deleted or no longer eligible.
        def orphaned(img: Image) -> bool:
            if img.deleted_from_home_collection_id is not None:
                home = homes.get(img.deleted_from_home_collection_id)
                return home is None or home_eligibility_error(home) is not None
            return (img.category_id is not None and img.category_id not in existing) or (
                img.category_id is None and bool(img.deleted_from_label)
            )

        if not fallback_given and any(orphaned(img) for img in images):
            raise HTTPException(status_code=422, detail=ORIGINAL_CATEGORY_MISSING)
        for img in images:
            if orphaned(img):
                targets[img.id] = ("category", fallback_category_id)
            elif img.deleted_from_home_collection_id is not None:
                targets[img.id] = (
                    "collection",
                    img.deleted_from_home_collection_id,
                )
            else:
                targets[img.id] = ("category", img.category_id)

    # Epic rule 4: synchronized collections may have filled the vacated slot
    # while the image was binned. Count other live members per collection —
    # distinct images; membership writes reject duplicate ids with 422 —
    # keeping a running tally for multi-image restores into the same one.
    ids = [img.id for img in images]
    link_rows = (
        await db.execute(
            select(CollectionImage, Collection)
            .join(Collection, Collection.id == CollectionImage.collection_id)
            .where(
                CollectionImage.image_id.in_(ids),
                Collection.type == "synchronized",
            )
        )
    ).all()
    outcome = RestoreOutcome(restored=list(ids), dropped_memberships=[])
    # Owners-only Private (epic #1975 §5): a non-owner admin without the
    # admin_access opt-in must not learn a private collection's identity —
    # redact it from the drop report. The opt-in lifts the redaction on this
    # request only, matching the read endpoints.
    redacted: set[int] = set()
    if settings.access_levels_enabled and not admin_access:
        private_ids = {
            collection.id for _, collection in link_rows
            if collection.visibility == "private"
        }
        if private_ids:
            owned = set(
                (
                    await db.execute(
                        select(collection_owners.c.collection_id).where(
                            collection_owners.c.collection_id.in_(private_ids),
                            collection_owners.c.user_id == user.id,
                        )
                    )
                ).scalars()
            )
            redacted = private_ids - owned
    live_counts: dict[int, int] = {}
    for link, collection in sorted(
        link_rows, key=lambda row: (row[0].collection_id, row[0].image_id)
    ):
        if collection.id not in live_counts:
            others = set(
                (
                    await db.execute(
                        select(CollectionImage.image_id)
                        .join(Image, Image.id == CollectionImage.image_id)
                        .where(
                            CollectionImage.collection_id == collection.id,
                            CollectionImage.image_id.notin_(ids),
                            live_images_clause(),
                        )
                    )
                ).scalars()
            )
            live_counts[collection.id] = len(others)
        if live_counts[collection.id] >= SYNCHRONIZED_COLLECTION_MAX_IMAGES:
            await db.delete(link)
            outcome.dropped_memberships.append(
                {
                    "image_id": link.image_id,
                    "collection_id": (
                        None if collection.id in redacted else collection.id
                    ),
                    "collection_name": (
                        None if collection.id in redacted else collection.name
                    ),
                    "reason": "synchronized_cap",
                }
            )
        else:
            live_counts[collection.id] += 1

    next_position: dict[int | None, int] = {}

    async def _end_of_scope(dest: int | None) -> int:
        if dest not in next_position:
            legs = [
                (Category, Category.parent_id),
                (Image, Image.category_id),
            ]
            # Collections only file into category scopes; unfiled (NULL) is
            # in no scope and must not count toward the root's end.
            if dest is not None:
                legs.append((Collection, Collection.category_id))
            max_order = 0
            for model, column in legs:
                clause = column.is_(None) if dest is None else column == dest
                value = await db.scalar(
                    select(func.max(model.sort_order)).where(clause)
                )
                if value is not None:
                    max_order = max(max_order, value)
            next_position[dest] = max_order + 1
        position = next_position[dest]
        next_position[dest] += 1
        return position

    for img in images:
        kind, dest = targets[img.id]
        img.deleted_at = None
        img.deleted_by_user_id = None
        img.deleted_from_label = None
        img.deleted_from_home_collection_id = None
        if kind == "collection":
            # Homing restores the rule-6 invariant: the image rejoins its
            # home's member list (its surviving row keeps its position; a
            # dropped one appends to the end) and the collection's version
            # advances.
            img.category_id = None
            img.home_collection_id = dest
            await ensure_home_membership(db, img, dest)
        else:
            img.home_collection_id = None
            img.category_id = dest
            img.sort_order = await _end_of_scope(dest)
        # Placement changed — invalidate any pre-delete writer still holding
        # the old version so a stale optimistic-concurrency write cannot
        # overwrite the restored home.
        img.version += 1

    await bump_scopes(
        db,
        {
            scope_key_for(dest)
            for kind, dest in targets.values()
            if kind == "category"
        },
    )
    await bump_board_membership_versions(db, image_ids=ids)
    await bump_browse_revision(db)
    await db.commit()
    for img in images:
        logger.info(
            "Image restored",
            extra={
                "event.name": "image.restored",
                "event.outcome": "success",
                "image.id": img.id,
                "image.name": img.name,
                "category.id": img.category_id,
                **actor_log_fields(user),
            },
        )
    return outcome
