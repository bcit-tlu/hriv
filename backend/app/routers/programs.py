from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..access_levels import demote_emptied_restricted
from ..auth import get_current_user, require_role
from ..browse_state import bump_browse_revision
from ..collection_homes import (
    apply_reassignment,
    collections_needing_reassign_for_program,
    reassign_required_detail,
    resolve_reassign_target,
)
from ..database import get_db
from ..models import Program, User
from ..schemas import ProgramCreate, ProgramUpdate, ProgramOut

router = APIRouter(prefix="/programs", tags=["programs"])

_any_authenticated = get_current_user
_admin = require_role("admin")


@router.get("/", response_model=list[ProgramOut])
async def list_programs(
    _user: Annotated[User, Depends(_any_authenticated)],
    db: AsyncSession = Depends(get_db),
):
    stmt = select(Program).order_by(Program.name)
    result = await db.execute(stmt)
    return result.scalars().all()


@router.get("/{program_id}", response_model=ProgramOut)
async def get_program(
    program_id: int,
    _user: Annotated[User, Depends(_any_authenticated)],
    db: AsyncSession = Depends(get_db),
):
    program = await db.get(Program, program_id)
    if not program:
        raise HTTPException(status_code=404, detail="Program not found")
    return program


@router.post("/", response_model=ProgramOut, status_code=201)
async def create_program(
    body: ProgramCreate,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    # Check for duplicate name
    existing = await db.execute(
        select(Program).where(Program.name == body.name)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=409, detail="Program name already exists")

    if body.oidc_group is not None:
        dup = await db.execute(
            select(Program).where(Program.oidc_group == body.oidc_group)
        )
        if dup.scalar_one_or_none():
            raise HTTPException(
                status_code=409, detail="OIDC group already mapped to another program",
            )

    program = Program(name=body.name, oidc_group=body.oidc_group)
    db.add(program)
    await db.commit()
    await db.refresh(program)
    return program


@router.patch("/{program_id}", response_model=ProgramOut)
async def update_program(
    program_id: int,
    body: ProgramUpdate,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
):
    program = await db.get(Program, program_id)
    if not program:
        raise HTTPException(status_code=404, detail="Program not found")
    update_data = body.model_dump(exclude_unset=True)
    if "name" in update_data:
        # Check for duplicate name
        existing = await db.execute(
            select(Program).where(
                Program.name == update_data["name"],
                Program.id != program_id,
            )
        )
        if existing.scalar_one_or_none():
            raise HTTPException(status_code=409, detail="Program name already exists")
    if "oidc_group" in update_data and update_data["oidc_group"] is not None:
        dup = await db.execute(
            select(Program).where(
                Program.oidc_group == update_data["oidc_group"],
                Program.id != program_id,
            )
        )
        if dup.scalar_one_or_none():
            raise HTTPException(
                status_code=409, detail="OIDC group already mapped to another program",
            )
    # A program's name renders as the owner on its filed collections'
    # Browse tiles — invalidate the tree ETag when it changes (#1527).
    name_changed = "name" in update_data and update_data["name"] != program.name
    for key, value in update_data.items():
        setattr(program, key, value)
    if name_changed:
        await bump_browse_revision(db)
    await db.commit()
    await db.refresh(program)
    return program


@router.delete("/{program_id}", status_code=204)
async def delete_program(
    program_id: int,
    _user: Annotated[User, Depends(_admin)],
    db: AsyncSession = Depends(get_db),
    reassign_to_user_id: Annotated[int | None, Query()] = None,
):
    """Delete one program.

    Epic #2091 decision 21: ``owner_program_id`` SET NULLs on delete, so a
    collection the program solely owns would become ownerless. When such a
    collection holds images and has no active admin/instructor user owner,
    ``reassign_to_user_id`` is required and ownership moves to that user in
    the same transaction; without it the delete is a 409
    (``reassign_required``) listing the affected collections. Link-only
    collections are orphaned as before.
    """
    program = await db.get(Program, program_id)
    if not program:
        raise HTTPException(status_code=404, detail="Program not found")
    reassign_target = None
    if reassign_to_user_id is not None:
        reassign_target = await resolve_reassign_target(
            db, reassign_to_user_id, set()
        )
    stranded = await collections_needing_reassign_for_program(db, program_id)
    if stranded:
        if reassign_target is None:
            raise HTTPException(
                status_code=409, detail=reassign_required_detail(stranded)
            )
        await apply_reassignment(db, stranded, reassign_target)
    # Restricted needs a target (epic #1975 §6): a Restricted collection
    # or Board whose whole scope this delete would cascade away demotes
    # to Hidden rather than silently going visible to every student.
    await demote_emptied_restricted(db, program_id=program.id)
    await db.delete(program)
    await bump_browse_revision(db)
    await db.commit()
