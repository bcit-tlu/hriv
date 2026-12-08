"""Read-only Boards API; visibility precedes search, paging and serialization."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import admin_access_opt_in, get_current_user
from ..authz import (
    can_attach_program_to_collection, can_change_board_scope,
    can_delete_board, can_edit_board, can_edit_marker, can_hide_board,
    can_transfer_board, is_board_owner,
)
from ..board_views import (
    BoardViewerContext, board_load_options, board_out, board_summary_out,
    get_visible_board, load_memberships, page_rows, read_response,
)
from ..database import get_db, settings
from ..board_writes import (
    board_projection, bump_board, cleanup_thumbnails, commit_write,
    delete_orphans, editable_board, enforce_cap, expected_version,
    lock_boards, lock_markers, owner_targets, prune_invalid_pointers,
    touch_markers,
)
from ..markers import require_markers_enabled
from ..models import Board, BoardMarker, Program, User, marker_favourites
from ..schemas import (
    BoardCreate, BoardMarkerAdd, BoardMarkersOrder, BoardOrderUpdate, BoardOut,
    BoardOwnersUpdate,
    BoardSummaryOut, BoardTransfer, BoardUpdate,
)
from .collections import _require_restricted_authority, _resolve_groups, _resolve_programs

router = APIRouter(
    prefix="/boards", tags=["boards"],
    dependencies=[Depends(require_markers_enabled)],
)

_SORTS = {
    "id", "name", "description", "visibility", "owner", "marker_count",
    "sort_order", "created_at", "updated_at",
}


@router.get("", response_model=list[BoardSummaryOut])
async def list_boards(
    request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    q: str | None = None,
    visibility: Annotated[list[Literal["private", "public", "restricted"]] | None, Query()] = None,
    # Filters follow the stored fields (epic #1975 §10): ``visibility``
    # selects the stored audience, ``hidden`` the stored flag.
    hidden: bool | None = None,
    owner_user_id: int | None = None,
    owner_program_id: int | None = None,
    orphaned: bool = False,
    sort: str = "updated_at", order: str | None = None, direction: str | None = None,
    limit: Annotated[int | None, Query(ge=1, le=100)] = None,
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=200)] = None,
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> list[BoardSummaryOut] | Response:
    # ``orphaned`` mirrors ``GET /api/collections``: Boards with no
    # user-owner rows and no program owner (admin-only filter).
    if orphaned and user.role != "admin":
        raise HTTPException(
            status_code=403, detail="Only admins may list orphaned Boards"
        )
    ctx = await BoardViewerContext.build(db, user, admin_access)
    stmt = select(Board).options(*board_load_options())
    if visibility:
        stmt = stmt.where(Board.visibility.in_(visibility))
    if hidden is not None:
        stmt = stmt.where(Board.hidden.is_(hidden))
    if owner_user_id is not None:
        stmt = stmt.where(Board.owners.any(User.id == owner_user_id))
    if owner_program_id is not None:
        stmt = stmt.where(Board.owner_program_id == owner_program_id)
    if orphaned:
        stmt = stmt.where(
            ~Board.owners.any(), Board.owner_program_id.is_(None)
        )
    boards = (await db.execute(stmt)).scalars().unique().all()
    visible_boards_list = [b for b in boards if ctx.can_view_board(b)]
    pointer_ids = {
        link.marker_id
        for b in visible_boards_list
        for link in b.marker_links
        if link.is_pointer
    }
    memberships = await load_memberships(db, pointer_ids) if pointer_ids else None
    rows = [board_summary_out(ctx, b, memberships) for b in visible_boards_list]
    needle = (q or "").strip().casefold()
    if needle:
        rows = [
            row for row in rows if any(
                needle in value.casefold()
                for value in (row.name, row.description or "", *(o.name for o in row.owners))
            )
        ]
    rows, total = page_rows(
        rows, sort=sort, allowed_sorts=_SORTS, order=order, direction=direction,
        limit=limit, page=page, page_size=page_size,
    )
    return read_response(request, response, user, rows, total=total)


@router.post("", response_model=BoardOut, status_code=201)
async def create_board(
    body: BoardCreate, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> BoardOut:
    owners = await owner_targets(db, [user.id])
    await enforce_cap(db, owners, set(), "board")
    # ``hidden`` is curatorial on every write path (mirrors collections):
    # supplying it at all needs hide authority, even a no-op value.
    if body.hidden is not None and not can_hide_board(user, None):
        raise HTTPException(
            status_code=403,
            detail="Only admins and instructors may hide Boards",
        )
    hidden = bool(body.hidden)
    # A Private item is never hidden (epic #1975 §4).
    if body.visibility == "private" and hidden:
        raise HTTPException(
            status_code=422,
            detail=(
                "A private Board cannot be hidden — supply the audience "
                "the hide keeps (e.g. visibility='public')"
            ),
        )
    programs, groups = [], []
    if body.visibility == "restricted":
        _require_restricted_authority(user)
        programs = await _resolve_programs(db, user, body.program_ids, set())
        groups = await _resolve_groups(db, user, body.group_ids, set())
        # Restricted needs a target (epic #1975 §6).
        if not programs and not groups:
            raise HTTPException(
                status_code=422,
                detail=(
                    "Restricted visibility requires at least one "
                    "program or group"
                ),
            )
    board = Board(
        name=body.name, description=body.description, visibility=body.visibility,
        hidden=hidden,
        owners=owners, programs=programs, groups=groups, created_by_user_id=user.id,
    )
    db.add(board)
    await db.flush()
    board_id = board.id
    await commit_write(db, user, "board.created", board_id)
    ctx = await BoardViewerContext.build(db, user, admin_access)
    result = await board_projection(db, ctx, board_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.put("/order", response_model=list[BoardOut])
async def reorder_boards(
    body: BoardOrderUpdate, request: Request,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> list[BoardOut]:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    locked = await lock_boards(db, (item.board_id for item in body.items))
    for position, item in enumerate(body.items):
        board = editable_board(ctx, locked, item.board_id)
        await bump_board(db, ctx, board, expected_version(request, item.version))
        board.sort_order = position
    await commit_write(db, user, "boards.reordered", user.id)
    return [await board_projection(db, ctx, item.board_id) for item in body.items]


@router.get("/{board_id}", response_model=BoardOut)
async def get_board(
    board_id: int, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> BoardOut | Response:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    board = await get_visible_board(db, ctx, board_id)
    memberships = await load_memberships(db, (link.marker_id for link in board.marker_links))
    return read_response(request, response, user, board_out(ctx, board, memberships))


@router.patch("/{board_id}", response_model=BoardOut)
async def update_board(
    board_id: int, body: BoardUpdate, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> BoardOut:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    boards = await lock_boards(db, [board_id])
    board = boards.get(board_id)
    if board is None or not ctx.can_view_board(board):
        raise HTTPException(404, "Board not found")
    fields = body.model_fields_set
    # Hide is curatorial (epic #1975 §4): a hidden-only PATCH needs hide
    # authority rather than edit authority — the same carve-out
    # collections have — keyed on whether the field was supplied so a
    # curator's repeat/no-op hide succeeds too.
    hidden_supplied = body.hidden is not None
    hidden_only = set(fields) <= {"hidden", "version"}
    if hidden_supplied and not can_hide_board(user, board):
        raise HTTPException(
            status_code=403,
            detail="Only admins and instructors may hide Boards",
        )
    scope_touched = any(value is not None for value in (body.visibility, body.program_ids, body.group_ids))
    if scope_touched:
        if not can_change_board_scope(user, board):
            raise HTTPException(403, "You may not change this Board's scope")
        # A curator's hide locks the level (epic #1975 §4): while the
        # Board is hidden, callers without hide authority can still edit
        # content but cannot touch scope fields.
        if board.hidden and not can_hide_board(user, board):
            raise HTTPException(
                status_code=403,
                detail=(
                    "This Board is hidden — only admins and "
                    "instructors may change its scope"
                ),
            )
    elif not can_edit_board(user, board) and not (
        hidden_supplied and hidden_only
    ):
        raise HTTPException(403, "You may not edit this Board")
    visibility = body.visibility or board.visibility
    hidden = body.hidden if body.hidden is not None else board.hidden
    # A Private item is never hidden (epic #1975 §4): hiding a private
    # Board must also supply the audience the hide keeps.
    if visibility == "private" and hidden:
        raise HTTPException(
            status_code=422,
            detail=(
                "A private Board cannot be hidden — supply the audience "
                "the hide keeps (e.g. visibility='public')"
            ),
        )
    # A Private item keeps at least one user owner (epic #1975 §3):
    # program ownership never grants Private access, so a program-only
    # Board going Private would strand it for everyone.
    if (
        settings.access_levels_enabled
        and visibility == "private"
        and not board.owners
    ):
        raise HTTPException(
            status_code=422,
            detail=(
                "A private Board must keep at least one user owner — "
                "a program transfer requires a non-Private level"
            ),
        )
    programs, groups = None, None
    if visibility == "restricted":
        if scope_touched:
            _require_restricted_authority(user)
        if body.program_ids is not None:
            programs = await _resolve_programs(db, user, body.program_ids, {p.id for p in board.programs})
        if body.group_ids is not None:
            groups = await _resolve_groups(db, user, body.group_ids, {g.id for g in board.groups})
        if scope_touched:
            # Restricted needs a target (epic #1975 §6): reject a scope
            # write that would leave both dimensions empty.
            effective_programs = programs if programs is not None else board.programs
            effective_groups = groups if groups is not None else board.groups
            if not effective_programs and not effective_groups:
                raise HTTPException(
                    status_code=422,
                    detail=(
                        "Restricted visibility requires at least one "
                        "program or group"
                    ),
                )
    else:
        if body.program_ids or body.group_ids:
            raise HTTPException(422, "program_ids/group_ids require restricted visibility")
        programs, groups = [], []
    if "cover_marker_id" in fields and body.cover_marker_id is not None:
        # The pinned cover must be a member the caller can actually view —
        # a cover the picker could not show would silently fall back to the
        # first member anyway, so naming one is a 422 (mirrors the
        # invisible-member rule on PATCH /collections).
        member_ids = {link.marker_id for link in board.marker_links}
        pointer_ids = {
            link.marker_id for link in board.marker_links if link.is_pointer
        }
        memberships = await load_memberships(db, pointer_ids) if pointer_ids else None
        visible_ids = {
            link.marker_id
            for link in board.marker_links
            if ctx.is_link_visible(link, memberships)
        }
        if body.cover_marker_id not in member_ids or body.cover_marker_id not in visible_ids:
            raise HTTPException(422, "cover_marker_id must reference a marker on this Board")
    await bump_board(db, ctx, board, expected_version(request, body.version))
    if body.name is not None:
        board.name = body.name
    if "description" in fields:
        board.description = body.description
    board.visibility = visibility
    board.hidden = hidden
    if programs is not None:
        board.programs = programs
    if groups is not None:
        board.groups = groups
    if "cover_marker_id" in fields:
        board.cover_marker_id = body.cover_marker_id
        board.cover_blank = False
    if "cover_blank" in fields:
        board.cover_blank = bool(body.cover_blank)
        if board.cover_blank:
            board.cover_marker_id = None
    await commit_write(db, user, "board.updated", board_id)
    result = await board_projection(db, ctx, board_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.delete("/{board_id}", status_code=204)
async def delete_board(
    board_id: int, request: Request,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> Response:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    locked = await lock_boards(db, [board_id])
    board = locked.get(board_id)
    if board is None or not ctx.can_view_board(board):
        raise HTTPException(404, "Board not found")
    if not can_delete_board(user, board):
        raise HTTPException(403, "You may not delete this Board")
    await bump_board(db, ctx, board, expected_version(request))
    items = await lock_markers(db, (link.marker_id for link in board.marker_links))
    await db.execute(delete(Board).where(Board.id == board_id).execution_options(synchronize_session=False))
    await touch_markers(db, (item.id for item in items))
    targets = await delete_orphans(db, items)
    await commit_write(db, user, "board.deleted", board_id)
    await cleanup_thumbnails(targets)
    return Response(status_code=204)


@router.put("/{board_id}/owners", response_model=BoardOut)
async def replace_board_owners(
    board_id: int, body: BoardOwnersUpdate, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> BoardOut:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    board = await get_visible_board(db, ctx, board_id)
    if not can_transfer_board(user, board):
        raise HTTPException(403, "You may not manage this Board's owners")
    owners = await owner_targets(db, body.user_ids)
    board = editable_board(ctx, await lock_boards(db, [board_id]), board_id)
    if not can_transfer_board(user, board):
        raise HTTPException(403, "You may not manage this Board's owners")
    if not owners and board.owner_program_id is None:
        raise HTTPException(422, "A Board must have at least one user owner or owning program")
    # A Private item keeps at least one user owner (epic #1975 §3) — the
    # program owner alone never grants Private access.
    if (
        settings.access_levels_enabled
        and board.visibility == "private"
        and not owners
    ):
        raise HTTPException(
            status_code=422,
            detail=(
                "A private Board must keep at least one user owner — "
                "a program transfer requires a non-Private level"
            ),
        )
    await enforce_cap(db, owners, {owner.id for owner in board.owners}, "board")
    pointer_links = [link for link in board.marker_links if link.is_pointer]
    locked_items = (
        {item.id: item for item in await lock_markers(db, (l.marker_id for l in pointer_links))}
        if pointer_links else {}
    )
    await bump_board(db, ctx, board, expected_version(request, body.version))
    board.owners = owners
    for link in pointer_links:
        if link.marker_id in locked_items:
            await prune_invalid_pointers(
                db, locked_items[link.marker_id], {board.id: board}, [link],
            )
    await commit_write(db, user, "board.owners_updated", board_id)
    result = await board_projection(db, ctx, board_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.post("/{board_id}/transfer", response_model=BoardOut)
async def transfer_board(
    board_id: int, body: BoardTransfer, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> BoardOut:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    board = editable_board(ctx, await lock_boards(db, [board_id]), board_id)
    if not can_transfer_board(user, board):
        raise HTTPException(403, "You may not transfer this Board")
    program = None
    if body.program_id is None:
        if not board.owners:
            raise HTTPException(422, "Cannot clear the program owner without user owners")
    else:
        # Transfer removes every user owner — a Private item keeps at
        # least one (epic #1975 §3), so a program transfer requires a
        # non-Private level.
        if settings.access_levels_enabled and board.visibility == "private":
            raise HTTPException(
                status_code=422,
                detail=(
                    "A private Board must keep at least one user owner — "
                    "a program transfer requires a non-Private level"
                ),
            )
        program = await db.get(Program, body.program_id)
        if program is None:
            raise HTTPException(422, "Invalid program ID")
        if not can_attach_program_to_collection(user, program.id):
            raise HTTPException(403, "You may only transfer to programs you belong to")
    pointer_links = (
        [link for link in board.marker_links if link.is_pointer]
        if program is not None else []
    )
    locked_items = (
        {item.id: item for item in await lock_markers(db, (l.marker_id for l in pointer_links))}
        if pointer_links else {}
    )
    await bump_board(db, ctx, board, expected_version(request, body.version))
    board.owner_program = program
    board.owner_program_id = body.program_id
    if program is not None:
        board.owners = []
        for link in pointer_links:
            if link.marker_id in locked_items:
                await prune_invalid_pointers(
                    db, locked_items[link.marker_id], {board.id: board}, [link],
                )
    await commit_write(db, user, "board.transferred", board_id)
    result = await board_projection(db, ctx, board_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.post("/{board_id}/markers", response_model=BoardOut)
async def add_board_marker(
    board_id: int, body: BoardMarkerAdd, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> BoardOut:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    board = editable_board(ctx, await lock_boards(db, [board_id]), board_id)
    items = await lock_markers(db, [body.marker_id])
    if not items:
        raise HTTPException(404, "Marker not found")
    item = items[0]
    links = (await load_memberships(db, [item.id])).get(item.id, [])
    if not ctx.can_view_marker(item, ctx.authoritative_boards(links)):
        raise HTTPException(404, "Marker not found")
    if any(link.board_id == board_id for link in links):
        raise HTTPException(422, "Marker is already on this Board")
    is_pointer = not can_edit_marker(user, item)
    if is_pointer:
        if not is_board_owner(user, board):
            raise HTTPException(
                422, "Saved pointers require a Board you user-own"
            )
        # Re-read the caller's favourite row AFTER acquiring both the Board
        # and Marker FOR UPDATE locks so a concurrent unstar cannot race
        # ahead and leave an unstarred pointer behind.
        still_favourited = bool(await db.scalar(
            select(marker_favourites.c.marker_id).where(
                marker_favourites.c.user_id == user.id,
                marker_favourites.c.marker_id == item.id,
            )
        ))
        if not still_favourited:
            raise HTTPException(
                422, "Only favourited Markers can be added to a Board"
            )
    await bump_board(db, ctx, board, expected_version(request, body.version))
    if not is_pointer:
        await touch_markers(db, [item.id])
    next_order = max((link.sort_order for link in board.marker_links), default=-1) + 1
    db.add(BoardMarker(
        board_id=board.id,
        marker_id=item.id,
        sort_order=next_order,
        is_pointer=is_pointer,
    ))
    await commit_write(db, user, "board.marker_added", board_id)
    result = await board_projection(db, ctx, board_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.put("/{board_id}/markers/order", response_model=BoardOut)
async def reorder_board_markers(
    board_id: int, body: BoardMarkersOrder, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> BoardOut:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    board = editable_board(ctx, await lock_boards(db, [board_id]), board_id)
    await bump_board(db, ctx, board, expected_version(request, body.version))
    pointer_ids = {link.marker_id for link in board.marker_links if link.is_pointer}
    memberships = await load_memberships(db, pointer_ids) if pointer_ids else None
    visible = {
        link.marker_id: link
        for link in board.marker_links
        if ctx.is_link_visible(link, memberships)
    }
    if {item.marker_id for item in body.items} != set(visible):
        raise HTTPException(422, "items must contain every visible Board member exactly once")
    await lock_markers(db, (link.marker_id for link in board.marker_links))
    await touch_markers(
        db,
        (link.marker_id for link in board.marker_links if not link.is_pointer),
    )
    for position, item in enumerate(body.items):
        visible[item.marker_id].sort_order = position
    hidden = [link for link in board.marker_links if link.marker_id not in visible]
    for position, link in enumerate(hidden, start=len(visible)):
        link.sort_order = position
    await commit_write(db, user, "board.markers_reordered", board_id)
    result = await board_projection(db, ctx, board_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result


@router.delete("/{board_id}/markers/{marker_id}", response_model=BoardOut)
async def remove_board_marker(
    board_id: int, marker_id: int, request: Request, response: Response,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
) -> BoardOut:
    ctx = await BoardViewerContext.build(db, user, admin_access)
    board = editable_board(ctx, await lock_boards(db, [board_id]), board_id)
    items = await lock_markers(db, [marker_id])
    if not items or not ctx.can_view_image(items[0].image):
        raise HTTPException(404, "Marker not found")
    links = (await load_memberships(db, [marker_id])).get(marker_id, [])
    link = next((link for link in links if link.board_id == board_id), None)
    if link is None:
        raise HTTPException(404, "Marker not found on this Board")
    if link.is_pointer and not ctx.can_view_marker(
        items[0], ctx.authoritative_boards(links),
    ):
        raise HTTPException(404, "Marker not found")
    authoritative_count = sum(1 for row in links if not row.is_pointer)
    if not link.is_pointer and authoritative_count <= 1:
        raise HTTPException(422, "A Marker must belong to at least one Board")
    await bump_board(db, ctx, board, expected_version(request))
    if not link.is_pointer:
        await touch_markers(db, [marker_id])
    await db.delete(link)
    # A pinned cover that is no longer a member reverts to the
    # first-member fallback.
    if board.cover_marker_id == marker_id:
        board.cover_marker_id = None
    await commit_write(db, user, "board.marker_removed", board_id)
    result = await board_projection(db, ctx, board_id)
    response.headers["ETag"] = f'"{result.version}"'
    return result
