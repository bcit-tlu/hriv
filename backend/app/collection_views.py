"""Serialization and per-request visibility helpers for collections.

Separated from ``routers/collections.py`` so other readers — the category
tree in ``routers/categories.py`` embeds collections as Browse tiles — can
build the same ``CollectionSummaryOut`` / ``CollectionOut`` payloads without
importing a sibling router.

Visibility rules (``_ViewerContext``) are the single enforcement point used
by list/detail endpoints, the write API's 404-or-403 gate, and the tree
embed: non-students see every collection; students see their own, ``public``
collections, and ``restricted`` collections passing the program AND group
dual gate (``authz.can_view_collection``) — and, since epic #1525 files
collections into categories, only when the collection's category (if any)
passes the student's category subtree exclusion as well.
"""

from collections.abc import Iterable
from typing import TypeVar

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from .access_levels import access_level
from .authz import (
    is_collection_owner,
    can_change_collection_scope,
    can_delete_collection,
    can_edit_collection,
    can_hide_collection,
    can_transfer_collection,
    collection_scope_locked,
    can_view_collection,
)
from .collection_homes import home_eligibility_error
from .custom_covers import cover_url
from .database import settings
from .models import Category, Collection, CollectionImage, Image, User
from .schemas import (
    CollectionMemberOut,
    CollectionOut,
    CollectionOwnerOut,
    CollectionPermissionsOut,
    CollectionRefOut,
    CollectionSlotOut,
    CollectionSummaryOut,
    ImageLocationOut,
    ImageOut,
    LinkedElsewhereImageOut,
)
from .visibility import (
    get_student_excluded_category_ids,
    get_student_visible_home_collection_ids,
    image_is_live,
    image_row_visible_to_student,
)


_ImageOutT = TypeVar("_ImageOutT", bound=ImageOut)


def image_out(
    img: Image,
    *,
    scrub_instructor_note: bool,
    model: type[_ImageOutT] = ImageOut,
) -> _ImageOutT:
    """Serialize an image, clearing ``instructor_note`` for student viewers.

    Clears the Pydantic copy only: nulling the ORM attribute would mark the
    row dirty and a later commit in the session would persist ``NULL``.
    """
    out = model.model_validate(img)
    if scrub_instructor_note:
        out.instructor_note = None
    return out


def collections_accessible_to(user: User) -> bool:
    return user.role != "student" or settings.collections_student_access


def _category_paths_in_memory(
    categories: Iterable[Category],
) -> dict[int, str]:
    """``{category_id: " › "-joined label path}`` walked in memory.

    Cycle-tolerant: the API's ancestry validation normally keeps the tree
    acyclic, but overlapping moves can commit a loop — a corrupt chain must
    never turn unrelated image reads into 500s. A looping walk stops at the
    loop entry instead of recursing forever.
    """
    by_id = {cat.id: cat for cat in categories}
    paths: dict[int, str] = {}
    visiting: set[int] = set()

    def _walk(cat: Category) -> str:
        if cat.id in paths:
            return paths[cat.id]
        if cat.id in visiting:
            return cat.label
        visiting.add(cat.id)
        parent = by_id.get(cat.parent_id)
        path = cat.label if parent is None else f"{_walk(parent)} › {cat.label}"
        visiting.discard(cat.id)
        paths[cat.id] = path
        return path

    for cat in by_id.values():
        _walk(cat)
    return paths


async def resolve_image_locations(
    db: AsyncSession, images: Iterable[Image], viewer: User | None = None
) -> dict[int, ImageLocationOut]:
    """Resolve each image's ``location`` in ≤2 queries (epic #2091/#2095).

    One categories query builds every label path in memory; one batch query
    loads the home collections actually referenced. A homed image's
    location is its home collection's filing path plus the collection
    itself. The home gate is part of image visibility itself (#2115), so
    nobody can open an image whose home they may not view — with one
    deliberate exception: the gate skips the collections-feature
    availability check, so a student can open collection-homed course
    content while ``collections_student_access`` is off. In that case the
    student may not read the collection through the collections API, so the
    collection identity (id and name) is withheld and only the filing path
    is reported — passing ``viewer`` enables that suppression.
    """
    rows = list(images)
    if not rows:
        return {}
    suppress_home_identity = (
        viewer is not None
        and viewer.role == "student"
        and not collections_accessible_to(viewer)
    )
    categories = (await db.execute(select(Category))).scalars().all()
    paths = _category_paths_in_memory(categories)
    home_ids = {
        img.home_collection_id for img in rows if img.home_collection_id is not None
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
    locations: dict[int, ImageLocationOut] = {}
    for img in rows:
        home = homes.get(img.home_collection_id) if img.home_collection_id else None
        if home is not None:
            locations[img.id] = ImageLocationOut(
                category_path=paths.get(home.category_id) if home.category_id else None,
                home_collection_id=(
                    None if suppress_home_identity else home.id
                ),
                home_collection_name=(
                    None if suppress_home_identity else home.name
                ),
                home_collection_hidden=(
                    home.hidden if viewer is not None and viewer.role != "student" else None
                ),
            )
        else:
            locations[img.id] = ImageLocationOut(
                category_path=(
                    paths.get(img.category_id) if img.category_id is not None else None
                )
            )
    return locations


async def linked_elsewhere_entries(
    db: AsyncSession,
    ctx: "_ViewerContext",
    image_ids: Iterable[int],
    exclude_collection_id: int | None = None,
) -> list[LinkedElsewhereImageOut]:
    """Visibility-aware lookup of which collections link the given images.

    Backs the convert/delete warnings (epic #2091 decision 13). Linking
    collections the caller may view are named; the rest are counted in
    ``hidden_count`` so a private/unfiled collection is never disclosed.
    Images the caller cannot open are omitted entirely. Duplicate slot rows
    for the same pair count once either way.
    ``exclude_collection_id`` skips links in the collection being warned
    about itself.
    """
    ids = list(dict.fromkeys(image_ids))
    if not ids:
        return []
    clauses = [CollectionImage.image_id.in_(ids)]
    if exclude_collection_id is not None:
        clauses.append(CollectionImage.collection_id != exclude_collection_id)
    rows = (
        await db.execute(
            select(Image, Collection)
            .join(CollectionImage, CollectionImage.image_id == Image.id)
            .join(Collection, CollectionImage.collection_id == Collection.id)
            .where(*clauses)
            .order_by(Image.name, Image.id, Collection.name, Collection.id)
        )
    ).all()
    entries: dict[int, LinkedElsewhereImageOut] = {}
    named: dict[int, set[int]] = {}
    hidden: dict[int, set[int]] = {}
    for image, linking in rows:
        if not ctx.can_view_image(image):
            continue
        entry = entries.get(image.id)
        if entry is None:
            entry = LinkedElsewhereImageOut(
                image_id=image.id, image_name=image.name
            )
            entries[image.id] = entry
            named[image.id] = set()
            hidden[image.id] = set()
        if ctx.can_view(linking):
            if linking.id not in named[image.id]:
                named[image.id].add(linking.id)
                entry.collections.append(
                    CollectionRefOut(id=linking.id, name=linking.name)
                )
        else:
            hidden[image.id].add(linking.id)
    for image_id, entry in entries.items():
        entry.hidden_count = len(hidden[image_id])
    return list(entries.values())


class _ViewerContext:
    """Per-request visibility context for the calling user.

    ``excluded_category_ids`` is ``None`` for non-students (no filtering);
    for students it is the set of categories they must not see, computed
    once per request so listing many collections stays O(1) queries.
    ``visible_home_collection_ids`` is its collection-home sibling (epic
    #2091): the collections that admit the student as an image home —
    likewise ``None`` for non-students.
    """

    def __init__(
        self,
        user: User,
        excluded_category_ids: set[int] | None,
        admin_access: bool = False,
        visible_home_collection_ids: set[int] | None = None,
    ) -> None:
        self.user = user
        self.program_ids = {p.id for p in user.programs}
        self.group_ids = {g.id for g in user.groups}
        self.excluded_category_ids = excluded_category_ids
        # The explicit admin view-all opt-in (#1984): admits Private items
        # on this request only — already role/flag-authorized upstream.
        self.admin_access = admin_access
        self.visible_home_collection_ids = visible_home_collection_ids

    @classmethod
    async def build(
        cls, db: AsyncSession, user: User, admin_access: bool = False
    ) -> "_ViewerContext":
        excluded: set[int] | None = None
        visible_homes: set[int] | None = None
        if user.role == "student":
            program_ids = {p.id for p in user.programs}
            group_ids = {g.id for g in user.groups}
            excluded = await get_student_excluded_category_ids(
                db, program_ids, group_ids
            )
            visible_homes = await get_student_visible_home_collection_ids(
                db, user, program_ids, group_ids, excluded
            )
        return cls(user, excluded, admin_access, visible_homes)

    def can_view(self, collection: Collection) -> bool:
        """Both gates AND: the collection's own visibility gate plus the
        ancestor gate of the category it is filed in (a hidden/restricted
        category hides everything inside it, including collections).
        A curatorially hidden collection (#1559) drops out of student view
        unless the student is a user-owner — owners keep access.
        """
        if not collections_accessible_to(self.user):
            return False
        if (
            collection.hidden
            and self.excluded_category_ids is not None
            and not is_collection_owner(self.user, collection)
        ):
            return False
        if (
            self.excluded_category_ids is not None
            and collection.category_id is not None
            and collection.category_id in self.excluded_category_ids
        ):
            return False
        return can_view_collection(
            self.user,
            collection,
            self.program_ids,
            self.group_ids,
            self.admin_access,
        )

    def can_view_image(self, img: Image) -> bool:
        """Same gate as ``GET /api/images/{id}``: non-students see every
        image; students pass the shared home rule (``visibility``
        ``image_row_visible_to_student``): active, and the image's home —
        category, collection, or Browse root — must admit them. A binned
        image (``deleted_at`` set) is invisible to every role.
        """
        if not image_is_live(img):
            return False
        if self.excluded_category_ids is None:
            return True
        return image_row_visible_to_student(
            img, self.excluded_category_ids, self.visible_home_collection_ids or set()
        )

    def visible_images(self, collection: Collection) -> list[Image]:
        images = [
            link.image
            for link in collection.image_links
            if link.image is not None and self.can_view_image(link.image)
        ]
        if not settings.markers_enabled:
            return list({image.id: image for image in images}.values())
        return images


def _owners_out(collection: Collection) -> list[CollectionOwnerOut]:
    """User co-owners (name-sorted for stable display) followed by the
    owning program's entry when set. Empty means orphaned (#1531).
    """
    owners = [
        CollectionOwnerOut(user_id=o.id, name=o.name, role=o.role)
        for o in sorted(
            collection.owners, key=lambda u: (u.name.casefold(), u.id)
        )
    ]
    if collection.owner_program_id is not None and collection.owner_program is not None:
        owners.append(
            CollectionOwnerOut(
                program_id=collection.owner_program_id,
                name=collection.owner_program.name,
            )
        )
    return owners


def is_student_curated(collection: Collection) -> bool:
    """True when a student created or co-owns the collection.

    Checks both the creator audit column (``user_id`` survives ownership
    changes — a removed creator still counts) and the ``collection_owners``
    set. Staff are deliberately excluded: the marker distinguishes student
    work from instructor/admin curation.
    """
    creator = collection.creator
    if creator is not None and creator.role == "student":
        return True
    return any(o.role == "student" for o in collection.owners)


def owner_label(collection: Collection) -> str:
    """Display owner line mirroring the frontend ``describeCollectionOwners``:
    user owners sorted by (name, id) joined with ", ", then the owning
    program as "‹name› (program)"; "No owner" when orphaned. Shared by the
    list's ``q`` search and ``sort=owner`` (#1631).
    """
    parts = [
        o.name
        for o in sorted(
            collection.owners, key=lambda u: (u.name.casefold(), u.id)
        )
    ]
    if (
        collection.owner_program_id is not None
        and collection.owner_program is not None
    ):
        parts.append(f"{collection.owner_program.name} (program)")
    return ", ".join(parts) if parts else "No owner"


def _permissions_for(user: User, collection: Collection) -> CollectionPermissionsOut:
    return CollectionPermissionsOut(
        can_edit=can_edit_collection(user, collection),
        # The hidden level-lock (epic #1975 §4) enforced in
        # ``update_collection`` must be reported here too, or clients send
        # the scope fields a hidden collection would 403 on.
        can_change_scope=can_change_collection_scope(user, collection)
        and not collection_scope_locked(user, collection),
        can_delete=can_delete_collection(user, collection),
        can_transfer=can_transfer_collection(user, collection),
        can_hide=can_hide_collection(user, collection),
    )


def _summary_fields(
    ctx: _ViewerContext, collection: Collection, images: list[Image]
) -> dict:
    # Pinned cover: honored only while it still resolves to a member the
    # caller can view; otherwise the tile falls back to the first visible
    # member and the summary reports ``cover_image_id=None``. An explicit
    # ``cover_blank`` suppresses the member cover entirely — the tile
    # renders its type-logo placeholder.
    custom_thumb = cover_url(collection)
    cover = (
        None
        if collection.cover_blank or custom_thumb
        else next(
            (img for img in images if img.id == collection.cover_image_id),
            images[0] if images else None,
        )
    )
    homed_count = sum(
        1 for img in images if img.home_collection_id == collection.id
    )
    return {
        "id": collection.id,
        "name": collection.name,
        "description": collection.description,
        "type": collection.type,
        "visibility": collection.visibility,
        "hidden": collection.hidden,
        "access_level": access_level(collection.visibility, collection.hidden),
        "owners": _owners_out(collection),
        "student_curated": is_student_curated(collection),
        "home_eligible": (
            home_eligibility_error(collection) is None
            if ctx.user.role in ("admin", "instructor") else None
        ),
        "image_count": len(images),
        # Visible-only, exactly like ``image_count`` (epic #2091/#2095).
        "homed_count": homed_count,
        "linked_count": len(images) - homed_count,
        "cover_thumb": custom_thumb or (cover.thumb if cover is not None else None),
        "has_custom_cover": custom_thumb is not None,
        "cover_image_id": (
            collection.cover_image_id
            if cover is not None and cover.id == collection.cover_image_id
            else None
        ),
        # ``bool()`` covers the pre-flush ``None`` on a just-created row —
        # the server_default only lands on INSERT.
        "cover_blank": bool(collection.cover_blank),
        "version": collection.version,
        "category_id": collection.category_id,
        "sort_order": collection.sort_order,
        # Restriction scope on summaries so Browse tiles can show program/
        # group chips like category tiles (#1567) — ids only, matching the
        # category summary convention.
        "program_ids": [p.id for p in collection.programs],
        "group_ids": [g.id for g in collection.groups],
        "created_at": collection.created_at,
        "updated_at": collection.updated_at,
        "permissions": _permissions_for(ctx.user, collection),
    }


def collection_summary_out(
    ctx: _ViewerContext, collection: Collection
) -> CollectionSummaryOut:
    return CollectionSummaryOut(
        **_summary_fields(ctx, collection, ctx.visible_images(collection))
    )


async def collection_out(
    ctx: _ViewerContext, collection: Collection, db: AsyncSession
) -> CollectionOut:
    images = ctx.visible_images(collection)
    locations = await resolve_image_locations(db, images, ctx.user)
    members = [
        image_out(
            img,
            scrub_instructor_note=ctx.user.role == "student",
            model=CollectionMemberOut,
        )
        for img in images
    ]
    for member, img in zip(members, images):
        member.homed_here = img.home_collection_id == collection.id
        member.location = locations.get(img.id)
    if settings.markers_enabled:
        links = [
            link for link in collection.image_links
            if link.image is not None and ctx.can_view_image(link.image)
        ]
        for member, link in zip(members, links):
            member.slot = CollectionSlotOut(
                id=link.id, viewport_state=link.viewport_state,
                thumb=link.thumb, label=link.label,
            )
    # Binned members keep their rows but are invisible and do not count.
    legacy_member_count = len(
        {link.image_id for link in collection.image_links if image_is_live(link.image)}
    )
    if ctx.excluded_category_ids is not None:
        legacy_member_count = min(legacy_member_count, len(images) + 1)
    return CollectionOut(
        **_summary_fields(ctx, collection, images),
        images=members,
        viewport_state=dict(collection.viewport_state or {}),
        # Nominal membership for unfiltered viewers (non-students). For
        # students the true total would disclose how many images are
        # restricted from them, so the count is clamped to ``len(images) + 1``:
        # enough to signal "hidden members exist" (the restricted-members
        # message deliberately reveals that much) without leaking the total.
        member_count=(
            len(images) if settings.markers_enabled else legacy_member_count
        ),
    )


async def image_ids_in_collections(
    db: AsyncSession, image_ids: Iterable[int]
) -> set[int]:
    """Subset of *image_ids* that belong to any collection, filed or not.

    An image's ``thumb``/``active``/membership renders on the collection's
    list row (``cover_thumb``/``image_count``) and on its Browse tile
    regardless of filing, so writes to it must bump the browse revision even
    when both the image and its collection are uncategorized — the image
    routers historically skip the bump for uncategorized images because they
    never appeared in the tree (epic #1525 / #1527; widened to unfiled
    collections for the list ETag in #1619).
    """
    ids = {i for i in image_ids}
    if not ids:
        return set()
    result = await db.execute(
        select(CollectionImage.image_id)
        .join(Collection, Collection.id == CollectionImage.collection_id)
        .where(CollectionImage.image_id.in_(ids))
        .distinct()
    )
    return set(result.scalars().all())


async def get_visible_collection_or_404(
    db: AsyncSession,
    user: User,
    collection_id: int,
    admin_access: bool = False,
) -> tuple[_ViewerContext, Collection]:
    """Load a collection the caller may view, or raise 404.

    A 404 (not 403) is returned for collections the caller may not see so
    that private collection ids cannot be probed for existence.
    """
    collection = await db.get(Collection, collection_id)
    ctx = await _ViewerContext.build(db, user, admin_access)
    if collection is None or not ctx.can_view(collection):
        raise HTTPException(status_code=404, detail="Collection not found")
    return ctx, collection
