import hashlib
import json as _json
import time
from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response
import logging
from opentelemetry import metrics
from sqlalchemy import and_, func, select, update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from ..auth import get_current_user, require_role
from ..auth_events import actor_log_fields
from ..authz import (
    can_attach_group_to_category,
    can_attach_program_to_category,
)
from ..collection_views import (
    _ViewerContext,
    _category_paths_in_memory,
    collection_out,
    collection_summary_out,
    collections_accessible_to,
    image_out,
    linked_elsewhere_entries,
)
from ..conversions import convert_category_to_collection
from ..custom_covers import cover_url, prepare_cover, set_cover
from ..database import get_db, settings
from ..models import (
    Category,
    Collection,
    CollectionImage,
    Group,
    Image,
    Program,
    User,
)
from ..recycle_bin import soft_delete_images
from ..schemas import (
    CategoryCreate,
    CategoryDeleteImpactOut,
    CategoryUpdate,
    CategoryOut,
    CategoryTree,
    CategoryWarning,
    CollectionOut,
    CollectionRefOut,
    ImageLocationOut,
)
from ..browse_state import bump_browse_revision, get_browse_revision
from ..tile_order import bump_scopes, scope_key_for
from ..visibility import (
    compute_excluded_category_ids,
    get_student_excluded_category_ids,
    image_is_live,
    is_category_visible_to_student,
    live_images_clause,
    visible_home_collection_ids,
)


logger = logging.getLogger(__name__)
_meter = metrics.get_meter(__name__)

# Browse-tree 304 short-circuit observability (issue #1100): the counter splits
# successful full builds from ETag short-circuits (build failures surface via
# http.request 5xx, not this series); the histogram measures the avoided work
# so "work saved" ≈ not_modified count × mean build duration. `outcome` is on
# the metric-label allowlist in docs/observability-conventions.md.
_browse_tree_requests = _meter.create_counter(
    "hriv.browse_tree.requests",
    description="GET /api/categories/tree responses by outcome",
    unit="1",
)
_browse_tree_build_duration = _meter.create_histogram(
    "hriv.browse_tree.build.duration",
    description="Category-tree build duration on non-short-circuited requests",
    unit="s",
)

router = APIRouter(prefix="/categories", tags=["categories"])


def _card_image_pin(metadata_: dict | None) -> int | None:
    """Raw ``card_image_id`` pin from category metadata, if it is an int."""
    pin = (metadata_ or {}).get("card_image_id")
    return pin if isinstance(pin, int) and not isinstance(pin, bool) else None


def resolve_card_image(
    cat: Category,
    images_by_id: dict[int, Image],
    categories_by_id: dict[int, Category],
) -> Image | None:
    """Resolve a category's ``metadata.card_image_id`` pin to an Image.

    The pin resolves only when the image exists and lives in this category
    or a descendant (parent chain walked up to ``cat.id``; a visited set
    guards against cycles). Resolution deliberately ignores ``active``,
    hidden status, and program/group gates — the whole point of #1609 is
    that the card cover still resolves when the pinned image is not
    otherwise visible to the caller.
    """
    pin = _card_image_pin(cat.metadata_)
    if pin is None:
        return None
    image = images_by_id.get(pin)
    if image is None:
        return None
    seen: set[int] = set()
    current = image.category_id
    while current is not None and current not in seen:
        if current == cat.id:
            return image
        seen.add(current)
        parent = categories_by_id.get(current)
        current = parent.parent_id if parent is not None else None
    return None


async def _resolve_card_image_db(
    db: AsyncSession, cat_id: int, metadata_: dict | None,
) -> Image | None:
    """DB-backed variant of :func:`resolve_card_image` for single-category
    endpoints (``GET``/``PATCH /api/categories/{id}``). Depth is bounded by
    the frontend's MAX_DEPTH; the visited set still guards against cycles.
    """
    pin = _card_image_pin(metadata_)
    if pin is None:
        return None
    image = await db.get(Image, pin)
    if not image_is_live(image):
        # A pinned cover that is deleted falls back exactly like a missing pin.
        return None
    seen: set[int] = set()
    current = image.category_id
    while current is not None and current not in seen:
        if current == cat_id:
            return image
        seen.add(current)
        parent = await db.get(Category, current)
        current = parent.parent_id if parent is not None else None
    return None


def _scrub_card_image_id(metadata_: dict | None) -> dict | None:
    """Copy of category metadata without ``card_image_id``, so students do
    not learn the id of an image they cannot otherwise see (#1609)."""
    if not isinstance(metadata_, dict) or "card_image_id" not in metadata_:
        return metadata_
    return {k: v for k, v in metadata_.items() if k != "card_image_id"}


async def _attach_card_fields(
    db: AsyncSession, cat: Category, user: User,
) -> Category:
    """Attach the resolved card pin (and, for students, a scrubbed metadata
    dict) as private attrs read by ``CategoryOut.extract_program_ids``."""
    card_image = await _resolve_card_image_db(db, cat.id, cat.metadata_)
    cat._card_image_id = card_image.id if card_image else None
    cat._card_thumb = cover_url(cat) or (card_image.thumb if card_image else None)
    if user.role == "student":
        cat._metadata_extra_override = _scrub_card_image_id(cat.metadata_)
    return cat


async def _validate_card_image_pin(
    db: AsyncSession, category_id: int, metadata_: dict | None,
) -> None:
    """422 when ``metadata.card_image_id`` is present and non-null but does
    not resolve to an image in the category subtree (#1609). ``None``
    (unpin) is always allowed."""
    if not isinstance(metadata_, dict):
        return
    if metadata_.get("card_image_id") is None:
        return
    if await _resolve_card_image_db(db, category_id, metadata_) is None:
        raise HTTPException(
            status_code=422,
            detail="card_image_id must reference an image in this category or its sub-categories",
        )


def _viewer_etag_fragment(
    user: User,
    user_program_ids: set[int] | None,
    user_group_ids: set[int] | None,
) -> str:
    """Stable, opaque hash of the caller's visibility context for ETags."""
    programs = ",".join(str(i) for i in sorted(user_program_ids or ()))
    groups = ",".join(str(i) for i in sorted(user_group_ids or ()))
    collections_enabled = settings.collections_enabled and collections_accessible_to(user)
    return hashlib.sha256(
        # ``user.id`` keeps private-item membership per-caller (epic
        # #1975 §11): two students with the same role/programs/groups see
        # different unfiled Private items in the tree.
        f"{user.id}|{user.role}|{programs}|{groups}|{collections_enabled}".encode()
    ).hexdigest()


async def _resolve_programs(
    db: AsyncSession, user: User, program_ids: list[int], existing_ids: set[int],
) -> list[Program]:
    """Validate program ids exist and that *user* may attach the new ones.

    Programs already attached (in *existing_ids*) are left untouched — any
    editor may remove a restriction (edit authority is global). Only newly
    added programs require attach authority (admins: any; instructors: only
    programs they belong to).
    """
    if not program_ids:
        return []
    progs = (await db.execute(
        select(Program).where(Program.id.in_(program_ids))
    )).scalars().all()
    found_ids = {p.id for p in progs}
    name_by_id = {p.id: p.name for p in progs}
    missing = set(program_ids) - found_ids
    if missing:
        raise HTTPException(422, f"Invalid program IDs: {sorted(missing)}")
    for pid in set(program_ids) - existing_ids:
        if not can_attach_program_to_category(user, pid):
            raise HTTPException(
                403,
                f"You may only attach programs you belong to ({name_by_id[pid]})",
            )
    return list(progs)


async def _resolve_groups(
    db: AsyncSession, user: User, group_ids: list[int], existing_ids: set[int],
) -> list[Group]:
    """Validate group ids exist and that *user* may attach the new ones.

    Only newly added groups require attach authority (admins: any;
    instructors: only groups they manage).
    """
    if not group_ids:
        return []
    grps = (await db.execute(
        select(Group).where(Group.id.in_(group_ids))
    )).scalars().all()
    found_ids = {g.id for g in grps}
    missing = set(group_ids) - found_ids
    if missing:
        raise HTTPException(422, f"Invalid group IDs: {sorted(missing)}")
    by_id = {g.id: g for g in grps}
    for gid in set(group_ids) - existing_ids:
        group = by_id[gid]
        if not can_attach_group_to_category(
            user, [i.id for i in group.instructors]
        ):
            raise HTTPException(
                403,
                f"You may only attach groups you manage ({by_id[gid].name})",
            )
    return list(grps)


async def _inherited_restrictions(
    db: AsyncSession, parent_id: int | None,
) -> tuple[set[int], set[int]]:
    """Compute the effective inherited program and group IDs for a new child
    under *parent_id*, using the same narrowing (intersection) semantics as the
    frontend ``narrowProgramIds`` / ``narrowGroupIds`` helpers.

    Walks the ancestor chain top-down: the first ancestor with a restriction on
    a dimension initializes the effective set; each subsequent restricted
    ancestor intersects (narrows) it. Ancestors with no restriction on a
    dimension are unrestricted there and skipped.

    These inherited IDs are already enforced up the ancestor chain, so a new
    child that carries them forward does not widen access. They are therefore
    treated as pre-existing (not new attachments) when validating attach
    authority — mirroring the Edit flow's ``existing_ids`` semantics.
    """
    if parent_id is None:
        return set(), set()
    # Collect ancestors bottom-up, then reverse to top-down.
    chain: list[Category] = []
    current_id: int | None = parent_id
    seen: set[int] = set()
    while current_id is not None and current_id not in seen:
        seen.add(current_id)
        cat = await db.get(Category, current_id)
        if cat is None:
            break
        chain.append(cat)
        current_id = cat.parent_id
    chain.reverse()

    program_ids: set[int] = set()
    program_initialized = False
    group_ids: set[int] = set()
    group_initialized = False
    for cat in chain:
        cat_program_ids = {p.id for p in cat.programs}
        if cat_program_ids:
            program_ids = (
                program_ids & cat_program_ids
                if program_initialized
                else cat_program_ids
            )
            program_initialized = True
        cat_group_ids = {g.id for g in cat.groups}
        if cat_group_ids:
            group_ids = (
                group_ids & cat_group_ids
                if group_initialized
                else cat_group_ids
            )
            group_initialized = True
    return program_ids, group_ids


def _intersection_warnings(
    programs: list[Program], groups: list[Group],
) -> list[CategoryWarning]:
    """Symmetric non-blocking advisory when program AND group gates intersect.

    When a category is restricted by both dimensions, a student must satisfy
    *both* (be in a selected program AND a selected group). Group members who
    belong to none of the selected programs therefore lose access. This warns
    about that reduction regardless of which dimension was added last.
    """
    if not programs or not groups:
        return []
    program_ids = {p.id for p in programs}
    total_members: set[int] = set()
    excluded_members: set[int] = set()
    for group in groups:
        for member in group.members:
            total_members.add(member.id)
            if not ({p.id for p in member.programs} & program_ids):
                excluded_members.add(member.id)
    if not excluded_members:
        return []
    return [
        CategoryWarning(
            code="program_group_intersection",
            message=(
                f"{len(excluded_members)} of {len(total_members)} student(s) in "
                f"the selected group(s) are not in any selected program and will "
                f"not see this category because program and group restrictions "
                f"are combined (AND)."
            ),
        )
    ]


async def _load_tree(
    db: AsyncSession,
    parent_id: int | None,
    *,
    user: User | None = None,
    user_role: str = "admin",
    user_program_ids: set[int] | None = None,
    user_group_ids: set[int] | None = None,
) -> list[CategoryTree]:
    """Build the full category tree using two flat queries instead of
    recursive per-level SELECTs.  This reduces the number of DB round-trips
    from O(depth) to exactly 2 regardless of tree depth (3 when collections
    are embedded — see below).

    When *user_role* is ``"student"`` and *user_program_ids* is provided,
    categories with program restrictions are filtered to only those matching
    the student's program associations.  Categories with no program
    restrictions (empty ``programs``) are visible to everyone.  Filtering
    cascades: if a parent category is hidden from a student, its entire
    subtree is also hidden—even if children have no program restrictions.

    When ``settings.collections_enabled`` is on and *user* is provided, each
    category node also embeds the collections filed into it
    (``CategoryTree.collections``), filtered by the same visibility rules as
    ``GET /api/collections`` — a collection is embedded only when its own
    visibility gate AND the category's ancestor gate both pass. With the
    flag off (or no caller context) the query is skipped so flag-off
    deployments never leak collection data into the tree.
    """

    # ── Query 1: all categories in one shot ──
    cat_stmt = select(Category).order_by(Category.sort_order, Category.label)
    cat_result = await db.execute(cat_stmt)
    all_categories = cat_result.scalars().unique().all()

    # ── Query 2: all images in one shot (with eager-loaded programs) ──
    # Binned images never join the tree — not as tiles, not as pin covers.
    img_stmt = select(Image).where(live_images_clause()).order_by(Image.sort_order, Image.name)
    img_result = await db.execute(img_stmt)
    all_images = img_result.scalars().unique().all()

    # ── Index images by category_id ──
    images_by_cat: dict[int | None, list[Image]] = {}
    for img in all_images:
        images_by_cat.setdefault(img.category_id, []).append(img)

    # ── Index categories by parent_id ──
    children_by_parent: dict[int | None, list[Category]] = {}
    for cat in all_categories:
        children_by_parent.setdefault(cat.parent_id, []).append(cat)

    # ── By-id indexes for card-image pin resolution (#1609) — no new
    # queries; built from the two flat result sets above. ──
    images_by_id = {img.id: img for img in all_images}
    categories_by_id = {cat.id: cat for cat in all_categories}

    # ── Compute excluded category IDs for students ──
    excluded: set[int] = set()
    if user_role == "student":
        excluded = compute_excluded_category_ids(
            all_categories, user_program_ids or set(), user_group_ids or set(),
        )

    # ── Query 3: all collections in one shot (flag- and user-gated) ──
    collections_by_cat: dict[int, list[Collection]] = {}
    coll_ctx: _ViewerContext | None = None
    if (
        settings.collections_enabled
        and user is not None
        and collections_accessible_to(user)
    ):
        coll_result = await db.execute(
            select(Collection).order_by(Collection.sort_order, Collection.id)
        )
        all_collections = coll_result.scalars().unique().all()
        # Collection homes (epic #2091): for students, evaluate the home
        # gate over the already-loaded rows — no extra query — so member
        # counts/covers reflect the shared image-access rule.
        visible_homes: set[int] | None = (
            visible_home_collection_ids(
                all_collections,
                user,
                set(user_program_ids or ()),
                set(user_group_ids or ()),
                excluded,
            )
            if user_role == "student"
            else None
        )
        coll_ctx = _ViewerContext(
            user, excluded if user_role == "student" else None,
            visible_home_collection_ids=visible_homes,
        )
        for coll in all_collections:
            if coll.category_id is not None and coll_ctx.can_view(coll):
                collections_by_cat.setdefault(coll.category_id, []).append(coll)

    # ── Recursive assembly (in-memory only, no DB calls) ──
    # Label paths for the per-image ``location`` object (#2095) — computed
    # once from the already-loaded categories, zero extra queries. Every
    # image embedded here is filed directly in its category (homed images
    # carry a NULL category_id and never enter these buckets — epic rule
    # 7), so ``location`` is simply the filing category's path.
    cat_paths = _category_paths_in_memory(all_categories)

    def _assemble(pid: int | None) -> list[CategoryTree]:
        tree: list[CategoryTree] = []
        for cat in children_by_parent.get(pid, []):
            if user_role == "student" and cat.id in excluded:
                continue
            cat_images = images_by_cat.get(cat.id, [])
            if user_role == "student":
                cat_images = [img for img in cat_images if img.active]
            # Card cover (#1609): resolves even when the pinned image is
            # inactive or lives in a subtree hidden from this viewer.
            card_image = resolve_card_image(cat, images_by_id, categories_by_id)
            custom_thumb = cover_url(cat)
            # Students get metadata with ``card_image_id`` scrubbed (the id
            # would disclose an image they cannot list); editors keep the
            # raw pin.
            metadata_extra = (
                _scrub_card_image_id(cat.metadata_)
                if user_role == "student"
                else cat.metadata_
            )
            children = _assemble(cat.id)
            collections = [
                collection_summary_out(coll_ctx, coll)
                for coll in collections_by_cat.get(cat.id, [])
            ]
            images = []
            for img in cat_images:
                out = image_out(
                    img, scrub_instructor_note=user_role == "student"
                )
                out.location = ImageLocationOut(
                    category_path=cat_paths.get(cat.id)
                )
                images.append(out)
            tree.append(CategoryTree(
                id=cat.id,
                label=cat.label,
                parent_id=cat.parent_id,
                program_ids=[p.id for p in cat.programs],
                group_ids=[g.id for g in cat.groups],
                status=cat.status,
                sort_order=cat.sort_order,
                version=cat.version,
                metadata_extra=metadata_extra,
                card_image_id=card_image.id if card_image else None,
                card_thumb=custom_thumb or (card_image.thumb if card_image else None),
                has_custom_cover=custom_thumb is not None,
                created_at=cat.created_at,
                updated_at=cat.updated_at,
                children=children,
                images=images,
                collections=collections,
                # Direct members only (#2095): sub-category images are
                # never rolled up and homed images belong to their
                # collection, never to a category (epic rule 7).
                child_count=len(children),
                collection_count=len(collections),
                image_count=len(images),
            ))
        return tree

    return _assemble(parent_id)


@router.get("/tree", response_model=list[CategoryTree])
async def get_category_tree(
    request: Request,
    response: Response,
    _user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
):
    user_program_ids = (
        {p.id for p in _user.programs}
        if _user.role == "student"
        else None
    )
    user_group_ids = (
        {g.id for g in _user.groups}
        if _user.role == "student"
        else None
    )

    # ── Browse-revision 304 short-circuit (issue #1066) ──
    # A single monotonic revision is incremented by every mutation that could
    # affect this tree. If the client's ETag matches, we return 304 without
    # loading or serializing the full tree.
    browse_revision = await get_browse_revision(db)
    viewer_hash = _viewer_etag_fragment(_user, user_program_ids, user_group_ids)
    browse_etag = f"browse-{browse_revision}-{viewer_hash}"
    response.headers["ETag"] = f'W/"{browse_etag}"'
    response.headers["Cache-Control"] = "private, no-cache"
    response.headers["X-Browse-Revision"] = str(browse_revision)

    client_etags = request.headers.get("if-none-match", "")
    if client_etags == "*" or f'W/"{browse_etag}"' in [t.strip() for t in client_etags.split(",")]:
        _browse_tree_requests.add(1, {"outcome": "not_modified"})
        return Response(
            status_code=304,
            headers={
                "ETag": f'W/"{browse_etag}"',
                "Cache-Control": "private, no-cache",
                "X-Browse-Revision": str(browse_revision),
            },
        )

    build_started = time.monotonic()
    tree = await _load_tree(
        db, None,
        user=_user,
        user_role=_user.role,
        user_program_ids=user_program_ids,
        user_group_ids=user_group_ids,
    )
    _browse_tree_requests.add(1, {"outcome": "full"})
    _browse_tree_build_duration.record(time.monotonic() - build_started)
    return tree


@router.get("/", response_model=list[CategoryOut])
async def list_categories(
    _user: Annotated[User, Depends(get_current_user)],
    parent_id: int | None = None,
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Category)
    if parent_id is not None:
        stmt = stmt.where(Category.parent_id == parent_id)
    else:
        stmt = stmt.where(Category.parent_id.is_(None))
    if _user.role == "student":
        user_program_ids = {p.id for p in _user.programs}
        user_group_ids = {g.id for g in _user.groups}
        excluded = await get_student_excluded_category_ids(
            db, user_program_ids, user_group_ids,
        )
        if excluded:
            stmt = stmt.where(~Category.id.in_(excluded))
    stmt = stmt.order_by(Category.sort_order, Category.label)
    result = await db.execute(stmt)
    cats = result.scalars().all()
    # Resolve each row's card pin (and scrub student metadata) so the list
    # response honours #1609 like the tree does. Bounded: categories with
    # no pin short-circuit before any DB access.
    for cat in cats:
        await _attach_card_fields(db, cat, _user)
    return cats


@router.get("/{category_id}", response_model=CategoryOut)
async def get_category(
    category_id: int,
    _user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
):
    cat = await db.get(Category, category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    if _user.role == "student":
        user_program_ids = {p.id for p in _user.programs}
        user_group_ids = {g.id for g in _user.groups}
        if not await is_category_visible_to_student(
            db, category_id, user_program_ids, user_group_ids,
        ):
            raise HTTPException(status_code=404, detail="Category not found")
    # Resolve the card-image pin for the tile cover (#1609). Private attrs
    # ride into CategoryOut like ``_category_warnings``.
    return await _attach_card_fields(db, cat, _user)


@router.post("/", response_model=CategoryOut, status_code=201)
async def create_category(
    body: CategoryCreate,
    _user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
):
    # Reject duplicate label among siblings (same parent_id)
    sibling_filter = [
        Category.label == body.label,
        Category.parent_id == body.parent_id
        if body.parent_id is not None
        else Category.parent_id.is_(None),
    ]
    existing = await db.execute(select(Category).where(and_(*sibling_filter)))
    if existing.scalar_one_or_none():
        raise HTTPException(
            status_code=409,
            detail="A category with this name already exists at this level",
        )

    inherited_program_ids, inherited_group_ids = await _inherited_restrictions(
        db, body.parent_id,
    )
    progs = await _resolve_programs(
        db, _user, body.program_ids, inherited_program_ids,
    )
    grps = await _resolve_groups(
        db, _user, body.group_ids, inherited_group_ids,
    )

    # A brand-new category has no subtree images, so any non-null
    # card_image_id pin is invalid (#1609). ``None`` is allowed.
    if isinstance(body.metadata_extra, dict) and body.metadata_extra.get(
        "card_image_id"
    ) is not None:
        raise HTTPException(
            status_code=422,
            detail="card_image_id must reference an image in this category or its sub-categories",
        )

    cat = Category(
        label=body.label,
        parent_id=body.parent_id,
        status=body.status,
        sort_order=body.sort_order,
        metadata_=body.metadata_extra or {},
    )
    cat.programs = progs
    cat.groups = grps
    db.add(cat)
    await bump_browse_revision(db)
    await db.commit()
    await db.refresh(cat)
    cat._category_warnings = _intersection_warnings(progs, grps)
    # New categories have no subtree images, so the pin resolves to null —
    # attach anyway so the response shape matches the other endpoints.
    await _attach_card_fields(db, cat, _user)
    return cat


@router.patch("/{category_id}", response_model=CategoryOut)
async def update_category(
    category_id: int,
    body: CategoryUpdate,
    request: Request,
    _user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
):
    cat = await db.get(Category, category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")

    update_data = body.model_dump(exclude_unset=True)
    if "parent_id" in update_data:
        new_parent_id = update_data["parent_id"]
        if new_parent_id == category_id:
            raise HTTPException(
                status_code=400, detail="A category cannot be its own parent"
            )
        if new_parent_id is not None:
            ancestor_id: int | None = new_parent_id
            while ancestor_id is not None:
                ancestor = await db.get(Category, ancestor_id)
                if ancestor is None:
                    break
                if ancestor.id == category_id:
                    raise HTTPException(
                        status_code=400,
                        detail="Cannot move a category into one of its own descendants",
                    )
                ancestor_id = ancestor.parent_id

    if_match = request.headers.get("If-Match")
    client_version: int | None = None
    if if_match is not None:
        try:
            client_version = int(if_match.strip('"'))
        except (ValueError, TypeError):
            raise HTTPException(status_code=400, detail="Invalid If-Match header")

    if "label" in update_data or "parent_id" in update_data:
        new_label = update_data.get("label", cat.label)
        new_parent_id = update_data.get("parent_id", cat.parent_id)
        sibling_filter = [
            Category.label == new_label,
            Category.parent_id == new_parent_id
            if new_parent_id is not None
            else Category.parent_id.is_(None),
            Category.id != category_id,
        ]
        dup = await db.execute(select(Category).where(and_(*sibling_filter)))
        if dup.scalar_one_or_none():
            raise HTTPException(
                status_code=409,
                detail="A category with this name already exists at this level",
            )

    # An ordering write (sort_order or a parent move) must invalidate the
    # affected scopes' tile-order revisions so a client holding an older
    # revision gets a 409 instead of silently overwriting this change.
    # Revision locks are taken before any row mutation, matching
    # PUT /api/tile-order's revision-then-rows lock order
    # (docs/tile-ordering.md).
    # Only an actual value change invalidates: edit dialogs echo the current
    # parent_id/sort_order back on every save, and bumping on presence alone
    # would 409 clients whose cached revision is still accurate.
    sort_changed = "sort_order" in update_data and update_data["sort_order"] != cat.sort_order
    parent_changed = "parent_id" in update_data and update_data["parent_id"] != cat.parent_id
    if sort_changed or parent_changed:
        affected = {scope_key_for(cat.parent_id)}
        if parent_changed:
            affected.add(scope_key_for(update_data["parent_id"]))
        await bump_scopes(db, affected)

    program_ids = update_data.pop("program_ids", None)
    group_ids = update_data.pop("group_ids", None)
    if "metadata_extra" in update_data:
        update_data["metadata_"] = update_data.pop("metadata_extra")

    # Card-image pin (#1609): validate before the dirty/version logic. ``None``
    # unpins and is always allowed; anything else must resolve to an image in
    # this category or its sub-categories.
    new_metadata = update_data.get("metadata_")
    custom = update_data.pop("custom_cover", None)
    writes_pin = isinstance(new_metadata, dict) and "card_image_id" in new_metadata
    replace_cover = custom is not None or (
        (writes_pin or "custom_cover" in body.model_fields_set)
        and bool(getattr(cat, "custom_cover_key", None))
    )
    if custom is not None:
        if writes_pin and new_metadata["card_image_id"] is not None:
            raise HTTPException(422, "Choose either a custom cover or a card image.")
        metadata = update_data.get("metadata_", cat.metadata_)
        update_data["metadata_"] = _scrub_card_image_id(metadata)
    jpeg = await prepare_cover(custom)
    if isinstance(new_metadata, dict):
        await _validate_card_image_pin(db, category_id, new_metadata)

    # Only bump the entity version and the global browse revision when the edit
    # actually changes data. No-op saves from the edit dialog should not stale
    # the client's If-Match copy or invalidate every viewer's tree cache.
    programs_changed = False
    if program_ids is not None:
        existing_program_ids = {p.id for p in cat.programs}
        new_programs = await _resolve_programs(
            db, _user, program_ids, existing_program_ids,
        )
        if {p.id for p in new_programs} != existing_program_ids:
            programs_changed = True
            cat.programs = new_programs
    groups_changed = False
    if group_ids is not None:
        existing_group_ids = {g.id for g in cat.groups}
        new_groups = await _resolve_groups(
            db, _user, group_ids, existing_group_ids,
        )
        if {g.id for g in new_groups} != existing_group_ids:
            groups_changed = True
            cat.groups = new_groups

    is_dirty = any(
        getattr(cat, key) != value for key, value in update_data.items()
    ) or programs_changed or groups_changed or replace_cover

    # Optimistic concurrency: if the client sends If-Match, verify the version
    # has not changed since the client last read the resource. The version is
    # only incremented when the request actually changes data.
    if client_version is not None:
        new_version = client_version + (1 if is_dirty else 0)
        cas = await db.execute(
            sql_update(Category)
            .where(Category.id == category_id, Category.version == client_version)
            .values(version=new_version)
        )
        if cas.rowcount == 0:
            raise HTTPException(
                status_code=409,
                detail="Resource has been modified by another client",
            )
        cat.version = new_version
    elif is_dirty:
        cat.version = cat.version + 1

    if is_dirty:
        if replace_cover:
            set_cover(cat, jpeg)
        for key, value in update_data.items():
            setattr(cat, key, value)

        await bump_browse_revision(db)
        await db.commit()
        await db.refresh(cat)

    cat._category_warnings = _intersection_warnings(
        list(cat.programs), list(cat.groups)
    )
    await _attach_card_fields(db, cat, _user)
    response = Response(
        content=CategoryOut.model_validate(cat).model_dump_json(),
        media_type="application/json",
    )
    response.headers["ETag"] = f'"{cat.version}"'
    return response


def _subtree_category_ids(root_id: int):
    """Recursive CTE of a category's own id plus every descendant's."""
    base = (
        select(Category.id.label("id"))
        .where(Category.id == root_id)
        .cte("category_subtree", recursive=True)
    )
    child = Category.__table__.alias()
    return base.union_all(
        select(child.c.id).join(base, child.c.parent_id == base.c.id)
    )


@router.get("/{category_id}/delete-impact", response_model=CategoryDeleteImpactOut)
async def category_delete_impact(
    category_id: int,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
) -> CategoryDeleteImpactOut:
    """Preflight for the delete confirmation (#2088, #2096): sub-categories,
    live images (which bin), the collections blocking the delete (epic
    decision 24 — the delete is a 409 while any exist), and the
    linked-elsewhere warning lookup for the images that would be binned.
    """
    cat = await db.get(Category, category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    subtree = _subtree_category_ids(category_id)
    subcategory_count = (
        await db.scalar(select(func.count()).select_from(subtree))
    ) - 1
    image_ids = list(
        (
            await db.execute(
                select(Image.id).where(
                    Image.category_id.in_(select(subtree.c.id)),
                    live_images_clause(),
                )
            )
        ).scalars()
    )
    blocking = (
        await db.execute(
            select(Collection)
            .where(Collection.category_id.in_(select(subtree.c.id)))
            .order_by(Collection.name, Collection.id)
        )
    ).scalars().all()
    ctx = await _ViewerContext.build(db, user)
    return CategoryDeleteImpactOut(
        subcategory_count=subcategory_count,
        image_count=len(image_ids),
        collection_count=len(blocking),
        collections=[
            CollectionRefOut(id=c.id, name=c.name) for c in blocking
        ],
        linked_elsewhere=await linked_elsewhere_entries(db, ctx, image_ids),
    )


@router.post(
    "/{category_id}/convert-to-collection", response_model=CollectionOut
)
async def convert_category_to_collection_endpoint(
    category_id: int,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
):
    """Convert a leaf category into a sequence collection holding its
    images (epic #2091, #2096).

    One transaction: the new collection files in the category's parent at
    the category's tile position, carries the category's name, cover pin,
    program/group restrictions (as Restricted targets) and Hidden state,
    and homes the category's images in tile order; the emptied category is
    deleted. Effective student access is unchanged — the parent chain half
    of the dual gate is identical and the category's own restrictions
    re-apply as the collection's targets. 422 ``category_not_convertible``
    for root-level categories, sub-categories, or filed collections.
    """
    if not settings.collections_enabled:
        raise HTTPException(status_code=404, detail="Not Found")
    cat = await db.get(Category, category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    collection = await convert_category_to_collection(db, cat, user)
    await bump_browse_revision(db)
    await db.commit()
    collection_id = collection.id
    ctx = await _ViewerContext.build(db, user)
    collection = await db.get(
        Collection, collection_id, populate_existing=True,
        options=[selectinload(Collection.image_links).selectinload(CollectionImage.image)],
    )
    return await collection_out(ctx, collection, db)


@router.delete("/{category_id}", status_code=204)
async def delete_category(
    category_id: int,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    x_client_synthetic: Annotated[bool, Header(alias="X-Client-Synthetic")] = False,
    db: AsyncSession = Depends(get_db),
):
    cat = await db.get(Category, category_id)
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")
    category_id_value = cat.id
    category_label = cat.label
    # Epic #2091 decision 24: a category cannot be deleted while it or any
    # sub-category contains a collection (any type, whether or not it holds
    # images). The 409 names the blocking collections so the UI can list
    # them; convert or remove them first.
    subtree_ids = _subtree_category_ids(cat.id)
    blocking = (
        await db.execute(
            select(Collection.id, Collection.name)
            .where(Collection.category_id.in_(select(subtree_ids.c.id)))
            .order_by(Collection.name, Collection.id)
        )
    ).all()
    if blocking:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "category_has_collections",
                "message": (
                    "A category cannot be deleted while it or any of its "
                    "sub-categories contains a collection — convert or "
                    "remove the collections first"
                ),
                "collections": [
                    {"id": row.id, "name": row.name} for row in blocking
                ],
            },
        )
    # Deleting a category removes its tile from the parent scope. Images in
    # the subtree are binned first (same transaction), so the root gains no
    # tiles from them and needs no extra invalidation beyond the scope bump.
    # Bump both scopes first (revision-then-rows lock order), then delete
    # the row, then bump the browse revision last so the row lock precedes
    # browse_state as in PATCH /categories — the binning must therefore not
    # bump browse itself.
    await bump_scopes(
        db, {scope_key_for(cat.parent_id), scope_key_for(None)}
    )
    images_binned = 0
    subtree = subtree_ids
    # Lock the rows in id order before binning them. A concurrent move
    # out of the subtree (PATCH /images) updates the same row, so it
    # either commits first — READ COMMITTED then revalidates the newest
    # version against the subtree WHERE and the row drops out of the
    # selection — or blocks on this lock and runs after the binning.
    images = list(
        (
            await db.execute(
                select(Image)
                .where(
                    Image.category_id.in_(select(subtree.c.id)),
                    live_images_clause(),
                )
                .order_by(Image.id)
                .with_for_update()
            )
        ).scalars()
    )
    if images:
        await soft_delete_images(
            db,
            images,
            user=user,
            client_synthetic=x_client_synthetic,
            bump_browse=False,
            commit=False,
        )
        images_binned = len(images)
    await db.delete(cat)
    await bump_browse_revision(db)
    await db.commit()
    logger.info(
        "Category deleted",
        extra={
            "event.name": "category.deleted",
            "event.outcome": "success",
            "category.id": category_id_value,
            "category.label": category_label,
            "category.images_binned": images_binned,
            **actor_log_fields(user, client_synthetic=x_client_synthetic),
        },
    )
