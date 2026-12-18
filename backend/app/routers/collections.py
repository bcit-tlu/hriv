"""Collections: user- or program-owned groupings of existing images.

Read endpoints only enforce *who may see what*; every response is filtered
server-side. Non-students see all collections. Students see their own,
``public`` collections, and ``restricted`` collections passing the program
AND group dual gate (``authz.can_view_collection``). Inside a collection a
student only receives images they could open via ``GET /api/images/{id}``
(active + category visible); hidden images are omitted, not an error. A
whole-list ``PUT …/images`` from such a caller retains those hidden members
(appended after the submitted list) rather than dropping them.

Write endpoints re-check authority server-side on every call: a caller who
cannot *view* a collection gets 404 (never 403, so private ids cannot be
probed); a caller who can view but not edit gets 403. PATCH / images /
viewport carry a ``version`` token; a stale token yields 409 whose ``detail``
is the current ``CollectionOut`` so the client can rebase.

Ownership is the ``collection_owners`` user set plus the optional
``owner_program_id`` program (#1531). ``PUT …/owners`` wholesale-replaces
the user-owner set and ``POST …/transfer`` reassigns program ownership
(setting a program clears the user-owner rows; ``program_id: null`` clears
it and 422s when that would orphan). Both are gated by
``authz.can_transfer_collection``: admins may manage owners of any
collection; instructors only collections they own/co-own or that belong to
one of their programs — and transfer targets limited to their own programs.
Owner targets for ``PUT /owners`` may be any active user. Collections with
no owner rows AND no program owner are orphaned (admin-only until
reassigned); ``collections.user_id`` is creator audit, not ownership.

``GET /api/collections`` carries a weak revision-based ETag (#1619),
``W/"collections-{browse_revision}-{hash}"``, where the hash covers the
viewer's id/role/programs/groups and the canonical query string. A matching
``If-None-Match`` short-circuits to ``304 Not Modified`` before the
collection select runs; responses also set ``Cache-Control: private,
no-cache`` and ``X-Browse-Revision``. Every mutation that changes a
list-visible row bumps the browse revision — including writes to unfiled
collections, which appear in the list even though they never render on
Browse.

Browse placement (epic #1525 / #1527): ``category_id`` files a collection
into the category tree (``None`` = unfiled, not on Browse). ``POST
…/{id}/move`` is admin/instructor-only and independent of ownership — filing
is curatorial like moving images/categories — bumps affected category
tile-order scope revisions (revision-then-rows lock order) and the browse ETag
revision, and carries the same ``version`` optimistic-concurrency token as
PATCH.
Serialization/visibility helpers live in ``app.collection_views`` so the
category tree can embed collection summaries without importing this router.
"""

import hashlib
import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from opentelemetry import metrics
from sqlalchemy import Select, func, select, update as sql_update
from sqlalchemy.exc import InvalidRequestError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import lazyload, selectinload

from ..access_levels import ACCESS_LEVEL_SORT_ORDER, access_level
from ..auth import admin_access_opt_in, get_current_user, require_role
from ..authz import (
    can_attach_group_to_collection,
    can_attach_program_to_collection,
    can_change_collection_scope,
    can_delete_collection,
    can_edit_collection,
    can_hide_collection,
    can_transfer_collection,
    collection_scope_locked,
)
from ..browse_state import bump_browse_revision, get_browse_revision
from ..collection_homes import (
    collection_delete_blocker,
    collection_holds_images,
    collection_holds_images_detail,
    detach_terminal_home_writes,
    dropped_homed_member_ids,
    homed_live_images_for_delete,
    move_linked_originals,
    move_required_detail,
)
from ..collection_slots import (
    SlotPlan,
    apply_slots,
    cleanup_slot_thumbs,
    finish_slot_changes,
    resolve_slots,
    validate_slot_caps,
)
from ..collection_views import (
    _ViewerContext,
    _owners_out,
    collection_out,
    collection_summary_out,
    collections_accessible_to,
    get_visible_collection_or_404,
    is_student_curated,
    linked_elsewhere_entries,
    owner_label,
    resolve_image_locations,
)
from ..custom_covers import cover_url, prepare_cover, set_cover
from ..database import get_db, settings
from ..models import (
    COLLECTION_TYPES,
    COLLECTION_VISIBILITIES,
    STUDENT_MAX_COLLECTIONS_PER_TYPE,
    STUDENT_SEQUENCE_MAX_IMAGES,
    SYNCHRONIZED_COLLECTION_MAX_IMAGES,
    Category,
    Collection,
    CollectionImage,
    Group,
    Image,
    Program,
    User,
    collection_owners,
)
from ..conversions import (
    absorb_category_into_collection,
    convert_collection_to_category,
    duplicates_report,
)
from ..recycle_bin import soft_delete_images
from ..schemas import (
    AbsorbCategoryRequest,
    CategoryOut,
    CollectionBulkDelete,
    CollectionBulkUpdate,
    CollectionCreate,
    CollectionDeleteImpactOut,
    CollectionGraphCategoryOut,
    CollectionGraphImageOut,
    CollectionGraphNodeOut,
    CollectionGraphOut,
    CollectionImagesUpdate,
    CollectionMove,
    CollectionOut,
    CollectionOwnersUpdate,
    CollectionOwnerOut,
    CollectionSummaryOut,
    CollectionTransfer,
    CollectionRefOut,
    CollectionUpdate,
    CollectionViewportUpdate,
    CollectionsGraphOut,
    ConvertToCategoryImpactOut,
    ConvertToCategoryOut,
    ConvertToCategoryRequest,
    DroppedLinkedMemberOut,
    DuplicatesReportCategoryOut,
    DuplicatesReportCollectionOut,
    DuplicatesReportRowOut,
    ImageLocationOut,
    LinkedElsewhereImageOut,
    LinkedElsewhereOut,
    MoveLinkedOriginals,
    OwnerlessCollectionsSummaryOut,
)
from ..tile_order import bump_scopes, collection_scope_keys, lock_scope_revision
from ..visibility import (
    image_is_live,
    live_images_clause,
    student_visible_images_clause,
)

CollectionDomain = Literal["all", "personal", "course"]


def _inventory(domain: CollectionDomain) -> Select[tuple[Collection]]:
    """Filing is independent of audience, ownership and the student-curated facet."""
    stmt = select(Collection)
    if settings.collection_domains_enabled:
        if domain == "personal":
            return stmt.where(Collection.category_id.is_(None))
        if domain == "course":
            return stmt.where(Collection.category_id.is_not(None))
    return stmt


_meter = metrics.get_meter(__name__)

# Collections-list 304 short-circuit observability (#1619), mirroring the
# browse-tree pair in routers/categories.py: the counter splits successful
# full builds from ETag short-circuits; the histogram measures the avoided
# work so "work saved" ≈ not_modified count × mean build duration. `outcome`
# is on the metric-label allowlist in docs/observability-conventions.md.
_collections_list_requests = _meter.create_counter(
    "hriv.collections_list.requests",
    description="GET /api/collections responses by outcome",
    unit="1",
)
_collections_list_build_duration = _meter.create_histogram(
    "hriv.collections_list.build.duration",
    description="Collection list build duration on non-short-circuited requests",
    unit="s",
)


def require_collections_enabled() -> None:
    """Router-wide gate for the ``COLLECTIONS_ENABLED`` dark-launch flag.

    Every collections endpoint returns the same 404 as an unknown route while
    the feature is off, so the API surface is indistinguishable from a build
    without collections. Evaluated per request so tests (and operators
    reloading settings) can flip it without rebuilding the app.
    """
    if not settings.collections_enabled:
        raise HTTPException(status_code=404, detail="Not Found")


def require_collections_access(
    user: Annotated[User, Depends(get_current_user)],
) -> None:
    """Hide collections from gated students, including collection owners.

    CollectionsFeatureMiddleware runs pre-auth at the ASGI layer and cannot
    enforce a role gate; this dependency resolves the authenticated user.
    """
    if not collections_accessible_to(user):
        raise HTTPException(status_code=404, detail="Not Found")


router = APIRouter(
    prefix="/collections",
    tags=["collections"],
    dependencies=[
        Depends(require_collections_enabled),
        Depends(require_collections_access),
    ],
)


# ── List search / sort / paging (#1631) ───────────────────────────────────

_LIST_SORT_KEYS = frozenset({
    "id",
    "name",
    "type",
    "visibility",
    "access_level",
    "description",
    "category",
    "image_count",
    "owner",
    "hidden",
    "created_at",
    "updated_at",
})
# Sorts whose natural reading order is descending when ``direction`` is
# omitted (recency / magnitude); text columns default to ascending.
_LIST_DESC_DEFAULT = frozenset({"id", "image_count", "created_at", "updated_at"})


def _category_label_path(by_id: dict[int, Category], category: Category) -> str:
    """``›``-joined label path from the root down to *category*."""
    labels: list[str] = []
    node: Category | None = category
    while node is not None:
        labels.append(node.label)
        node = by_id.get(node.parent_id)
    return " › ".join(reversed(labels))


def _category_with_descendants(
    by_id: dict[int, Category], root_ids: list[int]
) -> set[int]:
    """*root_ids* plus every descendant id, walked via ``parent_id``."""
    children: dict[int | None, list[int]] = {}
    for cat in by_id.values():
        children.setdefault(cat.parent_id, []).append(cat.id)
    allowed: set[int] = set()
    stack = list(root_ids)
    while stack:
        cat_id = stack.pop()
        if cat_id in allowed:
            continue
        allowed.add(cat_id)
        stack.extend(children.get(cat_id, []))
    return allowed


def _category_hidden(
    by_id: dict[int, Category], category_id: int | None
) -> bool:
    """True when the filed category or any ancestor is ``status="hidden"``
    (mirrors the hidden-subtree rule in ``app.visibility``)."""
    node = by_id.get(category_id) if category_id is not None else None
    while node is not None:
        if node.status == "hidden":
            return True
        node = by_id.get(node.parent_id)
    return False


def _list_sort_key(
    collection: Collection,
    sort: str,
    cat_by_id: dict[int, Category],
    image_counts: dict[int, int],
) -> object:
    """Primary sort key for one collection (ties break on ``id``)."""
    if sort == "name":
        return collection.name.casefold()
    if sort == "type":
        return collection.type
    if sort == "visibility" or sort == "access_level":
        # The access-level ladder (epic #1975 §10): Private, Hidden,
        # Restricted, Public — ordered on the derived level, not the
        # stored audience alone. ``access_level`` (#1979) is the Scope
        # column's explicit key for the same ordering — a hidden
        # restricted and a hidden public row sort adjacently instead of
        # straddling the visible restricted rows.
        return ACCESS_LEVEL_SORT_ORDER[
            access_level(collection.visibility, collection.hidden)
        ]
    if sort == "description":
        return (collection.description or "").casefold()
    if sort == "owner":
        return owner_label(collection).casefold()
    if sort == "category":
        cat = (
            cat_by_id.get(collection.category_id)
            if collection.category_id is not None
            else None
        )
        label = "Unfiled" if cat is None else _category_label_path(cat_by_id, cat)
        return label.casefold()
    if sort == "hidden":
        return bool(
            collection.hidden
            or _category_hidden(cat_by_id, collection.category_id)
        )
    if sort == "image_count":
        return image_counts.get(collection.id, 0)
    if sort == "id":
        return collection.id
    if sort == "created_at":
        return collection.created_at
    # sort is validated to the allowlist; the only remaining key.
    return collection.updated_at


async def _caller_visible_image_counts(
    db: AsyncSession, ctx: _ViewerContext, collection_ids: list[int]
) -> dict[int, int]:
    """Grouped count of caller-visible members per collection — the
    SQL twin of ``len(ctx.visible_images(c))`` without loading image rows.
    Students get the shared home-rule clause (``visibility``
    ``student_visible_images_clause``) behind
    ``_ViewerContext.can_view_image``; everyone else counts every member.
    Binned members count for nobody."""
    if not collection_ids:
        return {}
    stmt = (
        select(
            CollectionImage.collection_id,
            func.count() if settings.markers_enabled
            else func.count(func.distinct(CollectionImage.image_id)),
        )
        .join(Image, Image.id == CollectionImage.image_id)
        .where(CollectionImage.collection_id.in_(collection_ids), live_images_clause())
        .group_by(CollectionImage.collection_id)
    )
    if ctx.excluded_category_ids is not None:
        stmt = stmt.where(
            student_visible_images_clause(
                ctx.excluded_category_ids,
                ctx.visible_home_collection_ids or set(),
            )
        )
    return dict((await db.execute(stmt)).all())


def _list_etag(user: User, browse_revision: int, query_fragment: str) -> str:
    """Weak ETag for one (viewer, canonical query) pair at *browse_revision*.

    The viewer fragment covers id, role, program and group membership for
    every role — not just students — because ``permissions.can_transfer``
    depends on instructor program membership and ``mine``/owner permissions
    depend on the user id (#1619).
    """
    programs = ",".join(str(i) for i in sorted({p.id for p in user.programs}))
    groups = ",".join(str(i) for i in sorted({g.id for g in user.groups}))
    viewer = f"{user.id}|{user.role}|{programs}|{groups}"
    digest = hashlib.sha256(f"{viewer}\n{query_fragment}".encode()).hexdigest()[:32]
    return f'W/"collections-{browse_revision}-{digest}"'


def _etag_matches(header_value: str, etag: str) -> bool:
    """RFC 9110 weak comparison for ``If-None-Match``: an optional ``W/``
    prefix is stripped from both sides before comparing the opaque tag."""
    for candidate in header_value.split(","):
        candidate = candidate.strip()
        if candidate == "*":
            return True
        if candidate.removeprefix("W/") == etag.removeprefix("W/"):
            return True
    return False


@router.get("", response_model=list[CollectionSummaryOut])
async def list_collections(
    user: Annotated[User, Depends(get_current_user)],
    type: str | None = None,
    mine: bool = False,
    owner_user_id: int | None = None,
    owner_program_id: int | None = None,
    orphaned: bool = False,
    uncategorized: bool = False,
    q: str | None = None,
    visibility: Annotated[list[str] | None, Query()] = None,
    hidden: bool | None = None,
    category_id: Annotated[list[int] | None, Query()] = None,
    student_curated: bool | None = None,
    sort: str = "updated_at",
    direction: str | None = None,
    limit: Annotated[int | None, Query(ge=1, le=100)] = None,
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=200)] = None,
    request: Request = None,  # type: ignore[assignment]
    response: Response = None,  # type: ignore[assignment]
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
    domain: CollectionDomain = "all",
):
    """List collections visible to the caller (server-side filtered).

    ``orphaned=true`` (collections with no user-owner rows and no program
    owner — e.g. after a program delete) is an admin-only filter; other
    roles receive 403. ``mine`` / ``owner_user_id`` match
    ``collection_owners`` membership (#1531). ``uncategorized=true`` selects
    the unfiled queue: collections not shown on Browse because their
    ``category_id`` is null. With collection domains enabled, ``domain``
    selects ``personal`` (unfiled), ``course`` (filed) or ``all`` (default)
    before filtering, counting and paging.

    Search / sort / paging (#1631) all run after the visibility gate:

    * ``q`` — case-insensitive substring over name, description and the
      owner label; ``%``/``_`` are literal, blank values are ignored.
    * ``visibility`` — repeatable; each value must be private, public or
      restricted (**422** otherwise). It filters on the *stored* audience;
      ``hidden`` is a separate boolean filter on the stored flag (epic
      #1975 §10 — filters follow the stored fields).
    * ``category_id`` — repeatable, ancestor-aware: matches collections
      filed in a listed category or any descendant; unfiled never matches.
    * ``student_curated`` — ``true`` keeps only collections whose creator
      or a co-owner is a student (the marker the UI badges); ``false``
      keeps the rest.
    * ``sort`` — one of ``id``, ``name``, ``type``, ``visibility``
      (the derived access-level ladder: Private, Hidden, Restricted,
      Public — ``private`` wins over ``hidden``, which wins over the
      stored ``visibility``, so it matches what the Scope cue displays;
      ``access_level`` is an explicit alias for the same ordering),
      ``description``, ``category`` (``›``-joined label path, unfiled sorts
      as "Unfiled"), ``image_count`` (caller-visible members), ``owner``,
      ``hidden`` (collection flag or a hidden ancestor category),
      ``created_at``, ``updated_at``; anything else is **422**.
      ``direction`` is ``asc``/``desc`` (default ``desc`` for ``id``,
      ``image_count``, ``created_at``, ``updated_at``; ``asc`` otherwise);
      ties always break on ``id`` in the same direction.
    * ``page`` + ``page_size`` slice the sorted result; ``page`` without
      ``page_size`` is **422**. The pre-slice count is reported in the
      ``X-Total-Count`` header. ``limit`` (the drawer/shelf cap) may not be
      combined with ``page``/``page_size`` (**422**) and is applied after
      visibility filtering, so inaccessible collections do not consume
      result slots.

    Member images are only loaded for the returned slice: the first query
    skips ``image_links`` (``lazyload``) and the page rows are hydrated with
    a second ``populate_existing`` select.

    Conditional requests (#1619): the response carries a weak
    ``W/"collections-{revision}-{hash}"`` ETag (viewer + canonical query)
    plus ``Cache-Control: private, no-cache`` and ``X-Browse-Revision``. A
    matching ``If-None-Match`` (or ``*``) returns ``304`` before the
    collection select runs.
    """
    if type is not None and type not in COLLECTION_TYPES:
        raise HTTPException(
            status_code=422,
            detail=f"type must be one of {', '.join(COLLECTION_TYPES)}",
        )
    if orphaned and user.role != "admin":
        raise HTTPException(
            status_code=403, detail="Only admins may list orphaned collections"
        )
    for value in visibility or []:
        if value not in COLLECTION_VISIBILITIES:
            raise HTTPException(
                status_code=422,
                detail=(
                    "visibility must be one of "
                    f"{', '.join(COLLECTION_VISIBILITIES)}"
                ),
            )
    if sort not in _LIST_SORT_KEYS:
        raise HTTPException(
            status_code=422,
            detail=f"sort must be one of {', '.join(sorted(_LIST_SORT_KEYS))}",
        )
    if direction is not None and direction not in ("asc", "desc"):
        raise HTTPException(
            status_code=422, detail="direction must be asc or desc"
        )
    if page is not None and page_size is None:
        raise HTTPException(
            status_code=422, detail="page requires page_size"
        )
    if limit is not None and (page is not None or page_size is not None):
        raise HTTPException(
            status_code=422,
            detail="limit cannot be combined with page/page_size",
        )

    # ── Browse-revision 304 short-circuit (#1619) ──
    # The list renders unfiled collections too, so every collection write —
    # filed or not — bumps the same browse revision the tree uses; a matching
    # ETag therefore proves this exact query result is unchanged.
    browse_revision = await get_browse_revision(db)
    query_fragment = "|".join(
        [
            str(type),
            str(admin_access),
            str(mine),
            str(owner_user_id),
            str(owner_program_id),
            str(orphaned),
            str(uncategorized),
            (q or "").strip().casefold(),
            ",".join(sorted(visibility or [])),
            str(hidden),
            ",".join(str(i) for i in sorted(category_id or [])),
            str(student_curated),
            str(sort),
            str(direction),
            str(limit),
            str(page),
            str(page_size),
        ]
    )
    if settings.collection_domains_enabled:
        query_fragment += f"|domain={domain}"
    etag = _list_etag(user, browse_revision, query_fragment)
    if response is not None:
        response.headers["ETag"] = etag
        response.headers["Cache-Control"] = "private, no-cache"
        response.headers["X-Browse-Revision"] = str(browse_revision)

    if request is not None:
        client_etags = request.headers.get("if-none-match", "")
        if _etag_matches(client_etags, etag):
            _collections_list_requests.add(1, {"outcome": "not_modified"})
            return Response(
                status_code=304,
                headers={
                    "ETag": etag,
                    "Cache-Control": "private, no-cache",
                    "X-Browse-Revision": str(browse_revision),
                },
            )

    build_started = time.monotonic()
    stmt = _inventory(domain).options(lazyload(Collection.image_links))
    if type is not None:
        stmt = stmt.where(Collection.type == type)
    if mine:
        stmt = stmt.where(Collection.owners.any(User.id == user.id))
    if owner_user_id is not None:
        stmt = stmt.where(Collection.owners.any(User.id == owner_user_id))
    if owner_program_id is not None:
        stmt = stmt.where(Collection.owner_program_id == owner_program_id)
    if orphaned:
        stmt = stmt.where(
            ~Collection.owners.any(), Collection.owner_program_id.is_(None)
        )
    if uncategorized:
        stmt = stmt.where(Collection.category_id.is_(None))
    stmt = stmt.order_by(Collection.updated_at.desc(), Collection.id.desc())

    collections = (await db.execute(stmt)).scalars().unique().all()
    ctx = await _ViewerContext.build(db, user, admin_access)
    visible = [c for c in collections if ctx.can_view(c)]

    needle = (q or "").strip().casefold()
    if needle:
        visible = [
            c
            for c in visible
            if needle in c.name.casefold()
            or needle in (c.description or "").casefold()
            or needle in owner_label(c).casefold()
        ]
    if visibility:
        wanted = set(visibility)
        visible = [c for c in visible if c.visibility in wanted]
    if hidden is not None:
        visible = [c for c in visible if bool(c.hidden) == hidden]
    if student_curated is not None:
        visible = [c for c in visible if is_student_curated(c) == student_curated]

    cat_by_id: dict[int, Category] = {}
    if category_id or sort in ("category", "hidden"):
        categories = (await db.execute(select(Category))).scalars().all()
        cat_by_id = {c.id: c for c in categories}
    if category_id:
        filed_in = _category_with_descendants(cat_by_id, category_id)
        visible = [c for c in visible if c.category_id in filed_in]

    image_counts = (
        await _caller_visible_image_counts(
            db, ctx, [c.id for c in visible]
        )
        if sort == "image_count"
        else {}
    )
    descending = (
        direction == "desc"
        if direction is not None
        else sort in _LIST_DESC_DEFAULT
    )
    visible.sort(
        key=lambda c: (
            _list_sort_key(c, sort, cat_by_id, image_counts),
            c.id,
        ),
        reverse=descending,
    )

    if response is not None:
        response.headers["X-Total-Count"] = str(len(visible))
    if page_size is not None:
        offset = (page - 1) * page_size if page is not None else 0
        visible = visible[offset:offset + page_size]
    elif limit is not None:
        visible = visible[:limit]

    if visible:
        hydrated = (
            (
                await db.execute(
                    select(Collection)
                    .where(Collection.id.in_([c.id for c in visible]))
                    .options(
                        selectinload(Collection.image_links)
                        .selectinload(CollectionImage.image)
                    )
                    .execution_options(populate_existing=True)
                )
            )
            .scalars()
            .unique()
            .all()
        )
        by_id = {c.id: c for c in hydrated}
        visible = [by_id.get(c.id, c) for c in visible]
    rows = [collection_summary_out(ctx, c) for c in visible]
    _collections_list_requests.add(1, {"outcome": "full"})
    _collections_list_build_duration.record(time.monotonic() - build_started)
    return rows


# ── Graph endpoints (#1628) ───────────────────────────────────────────────
# ``/graph`` is registered before ``/{collection_id}`` so the literal segment
# is never parsed as an int path parameter (which would 422 every request).


def _graph_node(ctx: _ViewerContext, collection: Collection) -> CollectionGraphNodeOut:
    """Node payload for one collection; ``image_count`` counts only members
    the caller may see (visible-only, like ``collection_summary_out``)."""
    return CollectionGraphNodeOut(
        id=collection.id,
        name=collection.name,
        type=collection.type,
        image_count=len(ctx.visible_images(collection)),
        hidden=bool(collection.hidden),
        student_curated=is_student_curated(collection),
        category_id=collection.category_id,
    )


async def _graph_categories(
    db: AsyncSession,
    ctx: _ViewerContext,
    category_ids: set[int] | None = None,
) -> list[CollectionGraphCategoryOut]:
    """Category nodes for ``order=3`` (#1633).

    Two queries total: one ``select(Category)`` for labels and the
    ``›``-joined label path (walked via ``parent_id``), and one grouped
    count of visible images per category. The count mirrors
    ``_ViewerContext.can_view_image`` (collection_views.py) without loading
    image rows: non-students see every image; students need ``active`` and
    the category outside their excluded set. Only categories with ≥1
    visible image are returned; *category_ids*, when given, narrows the
    result to that subset (the ``/{id}/graph`` local view).
    """
    categories = (await db.execute(select(Category))).scalars().all()
    by_id = {c.id: c for c in categories}
    count_stmt = (
        select(Image.category_id, func.count())
        .where(Image.category_id.isnot(None), live_images_clause())
        .group_by(Image.category_id)
    )
    if ctx.excluded_category_ids is not None:
        count_stmt = count_stmt.where(Image.active.is_(True))
    counts = dict((await db.execute(count_stmt)).all())
    excluded = ctx.excluded_category_ids or set()

    nodes: list[CollectionGraphCategoryOut] = []
    for category_id, count in counts.items():
        if (
            count < 1
            or category_id in excluded
            or (category_ids is not None and category_id not in category_ids)
        ):
            continue
        category = by_id.get(category_id)
        if category is None:
            continue
        nodes.append(
            CollectionGraphCategoryOut(
                id=category_id,
                label=category.label,
                path=_category_label_path(by_id, category),
                image_count=count,
            )
        )
    return sorted(nodes, key=lambda n: n.id)


def _graph_image(
    image: Image,
    collection_ids: list[int],
    location: ImageLocationOut | None = None,
) -> CollectionGraphImageOut:
    return CollectionGraphImageOut(
        id=image.id,
        name=image.name,
        collection_ids=collection_ids,
        category_id=image.category_id,
        location=location,
    )


@router.get("/graph", response_model=CollectionsGraphOut)
async def collections_graph(
    user: Annotated[User, Depends(get_current_user)],
    order: Annotated[int, Query(ge=1, le=3)] = 1,
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
    domain: CollectionDomain = "all",
):
    """Structural graph for the Collections page.

    Nodes are exactly the collections a same-domain ``GET /collections``
    would return. At ``order`` ≥ 2 each caller-visible member image is a
    node whose ``collection_ids`` list every visible collection containing
    it — edges are implied. At ``order=3`` every caller-visible category
    holding ≥1 visible image is a node too, including categories with no
    collection (isolated nodes). ``image_links`` /
    ``CollectionImage.image`` are selectin-loaded, so member loading adds
    two queries total, not per collection.
    """
    collections = (
        (await db.execute(
            _inventory(domain).order_by(
                Collection.updated_at.desc(), Collection.id.desc()
            )
        ))
        .scalars()
        .unique()
        .all()
    )
    ctx = await _ViewerContext.build(db, user, admin_access)
    visible = [c for c in collections if ctx.can_view(c)]

    category_ids = None
    images: list[CollectionGraphImageOut] = []
    if order >= 2:
        by_id: dict[int, Image] = {}
        members: dict[int, list[int]] = {}
        for collection in visible:
            for image in ctx.visible_images(collection):
                by_id.setdefault(image.id, image)
                refs = members.setdefault(image.id, [])
                if collection.id not in refs:
                    refs.append(collection.id)
        locations = await resolve_image_locations(db, by_id.values(), user)
        images = [
            _graph_image(
                by_id[image_id], sorted(collection_ids), locations.get(image_id)
            )
            for image_id, collection_ids in sorted(members.items())
        ]
        if order == 3 and settings.collection_domains_enabled and domain != "all":
            category_ids = {i.category_id for i in by_id.values() if i.category_id is not None}
    return CollectionsGraphOut(
        order=order,
        collections=[_graph_node(ctx, c) for c in visible],
        images=images,
        categories=(
            await _graph_categories(db, ctx, category_ids) if order == 3 else []
        ),
    )


@router.get("/owners", response_model=list[CollectionOwnerOut])
async def list_collection_owners(
    user: Annotated[User, Depends(get_current_user)],
    type: str | None = None,
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
    domain: CollectionDomain = "all",
):
    """Distinct owners across the collections the caller may see (#1631).

    Backs the Owner facet: the frontend can no longer derive it from
    ``GET /api/collections`` now that the list pages server-side. Same
    visibility filtering and optional ``type`` query as the list (422 on an
    unknown type). User owners and owning programs are deduplicated across
    collections and sorted by (name, kind, id); ``CollectionOwnerOut`` is
    the same shape as a summary's ``owners`` entries.
    """
    if type is not None and type not in COLLECTION_TYPES:
        raise HTTPException(
            status_code=422,
            detail=f"type must be one of {', '.join(COLLECTION_TYPES)}",
        )
    stmt = _inventory(domain).options(lazyload(Collection.image_links))
    if type is not None:
        stmt = stmt.where(Collection.type == type)
    collections = (await db.execute(stmt)).scalars().unique().all()
    ctx = await _ViewerContext.build(db, user, admin_access)
    seen: set[tuple[int | None, int | None]] = set()
    owners: list[CollectionOwnerOut] = []
    for collection in collections:
        if not ctx.can_view(collection):
            continue
        for owner in _owners_out(collection):
            key = (owner.user_id, owner.program_id)
            if key not in seen:
                seen.add(key)
                owners.append(owner)
    return sorted(
        owners,
        key=lambda o: (
            o.name.casefold(),
            "user" if o.user_id is not None else "program",
            o.user_id if o.user_id is not None else o.program_id,
        ),
    )


@router.get("/ownerless-summary", response_model=OwnerlessCollectionsSummaryOut)
async def ownerless_collections_summary(
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
):
    """Ownerless collections split into "holds images" and "links only"
    (epic #2091 decision 18, #2097).

    Ownerless = no user-owner rows AND no owning program — the same set the
    admin-only ``orphaned=true`` list filter shows. Backs the Admin page
    notice so orphaned collections that hold images are surfaced before
    link-only ones. Counts live homed images only (binning NULLs
    ``home_collection_id``); a collection with only in-flight homed writes
    reads as links-only until they land.
    """
    if user.role != "admin":
        raise HTTPException(
            status_code=403,
            detail="Only admins may view the ownerless collection summary",
        )
    ownerless_ids = (
        (
            await db.execute(
                select(Collection.id).where(
                    Collection.owner_program_id.is_(None),
                    ~select(collection_owners.c.user_id)
                    .where(collection_owners.c.collection_id == Collection.id)
                    .exists(),
                )
            )
        )
        .scalars()
        .all()
    )
    holds_images = 0
    if ownerless_ids:
        holds_images = len(
            set(
                (
                    await db.execute(
                        select(Image.home_collection_id)
                        .where(Image.home_collection_id.in_(ownerless_ids))
                        .distinct()
                    )
                )
                .scalars()
                .all()
            )
        )
    return OwnerlessCollectionsSummaryOut(
        total=len(ownerless_ids),
        holds_images=holds_images,
        links_only=len(ownerless_ids) - holds_images,
    )


@router.post("/move-linked-originals", status_code=204)
async def move_originals(
    body: MoveLinkedOriginals,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
):
    """Move a reviewed set of originals into their linked collections atomically."""
    await move_linked_originals(db, user, body.moves)
    await db.commit()


@router.get("/duplicates-report", response_model=list[DuplicatesReportRowOut])
async def collection_duplicates_report(
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
) -> list[DuplicatesReportRowOut]:
    """One-category duplicates report (#2103, epic #2091 decision 15):
    sequence course collections whose live members are all homed in the
    same category, each classified as an exact copy (convertible in one
    step via ``POST …/{id}/absorb-category``) or described by what
    differs. Nothing is converted automatically.

    The fleet-wide list is curator-facing cleanup data, so it is role-
    scoped like the conversion endpoints rather than ownership-scoped.
    """
    if not settings.collections_enabled:
        raise HTTPException(status_code=404, detail="Not Found")
    return [
        DuplicatesReportRowOut(
            collection=DuplicatesReportCollectionOut(
                id=row.collection_id,
                name=row.collection_name,
                category_id=row.filing_category_id,
            ),
            category=DuplicatesReportCategoryOut(
                id=row.category_id,
                label=row.category_label,
                parent_id=row.category_parent_id,
            ),
            member_count=row.member_count,
            category_image_count=row.category_image_count,
            exact_copy=row.exact_copy,
            extra_in_category=row.extra_in_category,
            subcategory_count=row.subcategory_count,
            category_collection_count=row.category_collection_count,
        )
        for row in await duplicates_report(db)
    ]


@router.get("/{collection_id}", response_model=CollectionOut)
async def get_collection(
    collection_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    return await collection_out(ctx, collection, db)


@router.get(
    "/{collection_id}/linked-elsewhere", response_model=LinkedElsewhereOut
)
async def linked_elsewhere(
    collection_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Which of this collection's homed images other collections link
    (epic #2091, #2095) — backs the convert/delete linked-elsewhere
    warnings.

    Linking collections the caller may view are named; the rest are
    counted in ``hidden_count`` so a private/unfiled collection is never
    disclosed. Images the caller cannot open are omitted entirely. Only
    homed members appear — links targeting linked members do not move
    with the home and are irrelevant to the warning.
    """
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    homed_ids = list(
        (
            await db.execute(
                select(Image.id).where(Image.home_collection_id == collection.id)
            )
        ).scalars()
    )
    return LinkedElsewhereOut(
        images=await linked_elsewhere_entries(
            db, ctx, homed_ids, exclude_collection_id=collection.id
        )
    )


@router.get("/{collection_id}/graph", response_model=CollectionGraphOut)
async def collection_graph(
    collection_id: int,
    user: Annotated[User, Depends(get_current_user)],
    order: Annotated[int, Query(ge=1, le=3)] = 1,
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Graph from one collection's perspective (the dialog view).

    ``images`` are the hub's caller-visible members in member order. At
    ``order`` ≥ 2 every visible collection sharing a visible member is added
    to ``collection_ids`` and to ``related_collections`` (deduplicated,
    excluding the hub), so the dialog can render them without extra
    requests; switching perspective fetches that collection's own graph.
    At ``order=3`` ``categories`` lists the categories of the hub's visible
    members (this view stays local — uncovered categories are a main-page
    concern).
    """
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    hub_images = list({image.id: image for image in ctx.visible_images(collection)}.values())
    hub_image_ids = {image.id for image in hub_images}
    hub_locations = await resolve_image_locations(db, hub_images, ctx.user)
    members: dict[int, list[int]] = {
        image.id: [collection.id] for image in hub_images
    }

    related: list[Collection] = []
    if order >= 2 and hub_image_ids:
        others = (
            (await db.execute(
                select(Collection)
                .join(CollectionImage)
                .where(
                    CollectionImage.image_id.in_(hub_image_ids),
                    Collection.id != collection.id,
                )
            ))
            .scalars()
            .unique()
            .all()
        )
        related = [c for c in others if ctx.can_view(c)]
        for other in related:
            for image in ctx.visible_images(other):
                if image.id in hub_image_ids:
                    if other.id not in members[image.id]:
                        members[image.id].append(other.id)

    return CollectionGraphOut(
        order=order,
        collection=_graph_node(ctx, collection),
        images=[
            _graph_image(image, sorted(members[image.id]), hub_locations.get(image.id))
            for image in hub_images
        ],
        related_collections=[
            _graph_node(ctx, c)
            for c in sorted(related, key=lambda c: (c.name, c.id))
        ],
        categories=(
            await _graph_categories(
                db,
                ctx,
                {i.category_id for i in hub_images if i.category_id is not None},
            )
            if order == 3
            else []
        ),
    )


# ── Write helpers ─────────────────────────────────────────────────────────


async def get_editable_collection_or_error(
    db: AsyncSession, user: User, collection_id: int, admin_access: bool = False
) -> tuple[_ViewerContext, Collection]:
    """404 when the caller cannot view the collection, 403 when they can
    view it but may not edit it."""
    ctx, collection = await get_visible_collection_or_404(
        db, user, collection_id, admin_access
    )
    if not can_edit_collection(user, collection):
        raise HTTPException(
            status_code=403, detail="You may not edit this collection"
        )
    return ctx, collection


def _require_restricted_authority(user: User) -> None:
    if user.role not in ("admin", "instructor"):
        raise HTTPException(
            status_code=403,
            detail="Only admins and instructors may use restricted visibility",
        )


def _private_filed_detail(**context: object) -> dict:
    """Machine-readable 422 detail for "a Private collection is never in
    Browse" (epic #1975 §5): the UI keys on ``code`` to explain that the
    collection must be removed from its category first."""
    return {
        "code": "private_collection_filed",
        "message": (
            "A private collection cannot be filed in Browse — "
            "remove it from its category first"
        ),
        **context,
    }


def _private_hidden_detail(**context: object) -> dict:
    """Machine-readable 422 detail for "a Private item is never hidden"
    (epic #1975 §4, CHECK ``ck_*_private_not_hidden``)."""
    return {
        "code": "private_hidden",
        "message": (
            "A private collection cannot be hidden — "
            "supply the audience the hide keeps (e.g. visibility='public')"
        ),
        **context,
    }


def _private_no_owners_detail(**context: object) -> dict:
    """Machine-readable 422 detail for "a Private item keeps at least one
    user owner" (epic #1975 §3): program ownership never grants Private
    access, so a program-only item going Private — or a transfer/owner
    replacement emptying the user-owner set — would strand the row with
    no one able to reach it."""
    return {
        "code": "private_no_owners",
        "message": (
            "A private collection must keep at least one user owner — "
            "a program transfer requires a non-Private level"
        ),
        **context,
    }


async def _resolve_programs(
    db: AsyncSession, user: User, program_ids: list[int], existing_ids: set[int],
) -> list[Program]:
    """Validate program ids exist (422) and that *user* may attach the newly
    added ones (403): admins any program, instructors only their own.
    Programs already attached are kept without re-checking so any editor may
    narrow or remove scope.
    """
    if not program_ids:
        return []
    unique_ids = list(dict.fromkeys(program_ids))
    progs = (await db.execute(
        select(Program).where(Program.id.in_(unique_ids))
    )).scalars().all()
    by_id = {p.id: p for p in progs}
    missing = set(unique_ids) - set(by_id)
    if missing:
        raise HTTPException(422, f"Invalid program IDs: {sorted(missing)}")
    for pid in unique_ids:
        if pid in existing_ids:
            continue
        if not can_attach_program_to_collection(user, pid):
            raise HTTPException(
                403,
                f"You may only attach programs you belong to ({by_id[pid].name})",
            )
    return [by_id[pid] for pid in unique_ids]


async def _resolve_groups(
    db: AsyncSession, user: User, group_ids: list[int], existing_ids: set[int],
) -> list[Group]:
    """Validate group ids exist (422) and that *user* may attach the newly
    added ones (403): admins any group, instructors only groups they manage.
    """
    if not group_ids:
        return []
    unique_ids = list(dict.fromkeys(group_ids))
    grps = (await db.execute(
        select(Group).where(Group.id.in_(unique_ids))
    )).scalars().all()
    by_id = {g.id: g for g in grps}
    missing = set(unique_ids) - set(by_id)
    if missing:
        raise HTTPException(422, f"Invalid group IDs: {sorted(missing)}")
    for gid in unique_ids:
        if gid in existing_ids:
            continue
        group = by_id[gid]
        if not can_attach_group_to_collection(
            user, [i.id for i in group.instructors]
        ):
            raise HTTPException(
                403, f"You may only attach groups you manage ({group.name})"
            )
    return [by_id[gid] for gid in unique_ids]


def _unseen_links(
    ctx: _ViewerContext, collection: Collection
) -> list[CollectionImage]:
    """Membership rows whose image exists but the caller cannot view.

    ``GET`` omits these images, so a whole-list ``PUT`` built from that
    response cannot name them; they are carried over unchanged (original
    relative order) instead of being silently dropped. Non-students see every
    image, so for them this is always empty.
    """
    return sorted(
        (
            link
            for link in collection.image_links
            if link.image is not None and not ctx.can_view_image(link.image)
        ),
        key=lambda link: link.sort_order,
    )


async def _resolve_images(
    db: AsyncSession,
    ctx: _ViewerContext,
    collection_type: str,
    image_ids: list[int],
    retained: int = 0,
) -> list[Image]:
    """Validate the ordered image list for a collection of *collection_type*.

    422 when an id is unknown, when ids repeat, when a synchronized collection
    would exceed ``SYNCHRONIZED_COLLECTION_MAX_IMAGES`` (counting *retained*
    members the caller cannot see), or when a student names an image they
    cannot view (inactive, or category failing the program AND group dual
    gate). Returns images in request order.
    """
    if len(set(image_ids)) != len(image_ids):
        raise HTTPException(422, "image_ids must not contain duplicates")
    if (
        collection_type == "synchronized"
        and len(image_ids) + retained > SYNCHRONIZED_COLLECTION_MAX_IMAGES
    ):
        detail = (
            "synchronized collections hold at most "
            f"{SYNCHRONIZED_COLLECTION_MAX_IMAGES} images"
        )
        if retained:
            detail += f" ({retained} not visible to you are retained)"
        raise HTTPException(422, detail)
    if not image_ids:
        return []
    images = (await db.execute(
        select(Image).where(Image.id.in_(image_ids))
    )).scalars().all()
    by_id = {img.id: img for img in images}
    missing = set(image_ids) - set(by_id)
    if missing:
        raise HTTPException(422, f"Invalid image IDs: {sorted(missing)}")
    invisible = [iid for iid in image_ids if not ctx.can_view_image(by_id[iid])]
    if invisible:
        raise HTTPException(422, f"Invalid image IDs: {sorted(invisible)}")
    return [by_id[iid] for iid in image_ids]


def _enforce_student_sequence_cap(
    user: User,
    collection_type: str,
    image_ids: list[int],
    retained: int,
    existing_ids: set[int],
) -> None:
    """Reject student sequence additions that would exceed the cap (#1583)."""
    if user.role != "student" or collection_type != "sequence":
        return
    if len(image_ids) + retained <= STUDENT_SEQUENCE_MAX_IMAGES:
        return
    if any(image_id not in existing_ids for image_id in image_ids):
        raise HTTPException(
            status_code=422,
            detail=(
                "Students may add at most "
                f"{STUDENT_SEQUENCE_MAX_IMAGES} images to a sequence collection"
            ),
        )


def _replace_image_links(
    collection: Collection,
    images: list[Image],
    unseen: list[CollectionImage] | None = None,
) -> None:
    """Rewrite the membership to *images* in order with ``sort_order`` 0..n-1,
    followed by *unseen* links (members the caller cannot view) in their
    existing relative order.

    Existing link rows are reused for retained images (the composite PK
    would otherwise collide on delete-then-insert within one flush); links
    for dropped images become orphans and are deleted by the cascade.
    """
    existing = {link.image_id: link for link in collection.image_links}
    links: list[CollectionImage] = []
    for img in images:
        link = existing.get(img.id)
        if link is None:
            link = CollectionImage(image_id=img.id)
        links.append(link)
    links.extend(unseen or [])
    for position, link in enumerate(links):
        link.sort_order = position
    collection.image_links = links


async def _bump_version_or_409(
    db: AsyncSession,
    ctx: _ViewerContext,
    collection: Collection,
    expected_version: int,
) -> None:
    """Optimistic concurrency: atomically advance ``version`` from
    *expected_version* via ``UPDATE … WHERE version = :expected``; if no row
    matches, another client wrote first and the caller receives 409 with the
    current ``CollectionOut`` in ``detail`` (same shape as a fresh GET), or
    404 if that client deleted it — or made it Private — meanwhile.
    """
    if collection.version == expected_version:
        cas = await db.execute(
            sql_update(Collection)
            .where(
                Collection.id == collection.id,
                Collection.version == expected_version,
            )
            .values(version=expected_version + 1)
        )
        if cas.rowcount:
            collection.version = expected_version + 1
            return
    try:
        await db.refresh(collection)
    except InvalidRequestError:
        raise HTTPException(status_code=404, detail="Collection not found")
    if not ctx.can_view(collection):
        # The winning write may have made the collection Private — echoing
        # its refreshed state in the 409 detail would disclose it.
        raise HTTPException(status_code=404, detail="Collection not found")
    raise HTTPException(
        status_code=409,
        detail=(await collection_out(ctx, collection, db)).model_dump(mode="json"),
    )


# ── Write endpoints ───────────────────────────────────────────────────────


@router.post("", response_model=CollectionOut, status_code=201)
async def create_collection(
    body: CollectionCreate,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Create a collection owned by the caller.

    With collection domains, unfiled creates default to Private for all
    roles, filed creates to Public and visible within their category.
    Otherwise the legacy rules
    below apply.

    Levels by role (epic #1975 §3): every role may create Private or
    Public collections; ``restricted`` and ``hidden`` stay curator-only
    (#1981). With ``visibility`` omitted a curator's collection is created
    Hidden (``hidden=true``, public audience); every other new collection
    is Private.

    Admins and instructors must file new collections into an existing
    Browse category — except a Private collection, which is never in
    Browse and must stay unfiled. Other authenticated roles may create
    only unfiled collections. The caller becomes the first user owner and
    is recorded as creator (``collections.user_id`` audit). ``restricted``
    visibility additionally needs attach authority over every
    program/group id and at least one target (epic #1975 §6).
    """
    fields = body.model_fields_set
    is_curator = user.role in ("admin", "instructor")
    # ``hidden`` is curatorial on every write path (mirrors PATCH):
    # supplying a value at all needs hide authority, even a no-op one.
    if body.hidden is not None and not can_hide_collection(user, None):
        raise HTTPException(
            status_code=403,
            detail="Only admins and instructors may hide collections",
        )
    visibility = body.visibility
    hidden = bool(body.hidden)
    if settings.collection_domains_enabled:
        if body.category_id is None:
            if visibility == "restricted" or body.hidden is not None:
                raise HTTPException(422, "Personal collections only support Private or Public")
        elif is_curator and "visibility" not in fields:
            visibility = "public"
    elif is_curator and "visibility" not in fields:
        # A curator's visibility-omitted collection is created Hidden; the
        # stored audience defaults to public.
        visibility = "public"
        hidden = True if body.hidden is None else body.hidden
    if visibility == "restricted":
        _require_restricted_authority(user)
    if visibility == "private" and hidden:
        raise HTTPException(status_code=422, detail=_private_hidden_detail())
    if is_curator:
        if body.category_id is None:
            # A Private collection is never in Browse (epic #1975 §5), so
            # it stays unfiled; every other level requires a category.
            if not settings.collection_domains_enabled and visibility != "private":
                raise HTTPException(
                    status_code=422,
                    detail="A category is required when creating a collection",
                )
        else:
            if visibility == "private":
                raise HTTPException(
                    status_code=422,
                    detail=_private_filed_detail(category_id=body.category_id),
                )
            if await db.get(Category, body.category_id) is None:
                raise HTTPException(
                    status_code=422,
                    detail=f"Invalid category ID: {body.category_id}",
                )
    elif body.category_id is not None:
        raise HTTPException(
            status_code=403,
            detail="Only admins and instructors may file collections",
        )
    if user.role == "student":
        await db.execute(
            select(User.id).where(User.id == user.id).with_for_update()
        )
        owned_count = (
            await db.execute(
                select(func.count())
                .select_from(Collection)
                .where(
                    Collection.type == body.type,
                    Collection.owners.any(User.id == user.id),
                )
            )
        ).scalar_one()
        if owned_count >= STUDENT_MAX_COLLECTIONS_PER_TYPE:
            raise HTTPException(
                status_code=422,
                detail=(
                    "Students may own at most "
                    f"{STUDENT_MAX_COLLECTIONS_PER_TYPE} {body.type} collections"
                ),
            )
    _enforce_student_sequence_cap(
        user,
        body.type,
        body.image_ids,
        retained=0,
        existing_ids=set(),
    )
    ctx = await _ViewerContext.build(db, user, admin_access)
    progs: list[Program] = []
    grps: list[Group] = []
    if visibility == "restricted":
        progs = await _resolve_programs(db, user, body.program_ids, set())
        grps = await _resolve_groups(db, user, body.group_ids, set())
        # Restricted needs a target (epic #1975 §6).
        if not progs and not grps:
            raise HTTPException(
                status_code=422,
                detail=(
                    "Restricted visibility requires at least one "
                    "program or group"
                ),
            )
    if body.category_id is not None:
        await bump_scopes(db, collection_scope_keys({body.category_id}))
    plans = (
        await resolve_slots(db, ctx, body, body.image_ids)
        if settings.markers_enabled else None
    )
    if plans is not None:
        validate_slot_caps(
            user, body.type, plans, [],
            seeded_create=(
                body.marker_ids is not None or body.source_board_id is not None
            ),
        )
    images = (
        await _resolve_images(db, ctx, body.type, body.image_ids)
        if plans is None else []
    )
    collection = Collection(
        name=body.name,
        description=body.description,
        type=body.type,
        visibility=visibility,
        hidden=hidden,
        category_id=body.category_id,
        # user_id is the creator audit column (#1531); ownership is the
        # ``owners`` row added below.
        user_id=user.id,
        sort_order=0,
        viewport_state={},
        version=1,
    )
    collection.owners = [user]
    collection.programs = progs
    collection.groups = grps
    removed, renders = apply_slots(collection, plans) if plans is not None else ([], [])
    if plans is None:
        _replace_image_links(collection, images)
    db.add(collection)
    # Unconditional: an unfiled collection never reaches Browse but still
    # appears in ``GET /api/collections``, whose ETag rides this revision
    # (#1619).
    await bump_browse_revision(db)
    await db.commit()
    await finish_slot_changes(db, removed, renders)
    collection = await db.get(
        Collection, collection.id, populate_existing=True,
        options=[selectinload(Collection.image_links).selectinload(CollectionImage.image)],
    )
    return await collection_out(ctx, collection, db)


# ── Bulk operations (#1578) ───────────────────────────────────────────────
# Registered before ``/{collection_id}`` so "bulk" is never parsed as an id.


def _validate_filing(collection: Collection, destination: int | None) -> None:
    if settings.collection_domains_enabled and (
        (collection.category_id is None) != (destination is None)
    ):
        raise HTTPException(422, "Cannot move between Personal and Course collections")


async def _select_collections_or_404(
    db: AsyncSession, collection_ids: list[int]
) -> list[Collection]:
    """Load the requested collection rows; 404 when any id is missing."""
    collections = (
        await db.execute(
            select(Collection).where(Collection.id.in_(collection_ids))
        )
    ).scalars().all()
    if len(collections) != len(set(collection_ids)):
        raise HTTPException(404, "One or more collections not found")
    return collections


async def _lock_and_verify_unchanged(
    db: AsyncSession,
    ctx: _ViewerContext,
    collection_ids: list[int],
    snapshot: dict[int, int | None],
) -> list[Collection]:
    """FOR UPDATE re-read of the bulk target rows, locked after the scope
    bumps so the scope → row → browse lock order used by ``…/{id}/move``
    and ``DELETE`` is preserved.

    Between the unlocked read and this lock another transaction may have
    moved or deleted a row — its real source scope would then be missing
    from the bumped set, so ``populate_existing`` refreshes the rows under
    the lock and any drift is a 409 for the caller to retry with fresh
    state rather than a silently skipped tile-order invalidation. A row
    that turned Private meanwhile fails the same ``can_view`` gate as the
    unlocked read — reported with the missing-id detail so a newly
    invisible row is indistinguishable from a deleted one.
    """
    locked = (
        await db.execute(
            select(Collection)
            .where(Collection.id.in_(collection_ids))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
    ).scalars().all()
    if len(locked) != len(snapshot) or any(
        c.category_id != snapshot[c.id] for c in locked
    ):
        raise HTTPException(
            409,
            "One or more selected collections changed during the bulk "
            "operation — refresh and retry",
        )
    for c in locked:
        if not ctx.can_view(c):
            raise HTTPException(404, "One or more collections not found")
    return locked


@router.patch("/bulk", response_model=list[CollectionSummaryOut])
async def bulk_update_collections(
    body: CollectionBulkUpdate,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Bulk-update curatorial fields for multiple collections (#1578).

    Both fields are curatorial like ``POST …/{id}/move`` and a hidden-only
    PATCH — ``category_id`` refiles every collection (``null`` = Browse
    root) and ``hidden`` hides/shows for students — so one role gate
    covers the call regardless of ownership. Scope fields
    (``visibility``/``program_ids``/``group_ids``) are deliberately not
    bulk-editable: scope authority is per-collection (sole owner vs
    co-owner) and ``restricted`` needs per-collection attach lists.

    Atomic: every id must resolve (404) and ``category_id`` must exist
    (422) before any write. ``category_id=null`` unfiles the selected
    collections from Browse. Only filed source/destination scopes are
    invalidated, and a concurrent move/delete between the read and the row
    lock is a 409 rather than a missed scope bump. Like
    ``PATCH /images/bulk`` there is no per-row ``version`` token; the row
    lock plus ``populate_existing`` makes the loaded ``version`` the
    committed-latest, so a plain increment cannot collide with a racing
    write, and a no-op edit advances nothing.
    """
    collections = await _select_collections_or_404(db, body.collection_ids)
    ctx = await _ViewerContext.build(db, user, admin_access)
    for c in collections:
        if not ctx.can_view(c):
            # Same 404 gate as the single-row writes and the bulk DELETE:
            # a non-owner's Private collection is
            # indistinguishable from a missing one — including the detail
            # text, so bulk ids cannot be probed for existence — and the
            # response below can never disclose it.
            raise HTTPException(404, "One or more collections not found")
    provided = body.model_fields_set
    category_provided = "category_id" in provided
    hidden_provided = (
        body.hidden is not None if settings.collection_domains_enabled else "hidden" in provided
    )
    new_category = body.category_id

    if category_provided and new_category is not None:
        if await db.get(Category, new_category) is None:
            raise HTTPException(
                422, f"Invalid category ID: {new_category}"
            )

    snapshot = {c.id: c.category_id for c in collections}
    if category_provided:
        # Speculative sources from the unlocked read; the locked re-read
        # below turns real-source drift into a 409, so an over-broad bump
        # is harmless while a missed one is not.
        moved = [
            cid for cid, src in snapshot.items() if src != new_category
        ]
        if moved:
            affected = collection_scope_keys(
                {snapshot[cid] for cid in moved} | {new_category}
            )
            if affected:
                await bump_scopes(db, affected)

    locked = await _lock_and_verify_unchanged(
        db, ctx, body.collection_ids, snapshot
    )

    if settings.collection_domains_enabled:
        for collection in locked:
            if category_provided:
                _validate_filing(collection, new_category)
            if hidden_provided and not can_hide_collection(user, collection):
                raise HTTPException(403, "You may not hide or show this collection")

    # Epic #1975 invariants hold on the bulk path too: a Private collection
    # is never filed in Browse (§5) and never hidden (§4). Validated on the
    # locked rows — between the unlocked read and the lock a row could have
    # changed level.
    if category_provided and new_category is not None:
        private_ids = sorted(
            c.id for c in locked if c.visibility == "private"
        )
        if private_ids:
            raise HTTPException(
                status_code=422,
                detail=_private_filed_detail(
                    category_id=new_category, collection_ids=private_ids,
                ),
            )
    if hidden_provided and body.hidden:
        private_ids = sorted(
            c.id for c in locked if c.visibility == "private"
        )
        if private_ids:
            raise HTTPException(
                status_code=422,
                detail=_private_hidden_detail(collection_ids=private_ids),
            )

    changed = [
        c
        for c in locked
        if (category_provided and c.category_id != new_category)
        or (hidden_provided and c.hidden != body.hidden)
    ]
    for c in changed:
        if category_provided:
            # Epic #2091 decision 12 (mirrors POST …/{id}/move): unfiling a
            # collection that holds images is the course → personal
            # conversion and lands as Hidden — it can never be Private
            # (decision 11). An explicit ``hidden`` write in the same
            # request still wins below.
            if (
                new_category is None
                and c.category_id is not None
                and await collection_holds_images(db, c.id)
            ):
                c.hidden = True
            c.category_id = new_category
        if hidden_provided:
            c.hidden = body.hidden
        # ``populate_existing`` under FOR UPDATE read the committed-latest
        # version, so this increment cannot duplicate a racing write.
        c.version += 1
    if changed:
        # Both fields are tile-visible: ``category_id`` is scope membership
        # and ``hidden`` drops the tile for non-owner students.
        await bump_browse_revision(db)
    await db.commit()
    # ``updated_at`` is SQL-generated (onupdate=func.now()) — refresh the
    # changed rows post-commit like ``update_collection`` so the response
    # carries the committed modification time.
    for c in changed:
        await db.refresh(c)
    by_id = {c.id: c for c in collections}
    return [
        collection_summary_out(ctx, by_id[cid])
        for cid in dict.fromkeys(body.collection_ids)
    ]


@router.delete("/bulk", status_code=204)
async def bulk_delete_collections(
    body: CollectionBulkDelete,
    user: Annotated[User, Depends(get_current_user)],
    x_client_synthetic: Annotated[bool, Header(alias="X-Client-Synthetic")] = False,
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Bulk-delete collections (#1578).

    Unlike ``DELETE /images/bulk`` (curator-only) authority stays
    per-collection so owners keep the single-delete contract at scale:
    every id must resolve and be viewable (404 — private ids cannot be
    probed) and pass ``can_delete_collection`` (403). The call is atomic —
    one failure deletes nothing — and a concurrent move/delete between the
    read and the row lock is a 409 rather than a missed scope bump.
    """
    collections = await _select_collections_or_404(db, body.collection_ids)
    ctx = await _ViewerContext.build(db, user, admin_access)
    for c in collections:
        if not ctx.can_view(c):
            raise HTTPException(404, "One or more collections not found")
    for c in collections:
        if not can_delete_collection(user, c):
            raise HTTPException(
                403,
                "You may not delete one or more of the selected collections",
            )
    # Lock order mirrors the single delete: scope revisions first, then the
    # rows, then the browse revision. The locked re-read guards the
    # speculative source set against concurrent moves.
    snapshot = {c.id: c.category_id for c in collections}
    affected = collection_scope_keys(snapshot.values())
    if affected:
        await bump_scopes(db, affected)
    locked = await _lock_and_verify_unchanged(
        db, ctx, body.collection_ids, snapshot
    )
    # Collection homes (epic #2091): a collection still holding images (or
    # with writes in flight) cannot be deleted; terminal upload/import
    # records are detached so their RESTRICT keys do not pin an emptied
    # former destination forever.
    for c in locked:
        blocker = await collection_delete_blocker(db, c.id)
        if blocker is not None:
            raise HTTPException(
                status_code=422,
                detail=collection_holds_images_detail(blocker, collection_id=c.id),
            )
    # Bin every held image across all target collections before any row
    # goes — atomicity means one failure deletes nothing.
    for c in locked:
        homed = await homed_live_images_for_delete(db, c.id)
        if homed:
            await soft_delete_images(
                db,
                homed,
                user=user,
                client_synthetic=x_client_synthetic,
                bump_browse=False,
                commit=False,
            )
        await detach_terminal_home_writes(db, c.id)
    removed = [link.thumb for c in locked for link in c.image_links]
    for c in locked:
        await db.delete(c)
    await bump_browse_revision(db)
    await db.commit()
    await cleanup_slot_thumbs(removed)
    return Response(status_code=204)


@router.patch("/{collection_id}", response_model=CollectionOut)
async def update_collection(
    collection_id: int,
    body: CollectionUpdate,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Update name / description / visibility / scope. ``type`` is immutable.

    Field-level authority (#1531): content fields (``name`` / ``description``
    / ``type`` echo) require ``can_edit_collection``; scope fields
    (``visibility`` / ``program_ids`` / ``group_ids``) require
    ``can_change_collection_scope`` — a student or staff co-owner may edit
    content but not scope, while a sole owner holds both. A
    ``version``-only PATCH counts as a content write.

    Leaving ``restricted`` clears the program/group scope; sending a
    non-empty scope for a non-restricted collection is 422. Newly attached
    programs/groups re-check attach authority (403).
    """
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    fields = body.model_dump(exclude_unset=True)
    scope_touched = (
        body.visibility is not None
        or body.program_ids is not None
        or body.group_ids is not None
    )
    # Hide is curatorial (#1559): admins/instructors may hide any collection
    # regardless of ownership — a hidden-only PATCH skips the owner-edit
    # gate below, while owners themselves may not unhide. Keyed on whether
    # the field was supplied so a curator's repeat/no-op hide succeeds too.
    hidden_supplied = body.hidden is not None
    hidden_only = set(fields) <= {"hidden", "version"}
    if hidden_supplied and not can_hide_collection(user, collection):
        raise HTTPException(
            status_code=403,
            detail=(
                "You may not hide or show this collection"
                if settings.collection_domains_enabled
                else "Only admins and instructors may hide collections"
            ),
        )
    if scope_touched:
        # Scope rights imply content rights for every role (a student sole
        # owner is still an owner), so one check covers mixed bodies.
        if not can_change_collection_scope(user, collection):
            raise HTTPException(
                status_code=403,
                detail="You may not change this collection's scope",
            )
        # A curator's hide locks the level (epic #1975 §4): while the
        # collection is hidden, callers without hide authority can still
        # edit content but cannot touch scope fields.
        if collection_scope_locked(user, collection):
            raise HTTPException(
                status_code=403,
                detail=(
                    "This collection is hidden — only admins and instructors may change its scope"
                    if collection.hidden and not settings.collection_domains_enabled
                    else "This collection's audience is locked pending review"
                ),
            )
        if settings.collection_domains_enabled and collection.category_id is None:
            if body.visibility == "restricted":
                raise HTTPException(422, "Only Course collections can be Restricted")
            if hidden_supplied:
                raise HTTPException(422, "Moderation cannot change the audience")
    elif not can_edit_collection(user, collection) and not (
        hidden_supplied and hidden_only
    ):
        raise HTTPException(
            status_code=403, detail="You may not edit this collection"
        )
    if body.type is not None and body.type != collection.type:
        raise HTTPException(422, "Collection type is immutable")

    visibility = body.visibility or collection.visibility
    hidden = body.hidden if body.hidden is not None else collection.hidden
    # A Private item is never hidden (epic #1975 §4): hiding a private
    # collection must also supply the audience the hide keeps.
    if visibility == "private" and hidden:
        raise HTTPException(status_code=422, detail=_private_hidden_detail())
    # A Private collection is never in Browse (epic #1975 §5): the caller
    # must have it unfiled first — ``POST …/move`` is curator-only.
    if visibility == "private" and collection.category_id is not None:
        raise HTTPException(
            status_code=422,
            detail=_private_filed_detail(category_id=collection.category_id),
        )
    # A Private item keeps at least one user owner (epic #1975 §3):
    # program ownership never grants Private access, so a program-only
    # collection going Private would strand the row for everyone.
    if visibility == "private" and not collection.owners:
        raise HTTPException(status_code=422, detail=_private_no_owners_detail())
    # Epic #2091 decision 11: a collection that holds images can never be
    # Private. Counts in-flight homing uploads too, so the guard cannot be
    # raced in the seconds before the first homed image lands. Fires only on
    # the transition — unrelated edits to an already-Private collection are
    # unaffected.
    if (
        visibility == "private"
        and collection.visibility != "private"
        and await collection_holds_images(db, collection.id)
    ):
        raise HTTPException(
            status_code=422,
            detail=collection_holds_images_detail(
                "A collection that holds images can never be Private — "
                "move its images out first",
                collection_id=collection.id,
            ),
        )

    new_programs: list[Program] | None = None
    new_groups: list[Group] | None = None
    if visibility == "restricted":
        if (
            body.visibility is not None
            or body.program_ids is not None
            or body.group_ids is not None
        ):
            _require_restricted_authority(user)
        if body.program_ids is not None:
            new_programs = await _resolve_programs(
                db, user, body.program_ids, {p.id for p in collection.programs},
            )
        if body.group_ids is not None:
            new_groups = await _resolve_groups(
                db, user, body.group_ids, {g.id for g in collection.groups},
            )
    else:
        if body.program_ids or body.group_ids:
            raise HTTPException(
                422,
                "program_ids/group_ids may only be set when visibility is 'restricted'",
            )
        # A rename must not silently strip a legacy record's targets.
        if scope_touched or not settings.collection_domains_enabled:
            new_programs, new_groups = [], []
    if visibility == "restricted" and scope_touched:
        # Restricted needs a target (epic #1975 §6): reject a scope write
        # that would leave both dimensions empty.
        effective_programs = (
            new_programs if new_programs is not None else collection.programs
        )
        effective_groups = (
            new_groups if new_groups is not None else collection.groups
        )
        if not effective_programs and not effective_groups:
            raise HTTPException(
                status_code=422,
                detail=(
                    "Restricted visibility requires at least one "
                    "program or group"
                ),
            )

    if body.custom_cover is not None:
        if user.role not in ("admin", "instructor"):
            raise HTTPException(403, "Only admins and instructors may upload covers")
        if body.cover_image_id is not None or body.cover_blank:
            raise HTTPException(422, "Choose only one cover.")
    jpeg = await prepare_cover(body.custom_cover)
    if "cover_image_id" in fields and body.cover_image_id is not None:
        # The pinned cover must be a member the caller can actually view —
        # a cover the picker could not show would silently fall back to the
        # first member anyway, so naming one is a 422 (mirrors the
        # invisible-member rule on PUT /images).
        member_ids = {link.image_id for link in collection.image_links}
        visible_ids = {img.id for img in ctx.visible_images(collection)}
        if (
            body.cover_image_id not in member_ids
            or body.cover_image_id not in visible_ids
        ):
            raise HTTPException(
                422,
                "cover_image_id must reference an image in this collection",
            )

    await _bump_version_or_409(db, ctx, collection, body.version)
    if body.name is not None:
        collection.name = body.name
    if "description" in fields:
        collection.description = body.description
    if body.visibility is not None:
        collection.visibility = body.visibility
    if body.hidden is not None:
        collection.hidden = body.hidden
    if new_programs is not None:
        collection.programs = new_programs
    if new_groups is not None:
        collection.groups = new_groups
    if {"custom_cover", "cover_image_id", "cover_blank"} & fields.keys():
        set_cover(collection, jpeg)
    if jpeg is not None:
        collection.cover_image_id = None
        collection.cover_blank = False
    if "cover_image_id" in fields:
        collection.cover_image_id = body.cover_image_id
        collection.cover_blank = False
    if "cover_blank" in fields:
        collection.cover_blank = bool(body.cover_blank)
        if collection.cover_blank:
            collection.cover_image_id = None
    # Tile-visible fields (name/visibility/counts rendered on Browse tiles)
    # may have changed — invalidate the category-tree ETag.
    await bump_browse_revision(db)
    await db.commit()
    await db.refresh(collection)
    return await collection_out(ctx, collection, db)


@router.delete("/{collection_id}", status_code=204)
async def delete_collection(
    collection_id: int,
    user: Annotated[User, Depends(get_current_user)],
    x_client_synthetic: Annotated[bool, Header(alias="X-Client-Synthetic")] = False,
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    if not can_delete_collection(user, collection):
        raise HTTPException(
            status_code=403, detail="You may not delete this collection"
        )
    # Lock order: scope revision(s) first (tile-order convention), then the
    # collection row, then the browse revision last — matching PATCH, which
    # locks the collection row via its CAS before browse_state. Taking
    # browse_state before the row would deadlock against a concurrent PATCH.
    affected = collection_scope_keys({collection.category_id})
    if affected:
        await bump_scopes(db, affected)
    # Collection homes (epic #2091, #2096): in-flight writes homed here
    # block the delete; images the collection already holds move to the
    # recycle bin in this transaction (their label records
    # "<category path> › <collection name>"), and terminal upload/import
    # records are detached so their RESTRICT keys do not pin an emptied
    # former destination forever.
    blocker = await collection_delete_blocker(db, collection.id)
    if blocker is not None:
        raise HTTPException(
            status_code=422,
            detail=collection_holds_images_detail(
                blocker, collection_id=collection.id
            ),
        )
    homed = await homed_live_images_for_delete(db, collection.id)
    if homed:
        await soft_delete_images(
            db,
            homed,
            user=user,
            client_synthetic=x_client_synthetic,
            bump_browse=False,
            commit=False,
        )
    await detach_terminal_home_writes(db, collection.id)
    removed = [link.thumb for link in collection.image_links]
    await db.delete(collection)
    await bump_browse_revision(db)
    await db.commit()
    await cleanup_slot_thumbs(removed)
    return Response(status_code=204)


@router.get(
    "/{collection_id}/delete-impact", response_model=CollectionDeleteImpactOut
)
async def collection_delete_impact(
    collection_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> CollectionDeleteImpactOut:
    """Preflight for the delete confirmation (#2096): how many images the
    collection holds (they move to the recycle bin on delete), how many
    ordinary linked members it has (their rows go with it), and the
    linked-elsewhere warning lookup for the homed images (decision 13).
    """
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    if not can_delete_collection(user, collection):
        raise HTTPException(
            status_code=403, detail="You may not delete this collection"
        )
    homed_ids = list(
        (
            await db.execute(
                select(Image.id).where(
                    Image.home_collection_id == collection.id,
                    live_images_clause(),
                )
            )
        ).scalars()
    )
    linked_count = 0
    seen_linked: set[int] = set()
    for link in collection.image_links:
        if link.image_id in seen_linked or link.image is None:
            continue
        seen_linked.add(link.image_id)
        if link.image.home_collection_id != collection.id:
            linked_count += 1
    return CollectionDeleteImpactOut(
        homed_count=len(homed_ids),
        linked_count=linked_count,
        linked_elsewhere=await linked_elsewhere_entries(
            db, ctx, homed_ids, exclude_collection_id=collection.id
        ),
    )


@router.get(
    "/{collection_id}/convert-to-category-impact",
    response_model=ConvertToCategoryImpactOut,
)
async def convert_to_category_impact(
    collection_id: int,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> ConvertToCategoryImpactOut:
    """Preflight for the convert-to-category confirmation (#2096, decision
    23): the linked members that would be dropped (they are not moved —
    their rows go with the deleted collection), how many member saved
    views and labels would be discarded, and the linked-elsewhere warning
    lookup for the homed images.
    """
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    if not can_edit_collection(user, collection):
        raise HTTPException(
            status_code=403, detail="You may not edit this collection"
        )
    if settings.collection_domains_enabled and collection.category_id is None:
        raise HTTPException(422, "Personal collections cannot become categories")
    linked_members: dict[int, DroppedLinkedMemberOut] = {}
    saved_view_count = 0
    label_count = 0
    homed_ids: list[int] = []
    for link in collection.image_links:
        if link.image is not None and link.image.deleted_at is not None:
            # A binned image's name/id is admin-only bin data — it must not
            # surface in the preflight (its row still dies with the
            # collection, silently).
            continue
        if link.viewport_state:
            saved_view_count += 1
        if link.label:
            label_count += 1
        if link.image is None:
            continue
        if link.image.home_collection_id == collection.id:
            if link.image_id not in homed_ids:
                homed_ids.append(link.image_id)
        else:
            linked_members.setdefault(
                link.image_id,
                DroppedLinkedMemberOut(
                    image_id=link.image_id, image_name=link.image.name
                ),
            )
    return ConvertToCategoryImpactOut(
        linked_members=list(linked_members.values()),
        saved_view_count=saved_view_count,
        label_count=label_count,
        linked_elsewhere=await linked_elsewhere_entries(
            db, ctx, homed_ids, exclude_collection_id=collection.id
        ),
    )


@router.post(
    "/{collection_id}/convert-to-category", response_model=ConvertToCategoryOut
)
async def convert_collection_to_category_endpoint(
    collection_id: int,
    body: ConvertToCategoryRequest,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> ConvertToCategoryOut:
    """Convert a sequence collection into a category holding its homed
    images (epic #2091 decision 23, #2096).

    One transaction: the new category takes the collection's name, cover
    pin and tile position under the filing category (a personal collection
    must name ``parent_category_id``), carries the collection's Restricted
    targets and Hidden state without widening beyond the ancestors, and
    receives the homed images in member order; the collection is deleted.
    Linked members are not moved — they are dropped with the collection
    and reported; member saved views and labels are discarded. Effective
    student access is unchanged: the ancestor chain is identical and the
    collection's own targets re-apply as the category's restrictions.
    """
    collection = await db.get(Collection, collection_id)
    ctx = await _ViewerContext.build(db, user, admin_access)
    if collection is None or not ctx.can_view(collection):
        raise HTTPException(status_code=404, detail="Collection not found")
    if not can_edit_collection(user, collection):
        raise HTTPException(
            status_code=403, detail="You may not edit this collection"
        )
    result = await convert_collection_to_category(
        db,
        collection,
        user,
        parent_given="parent_category_id" in body.model_fields_set,
        parent_category_id=body.parent_category_id,
    )
    await bump_browse_revision(db)
    await db.commit()
    await cleanup_slot_thumbs(result.slot_thumbs)
    category = await db.get(Category, result.category.id, populate_existing=True)
    # The conversion already resolved the carried cover pin — attach it the
    # way ``_attach_card_fields`` would (the helper is router-private to
    # categories.py).
    category._card_image_id = result.cover_image_id
    category._card_thumb = cover_url(category) or result.cover_thumb
    return ConvertToCategoryOut(
        category=CategoryOut.model_validate(category),
        dropped_members=[
            DroppedLinkedMemberOut(**d) for d in result.dropped_members
        ],
        discarded_saved_views=result.discarded_saved_views,
        discarded_labels=result.discarded_labels,
    )


@router.post(
    "/{collection_id}/absorb-category", response_model=CollectionOut
)
async def absorb_category_endpoint(
    collection_id: int,
    body: AbsorbCategoryRequest,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> CollectionOut:
    """Absorb the category this collection exactly duplicates (#2103, epic
    #2091 decision 15) — the report's one-step conversion.

    One transaction: the category's live images re-home into the
    collection (member order, saved views and labels are preserved — the
    membership rows are untouched), the collection adopts the category's
    program/group restrictions and Hidden state and re-files into the
    category's parent at the category's tile position, and the emptied
    category is deleted. Effective student access is unchanged: before the
    absorb it equals the category chain (the cascade never granted more),
    and afterwards the collection chain is identical by construction.

    422 ``collection_not_exact_copy`` when the pair is not an exact copy
    (wrong type, unfiled, set mismatch, or the category has
    sub-categories, filed collections, in-flight writes, or no parent) or
    the absorb could widen access (the collection is filed outside the
    category's parent, has student/staff owners, or its own audience
    differs from the category's). 409 when the collection changed while
    the conversion was being validated.
    """
    if not settings.collections_enabled:
        raise HTTPException(status_code=404, detail="Not Found")
    ctx, collection = await get_visible_collection_or_404(
        db, user, collection_id, admin_access
    )
    cat = await db.get(Category, body.category_id)
    if cat is None:
        raise HTTPException(status_code=404, detail="Category not found")
    await absorb_category_into_collection(db, collection, cat)
    await bump_browse_revision(db)
    await db.commit()
    collection = await db.get(
        Collection,
        collection_id,
        populate_existing=True,
        options=[
            selectinload(Collection.image_links).selectinload(
                CollectionImage.image
            )
        ],
    )
    return await collection_out(ctx, collection, db)


@router.put("/{collection_id}/images", response_model=CollectionOut)
async def replace_collection_images(
    collection_id: int,
    body: CollectionImagesUpdate,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Replace the ordered image list (add / remove / reorder in one call).

    Members the caller cannot view are never in ``image_ids`` (GET omits them
    and naming one is 422); they are retained after the submitted list rather
    than dropped, and still count toward the synchronized cap.
    """
    ctx, collection = await get_editable_collection_or_error(db, user, collection_id, admin_access)
    unseen = _unseen_links(ctx, collection)
    # Retained binned members keep their rows (restore returns them) but do
    # not count toward the synchronized/sequence caps — deleted members are
    # invisible and do not count.
    retained_live = sum(1 for link in unseen if image_is_live(link.image))
    existing_ids = {link.image_id for link in collection.image_links}
    _enforce_student_sequence_cap(
        user,
        collection.type,
        body.image_ids,
        retained=retained_live,
        existing_ids=existing_ids,
    )
    if settings.markers_enabled and collection.category_id is not None:
        await lock_scope_revision(db, collection.category_id)
    plans = (
        await resolve_slots(db, ctx, body, body.image_ids, collection)
        if settings.markers_enabled else None
    )
    if plans is not None:
        validate_slot_caps(
            user, collection.type, plans, list(collection.image_links),
        )
    images = (
        await _resolve_images(
            db, ctx, collection.type, body.image_ids, retained=retained_live
        ) if plans is None else []
    )
    # Epic #2091 decision 8: a homed member leaves only by Move Image.
    # Compute the full kept set (submitted ids plus retained members the
    # caller cannot view) so retention never reads as removal.
    kept_ids = (
        {plan.link.image_id for plan in plans}
        if plans is not None
        else {img.id for img in images} | {link.image_id for link in unseen}
    )
    dropped_homed = dropped_homed_member_ids(collection, kept_ids)
    if dropped_homed:
        raise HTTPException(
            status_code=422, detail=move_required_detail(sorted(dropped_homed))
        )
    await _bump_version_or_409(db, ctx, collection, body.version)
    removed, renders = apply_slots(collection, plans) if plans is not None else ([], [])
    if plans is None:
        previous = list(collection.image_links)
        _replace_image_links(collection, images, unseen)
        removed = [link.thumb for link in previous if link not in collection.image_links]
    # A pinned cover that is no longer a member reverts to the first-member
    # fallback — a retained *unseen* member still counts, so the pin survives
    # edits by callers who cannot view it.
    member_ids = {link.image_id for link in collection.image_links}
    if (
        collection.cover_image_id is not None
        and collection.cover_image_id not in member_ids
    ):
        collection.cover_image_id = None
    # Member count and cover thumbnail are shown on the Browse tile.
    await bump_browse_revision(db)
    await db.commit()
    await finish_slot_changes(db, removed, renders)
    collection = await db.get(
        Collection, collection.id, populate_existing=True,
        options=[selectinload(Collection.image_links).selectinload(CollectionImage.image)],
    )
    return await collection_out(ctx, collection, db)


@router.put("/{collection_id}/viewport", response_model=CollectionOut)
async def replace_collection_viewport(
    collection_id: int,
    body: CollectionViewportUpdate,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Replace ``viewport_state`` wholesale — the stored JSONB is overwritten,
    never merged key-by-key."""
    ctx, collection = await get_editable_collection_or_error(db, user, collection_id, admin_access)
    by_id = {link.id: link for link in collection.image_links} if body.slot_viewports else {}
    for slot_id in body.slot_viewports or {}:
        if slot_id not in by_id or not ctx.can_view_image(by_id[slot_id].image):
            raise HTTPException(422, "Invalid collection slot")
    await _bump_version_or_409(db, ctx, collection, body.version)
    if "viewport_state" in body.model_fields_set:
        incoming = dict(body.viewport_state)
        # A binned member never renders a pane, so its key cannot appear in
        # the payload — keep its saved position for restore instead of
        # letting the wholesale overwrite destroy it (#2086 review).
        binned = {
            str(link.image_id)
            for link in collection.image_links
            if not image_is_live(link.image)
        }
        if binned:
            for key, value in (collection.viewport_state or {}).items():
                if key in binned and key not in incoming:
                    incoming[key] = value
        collection.viewport_state = incoming
    removed = []
    renders = []
    for slot_id, viewport in (body.slot_viewports or {}).items():
        link = by_id[slot_id]
        old_thumb = link.thumb
        link.viewport_state = viewport.model_dump(exclude_none=True) if viewport else None
        link.thumb = None
        renders.append(SlotPlan(
            link, link.viewport_state, link.label,
            render=True, old_thumb=old_thumb,
        ))
    # The CAS advances ``version``/``updated_at`` — both are in
    # ``CollectionSummaryOut`` and ``updated_at`` is the default list sort —
    # so the list ETag must invalidate even though tiles are unchanged
    # (#1619).
    await bump_browse_revision(db)
    await db.commit()
    await finish_slot_changes(db, removed, renders)
    await db.refresh(collection)
    return await collection_out(ctx, collection, db)


# ── Browse placement ──────────────────────────────────────────────────────


@router.post("/{collection_id}/move", response_model=CollectionOut)
async def move_collection(
    collection_id: int,
    body: CollectionMove,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """File the collection into a category; ``category_id=null`` unfiles it
    and removes its tile from Browse.

    Unfiling is the course → personal conversion (epic #2091 decision 12):
    the homed images go with the collection, and when it holds images the
    collection lands as Hidden — it can never be Private (decision 11), so
    Hidden is the narrowest personal level available. Re-filing restores
    course behaviour without moving images; the hide is sticky.

    Filing is curatorial — any admin/instructor may move any collection,
    independent of ownership (same authority as moving images/categories),
    so this is a dedicated endpoint rather than a ``category_id`` field on
    the owner-gated PATCH. The move keeps the collection's ``sort_order``
    (``PUT /api/tile-order`` re-normalizes the destination scope) and
    carries the same ``version`` optimistic-concurrency token as PATCH.

    Lock order: scope revisions first (the same revision-then-rows
    convention as ``PUT /api/tile-order``), then the collection row via the
    version CAS, then the browse revision — matching PATCH's
    row-then-browse order so a concurrent PATCH cannot deadlock against a
    move. A no-op move (same category) skips the scope bump while still
    running the CAS — and the CAS advances ``version``/``updated_at``, which
    the list ETag covers, so the browse bump is not skipped (#1619).
    """
    collection = await db.get(Collection, collection_id)
    ctx = await _ViewerContext.build(db, user, admin_access)
    if collection is None or not ctx.can_view(collection):
        # Curatorial filing is global, but the visibility gate precedes it
        # (epic #1975 §5): a non-owner's Private
        # collection is 404 here like everywhere else — and the response
        # payload below can never disclose it.
        raise HTTPException(status_code=404, detail="Collection not found")
    # A Private collection is never in Browse (epic #1975 §5).
    if collection.visibility == "private" and body.category_id is not None:
        raise HTTPException(
            status_code=422,
            detail=_private_filed_detail(category_id=body.category_id),
        )
    if body.category_id is not None:
        if await db.get(Category, body.category_id) is None:
            raise HTTPException(
                status_code=422,
                detail=f"Invalid category ID: {body.category_id}",
            )
    _validate_filing(collection, body.category_id)
    moved = collection.category_id != body.category_id
    if moved:
        affected = collection_scope_keys(
            {collection.category_id, body.category_id}
        )
        if affected:
            await bump_scopes(db, affected)
    await _bump_version_or_409(db, ctx, collection, body.version)
    # Unconditional (#1619): even a no-op move runs the CAS, which advances
    # ``version``/``updated_at`` — both surface in the collections list.
    await bump_browse_revision(db)
    if (
        moved
        and body.category_id is None
        and await collection_holds_images(db, collection.id)
    ):
        # Epic #2091 decision 12: converting a course collection to a
        # personal one keeps its homed images, and a collection that holds
        # images can never be Private (decision 11) — so the conversion
        # lands as Hidden, the narrowest enforceable personal level. The
        # hide is sticky in both directions: re-filing never auto-unhides
        # (containers only narrow; widening is a separate curatorial act).
        collection.hidden = True
    collection.category_id = body.category_id
    await db.commit()
    await db.refresh(collection)
    return await collection_out(ctx, collection, db)


# ── Ownership (#1531) ─────────────────────────────────────────────────────


async def _resolve_owner_users(
    db: AsyncSession, user_ids: list[int]
) -> list[User]:
    """Resolve the target user-owner set for ``PUT /owners``.

    Targets may be any *active* user — co-ownership is deliberately not
    role-restricted (an instructor may add students as co-owners). Unknown
    or deactivated ids are 422.
    """
    if not user_ids:
        return []
    users = (
        await db.execute(select(User).where(User.id.in_(user_ids)))
    ).scalars().all()
    by_id = {u.id: u for u in users}
    missing = set(user_ids) - set(by_id)
    if missing:
        raise HTTPException(422, f"Invalid user IDs: {sorted(missing)}")
    inactive = sorted(u.id for u in users if not u.active)
    if inactive:
        raise HTTPException(
            422,
            "Collections cannot be owned by deactivated users: "
            f"{inactive}",
        )
    return [by_id[uid] for uid in user_ids]


@router.put("/{collection_id}/owners", response_model=CollectionOut)
async def replace_collection_owners(
    collection_id: int,
    body: CollectionOwnersUpdate,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Replace the user-owner set wholesale (add/remove co-owners).

    404 when the caller cannot view the collection, 403 when they can view
    it but fail ``can_transfer_collection`` (staff and students always —
    even sole-owner students). 422 when the resulting set is empty and no
    program owns the collection (would orphan). ``version`` advances under
    the same optimistic-concurrency rule as PATCH.
    """
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    if not can_transfer_collection(user, collection):
        raise HTTPException(
            status_code=403, detail="You may not manage this collection's owners"
        )
    if settings.collection_domains_enabled and collection.category_id is None:
        if len(body.user_ids) != 1 or collection.owner_program_id is not None:
            raise HTTPException(422, "Personal collections require one individual owner")
        if collection.hidden and collection.owners:
            raise HTTPException(422, "Review the hold before changing ownership")
    owners = await _resolve_owner_users(db, body.user_ids)
    if not owners and collection.owner_program_id is None:
        raise HTTPException(
            status_code=422,
            detail="A collection must have at least one user owner or an "
            "owning program",
        )
    # A Private item keeps at least one user owner (epic #1975 §3) — the
    # program owner alone never grants Private access, so emptying the
    # user-owner set here would strand the row.
    if collection.visibility == "private" and not owners:
        raise HTTPException(status_code=422, detail=_private_no_owners_detail())
    # Epic #2091 rule 8 / decision 11: a collection holding images must stay
    # owned by an admin/instructor user or a program — never student-only.
    if (
        collection.owner_program_id is None
        and not any(o.role in ("admin", "instructor") for o in owners)
        and await collection_holds_images(db, collection.id)
    ):
        raise HTTPException(
            status_code=422,
            detail=collection_holds_images_detail(
                "A collection that holds images must keep an admin or "
                "instructor owner (or an owning program)",
                collection_id=collection.id,
            ),
        )
    await _bump_version_or_409(db, ctx, collection, body.version)
    collection.owners = owners
    # The owner name/chip is rendered on the Browse tile.
    await bump_browse_revision(db)
    await db.commit()
    await db.refresh(collection)
    return await collection_out(ctx, collection, db)


@router.post("/{collection_id}/transfer", response_model=CollectionOut)
async def transfer_collection(
    collection_id: int,
    body: CollectionTransfer,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Reassign *program* ownership; user ownership moved to ``PUT /owners``.

    ``program_id`` set: the program becomes the owning program and the
    user-owner rows are cleared (422 unknown id, 403 when the caller may
    not attach that program — admins any, instructors only their own).
    ``program_id: null``: clears the program owner, keeping the user-owner
    rows; 422 when no user-owner rows exist (would orphan).

    404 when the caller cannot view the collection, 403 when they can view
    it but fail ``can_transfer_collection`` (students and staff always;
    instructors unless they own/co-own it or belong to its owning program;
    orphaned collections are admin-only). ``version`` advances under the
    same optimistic-concurrency rule as PATCH.
    """
    ctx, collection = await get_visible_collection_or_404(db, user, collection_id, admin_access)
    if not can_transfer_collection(user, collection):
        raise HTTPException(
            status_code=403, detail="You may not transfer this collection"
        )
    if settings.collection_domains_enabled and collection.category_id is None:
        if body.program_id is not None or len(collection.owners) != 1:
            raise HTTPException(422, "Personal collections require one individual owner")
    if body.program_id is None:
        if not collection.owners:
            raise HTTPException(
                status_code=422,
                detail="Cannot clear the program owner while the collection "
                "has no user owners",
            )
        # Epic #2091 rule 8 / decision 11: clearing the program owner must
        # not leave a collection holding images student/staff-only-owned.
        if (
            not any(
                o.role in ("admin", "instructor")
                and (not settings.collection_domains_enabled or o.active)
                for o in collection.owners
            )
            and await collection_holds_images(db, collection.id)
        ):
            raise HTTPException(
                status_code=422,
                detail=collection_holds_images_detail(
                    "A collection that holds images must keep an admin or "
                    "instructor owner (or an owning program)",
                    collection_id=collection.id,
                ),
            )
        new_program = None
    else:
        # Transfer removes every user owner — a Private item keeps at
        # least one (epic #1975 §3), so a program transfer requires a
        # non-Private level.
        if collection.visibility == "private":
            raise HTTPException(
                status_code=422, detail=_private_no_owners_detail()
            )
        new_program = await db.get(Program, body.program_id)
        if new_program is None:
            raise HTTPException(422, f"Invalid program ID: {body.program_id}")
        if not can_attach_program_to_collection(user, new_program.id):
            raise HTTPException(
                403,
                f"You may only transfer to programs you belong to ({new_program.name})",
            )
    await _bump_version_or_409(db, ctx, collection, body.version)
    collection.owner_program_id = body.program_id
    collection.owner_program = new_program
    if new_program is not None:
        # Transfer-to-program makes the program the sole owner (#1531).
        collection.owners = []
    # The owner name/chip is rendered on the Browse tile.
    await bump_browse_revision(db)
    await db.commit()
    await db.refresh(collection)
    return await collection_out(ctx, collection, db)
