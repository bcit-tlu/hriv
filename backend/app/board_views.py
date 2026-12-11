"""Batch-loaded Board/Marker visibility and response projections."""

from collections import defaultdict
from collections.abc import Callable, Iterable
from datetime import datetime
import hashlib
import json
import time
from typing import TypeVar
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from fastapi import HTTPException, Request, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import lazyload, selectinload

from .auth import auth_settings
from .authz import (
    can_change_board_scope, can_delete_board, can_delete_marker,
    can_edit_board, can_edit_marker, can_hide_board, can_transfer_board,
    can_view_board, is_board_owner, is_marker_owner,
)
from .access_levels import ACCESS_LEVEL_SORT_ORDER, access_level
from .collection_views import _owners_out
from .database import settings
from .models import Board, BoardMarker, Image, Marker, User, marker_favourites
from .schemas import (
    BoardOut, BoardPermissionsOut,
    BoardSummaryOut, CollectionOwnerOut, MarkerOut, MarkerPermissionsOut,
)
from .tile_tokens import append_marker_thumb_token, append_thumb_token
from .visibility import (
    get_student_excluded_category_ids,
    get_student_visible_home_collection_ids,
    image_is_live,
    image_row_visible_to_student,
)


class BoardViewerContext:
    def __init__(
        self,
        user: User,
        excluded_category_ids: set[int] | None,
        admin_access: bool = False,
        favourite_marker_ids: set[int] | None = None,
        visible_home_collection_ids: set[int] | None = None,
    ) -> None:
        self.user = user
        self.program_ids = {p.id for p in user.programs}
        self.group_ids = {g.id for g in user.groups}
        self.excluded_category_ids = excluded_category_ids
        # The explicit admin view-all opt-in (#1984): admits Private items
        # on this request only — already role/flag-authorized upstream.
        self.admin_access = admin_access
        self.favourite_marker_ids: set[int] = (
            set(favourite_marker_ids) if favourite_marker_ids is not None else set()
        )
        # Collection homes (epic #2091): the collections that admit this
        # student as an image home; ``None`` for non-students (no filtering).
        self.visible_home_collection_ids = visible_home_collection_ids

    @classmethod
    async def build(
        cls, db: AsyncSession, user: User, admin_access: bool = False
    ) -> "BoardViewerContext":
        excluded = None
        visible_homes: set[int] | None = None
        if user.role == "student":
            program_ids = {p.id for p in user.programs}
            group_ids = {g.id for g in user.groups}
            excluded = await get_student_excluded_category_ids(
                db, program_ids, group_ids,
            )
            visible_homes = await get_student_visible_home_collection_ids(
                db, user, program_ids, group_ids, excluded
            )
        favourites: set[int] = set()
        if isinstance(db, AsyncSession) and getattr(user, "id", None) is not None:
            favourites = set((await db.execute(
                select(marker_favourites.c.marker_id).where(
                    marker_favourites.c.user_id == user.id
                )
            )).scalars())
        return cls(user, excluded, admin_access, favourites, visible_homes)

    def can_view_board(self, board: Board) -> bool:
        # A hidden Board drops out for students who do not own it —
        # mirrors ``_ViewerContext.can_view`` for collections (epic
        # #1975). ``excluded_category_ids`` is None for non-students.
        if (
            board.hidden
            and self.excluded_category_ids is not None
            and not is_board_owner(self.user, board)
        ):
            return False
        return can_view_board(
            self.user, board, self.program_ids, self.group_ids, self.admin_access
        )

    def can_view_image(self, image: Image) -> bool:
        # Binned images (``deleted_at`` set) are invisible to every role —
        # Markers on them drop out of Boards, counts and covers. Students
        # then pass the shared home rule (``visibility``
        # ``image_row_visible_to_student``): active, and the image's home
        # — category, collection, or Browse root — must admit them.
        if not image_is_live(image):
            return False
        if self.excluded_category_ids is None:
            return True
        return image_row_visible_to_student(
            image,
            self.excluded_category_ids,
            self.visible_home_collection_ids or set(),
        )

    def visible_boards(self, links: Iterable[BoardMarker]) -> list[Board]:
        return sorted(
            (link.board for link in links if self.can_view_board(link.board)),
            key=lambda board: board.id,
        )

    def authoritative_boards(self, links: Iterable[BoardMarker]) -> list[Board]:
        return self.visible_boards(
            link for link in links if not getattr(link, "is_pointer", False)
        )

    def pointer_boards(self, links: Iterable[BoardMarker]) -> list[Board]:
        return self.visible_boards(
            link for link in links if getattr(link, "is_pointer", False)
        )

    def is_link_visible(
        self,
        link: BoardMarker,
        memberships: dict[int, list[BoardMarker]] | None = None,
    ) -> bool:
        if not self.can_view_image(link.marker.image):
            return False
        if not getattr(link, "is_pointer", False):
            return True
        if memberships is None:
            return False
        return self.can_view_marker(
            link.marker,
            self.authoritative_boards(memberships.get(link.marker_id, [])),
        )

    def can_view_marker(self, marker: Marker, boards: list[Board]) -> bool:
        if not self.can_view_image(marker.image):
            return False
        if settings.access_levels_enabled:
            # Epic #1975 §7: a Marker is visible through ownership or at
            # least one caller-visible Board — for every role. A Marker
            # reachable only via another user's Private Board is 404 for
            # admins too; the admin view-all path is a later epic issue.
            return is_marker_owner(self.user, marker) or bool(boards)
        return (
            self.user.role != "student"
            or is_marker_owner(self.user, marker)
            or bool(boards)
        )

    def source(self, marker: Marker, boards: list[Board]) -> str | None:
        if is_marker_owner(self.user, marker):
            return "mine"
        # A Hidden Board contributes nothing to the drawer (epic #1975 §8):
        # curators can still *view* it, so ``boards`` may contain one, but
        # it supplies neither an instructor nor a public source.
        contributing = [
            b for b in boards
            if access_level(b.visibility, b.hidden) != "hidden"
        ]
        if any(
            b.owner_program_id is not None
            or any(o.role in ("admin", "instructor") for o in b.owners)
            for b in contributing
        ):
            return "instructor"
        if any(access_level(b.visibility, b.hidden) == "public" for b in contributing):
            return "public"
        return None


def board_load_options() -> tuple:
    return (
        lazyload("*"),
        selectinload(Board.owners),
        selectinload(Board.owner_program),
        selectinload(Board.programs),
        selectinload(Board.groups),
        selectinload(Board.marker_links).selectinload(BoardMarker.marker)
        .selectinload(Marker.image).selectinload(Image.category),
        selectinload(Board.marker_links).selectinload(BoardMarker.marker)
        .selectinload(Marker.owners),
    )


def marker_load_options() -> tuple:
    return (
        lazyload("*"), selectinload(Marker.image).selectinload(Image.category),
        selectinload(Marker.owners),
    )


async def load_memberships(
    db: AsyncSession, marker_ids: Iterable[int],
) -> dict[int, list[BoardMarker]]:
    ids = set(marker_ids)
    memberships: dict[int, list[BoardMarker]] = defaultdict(list)
    if not ids:
        return memberships
    stmt = select(BoardMarker).where(BoardMarker.marker_id.in_(ids)).options(
        lazyload("*"),
        selectinload(BoardMarker.board).options(
            lazyload("*"), selectinload(Board.owners),
            selectinload(Board.programs), selectinload(Board.groups),
        ),
    )
    for link in (await db.execute(stmt)).scalars().unique():
        memberships[link.marker_id].append(link)
    return memberships


async def get_visible_board(
    db: AsyncSession, ctx: BoardViewerContext, board_id: int,
) -> Board:
    board = (await db.execute(
        select(Board).where(Board.id == board_id).options(*board_load_options())
    )).scalars().unique().one_or_none()
    if board is None or not ctx.can_view_board(board):
        raise HTTPException(status_code=404, detail="Board not found")
    return board


def marker_thumb(marker: Marker) -> str | None:
    if marker.thumb:
        return append_marker_thumb_token(marker.thumb)
    return append_thumb_token(marker.image.thumb) if marker.image.thumb else None


def marker_out(
    ctx: BoardViewerContext,
    marker: Marker,
    boards: list[Board],
    *,
    pointer_boards: list[Board] | None = None,
) -> MarkerOut:
    return MarkerOut(
        id=marker.id, image_id=marker.image_id, title=marker.title,
        category_name=(
            marker.image.category.label
            if ctx.can_view_image(marker.image) and marker.image.category else None
        ),
        description=marker.description, x=marker.x, y=marker.y,
        zoom=marker.zoom, rotation=marker.rotation, thumb=marker_thumb(marker),
        favourite=marker.id in ctx.favourite_marker_ids, sort_order=marker.sort_order,
        image_sort_order=marker.image_sort_order,
        version=marker.version,
        owners=[
            CollectionOwnerOut(user_id=o.id, name=o.name, role=o.role)
            for o in sorted(marker.owners, key=lambda o: (o.name.casefold(), o.id))
        ],
        board_ids=[b.id for b in boards],
        pointer_board_ids=[b.id for b in (pointer_boards or [])],
        source=ctx.source(marker, boards),
        permissions=MarkerPermissionsOut(
            can_edit=can_edit_marker(ctx.user, marker),
            can_delete=can_delete_marker(ctx.user, marker),
        ),
        created_at=marker.created_at, updated_at=marker.updated_at,
    )


def board_summary_out(
    ctx: BoardViewerContext,
    board: Board,
    memberships: dict[int, list[BoardMarker]] | None = None,
) -> BoardSummaryOut:
    visible = sorted(
        (
            link for link in board.marker_links
            if ctx.is_link_visible(link, memberships)
        ),
        key=lambda link: (link.sort_order, link.marker_id),
    )
    pinned = (
        next((link for link in visible if link.marker_id == board.cover_marker_id), None)
        if board.cover_marker_id is not None
        else None
    )
    cover_link = pinned or (visible[0] if visible else None)
    return BoardSummaryOut(
        id=board.id, name=board.name, description=board.description,
        visibility=board.visibility, hidden=board.hidden,
        access_level=access_level(board.visibility, board.hidden),
        owners=_owners_out(board),
        owner_program_id=board.owner_program_id,
        program_ids=sorted(p.id for p in board.programs),
        group_ids=sorted(g.id for g in board.groups),
        marker_count=len(visible),
        cover_thumb=(
            None if board.cover_blank else marker_thumb(cover_link.marker) if cover_link else None
        ),
        cover_marker_id=pinned.marker_id if pinned else None,
        cover_blank=board.cover_blank,
        sort_order=board.sort_order, version=board.version,
        permissions=BoardPermissionsOut(
            can_edit=can_edit_board(ctx.user, board),
            # The hidden level-lock (epic #1975 §4) enforced in
            # ``update_board`` must be reported here too, or clients send
            # the scope fields a hidden Board would 403 on.
            can_change_scope=can_change_board_scope(ctx.user, board) and not (
                board.hidden and not can_hide_board(ctx.user, board)
            ),
            can_delete=can_delete_board(ctx.user, board),
            can_transfer=can_transfer_board(ctx.user, board),
            can_hide=can_hide_board(ctx.user, board),
        ),
        created_at=board.created_at, updated_at=board.updated_at,
    )


def board_out(
    ctx: BoardViewerContext, board: Board,
    memberships: dict[int, list[BoardMarker]],
) -> BoardOut:
    members = []
    for link in sorted(board.marker_links, key=lambda link: (link.sort_order, link.marker_id)):
        item_links = memberships.get(link.marker_id, [])
        auth_boards = ctx.authoritative_boards(item_links)
        if ctx.can_view_marker(link.marker, auth_boards):
            fields = marker_out(
                ctx,
                link.marker,
                auth_boards,
                pointer_boards=ctx.pointer_boards(item_links),
            ).model_dump()
            fields["sort_order"] = link.sort_order
            members.append(MarkerOut(**fields))
    return BoardOut(
        **board_summary_out(ctx, board, memberships).model_dump(),
        markers=members,
    )


SortValue = str | int | bool | datetime | None
Row = TypeVar("Row", BoardSummaryOut, MarkerOut)

_BOARD_SORT_ACCESSORS: dict[str, Callable[[BoardSummaryOut], SortValue]] = {
    "id": lambda row: row.id,
    "name": lambda row: row.name,
    "description": lambda row: row.description,
    # ``sort=visibility`` follows the derived access-level ladder
    # (epic #1975 §10): Private, Hidden, Restricted, Public.
    "visibility": lambda row: ACCESS_LEVEL_SORT_ORDER[row.access_level],
    "owner": lambda row: ", ".join(owner.name for owner in row.owners),
    "marker_count": lambda row: row.marker_count,
    "sort_order": lambda row: row.sort_order,
    "created_at": lambda row: row.created_at,
    "updated_at": lambda row: row.updated_at,
}
_MARKER_SORT_ACCESSORS: dict[str, Callable[[MarkerOut], SortValue]] = {
    "id": lambda row: row.id,
    "title": lambda row: row.title,
    "description": lambda row: row.description,
    "image_id": lambda row: row.image_id,
    "favourite": lambda row: row.favourite,
    "sort_order": lambda row: row.sort_order,
    "created_at": lambda row: row.created_at,
    "updated_at": lambda row: row.updated_at,
}


def page_rows(
    rows: list[Row], *, sort: str, allowed_sorts: set[str], order: str | None,
    direction: str | None, limit: int | None, page: int | None,
    page_size: int | None,
) -> tuple[list[Row], int]:
    if sort not in allowed_sorts:
        raise HTTPException(status_code=422, detail=f"sort must be one of {', '.join(sorted(allowed_sorts))}")
    if any(value not in (None, "asc", "desc") for value in (order, direction)):
        raise HTTPException(status_code=422, detail="order/direction must be asc or desc")
    if order is not None and direction is not None and order != direction:
        raise HTTPException(status_code=422, detail="order and direction disagree")
    if page is not None and page_size is None:
        raise HTTPException(status_code=422, detail="page requires page_size")
    if limit is not None and (page is not None or page_size is not None):
        raise HTTPException(status_code=422, detail="limit cannot be combined with page/page_size")
    descending = (order or direction or (
        "desc" if sort in ("id", "created_at", "updated_at", "marker_count") else "asc"
    )) == "desc"

    def key(row: BoardSummaryOut | MarkerOut) -> tuple[SortValue, int]:
        if isinstance(row, BoardSummaryOut):
            value = _BOARD_SORT_ACCESSORS[sort](row)
        else:
            value = _MARKER_SORT_ACCESSORS[sort](row)
        if value is None:
            value = ""
        if isinstance(value, str):
            value = value.casefold()
        return value, row.id

    rows = sorted(rows, key=key, reverse=descending)
    total = len(rows)
    if page_size is not None:
        start = ((page or 1) - 1) * page_size
        rows = rows[start:start + page_size]
    elif limit is not None:
        rows = rows[:limit]
    return rows, total


type JSONValue = str | int | float | bool | None | list[JSONValue] | dict[str, JSONValue]


def read_response(
    request: Request, response: Response, user: User,
    payload: BaseModel | list[BaseModel], *, total: int | None = None,
) -> BaseModel | list[BaseModel] | Response:
    """Content ETags include filtered memberships and a thumbnail-token TTL epoch."""
    def stable(value: JSONValue, key: str = "") -> JSONValue:
        if isinstance(value, list):
            return [stable(item) for item in value]
        if isinstance(value, dict):
            return {k: stable(v, k) for k, v in value.items()}
        if key in ("thumb", "cover_thumb") and isinstance(value, str):
            scheme, netloc, path, query, fragment = urlsplit(value)
            query = urlencode([(k, v) for k, v in parse_qsl(query) if k != "tile_token"])
            return urlunsplit((scheme, netloc, path, query, fragment))
        return value

    body = (
        [item.model_dump(mode="json") for item in payload]
        if isinstance(payload, list) else payload.model_dump(mode="json")
    )
    fingerprint = {
        "body": stable(body), "total": total,
        "viewer": [user.id, user.role, sorted(p.id for p in user.programs), sorted(g.id for g in user.groups)],
        "path": request.url.path,
        "query": sorted(request.query_params.multi_items()),
        "epoch": int(time.time() // max(1, auth_settings.tile_token_ttl_minutes * 60)),
    }
    digest = hashlib.sha256(json.dumps(fingerprint, sort_keys=True).encode()).hexdigest()
    etag = f'W/"markers-{digest}"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if total is not None:
        headers["X-Total-Count"] = str(total)
    response.headers.update(headers)
    if any(
        candidate.strip() == "*"
        or candidate.strip().removeprefix("W/") == etag.removeprefix("W/")
        for candidate in request.headers.get("if-none-match", "").split(",")
    ):
        return Response(status_code=304, headers=headers)
    return payload
