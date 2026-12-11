"""Category ↔ collection conversions (epic #2091 decisions 12/23/24, #2096).

Both directions run in one transaction and preserve effective student
access exactly: the category's own program/group restrictions move to the
collection as Restricted targets (and back), Hidden state carries across
(``status == "hidden"`` ↔ ``hidden``), and the filing parent is unchanged,
so the ancestor-chain half of the dual gate evaluates identically before
and after.

- Category → collection: the leaf category's images become homed members
  in tile order; the empty category is deleted.
- Collection → category: homed images move into the new category in member
  order; linked members are NOT moved — their membership rows go with the
  deleted collection (and are reported); member saved views and labels are
  discarded.

Routers stay thin: validation of the request shape and authority lives in
the endpoint; the durable multi-row choreography lives here.
"""

import dataclasses

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from .collection_homes import (
    collection_delete_blocker,
    collection_holds_images_detail,
    detach_terminal_home_writes,
)
from .models import (
    BulkImportJob,
    Category,
    Collection,
    CollectionImage,
    Group,
    Image,
    Program,
    SourceImage,
    User,
    category_groups,
    category_programs,
    collection_groups,
    collection_owners,
    collection_programs,
)
from .tile_order import (
    apply_positions,
    bump_scopes,
    collection_scope_keys,
    load_scope_tiles,
    scope_key_for,
)
from .visibility import live_images_clause


async def _category_targets(
    db: AsyncSession, category_id: int
) -> tuple[list[Program], list[Group]]:
    """The category's program/group restriction targets as entities.

    Loaded through the join tables rather than the ORM relationships so the
    conversion never lazy-loads: callers may hold the category instance in
    the identity map from earlier in the transaction, where relationship
    access cannot bridge to the async driver.
    """
    programs = (
        await db.execute(
            select(Program).where(
                Program.id.in_(
                    select(category_programs.c.program_id).where(
                        category_programs.c.category_id == category_id
                    )
                )
            )
        )
    ).scalars().all()
    groups = (
        await db.execute(
            select(Group).where(
                Group.id.in_(
                    select(category_groups.c.group_id).where(
                        category_groups.c.category_id == category_id
                    )
                )
            )
        )
    ).scalars().all()
    return list(programs), list(groups)


async def _collection_targets(
    db: AsyncSession, collection_id: int
) -> tuple[list[Program], list[Group]]:
    """Join-table twin of ``_category_targets`` for a collection."""
    programs = (
        await db.execute(
            select(Program).where(
                Program.id.in_(
                    select(collection_programs.c.program_id).where(
                        collection_programs.c.collection_id == collection_id
                    )
                )
            )
        )
    ).scalars().all()
    groups = (
        await db.execute(
            select(Group).where(
                Group.id.in_(
                    select(collection_groups.c.group_id).where(
                        collection_groups.c.collection_id == collection_id
                    )
                )
            )
        )
    ).scalars().all()
    return list(programs), list(groups)

# Stable machine-readable codes the UI keys on (mirrors the
# ``private_collection_filed`` convention in routers/collections.py).
CATEGORY_NOT_CONVERTIBLE = "category_not_convertible"
COLLECTION_NOT_CONVERTIBLE = "collection_not_convertible"


def _not_convertible(code: str, message: str, **context: object) -> HTTPException:
    return HTTPException(
        status_code=422,
        detail={"code": code, "message": message, **context},
    )


def ensure_category_convertible_detail(message: str, category_id: int) -> HTTPException:
    return _not_convertible(
        CATEGORY_NOT_CONVERTIBLE, message, category_id=category_id
    )


async def _category_write_blocker(db: AsyncSession, category_id: int) -> str | None:
    """Why *category_id* cannot be converted right now, or ``None``.

    Mirror of ``collection_delete_blocker`` for the category side: an
    upload still pending/processing or a bulk import queued/running names
    the category as its destination, and conversion deletes the category —
    the write's ``SET NULL`` would then publish its images at the
    unrestricted Browse root, discarding the restrictions the conversion
    carries into the collection.
    """
    if await db.scalar(
        select(
            or_(
                select(SourceImage.id)
                .where(
                    SourceImage.category_id == category_id,
                    SourceImage.status.in_(("pending", "processing")),
                )
                .exists(),
                select(BulkImportJob.id)
                .where(
                    BulkImportJob.category_id == category_id,
                    BulkImportJob.status.in_(("pending", "processing")),
                )
                .exists(),
            )
        )
    ):
        return (
            "Uploads or imports are still writing into this category — "
            "wait for them to finish before converting it"
        )
    return None


async def convert_category_to_collection(
    db: AsyncSession, cat: Category, user: User
) -> Collection:
    """Convert leaf category *cat* into a sequence collection holding its
    images (decision 24's escape hatch and decision 15's one-step report).

    The new collection files in the category's parent at the category's
    tile position, carries the category's name, cover pin, program/group
    restrictions (as Restricted targets) and Hidden state, and is owned by
    the converting user. The category's live images become homed members
    in tile order; the emptied category row is deleted. Rejections (422
    ``category_not_convertible``): root-level categories (a course
    collection must be filed), sub-categories, or filed collections.
    """
    if cat.parent_id is None:
        raise ensure_category_convertible_detail(
            "A root-level category cannot be converted — a collection must "
            "be filed in a category to be a course collection",
            cat.id,
        )
    if await db.scalar(
        select(select(Category.id).where(Category.parent_id == cat.id).exists())
    ):
        raise ensure_category_convertible_detail(
            "Only a category with no sub-categories can be converted",
            cat.id,
        )
    if await db.scalar(
        select(
            select(Collection.id).where(Collection.category_id == cat.id).exists()
        )
    ):
        raise ensure_category_convertible_detail(
            "Only a category holding no collections can be converted",
            cat.id,
        )
    blocker = await _category_write_blocker(db, cat.id)
    if blocker is not None:
        raise ensure_category_convertible_detail(blocker, cat.id)
    # The parent scope's tile composition changes (category tile out,
    # collection tile in at the same position) — revision-then-rows lock
    # order, matching the entity write endpoints.
    await bump_scopes(db, {scope_key_for(cat.parent_id)})
    programs, groups = await _category_targets(db, cat.id)
    collection = Collection(
        name=cat.label,
        type="sequence",
        visibility="restricted" if programs or groups else "public",
        user_id=user.id,
        category_id=cat.parent_id,
        sort_order=cat.sort_order,
        hidden=cat.status == "hidden",
        viewport_state={},
        version=1,
    )
    db.add(collection)
    await db.flush()
    await db.execute(
        collection_owners.insert(),
        [{"collection_id": collection.id, "user_id": user.id}],
    )
    # Join-table writes, not ORM relationship assignment: setting a
    # collection-valued relationship on a flushed instance lazy-loads the
    # old value, which cannot bridge to the async driver mid-transaction.
    if programs:
        await db.execute(
            collection_programs.insert(),
            [
                {"collection_id": collection.id, "program_id": p.id}
                for p in programs
            ],
        )
    if groups:
        await db.execute(
            collection_groups.insert(),
            [
                {"collection_id": collection.id, "group_id": g.id}
                for g in groups
            ],
        )
    # Home the live images in tile order; the membership rows take dense
    # positions so the collection reads exactly like the old tile list.
    images = list(
        (
            await db.execute(
                select(Image)
                .where(Image.category_id == cat.id, live_images_clause())
                .order_by(Image.sort_order, Image.id)
                .with_for_update()
            )
        ).scalars()
    )
    member_ids: set[int] = set()
    for position, img in enumerate(images):
        img.category_id = None
        img.home_collection_id = collection.id
        img.version += 1
        db.add(
            CollectionImage(
                collection_id=collection.id,
                image_id=img.id,
                sort_order=position,
            )
        )
        member_ids.add(img.id)
    # Carry the cover pin only when it points at an image that becomes a
    # member — a dangling pin would silently fall back to the first member.
    pin = (cat.metadata_ or {}).get("card_image_id")
    if isinstance(pin, int) and pin in member_ids:
        collection.cover_image_id = pin
    # Substitute the collection tile at the category's index in the parent
    # scope and persist contiguous positions: copying sort_order alone
    # misplaces the tile whenever siblings tie (Browse tie-breaks by entity
    # type then id, so the replacement would sort after same-order
    # categories it previously preceded).
    tiles = await load_scope_tiles(db, cat.parent_id)
    ordered: list[tuple[str, int]] = []
    for tile in tiles:
        if (tile.type, tile.id) == ("collection", collection.id):
            continue  # placed by substitution, not its raw sort_order
        if (tile.type, tile.id) == ("category", cat.id):
            ordered.append(("collection", collection.id))
        else:
            ordered.append((tile.type, tile.id))
    await apply_positions(db, ordered)
    await db.delete(cat)
    return collection


@dataclasses.dataclass
class ConvertToCategoryResult:
    category: Category
    dropped_members: list[dict]
    discarded_saved_views: int
    discarded_labels: int
    cover_image_id: int | None = None
    cover_thumb: str | None = None
    # Rendered thumbnails of the discarded membership rows — the endpoint
    # unlinks them after commit, exactly as collection deletion does.
    slot_thumbs: list[str | None] = dataclasses.field(default_factory=list)


async def convert_collection_to_category(
    db: AsyncSession,
    collection: Collection,
    user: User,
    *,
    parent_given: bool,
    parent_category_id: int | None,
) -> ConvertToCategoryResult:
    """Convert a sequence collection into a category holding its homed
    images (decision 23).

    The new category is created under the category the collection is filed
    in — a personal (unfiled) collection must name ``parent_category_id``,
    and explicit null (the Browse root) is rejected for Restricted or
    Hidden collections. Linked members are dropped with the collection and
    reported; member saved views and labels are discarded. In-flight
    writes homed to the collection block the conversion (422) exactly as
    they block deletion; terminal upload/import records are detached.
    """
    if collection.type != "sequence":
        raise _not_convertible(
            COLLECTION_NOT_CONVERTIBLE,
            "Only sequence collections can be converted to a category",
            collection_id=collection.id,
        )
    blocker = await collection_delete_blocker(db, collection.id)
    if blocker is not None:
        raise HTTPException(
            status_code=422,
            detail=collection_holds_images_detail(
                blocker, collection_id=collection.id
            ),
        )
    restricted_or_hidden = (
        collection.visibility == "restricted" or collection.hidden
    )
    if collection.category_id is not None:
        if (
            parent_given
            and parent_category_id is not None
            and parent_category_id != collection.category_id
        ):
            raise _not_convertible(
                COLLECTION_NOT_CONVERTIBLE,
                "A filed collection converts under the category it is "
                "filed in — parent_category_id must match it or be omitted",
                collection_id=collection.id,
            )
        parent_id = collection.category_id
    else:
        if not parent_given:
            raise _not_convertible(
                COLLECTION_NOT_CONVERTIBLE,
                "A personal collection requires parent_category_id — the "
                "new category must be filed somewhere",
                collection_id=collection.id,
            )
        if parent_category_id is None and restricted_or_hidden:
            raise _not_convertible(
                COLLECTION_NOT_CONVERTIBLE,
                "A Restricted or Hidden collection cannot convert to a "
                "root-level category — name a parent category",
                collection_id=collection.id,
            )
        parent_id = parent_category_id
    if parent_id is not None and await db.get(Category, parent_id) is None:
        raise _not_convertible(
            COLLECTION_NOT_CONVERTIBLE,
            f"Invalid category ID: {parent_id}",
            collection_id=collection.id,
        )
    # Categories enforce unique sibling labels (create/update 409) and the
    # duplicate lookup assumes at most one match — converting a collection
    # whose name collides would make later creates raise 500. Reject first.
    sibling_clash = await db.scalar(
        select(
            select(Category.id)
            .where(
                Category.label == collection.name,
                Category.parent_id == parent_id
                if parent_id is not None
                else Category.parent_id.is_(None),
            )
            .exists()
        )
    )
    if sibling_clash:
        raise _not_convertible(
            COLLECTION_NOT_CONVERTIBLE,
            "A category with this name already exists at this level — "
            "rename the collection or the sibling category first",
            collection_id=collection.id,
        )
    # Categories have no owner exception: a student co-owner opens a
    # Hidden or Restricted collection through ownership alone, and that
    # access cannot carry across. Reject rather than silently lock them
    # out — removing the co-owner first is the explicit remedy. (Staff
    # read non-Private items without ownership on both representations,
    # so only students can be locked out.)
    if restricted_or_hidden:
        student_owner = await db.scalar(
            select(
                select(User.id)
                .join(collection_owners, collection_owners.c.user_id == User.id)
                .where(
                    collection_owners.c.collection_id == collection.id,
                    User.role == "student",
                )
                .exists()
            )
        )
        if student_owner:
            raise _not_convertible(
                COLLECTION_NOT_CONVERTIBLE,
                "A student co-owner would lose their owner access "
                "— categories have no owner exception; remove the co-owner "
                "before converting",
                collection_id=collection.id,
            )
    # Both scopes' tile compositions change: the collection tile leaves the
    # source scope (when filed) and the new category tile joins the target.
    # The target scope always exists — a root-aimed conversion rewrites
    # root tiles — so it must be locked and bumped even when an unfiled
    # collection contributes no source scope.
    await bump_scopes(
        db,
        collection_scope_keys({collection.category_id})
        | {scope_key_for(parent_id)},
    )
    category = Category(
        label=collection.name,
        parent_id=parent_id,
        status="hidden" if collection.hidden else "active",
        sort_order=collection.sort_order,
        metadata_={},
        version=1,
    )
    db.add(category)
    await db.flush()
    programs, groups = await _collection_targets(db, collection.id)
    # Same join-table write convention as the category-to-collection
    # direction — no relationship assignment on flushed instances.
    if programs:
        await db.execute(
            category_programs.insert(),
            [
                {"category_id": category.id, "program_id": p.id}
                for p in programs
            ],
        )
    if groups:
        await db.execute(
            category_groups.insert(),
            [
                {"category_id": category.id, "group_id": g.id}
                for g in groups
            ],
        )

    # Homed images move in member order. A Markers-enabled collection can
    # slot the same image several times — the first slot fixes the order.
    member_rows = (
        await db.execute(
            select(CollectionImage.image_id, CollectionImage.sort_order)
            .where(CollectionImage.collection_id == collection.id)
            .order_by(CollectionImage.sort_order, CollectionImage.id)
        )
    ).all()
    ordered_ids = list(dict.fromkeys(row.image_id for row in member_rows))
    homed = {
        img.id: img
        for img in (
            await db.execute(
                select(Image)
                .where(
                    Image.home_collection_id == collection.id,
                    live_images_clause(),
                )
                .order_by(Image.id)
                .with_for_update()
            )
        ).scalars()
    }
    position = 0
    for image_id in ordered_ids:
        img = homed.get(image_id)
        if img is None:
            continue  # a linked member — dropped with the collection
        img.home_collection_id = None
        img.category_id = category.id
        img.sort_order = position
        img.version += 1
        position += 1
    # A homed image without any membership row still moves, appended.
    for image_id in sorted(set(homed) - set(ordered_ids)):
        img = homed[image_id]
        img.home_collection_id = None
        img.category_id = category.id
        img.sort_order = position
        img.version += 1
        position += 1

    # Carry the cover pin — it necessarily references a member, and homed
    # members keep their rows' identity only as images in the new scope.
    cover_image_id: int | None = None
    cover_thumb: str | None = None
    if collection.cover_image_id in homed:
        category.metadata_ = {"card_image_id": collection.cover_image_id}
        cover_image_id = collection.cover_image_id
        cover_thumb = homed[collection.cover_image_id].thumb

    # Everything else on the member rows dies with the collection:
    # linked members (reported), and every row's saved view and label.
    # Binned rows are excluded — a recycled image's name/id is admin-only
    # bin data and must not surface in the conversion report.
    all_links = (
        await db.execute(
            select(CollectionImage, Image)
            .join(Image, Image.id == CollectionImage.image_id)
            .where(
                CollectionImage.collection_id == collection.id,
                live_images_clause(),
            )
        )
    ).all()
    dropped: dict[int, dict] = {}
    discarded_views = 0
    discarded_labels = 0
    slot_thumbs: list[str | None] = []
    for link, image in all_links:
        if link.viewport_state:
            discarded_views += 1
        if link.label:
            discarded_labels += 1
        slot_thumbs.append(link.thumb)
        # ``homed`` was captured before the move loop re-pointed the rows —
        # anything else is a linked member whose row dies here.
        if image.id not in homed:
            dropped.setdefault(
                image.id, {"image_id": image.id, "image_name": image.name}
            )
    # Substitute the new category tile where the collection tile sat (or
    # append it when converting a personal collection) and persist
    # contiguous positions — copying sort_order alone misplaces the tile
    # when siblings tie, because Browse tie-breaks by entity type then id.
    if collection.category_id is not None:
        tiles = await load_scope_tiles(db, collection.category_id)
        ordered = [
            ("category", category.id)
            if (tile.type, tile.id) == ("collection", collection.id)
            else (tile.type, tile.id)
            for tile in tiles
            if (tile.type, tile.id) != ("category", category.id)
        ]
    else:
        tiles = await load_scope_tiles(db, parent_id)
        ordered = [
            (tile.type, tile.id)
            for tile in tiles
            if (tile.type, tile.id) != ("category", category.id)
        ]
        ordered.append(("category", category.id))
    await apply_positions(db, ordered)
    await detach_terminal_home_writes(db, collection.id)
    await db.delete(collection)
    return ConvertToCategoryResult(
        category=category,
        dropped_members=list(dropped.values()),
        discarded_saved_views=discarded_views,
        discarded_labels=discarded_labels,
        cover_image_id=cover_image_id,
        cover_thumb=cover_thumb,
        slot_thumbs=slot_thumbs,
    )
