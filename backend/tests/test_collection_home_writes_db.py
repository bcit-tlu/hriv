"""PostgreSQL-backed tests for the collection-home write paths (#2094).

Epic #2091 sub-issue 3: every destination write — upload, bulk import,
Move Image and Bulk Edit — homes images in collections under one validator
(epic rule 8), maintains the rule-6 membership invariant in the same
transaction, and enforces the decision-11 level/ownership guards on
image-holding collections.

These run the route functions against a real database so the membership
rows, version bumps and CHECK constraints are verified end to end. Gated
on ``TEST_DATABASE_URL`` like ``test_image_home_access_db.py``.
"""

import io
import os
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock
from uuid import uuid4

import pytest
from fastapi import BackgroundTasks, HTTPException, UploadFile
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from app.collection_homes import (
    COLLECTION_HOLDS_IMAGES,
    INVALID_HOME_COLLECTION,
    MOVE_REQUIRED,
    ensure_home_membership,
    validate_home_collection,
)
from app.collection_views import collection_out, collection_summary_out, get_visible_collection_or_404
from app.database import settings
from app.models import (
    BulkImportJob,
    Category,
    Collection,
    CollectionImage,
    Image,
    Program,
    SourceImage,
    TileOrderRevision,
    User,
    collection_owners,
)
from app.routers.bulk_import import (
    _get_or_create_bulk_source_image,
    bulk_import_images,
)
from app.routers.collections import (
    bulk_delete_collections,
    delete_collection,
    move_originals,
    replace_collection_images,
    replace_collection_owners,
    update_collection,
)
from app.routers.images import bulk_update_images, replace_image, update_image
from app.routers.tile_order import put_tile_order
from app.routers.upload import upload_source_image
from app.tile_order import load_scope_members, load_scope_tiles
from app.schemas import (
    CollectionBulkDelete,
    CollectionImagesUpdate,
    CollectionOwnersUpdate,
    CollectionUpdate,
    ImageBulkUpdate,
    ImageUpdate,
    LinkedOriginalMove,
    MoveLinkedOriginals,
    TileOrderItemRef,
    TileOrderRequest,
    TileOrderScope,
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
                text(
                    "DELETE FROM bulk_import_jobs WHERE requested_by IN "
                    "(SELECT id FROM users WHERE name LIKE :prefix)"
                ),
                {"prefix": f"{TEST_PREFIX}%"},
            )
            await session.execute(
                delete(Collection).where(Collection.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(Image).where(Image.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(
                delete(Category).where(Category.label.like(f"{TEST_PREFIX}%"))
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


async def _new_user(session: AsyncSession, role: str) -> int:
    user = User(
        name=_n(role), email=f"{_n(role)}@example.test", role=role,
    )
    session.add(user)
    await session.flush()
    return user.id


async def _get_user(session: AsyncSession, user_id: int) -> User:
    user = await session.get(User, user_id)
    assert user is not None
    return user


async def _new_collection(
    session: AsyncSession,
    owner_id: int,
    *,
    type_: str = "sequence",
    visibility: str = "public",
    program_id: int | None = None,
    member_image_ids: list[int] | None = None,
) -> int:
    coll = Collection(
        name=_n("coll"),
        type=type_,
        visibility=visibility,
        user_id=owner_id,
        owner_program_id=program_id,
        viewport_state={},
        version=1,
    )
    session.add(coll)
    await session.flush()
    await session.execute(
        collection_owners.insert(),
        [{"collection_id": coll.id, "user_id": owner_id}],
    )
    for position, image_id in enumerate(member_image_ids or []):
        session.add(
            CollectionImage(
                collection_id=coll.id, image_id=image_id, sort_order=position
            )
        )
    await session.flush()
    return coll.id


async def _new_image(
    session: AsyncSession,
    *,
    category_id: int | None = None,
    home_collection_id: int | None = None,
) -> int:
    img = Image(
        name=_n("img"),
        thumb="/api/tiles/0/thumbnail.jpeg",
        tile_sources="/api/tiles/0/image.dzi",
        category_id=category_id,
        home_collection_id=home_collection_id,
        active=True,
        sort_order=0,
        metadata_={},
    )
    session.add(img)
    await session.flush()
    return img.id


async def _new_category(session: AsyncSession) -> int:
    cat = Category(label=_n("cat"), status="active", sort_order=0)
    session.add(cat)
    await session.flush()
    return cat.id


async def _member_ids(session: AsyncSession, collection_id: int) -> list[int]:
    """Ordered member image ids of *collection_id*."""
    rows = await session.execute(
        select(CollectionImage.image_id)
        .where(CollectionImage.collection_id == collection_id)
        .order_by(CollectionImage.sort_order)
    )
    return [r[0] for r in rows.all()]


async def _collection_version(session: AsyncSession, collection_id: int) -> int:
    return await session.scalar(
        select(Collection.version).where(Collection.id == collection_id)
    )


def _request() -> MagicMock:
    request = MagicMock()
    request.headers = {}
    # replace_image inspects the raw multipart form for empty-string
    # recovery; empty means every field stays as passed.
    request.form = AsyncMock(return_value={})
    return request


async def _homed_image(
    session: AsyncSession, collection_id: int
) -> int:
    """An image homed in *collection_id* with its rule-6 membership row."""
    img_id = await _new_image(session, home_collection_id=collection_id)
    session.add(
        CollectionImage(
            collection_id=collection_id, image_id=img_id, sort_order=0
        )
    )
    await session.flush()
    return img_id


# ---------------------------------------------------------------------------
# Validator (epic rule 8 + flag gate + edit authority)
# ---------------------------------------------------------------------------


async def test_validate_home_collection_accepts_instructor_owned_sequence(
    session_factory,
) -> None:
    async with session_factory() as session:
        instructor_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, instructor_id)
        await session.commit()
        instructor = await _get_user(session, instructor_id)

        coll = await validate_home_collection(session, instructor, coll_id)
        assert coll.id == coll_id


async def test_validate_home_collection_accepts_program_owned(
    session_factory,
) -> None:
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        prog = Program(name=_n("prog"))
        session.add(prog)
        await session.flush()
        coll_id = await _new_collection(session, admin_id, program_id=prog.id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        coll = await validate_home_collection(session, admin, coll_id)
        assert coll.id == coll_id


async def test_validate_home_collection_rejects_missing(session_factory) -> None:
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await validate_home_collection(session, admin, 999999999)
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == INVALID_HOME_COLLECTION


@pytest.mark.parametrize(
    "type_, visibility, owner_role",
    [
        ("synchronized", "public", "instructor"),
        ("sequence", "private", "instructor"),
        ("sequence", "public", "student"),
    ],
    ids=["synchronized", "private", "student-owned"],
)
async def test_validate_home_collection_rejects_ineligible(
    session_factory, type_: str, visibility: str, owner_role: str
) -> None:
    """Rule 8: synchronized, Private and student-only-owned collections can
    never be homes — one stable 422 code the UI keys on."""
    async with session_factory() as session:
        owner_id = await _new_user(session, owner_role)
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(
            session, owner_id, type_=type_, visibility=visibility
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await validate_home_collection(session, admin, coll_id)
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == INVALID_HOME_COLLECTION
        assert exc_info.value.detail["collection_id"] == coll_id


async def test_validate_home_collection_rejects_without_edit_authority(
    session_factory,
) -> None:
    """Homing writes the target's member list, so edit authority is the bar."""
    async with session_factory() as session:
        owner_id = await _new_user(session, "instructor")
        other_id = await _new_user(session, "instructor")
        coll_id = await _new_collection(session, owner_id)
        await session.commit()
        other = await _get_user(session, other_id)

        with pytest.raises(HTTPException) as exc_info:
            await validate_home_collection(session, other, coll_id)
        assert exc_info.value.status_code == 403




# ---------------------------------------------------------------------------
# Move Image (PATCH /api/images/{id})
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("domains", [False, True])
async def test_inactive_curator_home_hint_matches_write(session_factory, monkeypatch, domains) -> None:
    monkeypatch.setattr(settings, "collection_domains_enabled", domains)
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        owner_id = await _new_user(session, "instructor")
        (await _get_user(session, owner_id)).active = False
        cid = await _new_collection(session, owner_id, member_image_ids=[await _new_image(session)])
        (await session.get(Collection, cid)).category_id = await _new_category(session)
        await session.commit()
        session.expire_all()
        admin = await _get_user(session, admin_id)
        ctx, row = await get_visible_collection_or_404(session, admin, cid)
        summary = collection_summary_out(ctx, row)
        assert summary.permissions.can_edit
        assert summary.home_eligible is not domains
        assert (await collection_out(ctx, row, session)).home_eligible is not domains
        if domains:
            with pytest.raises(HTTPException) as exc:
                await validate_home_collection(session, admin, cid)
            assert exc.value.detail["code"] == INVALID_HOME_COLLECTION
        else:
            assert (await validate_home_collection(session, admin, cid)).id == cid


async def test_domains_unfiled_sequence_cannot_receive_originals(session_factory, monkeypatch) -> None:
    monkeypatch.setattr(settings, "collection_domains_enabled", True)
    async with session_factory() as session:
        owner_id = await _new_user(session, "instructor")
        home = await _new_collection(session, owner_id)
        image_id = await _new_image(session)
        await session.commit()
        owner = await _get_user(session, owner_id)
        with pytest.raises(HTTPException) as exc:
            await validate_home_collection(session, owner, home)
        assert exc.value.detail["code"] == INVALID_HOME_COLLECTION
        # An old queued source may already have passed the initial check.
        image = await session.get(Image, image_id)
        with pytest.raises(HTTPException) as exc:
            await ensure_home_membership(session, image, home)
        assert exc.value.detail["code"] == INVALID_HOME_COLLECTION
        assert await _member_ids(session, home) == []


@pytest.mark.parametrize("domains", [False, True])
async def test_move_image_into_collection_appends_membership(
    session_factory, monkeypatch, domains,
) -> None:
    """Category-filed image → collection home: unfiled, homed, and appended
    to the end of the member order in the same transaction (rule 6)."""
    monkeypatch.setattr(settings, "collection_domains_enabled", domains)
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        cat_id = await _new_category(session)
        existing_id = await _new_image(session)
        img_id = await _new_image(session, category_id=cat_id)
        coll_id = await _new_collection(
            session, admin_id, member_image_ids=[existing_id]
        )
        if domains:
            (await session.get(Collection, coll_id)).category_id = cat_id
        await session.commit()
        admin = await _get_user(session, admin_id)
        version_before = await _collection_version(session, coll_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=coll_id),
            _request(),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_id
        assert img.category_id is None
        # Appended to the end of the member order.
        assert await _member_ids(session, coll_id) == [existing_id, img_id]
        assert await _collection_version(session, coll_id) > version_before


async def test_move_image_out_to_category_drops_membership(
    session_factory,
) -> None:
    """Homed image → category: home cleared and the membership row removed
    (no keep_link requested)."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        cat_id = await _new_category(session)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id, ImageUpdate(category_id=cat_id), _request(), admin, session
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id is None
        assert img.category_id == cat_id
        assert await _member_ids(session, coll_id) == []


async def test_move_image_out_to_root_drops_membership(session_factory) -> None:
    """Explicit ``home_collection_id: null`` moves a homed image to the
    Browse root and drops the membership row."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=None),
            _request(),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id is None
        assert img.category_id is None
        assert await _member_ids(session, coll_id) == []


async def test_move_image_out_keep_link_retains_membership(
    session_factory,
) -> None:
    """``keep_link: true`` on move-out keeps the image as a linked member."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=None, keep_link=True),
            _request(),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id is None
        assert await _member_ids(session, coll_id) == [img_id]


async def test_move_image_between_collections_moves_membership(
    session_factory,
) -> None:
    """Collection → collection: the old home's membership drops and the new
    home's is created in the same transaction."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_a = await _new_collection(session, admin_id)
        coll_b = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_a)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=coll_b),
            _request(),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_b
        assert await _member_ids(session, coll_a) == []
        assert await _member_ids(session, coll_b) == [img_id]


async def test_move_image_same_home_keeps_single_membership(
    session_factory,
) -> None:
    """Re-homing to the current home is a no-op for membership: the existing
    row (and its position) is kept, never duplicated."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        other_id = await _new_image(session)
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        # Homed row first, a linked row after it.
        await session.execute(
            text(
                "UPDATE collection_images SET sort_order = 0 "
                "WHERE collection_id = :cid AND image_id = :iid"
            ),
            {"cid": coll_id, "iid": img_id},
        )
        session.add(
            CollectionImage(
                collection_id=coll_id, image_id=other_id, sort_order=1
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=coll_id),
            _request(),
            admin,
            session,
        )

        assert await _member_ids(session, coll_id) == [img_id, other_id]


async def test_move_image_rejects_ineligible_destination(
    session_factory,
) -> None:
    """Move Image into a synchronized collection answers the rule-8 422."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id, type_="synchronized")
        img_id = await _new_image(session)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await update_image(
                img_id,
                ImageUpdate(home_collection_id=coll_id),
                _request(),
                admin,
                session,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == INVALID_HOME_COLLECTION

        img = await session.get(Image, img_id)
        assert img.home_collection_id is None


# ---------------------------------------------------------------------------
# Bulk Edit (PATCH /api/images/bulk)
# ---------------------------------------------------------------------------


async def test_bulk_edit_into_collection_homes_each(session_factory) -> None:
    """Bulk Edit into a collection homes every image in the batch, each
    unfiled and appended to the member order."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        cat_id = await _new_category(session)
        img_a = await _new_image(session, category_id=cat_id)
        img_b = await _new_image(session)
        coll_id = await _new_collection(session, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await bulk_update_images(
            ImageBulkUpdate(image_ids=[img_a, img_b], home_collection_id=coll_id),
            admin,
            session,
        )

        for img_id in (img_a, img_b):
            img = await session.get(Image, img_id)
            assert img.home_collection_id == coll_id
            assert img.category_id is None
        # The batch SELECT has no ORDER BY — assert membership, not order.
        assert sorted(await _member_ids(session, coll_id)) == sorted(
            [img_a, img_b]
        )


async def test_bulk_edit_out_to_root_unhomes(session_factory) -> None:
    """Bulk Edit with explicit null home moves homed images to the Browse
    root and drops their membership rows."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_a = await _homed_image(session, coll_id)
        img_b = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await bulk_update_images(
            ImageBulkUpdate(image_ids=[img_a, img_b], home_collection_id=None),
            admin,
            session,
        )

        for img_id in (img_a, img_b):
            img = await session.get(Image, img_id)
            assert img.home_collection_id is None
        assert await _member_ids(session, coll_id) == []


async def test_bulk_edit_rejects_ineligible_destination(session_factory) -> None:
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        student_id = await _new_user(session, "student")
        coll_id = await _new_collection(session, student_id)
        img_id = await _new_image(session)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await bulk_update_images(
                ImageBulkUpdate(
                    image_ids=[img_id], home_collection_id=coll_id
                ),
                admin,
                session,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == INVALID_HOME_COLLECTION


# ---------------------------------------------------------------------------
# Upload (POST /api/source-images/upload)
# ---------------------------------------------------------------------------


def _upload_file() -> UploadFile:
    # Prefixed so teardown finds the row even when a test fails mid-way.
    return UploadFile(
        filename=f"{TEST_PREFIX}upload-{uuid4().hex[:8]}.png",
        file=io.BytesIO(b"\x89PNG\r\n\x1a\n"),
    )


async def _do_upload(
    session: AsyncSession,
    user: User,
    tmp_path,
    monkeypatch: pytest.MonkeyPatch,
    **form,
) -> SourceImage:
    monkeypatch.setattr(settings, "source_images_dir", str(tmp_path))
    monkeypatch.setattr(
        "app.routers.upload.enqueue_process_source_image",
        AsyncMock(return_value=SimpleNamespace(queued=True, job_id="arq-test")),
    )
    return await upload_source_image(
        _upload_file(),
        BackgroundTasks(),
        user,
        db=session,
        **form,
    )


async def test_upload_into_collection_persists_destination(
    session_factory, tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Upload naming a collection home validates it before any bytes land
    and persists the destination on the SourceImage row (retry-safe)."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        src = await _do_upload(
            session, admin, tmp_path, monkeypatch,
            home_collection_id=coll_id,
        )
        assert src.home_collection_id == coll_id
        assert src.category_id is None
        assert src.status == "pending"


async def test_upload_rejects_category_and_home_together(
    session_factory, tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Decision 1: a category or a collection destination, never both."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        cat_id = await _new_category(session)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await _do_upload(
                session, admin, tmp_path, monkeypatch,
                category_id=cat_id, home_collection_id=coll_id,
            )
        assert exc_info.value.status_code == 400




async def test_upload_rejects_private_home(
    session_factory, tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id, visibility="private")
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await _do_upload(
                session, admin, tmp_path, monkeypatch,
                home_collection_id=coll_id,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == INVALID_HOME_COLLECTION


# ---------------------------------------------------------------------------
# Bulk import (POST /api/admin/bulk-import/)
# ---------------------------------------------------------------------------


async def test_bulk_import_rejects_category_and_home_together(
    session_factory,
) -> None:
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        cat_id = await _new_category(session)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await bulk_import_images(
                [_upload_file()],
                BackgroundTasks(),
                admin,
                session,
                category_id=cat_id,
                home_collection_id=coll_id,
            )
        assert exc_info.value.status_code == 400




async def test_bulk_import_rejects_ineligible_home(session_factory) -> None:
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id, type_="synchronized")
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await bulk_import_images(
                [_upload_file()],
                BackgroundTasks(),
                admin,
                session,
                home_collection_id=coll_id,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == INVALID_HOME_COLLECTION


async def test_bulk_import_source_image_carries_home_destination(
    session_factory,
) -> None:
    """The coordinator's idempotent SourceImage creation copies the job's
    home destination onto every per-file row."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        job = BulkImportJob(
            status="completed",
            home_collection_id=coll_id,
            total_count=1,
            completed_count=1,
            failed_count=0,
            errors=[],
            requested_by=admin_id,
            file_manifest=[],
        )
        session.add(job)
        await session.flush()

        src = await _get_or_create_bulk_source_image(
            session,
            bulk_import_job_id=job.id,
            original_filename=f"{TEST_PREFIX}bulk-{uuid4().hex[:8]}.png",
            stored_path="/data/source_images/bulk-test.png",
            category_id=None,
            home_collection_id=job.home_collection_id,
            copyright=None,
            description=None,
            instructor_note=None,
            active=True,
            requested_by=admin_id,
        )
        await session.commit()

        assert src.home_collection_id == coll_id
        assert src.category_id is None
        assert job.home_collection_id == coll_id


# ---------------------------------------------------------------------------
# Membership invariant (PUT /api/collections/{id}/images)
# ---------------------------------------------------------------------------


async def test_replace_collection_images_rejects_dropping_homed_member(
    session_factory,
) -> None:
    """A homed member leaves only by Move Image (decision 8): PUT /images
    answers the stable ``move_required`` 422."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        linked_id = await _new_image(session)
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        session.add(
            CollectionImage(
                collection_id=coll_id, image_id=linked_id, sort_order=1
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await replace_collection_images(
                coll_id,
                CollectionImagesUpdate(image_ids=[linked_id], version=1),
                admin,
                session,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == MOVE_REQUIRED
        assert exc_info.value.detail["image_ids"] == [img_id]

        # Nothing changed.
        assert await _member_ids(session, coll_id) == [img_id, linked_id]


async def test_replace_collection_images_removes_linked_member(
    session_factory,
) -> None:
    """Removing a merely-linked member still works when the homed member is
    retained in the submitted list."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        linked_id = await _new_image(session)
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        session.add(
            CollectionImage(
                collection_id=coll_id, image_id=linked_id, sort_order=1
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        await replace_collection_images(
            coll_id,
            CollectionImagesUpdate(image_ids=[img_id], version=1),
            admin,
            session,
        )

        assert await _member_ids(session, coll_id) == [img_id]
        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_id


# ---------------------------------------------------------------------------
# Level / ownership guards (epic decision 11)
# ---------------------------------------------------------------------------


async def test_private_transition_rejected_while_holding_images(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A collection that holds images can never become Private."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await update_collection(
                coll_id,
                CollectionUpdate(visibility="private", version=1),
                admin,
                session,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == COLLECTION_HOLDS_IMAGES


async def test_private_transition_rejected_with_inflight_upload(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The guard counts in-flight homing uploads, closing the race before
    the first homed image lands."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        session.add(
            SourceImage(
                original_filename=f"{TEST_PREFIX}inflight-{uuid4().hex[:8]}.png",
                stored_path="/data/source_images/inflight.png",
                status="processing",
                home_collection_id=coll_id,
                active=True,
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await update_collection(
                coll_id,
                CollectionUpdate(visibility="private", version=1),
                admin,
                session,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == COLLECTION_HOLDS_IMAGES


async def test_private_transition_allowed_without_images(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A collection holding nothing may still become Private."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_collection(
            coll_id,
            CollectionUpdate(visibility="private", version=1),
            admin,
            session,
        )
        coll = await session.get(Collection, coll_id)
        assert coll.visibility == "private"


async def test_student_only_owners_rejected_while_holding_images(
    session_factory,
) -> None:
    """PUT /owners may not leave an image-holding collection student-only
    owned (rule 8 ownership prong)."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        student_id = await _new_user(session, "student")
        coll_id = await _new_collection(session, admin_id)
        await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await replace_collection_owners(
                coll_id,
                CollectionOwnersUpdate(user_ids=[student_id], version=1),
                admin,
                session,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == COLLECTION_HOLDS_IMAGES


async def test_student_only_owners_allowed_without_images(
    session_factory,
) -> None:
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        student_id = await _new_user(session, "student")
        coll_id = await _new_collection(session, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await replace_collection_owners(
            coll_id,
            CollectionOwnersUpdate(user_ids=[student_id], version=1),
            admin,
            session,
        )
        owners = await session.execute(
            select(collection_owners.c.user_id).where(
                collection_owners.c.collection_id == coll_id
            )
        )
        assert [r[0] for r in owners.all()] == [student_id]


# ---------------------------------------------------------------------------
# Replace Image guard (homed images move only via Move Image)
# ---------------------------------------------------------------------------


async def test_replace_image_rejects_category_update_on_homed_image(
    session_factory,
) -> None:
    """Replace Image metadata may not re-file a homed image into a category
    — 422 ``move_required`` before any disk or database work."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        cat_id = await _new_category(session)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await replace_image(
                img_id,
                _upload_file(),
                BackgroundTasks(),
                admin,
                _request(),
                db=session,
                category_id=str(cat_id),
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == MOVE_REQUIRED


# ---------------------------------------------------------------------------
# Metadata saves must not strip the home (echoed category_id: null)
# ---------------------------------------------------------------------------


async def test_metadata_save_with_null_category_echo_preserves_home(
    session_factory,
) -> None:
    """Edit dialogs echo ``category_id: null`` on every save (a homed image
    is unfiled). Reading that echo as "move to root" would strip the home
    and publish the image past its home's restrictions — the echo must be
    inert."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id,
            ImageUpdate(name=_n("renamed"), category_id=None),
            _request(),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_id
        assert img.category_id is None
        assert await _member_ids(session, coll_id) == [img_id]


async def test_explicit_null_home_moves_to_root(session_factory) -> None:
    """Moving a homed image to the Browse root requires an explicit
    ``home_collection_id: null`` — that drops the membership row."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=None),
            _request(),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id is None
        assert await _member_ids(session, coll_id) == []


async def test_bulk_edit_null_category_echo_preserves_home(
    session_factory,
) -> None:
    """Bulk Edit dialogs echo ``category_id: null`` the same way — the echo
    must not unhome every image in the batch."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await bulk_update_images(
            ImageBulkUpdate(
                image_ids=[img_id], category_id=None, active=True
            ),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_id
        assert await _member_ids(session, coll_id) == [img_id]


# ---------------------------------------------------------------------------
# Validator privacy: invisible Private destinations are indistinguishable
# from missing ones
# ---------------------------------------------------------------------------


async def test_validate_home_collection_invisible_private_reads_as_missing(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A Private collection is owner-only even
    for admins. Naming someone else's Private collection as a destination
    must answer exactly like a collection that does not exist — the error
    must not reveal that the id is real."""
    async with session_factory() as session:
        owner_id = await _new_user(session, "instructor")
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(
            session, owner_id, visibility="private"
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await validate_home_collection(session, admin, coll_id)
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == INVALID_HOME_COLLECTION
        assert "does not exist" in exc_info.value.detail["message"]

        # Same shape for a genuinely missing id.
        with pytest.raises(HTTPException) as missing_info:
            await validate_home_collection(session, admin, coll_id + 99999)
        assert missing_info.value.status_code == 422
        assert missing_info.value.detail["code"] == INVALID_HOME_COLLECTION
        assert "does not exist" in missing_info.value.detail["message"]


# ---------------------------------------------------------------------------
# Move-out slot cleanup (epic rule 6 — a sequence can slot one image twice)
# ---------------------------------------------------------------------------


async def test_move_out_drops_every_slot_of_the_image(session_factory) -> None:
    """A sequence can slot the same image once per saved view. Move-out
    with ``keep_link: false`` must remove *every* row for the pair, not
    just one."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        # Second slot for the same image (e.g. another saved view).
        session.add(
            CollectionImage(
                collection_id=coll_id, image_id=img_id, sort_order=1
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=None, keep_link=False),
            _request(),
            admin,
            session,
        )

        rows = await session.execute(
            select(CollectionImage).where(
                CollectionImage.collection_id == coll_id,
                CollectionImage.image_id == img_id,
            )
        )
        assert rows.scalars().all() == []


async def test_move_out_keep_link_retains_every_slot(session_factory) -> None:
    """``keep_link: true`` keeps the image as a linked member — all of its
    slots survive the move-out."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        session.add(
            CollectionImage(
                collection_id=coll_id, image_id=img_id, sort_order=1
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=None, keep_link=True),
            _request(),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id is None
        assert await _member_ids(session, coll_id) == [img_id, img_id]


# ---------------------------------------------------------------------------
# Concurrency semantics: a home transition always advances the destination
# version so member-list edits carrying a pre-move version fail their CAS
# ---------------------------------------------------------------------------


async def test_move_into_collection_bumps_version_even_when_already_linked(
    session_factory,
) -> None:
    """The image is already a linked member of the destination. Homing it
    reuses the existing row — but the collection version must still
    advance, or a concurrent member-list replacement read before the move
    would pass its optimistic-concurrency check and could drop the newly
    homed image from its own home."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        img_id = await _new_image(session)
        coll_id = await _new_collection(
            session, admin_id, member_image_ids=[img_id]
        )
        await session.commit()
        admin = await _get_user(session, admin_id)
        before = await _collection_version(session, coll_id)

        await update_image(
            img_id,
            ImageUpdate(home_collection_id=coll_id),
            _request(),
            admin,
            session,
        )

        img = await session.get(Image, img_id)
        assert img.home_collection_id == coll_id
        # Still exactly one row, still at its original position.
        assert await _member_ids(session, coll_id) == [img_id]
        assert await _collection_version(session, coll_id) > before


# ---------------------------------------------------------------------------
# Moving existing links from the category and collection managers
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("scenario,status", [
    ("success", 204), ("unlinked", 409), ("moved", 409), ("stale", 409),
    ("synchronized", 422), ("not_editor", 403),
])
async def test_move_linked_originals_atomic(session_factory, scenario, status) -> None:
    async with session_factory() as session:
        uid = await _new_user(session, "instructor")
        category = await _new_category(session)
        first = await _new_image(session, category_id=category)
        old = await _new_collection(session, uid, member_image_ids=[first])
        second = await _new_image(session, home_collection_id=old)
        session.add(CollectionImage(collection_id=old, image_id=second, sort_order=1))
        a = await _new_collection(session, uid, member_image_ids=[second, first])
        b = await _new_collection(
            session, await _new_user(session, "instructor") if scenario == "not_editor" else uid,
            type_="synchronized" if scenario == "synchronized" else "sequence",
            member_image_ids=[] if scenario == "unlinked" else [second],
        )
        for cid in (a, b):
            (await session.get(Collection, cid)).category_id = category
        slot = CollectionImage(
            collection_id=a, image_id=first, sort_order=2, label="Detail",
            viewport_state={"zoom": 4},
        )
        session.add(slot)
        await session.commit()
        slot_id = slot.id
        body = MoveLinkedOriginals(moves=[
            LinkedOriginalMove(
                image_id=first, source_category_id=category, source_collection_id=None,
                destination_id=a, destination_version=1,
            ),
            LinkedOriginalMove(
                image_id=second, source_category_id=None,
                source_collection_id=None if scenario == "moved" else old,
                destination_id=b, destination_version=2 if scenario == "stale" else 1,
            ),
        ])
        user = await _get_user(session, uid)
        if scenario != "success":
            with pytest.raises(HTTPException) as error:
                await move_originals(body, user, session)
            assert error.value.status_code == status
            await session.rollback()
            assert (await session.get(Image, first)).category_id == category
            assert await _collection_version(session, a) == 1
            return

        await move_originals(body, user, session)
        session.expire_all()
        for image_id, destination in ((first, a), (second, b)):
            image = await session.get(Image, image_id)
            assert image.category_id is None
            assert image.home_collection_id == destination
            assert await _collection_version(session, destination) == 2
        assert await _member_ids(session, old) == [first, second]
        assert await _member_ids(session, a) == [second, first, first]
        assert await _member_ids(session, b) == [second]
        saved = await session.get(CollectionImage, slot_id)
        assert (saved.label, saved.viewport_state) == ("Detail", {"zoom": 4})


# ---------------------------------------------------------------------------
# Queued bulk imports hold their destination (no source rows exist yet)
# ---------------------------------------------------------------------------


async def test_private_transition_rejected_with_queued_import(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A queued/processing import homed to the collection blocks the
    Private transition even before the coordinator creates its first
    source row — otherwise the import would populate a collection whose
    level changed after validation."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        session.add(
            BulkImportJob(
                status="pending",
                home_collection_id=coll_id,
                total_count=3,
                completed_count=0,
                failed_count=0,
                errors=[],
                requested_by=admin_id,
                file_manifest=[],
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await update_collection(
                coll_id,
                CollectionUpdate(visibility="private", version=1),
                admin,
                session,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == COLLECTION_HOLDS_IMAGES


async def test_private_transition_allowed_after_import_completes(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A *completed* job's destination pointer is history, not a hold: once
    every image has moved out and no writes are in flight, the collection
    may become Private again."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        session.add(
            BulkImportJob(
                status="completed",
                home_collection_id=coll_id,
                total_count=1,
                completed_count=1,
                failed_count=0,
                errors=[],
                requested_by=admin_id,
                file_manifest=[],
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_collection(
            coll_id,
            CollectionUpdate(visibility="private", version=1),
            admin,
            session,
        )

        coll = await session.get(Collection, coll_id)
        assert coll.visibility == "private"


# ---------------------------------------------------------------------------
# Deleting a former destination (terminal records detach; active work and
# homed images block)
# ---------------------------------------------------------------------------


async def _completed_upload(
    session: AsyncSession, collection_id: int, user_id: int
) -> int:
    """A terminal upload source row whose destination was *collection_id*
    — the image it produced has since moved out."""
    src = SourceImage(
        original_filename=f"{TEST_PREFIX}done-{uuid4().hex[:8]}.png",
        stored_path="/data/source_images/done.png",
        status="completed",
        home_collection_id=collection_id,
        active=True,
        uploaded_by=user_id,
    )
    session.add(src)
    await session.flush()
    return src.id


async def _completed_job(
    session: AsyncSession, collection_id: int, user_id: int
) -> int:
    job = BulkImportJob(
        status="completed",
        home_collection_id=collection_id,
        total_count=1,
        completed_count=1,
        failed_count=0,
        errors=[],
        requested_by=user_id,
        file_manifest=[],
    )
    session.add(job)
    await session.flush()
    return job.id


async def test_delete_collection_detaches_terminal_upload_history(
    session_factory,
) -> None:
    """After every image has moved out, the completed upload's destination
    pointer is history. Deleting the emptied collection detaches it — the
    source row and its file metadata survive, only the dangling reference
    is cleared."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        src_id = await _completed_upload(session, coll_id, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await delete_collection(coll_id, admin, db=session)

        assert await session.get(Collection, coll_id) is None
        src = await session.get(SourceImage, src_id)
        assert src is not None
        assert src.home_collection_id is None


async def test_delete_collection_detaches_terminal_import_history(
    session_factory,
) -> None:
    """Same detach for a completed bulk import job: job history is
    preserved, the destination pointer is cleared."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        job_id = await _completed_job(session, coll_id, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await delete_collection(coll_id, admin, db=session)

        assert await session.get(Collection, coll_id) is None
        job = await session.get(BulkImportJob, job_id)
        assert job is not None
        assert job.home_collection_id is None


async def test_delete_collection_bins_held_images(
    session_factory,
) -> None:
    """Since #2096 a collection holding images deletes freely: its homed
    images move to the recycle bin in the same transaction (the tombstone
    FK remembers the home), and the collection row is gone."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        img_id = await _homed_image(session, coll_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await delete_collection(coll_id, admin, db=session)

        assert await session.get(Collection, coll_id) is None
        img = await session.get(Image, img_id)
        assert img is not None
        assert img.deleted_at is not None
        assert img.home_collection_id is None
        assert img.deleted_from_home_collection_id == coll_id


async def test_delete_collection_blocked_by_inflight_upload(
    session_factory,
) -> None:
    """An upload still processing into the collection blocks deletion —
    the worker would otherwise populate a deleted collection."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        session.add(
            SourceImage(
                original_filename=f"{TEST_PREFIX}inflight-{uuid4().hex[:8]}.png",
                stored_path="/data/source_images/inflight.png",
                status="processing",
                home_collection_id=coll_id,
                active=True,
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await delete_collection(coll_id, admin, db=session)
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == COLLECTION_HOLDS_IMAGES

        assert await session.get(Collection, coll_id) is not None


async def test_delete_collection_blocked_by_queued_import(
    session_factory,
) -> None:
    """A queued import homed to the collection blocks deletion even though
    no source rows exist yet."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        session.add(
            BulkImportJob(
                status="pending",
                home_collection_id=coll_id,
                total_count=2,
                completed_count=0,
                failed_count=0,
                errors=[],
                requested_by=admin_id,
                file_manifest=[],
            )
        )
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await delete_collection(coll_id, admin, db=session)
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == COLLECTION_HOLDS_IMAGES

        assert await session.get(Collection, coll_id) is not None


async def test_bulk_delete_detaches_terminal_history(session_factory) -> None:
    """The bulk path applies the same detach: an emptied former destination
    with upload/import history deletes cleanly."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        src_id = await _completed_upload(session, coll_id, admin_id)
        job_id = await _completed_job(session, coll_id, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await bulk_delete_collections(
            CollectionBulkDelete(collection_ids=[coll_id]), admin, db=session
        )

        assert await session.get(Collection, coll_id) is None
        src = await session.get(SourceImage, src_id)
        job = await session.get(BulkImportJob, job_id)
        assert src is not None and src.home_collection_id is None
        assert job is not None and job.home_collection_id is None


async def test_detach_terminal_home_writes_never_touches_active_rows(
    session_factory,
) -> None:
    """Defense in depth for the check-then-detach race (round-2 review): if
    an upload or import commits after ``collection_delete_blocker`` ran,
    the detach must leave that active row's destination alone — the
    RESTRICT key then blocks the delete instead of the worker homing
    restricted-destined images at the Browse root."""
    from app.collection_homes import detach_terminal_home_writes

    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        done_src = await _completed_upload(session, coll_id, admin_id)
        done_job = await _completed_job(session, coll_id, admin_id)
        active_src = SourceImage(
            original_filename=f"{TEST_PREFIX}active-{uuid4().hex[:8]}.png",
            stored_path="/data/source_images/active.png",
            status="processing",
            home_collection_id=coll_id,
            active=True,
        )
        session.add(active_src)
        await session.flush()
        active_src_id = active_src.id
        await session.commit()

        await detach_terminal_home_writes(session, coll_id)
        await session.commit()

        assert (await session.get(SourceImage, done_src)).home_collection_id is None
        assert (await session.get(BulkImportJob, done_job)).home_collection_id is None
        assert (
            await session.get(SourceImage, active_src_id)
        ).home_collection_id == coll_id


# ---------------------------------------------------------------------------
# Tile order: homed images are not Browse-root tiles
# ---------------------------------------------------------------------------


async def test_root_tile_scope_excludes_homed_images(session_factory) -> None:
    """``list_images`` defines the root as images with neither a category
    nor a home; the tile-order loaders must use the same predicate or a
    reorder naming only the real root tiles is rejected."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        root_id = await _new_image(session)
        coll_id = await _new_collection(session, admin_id)
        homed_id = await _homed_image(session, coll_id)
        await session.commit()

        _, _, image_ids = await load_scope_members(session, None)
        assert root_id in image_ids
        assert homed_id not in image_ids

        tiles = await load_scope_tiles(session, None)
        tile_ids = {t.id for t in tiles if t.type == "image"}
        assert root_id in tile_ids
        assert homed_id not in tile_ids


async def test_reorder_root_after_moving_image_into_collection(
    session_factory,
) -> None:
    """The review scenario end to end: move a root image into a collection,
    then reorder only the remaining root tiles — the request must validate
    (the moved image is no longer a root member)."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        moved_id = await _new_image(session)
        staying_id = await _new_image(session)
        await session.commit()
        admin = await _get_user(session, admin_id)

        await update_image(
            moved_id,
            ImageUpdate(home_collection_id=coll_id),
            _request(),
            admin,
            session,
        )

        # The moved image is no longer a root-scope member, so a reorder
        # naming exactly the remaining root tiles validates. (The shared
        # test database can hold residue root rows from other suites, so
        # the submitted list is derived from the loaders rather than
        # hard-coded.)
        cat_ids, _, image_ids = await load_scope_members(session, None)
        assert moved_id not in image_ids
        assert staying_id in image_ids
        revision_row = await session.get(TileOrderRevision, 0)
        expected = revision_row.revision if revision_row else 1

        response = await put_tile_order(
            TileOrderRequest(
                scope=TileOrderScope(parent_category_id=None),
                expected_revision=expected,
                items=[
                    *(TileOrderItemRef(type="category", id=c) for c in sorted(cat_ids)),
                    *(TileOrderItemRef(type="image", id=i) for i in sorted(image_ids)),
                ],
            ),
            admin,
            session,
        )

        assert moved_id not in {item.id for item in response.items}
        assert staying_id in {item.id for item in response.items}
