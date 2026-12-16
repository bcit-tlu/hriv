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
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from .authz import can_edit_collection
from .collection_homes import (
    collection_delete_blocker,
    collection_holds_images_detail,
    detach_terminal_home_writes,
    home_eligibility_error,
)
from .custom_covers import copy_cover
from .database import settings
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
    # Lock the tile revision first, then reload the source under lock. A
    # cover-only edit can commit without taking the tile revision lock.
    parent_id = cat.parent_id
    await bump_scopes(db, {scope_key_for(parent_id)})
    cat = await db.get(Category, cat.id, populate_existing=True, with_for_update=True)
    if cat is None:
        raise HTTPException(404, "Category not found")
    if cat.parent_id != parent_id:
        raise HTTPException(409, "The category moved. Retry the conversion.")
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
    if cat.custom_cover_key:
        await copy_cover(db, cat, collection)
    elif isinstance(pin, int) and pin in member_ids:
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
    if settings.collection_domains_enabled and collection.category_id is None:
        raise _not_convertible(
            COLLECTION_NOT_CONVERTIBLE,
            "Personal collections cannot become categories",
            collection_id=collection.id,
        )
    if collection.type != "sequence":
        raise _not_convertible(
            COLLECTION_NOT_CONVERTIBLE,
            "Only sequence collections can be converted to a category",
            collection_id=collection.id,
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
        parent_id = parent_category_id
    if parent_id is not None and await db.get(Category, parent_id) is None:
        raise _not_convertible(
            COLLECTION_NOT_CONVERTIBLE,
            f"Invalid category ID: {parent_id}",
            collection_id=collection.id,
        )
    # Both scopes' tile compositions change. Lock revisions before the
    # source row and use the latest committed cover through deletion.
    source_id = collection.category_id
    visibility = collection.visibility
    await bump_scopes(
        db, collection_scope_keys({source_id}) | {scope_key_for(parent_id)}
    )
    # Move-out updates the image before dropping its membership and
    # bumping the collection. FOR NO KEY UPDATE serializes moves but
    # allows a concurrent cover pin's foreign-key check (FOR KEY SHARE).
    originals = await db.scalars(
        select(Image)
        .where(Image.home_collection_id == collection.id, live_images_clause())
        .order_by(Image.id)
        .execution_options(populate_existing=True)
        .with_for_update(key_share=True)
    )
    homed = {image.id: image for image in originals}
    collection = await db.get(
        Collection, collection.id, populate_existing=True, with_for_update=True
    )
    if collection is None:
        raise HTTPException(404, "Collection not found")
    if (
        collection.category_id != source_id
        or collection.type != "sequence"
        or collection.visibility != visibility
        or not can_edit_collection(user, collection)
    ):
        raise HTTPException(409, "The collection changed. Retry the conversion.")
    # A new home may have committed while we waited for the collection.
    # Never acquire additional image locks in the opposite order.
    current_homes = await db.scalars(
        select(Image.id).where(
            Image.home_collection_id == collection.id, live_images_clause(),
        )
    )
    if set(current_homes) != homed.keys():
        raise HTTPException(409, "The collection's images changed. Retry the conversion.")
    blocker = await collection_delete_blocker(db, collection.id)
    if blocker is not None:
        raise HTTPException(
            status_code=422,
            detail=collection_holds_images_detail(
                blocker, collection_id=collection.id
            ),
        )
    restricted_or_hidden = collection.visibility == "restricted" or collection.hidden
    if parent_id is None and restricted_or_hidden:
        raise _not_convertible(
            COLLECTION_NOT_CONVERTIBLE,
            "A Restricted or Hidden collection cannot convert to a "
            "root-level category — name a parent category",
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
    if collection.custom_cover_key:
        await copy_cover(db, collection, category)
    elif collection.cover_image_id in homed:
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


# ---------------------------------------------------------------------------
# One-category duplicates report + absorb (epic #2091 decision 15, #2103)
# ---------------------------------------------------------------------------

COLLECTION_NOT_EXACT_COPY = "collection_not_exact_copy"


def _not_exact_copy(
    message: str, collection_id: int, category_id: int
) -> HTTPException:
    return _not_convertible(
        COLLECTION_NOT_EXACT_COPY,
        message,
        collection_id=collection_id,
        category_id=category_id,
    )


@dataclasses.dataclass
class DuplicatesReportRow:
    """One candidate pair: a sequence course collection whose live members
    are all homed in the same category."""

    collection_id: int
    collection_name: str
    filing_category_id: int
    category_id: int
    category_label: str
    category_parent_id: int | None
    member_count: int
    category_image_count: int
    exact_copy: bool
    extra_in_category: int
    subcategory_count: int
    category_collection_count: int


async def duplicates_report(db: AsyncSession) -> list[DuplicatesReportRow]:
    """Sequence course collections whose members all share one home
    category, classified for the one-step conversion report (#2103).

    A collection is a candidate when every live member image is homed in
    the same category. Since a member homed in a category *is* one of the
    category's direct images, the member set is always a subset — the only
    set difference direction is "category has images not in the
    collection". ``exact_copy`` requires set equality plus the absorb
    preconditions: no sub-categories, no filed collections, and a parent
    to re-file the collection into. Rows sort by collection name then id.
    """
    member_groups = (
        await db.execute(
            select(
                CollectionImage.collection_id,
                Image.category_id,
                func.count(func.distinct(Image.id)),
            )
            .join(Image, Image.id == CollectionImage.image_id)
            .where(live_images_clause())
            .group_by(CollectionImage.collection_id, Image.category_id)
        )
    ).all()
    homes: dict[int, list[tuple[int | None, int]]] = {}
    for collection_id, category_id, count in member_groups:
        homes.setdefault(collection_id, []).append((category_id, count))
    # Exactly one home and it is a category — a second home (another
    # category, the collection itself, or the Browse root) makes the
    # collection cross-category and it is simply absent from the report.
    candidates = {
        collection_id: (entries[0][0], entries[0][1])
        for collection_id, entries in homes.items()
        if len(entries) == 1 and entries[0][0] is not None
    }
    if not candidates:
        return []
    collections = {
        c.id: c
        for c in (
            await db.execute(
                select(Collection).where(
                    Collection.id.in_(list(candidates)),
                    Collection.type == "sequence",
                    Collection.category_id.isnot(None),
                )
            )
        ).scalars()
    }
    cat_ids = {cat_id for cat_id, _ in candidates.values()}
    categories = {
        c.id: c
        for c in (
            await db.execute(select(Category).where(Category.id.in_(cat_ids)))
        ).scalars()
    }
    cat_image_counts: dict[int, int] = dict.fromkeys(cat_ids, 0)
    for cat_id, count in (
        await db.execute(
            select(Image.category_id, func.count())
            .where(Image.category_id.in_(cat_ids), live_images_clause())
            .group_by(Image.category_id)
        )
    ).all():
        cat_image_counts[cat_id] = count
    subcategory_counts: dict[int, int] = dict.fromkeys(cat_ids, 0)
    for parent_id, count in (
        await db.execute(
            select(Category.parent_id, func.count())
            .where(Category.parent_id.in_(cat_ids))
            .group_by(Category.parent_id)
        )
    ).all():
        subcategory_counts[parent_id] = count
    category_collection_counts: dict[int, int] = dict.fromkeys(cat_ids, 0)
    for filing_id, count in (
        await db.execute(
            select(Collection.category_id, func.count())
            .where(Collection.category_id.in_(cat_ids))
            .group_by(Collection.category_id)
        )
    ).all():
        category_collection_counts[filing_id] = count
    rows: list[DuplicatesReportRow] = []
    for collection_id, (cat_id, member_count) in candidates.items():
        collection = collections.get(collection_id)
        category = categories.get(cat_id)
        if collection is None or category is None:
            continue
        if collection.category_id is None:
            continue  # the query excludes unfiled collections; narrow the type
        image_count = cat_image_counts[cat_id]
        subcategories = subcategory_counts[cat_id]
        filed_collections = category_collection_counts[cat_id]
        exact = (
            member_count == image_count
            and member_count > 0
            and subcategories == 0
            and filed_collections == 0
            and category.parent_id is not None
            and (
                not settings.collection_domains_enabled
                or home_eligibility_error(collection) is None
            )
        )
        rows.append(
            DuplicatesReportRow(
                collection_id=collection.id,
                collection_name=collection.name,
                filing_category_id=collection.category_id,
                category_id=category.id,
                category_label=category.label,
                category_parent_id=category.parent_id,
                member_count=member_count,
                category_image_count=image_count,
                exact_copy=exact,
                extra_in_category=image_count - member_count,
                subcategory_count=subcategories,
                category_collection_count=filed_collections,
            )
        )
    rows.sort(key=lambda r: (r.collection_name.casefold(), r.collection_id))
    return rows


async def absorb_category_into_collection(
    db: AsyncSession, collection: Collection, cat: Category
) -> None:
    """Absorb leaf category *cat* into the sequence collection that
    duplicates it (#2103, epic #2091 decision 15).

    One transaction (the endpoint commits): the category's live images are
    re-homed into the collection — the existing membership rows are
    untouched, so member order, saved views and labels survive — the
    collection adopts the category's program/group restrictions (as
    Restricted targets) and Hidden state, and re-files into the category's
    parent at the category's tile position; the emptied category is
    deleted.

    Because every member was homed in the category, student access before
    the absorb is exactly the category chain (the linking-collection half
    of the cascade never granted anything beyond it). Afterwards access is
    the collection chain — identical by construction, since the filing
    parent and the own-gate targets/hidden now equal the category's.
    Nothing the operation touches exceeds global curatorial authority:
    filing moves, visibility/hidden writes and category deletion are all
    admin/instructor-wide in their own right, so no ownership check
    applies (mirroring convert-category-to-collection).

    422 ``collection_not_exact_copy`` unless the pair is an exact copy in
    the report sense — sequence type, filed beside the category, the
    distinct live member set equal to the category's live direct images,
    and the category a leaf with no filed collections and a parent — and
    the absorb can run without widening anyone's access: every user owner
    a curator (homing course images hands owners bin authority over
    them), and the collection's own gate either open or already equal to
    the category's (adopting the category's restrictions then strictly
    narrows or is a no-op).
    """
    # Lock order matters: tile-order writes (``put_tile_order``, category
    # moves) take the folder revision row before touching category rows,
    # so absorb must take the revision before the category row — the
    # reverse order deadlocks against a concurrent reorder of the same
    # folder. The parent scope is read from the unlocked row the endpoint
    # loaded; after the category row lock lands below, a parent change is
    # rejected rather than continuing under the wrong scope lock.
    if cat.parent_id is None:
        raise _not_exact_copy(
            "A root-level category cannot be absorbed — the collection "
            "needs the category's parent to file into",
            collection.id,
            cat.id,
        )
    parent_id = cat.parent_id
    await bump_scopes(db, {scope_key_for(parent_id)})
    # Lock the category row: every read below then reflects a state no
    # concurrent category edit can change mid-transaction, and a
    # concurrent hide/update serializes behind the absorb instead of
    # being silently lost when the emptied row is deleted.
    locked_cat = await db.get(
        Category, cat.id, populate_existing=True, with_for_update=True
    )
    assert locked_cat is not None  # the endpoint 404s a missing category
    cat = locked_cat
    if cat.parent_id != parent_id:
        raise HTTPException(
            status_code=409,
            detail=(
                "The category moved while absorbing — retry the conversion"
            ),
        )
    if collection.type != "sequence":
        raise _not_exact_copy(
            "Only sequence collections can absorb a category",
            collection.id,
            cat.id,
        )
    if collection.category_id is None:
        raise _not_exact_copy(
            "Only a course collection (filed in a category) can absorb a "
            "category",
            collection.id,
            cat.id,
        )
    if await db.scalar(
        select(select(Category.id).where(Category.parent_id == cat.id).exists())
    ):
        raise _not_exact_copy(
            "The category has sub-categories — it is not an exact copy",
            collection.id,
            cat.id,
        )
    if await db.scalar(
        select(
            select(Collection.id).where(Collection.category_id == cat.id).exists()
        )
    ):
        raise _not_exact_copy(
            "The category holds a collection — it is not an exact copy",
            collection.id,
            cat.id,
        )
    blocker = await _category_write_blocker(db, cat.id)
    if blocker is not None:
        raise _not_exact_copy(blocker, collection.id, cat.id)
    if settings.collection_domains_enabled:
        # Refresh ownership after the folder/category locks. A links-only
        # set may have lost its last active steward since the report ran.
        locked = await db.get(
            Collection, collection.id, populate_existing=True, with_for_update=True
        )
        if locked is None:
            raise HTTPException(404, "Collection not found")
        collection = locked
        reason = home_eligibility_error(collection)
        if reason:
            raise _not_exact_copy(reason, collection.id, cat.id)
    # Ownership gate: homing course images into the collection hands its
    # owners bin authority over them (deleting a collection recycles its
    # homed members), and a student co-owner would bypass a carried
    # Hidden/Restricted gate through ownership alone. Restrict absorb to
    # collections whose user owners are all curators.
    if await db.scalar(
        select(
            select(User.id)
            .join(collection_owners, collection_owners.c.user_id == User.id)
            .where(
                collection_owners.c.collection_id == collection.id,
                User.role.in_(("student", "staff")),
            )
            .exists()
        )
    ):
        raise _not_exact_copy(
            "A collection with student or staff owners cannot absorb a "
            "category — homing course images in it would hand them "
            "recycle-bin and owner-bypass access; remove those owners "
            "first",
            collection.id,
            cat.id,
        )
    # Refile gate: the collection must sit beside the category so taking
    # the category's place cannot expose the tile to students the old
    # filing excluded. (Filing inside the mirrored category is already
    # excluded above — the category would hold a collection.)
    if collection.category_id != cat.parent_id:
        raise _not_exact_copy(
            "The collection is filed outside the category's parent — "
            "re-file it beside the category first so the absorb cannot "
            "widen its audience",
            collection.id,
            cat.id,
        )
    # Scope gate: adopting the category's restrictions must not widen the
    # collection's audience. That is guaranteed when the collection's own
    # gate is open (carrying strictly narrows) or already equals the
    # category's gate (the carry is a no-op).
    programs, groups = await _category_targets(db, cat.id)
    cat_program_ids = {p.id for p in programs}
    cat_group_ids = {g.id for g in groups}
    cat_hidden = cat.status == "hidden"
    own_program_ids = set(
        (
            await db.execute(
                select(collection_programs.c.program_id).where(
                    collection_programs.c.collection_id == collection.id
                )
            )
        ).scalars()
    )
    own_group_ids = set(
        (
            await db.execute(
                select(collection_groups.c.group_id).where(
                    collection_groups.c.collection_id == collection.id
                )
            )
        ).scalars()
    )
    own_open = not own_program_ids and not own_group_ids and not collection.hidden
    own_matches_cat = (
        own_program_ids == cat_program_ids
        and own_group_ids == cat_group_ids
        and collection.hidden == cat_hidden
    )
    if not (own_open or own_matches_cat):
        raise _not_exact_copy(
            "The collection's own audience differs from the category's — "
            "set it to match (or open it) first so absorbing cannot widen "
            "it",
            collection.id,
            cat.id,
        )
    # Capture the committed version before the exactness reads — the
    # closing conditional bump below doubles as the drift check against
    # any concurrent member edit committed after this point.
    base_version = await db.scalar(
        select(Collection.version).where(Collection.id == collection.id)
    )
    if base_version != collection.version:
        raise HTTPException(409, "The collection changed. Retry the conversion.")
    member_ids = set(
        (
            await db.execute(
                select(CollectionImage.image_id)
                .join(Image, Image.id == CollectionImage.image_id)
                .where(
                    CollectionImage.collection_id == collection.id,
                    live_images_clause(),
                )
                .distinct()
            )
        ).scalars()
    )
    cat_image_ids = set(
        (
            await db.execute(
                select(Image.id).where(
                    Image.category_id == cat.id, live_images_clause()
                )
            )
        ).scalars()
    )
    if not member_ids:
        raise _not_exact_copy(
            "The collection has no live images homed in this category",
            collection.id,
            cat.id,
        )
    if member_ids != cat_image_ids:
        raise _not_exact_copy(
            "The category's images and the collection's members differ — "
            "it is not an exact copy",
            collection.id,
            cat.id,
        )
    # The parent scope revision was locked and bumped before the category
    # row (lock-ordering against tile-order writes).
    # Adopt the category's own restrictions without widening: the
    # collection's targets become exactly the category's, and Hidden state
    # carries across — the resulting chain equals the category's old
    # chain. (Targets were loaded by the scope gate above; the category
    # row lock taken at the top keeps them stable for this transaction.)
    await db.execute(
        delete(collection_programs).where(
            collection_programs.c.collection_id == collection.id
        )
    )
    await db.execute(
        delete(collection_groups).where(
            collection_groups.c.collection_id == collection.id
        )
    )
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
    collection.visibility = "restricted" if programs or groups else "public"
    collection.hidden = cat.status == "hidden"
    # The refile gate above guarantees the collection already sits in the
    # category's parent scope, so the substitution below is the whole
    # move — no second scope rewrite is needed.
    collection.category_id = cat.parent_id
    # Re-home the category's live images. The membership rows already exist
    # (every category image is a member), so order, saved views and labels
    # are preserved by not touching them. Locked in id order — the same
    # serialization ``homed_live_images_for_delete`` relies on.
    images = list(
        (
            await db.execute(
                select(Image)
                .where(Image.category_id == cat.id, live_images_clause())
                .order_by(Image.id)
                .with_for_update()
            )
        ).scalars()
    )
    for img in images:
        img.category_id = None
        img.home_collection_id = collection.id
        img.version += 1
    # Carry the cover pin only when the collection has none of its own — a
    # dangling pin would silently fall back to the first member, but the
    # collection's existing cover wins.
    pin = (cat.metadata_ or {}).get("card_image_id")
    if (
        not collection.custom_cover_key
        and collection.cover_image_id is None
        and not collection.cover_blank
    ):
        if cat.custom_cover_key:
            await copy_cover(db, cat, collection)
        elif isinstance(pin, int) and pin in member_ids:
            collection.cover_image_id = pin
    await db.flush()
    # Substitute the collection tile at the category's index in the parent
    # scope and persist contiguous positions (copying sort_order alone
    # misplaces the tile when siblings tie — Browse tie-breaks by entity
    # type then id). The collection's own entry, when it already sat in
    # this scope, is dropped in favour of the substitution.
    tiles = await load_scope_tiles(db, cat.parent_id)
    ordered: list[tuple[str, int]] = []
    for tile in tiles:
        if (tile.type, tile.id) == ("collection", collection.id):
            continue
        if (tile.type, tile.id) == ("category", cat.id):
            ordered.append(("collection", collection.id))
        else:
            ordered.append((tile.type, tile.id))
    await apply_positions(db, ordered)
    # The version bump doubles as the drift check: the conditional update
    # only lands when no committed write has advanced the collection since
    # the exactness reads, and the row lock it takes then serializes any
    # late member-write into its own optimistic-concurrency failure after
    # this transaction commits.
    result = await db.execute(
        update(Collection)
        .where(
            Collection.id == collection.id,
            Collection.version == base_version,
        )
        .values(version=base_version + 1)
    )
    if result.rowcount != 1:
        raise HTTPException(
            status_code=409,
            detail=(
                "The collection changed while absorbing — retry the "
                "conversion"
            ),
        )
    collection.version = base_version + 1
    await db.delete(cat)
