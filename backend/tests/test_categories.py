"""Tests for the optimised two-query category tree builder and CRUD endpoints."""

import hashlib
import json as _json
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest
from fastapi import FastAPI, HTTPException, Response

import app.auth as auth
import jwt
from app.models import Category, Image
from app.routers import categories as categories_router
from app.routers.categories import (
    _load_tree,
    list_categories,
    get_category,
    create_category,
    update_category,
    delete_category,
    get_category_tree,
)
from app.schemas import CategoryCreate, CategoryOut, CategoryUpdate


@pytest.fixture(autouse=True)
def _patch_browse_bump(monkeypatch: pytest.MonkeyPatch) -> None:
    """ browse_state.bump_browse_revision is a real DB helper; unit tests
    mock the DB layer, so stub the bump to avoid over-consumption of
    AsyncMock.execute side effects.  """
    monkeypatch.setattr(
        categories_router, "bump_browse_revision", AsyncMock(return_value=1)
    )
    monkeypatch.setattr(categories_router, "bump_scopes", AsyncMock())


def _make_collection(
    id: int,
    category_id: int | None = None,
    visibility: str = "public",
    user_id: int | None = 10,
    owner_program_id: int | None = None,
    images: list | None = None,
    programs: list | None = None,
    groups: list | None = None,
    sort_order: int = 0,
    type: str = "sequence",
    hidden: bool = False,
) -> SimpleNamespace:
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=id,
        name=f"coll{id}",
        description=None,
        type=type,
        visibility=visibility,
        hidden=hidden,
        user_id=user_id,
        owner_program_id=owner_program_id,
        owner=SimpleNamespace(id=user_id, name=f"u{user_id}") if user_id else None,
        owner_program=(
            SimpleNamespace(id=owner_program_id, name=f"P{owner_program_id}")
            if owner_program_id
            else None
        ),
        category_id=category_id,
        sort_order=sort_order,
        cover_image_id=None,
        cover_blank=False,
        viewport_state={},
        version=1,
        # Multi-owner rows (#1531): user_id is creator-only audit; ``owners``
        # carries the authority/display set.
        creator=(
            SimpleNamespace(id=user_id, name=f"u{user_id}", role="instructor")
            if user_id
            else None
        ),
        owners=[SimpleNamespace(id=user_id, name=f"u{user_id}", role="instructor")] if user_id else [],
        created_at=now,
        updated_at=now,
        programs=[SimpleNamespace(id=p) for p in (programs or [])],
        groups=[SimpleNamespace(id=g) for g in (groups or [])],
        image_links=[
            SimpleNamespace(sort_order=i, image_id=img.id, image=img)
            for i, img in enumerate(images or [])
        ],
    )


def _mock_db3(categories: list, images: list, collections: list) -> AsyncMock:
    """Three-query mock: categories, images, then collections (flag on)."""
    db = AsyncMock()

    def _res(rows):
        r = MagicMock()
        sc = MagicMock()
        sc.unique.return_value.all.return_value = rows
        r.scalars.return_value = sc
        return r

    responses = iter([_res(categories), _res(images), _res(collections)])

    async def _execute(stmt):
        return next(responses)

    db.execute = AsyncMock(side_effect=_execute)
    return db


def _make_program(id: int = 1, name: str = "Test Program") -> SimpleNamespace:
    return SimpleNamespace(id=id, name=name)


def _make_category(
    id: int,
    label: str,
    parent_id: int | None = None,
    status: str = "active",
    sort_order: int = 0,
    programs: list | None = None,
    groups: list | None = None,
    version: int = 1,
    metadata_: dict | None = None,
) -> SimpleNamespace:
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=id,
        label=label,
        parent_id=parent_id,
        programs=programs or [],
        groups=groups or [],
        status=status,
        sort_order=sort_order,
        version=version,
        metadata_=metadata_,
        created_at=now,
        updated_at=now,
    )


def _mock_request(if_match: str | None = None) -> MagicMock:
    """Create a mock Request with optional If-Match header."""
    req = MagicMock()
    headers: dict[str, str] = {}
    if if_match is not None:
        headers["If-Match"] = if_match
    req.headers = headers
    return req


def _make_image(
    id: int,
    name: str,
    category_id: int | None,
    active: bool = True,
    sort_order: int = 0,
    thumb: str = "/thumb.jpg",
) -> SimpleNamespace:
    now = datetime.now(timezone.utc)
    return SimpleNamespace(
        id=id,
        name=name,
        thumb=thumb,
        tile_sources="/tiles/img",
        category_id=category_id,
        home_collection_id=None,
        copyright=None,
        description=None,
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
        programs=[],
    )


def _mock_db(categories: list, images: list) -> AsyncMock:
    """Return a mock AsyncSession whose execute() returns the supplied rows."""
    db = AsyncMock()

    cat_result = MagicMock()
    cat_scalars = MagicMock()
    cat_scalars.unique.return_value.all.return_value = categories

    img_result = MagicMock()
    img_scalars = MagicMock()
    img_scalars.unique.return_value.all.return_value = images

    call_count = 0

    async def execute_side_effect(stmt):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            result = MagicMock()
            result.scalars.return_value = cat_scalars
            return result
        else:
            result = MagicMock()
            result.scalars.return_value = img_scalars
            return result

    db.execute = AsyncMock(side_effect=execute_side_effect)
    return db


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


def _categories_test_app(user_role: str, db: AsyncMock) -> FastAPI:
    app = FastAPI()
    app.include_router(categories_router.router, prefix="/api")

    async def override_db():
        yield db

    app.dependency_overrides[auth.get_current_user] = lambda: _make_user(user_role)
    app.dependency_overrides[categories_router.get_db] = override_db
    return app


async def test_load_tree_empty_database() -> None:
    db = _mock_db([], [])
    tree = await _load_tree(db, None, user_role="admin")

    assert tree == []
    assert db.execute.await_count == 2  # categories + images


async def test_load_tree_flat_categories_with_images() -> None:
    cats = [
        _make_category(1, "Alpha"),
        _make_category(2, "Beta"),
    ]
    imgs = [
        _make_image(10, "img-a", category_id=1),
        _make_image(11, "img-b", category_id=2),
    ]
    db = _mock_db(cats, imgs)

    tree = await _load_tree(db, None, user_role="admin")

    assert len(tree) == 2
    assert tree[0].label == "Alpha"
    assert len(tree[0].images) == 1
    assert tree[0].images[0].name == "img-a"
    assert tree[1].label == "Beta"
    assert len(tree[1].images) == 1


async def test_load_tree_nested_categories() -> None:
    cats = [
        _make_category(1, "Root", sort_order=0),
        _make_category(2, "Child", parent_id=1, sort_order=0),
        _make_category(3, "Grandchild", parent_id=2, sort_order=0),
    ]
    db = _mock_db(cats, [])

    tree = await _load_tree(db, None, user_role="admin")

    assert len(tree) == 1
    assert tree[0].label == "Root"
    assert len(tree[0].children) == 1
    assert tree[0].children[0].label == "Child"
    assert len(tree[0].children[0].children) == 1
    assert tree[0].children[0].children[0].label == "Grandchild"


async def test_load_tree_student_hides_hidden_categories() -> None:
    cats = [
        _make_category(1, "Visible"),
        _make_category(2, "Hidden", status="hidden"),
    ]
    db = _mock_db(cats, [])

    tree = await _load_tree(db, None, user_role="student")

    assert len(tree) == 1
    assert tree[0].label == "Visible"


async def test_load_tree_student_hides_inactive_images() -> None:
    cats = [_make_category(1, "Cat")]
    imgs = [
        _make_image(10, "active-img", category_id=1, active=True),
        _make_image(11, "inactive-img", category_id=1, active=False),
    ]
    db = _mock_db(cats, imgs)

    tree = await _load_tree(db, None, user_role="student")

    assert len(tree) == 1
    assert len(tree[0].images) == 1
    assert tree[0].images[0].name == "active-img"


async def test_load_tree_admin_sees_all_images() -> None:
    cats = [_make_category(1, "Cat")]
    imgs = [
        _make_image(10, "active-img", category_id=1, active=True),
        _make_image(11, "inactive-img", category_id=1, active=False),
    ]
    db = _mock_db(cats, imgs)

    tree = await _load_tree(db, None, user_role="admin")

    assert len(tree[0].images) == 2


async def test_load_tree_staff_sees_hidden_and_inactive() -> None:
    """Staff take the unrestricted (non-student) path: hidden categories
    and inactive images are visible."""
    cats = [
        _make_category(1, "Visible"),
        _make_category(2, "Hidden", status="hidden"),
    ]
    imgs = [
        _make_image(10, "active-img", category_id=1, active=True),
        _make_image(11, "inactive-img", category_id=1, active=False),
    ]
    db = _mock_db(cats, imgs)

    tree = await _load_tree(db, None, user_role="staff")

    assert len(tree) == 2
    assert len(tree[0].images) == 2


async def test_load_tree_uses_exactly_two_queries() -> None:
    """The optimised approach must issue exactly 2 DB queries regardless
    of tree depth."""
    cats = [
        _make_category(1, "L0"),
        _make_category(2, "L1", parent_id=1),
        _make_category(3, "L2", parent_id=2),
        _make_category(4, "L3", parent_id=3),
    ]
    db = _mock_db(cats, [])

    await _load_tree(db, None, user_role="admin")

    assert db.execute.await_count == 2


async def test_load_tree_preserves_category_version() -> None:
    """Tree endpoint must propagate actual version, not the schema default."""
    cats = [_make_category(1, "Edited", version=7)]
    db = _mock_db(cats, [])

    tree = await _load_tree(db, None, user_role="admin")

    assert tree[0].version == 7


def _expected_browse_etag(
    revision: int,
    role: str,
    programs: list[int] | None = None,
    groups: list[int] | None = None,
    user_id: int = 1,
) -> str:
    programs_str = ",".join(str(i) for i in sorted(programs or []))
    groups_str = ",".join(str(i) for i in sorted(groups or []))
    collections_enabled = categories_router.settings.collections_enabled and (
        role != "student" or categories_router.settings.collections_student_access
    )
    fragment = hashlib.sha256(
        f"{user_id}|{role}|{programs_str}|{groups_str}|{collections_enabled}".encode()
    ).hexdigest()
    return f'W/"browse-{revision}-{fragment}"'


@pytest.fixture
def _browse_tree_instruments(
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[MagicMock, MagicMock]:
    """Swap the OTel counter/histogram for mocks (issue #1100)."""
    requests = MagicMock()
    duration = MagicMock()
    monkeypatch.setattr(categories_router, "_browse_tree_requests", requests)
    monkeypatch.setattr(categories_router, "_browse_tree_build_duration", duration)
    return requests, duration


async def test_get_category_tree_returns_tree_and_browse_headers(
    monkeypatch: pytest.MonkeyPatch,
    _browse_tree_instruments: tuple[MagicMock, MagicMock],
) -> None:
    requests_mock, duration_mock = _browse_tree_instruments
    user = _make_user("admin")
    request = MagicMock()
    request.headers = {}
    response = Response()
    tree = [_make_category(1, "Root")]
    monkeypatch.setattr(categories_router, "get_browse_revision", AsyncMock(return_value=7))
    monkeypatch.setattr(categories_router, "_load_tree", AsyncMock(return_value=tree))

    result = await get_category_tree(request, response, user, AsyncMock())

    assert result == tree
    assert response.headers["X-Browse-Revision"] == "7"
    assert response.headers["ETag"] == _expected_browse_etag(7, "admin")
    requests_mock.add.assert_called_once_with(1, {"outcome": "full"})
    duration_mock.record.assert_called_once()


async def test_get_category_tree_304_short_circuits(
    monkeypatch: pytest.MonkeyPatch,
    _browse_tree_instruments: tuple[MagicMock, MagicMock],
) -> None:
    """Matching If-None-Match must skip the expensive tree load entirely."""
    requests_mock, duration_mock = _browse_tree_instruments
    user = _make_user("admin")
    etag = _expected_browse_etag(7, "admin")
    request = MagicMock()
    request.headers = {"if-none-match": etag}
    response = Response()
    load_tree_mock = AsyncMock(return_value=[])
    monkeypatch.setattr(categories_router, "get_browse_revision", AsyncMock(return_value=7))
    monkeypatch.setattr(categories_router, "_load_tree", load_tree_mock)

    result = await get_category_tree(request, response, user, AsyncMock())

    assert result.status_code == 304
    assert result.headers["ETag"] == etag
    assert result.headers["X-Browse-Revision"] == "7"
    load_tree_mock.assert_not_awaited()
    requests_mock.add.assert_called_once_with(1, {"outcome": "not_modified"})
    duration_mock.record.assert_not_called()


async def test_get_category_tree_failed_build_records_no_full_outcome(
    monkeypatch: pytest.MonkeyPatch,
    _browse_tree_instruments: tuple[MagicMock, MagicMock],
) -> None:
    """A _load_tree exception must not count as a successful full response."""
    requests_mock, duration_mock = _browse_tree_instruments
    user = _make_user("admin")
    request = MagicMock()
    request.headers = {}
    response = Response()
    monkeypatch.setattr(categories_router, "get_browse_revision", AsyncMock(return_value=7))
    monkeypatch.setattr(categories_router, "_load_tree", AsyncMock(side_effect=RuntimeError("db down")))

    with pytest.raises(RuntimeError):
        await get_category_tree(request, response, user, AsyncMock())

    requests_mock.add.assert_not_called()
    duration_mock.record.assert_not_called()


async def test_get_category_tree_bumps_browse_revision_on_category_create(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """create_category should bump the global browse revision before commit."""
    body = CategoryCreate(label="New Cat", parent_id=None)
    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None
    bump_mock = AsyncMock(return_value=99)
    monkeypatch.setattr(categories_router, "bump_browse_revision", bump_mock)
    db = AsyncMock()
    db.execute = AsyncMock(return_value=dup_result)
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    await create_category(body, _make_user("admin"), db=db)

    bump_mock.assert_awaited_once_with(db)


# ── CRUD endpoint tests ──────────────────────────────────────


async def test_list_categories_root() -> None:
    cats = [_make_category(1, "A"), _make_category(2, "B")]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = cats

    db = AsyncMock()
    db.execute = AsyncMock(return_value=mock_result)

    result = await list_categories(MagicMock(), parent_id=None, db=db)
    assert len(result) == 2


async def test_list_categories_with_parent_filter() -> None:
    child = _make_category(3, "Child", parent_id=1)
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = [child]

    db = AsyncMock()
    db.execute = AsyncMock(return_value=mock_result)

    result = await list_categories(MagicMock(), parent_id=1, db=db)
    assert len(result) == 1
    assert result[0].label == "Child"


async def test_get_category_found() -> None:
    cat = _make_category(1, "Test Cat")
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    result = await get_category(1, MagicMock(), db=db)
    assert result.label == "Test Cat"


async def test_get_category_not_found() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    with pytest.raises(HTTPException) as exc:
        await get_category(999, MagicMock(), db=db)
    assert exc.value.status_code == 404


async def test_create_category_success() -> None:
    body = CategoryCreate(label="New Cat", parent_id=None)

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None

    db = AsyncMock()
    db.execute = AsyncMock(return_value=dup_result)
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    result = await create_category(body, MagicMock(), db=db)
    db.add.assert_called_once()
    db.commit.assert_awaited_once()


async def test_create_category_duplicate_sibling_rejected() -> None:
    body = CategoryCreate(label="Histology", parent_id=None)

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = _make_category(1, "Histology")

    db = AsyncMock()
    db.execute = AsyncMock(return_value=dup_result)

    with pytest.raises(HTTPException) as exc:
        await create_category(body, MagicMock(), db=db)
    assert exc.value.status_code == 409
    assert "already exists" in exc.value.detail.lower()


async def test_create_category_same_label_different_parent_allowed() -> None:
    """Same label under a different parent is fine."""
    body = CategoryCreate(label="Histology", parent_id=2)

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None

    db = AsyncMock()
    db.execute = AsyncMock(return_value=dup_result)
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    await create_category(body, MagicMock(), db=db)
    db.add.assert_called_once()


async def test_create_category_invalid_program_ids() -> None:
    body = CategoryCreate(label="New Cat", parent_id=None, program_ids=[1, 999])

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None

    prog = SimpleNamespace(id=1, name="Biology")
    prog_result = MagicMock()
    prog_result.scalars.return_value.all.return_value = [prog]

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[dup_result, prog_result])
    db.add = MagicMock()

    with pytest.raises(HTTPException) as exc:
        await create_category(body, MagicMock(), db=db)
    assert exc.value.status_code == 422
    assert "999" in str(exc.value.detail)


async def test_create_category_instructor_cannot_attach_unmanaged_program_name() -> None:
    body = CategoryCreate(label="C", parent_id=None, program_ids=[10])
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    prog_result = MagicMock()
    prog_result.scalars.return_value.all.return_value = [_make_program(10, "Biology")]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[dup, prog_result])
    with pytest.raises(HTTPException) as exc:
        await create_category(body, _editor("instructor", id=7, programs=[20]), db=db)
    assert exc.value.status_code == 403
    assert "Biology" in exc.value.detail
    assert db.execute.await_count == 2


async def test_create_category_instructor_can_carry_inherited_program_restriction() -> None:
    body = CategoryCreate(label="Child", parent_id=10, program_ids=[20])
    parent = _make_category(10, "Parent", programs=[_make_program(20, "Restricted")])
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    prog_result = MagicMock()
    prog_result.scalars.return_value.all.return_value = [
        _make_program(20, "Restricted")
    ]
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[parent])
    db.execute = AsyncMock(side_effect=[dup, prog_result])
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    result = await create_category(
        body, _editor("instructor", id=7, programs=[30]), db=db,
    )

    assert result.programs == [_make_program(20, "Restricted")]
    db.commit.assert_awaited_once()


async def test_create_category_instructor_cannot_attach_non_inherited_program() -> None:
    body = CategoryCreate(label="Child", parent_id=10, program_ids=[30])
    parent = _make_category(10, "Parent", programs=[_make_program(20)])
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    prog_result = MagicMock()
    prog_result.scalars.return_value.all.return_value = [
        _make_program(30, "Unmanaged")
    ]
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[parent])
    db.execute = AsyncMock(side_effect=[dup, prog_result])

    with pytest.raises(HTTPException) as exc:
        await create_category(
            body, _editor("instructor", id=7, programs=[40]), db=db,
        )

    assert exc.value.status_code == 403
    assert "Unmanaged" in exc.value.detail


async def test_update_category_not_found() -> None:
    body = CategoryUpdate(label="Updated")
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    with pytest.raises(HTTPException) as exc:
        await update_category(999, body, _mock_request(), MagicMock(), db=db)
    assert exc.value.status_code == 404


async def test_update_category_self_parent() -> None:
    cat = _make_category(1, "Cat")
    body = CategoryUpdate(parent_id=1)
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    with pytest.raises(HTTPException) as exc:
        await update_category(1, body, _mock_request(), MagicMock(), db=db)
    assert exc.value.status_code == 400
    assert "own parent" in exc.value.detail.lower()


async def test_update_category_success() -> None:
    cat = _make_category(1, "Cat")
    body = CategoryUpdate(label="Updated Cat")

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None

    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.execute = AsyncMock(return_value=dup_result)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    resp = await update_category(1, body, _mock_request(), MagicMock(), db=db)
    data = _json.loads(resp.body)
    assert data["label"] == "Updated Cat"
    assert "ETag" in resp.headers
    db.commit.assert_awaited_once()


async def test_update_category_duplicate_sibling_rejected() -> None:
    cat = _make_category(1, "Alpha", parent_id=None)
    body = CategoryUpdate(label="Beta")

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = _make_category(2, "Beta", parent_id=None)

    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.execute = AsyncMock(return_value=dup_result)

    with pytest.raises(HTTPException) as exc:
        await update_category(1, body, _mock_request(), MagicMock(), db=db)
    assert exc.value.status_code == 409
    assert "already exists" in exc.value.detail.lower()


async def test_update_category_metadata_extra() -> None:
    cat = _make_category(1, "Cat")
    body = CategoryUpdate(metadata_extra={"key": "value"})
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    resp = await update_category(1, body, _mock_request(), MagicMock(), db=db)
    data = _json.loads(resp.body)
    assert data["metadata_extra"] == {"key": "value"}


async def test_update_category_descendant_cycle() -> None:
    """Prevent moving a category into one of its own descendants."""
    # Cat 1 -> Cat 2 -> Cat 3; try to move Cat 1 under Cat 3
    cat1 = _make_category(1, "Root")
    cat3 = _make_category(3, "Grandchild", parent_id=2)
    cat2 = _make_category(2, "Child", parent_id=1)

    async def mock_get(model, id_):
        lookup = {1: cat1, 2: cat2, 3: cat3}
        return lookup.get(id_)

    body = CategoryUpdate(parent_id=3)
    db = AsyncMock()
    db.get = AsyncMock(side_effect=mock_get)

    with pytest.raises(HTTPException) as exc:
        await update_category(1, body, _mock_request(), MagicMock(), db=db)
    assert exc.value.status_code == 400
    assert "descendants" in exc.value.detail.lower()


async def test_update_category_unchanged_ordering_fields_do_not_bump_scopes() -> None:
    """Edit dialogs echo parent_id/sort_order back on every save; bumping on
    presence alone would 409 clients whose cached revision is still accurate."""
    cat = _make_category(1, "Cat", parent_id=5, sort_order=2)
    body = CategoryUpdate(label="Renamed", parent_id=5, sort_order=2)

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None
    parent = _make_category(5, "Parent")

    async def mock_get(model, id_):
        return {1: cat, 5: parent}.get(id_)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=mock_get)
    db.execute = AsyncMock(return_value=dup_result)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    with patch("app.routers.categories.bump_scopes", new=AsyncMock()) as bump:
        await update_category(1, body, _mock_request(), MagicMock(), db=db)

    bump.assert_not_awaited()


async def test_update_category_parent_change_bumps_both_scopes() -> None:
    cat = _make_category(1, "Cat", parent_id=5)
    body = CategoryUpdate(parent_id=None)

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None

    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.execute = AsyncMock(return_value=dup_result)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    with patch("app.routers.categories.bump_scopes", new=AsyncMock()) as bump:
        await update_category(1, body, _mock_request(), MagicMock(), db=db)

    bump.assert_awaited_once()
    assert bump.await_args.args[1] == {5, 0}


async def test_update_category_version_bumped_without_if_match() -> None:
    """Version increments unconditionally when no If-Match header is sent."""
    cat = _make_category(1, "Cat", version=3)
    body = CategoryUpdate(label="Renamed")

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None

    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.execute = AsyncMock(return_value=dup_result)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    resp = await update_category(1, body, _mock_request(), MagicMock(), db=db)
    data = _json.loads(resp.body)
    assert resp.headers["ETag"] == '"4"'
    assert data["version"] == 4


async def test_update_category_if_match_success() -> None:
    """If-Match with correct version succeeds and bumps via CAS."""
    cat = _make_category(1, "Cat", version=2)
    body = CategoryUpdate(label="Renamed")

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None

    cas_result = MagicMock()
    cas_result.rowcount = 1  # CAS succeeded

    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.execute = AsyncMock(side_effect=[dup_result, cas_result])
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    resp = await update_category(1, body, _mock_request(if_match="2"), MagicMock(), db=db)
    data = _json.loads(resp.body)
    assert data["version"] == 3
    assert resp.headers["ETag"] == '"3"'


async def test_update_category_if_match_conflict() -> None:
    """If-Match with stale version returns 409 Conflict."""
    cat = _make_category(1, "Cat", version=5)
    body = CategoryUpdate(label="Renamed")

    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None

    cas_result = MagicMock()
    cas_result.rowcount = 0  # CAS failed — version mismatch

    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.execute = AsyncMock(side_effect=[dup_result, cas_result])

    with pytest.raises(HTTPException) as exc:
        await update_category(1, body, _mock_request(if_match="3"), MagicMock(), db=db)
    assert exc.value.status_code == 409
    assert "modified" in exc.value.detail.lower()


async def test_update_category_if_match_invalid() -> None:
    """Malformed If-Match header returns 400."""
    cat = _make_category(1, "Cat")
    body = CategoryUpdate(label="Renamed")

    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    with pytest.raises(HTTPException) as exc:
        await update_category(1, body, _mock_request(if_match="not-a-number"), MagicMock(), db=db)
    assert exc.value.status_code == 400
    assert "if-match" in exc.value.detail.lower()


async def test_delete_category_endpoint_allows_instructor() -> None:
    cat = _make_category(1, "Cat")
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.delete = AsyncMock()
    db.commit = AsyncMock()
    images_result = MagicMock()
    images_result.scalars.return_value = []  # no live images in the subtree
    images_result.all.return_value = []  # no blocking collections (#2096)
    db.execute = AsyncMock(return_value=images_result)

    transport = httpx.ASGITransport(app=_categories_test_app("instructor", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.delete("/api/categories/1")

    assert response.status_code == 204
    db.get.assert_awaited_once()
    db.delete.assert_awaited_once_with(cat)
    db.commit.assert_awaited_once()


async def test_delete_category_endpoint_rejects_student() -> None:
    db = AsyncMock()

    transport = httpx.ASGITransport(app=_categories_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.delete("/api/categories/1")

    assert response.status_code == 403
    db.get.assert_not_called()


async def test_delete_impact_endpoint_rejects_student() -> None:
    db = AsyncMock()

    transport = httpx.ASGITransport(app=_categories_test_app("student", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get("/api/categories/1/delete-impact")

    assert response.status_code == 403
    db.get.assert_not_called()


async def test_delete_impact_endpoint_allows_instructor() -> None:
    cat = _make_category(1, "Cat")
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.scalar = AsyncMock(return_value=3)  # subtree size → 2 subcategories
    images_result = MagicMock()
    images_result.scalars.return_value = [11, 12, 13, 14, 15]
    blocking_result = MagicMock()
    blocking_result.scalars.return_value.all.return_value = [
        SimpleNamespace(id=21, name="Alpha"),
        SimpleNamespace(id=22, name="Beta"),
    ]
    links_result = MagicMock()
    links_result.all.return_value = []  # nobody links the subtree's images
    # execute call order: subtree image ids, blocking collections, links.
    db.execute = AsyncMock(
        side_effect=[images_result, blocking_result, links_result]
    )

    transport = httpx.ASGITransport(app=_categories_test_app("instructor", db))
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
        response = await client.get("/api/categories/1/delete-impact")

    assert response.status_code == 200
    assert response.json() == {
        "subcategory_count": 2,
        "image_count": 5,
        "collection_count": 2,
        "collections": [
            {"id": 21, "name": "Alpha"},
            {"id": 22, "name": "Beta"},
        ],
        "linked_elsewhere": [],
    }


async def test_delete_category_success(caplog: pytest.LogCaptureFixture) -> None:
    caplog.set_level("INFO", logger="app.routers.categories")
    cat = _make_category(1, "Cat")
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.delete = AsyncMock()
    db.commit = AsyncMock()
    images_result = MagicMock()
    images_result.scalars.return_value = []
    images_result.all.return_value = []  # no blocking collections (#2096)
    db.execute = AsyncMock(return_value=images_result)

    await delete_category(1, _make_user(), db=db)
    db.delete.assert_awaited_once()
    db.commit.assert_awaited_once()
    [deleted_log] = [record for record in caplog.records if record.message == "Category deleted"]
    assert getattr(deleted_log, "event.name") == "category.deleted"
    assert getattr(deleted_log, "event.outcome") == "success"
    assert getattr(deleted_log, "category.id") == 1
    assert getattr(deleted_log, "category.label") == "Cat"
    assert getattr(deleted_log, "user.id") == 1
    assert getattr(deleted_log, "event.synthetic") is False
    assert getattr(deleted_log, "event.client_synthetic") is False


async def test_delete_category_not_found() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    with pytest.raises(HTTPException) as exc:
        await delete_category(999, MagicMock(), db=db)
    assert exc.value.status_code == 404


# ── Program-scoped student filtering ────────────────────────


async def test_list_categories_student_excludes_restricted() -> None:
    """Student without matching program should not see restricted categories."""
    prog = _make_program(10)
    cats = [
        _make_category(1, "Open"),
        _make_category(2, "Restricted", programs=[prog]),
    ]
    # First call: visibility helper fetches all cats; second call: list query result
    vis_result = MagicMock()
    vis_result.scalars.return_value.unique.return_value.all.return_value = cats

    list_result = MagicMock()
    list_result.scalars.return_value.all.return_value = [cats[0]]

    call_count = 0

    async def execute_side_effect(stmt):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return vis_result
        return list_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=execute_side_effect)

    result = await list_categories(_make_user("student"), parent_id=None, db=db)
    assert len(result) == 1
    assert result[0].label == "Open"


async def test_list_categories_student_sees_matching_program() -> None:
    prog = _make_program(10)
    cats = [_make_category(1, "Match", programs=[prog])]

    vis_result = MagicMock()
    vis_result.scalars.return_value.unique.return_value.all.return_value = cats

    list_result = MagicMock()
    list_result.scalars.return_value.all.return_value = cats

    call_count = 0

    async def execute_side_effect(stmt):
        nonlocal call_count
        call_count += 1
        if call_count == 1:
            return vis_result
        return list_result

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=execute_side_effect)

    result = await list_categories(
        _make_user("student", programs=[_make_program(10)]),
        parent_id=None,
        db=db,
    )
    assert len(result) == 1


async def test_list_categories_admin_sees_all() -> None:
    """Admin should not be filtered by program restrictions."""
    prog = _make_program(10)
    cats = [
        _make_category(1, "Open"),
        _make_category(2, "Restricted", programs=[prog]),
    ]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = cats

    db = AsyncMock()
    db.execute = AsyncMock(return_value=mock_result)

    admin = SimpleNamespace(id=1, role="admin", email="a@example.com", programs=[])
    result = await list_categories(admin, parent_id=None, db=db)
    assert len(result) == 2


async def test_list_categories_staff_sees_all() -> None:
    """Staff are not filtered by program/group restrictions or hidden status."""
    prog = _make_program(10)
    cats = [
        _make_category(1, "Open"),
        _make_category(2, "Restricted", programs=[prog]),
    ]
    mock_result = MagicMock()
    mock_result.scalars.return_value.all.return_value = cats

    db = AsyncMock()
    db.execute = AsyncMock(return_value=mock_result)

    result = await list_categories(_make_user("staff"), parent_id=None, db=db)
    assert len(result) == 2


async def test_get_category_staff_sees_hidden() -> None:
    """Staff can fetch hidden categories — visibility is unrestricted."""
    cat = _make_category(1, "Hidden", status="hidden")
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    result = await get_category(1, _make_user("staff"), db=db)
    assert result.label == "Hidden"


async def test_get_category_staff_sees_program_restricted() -> None:
    cat = _make_category(1, "Restricted", programs=[_make_program(10)])
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    result = await get_category(1, _make_user("staff"), db=db)
    assert result.label == "Restricted"


async def test_get_category_student_hidden() -> None:
    cat = _make_category(1, "Hidden", status="hidden")
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    with pytest.raises(HTTPException) as exc:
        await get_category(1, _make_user("student"), db=db)
    assert exc.value.status_code == 404


async def test_get_category_student_program_restricted() -> None:
    cat = _make_category(1, "Restricted", programs=[_make_program(10)])
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    with pytest.raises(HTTPException) as exc:
        await get_category(1, _make_user("student"), db=db)
    assert exc.value.status_code == 404


async def test_get_category_student_matching_program() -> None:
    cat = _make_category(1, "Match", programs=[_make_program(10)])
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    result = await get_category(
        1, _make_user("student", programs=[_make_program(10)]), db=db,
    )
    assert result.label == "Match"


async def test_get_category_student_hidden_ancestor() -> None:
    child = _make_category(2, "Child", parent_id=1)
    parent = _make_category(1, "Parent", status="hidden")

    async def mock_get(model, id_val):
        return {1: parent, 2: child}.get(id_val)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=mock_get)

    with pytest.raises(HTTPException) as exc:
        await get_category(2, _make_user("student"), db=db)
    assert exc.value.status_code == 404


async def test_get_category_student_restricted_ancestor() -> None:
    child = _make_category(2, "Child", parent_id=1)
    parent = _make_category(1, "Parent", programs=[_make_program(10)])

    async def mock_get(model, id_val):
        return {1: parent, 2: child}.get(id_val)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=mock_get)

    with pytest.raises(HTTPException) as exc:
        await get_category(2, _make_user("student", programs=[_make_program(20)]), db=db)
    assert exc.value.status_code == 404


async def test_get_category_student_unrestricted() -> None:
    cat = _make_category(1, "Open")
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)

    result = await get_category(1, _make_user("student"), db=db)
    assert result.label == "Open"


# ── Group attachment authorization + intersection warnings ───

from app.routers.categories import _intersection_warnings  # noqa: E402


def _editor(role: str, id: int = 1, programs=None, groups=None) -> SimpleNamespace:
    return SimpleNamespace(
        id=id,
        role=role,
        programs=[SimpleNamespace(id=p) for p in (programs or [])],
        groups=[SimpleNamespace(id=g) for g in (groups or [])],
    )


def _group_ns(
    id: int, instructors=None, members=None, name: str = "Cohort",
) -> SimpleNamespace:
    return SimpleNamespace(
        id=id,
        name=name,
        instructors=[SimpleNamespace(id=i) for i in (instructors or [])],
        members=members or [],
    )


async def test_create_category_invalid_group_ids() -> None:
    body = CategoryCreate(label="C", parent_id=None, group_ids=[5, 999])
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    grp_result = MagicMock()
    grp_result.scalars.return_value.all.return_value = [_group_ns(5)]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[dup, grp_result])
    with pytest.raises(HTTPException) as exc:
        await create_category(body, _editor("admin"), db=db)
    assert exc.value.status_code == 422
    assert "999" in str(exc.value.detail)


async def test_create_category_instructor_cannot_attach_unmanaged_group() -> None:
    body = CategoryCreate(label="C", parent_id=None, group_ids=[5])
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    grp_result = MagicMock()
    grp_result.scalars.return_value.all.return_value = [
        _group_ns(5, instructors=[99], name="Cohort A")
    ]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[dup, grp_result])
    with pytest.raises(HTTPException) as exc:
        await create_category(body, _editor("instructor", id=7), db=db)
    assert exc.value.status_code == 403
    assert "Cohort A" in exc.value.detail


async def test_create_category_admin_attaches_group() -> None:
    body = CategoryCreate(label="C", parent_id=None, group_ids=[5])
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    group = _group_ns(5, instructors=[99])
    grp_result = MagicMock()
    grp_result.scalars.return_value.all.return_value = [group]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[dup, grp_result])
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    result = await create_category(body, _editor("admin"), db=db)
    assert result.groups == [group]


async def test_create_category_instructor_attaches_managed_group() -> None:
    body = CategoryCreate(label="C", parent_id=None, group_ids=[5])
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    group = _group_ns(5, instructors=[7])
    grp_result = MagicMock()
    grp_result.scalars.return_value.all.return_value = [group]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[dup, grp_result])
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    result = await create_category(body, _editor("instructor", id=7), db=db)
    assert result.groups == [group]


async def test_create_category_instructor_can_carry_inherited_group_restriction() -> None:
    body = CategoryCreate(label="Child", parent_id=10, group_ids=[5])
    group = _group_ns(5, instructors=[99], name="Inherited Cohort")
    parent = _make_category(10, "Parent", groups=[group])
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    grp_result = MagicMock()
    grp_result.scalars.return_value.all.return_value = [group]
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[parent])
    db.execute = AsyncMock(side_effect=[dup, grp_result])
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    result = await create_category(
        body, _editor("instructor", id=7), db=db,
    )

    assert result.groups == [group]
    db.commit.assert_awaited_once()


async def test_inherited_restrictions_narrow_across_ancestor_levels() -> None:
    root = _make_category(
        1, "Root", programs=[_make_program(10), _make_program(11)],
        groups=[_group_ns(1), _group_ns(2)],
    )
    middle = _make_category(
        2, "Middle", parent_id=1, programs=[_make_program(11), _make_program(12)],
        groups=[_group_ns(2), _group_ns(3)],
    )
    parent = _make_category(
        3, "Parent", parent_id=2, programs=[_make_program(11), _make_program(13)],
        groups=[_group_ns(2), _group_ns(4)],
    )
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[parent, middle, root])

    inherited_programs, inherited_groups = (
        await categories_router._inherited_restrictions(db, 3)
    )

    assert inherited_programs == {11}
    assert inherited_groups == {2}


async def test_create_category_admin_can_attach_inherited_and_new_restrictions() -> None:
    body = CategoryCreate(
        label="Child", parent_id=10, program_ids=[20, 30], group_ids=[5, 6],
    )
    inherited_group = _group_ns(5, instructors=[99], name="Inherited")
    new_group = _group_ns(6, instructors=[98], name="New")
    parent = _make_category(
        10, "Parent", programs=[_make_program(20)], groups=[inherited_group],
    )
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    prog_result = MagicMock()
    prog_result.scalars.return_value.all.return_value = [
        _make_program(20), _make_program(30),
    ]
    grp_result = MagicMock()
    grp_result.scalars.return_value.all.return_value = [inherited_group, new_group]
    db = AsyncMock()
    db.get = AsyncMock(side_effect=[parent])
    db.execute = AsyncMock(side_effect=[dup, prog_result, grp_result])
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    result = await create_category(body, _editor("admin"), db=db)

    assert {program.id for program in result.programs} == {20, 30}
    assert {group.id for group in result.groups} == {5, 6}
    db.commit.assert_awaited_once()


# ── _intersection_warnings (symmetric, non-blocking advisory) ─


def test_intersection_warning_none_when_single_dimension() -> None:
    assert _intersection_warnings([_make_program(1)], []) == []
    assert _intersection_warnings([], [_group_ns(1)]) == []


def test_intersection_warning_none_when_all_members_in_program() -> None:
    member = SimpleNamespace(id=1, programs=[SimpleNamespace(id=10)])
    group = SimpleNamespace(id=5, members=[member])
    assert _intersection_warnings([_make_program(10)], [group]) == []


def test_intersection_warning_when_member_outside_program() -> None:
    inside = SimpleNamespace(id=1, programs=[SimpleNamespace(id=10)])
    outside = SimpleNamespace(id=2, programs=[])
    group = SimpleNamespace(id=5, members=[inside, outside])
    warnings = _intersection_warnings([_make_program(10)], [group])
    assert len(warnings) == 1
    assert warnings[0].code == "program_group_intersection"
    assert "1 of 2" in warnings[0].message


async def test_create_category_attaches_warning_to_response() -> None:
    body = CategoryCreate(
        label="C", parent_id=None, program_ids=[10], group_ids=[5]
    )
    dup = MagicMock()
    dup.scalar_one_or_none.return_value = None
    prog_result = MagicMock()
    prog_result.scalars.return_value.all.return_value = [_make_program(10)]
    outside = SimpleNamespace(id=2, programs=[])
    group = SimpleNamespace(id=5, instructors=[], members=[outside])
    grp_result = MagicMock()
    grp_result.scalars.return_value.all.return_value = [group]
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[dup, prog_result, grp_result])
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    result = await create_category(body, _editor("admin"), db=db)
    assert result._category_warnings[0].code == "program_group_intersection"


# ── Dual-gate student tree filtering ─────────────────────────


async def test_load_tree_student_group_gate_excludes() -> None:
    cats = [
        _make_category(1, "Open"),
        _make_category(2, "GroupOnly", groups=[_group_ns(50)]),
    ]
    db = _mock_db(cats, [])
    tree = await _load_tree(
        db, None, user_role="student", user_program_ids=set(),
        user_group_ids=set(),
    )
    assert [c.label for c in tree] == ["Open"]


async def test_load_tree_student_in_group_sees_category() -> None:
    cats = [_make_category(1, "GroupOnly", groups=[_group_ns(50)])]
    db = _mock_db(cats, [])
    tree = await _load_tree(
        db, None, user_role="student", user_program_ids=set(),
        user_group_ids={50},
    )
    assert [c.label for c in tree] == ["GroupOnly"]


# ── Collections in the tree (epic #1525 / #1527) ──────────


async def test_load_tree_embeds_collections_when_flag_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        categories_router.settings, "collections_enabled", True
    )
    cats = [_make_category(1, "Alpha"), _make_category(2, "Beta")]
    colls = [
        _make_collection(
            10, category_id=1, sort_order=0,
            images=[_make_image(5, "a", 1)],
        ),
        _make_collection(11, category_id=1, sort_order=1),
        _make_collection(12, category_id=2),
        # Uncategorized collections are not embedded — like uncategorized
        # images they are fetched separately at the Browse root.
        _make_collection(13, category_id=None),
    ]
    db = _mock_db3(cats, [], colls)
    tree = await _load_tree(
        db, None, user=_make_user("admin"), user_role="admin"
    )
    assert [c.id for c in tree[0].collections] == [10, 11]
    assert [c.id for c in tree[1].collections] == [12]
    s = tree[0].collections[0]
    assert s.image_count == 1 and s.cover_thumb == "/thumb.jpg"
    assert s.category_id == 1 and s.sort_order == 0
    assert s.permissions.can_edit is True


async def test_load_tree_flag_off_omits_collections(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        categories_router.settings, "collections_enabled", False
    )
    cats = [_make_category(1, "Alpha")]
    db = _mock_db(cats, [])
    tree = await _load_tree(
        db, None, user=_make_user("admin"), user_role="admin"
    )
    assert tree[0].collections == []
    # Exactly the two original queries — no collection SELECT ran.
    assert db.execute.await_count == 2


@pytest.mark.parametrize("role", ["student", "staff", "instructor", "admin"])
async def test_load_tree_student_access_gate(monkeypatch, role):
    monkeypatch.setattr(categories_router.settings, "collections_enabled", True)
    monkeypatch.setattr(categories_router.settings, "collections_student_access", False)
    db = _mock_db3(
        [_make_category(1, "Visible")], [],
        [_make_collection(10, category_id=1, visibility="public", user_id=1)],
    )
    tree = await _load_tree(db, None, user=_make_user(role), user_role=role)
    assert [c.id for c in tree[0].collections] == ([] if role == "student" else [10])
    assert db.execute.await_count == (2 if role == "student" else 3)


async def test_category_tree_etag_changes_when_student_access_enabled(monkeypatch):
    monkeypatch.setattr(categories_router.settings, "collections_enabled", True)
    monkeypatch.setattr(categories_router.settings, "collections_student_access", False)
    monkeypatch.setattr(categories_router, "get_browse_revision", AsyncMock(return_value=7))
    student = _make_user("student")
    request = MagicMock()
    request.headers = {}
    response = Response()
    cats = [_make_category(1, "Visible")]
    collection = _make_collection(10, category_id=1, visibility="public", user_id=1)

    tree = await get_category_tree(request, response, student, _mock_db(cats, []))

    assert tree[0].collections == []
    gated_etag = response.headers["ETag"]
    request.headers = {"if-none-match": gated_etag}
    cached = await get_category_tree(request, Response(), student, AsyncMock())
    assert cached.status_code == 304

    monkeypatch.setattr(categories_router.settings, "collections_student_access", True)
    response = Response()
    tree = await get_category_tree(
        request, response, student, _mock_db3(cats, [], [collection])
    )

    assert response.status_code == 200
    assert response.headers["ETag"] != gated_etag
    assert [c.id for c in tree[0].collections] == [10]


async def test_category_tree_etag_varies_per_user(monkeypatch):
    """Epic #1975 §9: the ETag fragment includes the user id so two
    same-role viewers never share a cached tree (per-user content differs
    once Private ownership lands)."""
    monkeypatch.setattr(
        categories_router, "get_browse_revision", AsyncMock(return_value=7)
    )
    monkeypatch.setattr(categories_router, "_load_tree", AsyncMock(return_value=[]))
    etags = []
    for user_id in (1, 2):
        user = _make_user("admin")
        user.id = user_id
        request = MagicMock()
        request.headers = {}
        response = Response()
        await get_category_tree(request, response, user, AsyncMock())
        etags.append(response.headers["ETag"])
    assert etags[0] != etags[1]
    assert etags[0] == _expected_browse_etag(7, "admin", user_id=1)
    assert etags[1] == _expected_browse_etag(7, "admin", user_id=2)


async def test_load_tree_student_collection_visibility(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        categories_router.settings, "collections_enabled", True
    )
    student = _make_user(
        "student", programs=[_make_program(1)], groups=[SimpleNamespace(id=5)]
    )
    cat = _make_category(1, "Visible")
    colls = [
        _make_collection(10, 1, "private", user_id=99),      # not theirs
        _make_collection(11, 1, "private", user_id=1),       # own
        _make_collection(12, 1, "public", user_id=99),
        _make_collection(  # dual gate satisfied
            13, 1, "restricted", user_id=99, programs=[1], groups=[5]
        ),
        _make_collection(  # program leg fails
            14, 1, "restricted", user_id=99, programs=[2], groups=[5]
        ),
    ]
    db = _mock_db3([cat], [], colls)
    tree = await _load_tree(
        db, None, user=student, user_role="student",
        user_program_ids={1}, user_group_ids={5},
    )
    assert [c.id for c in tree[0].collections] == [11, 12, 13]
    perms = tree[0].collections[0].permissions
    assert perms.can_edit is True and perms.can_transfer is False


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_load_tree_flag_on_private_collections_owners_only(
    monkeypatch: pytest.MonkeyPatch, role: str,
) -> None:
    """Epic #1975 §5: with ``ACCESS_LEVELS_ENABLED`` a Private collection
    is owners-only in the Browse embed for every role, admins included —
    the embed honours the gate even though a filed Private row cannot
    exist in the DB."""
    monkeypatch.setattr(
        categories_router.settings, "collections_enabled", True
    )
    monkeypatch.setattr(
        categories_router.settings, "collections_student_access", True
    )
    monkeypatch.setattr(
        categories_router.settings, "access_levels_enabled", True
    )
    cats = [_make_category(1, "Alpha")]
    colls = [
        _make_collection(10, 1, "private", user_id=99),
        _make_collection(11, 1, "private", user_id=7),
        _make_collection(12, 1, "public", user_id=99),
    ]
    viewer = _make_user(role)
    viewer.id = 7
    db = _mock_db3(cats, [], colls)
    tree = await _load_tree(db, None, user=viewer, user_role=role)
    assert [c.id for c in tree[0].collections] == [11, 12]


async def test_load_tree_flag_on_private_collection_owner_sees(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The owner still sees their own Private row in the embed."""
    monkeypatch.setattr(
        categories_router.settings, "collections_enabled", True
    )
    monkeypatch.setattr(
        categories_router.settings, "collections_student_access", True
    )
    monkeypatch.setattr(
        categories_router.settings, "access_levels_enabled", True
    )
    cats = [_make_category(1, "Alpha")]
    colls = [
        _make_collection(10, 1, "private", user_id=99),
        _make_collection(12, 1, "public", user_id=7),
    ]
    owner = _make_user("student")
    owner.id = 99
    db = _mock_db3(cats, [], colls)
    tree = await _load_tree(db, None, user=owner, user_role="student")
    assert [c.id for c in tree[0].collections] == [10, 12]


async def test_load_tree_student_collection_member_filtering(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """image_count/cover reflect only images the student may view."""
    monkeypatch.setattr(
        categories_router.settings, "collections_enabled", True
    )
    student = _make_user("student")
    cat = _make_category(1, "Visible")
    colls = [
        _make_collection(
            10, 1, "public",
            images=[
                _make_image(5, "on", 1, active=True),
                _make_image(6, "off", 1, active=False),
            ],
        )
    ]
    db = _mock_db3([cat], [], colls)
    tree = await _load_tree(
        db, None, user=student, user_role="student",
        user_program_ids=set(), user_group_ids=set(),
    )
    [s] = tree[0].collections
    assert s.image_count == 1 and s.cover_thumb == "/thumb.jpg"


async def test_load_tree_collection_in_excluded_category_is_pruned(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A public collection inside a hidden category must not surface: the
    category ancestor gate applies on top of the collection gate."""
    monkeypatch.setattr(
        categories_router.settings, "collections_enabled", True
    )
    student = _make_user(
        "student", programs=[_make_program(1)], groups=[SimpleNamespace(id=5)]
    )
    cats = [
        _make_category(1, "Open"),
        _make_category(2, "RestrictedCat", programs=[_make_program(9)]),
    ]
    colls = [
        _make_collection(10, 1, "public"),
        _make_collection(11, 2, "public"),  # inside the hidden category
    ]
    db = _mock_db3(cats, [], colls)
    tree = await _load_tree(
        db, None, user=student, user_role="student",
        user_program_ids={1}, user_group_ids={5},
    )
    assert [c.label for c in tree] == ["Open"]
    assert [c.id for c in tree[0].collections] == [10]


async def test_delete_category_bumps_parent_and_root_scopes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    cat = _make_category(5, "Sub", parent_id=2)
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.delete = AsyncMock()
    db.commit = AsyncMock()
    images_result = MagicMock()
    images_result.scalars.return_value = []
    images_result.all.return_value = []  # no blocking collections (#2096)
    db.execute = AsyncMock(return_value=images_result)
    await delete_category(5, _make_user(), db=db)
    categories_router.bump_scopes.assert_awaited_once()
    # Parent scope loses the tile; the root scope is bumped as well because
    # the subtree's images were binned (their tiles disappear from every
    # scope). Collections block the delete outright (#2096 decision 24).
    assert categories_router.bump_scopes.call_args.args[1] == {2, 0}


# ── Category card image (issue #1609) ─────────────────────

CARD_THUMB_URL = "/api/tiles/10/thumbnail.jpeg"


def _decode_tile_token(url: str) -> dict:
    token = url.split("tile_token=", 1)[1]
    return jwt.decode(
        token,
        auth.auth_settings.jwt_secret,
        algorithms=[auth.auth_settings.jwt_algorithm],
    )


async def test_load_tree_card_image_inactive_image_student() -> None:
    """The pinned image may be inactive — the cover still resolves for
    students, with a thumbnail-only token and a scrubbed metadata_extra."""
    cat = _make_category(1, "Cat", metadata_={"card_image_id": 10})
    img = _make_image(
        10, "cover", category_id=1, active=False, thumb=CARD_THUMB_URL
    )
    db = _mock_db([cat], [img])

    tree = await _load_tree(db, None, user_role="student")

    node = tree[0]
    assert node.card_image_id == 10
    # ``field_serializer`` tokenizes at dump time (API-response shape).
    dumped = node.model_dump()
    assert dumped["card_thumb"].startswith(f"{CARD_THUMB_URL}?tile_token=")
    payload = _decode_tile_token(dumped["card_thumb"])
    assert payload["purpose"] == "thumb"
    assert payload["sid"] == 10
    assert "card_image_id" not in dumped["metadata_extra"]


async def test_load_tree_card_image_in_hidden_child_student() -> None:
    """A pin pointing into a hidden child subtree still resolves — the
    student sees the cover even though the child itself is excluded."""
    cats = [
        _make_category(1, "Parent", metadata_={"card_image_id": 10}),
        _make_category(2, "Hidden", parent_id=1, status="hidden"),
    ]
    img = _make_image(10, "cover", category_id=2, thumb=CARD_THUMB_URL)
    db = _mock_db(cats, [img])

    tree = await _load_tree(db, None, user_role="student")

    assert len(tree) == 1
    assert tree[0].children == []
    assert tree[0].card_image_id == 10
    card_thumb = tree[0].model_dump()["card_thumb"]
    assert _decode_tile_token(card_thumb)["purpose"] == "thumb"


async def test_load_tree_card_image_in_restricted_child_student() -> None:
    """A pin into a child restricted to a program the student lacks still
    resolves — visibility gates do not apply to the card cover."""
    cats = [
        _make_category(1, "Parent", metadata_={"card_image_id": 10}),
        _make_category(
            2, "Restricted", parent_id=1, programs=[_make_program(20)]
        ),
    ]
    img = _make_image(10, "cover", category_id=2, thumb=CARD_THUMB_URL)
    db = _mock_db(cats, [img])

    tree = await _load_tree(
        db, None, user_role="student",
        user_program_ids={10}, user_group_ids=set(),
    )

    assert tree[0].children == []
    assert tree[0].card_image_id == 10


async def test_load_tree_card_image_dangling_pin_is_null() -> None:
    cat = _make_category(1, "Cat", metadata_={"card_image_id": 999})
    db = _mock_db([cat], [])

    tree = await _load_tree(db, None, user_role="admin")

    assert tree[0].card_image_id is None
    assert tree[0].card_thumb is None


async def test_load_tree_card_image_outside_subtree_is_null() -> None:
    """A pin on an image that does not live in the category subtree does
    not resolve."""
    cats = [
        _make_category(1, "Cat", metadata_={"card_image_id": 10}),
        _make_category(2, "Other"),
    ]
    img = _make_image(10, "cover", category_id=2, thumb=CARD_THUMB_URL)
    db = _mock_db(cats, [img])

    tree = await _load_tree(db, None, user_role="admin")
    by_label = {c.label: c for c in tree}

    assert by_label["Cat"].card_image_id is None
    assert by_label["Cat"].card_thumb is None


async def test_load_tree_card_image_admin_keeps_metadata() -> None:
    """Editors keep the raw ``card_image_id`` in metadata_extra."""
    cat = _make_category(1, "Cat", metadata_={"card_image_id": 10})
    img = _make_image(10, "cover", category_id=1, thumb=CARD_THUMB_URL)
    db = _mock_db([cat], [img])

    tree = await _load_tree(db, None, user_role="admin")

    assert tree[0].metadata_extra == {"card_image_id": 10}
    assert tree[0].card_image_id == 10


async def test_get_category_resolves_card_image() -> None:
    cat = _make_category(1, "Cat", metadata_={"card_image_id": 10})
    img = _make_image(10, "cover", category_id=1, thumb=CARD_THUMB_URL)
    db = AsyncMock()
    db.get = AsyncMock(
        side_effect=lambda model, id_: {Category: cat, Image: img}[model]
    )

    result = await get_category(1, _make_user("admin"), db=db)
    out = categories_router.CategoryOut.model_validate(result).model_dump()

    assert out["card_image_id"] == 10
    assert out["card_thumb"].startswith(f"{CARD_THUMB_URL}?tile_token=")
    assert _decode_tile_token(out["card_thumb"])["purpose"] == "thumb"


async def test_update_category_card_image_nonexistent_rejected() -> None:
    cat = _make_category(1, "Cat")
    body = CategoryUpdate(metadata_extra={"card_image_id": 999})
    db = AsyncMock()
    db.get = AsyncMock(
        side_effect=lambda model, id_: cat if model is Category else None
    )

    with pytest.raises(HTTPException) as exc:
        await update_category(1, body, _mock_request(), MagicMock(), db=db)
    assert exc.value.status_code == 422


async def test_update_category_card_image_outside_subtree_rejected() -> None:
    cat = _make_category(1, "Cat")
    other = _make_category(2, "Other")
    img = _make_image(10, "cover", category_id=2, thumb=CARD_THUMB_URL)
    body = CategoryUpdate(metadata_extra={"card_image_id": 10})
    by_id = {1: cat, 2: other}
    db = AsyncMock()
    db.get = AsyncMock(
        side_effect=lambda model, id_: img if model is Image else by_id.get(id_)
    )

    with pytest.raises(HTTPException) as exc:
        await update_category(1, body, _mock_request(), MagicMock(), db=db)
    assert exc.value.status_code == 422
    assert "card_image_id" in exc.value.detail


async def test_update_category_card_image_unpin_allowed() -> None:
    cat = _make_category(1, "Cat", metadata_={"card_image_id": 10})
    body = CategoryUpdate(metadata_extra={"card_image_id": None})
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    resp = await update_category(1, body, _mock_request(), MagicMock(), db=db)
    data = _json.loads(resp.body)
    assert data["metadata_extra"] == {"card_image_id": None}


async def test_list_categories_student_card_scrubbed_and_resolved() -> None:
    """F3: the list endpoint resolves the cover for students while
    scrubbing ``card_image_id`` out of ``metadata_extra`` — same contract
    as the tree."""
    cat = _make_category(
        1, "Cat", metadata_={"card_image_id": 10, "note": "x"}
    )
    img = _make_image(10, "cover", category_id=1, thumb=CARD_THUMB_URL)

    vis_result = MagicMock()
    vis_result.scalars.return_value.unique.return_value.all.return_value = [
        cat
    ]
    list_result = MagicMock()
    list_result.scalars.return_value.all.return_value = [cat]

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[vis_result, list_result])
    db.get = AsyncMock(
        side_effect=lambda model, id_: img if model is Image else cat
    )

    result = await list_categories(
        _make_user("student"), parent_id=None, db=db
    )
    out = CategoryOut.model_validate(result[0]).model_dump()

    assert out["card_image_id"] == 10
    assert out["card_thumb"].startswith(f"{CARD_THUMB_URL}?tile_token=")
    assert _decode_tile_token(out["card_thumb"])["purpose"] == "thumb"
    assert out["metadata_extra"] == {"note": "x"}


async def test_list_categories_admin_keeps_raw_metadata() -> None:
    """Editors keep ``card_image_id`` in metadata_extra; resolved fields
    are still populated."""
    cat = _make_category(1, "Cat", metadata_={"card_image_id": 10})
    img = _make_image(10, "cover", category_id=1, thumb=CARD_THUMB_URL)

    list_result = MagicMock()
    list_result.scalars.return_value.all.return_value = [cat]

    db = AsyncMock()
    db.execute = AsyncMock(return_value=list_result)
    db.get = AsyncMock(
        side_effect=lambda model, id_: img if model is Image else cat
    )

    result = await list_categories(
        _make_user("admin"), parent_id=None, db=db
    )
    out = CategoryOut.model_validate(result[0]).model_dump()

    assert out["metadata_extra"] == {"card_image_id": 10}
    assert out["card_image_id"] == 10
    assert _decode_tile_token(out["card_thumb"])["purpose"] == "thumb"


async def test_update_category_valid_pin_response_carries_card_fields() -> None:
    """F4: a valid PATCH response carries the resolved pin and a
    thumbnail-scoped token — not nulls."""
    cat = _make_category(1, "Cat")
    img = _make_image(10, "cover", category_id=1, thumb=CARD_THUMB_URL)
    body = CategoryUpdate(metadata_extra={"card_image_id": 10})
    db = AsyncMock()
    db.get = AsyncMock(
        side_effect=lambda model, id_: img if model is Image else cat
    )
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    resp = await update_category(1, body, _mock_request(), MagicMock(), db=db)
    data = _json.loads(resp.body)

    assert data["card_image_id"] == 10
    assert data["card_thumb"].startswith(f"{CARD_THUMB_URL}?tile_token=")
    payload = _decode_tile_token(data["card_thumb"])
    assert payload["purpose"] == "thumb"
    assert payload["sid"] == 10


async def test_create_category_non_null_pin_rejected() -> None:
    """A new category has no subtree images, so any non-null pin is a 422."""
    body = CategoryCreate(
        label="Cat", parent_id=None,
        metadata_={"card_image_id": 10},
    )
    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None
    db = AsyncMock()
    db.execute = AsyncMock(return_value=dup_result)

    with pytest.raises(HTTPException) as exc:
        await create_category(body, _make_user("admin"), db=db)
    assert exc.value.status_code == 422
    assert "card_image_id" in exc.value.detail


async def test_create_category_null_pin_allowed() -> None:
    """``None`` unpins and is always allowed on create."""
    body = CategoryCreate(
        label="Cat", parent_id=None,
        metadata_={"card_image_id": None},
    )
    dup_result = MagicMock()
    dup_result.scalar_one_or_none.return_value = None
    db = AsyncMock()
    db.execute = AsyncMock(return_value=dup_result)
    db.add = MagicMock()
    db.commit = AsyncMock()
    db.refresh = AsyncMock()

    result = await create_category(body, _make_user("admin"), db=db)
    assert result._card_image_id is None
    assert result._card_thumb is None
    db.add.assert_called_once()


@pytest.mark.parametrize(
    ("role", "expected"),
    [("student", None), ("staff", "staff only"), ("instructor", "staff only"), ("admin", "staff only")],
)
async def test_load_tree_scrubs_instructor_note_for_students(role, expected) -> None:
    img = _make_image(10, "img", category_id=1)
    img.description = "public"
    img.instructor_note = "staff only"
    db = _mock_db([_make_category(1, "Cat")], [img])

    tree = await _load_tree(db, None, user_role=role)

    assert (tree[0].images[0].description, tree[0].images[0].instructor_note) == ("public", expected)
