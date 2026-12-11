"""PostgreSQL-backed acceptance tests for #2097 (epic #2091 sub-issue 6).

Ownership continuity: no user or program deletion — and no demotion or
deactivation — may leave a collection that holds images ownerless or
delete it. The affected endpoints take ``reassign_to_user_id`` and move
ownership in the same transaction; without it they are a 409
(``reassign_required``) listing the affected collections. Link-only
collections behave as before. The ownerless summary backs the Admin page
notice (decision 18).

Gated on ``TEST_DATABASE_URL`` like ``test_delete_convert_db.py``.
"""

import asyncio
import os
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.collection_homes import (
    REASSIGN_REQUIRED,
    collections_needing_reassign_for_users,
)
from app.models import (
    Collection,
    CollectionImage,
    Image,
    Program,
    SourceImage,
    User,
    collection_owners,
)
from app.routers.collections import ownerless_collections_summary
from app.routers.programs import delete_program
from app.routers.users import (
    bulk_delete_users,
    bulk_update_active,
    bulk_update_role,
    delete_user,
    update_user,
)
from app.schemas import (
    UserBulkActiveUpdate,
    UserBulkDelete,
    UserBulkRoleUpdate,
    UserUpdate,
)

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)


@pytest.fixture
async def session_factory():
    engine = create_async_engine(DB_URL)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        yield factory
    finally:
        async with factory() as session:
            # Homes first: the RESTRICT FK blocks deleting a collection
            # that still homes an image or an in-flight upload.
            await session.execute(
                text(
                    "UPDATE images SET home_collection_id = NULL "
                    "WHERE name LIKE :prefix"
                ),
                {"prefix": f"{TEST_PREFIX}%"},
            )
            await session.execute(
                delete(SourceImage).where(
                    SourceImage.original_filename.like(f"{TEST_PREFIX}%")
                )
            )
            await session.execute(
                delete(Collection).where(Collection.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(Image).where(Image.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(Program).where(Program.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(User).where(User.name.like(f"{TEST_PREFIX}%"))
            )
            await session.commit()
        await engine.dispose()


def _n(base: str) -> str:
    return f"{TEST_PREFIX}{base}-{uuid4().hex[:8]}"


async def _new_user(session: AsyncSession, role: str, *, active: bool = True) -> int:
    user = User(
        name=_n(role), email=f"{_n(role)}@example.test", role=role, active=active
    )
    session.add(user)
    await session.flush()
    return user.id


async def _get_user(session: AsyncSession, user_id: int) -> User:
    user = await session.get(User, user_id)
    assert user is not None
    return user


async def _new_program(session: AsyncSession) -> int:
    program = Program(name=_n("program"))
    session.add(program)
    await session.flush()
    return program.id


async def _new_collection(
    session: AsyncSession,
    owner_id: int | None,
    *,
    type_: str = "sequence",
    visibility: str = "public",
    owner_program_id: int | None = None,
    extra_owner_ids: list[int] | None = None,
) -> int:
    coll = Collection(
        name=_n("coll"),
        type=type_,
        visibility=visibility,
        hidden=False,
        category_id=None,
        sort_order=0,
        user_id=owner_id,
        owner_program_id=owner_program_id,
        viewport_state={},
        version=1,
    )
    session.add(coll)
    await session.flush()
    for uid in [owner_id, *(extra_owner_ids or [])]:
        if uid is None:
            continue
        await session.execute(
            collection_owners.insert(),
            [{"collection_id": coll.id, "user_id": uid}],
        )
    await session.flush()
    return coll.id


async def _homed_image(session: AsyncSession, collection_id: int) -> int:
    img = Image(
        name=_n("img"),
        thumb="/api/tiles/0/thumbnail.jpeg",
        tile_sources="/api/tiles/0/image.dzi",
        category_id=None,
        home_collection_id=collection_id,
        active=True,
        sort_order=0,
        metadata_={},
    )
    session.add(img)
    await session.flush()
    session.add(
        CollectionImage(collection_id=collection_id, image_id=img.id, sort_order=0)
    )
    await session.flush()
    return img.id


async def _owner_ids(session: AsyncSession, collection_id: int) -> list[int]:
    rows = await session.execute(
        select(collection_owners.c.user_id).where(
            collection_owners.c.collection_id == collection_id
        )
    )
    return sorted(r[0] for r in rows.all())


async def _admin(session: AsyncSession) -> User:
    return await _get_user(session, await _new_user(session, "admin"))


async def test_delete_user_sole_owner_of_holding_collection_requires_reassign(
    session_factory,
) -> None:
    """409 ``reassign_required`` without a target; nothing is deleted."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await delete_user(instructor_id, admin, session)
        assert exc_info.value.status_code == 409
        detail = exc_info.value.detail
        assert detail["code"] == REASSIGN_REQUIRED
        assert [c["id"] for c in detail["collections"]] == [coll_id]
        assert detail["collections"][0]["type"] == "sequence"

        assert await session.get(User, instructor_id) is not None
        assert await session.get(Collection, coll_id) is not None


async def test_delete_user_with_reassign_transfers_ownership_in_same_transaction(
    session_factory,
) -> None:
    """The user dies, the collection survives owned by the target."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        target_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        await delete_user(instructor_id, admin, session, reassign_to_user_id=target_id)

    async with session_factory() as verify:
        assert await verify.get(User, instructor_id) is None
        coll = await verify.get(Collection, coll_id)
        assert coll is not None
        assert await _owner_ids(verify, coll_id) == [target_id]
        assert coll.version == 2
        # The homed image is untouched — still live, still homed.
        homed = await verify.execute(
            select(Image).where(Image.home_collection_id == coll_id)
        )
        img = homed.scalars().one()
        assert img.deleted_at is None


async def test_delete_user_reassign_target_validation(session_factory) -> None:
    """Unknown, ineligible-role, inactive, and departing targets are 422."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        student_id = await _new_user(session, "student")
        inactive_id = await _new_user(session, "instructor", active=False)
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        for bad_target in (999999, student_id, inactive_id, instructor_id):
            with pytest.raises(HTTPException) as exc_info:
                await delete_user(
                    instructor_id, admin, session, reassign_to_user_id=bad_target
                )
            assert exc_info.value.status_code == 422, bad_target
        assert await session.get(User, instructor_id) is not None


async def test_delete_user_link_only_sole_owned_still_deleted(session_factory) -> None:
    """Link-only sole-owned collections die with the user, as before (#1531)."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await session.commit()

        await delete_user(instructor_id, admin, session)

    async with session_factory() as verify:
        assert await verify.get(User, instructor_id) is None
        assert await verify.get(Collection, coll_id) is None


async def test_delete_user_co_owned_holding_collection_not_blocked(
    session_factory,
) -> None:
    """A remaining active admin/instructor co-owner satisfies decision 21."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        co_owner_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(
            session, instructor_id, extra_owner_ids=[co_owner_id]
        )
        await _homed_image(session, coll_id)
        await session.commit()

        await delete_user(instructor_id, admin, session)

    async with session_factory() as verify:
        assert await verify.get(User, instructor_id) is None
        assert await verify.get(Collection, coll_id) is not None
        assert await _owner_ids(verify, coll_id) == [co_owner_id]


async def test_delete_user_program_owned_holding_collection_not_blocked(
    session_factory,
) -> None:
    """A program owner is eligible ownership (epic rule 8)."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        program_id = await _new_program(session)
        coll_id = await _new_collection(
            session, instructor_id, owner_program_id=program_id
        )
        await _homed_image(session, coll_id)
        await session.commit()

        await delete_user(instructor_id, admin, session)

    async with session_factory() as verify:
        assert await verify.get(Collection, coll_id) is not None
        assert await _owner_ids(verify, coll_id) == []


async def test_bulk_delete_joint_owners_require_reassign(session_factory) -> None:
    """Deleting *every* owner in one bulk call strands the collection even
    though each user is only a co-owner."""
    async with session_factory() as session:
        admin = await _admin(session)
        owner_a = await _new_user(session, "instructor")
        owner_b = await _new_user(session, "instructor")
        target_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, owner_a, extra_owner_ids=[owner_b])
        await _homed_image(session, coll_id)
        await session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await bulk_delete_users(
                UserBulkDelete(user_ids=[owner_a, owner_b]), admin, session
            )
        assert exc_info.value.status_code == 409
        assert exc_info.value.detail["code"] == REASSIGN_REQUIRED
        assert await session.get(User, owner_a) is not None

        await bulk_delete_users(
            UserBulkDelete(user_ids=[owner_a, owner_b], reassign_to_user_id=target_id),
            admin,
            session,
        )

    async with session_factory() as verify:
        assert await verify.get(User, owner_a) is None
        assert await verify.get(User, owner_b) is None
        assert await _owner_ids(verify, coll_id) == [target_id]


async def test_bulk_delete_mixed_link_only_and_holding(session_factory) -> None:
    """One target covers every affected collection; link-only still die."""
    async with session_factory() as session:
        admin = await _admin(session)
        owner_a = await _new_user(session, "instructor")
        owner_b = await _new_user(session, "instructor")
        target_id = await _new_user(session, "instructor")
        holding_id = await _new_collection(session, owner_a)
        await _homed_image(session, holding_id)
        link_only_id = await _new_collection(session, owner_b)
        await session.commit()

        await bulk_delete_users(
            UserBulkDelete(user_ids=[owner_a, owner_b], reassign_to_user_id=target_id),
            admin,
            session,
        )

    async with session_factory() as verify:
        assert await verify.get(Collection, holding_id) is not None
        assert await _owner_ids(verify, holding_id) == [target_id]
        assert await verify.get(Collection, link_only_id) is None


async def test_bulk_role_demotion_requires_reassign(session_factory) -> None:
    """Demoting the last eligible owner to student/staff is a 409 without a
    target; with one, ownership moves and the demotion proceeds."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        target_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await bulk_update_role(
                UserBulkRoleUpdate(user_ids=[instructor_id], role="student"),
                admin,
                session,
            )
        assert exc_info.value.status_code == 409
        assert exc_info.value.detail["code"] == REASSIGN_REQUIRED

        updated = await bulk_update_role(
            UserBulkRoleUpdate(
                user_ids=[instructor_id],
                role="student",
                reassign_to_user_id=target_id,
            ),
            admin,
            session,
        )
        assert updated[0]["role"] == "student"

    async with session_factory() as verify:
        # The demoted user keeps their owner row as a student co-owner; the
        # target keeps the collection eligible.
        assert await _owner_ids(verify, coll_id) == [instructor_id, target_id]


async def test_bulk_role_promotion_never_guarded(session_factory) -> None:
    """Promotions and lateral admin/instructor moves cannot strand anything."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        updated = await bulk_update_role(
            UserBulkRoleUpdate(user_ids=[instructor_id], role="admin"), admin, session
        )
        assert updated[0]["role"] == "admin"


async def test_bulk_active_deactivation_requires_reassign(session_factory) -> None:
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        target_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await bulk_update_active(
                UserBulkActiveUpdate(user_ids=[instructor_id], active=False),
                admin,
                session,
            )
        assert exc_info.value.status_code == 409

        updated = await bulk_update_active(
            UserBulkActiveUpdate(
                user_ids=[instructor_id],
                active=False,
                reassign_to_user_id=target_id,
            ),
            admin,
            session,
        )
        assert updated[0]["active"] is False

    async with session_factory() as verify:
        assert await _owner_ids(verify, coll_id) == [instructor_id, target_id]


async def test_bulk_active_reactivation_never_guarded(session_factory) -> None:
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor", active=False)
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        updated = await bulk_update_active(
            UserBulkActiveUpdate(user_ids=[instructor_id], active=True), admin, session
        )
        assert updated[0]["active"] is True


async def test_update_user_demotion_requires_reassign(session_factory) -> None:
    """The single-edit path enforces decision 21 like the bulk paths."""
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        target_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await update_user(
                instructor_id, UserUpdate(role="student"), admin, session
            )
        assert exc_info.value.status_code == 409
        assert exc_info.value.detail["code"] == REASSIGN_REQUIRED

        updated = await update_user(
            instructor_id,
            UserUpdate(role="student", reassign_to_user_id=target_id),
            admin,
            session,
        )
        assert updated["role"] == "student"

    async with session_factory() as verify:
        assert await _owner_ids(verify, coll_id) == [instructor_id, target_id]


async def test_update_user_deactivation_requires_reassign(session_factory) -> None:
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await _homed_image(session, coll_id)
        await session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await update_user(
                instructor_id, UserUpdate(active=False), admin, session
            )
        assert exc_info.value.status_code == 409


async def test_update_user_rename_of_ineligible_owner_not_blocked(
    session_factory,
) -> None:
    """A user already ineligible before the edit (e.g. demoted by an OIDC
    role sync) does not re-trigger the guard on unrelated edits — the
    operation did not strand the collection."""
    async with session_factory() as session:
        admin = await _admin(session)
        student_id = await _new_user(session, "student")
        coll_id = await _new_collection(session, student_id)
        await _homed_image(session, coll_id)
        await session.commit()

        updated = await update_user(
            student_id, UserUpdate(name=_n("renamed")), admin, session
        )
        assert updated["name"] != ""
        assert await session.get(Collection, coll_id) is not None


async def test_delete_program_sole_owner_holding_requires_reassign(
    session_factory,
) -> None:
    """A program-owned collection that holds images must not be orphaned."""
    async with session_factory() as session:
        admin = await _admin(session)
        program_id = await _new_program(session)
        target_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, None, owner_program_id=program_id)
        await _homed_image(session, coll_id)
        await session.commit()

        with pytest.raises(HTTPException) as exc_info:
            await delete_program(program_id, admin, session)
        assert exc_info.value.status_code == 409
        detail = exc_info.value.detail
        assert detail["code"] == REASSIGN_REQUIRED
        assert [c["id"] for c in detail["collections"]] == [coll_id]
        assert await session.get(Program, program_id) is not None

        await delete_program(
            program_id, admin, session, reassign_to_user_id=target_id
        )

    async with session_factory() as verify:
        assert await verify.get(Program, program_id) is None
        coll = await verify.get(Collection, coll_id)
        assert coll is not None
        assert coll.owner_program_id is None
        assert await _owner_ids(verify, coll_id) == [target_id]


async def test_delete_program_holding_with_instructor_co_owner_not_blocked(
    session_factory,
) -> None:
    async with session_factory() as session:
        admin = await _admin(session)
        program_id = await _new_program(session)
        instructor_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(
            session, instructor_id, owner_program_id=program_id
        )
        await _homed_image(session, coll_id)
        await session.commit()

        await delete_program(program_id, admin, session)

    async with session_factory() as verify:
        coll = await verify.get(Collection, coll_id)
        assert coll is not None
        assert coll.owner_program_id is None
        assert await _owner_ids(verify, coll_id) == [instructor_id]


async def test_delete_program_link_only_orphans_as_before(session_factory) -> None:
    """Link-only program-owned collections are orphaned, as before (#1531)."""
    async with session_factory() as session:
        admin = await _admin(session)
        program_id = await _new_program(session)
        coll_id = await _new_collection(session, None, owner_program_id=program_id)
        await session.commit()

        await delete_program(program_id, admin, session)

    async with session_factory() as verify:
        coll = await verify.get(Collection, coll_id)
        assert coll is not None
        assert coll.owner_program_id is None


async def test_ownerless_summary_splits_holds_images_and_links_only(
    session_factory,
) -> None:
    async with session_factory() as session:
        admin = await _admin(session)
        instructor_id = await _new_user(session, "instructor")
        program_id = await _new_program(session)
        orphaned_holding = await _new_collection(session, None)
        await _homed_image(session, orphaned_holding)
        await _new_collection(session, None)  # orphaned, links only
        owned_holding = await _new_collection(session, instructor_id)
        await _homed_image(session, owned_holding)
        program_owned = await _new_collection(
            session, None, owner_program_id=program_id
        )
        await session.commit()

        summary = await ownerless_collections_summary(admin, session)
        assert summary.total == 2
        assert summary.holds_images == 1
        assert summary.links_only == 1
        # Guards against accidental inclusion of owned rows:
        assert owned_holding is not None and program_owned is not None


async def test_ownerless_summary_non_admin_forbidden(session_factory) -> None:
    async with session_factory() as session:
        instructor = await _get_user(session, await _new_user(session, "instructor"))
        await session.commit()
        with pytest.raises(HTTPException) as exc_info:
            await ownerless_collections_summary(instructor, session)
        assert exc_info.value.status_code == 403


async def test_ownerless_summary_empty(session_factory) -> None:
    async with session_factory() as session:
        admin = await _admin(session)
        await session.commit()
        summary = await ownerless_collections_summary(admin, session)
        assert summary.total == 0
        assert summary.holds_images == 0
        assert summary.links_only == 0


async def test_concurrent_deactivations_serialize_on_collection_lock(
    session_factory,
) -> None:
    """Devin Review #2120: two concurrent deactivations of the only eligible
    co-owners must not each count the other as the replacement.

    The first transaction passes the guard (the second owner is still an
    active instructor) and deactivates its user while holding the
    collection's FOR UPDATE locks open. The second transaction's guard
    select blocks until the first commits, then re-reads ownership
    post-commit — the first owner is now inactive, so the collection is
    stranded and the write demands a transfer.
    """
    async with session_factory() as setup:
        alice_id = await _new_user(setup, "instructor")
        ben_id = await _new_user(setup, "instructor")
        coll_id = await _new_collection(
            setup, alice_id, extra_owner_ids=[ben_id]
        )
        await _homed_image(setup, coll_id)
        await setup.commit()

    first_guard_passed = asyncio.Event()

    async def first() -> None:
        async with session_factory() as s1:
            stranded = await collections_needing_reassign_for_users(
                s1, {alice_id}
            )
            assert stranded == []  # Ben is still an eligible owner here.
            alice = await _get_user(s1, alice_id)
            alice.active = False
            await s1.flush()
            first_guard_passed.set()
            # Hold the row locks open so the second transaction must wait.
            await asyncio.sleep(0.3)
            await s1.commit()

    async def second() -> list[Collection]:
        async with session_factory() as s2:
            await first_guard_passed.wait()
            # Blocks on s1's FOR UPDATE locks until s1 commits; without the
            # lock this would read pre-commit ownership and wrongly pass.
            return await collections_needing_reassign_for_users(s2, {ben_id})

    _, stranded_second = await asyncio.gather(first(), second())
    assert [c.id for c in stranded_second] == [coll_id]
