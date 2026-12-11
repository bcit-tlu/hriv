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
    COLLECTION_HOMES_DISABLED,
    INVALID_HOME_COLLECTION,
    MOVE_REQUIRED,
    validate_home_collection,
)
from app.database import settings
from app.models import (
    BulkImportJob,
    Category,
    Collection,
    CollectionImage,
    Image,
    Program,
    SourceImage,
    User,
    collection_owners,
)
from app.routers.bulk_import import (
    _get_or_create_bulk_source_image,
    bulk_import_images,
)
from app.routers.collections import (
    replace_collection_images,
    replace_collection_owners,
    update_collection,
)
from app.routers.images import bulk_update_images, replace_image, update_image
from app.routers.upload import upload_source_image
from app.schemas import (
    CollectionImagesUpdate,
    CollectionOwnersUpdate,
    CollectionUpdate,
    ImageBulkUpdate,
    ImageUpdate,
)

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)


@pytest.fixture(autouse=True)
def _collection_homes_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    """The write paths are flag-gated; the flag-off tests re-disable it."""
    monkeypatch.setattr(settings, "collection_homes_enabled", True)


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


async def test_validate_home_collection_flag_off_is_422(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Flag off: any request naming a collection home answers 422."""
    monkeypatch.setattr(settings, "collection_homes_enabled", False)
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await validate_home_collection(session, admin, coll_id)
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == COLLECTION_HOMES_DISABLED


# ---------------------------------------------------------------------------
# Move Image (PATCH /api/images/{id})
# ---------------------------------------------------------------------------


async def test_move_image_into_collection_appends_membership(
    session_factory,
) -> None:
    """Category-filed image → collection home: unfiled, homed, and appended
    to the end of the member order in the same transaction (rule 6)."""
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        cat_id = await _new_category(session)
        existing_id = await _new_image(session)
        img_id = await _new_image(session, category_id=cat_id)
        coll_id = await _new_collection(
            session, admin_id, member_image_ids=[existing_id]
        )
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


async def test_upload_home_flag_off_is_422(
    session_factory, tmp_path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "collection_homes_enabled", False)
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
        await session.commit()
        admin = await _get_user(session, admin_id)

        with pytest.raises(HTTPException) as exc_info:
            await _do_upload(
                session, admin, tmp_path, monkeypatch,
                home_collection_id=coll_id,
            )
        assert exc_info.value.status_code == 422
        assert exc_info.value.detail["code"] == COLLECTION_HOMES_DISABLED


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


async def test_bulk_import_home_flag_off_is_422(
    session_factory, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(settings, "collection_homes_enabled", False)
    async with session_factory() as session:
        admin_id = await _new_user(session, "admin")
        coll_id = await _new_collection(session, admin_id)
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
        assert exc_info.value.detail["code"] == COLLECTION_HOMES_DISABLED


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
    monkeypatch.setattr(settings, "access_levels_enabled", True)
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
    monkeypatch.setattr(settings, "access_levels_enabled", True)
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
    monkeypatch.setattr(settings, "access_levels_enabled", True)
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
