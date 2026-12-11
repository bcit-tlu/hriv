"""Tests for the images router endpoints."""

import errno
import json
from datetime import datetime, timezone
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from fastapi import FastAPI, HTTPException, UploadFile
from pydantic import ValidationError

import app.auth as auth
import app.recycle_bin as recycle_bin_module
from app.database import settings
from app.models import Category, Collection
from app.routers import images as images_router
from app.routers.images import (
    list_images,
    get_image,
    image_collections_map,
    list_image_collections,
    create_image,
    update_image,
    bulk_update_images,
    bulk_delete_images,
    delete_image,
    replace_image,
)
from app.schemas import ImageCreate, ImageUpdate, ImageBulkUpdate, ImageBulkDelete, ImageOut, SourceImageOut
from app.worker import EnqueueResult, TaskQueueUnavailableError


@pytest.fixture(autouse=True)
def _patch_browse_bump(monkeypatch: pytest.MonkeyPatch) -> None:
    """ browse_state.bump_browse_revision is a real DB helper; unit tests mock
    the DB layer, so stub the bump to avoid over-consumption of AsyncMock
    execute side effects and missing scalar_one() on return values. Delete
    behavior lives in app.recycle_bin (#2087), so the same collaborators are
    stubbed in both module namespaces.  """
    monkeypatch.setattr(
        images_router, "bump_browse_revision", AsyncMock(return_value=1)
    )
    monkeypatch.setattr(
        recycle_bin_module, "bump_browse_revision", AsyncMock(return_value=1)
    )
    # image_ids_in_collections queries collection membership (#1527);
    # default to "not a member" — tests override with their own return set.
    monkeypatch.setattr(
        images_router,
        "image_ids_in_collections",
        AsyncMock(return_value=set()),
    )
    monkeypatch.setattr(
        recycle_bin_module,
        "image_ids_in_collections",
        AsyncMock(return_value=set()),
    )
    monkeypatch.setattr(recycle_bin_module, "image_slot_thumbs", AsyncMock(return_value=[]))


def _make_image(
    id: int = 1,
    name: str = "test-img",
    category_id: int | None = None,
    active: bool = True,
    sort_order: int = 0,
) -> SimpleNamespace:
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=id,
        name=name,
        thumb="/thumb.jpg",
        tile_sources="/tiles/1",
        category_id=category_id,
        home_collection_id=None,
        copyright=None,
        description=None,
        instructor_note=None,
        active=active,
        sort_order=sort_order,
        metadata_=None,
        deleted_at=None,
        version=1,
        width=None,
        height=None,
        file_size=None,
        created_at=now,
        updated_at=now,
    )


def _make_user(
    role: str = "admin",
    programs: list | None = None,
    groups: list | None = None,
    metadata_: dict | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=1,
        role=role,
        email=f"{role}@example.com",
        programs=programs or [],
        groups=groups or [],
        metadata_=metadata_,
    )


def _mock_request(if_match: str | None = None) -> MagicMock:
    """Build a mock Request with headers for optimistic concurrency."""
    req = MagicMock()
    req.headers.get.side_effect = lambda key, default=None: (
        if_match if key == "If-Match" else default
    )
    return req


def _form_request(form: dict | None = None) -> MagicMock:
    """Mock Request whose parsed multipart form holds *form*."""
    req = MagicMock()
    req.form = AsyncMock(return_value=form or {})
    return req


def _images_test_app(user_role: str, db: AsyncMock) -> FastAPI:
    app = FastAPI()
    app.include_router(images_router.router, prefix="/api")

    async def override_db():
        yield db

    app.dependency_overrides[auth.get_current_user] = lambda: _make_user(user_role)
    app.dependency_overrides[images_router.get_db] = override_db
    return app


def _make_source(
    id: int,
    original_filename: str,
    image_id: int = 1,
    status: str = "completed",
    uploaded_by: int | None = 22,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=id,
        original_filename=original_filename,
        image_id=image_id,
        status=status,
        uploaded_by=uploaded_by,
    )


async def _request_source_info(
    role: str,
    image: SimpleNamespace | None,
    sources: list[SimpleNamespace],
    uploader: SimpleNamespace | None = None,
    category: SimpleNamespace | None = None,
) -> tuple[httpx.Response, AsyncMock]:
    db = AsyncMock()

    async def get(model, entity_id):
        if model is images_router.Image:
            return image
        if model is Category:
            return category
        if model is images_router.User:
            return uploader
        return None

    async def execute(stmt):
        sql = str(stmt.compile(compile_kwargs={"literal_binds": True}))
        assert "source_images.status = 'completed'" in sql
        assert "ORDER BY source_images.id DESC" in sql
        assert "LIMIT 1" in sql
        completed = [
            source
            for source in sources
            if source.image_id == image.id and source.status == "completed"
        ]
        latest = max(completed, key=lambda source: source.id, default=None)
        result = MagicMock()
        result.scalar_one_or_none.return_value = latest
        return result

    db.get = AsyncMock(side_effect=get)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock(side_effect=execute)
    transport = httpx.ASGITransport(app=_images_test_app(role, db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get("/api/images/1/source-info")
    return response, db



def _stmt_entity(stmt):
    """Entity a select targets, or None when the statement shape differs."""
    descriptions = getattr(stmt, "column_descriptions", None)
    if not descriptions:
        return None
    first = descriptions[0]
    return first.get("entity") if isinstance(first, dict) else None


def _execute_dispatch(mock_result):
    """Answer the endpoint's own queries with *mock_result*; the location
    resolver's ``select(Category)`` scan (#2095) reads empty instead."""
    async def _execute(stmt):
        if _stmt_entity(stmt) is Category:
            empty = MagicMock()
            empty.scalars.return_value.all.return_value = []
            return empty
        return mock_result

    return _execute

async def test_list_images_admin() -> None:
    imgs = [_make_image(id=1), _make_image(id=2)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))

    result = await list_images(_make_user("admin"), db=db)
    assert len(result) == 2


async def test_list_images_by_category() -> None:
    imgs = [_make_image(id=1, category_id=5)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))

    result = await list_images(_make_user(), category_id=5, db=db)
    assert len(result) == 1


async def test_list_images_uncategorized() -> None:
    imgs = [_make_image(id=1, category_id=None)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))

    result = await list_images(_make_user(), uncategorized=True, db=db)
    assert len(result) == 1


async def test_list_images_student_filters() -> None:
    imgs = [_make_image(id=1, active=True)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    # Visibility helpers need a categories query then the collection-home
    # scan (#2093); the location resolver (#2095) re-selects categories
    # after the list. Dispatch by statement shape — all category selects
    # read empty here (no exclusions, no homes).
    cat_result = MagicMock()
    cat_result.scalars.return_value.unique.return_value.all.return_value = []
    cat_result.scalars.return_value.all.return_value = []
    coll_result = MagicMock()
    coll_result.scalars.return_value.all.return_value = []

    async def execute_side_effect(stmt):
        entity = _stmt_entity(stmt)
        if entity is Category:
            return cat_result
        if entity is Collection:
            return coll_result
        return mock_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=execute_side_effect)

    result = await list_images(_make_user("student"), db=db)
    assert len(result) == 1


async def test_list_images_staff_unfiltered() -> None:
    """Staff take the unrestricted path — no visibility helper call, no
    active-only filter."""
    imgs = [_make_image(id=1, active=True), _make_image(id=2, active=False)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))

    result = await list_images(_make_user("staff"), db=db)
    assert len(result) == 2
    # Two queries: the list plus the location resolver's category scan
    # (#2095) — still no student visibility pre-queries.
    assert db.execute.await_count == 2


@pytest.mark.parametrize("role", ["admin", "instructor"])
async def test_list_images_includes_uploader_name_for_curators(role: str) -> None:
    """#1657: one extra query maps each image to its uploader's name."""
    images_result = MagicMock()
    images_result.scalars.return_value.all.return_value = [_make_image(id=1), _make_image(id=2)]
    names_result = MagicMock()
    names_result.all.return_value = [(1, "Mira Patel")]
    # The location resolver's category scan (#2095) runs last, reading empty.
    categories_result = MagicMock()
    categories_result.scalars.return_value.all.return_value = []
    db = AsyncMock()
    db.execute = AsyncMock(
        side_effect=[images_result, names_result, categories_result]
    )

    result = await list_images(_make_user(role), db=db)

    assert [item.uploaded_by_name for item in result] == ["Mira Patel", None]
    assert db.execute.await_count == 3


@pytest.mark.parametrize("role", ["student", "staff"])
async def test_list_images_omits_uploader_name_for_others(role: str) -> None:
    images_result = MagicMock()
    images_result.scalars.return_value.all.return_value = [_make_image(id=1)]
    categories_result = MagicMock()
    categories_result.scalars.return_value.unique.return_value.all.return_value = []
    # Students also pay the collection-home scan (#2093) before the list.
    collections_result = MagicMock()
    collections_result.scalars.return_value.all.return_value = []
    # The location resolver's category scan (#2095) runs last for everyone.
    resolver_categories = MagicMock()
    resolver_categories.scalars.return_value.all.return_value = []
    db = AsyncMock()
    db.execute = AsyncMock(
        side_effect=(
            [categories_result, collections_result, images_result, resolver_categories]
            if role == "student"
            else [images_result, resolver_categories]
        )
    )

    with patch.object(images_router, "uploader_names_by_image") as names:
        result = await list_images(_make_user(role), db=db)

    names.assert_not_called()
    assert result[0].uploaded_by_name is None


async def test_get_image_staff_inactive_visible() -> None:
    img = _make_image(active=False)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    result = await get_image(1, _make_user("staff"), db)
    assert result.name == "test-img"


async def test_get_image_staff_hidden_category_visible() -> None:
    img = _make_image(category_id=5)
    cat = SimpleNamespace(id=5, status="hidden", programs=[], groups=[], parent_id=None)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=lambda model, id_val: img if id_val == 1 else cat)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    result = await get_image(1, _make_user("staff"), db)
    assert result.name == "test-img"


async def test_get_image_found() -> None:
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    result = await get_image(1, _make_user(), db)
    assert result.name == "test-img"


@pytest.mark.parametrize(
    ("role", "expected_uploader"),
    [
        ("admin", "Uploader Name"),
        ("instructor", "Uploader Name"),
        ("staff", None),
        ("student", None),
    ],
)
async def test_get_image_source_info_role_gates_uploader_name(
    role: str, expected_uploader: str | None
) -> None:
    response, _db = await _request_source_info(
        role,
        _make_image(),
        [_make_source(1, "scan.tif")],
        SimpleNamespace(name="Uploader Name", role="student"),
    )

    assert response.status_code == 200
    assert response.json() == {
        "original_filename": "scan.tif",
        "file_type": "TIF",
        "uploaded_by_name": expected_uploader,
        "uploaded_by_role": "student" if expected_uploader is not None else None,
    }


async def test_get_image_source_info_returns_nulls_without_sources() -> None:
    response, _db = await _request_source_info("admin", _make_image(), [])

    assert response.status_code == 200
    assert response.json() == {
        "original_filename": None,
        "file_type": None,
        "uploaded_by_name": None,
        "uploaded_by_role": None,
    }


async def test_get_image_source_info_uses_latest_completed_source() -> None:
    sources = [
        _make_source(1, "older.jpeg"),
        _make_source(2, "pending.tif", status="pending"),
    ]

    pending_response, _db = await _request_source_info(
        "admin", _make_image(), sources, SimpleNamespace(name="Uploader Name", role="staff")
    )
    assert pending_response.json()["original_filename"] == "older.jpeg"
    assert pending_response.json()["file_type"] == "JPEG"

    sources.append(_make_source(3, "newest.tif"))
    completed_response, _db = await _request_source_info(
        "admin", _make_image(), sources, SimpleNamespace(name="Uploader Name", role="staff")
    )
    assert completed_response.json()["original_filename"] == "newest.tif"
    assert completed_response.json()["file_type"] == "TIF"


async def test_get_image_source_info_handles_missing_uploader_and_extension() -> None:
    response, db = await _request_source_info(
        "admin",
        _make_image(),
        [_make_source(1, "original scan", uploaded_by=None)],
    )

    assert response.status_code == 200
    assert response.json() == {
        "original_filename": "original scan",
        "file_type": None,
        "uploaded_by_name": None,
        "uploaded_by_role": None,
    }
    assert db.get.await_count == 1


async def test_get_image_source_info_returns_null_name_when_uploader_is_missing() -> None:
    response, db = await _request_source_info(
        "admin", _make_image(), [_make_source(1, "scan.tif")]
    )

    assert response.status_code == 200
    assert response.json()["uploaded_by_name"] is None
    assert db.get.await_count == 2


@pytest.mark.parametrize(
    ("image", "category"),
    [
        (None, None),
        (_make_image(active=False), None),
        (
            _make_image(category_id=5),
            SimpleNamespace(
                id=5,
                status="active",
                programs=[SimpleNamespace(id=10)],
                groups=[],
                parent_id=None,
            ),
        ),
    ],
    ids=("missing", "inactive", "category-restricted"),
)
async def test_get_image_source_info_hides_unavailable_images(
    image: SimpleNamespace | None, category: SimpleNamespace | None
) -> None:
    response, db = await _request_source_info(
        "student", image, [_make_source(1, "scan.tif")], category=category
    )

    assert response.status_code == 404
    db.execute.assert_not_awaited()


async def test_get_image_not_found() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    with pytest.raises(HTTPException) as exc:
        await get_image(999, _make_user(), db)
    assert exc.value.status_code == 404


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_get_image_deleted_is_404_for_every_role(role: str) -> None:
    """A binned image answers 404 exactly like a missing one (#2086)."""
    img = _make_image()
    img.deleted_at = datetime.now(timezone.utc)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    with pytest.raises(HTTPException) as exc:
        await get_image(1, _make_user(role), db)
    assert exc.value.status_code == 404


async def test_get_image_student_inactive() -> None:
    img = _make_image(active=False)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    with pytest.raises(HTTPException) as exc:
        await get_image(1, _make_user("student"), db)
    assert exc.value.status_code == 404


async def test_get_image_student_hidden_category() -> None:
    img = _make_image(category_id=5)
    cat = SimpleNamespace(id=5, status="hidden", programs=[], groups=[], parent_id=None)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=lambda model, id_val: img if id_val == 1 else cat)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    with pytest.raises(HTTPException) as exc:
        await get_image(1, _make_user("student"), db)
    assert exc.value.status_code == 404


async def test_get_image_student_visible_category() -> None:
    img = _make_image(category_id=5)
    cat = SimpleNamespace(id=5, status="active", programs=[], groups=[], parent_id=None)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=lambda model, id_val: img if id_val == 1 else cat)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    result = await get_image(1, _make_user("student"), db)
    assert result.name == "test-img"


async def test_get_image_student_program_restricted() -> None:
    prog = SimpleNamespace(id=10)
    img = _make_image(category_id=5)
    cat = SimpleNamespace(id=5, status="active", programs=[prog], groups=[], parent_id=None)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=lambda model, id_val: img if id_val == 1 else cat)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    with pytest.raises(HTTPException) as exc:
        await get_image(1, _make_user("student"), db)
    assert exc.value.status_code == 404


async def test_get_image_student_matching_program() -> None:
    prog = SimpleNamespace(id=10)
    img = _make_image(category_id=5)
    cat = SimpleNamespace(id=5, status="active", programs=[prog], groups=[], parent_id=None)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=lambda model, id_val: img if id_val == 1 else cat)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    result = await get_image(1, _make_user("student", programs=[prog]), db)
    assert result.name == "test-img"


async def test_get_image_student_uncategorized_visible() -> None:
    img = _make_image(category_id=None)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    result = await get_image(1, _make_user("student"), db)
    assert result.name == "test-img"


async def test_get_image_admin_sees_restricted() -> None:
    prog = SimpleNamespace(id=10)
    img = _make_image(category_id=5)
    cat = SimpleNamespace(id=5, status="active", programs=[prog], groups=[], parent_id=None)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=lambda model, id_val: img if id_val == 1 else cat)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    result = await get_image(1, _make_user("admin"), db)
    assert result.name == "test-img"


# ── list_image_collections (#1586) ────────────────────────────────────────
#
# Direct-call unit tests, so the response_model is not enforced and the DB
# layer is mocked. The visibility context and serializer are patched at the
# router boundary (their real behaviour is covered by the collections tests);
# these assert this endpoint's own wiring: the dark-launch gate, the reused
# image 404 gate, the membership query, and the can_view filter.


def _make_collection(
    id: int, name: str, visibility: str = "public"
) -> SimpleNamespace:
    return SimpleNamespace(id=id, name=name, visibility=visibility)


class _FakeViewerCtx:
    """Stand-in for ``_ViewerContext``: ``can_view`` hides private rows,
    mirroring the real gate's effect for a student."""

    def can_view(self, collection: SimpleNamespace) -> bool:
        return collection.visibility != "private"

    def can_view_image(self, img: SimpleNamespace) -> bool:
        return bool(img.active)


def _patch_collections_layer(
    monkeypatch: pytest.MonkeyPatch, *, enabled: bool = True
) -> None:
    monkeypatch.setattr(images_router.settings, "collections_enabled", enabled)
    monkeypatch.setattr(
        images_router,
        "_ViewerContext",
        SimpleNamespace(build=AsyncMock(return_value=_FakeViewerCtx())),
    )
    # Serialize to a thin object so order/name assertions don't need a full
    # CollectionSummaryOut; the real serializer is exercised elsewhere.
    monkeypatch.setattr(
        images_router,
        "collection_summary_out",
        lambda ctx, c: SimpleNamespace(id=c.id, name=c.name),
    )


def _db_returning_collections(
    img: SimpleNamespace | None, collections: list[SimpleNamespace]
) -> AsyncMock:
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    result = MagicMock()
    result.scalars.return_value.unique.return_value.all.return_value = collections
    db.execute = AsyncMock(return_value=result)
    return db


async def test_list_image_collections_admin_returns_all(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch)
    # Already name-ordered by the (mocked) query; endpoint passes them through.
    cols = [
        _make_collection(1, "Alpha"),
        _make_collection(2, "Beta"),
        _make_collection(3, "Gamma"),
    ]
    db = _db_returning_collections(_make_image(), cols)

    result = await list_image_collections(1, _make_user("admin"), db=db)
    assert [c.name for c in result] == ["Alpha", "Beta", "Gamma"]


async def test_list_image_collections_student_filters_private(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch)
    cols = [
        _make_collection(1, "Public one", visibility="public"),
        _make_collection(2, "Private one", visibility="private"),
    ]
    # Uncategorized image is visible to a student (passes the image gate).
    db = _db_returning_collections(_make_image(category_id=None), cols)

    result = await list_image_collections(1, _make_user("student"), db=db)
    assert [c.name for c in result] == ["Public one"]


async def test_list_image_collections_empty(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch)
    db = _db_returning_collections(_make_image(), [])

    result = await list_image_collections(1, _make_user("admin"), db=db)
    assert result == []


async def test_list_image_collections_missing_image_404(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch)
    db = _db_returning_collections(None, [])

    with pytest.raises(HTTPException) as exc:
        await list_image_collections(999, _make_user("admin"), db=db)
    assert exc.value.status_code == 404
    db.execute.assert_not_called()


async def test_list_image_collections_student_inactive_404(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch)
    db = _db_returning_collections(_make_image(active=False), [])

    with pytest.raises(HTTPException) as exc:
        await list_image_collections(1, _make_user("student"), db=db)
    assert exc.value.status_code == 404
    db.execute.assert_not_called()


async def test_list_image_collections_student_hidden_category_404(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch)
    img = _make_image(category_id=5)
    cat = SimpleNamespace(id=5, status="hidden", programs=[], groups=[], parent_id=None)
    db = AsyncMock()
    db.get = AsyncMock(side_effect=lambda model, id_val: img if id_val == 1 else cat)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock()

    with pytest.raises(HTTPException) as exc:
        await list_image_collections(1, _make_user("student"), db=db)
    assert exc.value.status_code == 404
    db.execute.assert_not_called()


async def test_list_image_collections_flag_off_404(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Dark-launch guard: 404 even for an admin, before any DB access, so the
    # endpoint is indistinguishable from an unknown route while collections
    # are disabled.
    _patch_collections_layer(monkeypatch, enabled=False)
    db = _db_returning_collections(_make_image(), [_make_collection(1, "Alpha")])

    with pytest.raises(HTTPException) as exc:
        await list_image_collections(1, _make_user("admin"), db=db)
    assert exc.value.status_code == 404
    db.get.assert_not_called()


# ── image_collections_map (Manage images Collections column) ────────────
#
# Same mocked-DB conventions as ``list_image_collections`` above: the
# visibility context is patched at the router boundary; these assert the
# membership grouping, the dual collection+image gate, and the flag gate.


def _db_returning_membership_rows(rows: list[tuple]) -> AsyncMock:
    """``db.execute`` whose result is the (image_id, image, collection)
    tuples the map query yields."""
    db = AsyncMock()
    result = MagicMock()
    result.all.return_value = rows
    db.execute = AsyncMock(return_value=result)
    return db


async def test_image_collections_map_groups_by_image(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch)
    img1, img2 = _make_image(id=1), _make_image(id=2)
    alpha, beta = _make_collection(1, "Alpha"), _make_collection(2, "Beta")
    db = _db_returning_membership_rows(
        [
            (1, img1, alpha),
            (1, img1, beta),
            (2, img2, alpha),
        ]
    )

    result = await image_collections_map(_make_user("admin"), db=db)

    assert {i: [c.name for c in refs] for i, refs in result.items()} == {
        1: ["Alpha", "Beta"],
        2: ["Alpha"],
    }
    assert result[1][0].id == 1


async def test_image_collections_map_drops_invisible_pairs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch)
    active, inactive = _make_image(id=1), _make_image(id=2, active=False)
    public, private = (
        _make_collection(1, "Pub", "public"),
        _make_collection(2, "Priv", "private"),
    )
    db = _db_returning_membership_rows(
        [
            (1, active, public),
            # Private collection drops for the student-role gate.
            (1, active, private),
            # Inactive image drops even though the collection is public.
            (2, inactive, public),
        ]
    )

    result = await image_collections_map(_make_user("student"), db=db)

    assert result == {1: [result[1][0]]}
    assert result[1][0].name == "Pub"


async def test_image_collections_map_flag_off_404(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _patch_collections_layer(monkeypatch, enabled=False)
    db = _db_returning_membership_rows([])

    with pytest.raises(HTTPException) as exc:
        await image_collections_map(_make_user("admin"), db=db)
    assert exc.value.status_code == 404
    db.execute.assert_not_called()


async def test_image_collections_map_route_reaches_handler(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """HTTP-level guard: ``/collections-map`` must not be shadowed by
    ``/{image_id}`` — a 422 would mean route-order regressed."""
    _patch_collections_layer(monkeypatch)
    db = _db_returning_membership_rows(
        [(1, _make_image(id=1), _make_collection(1, "Alpha"))]
    )
    transport = httpx.ASGITransport(app=_images_test_app("admin", db))
    async with httpx.AsyncClient(
        transport=transport, base_url="http://testserver"
    ) as client:
        response = await client.get("/api/images/collections-map")

    assert response.status_code == 200
    assert response.json() == {"1": [{"id": 1, "name": "Alpha"}]}


async def test_create_image_success() -> None:
    db = AsyncMock()
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageCreate(
        name="new-img",
        thumb="/thumb.jpg",
        tile_sources="/tiles/new",
    )
    result = await create_image(body, _make_user(), db)
    db.add.assert_called_once()


async def test_create_image_persists_description_and_instructor_note() -> None:
    db = AsyncMock()
    db.add = MagicMock()
    body = ImageCreate(
        name="new-img",
        thumb="/thumb.jpg",
        tile_sources="/tiles/new",
        description="public",
        instructor_note="staff only",
    )
    await create_image(body, _make_user(), db)
    img = db.add.call_args.args[0]
    assert (img.description, img.instructor_note) == ("public", "staff only")


async def test_create_image_legacy_note_alias() -> None:
    db = AsyncMock()
    db.add = MagicMock()
    body = ImageCreate(
        name="new-img",
        thumb="/thumb.jpg",
        tile_sources="/tiles/new",
        note="legacy note",
    )
    await create_image(body, _make_user(), db)
    img = db.add.call_args.args[0]
    assert img.description == "legacy note"


async def test_update_image_success() -> None:
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(name="updated")
    result = await update_image(1, body, _mock_request(), _make_user(), db)
    assert img.name == "updated"


async def test_update_image_normalizes_empty_note() -> None:
    img = _make_image()
    img.description = "existing note"
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(description="")
    await update_image(1, body, _mock_request(), _make_user(), db)
    assert img.description is None


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        ({"instructor_note": "new staff note"}, "new staff note"),
        ({"instructor_note": ""}, None),  # explicit empty clears
        ({"name": "renamed"}, "existing staff note"),  # omitted = unchanged
    ],
)
async def test_update_image_instructor_note(payload, expected) -> None:
    img = _make_image()
    img.instructor_note = "existing staff note"
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    await update_image(1, ImageUpdate(**payload), _mock_request(), _make_user(), db)

    assert img.instructor_note == expected


async def test_update_image_legacy_note_alias() -> None:
    """Pre-2.0.0 frontends send `note`; it must land on description and be
    echoed back under both keys."""
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    result = await update_image(
        1, ImageUpdate(note="Specimen from week 4"), _mock_request(), _make_user(), db
    )

    assert img.description == "Specimen from week 4"
    payload = json.loads(result.body)
    assert payload["description"] == "Specimen from week 4"
    assert payload["note"] == "Specimen from week 4"


async def test_update_image_legacy_note_clears_description() -> None:
    img = _make_image()
    img.description = "existing note"
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    await update_image(1, ImageUpdate(note=""), _mock_request(), _make_user(), db)

    assert img.description is None


def test_image_update_rejects_note_and_description() -> None:
    with pytest.raises(ValidationError):
        ImageUpdate(note="a", description="b")


def test_image_update_rejects_overlong_legacy_note() -> None:
    with pytest.raises(ValidationError):
        ImageUpdate(note="x" * 501)


def test_image_out_echoes_legacy_note() -> None:
    img = _make_image()
    img.description = "public text"
    out = ImageOut.model_validate(img)
    assert out.note == "public text"
    assert json.loads(out.model_dump_json())["note"] == "public text"


def test_source_image_out_echoes_legacy_note() -> None:
    now = datetime.now(timezone.utc)
    src = SimpleNamespace(
        id=1, original_filename="slide.svs", status="ready", progress=100,
        error_message=None, status_message=None, name="slide", category_id=None,
        copyright=None, description="public text", instructor_note=None,
        active=True, image_id=1, file_size=1, source_checksum=None,
        tile_settings_hash=None, tiles_generated_at=None,
        tile_cache_status="current", created_at=now, updated_at=now,
    )
    out = SourceImageOut.model_validate(src)
    assert out.note == "public text"


async def test_update_image_not_found() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    body = ImageUpdate(name="nope")
    with pytest.raises(HTTPException) as exc:
        await update_image(999, body, _mock_request(), _make_user(), db)
    assert exc.value.status_code == 404


async def test_update_image_deleted_is_404() -> None:
    """Metadata edits refuse a binned image (#2086)."""
    img = _make_image()
    img.deleted_at = datetime.now(timezone.utc)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    body = ImageUpdate(name="nope")
    with pytest.raises(HTTPException) as exc:
        await update_image(1, body, _mock_request(), _make_user(), db)
    assert exc.value.status_code == 404


async def test_update_image_with_metadata() -> None:
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(metadata_extra={"key": "val"})
    result = await update_image(1, body, _mock_request(), _make_user(), db)
    assert img.metadata_ == {"key": "val"}


async def test_update_image_if_match_success() -> None:
    """When If-Match matches the current version, the atomic CAS should
    succeed and the row's version should be incremented."""
    img = _make_image()
    img.version = 3

    cas_result = MagicMock()
    cas_result.rowcount = 1

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock(return_value=cas_result)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(name="updated")
    await update_image(1, body, _mock_request(if_match='"3"'), _make_user(), db)
    assert img.version == 4
    assert img.name == "updated"


async def test_update_image_if_match_stale_version() -> None:
    """When If-Match does not match the current version, the atomic CAS
    should return rowcount=0 and the handler should raise 409."""
    img = _make_image()
    img.version = 5

    cas_result = MagicMock()
    cas_result.rowcount = 0  # no row matched WHERE id=? AND version=?

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock(return_value=cas_result)
    db.commit = AsyncMock()

    body = ImageUpdate(name="should-not-apply")
    with pytest.raises(HTTPException) as exc:
        await update_image(1, body, _mock_request(if_match='"3"'), _make_user(), db)
    assert exc.value.status_code == 409
    # The in-memory image should not have been mutated
    assert img.name == "test-img"
    db.commit.assert_not_awaited()


async def test_update_image_noop_if_match_returns_current_version() -> None:
    """A no-op PATCH (e.g. merging locked_overlays=null onto empty metadata)
    with a matching If-Match must succeed without running the CAS UPDATE —
    a bulk UPDATE expires the ORM attributes, and serializing the expired
    object raised MissingGreenlet/500 before. Response still carries the
    unchanged version and serializes updated_at."""
    img = _make_image()
    img.version = 2

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock()
    db.scalar = AsyncMock(return_value=2)

    body = ImageUpdate(metadata_extra_merge={"locked_overlays": None})
    result = await update_image(1, body, _mock_request(if_match='"2"'), _make_user(), db)

    db.execute.assert_not_awaited()
    db.scalar.assert_awaited_once()
    db.commit.assert_not_awaited()
    assert img.version == 2
    assert result.headers["etag"] == '"2"'
    # Body must serialize cleanly, including updated_at.
    payload = json.loads(result.body)
    assert payload["version"] == 2
    assert payload["updated_at"] is not None


async def test_update_image_noop_if_match_stale_version() -> None:
    """A no-op PATCH with a stale If-Match still 409s — the CAS is skipped
    but the fresh version read guards the conflict."""
    img = _make_image()
    img.version = 5

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock()
    db.scalar = AsyncMock(return_value=5)

    body = ImageUpdate(metadata_extra_merge={"locked_overlays": None})
    with pytest.raises(HTTPException) as exc:
        await update_image(1, body, _mock_request(if_match='"3"'), _make_user(), db)
    assert exc.value.status_code == 409
    db.execute.assert_not_awaited()


async def test_update_image_noop_if_match_concurrent_commit_409() -> None:
    """If a concurrent client bumps the version between our db.get and the
    no-op check, the fresh version read sees it and the stale If-Match
    still 409s."""
    img = _make_image()
    img.version = 3

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock()
    db.scalar = AsyncMock(return_value=4)  # concurrent commit moved it on

    body = ImageUpdate(metadata_extra_merge={"locked_overlays": None})
    with pytest.raises(HTTPException) as exc:
        await update_image(1, body, _mock_request(if_match='"3"'), _make_user(), db)
    assert exc.value.status_code == 409
    db.scalar.assert_awaited_once()
    db.execute.assert_not_awaited()


async def test_update_image_noop_if_match_image_deleted_404() -> None:
    """If the row is deleted between our db.get and the no-op check, the
    version SELECT returns no row and the request 404s rather than 500ing."""
    img = _make_image()
    img.version = 3

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock()
    db.scalar = AsyncMock(return_value=None)

    body = ImageUpdate(metadata_extra_merge={"locked_overlays": None})
    with pytest.raises(HTTPException) as exc:
        await update_image(1, body, _mock_request(if_match='"3"'), _make_user(), db)
    assert exc.value.status_code == 404
    db.execute.assert_not_awaited()


async def test_update_image_dirty_if_match_still_bumps() -> None:
    """A dirty PATCH with a matching If-Match still runs the CAS and
    increments the version."""
    img = _make_image()
    img.version = 3

    cas_result = MagicMock()
    cas_result.rowcount = 1

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.execute = AsyncMock(return_value=cas_result)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(description="new note")
    await update_image(1, body, _mock_request(if_match='"3"'), _make_user(), db)
    db.execute.assert_awaited_once()
    assert img.version == 4


async def test_update_image_if_match_invalid() -> None:
    """A non-integer If-Match value should be rejected with 400."""
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    body = ImageUpdate(name="x")
    with pytest.raises(HTTPException) as exc:
        await update_image(1, body, _mock_request(if_match="not-a-number"), _make_user(), db)
    assert exc.value.status_code == 400


async def test_bulk_update_images_success() -> None:
    imgs = [_make_image(id=1), _make_image(id=2)]

    call_count = 0

    async def mock_execute(stmt):
        nonlocal call_count
        call_count += 1
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = imgs
        return mock_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=mock_execute)
    db.commit = AsyncMock()

    body = ImageBulkUpdate(image_ids=[1, 2], copyright="CC")
    result = await bulk_update_images(body, _make_user(), db)

    for img in imgs:
        assert img.copyright == "CC"


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        ({"instructor_note": "shared staff note"}, "shared staff note"),
        ({"copyright": "CC"}, "existing staff note"),  # omitted = no change
    ],
)
async def test_bulk_update_images_instructor_note(payload, expected) -> None:
    imgs = [_make_image(id=1), _make_image(id=2)]
    for img in imgs:
        img.instructor_note = "existing staff note"
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))

    await bulk_update_images(ImageBulkUpdate(image_ids=[1, 2], **payload), _make_user(), db)

    assert [img.instructor_note for img in imgs] == [expected, expected]


async def test_bulk_update_images_legacy_note_alias() -> None:
    imgs = [_make_image(id=1), _make_image(id=2)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))

    await bulk_update_images(
        ImageBulkUpdate(image_ids=[1, 2], note="shared note"), _make_user(), db
    )

    assert [img.description for img in imgs] == ["shared note", "shared note"]


async def test_bulk_update_images_category_move_bumps_scopes() -> None:
    """A bulk category move must invalidate source and destination scopes."""
    imgs = [_make_image(id=1, category_id=None), _make_image(id=2, category_id=3)]

    async def mock_execute(stmt):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = imgs
        return mock_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=mock_execute)
    db.commit = AsyncMock()

    body = ImageBulkUpdate(image_ids=[1, 2], category_id=7)
    with patch("app.routers.images.bump_scopes", new=AsyncMock()) as bump:
        await bulk_update_images(body, _make_user(), db)

    bump.assert_awaited_once()
    assert bump.await_args.args[1] == {0, 3, 7}


async def test_bulk_update_images_metadata_only_does_not_bump_scopes() -> None:
    imgs = [_make_image(id=1)]

    async def mock_execute(stmt):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = imgs
        return mock_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=mock_execute)
    db.commit = AsyncMock()

    body = ImageBulkUpdate(image_ids=[1], copyright="CC")
    with patch("app.routers.images.bump_scopes", new=AsyncMock()) as bump:
        await bulk_update_images(body, _make_user(), db)

    bump.assert_not_awaited()


async def test_bulk_update_images_unchanged_category_does_not_bump_scopes() -> None:
    """Echoing the images' current category back must not bump revisions."""
    imgs = [_make_image(id=1, category_id=7), _make_image(id=2, category_id=7)]

    async def mock_execute(stmt):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = imgs
        return mock_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=mock_execute)
    db.commit = AsyncMock()

    body = ImageBulkUpdate(image_ids=[1, 2], category_id=7)
    with patch("app.routers.images.bump_scopes", new=AsyncMock()) as bump:
        await bulk_update_images(body, _make_user(), db)

    bump.assert_not_awaited()


async def test_bulk_update_images_partial_move_bumps_only_moved_sources() -> None:
    """Only images actually changing category contribute source scopes."""
    imgs = [_make_image(id=1, category_id=7), _make_image(id=2, category_id=3)]

    async def mock_execute(stmt):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = imgs
        return mock_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=mock_execute)
    db.commit = AsyncMock()

    body = ImageBulkUpdate(image_ids=[1, 2], category_id=7)
    with patch("app.routers.images.bump_scopes", new=AsyncMock()) as bump:
        await bulk_update_images(body, _make_user(), db)

    bump.assert_awaited_once()
    assert bump.await_args.args[1] == {3, 7}


async def test_bulk_update_images_noop_does_not_advance_versions_or_browse() -> None:
    """A no-op bulk edit on categorized images must not bump versions or browse_state,
    otherwise the tree can 304 with stale (too-low) versions and the next edit 409s."""
    imgs = [
        _make_image(id=1, category_id=7, active=True),
        _make_image(id=2, category_id=7, active=True),
    ]
    original_versions = [img.version for img in imgs]

    async def mock_execute(stmt):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = imgs
        return mock_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=mock_execute)
    db.commit = AsyncMock()

    body = ImageBulkUpdate(image_ids=[1, 2], category_id=7, active=True)
    with patch("app.routers.images.bump_scopes", new=AsyncMock()) as bump:
        await bulk_update_images(body, _make_user(), db)

    bump.assert_not_awaited()
    images_router.bump_browse_revision.assert_not_awaited()
    db.commit.assert_awaited_once()
    for img, version in zip(imgs, original_versions):
        assert img.version == version


async def test_update_image_unchanged_ordering_fields_do_not_bump_scopes() -> None:
    """Edit dialogs echo category_id/sort_order back on every save; bumping on
    presence alone would 409 clients whose cached revision is still accurate."""
    img = _make_image(category_id=7, sort_order=2)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(name="renamed", category_id=7, sort_order=2)
    with patch("app.routers.images.bump_scopes", new=AsyncMock()) as bump:
        await update_image(1, body, _mock_request(), _make_user(), db)

    bump.assert_not_awaited()


async def test_update_image_category_change_bumps_both_scopes() -> None:
    img = _make_image(category_id=7)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(category_id=3)
    with patch("app.routers.images.bump_scopes", new=AsyncMock()) as bump:
        await update_image(1, body, _mock_request(), _make_user(), db)

    bump.assert_awaited_once()
    assert bump.await_args.args[1] == {7, 3}


async def test_bulk_update_images_not_found() -> None:
    imgs = [_make_image(id=1)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))

    body = ImageBulkUpdate(image_ids=[1, 2, 3])
    with pytest.raises(HTTPException) as exc:
        await bulk_update_images(body, _make_user(), db)
    assert exc.value.status_code == 404


async def test_bulk_delete_images_success(caplog: pytest.LogCaptureFixture) -> None:
    """Bulk delete bins the rows — no db.delete, soft-delete log entries."""
    caplog.set_level("INFO", logger="app.recycle_bin")
    imgs = [_make_image(id=1, name="first"), _make_image(id=2, name="second")]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))
    db.delete = AsyncMock()
    db.commit = AsyncMock()

    body = ImageBulkDelete(image_ids=[1, 2])
    await bulk_delete_images(body, _make_user(), db=db)
    db.delete.assert_not_called()
    assert all(img.deleted_at is not None for img in imgs)
    assert all(img.deleted_by_user_id == 1 for img in imgs)
    deleted_logs = [record for record in caplog.records if record.message == "Image deleted"]
    assert [(getattr(record, "image.id"), getattr(record, "image.name")) for record in deleted_logs] == [
        (1, "first"),
        (2, "second"),
    ]
    assert all(getattr(record, "image.soft_delete") is True for record in deleted_logs)
    assert all(getattr(record, "user.id") == 1 for record in deleted_logs)
    assert all(getattr(record, "event.synthetic") is False for record in deleted_logs)
    assert all(getattr(record, "event.client_synthetic") is False for record in deleted_logs)


async def test_bulk_delete_images_not_found() -> None:
    imgs = [_make_image(id=1)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))

    body = ImageBulkDelete(image_ids=[1, 2, 3])
    with pytest.raises(HTTPException) as exc:
        await bulk_delete_images(body, _make_user(), db=db)
    assert exc.value.status_code == 404


async def test_update_image_metadata_extra_merge_sets_key() -> None:
    """metadata_extra_merge should merge keys into existing metadata."""
    img = _make_image()
    img.metadata_ = {"existing": "value"}
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(metadata_extra_merge={"locked_overlays": [{"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4}]})
    await update_image(1, body, _mock_request(), _make_user(), db)
    assert img.metadata_["existing"] == "value"
    assert img.metadata_["locked_overlays"] == [{"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.4}]


async def test_update_image_metadata_extra_merge_deletes_key() -> None:
    """metadata_extra_merge with None value should remove the key."""
    img = _make_image()
    img.metadata_ = {"locked_overlays": [{"x": 0, "y": 0, "w": 1, "h": 1}], "other": "data"}
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(metadata_extra_merge={"locked_overlays": None})
    await update_image(1, body, _mock_request(), _make_user(), db)
    assert "locked_overlays" not in img.metadata_
    assert img.metadata_["other"] == "data"


async def test_update_image_metadata_extra_merge_empty_result_sets_none() -> None:
    """When merge removes the last key, metadata should become None."""
    img = _make_image()
    img.metadata_ = {"locked_overlays": [{"x": 0, "y": 0, "w": 1, "h": 1}]}
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(metadata_extra_merge={"locked_overlays": None})
    await update_image(1, body, _mock_request(), _make_user(), db)
    assert img.metadata_ is None


async def test_update_image_metadata_extra_merge_from_empty() -> None:
    """Merge should work when existing metadata is None."""
    img = _make_image()
    img.metadata_ = None
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(metadata_extra_merge={"canvas_annotations": [{"type": "rect"}]})
    await update_image(1, body, _mock_request(), _make_user(), db)
    assert img.metadata_ == {"canvas_annotations": [{"type": "rect"}]}


async def test_delete_image_success(caplog: pytest.LogCaptureFixture) -> None:
    """Delete bins the row — no db.delete, no thumbnail cleanup."""
    caplog.set_level("INFO", logger="app.recycle_bin")
    img = _make_image(name="deleted-image")
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.delete = AsyncMock()
    db.commit = AsyncMock()

    await delete_image(1, _make_user(), db=db)
    db.delete.assert_not_called()
    assert img.deleted_at is not None
    assert img.deleted_by_user_id == 1
    assert img.deleted_from_label is None  # uncategorized: no label
    db.commit.assert_awaited_once()
    [deleted_log] = [record for record in caplog.records if record.message == "Image deleted"]
    assert getattr(deleted_log, "image.soft_delete") is True
    assert getattr(deleted_log, "event.name") == "image.deleted"
    assert getattr(deleted_log, "event.outcome") == "success"
    assert getattr(deleted_log, "image.id") == 1
    assert getattr(deleted_log, "image.name") == "deleted-image"
    assert getattr(deleted_log, "user.role") == "admin"
    assert getattr(deleted_log, "user.id") == 1
    assert getattr(deleted_log, "event.synthetic") is False
    assert getattr(deleted_log, "event.client_synthetic") is False


async def test_delete_image_success_synthetic_user(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level("INFO", logger="app.recycle_bin")
    img = _make_image(name="deleted-image")
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.delete = AsyncMock()
    db.commit = AsyncMock()

    await delete_image(1, _make_user(metadata_={"synthetic": True}), db=db)
    [deleted_log] = [record for record in caplog.records if record.message == "Image deleted"]
    assert getattr(deleted_log, "event.synthetic") is True
    assert getattr(deleted_log, "event.client_synthetic") is False


async def test_delete_image_success_client_synthetic(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level("INFO", logger="app.recycle_bin")
    img = _make_image(name="deleted-image")
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.delete = AsyncMock()
    db.commit = AsyncMock()

    await delete_image(1, _make_user(), x_client_synthetic=True, db=db)
    [deleted_log] = [record for record in caplog.records if record.message == "Image deleted"]
    assert getattr(deleted_log, "event.synthetic") is False
    assert getattr(deleted_log, "event.client_synthetic") is True


async def test_delete_image_not_found() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    with pytest.raises(HTTPException) as exc:
        await delete_image(999, _make_user(), db=db)
    assert exc.value.status_code == 404


async def test_delete_image_deleted_is_404() -> None:
    """Re-deleting a binned image answers 404 — it is already gone (#2086)."""
    img = _make_image()
    img.deleted_at = datetime.now(timezone.utc)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    with pytest.raises(HTTPException) as exc:
        await delete_image(1, _make_user(), db=db)
    assert exc.value.status_code == 404


async def test_delete_image_soft_delete_snapshots_category_path() -> None:
    img = _make_image(category_id=5)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.delete = AsyncMock()
    db.commit = AsyncMock()
    path_result = MagicMock()
    path_result.__iter__.return_value = iter(
        [SimpleNamespace(id=5, path="Hematology › Blood films")]
    )
    db.execute = AsyncMock(return_value=path_result)

    await delete_image(1, _make_user(), db=db)

    assert img.deleted_from_label == "Hematology › Blood films"
    assert img.category_id == 5  # kept so Restore knows the original home


async def test_delete_image_endpoint_allows_instructor() -> None:
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.delete = AsyncMock()
    db.commit = AsyncMock()

    transport = httpx.ASGITransport(app=_images_test_app("instructor", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.delete("/api/images/1")

    assert response.status_code == 204
    db.get.assert_awaited_once()
    db.delete.assert_not_called()
    assert img.deleted_at is not None
    db.commit.assert_awaited_once()


async def test_delete_image_endpoint_rejects_student() -> None:
    db = AsyncMock()

    transport = httpx.ASGITransport(app=_images_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.delete("/api/images/1")

    assert response.status_code == 403
    db.get.assert_not_called()


async def test_bulk_delete_images_endpoint_allows_instructor() -> None:
    imgs = [_make_image(id=1), _make_image(id=2)]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = imgs

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))
    db.delete = AsyncMock()
    db.commit = AsyncMock()

    transport = httpx.ASGITransport(app=_images_test_app("instructor", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.request(
            "DELETE",
            "/api/images/bulk",
            json={"image_ids": [1, 2]},
        )

    assert response.status_code == 204
    db.delete.assert_not_called()
    assert all(img.deleted_at is not None for img in imgs)
    db.commit.assert_awaited_once()


async def test_bulk_delete_images_endpoint_rejects_student() -> None:
    db = AsyncMock()

    transport = httpx.ASGITransport(app=_images_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.request(
            "DELETE",
            "/api/images/bulk",
            json={"image_ids": [1, 2]},
        )

    assert response.status_code == 403
    db.execute.assert_not_called()


# ── Replace Image tests ──────────────────────────────────


def _make_source_image(id: int = 10, image_id: int = 1) -> SimpleNamespace:
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=id,
        original_filename="replacement.jpg",
        stored_path="/data/source_images/abc.jpg",
        status="pending",
        progress=0,
        error_message=None,
        status_message=None,
        name="test-img",
        category_id=None,
        copyright=None,
        description=None,
        instructor_note=None,
        active=True,
        image_id=image_id,
        file_size=1024,
        created_at=now,
        updated_at=now,
    )


def _make_upload_file(
    filename: str = "test.jpg", content_type: str = "image/jpeg",
) -> UploadFile:
    return UploadFile(
        file=BytesIO(b"fake-image-data"),
        filename=filename,
        headers=MagicMock(get=lambda k, d=None: content_type if k == "content-type" else d),
    )


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_success(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """Replacement endpoint creates SourceImage and enqueues processing."""
    mock_enqueue = AsyncMock(return_value=EnqueueResult("queued", "submitted"))
    mock_process = MagicMock()

    img = _make_image()
    src = _make_source_image()

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock(side_effect=lambda obj: setattr(obj, "id", src.id))

    background_tasks = MagicMock()
    file = _make_upload_file()

    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=mock_process),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }):
        result = await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )

    db.add.assert_called_once()
    db.commit.assert_awaited()
    mock_enqueue.assert_awaited_once()
    assert result.original_filename == "test.jpg"
    assert result.status == "pending"
    src = db.add.call_args.args[0]
    assert src.uploaded_by == 1


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_normalizes_original_filename(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """The replacement path stores a normalized client-supplied filename."""
    mock_enqueue = AsyncMock(return_value=EnqueueResult("queued", "submitted"))

    db = AsyncMock()
    db.get = AsyncMock(return_value=_make_image())
    db.add = MagicMock()
    db.refresh = AsyncMock()

    file = _make_upload_file(filename="../tmp/<img src=x>\n.jpg")

    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=MagicMock()),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }):
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=MagicMock(),
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )

    src = db.add.call_args.args[0]
    assert src.original_filename == "<img src=x> .jpg"


async def test_replace_image_rejects_oversized_file(tmp_path) -> None:
    """A replacement streamed past UPLOAD_MAX_BYTES gets a 413 (#1432).

    Same shared staging cap as the upload route; the partially written
    staging artifact is discarded.
    """
    file = AsyncMock()
    file.filename = "big.png"
    file.content_type = "image/png"
    file.read = AsyncMock(side_effect=[b"aa", b"bb", b"cc", b""])

    db = AsyncMock()
    db.get = AsyncMock(return_value=_make_image())

    with (
        patch("app.routers.images.settings") as mock_settings,
        patch("app.upload_staging.UPLOAD_MAX_BYTES", 4),
    ):
        mock_settings.source_images_dir = str(tmp_path)
        with pytest.raises(HTTPException) as exc:
            await replace_image(
                image_id=1,
                file=file,
                background_tasks=MagicMock(),
                request=_form_request(),
                _user=_make_user(),
                db=db,
            )
    assert exc.value.status_code == 413
    assert "per-upload size limit" in exc.value.detail
    assert list(tmp_path.iterdir()) == []


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_fallback_to_background_tasks(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """When arq enqueue fails, replacement falls back to BackgroundTasks."""
    mock_enqueue = AsyncMock(return_value=EnqueueResult("fallback", "queue_unavailable"))
    mock_process = MagicMock()

    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock()

    background_tasks = MagicMock()
    file = _make_upload_file()

    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=mock_process),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }):
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )

    background_tasks.add_task.assert_called_once()


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_applies_metadata_updates(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """Multipart metadata updates are applied before creating the SourceImage."""
    mock_enqueue = AsyncMock(return_value=EnqueueResult("queued", "submitted"))
    img = _make_image(name="old-name", category_id=7, active=True)

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock()

    background_tasks = MagicMock()
    file = _make_upload_file(filename="updated.png", content_type="image/png")

    # The revision lock must be taken while the session is still clean
    # (revision-then-rows lock order, docs/tile-ordering.md): no image
    # field may have been assigned before bump_scopes runs.
    state_at_bump: dict[str, object] = {}

    async def record_state(_db: object, _scopes: object) -> None:
        state_at_bump["name"] = img.name
        state_at_bump["category_id"] = img.category_id

    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=MagicMock()),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }), patch(
        "app.routers.images.bump_scopes", new=AsyncMock(side_effect=record_state)
    ) as bump:
        result = await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
            name="renamed",
            category_id="",
            copyright="",
            description="updated note",
            instructor_note="updated staff note",
            active="0",
            metadata_extra='{"source":"upload"}',
        )

    assert img.name == "renamed"
    assert img.category_id is None
    assert img.copyright is None
    assert img.description == "updated note"
    assert img.instructor_note == "updated staff note"
    assert img.active is False
    assert img.metadata_ == {"source": "upload"}
    assert img.version == 2
    assert result.name == "renamed"
    assert result.category_id is None
    assert result.active is False
    # Category changed 7 -> None: both scopes' revisions must be bumped.
    bump.assert_awaited_once()
    assert bump.await_args.args[1] == {7, 0}
    # Lock taken before any row mutation (clean session at bump time).
    assert state_at_bump == {"name": "old-name", "category_id": 7}


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_rejection_preserves_metadata_and_version(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """Required-mode queue rejection leaves the target image unchanged."""
    mock_enqueue = AsyncMock(
        side_effect=TaskQueueUnavailableError("queue_unavailable"),
    )
    img = _make_image(name="original", category_id=7, active=True)
    img.copyright = "Original copyright"
    img.description = "Original note"
    img.instructor_note = "Original staff note"
    img.metadata_ = {
        "keep": "this",
        "canvas_annotations": [{"type": "rect"}],
    }
    original = {
        key: getattr(img, key)
        for key in (
            "name",
            "category_id",
            "copyright",
            "description",
            "instructor_note",
            "active",
            "metadata_",
            "version",
        )
    }

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock(side_effect=lambda obj: setattr(obj, "id", 2))
    db.execute = AsyncMock(return_value=SimpleNamespace(rowcount=1))
    db.expire = MagicMock()
    background_tasks = MagicMock()

    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=MagicMock()),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }), patch(
        "app.routers.images.bump_scopes",
        new=AsyncMock(),
    ):
        with pytest.raises(TaskQueueUnavailableError):
            await replace_image(
                image_id=1,
                file=_make_upload_file(filename="rejected.png", content_type="image/png"),
                background_tasks=background_tasks,
                request=_form_request(),
                _user=_make_user(),
                db=db,
                name="new-name",
                category_id="9",
                copyright="New copyright",
                description="New note",
                instructor_note="New staff note",
                active="0",
                metadata_extra='{"replace": "me"}',
            )

    db.expire.assert_called_once_with(img)
    restore_statement = db.execute.await_args.args[0]
    restore_values = restore_statement.compile().params
    assert restore_values["name"] == original["name"]
    assert restore_values["category_id"] == original["category_id"]
    assert restore_values["copyright"] == original["copyright"]
    assert restore_values["description"] == original["description"]
    assert restore_values["instructor_note"] == original["instructor_note"]
    assert restore_values["active"] == original["active"]
    assert restore_values["metadata"] == original["metadata_"]
    assert restore_values["version"] == original["version"]
    background_tasks.add_task.assert_not_called()


@pytest.mark.parametrize("recovery_succeeds", [True, False])
@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_rejection_uses_fresh_session_when_bookkeeping_fails(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
    recovery_succeeds: bool,
) -> None:
    """A failed original-session write still terminalizes the source row."""
    mock_enqueue = AsyncMock(
        side_effect=TaskQueueUnavailableError("queue_unavailable"),
    )
    img = _make_image(name="original", category_id=7, active=True)
    img.metadata_ = {"keep": "this"}

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock(side_effect=lambda obj: setattr(obj, "id", 3))
    db.commit = AsyncMock(side_effect=[None, RuntimeError("connection lost"), None])
    db.rollback = AsyncMock()
    db.execute = AsyncMock(return_value=SimpleNamespace(rowcount=1))
    db.expire = MagicMock()

    recovery_db = AsyncMock()
    recovery_db.execute = AsyncMock()
    recovery_db.commit = AsyncMock(
        side_effect=None if recovery_succeeds else RuntimeError("recovery lost"),
    )
    recovery_db.__aenter__ = AsyncMock(return_value=recovery_db)
    recovery_db.__aexit__ = AsyncMock(return_value=False)

    background_tasks = MagicMock()
    unlink = MagicMock()

    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=MagicMock()),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }), patch(
        "app.routers.images.bump_scopes",
        new=AsyncMock(),
    ), patch(
        "app.routers.images.async_session",
        return_value=recovery_db,
    ), patch(
        "app.routers.images.os.unlink",
        new=unlink,
    ):
        with pytest.raises(TaskQueueUnavailableError):
            await replace_image(
                image_id=1,
                file=_make_upload_file(filename="rejected.png", content_type="image/png"),
                background_tasks=background_tasks,
                request=_form_request(),
                _user=_make_user(),
                db=db,
            )

    recovery_db.execute.assert_awaited_once()
    recovery_db.commit.assert_awaited_once()
    # The committed failed row owns stored_path, so the file is retained
    # (#1248): an owned file must never be unlinked.
    unlink.assert_not_called()
    background_tasks.add_task.assert_not_called()


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_unchanged_category_does_not_bump_scopes(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """Echoing the current category_id back on replace must not bump revisions."""
    mock_enqueue = AsyncMock(return_value=EnqueueResult("queued", "submitted"))
    img = _make_image(category_id=7)

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock()

    background_tasks = MagicMock()
    file = _make_upload_file()

    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=MagicMock()),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }), patch("app.routers.images.bump_scopes", new=AsyncMock()) as bump:
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
            category_id="7",
        )

    assert img.category_id == 7
    bump.assert_not_awaited()


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_empty_values_clear_both_notes(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """Explicit empty description/instructor_note on replace erase both."""
    mock_enqueue = AsyncMock(return_value=EnqueueResult("queued", "submitted"))
    img = _make_image()
    img.description = "existing note"
    img.instructor_note = "existing staff note"

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock()

    background_tasks = MagicMock()
    file = _make_upload_file()

    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=MagicMock()),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }):
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
            description="",
            instructor_note="",
        )

    assert img.description is None
    assert img.instructor_note is None


@pytest.mark.parametrize(
    ("form", "expected"),
    [
        # Explicit empty fields clear the stored values.
        (
            {"description": "", "instructor_note": "", "copyright": "", "category_id": ""},
            (None, None, None, None),
        ),
        # Omitted fields leave them untouched.
        ({"name": "renamed"}, ("old description", "old staff note", "old copyright", 7)),
    ],
)
@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_http_empty_vs_omitted_fields(
    mock_open, mock_makedirs, mock_replace, mock_getsize, form, expected
) -> None:
    """Over real multipart parsing, "" clears and an omitted field is kept.

    FastAPI coerces an empty form value to the parameter default (``None``),
    so this guards the endpoint's recovery of explicit empty fields.
    """
    img = _make_image(category_id=7)
    img.description = "old description"
    img.instructor_note = "old staff note"
    img.copyright = "old copyright"

    def _refresh(obj, *_args, **_kwargs):
        obj.id = 10
        obj.progress = 0
        obj.created_at = obj.updated_at = datetime.now(timezone.utc)

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock(side_effect=_refresh)
    mock_enqueue = AsyncMock(return_value=EnqueueResult("queued", "submitted"))

    transport = httpx.ASGITransport(app=_images_test_app("admin", db))
    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=MagicMock()),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }), patch("app.routers.images.bump_scopes", new=AsyncMock()):
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/images/1/replace",
                files={"file": ("new.png", b"png-bytes", "image/png")},
                data=form,
            )

    assert resp.status_code == 201, resp.text
    assert (
        img.description, img.instructor_note, img.copyright, img.category_id
    ) == expected


@pytest.mark.parametrize(
    ("form", "status", "expected"),
    [
        # Pre-2.0.0 frontends send `note`; it lands on description.
        ({"note": "legacy note"}, 201, "legacy note"),
        ({"note": ""}, 201, None),
        # Sending both fields is rejected, not silently resolved.
        ({"note": "a", "description": "b"}, 400, "old description"),
    ],
)
@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_http_legacy_note_field(
    mock_open, mock_makedirs, mock_replace, mock_getsize, form, status, expected
) -> None:
    img = _make_image()
    img.description = "old description"

    def _refresh(obj, *_args, **_kwargs):
        obj.id = 10
        obj.progress = 0
        obj.created_at = obj.updated_at = datetime.now(timezone.utc)

    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.add = MagicMock()
    db.refresh = AsyncMock(side_effect=_refresh)
    mock_enqueue = AsyncMock(return_value=EnqueueResult("queued", "submitted"))

    transport = httpx.ASGITransport(app=_images_test_app("admin", db))
    with patch.dict("sys.modules", {
        "app.processing": MagicMock(process_replace_image=MagicMock()),
        "app.worker": MagicMock(enqueue_replace_image=mock_enqueue),
    }), patch("app.routers.images.bump_scopes", new=AsyncMock()):
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            resp = await client.post(
                "/api/images/1/replace",
                files={"file": ("new.png", b"png-bytes", "image/png")},
                data=form,
            )

    assert resp.status_code == status, resp.text
    assert img.description == expected


async def test_replace_image_not_found() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    file = _make_upload_file()
    background_tasks = MagicMock()

    with pytest.raises(HTTPException) as exc:
        await replace_image(
            image_id=999,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )
    assert exc.value.status_code == 404


async def test_replace_image_deleted_is_404() -> None:
    """Replacement refuses a binned image (#2086)."""
    img = _make_image()
    img.deleted_at = datetime.now(timezone.utc)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    file = _make_upload_file()
    background_tasks = MagicMock()

    with pytest.raises(HTTPException) as exc:
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )
    assert exc.value.status_code == 404


async def test_replace_image_invalid_file() -> None:
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    file = _make_upload_file(filename="doc.pdf", content_type="application/pdf")
    background_tasks = MagicMock()

    with pytest.raises(HTTPException) as exc:
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )
    assert exc.value.status_code == 400
    assert "image" in exc.value.detail.lower()


async def test_replace_image_invalid_metadata_extra() -> None:
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    background_tasks = MagicMock()
    file = _make_upload_file()

    with pytest.raises(HTTPException) as exc:
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
            metadata_extra="{invalid-json}",
        )

    assert exc.value.status_code == 400
    assert "metadata_extra" in exc.value.detail


@pytest.mark.parametrize(
    ("field", "label"),
    [("description", "Description"), ("instructor_note", "Instructor note")],
)
async def test_replace_image_rejects_overlong_notes(field, label) -> None:
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    with pytest.raises(HTTPException) as exc:
        await replace_image(
            image_id=1,
            file=_make_upload_file(),
            background_tasks=MagicMock(),
            request=_form_request(),
            _user=_make_user(),
            db=db,
            **{field: "x" * 501},
        )

    assert exc.value.status_code == 400
    assert exc.value.detail == f"{label} must be 500 characters or fewer"


async def test_replace_image_no_filename() -> None:
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    file = UploadFile(file=BytesIO(b"data"), filename="")
    background_tasks = MagicMock()

    with pytest.raises(HTTPException) as exc:
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )
    assert exc.value.status_code == 400


@patch("os.unlink")
@patch("os.makedirs")
@patch("builtins.open", side_effect=OSError(errno.ENOSPC, "No space left on device"))
async def test_replace_image_enospc(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_unlink: MagicMock,
) -> None:
    """ENOSPC during replace file write returns 507."""
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    file = AsyncMock()
    file.filename = "huge.tiff"
    file.content_type = "image/tiff"
    file.read = AsyncMock(side_effect=[b"data", b""])

    background_tasks = MagicMock()

    with (
        patch("app.routers.images.settings") as mock_settings,
        pytest.raises(HTTPException) as exc,
    ):
        mock_settings.source_images_dir = "/data/source_images"
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )

    assert exc.value.status_code == 507
    assert "storage" in exc.value.detail.lower()
    mock_unlink.assert_called_once()


@patch("os.unlink")
@patch("os.makedirs")
@patch("builtins.open", side_effect=OSError(errno.EIO, "I/O error"))
async def test_replace_image_reraises_non_enospc_oserror(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_unlink: MagicMock,
) -> None:
    """Unexpected filesystem errors should propagate after cleanup."""
    img = _make_image()
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))

    file = AsyncMock()
    file.filename = "broken.tiff"
    file.content_type = "image/tiff"
    file.read = AsyncMock(side_effect=[b"data", b""])

    background_tasks = MagicMock()

    with (
        patch("app.routers.images.settings") as mock_settings,
        pytest.raises(OSError, match="I/O error"),
    ):
        mock_settings.source_images_dir = "/data/source_images"
        await replace_image(
            image_id=1,
            file=file,
            background_tasks=background_tasks,
            request=_form_request(),
            _user=_make_user(),
            db=db,
        )

    mock_unlink.assert_called_once()


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_commit_failure_retains_file_unconditionally(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """Once commit is attempted the file is always retained — the server
    may still commit after the client sees an error, so no ownership query
    is made that could race the in-flight transaction (#1248)."""
    cleanup = AsyncMock()

    db = AsyncMock()
    db.get = AsyncMock(return_value=_make_image())
    db.add = MagicMock()
    db.commit = AsyncMock(side_effect=RuntimeError("ambiguous commit"))
    db.refresh = AsyncMock()

    with (
        patch.dict("sys.modules", {
            "app.processing": MagicMock(process_replace_image=MagicMock()),
            "app.worker": MagicMock(),
        }),
        patch("app.routers.images.cleanup_unowned_final", new=cleanup),
    ):
        with pytest.raises(RuntimeError, match="ambiguous commit"):
            await replace_image(
                image_id=1,
                file=_make_upload_file(filename="commitfail.png", content_type="image/png"),
                background_tasks=MagicMock(),
                request=_form_request(),
                _user=_make_user(),
                db=db,
            )

    cleanup.assert_not_called()


@patch("os.path.getsize", return_value=1024)
@patch("os.replace")
@patch("os.makedirs")
@patch("builtins.open", new_callable=MagicMock)
async def test_replace_image_pre_commit_failure_routes_through_ownership_cleanup(
    mock_open: MagicMock,
    mock_makedirs: MagicMock,
    mock_replace: MagicMock,
    mock_getsize: MagicMock,
) -> None:
    """A failure before the commit attempt still defers deletion to the
    ownership check — the file is never unconditionally unlinked (#1248)."""
    cleanup = AsyncMock()

    db = AsyncMock()
    db.get = AsyncMock(return_value=_make_image())
    db.add = MagicMock(side_effect=RuntimeError("pre-commit failed"))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    with (
        patch.dict("sys.modules", {
            "app.processing": MagicMock(process_replace_image=MagicMock()),
            "app.worker": MagicMock(),
        }),
        patch("app.routers.images.cleanup_unowned_final", new=cleanup),
    ):
        with pytest.raises(RuntimeError, match="pre-commit failed"):
            await replace_image(
                image_id=1,
                file=_make_upload_file(filename="commitfail.png", content_type="image/png"),
                background_tasks=MagicMock(),
                request=_form_request(),
                _user=_make_user(),
                db=db,
            )

    db.commit.assert_not_awaited()
    cleanup.assert_awaited_once()
    # The cleanup received the final stored path of the staged upload.
    assert cleanup.await_args.args[0].endswith(".png")

# ── Collection-member invalidation (epic #1525 / #1527 / #1619) ──


async def test_update_image_uncategorized_member_of_collection_bumps(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An uncategorized image never appears in the tree itself, but when it
    belongs to a collection its active/thumb feed that row/tile — an edit
    must still invalidate the browse ETag."""
    monkeypatch.setattr(
        images_router,
        "image_ids_in_collections",
        AsyncMock(return_value={1}),
    )
    img = _make_image(id=1, category_id=None)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(active=False)
    await update_image(1, body, _mock_request(), _make_user(), db)
    images_router.bump_browse_revision.assert_awaited_once()


async def test_update_image_uncategorized_non_member_skips_bump() -> None:
    img = _make_image(id=1, category_id=None)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    body = ImageUpdate(name="renamed")
    await update_image(1, body, _mock_request(), _make_user(), db)
    images_router.bump_browse_revision.assert_not_awaited()


async def test_delete_image_member_of_collection_bumps() -> None:
    """Deleting a member image shrinks a collection's image_count /
    cover — the tree ETag must advance even though the image is
    uncategorized."""
    recycle_bin_module.image_ids_in_collections.return_value = {1}
    img = _make_image(id=1, category_id=None)
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    db.delete = AsyncMock()
    db.commit = AsyncMock()

    await delete_image(1, _make_user(), db=db)
    recycle_bin_module.bump_browse_revision.assert_awaited_once()


async def test_bulk_delete_images_member_of_collection_bumps() -> None:
    recycle_bin_module.image_ids_in_collections.return_value = {2}
    imgs = [
        _make_image(id=1, category_id=None),
        _make_image(id=2, category_id=None),
    ]

    async def mock_execute(stmt):
        mock_result = MagicMock()
        mock_result.scalars.return_value.all.return_value = imgs
        return mock_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=mock_execute)
    db.delete = AsyncMock()
    db.commit = AsyncMock()

    body = ImageBulkDelete(image_ids=[1, 2])
    await bulk_delete_images(body, _make_user(), db=db)
    recycle_bin_module.bump_browse_revision.assert_awaited_once()


# ── instructor_note scrubbing (#1779) ─────────────────────


@pytest.mark.parametrize(
    ("role", "expected"),
    [("student", None), ("staff", "staff only"), ("instructor", "staff only"), ("admin", "staff only")],
)
async def test_get_image_scrubs_instructor_note_for_students(role, expected) -> None:
    img = _make_image()
    img.description = "public"
    img.instructor_note = "staff only"
    db = AsyncMock()
    db.get = AsyncMock(return_value=img)
    db.execute = AsyncMock(side_effect=_execute_dispatch(MagicMock()))
    with patch(
        "app.routers.images.can_student_open_image",
        new=AsyncMock(return_value=True),
    ):
        out = await get_image(1, _make_user(role), db=db)
    assert (out.description, out.instructor_note) == ("public", expected)


@pytest.mark.parametrize(
    ("role", "expected"),
    [("student", None), ("staff", "staff only"), ("instructor", "staff only"), ("admin", "staff only")],
)
async def test_list_images_scrubs_instructor_note_for_students(role, expected) -> None:
    img = _make_image(active=True)
    img.description = "public"
    img.instructor_note = "staff only"
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = [img]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=_execute_dispatch(mock_result))
    with patch(
        "app.routers.images.get_student_excluded_category_ids",
        new=AsyncMock(return_value=set()),
    ), patch(
        "app.routers.images.get_student_visible_home_collection_ids",
        new=AsyncMock(return_value=set()),
    ):
        result = await list_images(_make_user(role), db=db)
    assert [(o.description, o.instructor_note) for o in result] == [("public", expected)]
