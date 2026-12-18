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
"""

from typing import TYPE_CHECKING

from fastapi import HTTPException
from sqlalchemy import func, or_, select, tuple_, update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Load, lazyload, selectinload

from .authz import can_edit_collection, can_view_collection
from .browse_state import bump_browse_revision
from .database import settings
from .models import (
    BulkImportJob,
    Collection,
    CollectionImage,
    Image,
    SourceImage,
    User,
)
from .tile_order import bump_scopes, scope_key_for
from .visibility import live_images_clause

if TYPE_CHECKING:
    from .schemas import LinkedOriginalMove

# Stable machine-readable codes the UI keys on (mirrors the
# ``private_collection_filed`` convention in routers/collections.py).
INVALID_HOME_COLLECTION = "invalid_home_collection"
MOVE_REQUIRED = "move_required"
COLLECTION_HOLDS_IMAGES = "collection_holds_images"
REASSIGN_REQUIRED = "reassign_required"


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
    if settings.collection_domains_enabled and collection.category_id is None:
        return "Personal collections can link images but cannot hold originals"
    if collection.type != "sequence":
        return "Only sequence collections can hold images"
    if collection.visibility == "private":
        return "A collection that holds images can never be Private"
    if collection.owner_program_id is not None:
        return None
    if any(
        o.role in ("admin", "instructor") and (not settings.collection_domains_enabled or o.active)
        for o in collection.owners
    ):
        return None
    return (
        "Only collections owned by an admin or instructor (or by a "
        "program) can hold images"
    )


async def validate_home_collection(
    db: AsyncSession, user: User, home_collection_id: int
) -> Collection:
    """Resolve and validate a collection as a home destination for *user*.

    422 ``invalid_home_collection`` when the collection is missing or fails
    epic rule 8; 403 when the caller may not edit it (homing writes its
    member list, so edit authority is the right bar).
    """
    collection = (
        await db.execute(
            select(Collection)
            .options(
                selectinload(Collection.owners),
                selectinload(Collection.programs),
                selectinload(Collection.groups),
            )
            .where(Collection.id == home_collection_id)
        )
    ).scalars().one_or_none()
    return _check_home(user, home_collection_id, collection)


def _check_home(user: User, home_collection_id: int, collection: Collection | None) -> Collection:
    # Existence and visibility share one response: a collection the caller
    # may not even view (e.g. someone else's Private collection) must be
    # indistinguishable from a missing one.
    if collection is None or not can_view_collection(
        user,
        collection,
        {p.id for p in user.programs},
        {g.id for g in user.groups},
    ):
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
    """True when the collection holds images now or has in-flight writes
    homed to it.

    One statement, one consistent snapshot: homed images, uploads still
    pending/processing, and queued/running bulk-import jobs whose first
    source rows do not exist yet. The single snapshot is what closes the
    completion race — a job that commits mid-check is either already
    visible as an image or still visible as a processing source row; a
    queued import is visible on its job row before any source row exists.
    """
    return bool(
        await db.scalar(
            select(
                or_(
                    select(Image.id)
                    .where(Image.home_collection_id == collection_id)
                    .exists(),
                    select(SourceImage.id)
                    .where(
                        SourceImage.home_collection_id == collection_id,
                        SourceImage.status.in_(("pending", "processing")),
                    )
                    .exists(),
                    select(BulkImportJob.id)
                    .where(
                        BulkImportJob.home_collection_id == collection_id,
                        BulkImportJob.status.in_(("pending", "processing")),
                    )
                    .exists(),
                )
            )
        )
    )


def reassign_required_detail(collections: list[Collection]) -> dict:
    """409 detail for epic decision 21: the request would strand collections
    that hold images. The caller must retry with ``reassign_to_user_id``
    naming an active admin or instructor who takes ownership in the same
    transaction."""
    return {
        "code": REASSIGN_REQUIRED,
        "message": (
            "These collections hold images and would be left without an "
            "eligible owner — choose an active admin or instructor to take "
            "ownership (reassign_to_user_id)"
        ),
        "collections": [
            {"id": c.id, "name": c.name, "type": c.type}
            for c in sorted(collections, key=lambda c: (c.name.casefold(), c.id))
        ],
    }


async def resolve_reassign_target(
    db: AsyncSession, reassign_to_user_id: int, departing_user_ids: set[int]
) -> User:
    """Validate a ``reassign_to_user_id`` target (epic decision 21).

    The target must exist, be active, be an admin or instructor, and not be
    one of the users the request removes or makes ineligible.
    """
    target = await db.get(User, reassign_to_user_id)
    if target is None:
        raise HTTPException(
            422, f"Invalid reassign_to_user_id: {reassign_to_user_id}"
        )
    if target.id in departing_user_ids:
        raise HTTPException(
            422,
            "reassign_to_user_id cannot be one of the users being removed",
        )
    if target.role not in ("admin", "instructor"):
        raise HTTPException(
            422, "reassign_to_user_id must be an admin or instructor"
        )
    if not target.active:
        raise HTTPException(422, "reassign_to_user_id must be an active user")
    return target


def _has_eligible_owner(collection: Collection, excluding: set[int]) -> bool:
    """True when the collection keeps an active admin/instructor user owner
    outside *excluding* (epic rule 8's ownership prong)."""
    return any(
        o.role in ("admin", "instructor") and o.active and o.id not in excluding
        for o in collection.owners
    )


async def collections_needing_reassign_for_users(
    db: AsyncSession, user_ids: set[int]
) -> list[Collection]:
    """Holding collections whose last eligible ownership leaves with *user_ids*.

    A collection is stranded when it holds images (or has in-flight homed
    writes), has no owning program, at least one owner is in the departing
    set, and no owner outside the set is an active admin or instructor
    (epic rule 8 / decision 21). Works for deletion (rows cascade away)
    and for demotion/deactivation (rows remain but no longer count).

    Candidates are locked ``FOR UPDATE`` in id order so two concurrent
    lifecycle writes cannot each count the other's departing owner as the
    replacement: the second transaction's select waits for the first to
    commit, then evaluates eligibility against post-commit ownership.
    """
    if not user_ids:
        return []
    candidates = (
        (
            await db.execute(
                select(Collection)
                .where(
                    Collection.owner_program_id.is_(None),
                    Collection.owners.any(User.id.in_(user_ids)),
                )
                .order_by(Collection.id)
                .with_for_update()
            )
        )
        .scalars()
        .unique()
        .all()
    )
    stranded: list[Collection] = []
    for collection in candidates:
        if _has_eligible_owner(collection, user_ids):
            continue
        if await collection_holds_images(db, collection.id):
            stranded.append(collection)
    return stranded


async def collections_needing_reassign_for_program(
    db: AsyncSession, program_id: int
) -> list[Collection]:
    """Holding collections stranded when *program_id* stops owning them.

    Deleting a program SET NULLs ``owner_program_id``; a collection it owns
    that has no active admin/instructor user owner would become ownerless
    (epic decision 21).

    Candidates are locked ``FOR UPDATE`` in id order — the same lock the
    user-lifecycle guard takes — so a program delete and a concurrent
    demotion/deactivation of the last eligible user owner serialize instead
    of each counting the other as the remaining owner.
    """
    candidates = (
        (
            await db.execute(
                select(Collection)
                .where(Collection.owner_program_id == program_id)
                .order_by(Collection.id)
                .with_for_update()
            )
        )
        .scalars()
        .unique()
        .all()
    )
    stranded: list[Collection] = []
    for collection in candidates:
        if _has_eligible_owner(collection, set()):
            continue
        if await collection_holds_images(db, collection.id):
            stranded.append(collection)
    return stranded


async def apply_reassignment(
    db: AsyncSession, collections: list[Collection], target: User
) -> None:
    """Add *target* as a co-owner of each stranded collection.

    Ownership moves in the same transaction as the delete/demotion; a
    departing user's own rows still cascade away with them. ``version``
    advances like ``PUT …/owners`` so a member/scope write validated
    against the old version fails its concurrency check.
    """
    if settings.collection_domains_enabled and any(
        c.category_id is None for c in collections
    ):
        raise HTTPException(409, "Review legacy unfiled image homes before reassignment")
    for collection in collections:
        if all(o.id != target.id for o in collection.owners):
            collection.owners.append(target)
        collection.version += 1


async def ensure_home_membership(
    db: AsyncSession, image: Image, collection_id: int
) -> None:
    """Guarantee the rule-6 invariant: *image* is a member of its home.

    Creates the ``collection_images`` row appended to the end of the member
    order when absent; an already-linked image keeps its existing row and
    position. The collection's ``version`` advances either way: a home
    transition that reuses an existing link must still invalidate any
    member-list replacement that read the collection before the move,
    or that edit's optimistic-concurrency check cannot fail and the
    newly homed image could be dropped from its own home.
    """
    # A queue retry or remembered restore destination can predate the
    # rollout. Check again at the actual home write, not just at enqueue.
    if settings.collection_domains_enabled:
        home = await db.scalar(
            select(Collection)
            .where(Collection.id == collection_id)
            .options(lazyload("*"), selectinload(Collection.owners))
            .execution_options(populate_existing=True)
            .with_for_update(key_share=True)
        )
        reason = home_eligibility_error(home) if home else "Missing home collection"
        if reason:
            raise HTTPException(422, invalid_home_collection_detail(reason, collection_id))
    link = await db.scalar(
        select(CollectionImage.id).where(
            CollectionImage.collection_id == collection_id,
            CollectionImage.image_id == image.id,
        )
    )
    if link is None:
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


async def move_linked_originals(
    db: AsyncSession, user: User, moves: list[LinkedOriginalMove]
) -> None:
    """Promote existing links, never append a missing link or remove a slot."""
    by_image = {move.image_id: move for move in moves}
    destinations = {move.destination_id for move in moves}
    conflict = HTTPException(
        status_code=409,
        detail="An original or collection changed. Refresh and review the moves again.",
    )
    # Match the tile-order revision-before-rows contract. A stale plan rolls
    # back these bumps with the rest of the transaction.
    scopes = {scope_key_for(m.source_category_id) for m in moves}
    await bump_scopes(db, scopes | {scope_key_for(None)})
    affected = destinations | {m.source_collection_id for m in moves if m.source_collection_id}
    locked = await db.scalars(
        select(Collection)
        .options(
            Load(Collection).lazyload("*"), selectinload(Collection.owners),
            selectinload(Collection.programs), selectinload(Collection.groups),
        )
        .where(Collection.id.in_(affected))
        .order_by(Collection.id).with_for_update()
        .execution_options(populate_existing=True)
    )
    homes = {home.id: home for home in locked}
    for cid in sorted(destinations):
        _check_home(user, cid, homes.get(cid))
    images = (await db.scalars(
        select(Image).options(lazyload("*"))
        .where(Image.id.in_(by_image), live_images_clause())
        .order_by(Image.id).with_for_update().execution_options(populate_existing=True)
    )).all()
    if len(images) != len(moves):
        raise HTTPException(status_code=404, detail="One or more images not found")
    pairs = {(m.image_id, m.destination_id) for m in moves}
    linked = await db.execute(
        select(CollectionImage.image_id, CollectionImage.collection_id)
        .where(tuple_(CollectionImage.image_id, CollectionImage.collection_id).in_(pairs))
        .with_for_update()
    )
    if set(linked) != pairs:
        raise conflict
    for image in images:
        move = by_image[image.id]
        if (
            image.category_id != move.source_category_id
            or image.home_collection_id != move.source_collection_id
            or image.home_collection_id == move.destination_id
            or homes[move.destination_id].version != move.destination_version
        ):
            raise conflict
    # Membership rows (including every saved view in the former home)
    # stay untouched. Invalidate each affected collection only once.
    for image in images:
        image.category_id = None
        image.home_collection_id = by_image[image.id].destination_id
        image.version += 1
    await db.execute(
        sql_update(Collection).where(Collection.id.in_(affected))
        .values(version=Collection.version + 1)
    )
    await bump_browse_revision(db)


async def drop_home_membership(
    db: AsyncSession, image: Image, *, keep_link: bool
) -> list[str | None]:
    """Undo the rule-6 invariant on move-out: every membership row the
    image holds in its old home is removed unless the request keeps the
    image as a linked member.

    A sequence can slot the same image several times (one row per saved
    view), so this must delete *all* rows for the pair — deleting one
    would leave the image linked from the home it just left. Returns the
    removed rows' thumbnail paths so the caller can clean the files up
    after commit (``cleanup_slot_thumbs``), matching
    ``replace_collection_images``.
    """
    if keep_link or image.home_collection_id is None:
        return []
    home_id = image.home_collection_id
    links = (
        await db.execute(
            select(CollectionImage).where(
                CollectionImage.collection_id == home_id,
                CollectionImage.image_id == image.id,
            )
        )
    ).scalars().all()
    removed_thumbs = [link.thumb for link in links]
    for link in links:
        await db.delete(link)
    if links:
        await db.execute(
            sql_update(Collection)
            .where(Collection.id == home_id)
            .values(version=Collection.version + 1)
        )
    return removed_thumbs


async def collection_delete_blocker(
    db: AsyncSession, collection_id: int
) -> str | None:
    """Why *collection_id* cannot be deleted right now, or ``None``.

    Only in-flight writes block: an upload still pending/processing or a
    bulk import still queued/running would otherwise populate a deleted
    collection. Images the collection already holds do not block — since
    #2096 they are soft-deleted into the recycle bin in the same
    transaction as the delete. Terminal records (completed/failed uploads,
    finished jobs) do not block either — their destination pointer is
    detached instead (``detach_terminal_home_writes``), preserving rows,
    files and job history.
    """
    if await db.scalar(
        select(
            or_(
                select(SourceImage.id)
                .where(
                    SourceImage.home_collection_id == collection_id,
                    SourceImage.status.in_(("pending", "processing")),
                )
                .exists(),
                select(BulkImportJob.id)
                .where(
                    BulkImportJob.home_collection_id == collection_id,
                    BulkImportJob.status.in_(("pending", "processing")),
                )
                .exists(),
            )
        )
    ):
        return (
            "Uploads or imports are still writing into this collection — "
            "wait for them to finish before deleting it"
        )
    return None


async def homed_live_images_for_delete(
    db: AsyncSession, collection_id: int
) -> list[Image]:
    """The live images homed in *collection_id*, locked FOR UPDATE in id
    order, ready to bin inside the delete transaction (#2096).

    The lock serializes against a concurrent Move Image out of the
    collection: the mover either commits first — READ COMMITTED then
    re-reads the newest ``home_collection_id`` and the row drops out of
    this selection — or blocks on the row lock and runs after the binning,
    at which point its target validation fails because the collection is
    being deleted.
    """
    return list(
        (
            await db.execute(
                select(Image)
                .where(
                    Image.home_collection_id == collection_id,
                    live_images_clause(),
                )
                .order_by(Image.id)
                .with_for_update()
            )
        ).scalars()
    )


async def detach_terminal_home_writes(
    db: AsyncSession, collection_id: int
) -> None:
    """NULL ``home_collection_id`` on terminal upload/import records.

    Called while deleting a collection so the RESTRICT keys do not pin
    an emptied former destination forever. Strictly terminal statuses:
    an upload or import that commits *after* ``collection_delete_blocker``
    ran keeps its destination, so the RESTRICT key (not this check) is
    the serialization backstop — the delete rolls back instead of the
    worker homing restricted-destined images at the Browse root.
    """
    await db.execute(
        sql_update(SourceImage)
        .where(
            SourceImage.home_collection_id == collection_id,
            SourceImage.status.in_(("completed", "failed")),
        )
        .values(home_collection_id=None)
    )
    await db.execute(
        sql_update(BulkImportJob)
        .where(
            BulkImportJob.home_collection_id == collection_id,
            BulkImportJob.status.in_(("completed", "failed", "cancelled")),
        )
        .values(home_collection_id=None)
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
