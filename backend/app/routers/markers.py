"""Visibility-filtered Markers for Organize and the image drawer."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import admin_access_opt_in, get_current_user
from ..authz import can_delete_marker, can_edit_marker, is_board_owner
from ..board_memberships import bump_board_membership_versions
from ..access_levels import access_level
from ..board_views import (
    BoardViewerContext, get_visible_board, marker_load_options, marker_out,
    load_memberships, page_rows, read_response,
)
from ..database import get_db, settings
from ..board_writes import (
    bump_marker, cleanup_thumbnails, commit_write, enforce_cap,
    expected_version, marker_projection, lock_boards, lock_image_geometry, lock_marker_graph,
    owner_targets, prune_invalid_pointers, regenerate_thumbnail, replace_assignments,
    set_marker_favourite, thumbnail_target, validate_assignments,
)
from ..markers import require_markers_enabled
from ..models import Image, Marker, User, marker_favourites
from ..schemas import (
    BoardOwnersUpdate, MarkerCreate, MarkerOrderUpdate, MarkerOut, MarkerUpdate,
)

router = APIRouter(
    prefix="/markers", tags=["markers"],
    dependencies=[Depends(require_markers_enabled)],
)

_SORTS = {
    "id", "title", "description", "image_id", "favourite",
    "sort_order", "created_at", "updated_at",
}


async def visible_markers(
    db: AsyncSession, ctx: BoardViewerContext, *, image_id: int | None = None,
    favourite: bool | None = None, board_id: int | None = None,
    scope: str | None = None,
    drawer: bool = False,
) -> list[MarkerOut]:
    stmt = select(Marker).options(*marker_load_options())
    if image_id is not None:
        stmt = stmt.where(Marker.image_id == image_id)
    if favourite is not None:
        fav_subquery = select(marker_favourites.c.marker_id).where(
            marker_favourites.c.user_id == ctx.user.id
        )
        stmt = stmt.where(
            Marker.id.in_(fav_subquery) if favourite else ~Marker.id.in_(fav_subquery)
        )
    items = (await db.execute(stmt)).scalars().unique().all()
    memberships = await load_memberships(db, (item.id for item in items))
    rows = []
    for item in items:
        links = memberships.get(item.id, [])
        auth_boards = ctx.authoritative_boards(links)
        if not ctx.can_view_marker(item, auth_boards):
            continue
        if board_id is not None and not any(
            ctx.can_view_board(link.board)
            and link.board_id == board_id
            for link in links
        ):
            continue
        source = ctx.source(item, auth_boards)
        if drawer and (
            # A Marker another user keeps solely on a Private Board yields
            # no drawer source — it stays out of the drawer for everyone
            # but an explicitly opted-in admin (its detail already 200s).
            # Hidden and Restricted Boards deliberately contribute no source
            # either; the opt-in must not smuggle them into the drawer, so
            # the exception applies only when a Private Board is present.
            (
                source is None
                and not (
                    ctx.admin_access
                    and any(
                        access_level(b.visibility, b.hidden) == "private"
                        for b in auth_boards
                    )
                )
            )
            or (
                # Epic #1975 §7: a student's drawer carries only their own
                # and instructor-curated Markers — another user's Marker on
                # a public Board stays discoverable through All Boards,
                # unless the student explicitly saved a pointer to one of
                # their own Boards.
                settings.access_levels_enabled
                and ctx.user.role == "student"
                and source == "public"
                and not any(
                    link.is_pointer and is_board_owner(ctx.user, link.board)
                    for link in links
                )
            )
        ):
            continue
        if scope is not None and source != scope:
            continue
        rows.append(
            marker_out(
                ctx,
                item,
                auth_boards,
                pointer_boards=ctx.pointer_boards(links),
            )
        )
    return rows


@router.get("", response_model=list[MarkerOut])
async def list_markers(
    request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    board_id: int | None = None,
    image_id: int | None = None, favourite: bool | None = None,
    scope: Literal["mine", "instructor", "public"] | None = None,
    q: str | None = None, sort: str = "updated_at",
    order: str | None = None, direction: str | None = None,
    limit: Annotated[int | None, Query(ge=1, le=100)] = None,
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=200)] = None,
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> list[MarkerOut] | Response:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    if board_id is not None:
        await get_visible_board(db, ctx, board_id)
    rows = await visible_markers(
        db, ctx, image_id=image_id, favourite=favourite, board_id=board_id,
        scope=scope,
    )
    needle = (q or "").strip().casefold()
    if needle:
        rows = [row for row in rows if needle in row.title.casefold() or needle in (row.description or "").casefold()]
    rows, total = page_rows(
        rows, sort=sort, allowed_sorts=_SORTS, order=order, direction=direction,
        limit=limit, page=page, page_size=page_size,
    )
    return read_response(request, response, user, rows, total=total)


@router.get("/{marker_id}", response_model=MarkerOut)
async def get_marker(
    marker_id: int, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> MarkerOut | Response:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    item = (await db.execute(
        select(Marker).where(Marker.id == marker_id).options(*marker_load_options())
    )).scalars().unique().one_or_none()
    if item is None:
        raise HTTPException(404, "Marker not found")
    memberships = await load_memberships(db, [item.id])
    links = memberships.get(item.id, [])
    auth_boards = ctx.authoritative_boards(links)
    if not ctx.can_view_marker(item, auth_boards):
        raise HTTPException(404, "Marker not found")
    return read_response(
        request,
        response,
        user,
        marker_out(
            ctx,
            item,
            auth_boards,
            pointer_boards=ctx.pointer_boards(links),
        ),
    )


@router.post("", response_model=MarkerOut, status_code=201)
async def create_marker(
    body: MarkerCreate, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> MarkerOut:
    owners = await owner_targets(db, [user.id])
    await enforce_cap(db, owners, set(), "marker")
    ctx = await BoardViewerContext.build(db, user, admin_access)
    image = await lock_image_geometry(db, body.image_id)
    if image is None or not ctx.can_view_image(image):
        raise HTTPException(404, "Image not found")
    boards = await lock_boards(db, (assignment.board_id for assignment in body.board_assignments))
    validate_assignments(ctx, boards, body.board_assignments)
    item = Marker(
        image=image, title=body.title, description=body.description,
        x=body.x, y=body.y, zoom=body.zoom, rotation=body.rotation,
        owners=owners, created_by_user_id=user.id,
    )
    db.add(item)
    await db.flush()
    # A fresh Marker appends after the image's existing order: using its id
    # keeps positions distinct per image without reading (or leaking, via a
    # max+1 value) how many Markers — including invisible ones — the image
    # already holds.
    item.image_sort_order = item.id
    await replace_assignments(db, ctx, item, boards, [], body.board_assignments)
    if body.favourite:
        await set_marker_favourite(db, ctx, item, boards, [], True)
    item_id, version = item.id, item.version
    await commit_write(db, user, "marker.created", item_id)
    await regenerate_thumbnail(db, item_id, version)
    await db.refresh(user)
    result = await marker_projection(db, ctx, item_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.put("/order", response_model=list[MarkerOut])
async def reorder_markers(
    body: MarkerOrderUpdate, request: Request,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> list[MarkerOut]:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    _, items, _ = await lock_marker_graph(db, ctx, (item.marker_id for item in body.items))
    for position, entry in enumerate(body.items):
        item = items[entry.marker_id]
        if not can_edit_marker(user, item):
            raise HTTPException(403, "You may not reorder this Marker")
        await bump_marker(db, ctx, item, expected_version(request, entry.version))
        item.sort_order = position
    await commit_write(db, user, "markers.reordered", user.id)
    return [await marker_projection(db, ctx, entry.marker_id) for entry in body.items]


@router.patch("/{marker_id}", response_model=MarkerOut)
async def update_marker(
    marker_id: int, body: MarkerUpdate, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> MarkerOut:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    if body.model_fields_set & {"x", "y", "zoom", "rotation"}:
        image_id = await db.scalar(select(Marker.image_id).where(Marker.id == marker_id))
        if image_id is None:
            raise HTTPException(404, "Marker not found")
        image = await lock_image_geometry(db, image_id)
        if image is None or not ctx.can_view_image(image):
            raise HTTPException(404, "Image not found")
    targets = (assignment.board_id for assignment in body.board_assignments or [])
    boards, items, links = await lock_marker_graph(db, ctx, [marker_id], targets)
    item = items[marker_id]
    if not can_edit_marker(user, item):
        raise HTTPException(403, "You may not edit this Marker")
    geometry_changed = (
        (body.x is not None and body.x != item.x)
        or (body.y is not None and body.y != item.y)
        or (body.zoom is not None and body.zoom != item.zoom)
        or (body.rotation is not None and body.rotation != item.rotation)
    )
    await bump_marker(db, ctx, item, expected_version(request, body.version))
    if body.board_assignments is not None:
        await replace_assignments(db, ctx, item, boards, links.get(item.id, []), body.board_assignments)
    if body.title is not None:
        item.title = body.title
    if "description" in body.model_fields_set:
        item.description = body.description
    if body.x is not None:
        item.x = body.x
    if body.y is not None:
        item.y = body.y
    if body.zoom is not None:
        item.zoom = body.zoom
    if body.rotation is not None:
        item.rotation = body.rotation
    if body.favourite is not None:
        await set_marker_favourite(
            db, ctx, item, boards, links.get(item.id, []), body.favourite,
        )
    if geometry_changed:
        item.thumb = None
    version = item.version
    await commit_write(db, user, "marker.updated", marker_id)
    if geometry_changed:
        await regenerate_thumbnail(db, marker_id, version)
        await db.refresh(user)
    result = await marker_projection(db, ctx, marker_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.delete("/{marker_id}", status_code=204)
async def delete_marker(
    marker_id: int, request: Request,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> Response:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    _, items, _ = await lock_marker_graph(db, ctx, [marker_id])
    item = items[marker_id]
    if not can_delete_marker(user, item):
        raise HTTPException(403, "You may not delete this Marker")
    await bump_marker(db, ctx, item, expected_version(request))
    target = thumbnail_target(item)
    await bump_board_membership_versions(db, marker_ids=[item.id])
    await db.execute(delete(Marker).where(Marker.id == item.id))
    await commit_write(db, user, "marker.deleted", marker_id)
    await cleanup_thumbnails([target])
    return Response(status_code=204)


async def _lock_marker_for_favourite(
    db: AsyncSession, user: User, admin_access: bool, marker_id: int,
) -> tuple[BoardViewerContext, dict, Marker, list]:
    for attempt in range(3):
        ctx = await BoardViewerContext.build(db, user, admin_access)
        try:
            boards, items, links = await lock_marker_graph(db, ctx, [marker_id])
            return ctx, boards, items[marker_id], links.get(marker_id, [])
        except HTTPException as exc:
            if exc.status_code != 409 or attempt == 2:
                raise
            await db.rollback()
            await db.refresh(user)
    raise AssertionError("unreachable")  # pragma: no cover


@router.put("/{marker_id}/favourite", response_model=MarkerOut)
async def favourite_marker(
    marker_id: int, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> MarkerOut:
    ctx, boards, item, item_links = await _lock_marker_for_favourite(
        db, user, admin_access, marker_id,
    )
    await set_marker_favourite(db, ctx, item, boards, item_links, True)
    await commit_write(db, user, "marker.favourited", marker_id)
    result = await marker_projection(db, ctx, marker_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.delete("/{marker_id}/favourite", response_model=MarkerOut)
async def unfavourite_marker(
    marker_id: int, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> MarkerOut:
    ctx, boards, item, item_links = await _lock_marker_for_favourite(
        db, user, admin_access, marker_id,
    )
    await set_marker_favourite(db, ctx, item, boards, item_links, False)
    await commit_write(db, user, "marker.unfavourited", marker_id)
    result = await marker_projection(db, ctx, marker_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.put("/{marker_id}/owners", response_model=MarkerOut)
async def replace_marker_owners(
    marker_id: int, body: BoardOwnersUpdate, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> MarkerOut:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    item = (await db.execute(
        select(Marker).where(Marker.id == marker_id).options(*marker_load_options())
    )).scalars().unique().one_or_none()
    memberships = await load_memberships(db, [marker_id])
    if item is None or not ctx.can_view_marker(
        item, ctx.authoritative_boards(memberships.get(marker_id, [])),
    ):
        raise HTTPException(404, "Marker not found")
    if not can_edit_marker(user, item):
        raise HTTPException(403, "You may not manage this Marker's owners")
    owners = await owner_targets(db, body.user_ids)
    boards, items, links = await lock_marker_graph(db, ctx, [marker_id])
    item = items[marker_id]
    if not can_edit_marker(user, item):
        raise HTTPException(403, "You may not manage this Marker's owners")
    if not owners:
        raise HTTPException(422, "A Marker must have at least one user owner")
    await enforce_cap(db, owners, {owner.id for owner in item.owners}, "marker")
    await bump_marker(db, ctx, item, expected_version(request, body.version))
    item.owners = owners
    await prune_invalid_pointers(db, item, boards, links.get(marker_id, []))
    await commit_write(db, user, "marker.owners_updated", marker_id)
    result = await marker_projection(db, ctx, marker_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


async def image_markers(
    image_id: int, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> list[MarkerOut] | Response:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    image = await db.get(Image, image_id)
    if image is None or not ctx.can_view_image(image):
        raise HTTPException(status_code=404, detail="Image not found")
    rows = await visible_markers(db, ctx, image_id=image_id, drawer=True)
    rows.sort(key=lambda row: ({"mine": 0, "instructor": 1, "public": 2}.get(row.source, 3), row.image_sort_order, row.id))
    return read_response(request, response, user, rows, total=len(rows))


async def reorder_image_markers(
    image_id: int,
    body: MarkerOrderUpdate, request: Request,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> list[MarkerOut]:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    image = await db.get(Image, image_id)
    if image is None or not ctx.can_view_image(image):
        raise HTTPException(status_code=404, detail="Image not found")
    _, items, _ = await lock_marker_graph(
        db, ctx, (entry.marker_id for entry in body.items)
    )
    for entry in body.items:
        item = items[entry.marker_id]
        if item.image_id != image_id:
            raise HTTPException(422, "Marker does not belong to this Image")
        if not can_edit_marker(user, item):
            raise HTTPException(403, "You may not reorder this Marker")
        await bump_marker(db, ctx, item, expected_version(request, entry.version))
    # Permute positions inside the caller's editable footprint: submitted
    # Markers take the sorted set of their own stored positions in submitted
    # sequence. Positions are unique per image by construction (dense
    # backfill, ``id`` on create, dense on archive import), so unsubmitted
    # rows — invisible or non-editable for this caller — are never written,
    # concurrent disjoint reorders can't clobber each other, and an Undo
    # replay restores the exact stored values.
    positions = sorted(
        items[entry.marker_id].image_sort_order for entry in body.items
    )
    if len(set(positions)) != len(positions):
        # Tied positions can't express the reorder — they can only exist
        # where a pre-0053 replica inserted a Marker mid-rolling-upgrade
        # (the column's server default is 0). Rebuild the slot list so
        # every submitted Marker — tied or not — gets a distinct slot:
        # each tied value yields one slot below and the rest above its
        # cluster, so omitted rows keep their display slots. The mints
        # derive only from the submitted footprint — no wider read — so
        # nothing about invisible Markers leaks through the response.
        counts: dict[int, int] = {}
        for position in positions:
            counts[position] = counts.get(position, 0) + 1
        used: set[int] = set()
        for index, slot in enumerate(sorted(
            slot
            for value, count in counts.items()
            for slot in (
                [value] if count == 1
                else [value - 1, *range(value + 1, value + count)]
            )
        )):
            while slot in used:
                slot += 1
            used.add(slot)
            positions[index] = slot
    for position, entry in zip(positions, body.items):
        items[entry.marker_id].image_sort_order = position
    await commit_write(db, user, "markers.image_reordered", image_id)
    return [await marker_projection(db, ctx, entry.marker_id) for entry in body.items]
