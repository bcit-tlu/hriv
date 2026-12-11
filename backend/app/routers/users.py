import logging
import secrets
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import func, not_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import require_role, hash_password
from ..auth_events import AUTH_METHOD_LOCAL, AUTH_OUTCOME_SUCCESS, auth_event_fields
from ..authz import ADMIN_PROGRAM_NAME
from ..browse_state import bump_browse_revision
from ..board_memberships import bump_board_membership_versions
from ..board_views import load_memberships
from ..collection_homes import (
    apply_reassignment,
    collections_needing_reassign_for_users,
    reassign_required_detail,
    resolve_reassign_target,
)
from ..board_writes import (
    cleanup_thumbnails, delete_orphans, lock_boards, lock_markers,
    prune_invalid_pointers, thumbnail_target, touch_markers,
)
from ..database import get_db
from ..models import Board, BoardMarker, Collection, Image, Marker, Program, User
from ..password_tokens import issue_password_setup_token, validate_password_setup_token
from ..tile_order import bump_scopes, collection_scope_keys
from ..schemas import (
    UserCreate,
    UserUpdate,
    UserBulkUpdate,
    UserBulkRoleUpdate,
    UserBulkActiveUpdate,
    UserBulkDelete,
    UserOut,
    UserMiniOut,
    PasswordSetupLinkOut,
)
from ..serializers import user_to_mini_out, user_to_out

router = APIRouter(prefix="/users", tags=["users"])
logger = logging.getLogger(__name__)

_admin = require_role("admin")
# Staff get read-only user listings for the People tab; instructors get a
# scoped/minimal projection for group-management pickers.
_people_viewer = require_role("admin", "instructor", "staff")

VALID_ROLES = {"admin", "instructor", "staff", "student"}


async def _delete_sole_owned_collections(
    db: AsyncSession, departing_ids: set[int], reassign_target: User | None = None
) -> bool:
    """Apply the multi-owner user-deletion rule (#1531): a collection dies
    when every owner row belongs to a departing user AND it has no program
    owner; otherwise the departing users' owner rows cascade away with the
    ``collection_owners`` FK and the collection survives for its remaining
    owners. ``collections.user_id`` is creator-only audit (SET NULL), so it
    plays no part in this decision.

    Epic #2091 decision 21: a collection that holds images is never
    deleted or orphaned by this rule. When the departing users are its
    last eligible ownership the request must carry ``reassign_to_user_id``
    — ownership moves to the target in the same transaction and the
    collection survives. Without a target the whole delete is a 409
    (``reassign_required``) listing the affected collections. Link-only
    sole-owned collections are deleted as before.

    Runs *before* the user rows are deleted (the ``collection_owners`` FK
    cascade would otherwise erase the owner rows first and hide which
    collections were sole-owned). Returns True when any collection was
    affected — filed or unfiled, it dies, loses an owner row, gains the
    reassign target, or loses its creator audit link (``user_id`` SET NULL
    flips ``student_curated`` on a surviving collection), and each changes
    its list row / Browse tile, so the caller must invalidate the ETag
    (#1531, #1619).
    """
    if not departing_ids:
        return False
    stranded = await collections_needing_reassign_for_users(db, departing_ids)
    if stranded:
        if reassign_target is None:
            raise HTTPException(
                status_code=409, detail=reassign_required_detail(stranded)
            )
        await apply_reassignment(db, stranded, reassign_target)
    affected = (
        (
            await db.execute(
                select(Collection).where(
                    Collection.owners.any(User.id.in_(departing_ids))
                )
            )
        )
        .scalars()
        .unique()
        .all()
    )
    dying = [
        c
        for c in affected
        if c.owner_program_id is None
        and all(o.id in departing_ids for o in c.owners)
    ]
    if dying:
        affected_scope_keys = collection_scope_keys(c.category_id for c in dying)
        if affected_scope_keys:
            await bump_scopes(db, affected_scope_keys)
        for collection in dying:
            await db.delete(collection)
    # Creator-linked rows are not in ``affected`` (that set is owner-keyed)
    # but the SET NULL still changes what the list serializes.
    creator_linked = bool(
        (
            await db.execute(
                select(Collection.id)
                .where(Collection.user_id.in_(departing_ids))
                .limit(1)
            )
        )
        .scalars()
        .all()
    )
    return bool(affected) or creator_linked


async def _delete_sole_owned_markers_and_boards(
    db: AsyncSession, departing_ids: set[int]
) -> list[tuple[Image, int]]:
    if not departing_ids:
        return []
    await db.execute(
        select(User.id).where(User.id.in_(departing_ids)).order_by(User.id).with_for_update()
    )
    board_ids = set((await db.execute(
        select(Board.id).where(Board.owners.any(User.id.in_(departing_ids)))
    )).scalars().unique().all())
    owned_item_ids = set((await db.execute(
        select(Marker.id).where(Marker.owners.any(User.id.in_(departing_ids)))
    )).scalars().unique().all())
    candidate_ids = set((await db.execute(
        select(BoardMarker.marker_id).where(BoardMarker.board_id.in_(board_ids))
    )).scalars().unique().all())
    parent_ids = set((await db.execute(
        select(BoardMarker.board_id).where(BoardMarker.marker_id.in_(owned_item_ids | candidate_ids))
    )).scalars().unique().all())
    locked = await lock_boards(db, board_ids | parent_ids) if board_ids or parent_ids else {}
    dying = [
        board for board in locked.values()
        if board.id in board_ids and board.owner_program_id is None
        and all(owner.id in departing_ids for owner in board.owners)
    ]
    dying_ids = {board.id for board in dying}
    # Only surviving Boards that actually had a departing co-owner
    # (``board.id in board_ids``) can lose pointer backing here; scanning
    # unrelated Boards pulled into ``locked`` solely as ``parent_ids`` would
    # pull in third-party Markers whose own Boards were never locked.
    surviving_pointer_ids = {
        link.marker_id
        for board in locked.values()
        if board.id in board_ids and board.id not in dying_ids
        for link in board.marker_links
        if link.is_pointer
    }
    affected_ids = {link.marker_id for board in dying for link in board.marker_links}
    all_marker_ids = owned_item_ids | affected_ids | surviving_pointer_ids
    items = await lock_markers(db, all_marker_ids) if all_marker_ids else []
    links = await load_memberships(db, (item.id for item in items)) if items else {}
    if any(link.board_id not in locked for memberships in links.values() for link in memberships):
        raise HTTPException(409, "Board membership changed; retry user deletion")
    targets = []
    sole_owned = [
        item for item in items if item.id in owned_item_ids
        and all(owner.id in departing_ids for owner in item.owners)
    ]
    deleted_ids = {item.id for item in sole_owned}
    await bump_board_membership_versions(db, marker_ids=deleted_ids)
    for item in sole_owned:
        targets.append(thumbnail_target(item))
        await db.delete(item)
    for board in dying:
        await db.delete(board)
    for item in items:
        if item.id in deleted_ids or item.id not in surviving_pointer_ids:
            continue
        surviving_links = [
            link for link in links.get(item.id, [])
            if link.board_id not in dying_ids
        ]
        await prune_invalid_pointers(
            db, item, locked, surviving_links, excluded_user_ids=departing_ids,
        )
    await db.flush()
    await touch_markers(db, affected_ids - deleted_ids)
    targets.extend(await delete_orphans(db, [item for item in items if item.id in affected_ids - deleted_ids]))
    return targets


async def _set_user_programs(
    db: AsyncSession, user: User, program_ids: list[int],
) -> None:
    """Replace a user's program associations."""
    if program_ids:
        progs = (await db.execute(
            select(Program).where(Program.id.in_(program_ids))
        )).scalars().all()
        found_ids = {p.id for p in progs}
        missing = set(program_ids) - found_ids
        if missing:
            raise HTTPException(422, f"Invalid program IDs: {sorted(missing)}")
        user.programs = list(progs)
    else:
        user.programs = []


@router.get("/", response_model=list[UserOut | UserMiniOut])
async def list_users(
    _user: Annotated[User, Depends(_people_viewer)],
    db: AsyncSession = Depends(get_db),
    role: str | None = None,
    program_id: Annotated[list[int] | None, Query()] = None,
    q: str | None = None,
    page: Annotated[int | None, Query(ge=1)] = None,
    page_size: Annotated[int | None, Query(ge=1, le=200)] = None,
    response: Response = None,  # type: ignore[assignment]
):
    """List users, optionally filtered by ``role``, ``program_id`` and ``q``.

    The response shape is role-dependent. Admins and staff receive full
    ``UserOut`` objects (programs, metadata, last_access). Instructors receive
    a **minimal** projection — ``id, name, email, role`` plus the user's
    ``program_ids``/``program_names`` (so the membership picker can filter
    by program and render program chips); ``metadata_extra``/``last_access``
    remain hidden. Instructors only ever see students and other instructors,
    never admins or staff. Staff see all users — the People tab is their
    read-only view into the full directory.

    Filtering / pagination (applied for every role):

    * ``program_id`` — restrict to users who belong to **any** of the given
      programs (repeatable, e.g. ``?program_id=1&program_id=2`` → OR). Backs
      the multi-select program filter chips.
    * ``q`` — case-insensitive substring match on name or email.
    * ``page`` + ``page_size`` — server-side pagination. When supplied, the
      total number of matching users (before pagination) is returned in the
      ``X-Total-Count`` response header so the client can render page
      controls. Omitting them returns the full filtered list.
    """
    if role is not None and role not in VALID_ROLES:
        raise HTTPException(422, f"Invalid role: {role}")

    is_instructor = _user.role == "instructor"
    # Instructors may list students (to populate group membership) and other
    # instructors (for group co-ownership), but only with minimal fields and
    # never admin accounts. Admins see all users with full detail.
    conditions = []
    if is_instructor:
        allowed = {"student", "instructor"}
        if role is not None and role not in allowed:
            raise HTTPException(
                403, "Instructors may only list students and instructors",
            )
        conditions.append(
            User.role == role if role else User.role.in_(allowed)
        )
    elif role is not None:
        conditions.append(User.role == role)

    # Users associated with the special Admin program are hidden from
    # instructors. Staff get the same unrestricted view as admins (the
    # People tab is their read-only directory view).
    if _user.role == "instructor":
        conditions.append(
            not_(User.programs.any(Program.name == ADMIN_PROGRAM_NAME))
        )

    if program_id:
        conditions.append(User.programs.any(Program.id.in_(program_id)))
    if q and q.strip():
        like = f"%{q.strip()}%"
        conditions.append(or_(User.name.ilike(like), User.email.ilike(like)))

    # Total count (before pagination) for the X-Total-Count header.
    count_stmt = select(func.count()).select_from(User)
    for cond in conditions:
        count_stmt = count_stmt.where(cond)
    total = (await db.execute(count_stmt)).scalar_one()
    if response is not None:
        response.headers["X-Total-Count"] = str(total)

    stmt = select(User)
    for cond in conditions:
        stmt = stmt.where(cond)
    stmt = stmt.order_by(User.name)
    if page_size is not None:
        offset = (page - 1) * page_size if page is not None else 0
        stmt = stmt.limit(page_size).offset(offset)

    result = await db.execute(stmt)
    users = result.scalars().unique().all()
    if is_instructor:
        return [user_to_mini_out(u) for u in users]
    return [user_to_out(u) for u in users]


@router.post("/", response_model=UserOut, status_code=201)
async def create_user(
    body: UserCreate,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    if body.role not in VALID_ROLES:
        raise HTTPException(422, f"Invalid role: {body.role}")
    if body.must_change_password and body.password is None:
        raise HTTPException(422, "must_change_password requires a local password and no OIDC link")
    user = User(
        name=body.name,
        email=body.email.lower(),
        password_hash=hash_password(body.password) if body.password else None,
        must_change_password=body.must_change_password,
        role=body.role,
        active=body.active,
        metadata_=body.metadata_extra or {},
    )
    db.add(user)
    await db.flush()
    await db.refresh(user, ["programs"])
    await _set_user_programs(db, user, body.program_ids)
    await db.commit()
    await db.refresh(user, ["programs", "groups"])
    return user_to_out(user)


@router.patch("/bulk/program", response_model=list[UserOut])
async def bulk_update_program(
    body: UserBulkUpdate,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    """Bulk-update the program associations for multiple users."""
    stmt = select(User).where(User.id.in_(body.user_ids))
    result = await db.execute(stmt)
    users = result.scalars().unique().all()
    if len(users) != len(set(body.user_ids)):
        raise HTTPException(status_code=404, detail="One or more users not found")
    for user in users:
        await _set_user_programs(db, user, body.program_ids)
    await db.commit()
    # Reload to get updated programs
    stmt = select(User).where(User.id.in_(body.user_ids))
    result = await db.execute(stmt)
    users = result.scalars().unique().all()
    return [user_to_out(u) for u in users]


@router.patch("/bulk/role", response_model=list[UserOut])
async def bulk_update_role(
    body: UserBulkRoleUpdate,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    """Bulk-update the role for multiple users."""
    if body.role not in VALID_ROLES:
        raise HTTPException(status_code=422, detail=f"Invalid role: {body.role}")
    stmt = select(User).where(User.id.in_(body.user_ids))
    result = await db.execute(stmt)
    users = result.scalars().unique().all()
    if len(users) != len(set(body.user_ids)):
        raise HTTPException(status_code=404, detail="One or more users not found")
    # Epic #2091 decision 21: demoting a user out of admin/instructor ends
    # their eligibility to own a collection that holds images — when they
    # are its last eligible owner the request must reassign ownership in
    # the same transaction (409 ``reassign_required`` without a target).
    if body.role not in ("admin", "instructor"):
        demoted = {u.id for u in users if u.role in ("admin", "instructor")}
        reassign_target = None
        if body.reassign_to_user_id is not None:
            reassign_target = await resolve_reassign_target(
                db, body.reassign_to_user_id, demoted
            )
        stranded = await collections_needing_reassign_for_users(db, demoted)
        if stranded:
            if reassign_target is None:
                raise HTTPException(
                    status_code=409, detail=reassign_required_detail(stranded)
                )
            await apply_reassignment(db, stranded, reassign_target)
    elif body.reassign_to_user_id is not None:
        await resolve_reassign_target(db, body.reassign_to_user_id, set())
    # Role feeds ``student_curated`` and ``owners[].role`` on collection
    # payloads — a change must invalidate the list ETag like an owner
    # rename does (#1619).
    role_changed = any(u.role != body.role for u in users)
    for user in users:
        user.role = body.role
    if role_changed:
        await bump_browse_revision(db)
    await db.commit()
    stmt = select(User).where(User.id.in_(body.user_ids))
    result = await db.execute(stmt)
    users = result.scalars().unique().all()
    return [user_to_out(u) for u in users]


@router.patch("/bulk/active", response_model=list[UserOut])
async def bulk_update_active(
    body: UserBulkActiveUpdate,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    """Bulk-update the active status for multiple users."""
    if not body.active and _user.id in body.user_ids:
        raise HTTPException(status_code=400, detail="Cannot deactivate your own account")
    stmt = select(User).where(User.id.in_(body.user_ids))
    result = await db.execute(stmt)
    users = result.scalars().unique().all()
    if len(users) != len(set(body.user_ids)):
        raise HTTPException(status_code=404, detail="One or more users not found")
    reassign_target = None
    if body.reassign_to_user_id is not None:
        reassign_target = await resolve_reassign_target(
            db, body.reassign_to_user_id, set(body.user_ids) if not body.active else set()
        )
    reassigned = False
    if not body.active:
        # Epic #2091 decision 21: deactivating a user ends their ability to
        # manage collections they own — when they are the last eligible
        # owner of a collection that holds images the request must reassign
        # ownership in the same transaction (409 ``reassign_required``).
        deactivated = {u.id for u in users if u.active}
        stranded = await collections_needing_reassign_for_users(db, deactivated)
        if stranded:
            if reassign_target is None:
                raise HTTPException(
                    status_code=409, detail=reassign_required_detail(stranded)
                )
            await apply_reassignment(db, stranded, reassign_target)
            reassigned = True
    for user in users:
        user.active = body.active
    if reassigned:
        # The owner chip on Browse tiles changed even though `active` rows
        # alone would not invalidate the list.
        await bump_browse_revision(db)
    await db.commit()
    stmt = select(User).where(User.id.in_(body.user_ids))
    result = await db.execute(stmt)
    users = result.scalars().unique().all()
    return [user_to_out(u) for u in users]


@router.delete("/bulk", status_code=204)
async def bulk_delete_users(
    body: UserBulkDelete,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    """Bulk-delete multiple users.

    Epic #2091 decision 21: when any departing user is the last eligible
    owner of a collection that holds images, the request must carry
    ``reassign_to_user_id`` (one target for every affected collection);
    ownership moves in the same transaction. Missing target → the whole
    request is a 409 (``reassign_required``) listing those collections.
    """
    if _user.id in body.user_ids:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    stmt = select(User).where(User.id.in_(body.user_ids))
    result = await db.execute(stmt)
    users = result.scalars().unique().all()
    if len(users) != len(set(body.user_ids)):
        raise HTTPException(status_code=404, detail="One or more users not found")
    reassign_target = None
    if body.reassign_to_user_id is not None:
        reassign_target = await resolve_reassign_target(
            db, body.reassign_to_user_id, set(body.user_ids)
        )
    collections_affected = await _delete_sole_owned_collections(
        db, set(body.user_ids), reassign_target
    )
    thumbnail_targets = await _delete_sole_owned_markers_and_boards(db, set(body.user_ids))
    for user in users:
        await db.delete(user)
    if collections_affected:
        await bump_browse_revision(db)
    await db.commit()
    await cleanup_thumbnails(thumbnail_targets)


@router.get("/{user_id}", response_model=UserOut)
async def get_user(
    user_id: int,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    stmt = select(User).where(User.id == user_id)
    result = await db.execute(stmt)
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user_to_out(user)


@router.post("/{user_id}/password-setup-link", response_model=PasswordSetupLinkOut)
async def password_setup_link(
    user_id: int,
    admin: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
) -> PasswordSetupLinkOut:
    result = await db.execute(
        select(User)
        .where(User.id == user_id)
        .with_for_update(of=User)
        .execution_options(populate_existing=True)
    )
    user = result.scalar_one_or_none()
    if user is None:
        raise HTTPException(404, "User not found")
    if not user.active:
        raise HTTPException(403, "account_inactive")
    if user.oidc_subject is not None:
        raise HTTPException(422, "oidc_linked")
    if user.password_hash is not None:
        raise HTTPException(409, "password_already_set")
    nonce = secrets.token_urlsafe(16)
    token = issue_password_setup_token(user, nonce)
    expires_at = datetime.fromtimestamp(
        validate_password_setup_token(token)["exp"], timezone.utc
    )
    user.invite_nonce = nonce
    await db.commit()
    logger.info(
        "Password setup link minted",
        extra={
            "event": "auth.invite_minted",
            "admin_id": admin.id,
            **auth_event_fields(
                method=AUTH_METHOD_LOCAL, outcome=AUTH_OUTCOME_SUCCESS, user=user
            ),
        },
    )
    return PasswordSetupLinkOut(setup_token=token, expires_at=expires_at)


@router.patch("/{user_id}", response_model=UserOut)
async def update_user(
    user_id: int,
    body: UserUpdate,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    user = await db.get(User, user_id, with_for_update=True, populate_existing=True)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if body.active is False and _user.id == user_id:
        raise HTTPException(status_code=400, detail="Cannot deactivate your own account")
    if "active" in body.model_fields_set and body.active is None:
        raise HTTPException(status_code=422, detail="active must be true or false")
    update_data = body.model_dump(exclude_unset=True)
    if "role" in update_data and update_data["role"] not in VALID_ROLES:
        raise HTTPException(422, f"Invalid role: {update_data['role']}")
    reassign_to_user_id = update_data.pop("reassign_to_user_id", None)
    program_ids = update_data.pop("program_ids", None)
    if "metadata_extra" in update_data:
        update_data["metadata_"] = update_data.pop("metadata_extra")
    must_change_password = update_data.pop("must_change_password", None)
    if must_change_password is not None:
        update_data["must_change_password"] = must_change_password
    if "password" in update_data:
        pwd = update_data.pop("password")
        if pwd is not None:
            if user.oidc_subject is not None:
                raise HTTPException(422, "oidc_linked")
            update_data["password_hash"] = hash_password(pwd)
        else:
            update_data["password_hash"] = None
            update_data["invite_nonce"] = None
            if must_change_password is not True:
                update_data["must_change_password"] = False
    if update_data.get("must_change_password", user.must_change_password) and (
        user.oidc_subject is not None
        or update_data.get("password_hash", user.password_hash) is None
    ):
        raise HTTPException(422, "must_change_password requires a local password and no OIDC link")
    if "email" in update_data and update_data["email"] is not None:
        update_data["email"] = update_data["email"].lower()
    # The owner's name renders on filed collection tiles and their role
    # feeds ``student_curated`` + ``owners[].role`` — capture both before
    # setattr so the list/tree ETags can be invalidated (#1527, #1619).
    name_changed = "name" in update_data and update_data["name"] != user.name
    role_changed = update_data.get("role") is not None and update_data["role"] != user.role
    # Epic #2091 decision 21: this edit ends the user's ownership
    # eligibility when it demotes them out of admin/instructor or
    # deactivates them. When they are the last eligible owner of a
    # collection that holds images the request must reassign ownership in
    # the same transaction (409 ``reassign_required`` without a target).
    # A user already ineligible before the edit does not re-trigger the
    # guard — the operation did not strand the collection.
    reassign_target = None
    if reassign_to_user_id is not None:
        reassign_target = await resolve_reassign_target(
            db, reassign_to_user_id, {user_id}
        )
    demoted = (
        update_data.get("role") is not None
        and user.role in ("admin", "instructor")
        and update_data["role"] not in ("admin", "instructor")
    )
    deactivated = update_data.get("active") is False and user.active
    reassigned = False
    if demoted or deactivated:
        stranded = await collections_needing_reassign_for_users(db, {user_id})
        if stranded:
            if reassign_target is None:
                raise HTTPException(
                    status_code=409, detail=reassign_required_detail(stranded)
                )
            await apply_reassignment(db, stranded, reassign_target)
            reassigned = True
    for key, value in update_data.items():
        setattr(user, key, value)
    if program_ids is not None:
        await _set_user_programs(db, user, program_ids)
    if name_changed or role_changed or reassigned:
        await bump_browse_revision(db)
    await db.commit()
    await db.refresh(user)
    return user_to_out(user)


@router.delete("/{user_id}", status_code=204)
async def delete_user(
    user_id: int,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
    reassign_to_user_id: Annotated[int | None, Query()] = None,
):
    """Delete one user.

    Epic #2091 decision 21: when the user is the last eligible owner of a
    collection that holds images, ``reassign_to_user_id`` is required and
    ownership moves in the same transaction; without it the delete is a
    409 (``reassign_required``) listing the affected collections.
    """
    if _user.id == user_id:
        raise HTTPException(status_code=400, detail="Cannot delete your own account")
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    reassign_target = None
    if reassign_to_user_id is not None:
        reassign_target = await resolve_reassign_target(
            db, reassign_to_user_id, {user_id}
        )
    collections_affected = await _delete_sole_owned_collections(
        db, {user_id}, reassign_target
    )
    thumbnail_targets = await _delete_sole_owned_markers_and_boards(db, {user_id})
    await db.delete(user)
    if collections_affected:
        await bump_browse_revision(db)
    await db.commit()
    await cleanup_thumbnails(thumbnail_targets)
