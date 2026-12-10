"""Tests for program-scoped visibility helpers."""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from app.board_views import BoardViewerContext
from app.collection_views import _ViewerContext
from app.visibility import (
    get_student_excluded_category_ids,
    image_is_live,
    is_category_visible_to_student,
    live_images_clause,
)


def _prog(id: int) -> SimpleNamespace:
    return SimpleNamespace(id=id)


def _group(id: int) -> SimpleNamespace:
    return SimpleNamespace(id=id)


def _cat(
    id: int,
    parent_id: int | None = None,
    status: str = "active",
    programs: list | None = None,
    groups: list | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=id,
        parent_id=parent_id,
        status=status,
        programs=programs or [],
        groups=groups or [],
    )


def _mock_db_for_excluded(categories: list) -> AsyncMock:
    db = AsyncMock()
    result = MagicMock()
    result.scalars.return_value.unique.return_value.all.return_value = categories
    db.execute = AsyncMock(return_value=result)
    return db


# ── get_student_excluded_category_ids ────────────────────────


async def test_excluded_empty_database() -> None:
    db = _mock_db_for_excluded([])
    excluded = await get_student_excluded_category_ids(db, {1}, set())
    assert excluded == set()


async def test_excluded_no_restrictions() -> None:
    cats = [_cat(1), _cat(2)]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(db, {1}, set())
    assert excluded == set()


async def test_excluded_hidden_category() -> None:
    cats = [_cat(1, status="hidden"), _cat(2)]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(db, {1}, set())
    assert excluded == {1}


async def test_excluded_program_restricted_no_overlap() -> None:
    cats = [_cat(1, programs=[_prog(10)]), _cat(2)]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(db, {20}, set())
    assert excluded == {1}


async def test_excluded_program_restricted_with_overlap() -> None:
    cats = [_cat(1, programs=[_prog(10)]), _cat(2)]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(db, {10}, set())
    assert excluded == set()


async def test_excluded_cascade_from_hidden_parent() -> None:
    cats = [
        _cat(1, status="hidden"),
        _cat(2, parent_id=1),
        _cat(3, parent_id=2),
    ]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(db, {1}, set())
    assert excluded == {1, 2, 3}


async def test_excluded_cascade_from_program_restricted_parent() -> None:
    cats = [
        _cat(1, programs=[_prog(10)]),
        _cat(2, parent_id=1),
        _cat(3, parent_id=2),
    ]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(db, {20}, set())
    assert excluded == {1, 2, 3}


async def test_excluded_child_visible_when_parent_unrestricted() -> None:
    cats = [
        _cat(1),
        _cat(2, parent_id=1, programs=[_prog(10)]),
    ]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(db, {10}, set())
    assert excluded == set()


async def test_excluded_mixed_tree() -> None:
    """Parent restricted to prog 10, child unrestricted, grandchild restricted to prog 20."""
    cats = [
        _cat(1, programs=[_prog(10)]),
        _cat(2, parent_id=1),
        _cat(3, parent_id=2, programs=[_prog(20)]),
        _cat(4),
    ]
    db = _mock_db_for_excluded(cats)
    # User has prog 10: cat 1 visible, cat 2 cascades (parent visible), cat 3 restricted to 20 only
    excluded = await get_student_excluded_category_ids(db, {10}, set())
    assert excluded == {3}


async def test_excluded_user_no_programs() -> None:
    cats = [_cat(1, programs=[_prog(10)])]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(db, set(), set())
    assert excluded == {1}


# ── is_category_visible_to_student ───────────────────────────


async def test_visible_none_category() -> None:
    db = AsyncMock()
    result = await is_category_visible_to_student(db, None, {1}, set())
    assert result is True


async def test_visible_active_no_restrictions() -> None:
    cat = _cat(5, parent_id=None)
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    result = await is_category_visible_to_student(db, 5, {1}, set())
    assert result is True


async def test_visible_hidden_category() -> None:
    cat = _cat(5, parent_id=None, status="hidden")
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    result = await is_category_visible_to_student(db, 5, {1}, set())
    assert result is False


async def test_visible_program_restricted_no_overlap() -> None:
    cat = _cat(5, parent_id=None, programs=[_prog(10)])
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    result = await is_category_visible_to_student(db, 5, {20}, set())
    assert result is False


async def test_visible_program_restricted_with_overlap() -> None:
    cat = _cat(5, parent_id=None, programs=[_prog(10)])
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    result = await is_category_visible_to_student(db, 5, {10}, set())
    assert result is True


async def test_visible_hidden_ancestor() -> None:
    child = _cat(5, parent_id=3)
    parent = _cat(3, parent_id=None, status="hidden")

    async def mock_get(model, id_val):
        return {5: child, 3: parent}.get(id_val)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=mock_get)
    result = await is_category_visible_to_student(db, 5, {1}, set())
    assert result is False


async def test_visible_program_restricted_ancestor() -> None:
    child = _cat(5, parent_id=3)
    parent = _cat(3, parent_id=None, programs=[_prog(10)])

    async def mock_get(model, id_val):
        return {5: child, 3: parent}.get(id_val)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=mock_get)
    result = await is_category_visible_to_student(db, 5, {20}, set())
    assert result is False


async def test_visible_category_not_in_db() -> None:
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)
    result = await is_category_visible_to_student(db, 999, {1}, set())
    assert result is True


# ── group gate (second visibility dimension) ─────────────────


async def test_excluded_group_restricted_no_overlap() -> None:
    cats = [_cat(1, groups=[_group(10)]), _cat(2)]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(
        db, set(), user_group_ids={20}
    )
    assert excluded == {1}


async def test_excluded_group_restricted_with_overlap() -> None:
    cats = [_cat(1, groups=[_group(10)]), _cat(2)]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(
        db, set(), user_group_ids={10}
    )
    assert excluded == set()


async def test_excluded_dual_gate_requires_both() -> None:
    """Category restricted by both program AND group; student must satisfy both."""
    cats = [_cat(1, programs=[_prog(10)], groups=[_group(20)])]
    db = _mock_db_for_excluded(cats)

    # In program but not group → excluded.
    assert await get_student_excluded_category_ids(
        db, {10}, user_group_ids={99}
    ) == {1}


async def test_excluded_dual_gate_in_group_not_program() -> None:
    cats = [_cat(1, programs=[_prog(10)], groups=[_group(20)])]
    db = _mock_db_for_excluded(cats)
    # In group but not program → still excluded (AND).
    assert await get_student_excluded_category_ids(
        db, {99}, user_group_ids={20}
    ) == {1}


async def test_excluded_dual_gate_in_both_visible() -> None:
    cats = [_cat(1, programs=[_prog(10)], groups=[_group(20)])]
    db = _mock_db_for_excluded(cats)
    assert await get_student_excluded_category_ids(
        db, {10}, user_group_ids={20}
    ) == set()


async def test_excluded_cascade_from_group_restricted_parent() -> None:
    cats = [
        _cat(1, groups=[_group(10)]),
        _cat(2, parent_id=1),
        _cat(3, parent_id=2),
    ]
    db = _mock_db_for_excluded(cats)
    excluded = await get_student_excluded_category_ids(
        db, set(), user_group_ids={99}
    )
    assert excluded == {1, 2, 3}


async def test_visible_group_restricted_no_overlap() -> None:
    cat = _cat(5, parent_id=None, groups=[_group(10)])
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    result = await is_category_visible_to_student(
        db, 5, set(), user_group_ids={20}
    )
    assert result is False


async def test_visible_group_restricted_with_overlap() -> None:
    cat = _cat(5, parent_id=None, groups=[_group(10)])
    db = AsyncMock()
    db.get = AsyncMock(return_value=cat)
    result = await is_category_visible_to_student(
        db, 5, set(), user_group_ids={10}
    )
    assert result is True


async def test_visible_group_restricted_ancestor() -> None:
    child = _cat(5, parent_id=3)
    parent = _cat(3, parent_id=None, groups=[_group(10)])

    async def mock_get(model, id_val):
        return {5: child, 3: parent}.get(id_val)

    db = AsyncMock()
    db.get = AsyncMock(side_effect=mock_get)
    result = await is_category_visible_to_student(
        db, 5, set(), user_group_ids={20}
    )
    assert result is False


# ── recycle bin: deleted images are invisible to every role ──


def _img(
    id: int = 1,
    category_id: int | None = 1,
    active: bool = True,
    deleted_at: datetime | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=id, category_id=category_id, active=active, deleted_at=deleted_at,
    )


def _user(role: str) -> SimpleNamespace:
    return SimpleNamespace(id=1, role=role, programs=[], groups=[])


_DELETED = datetime(2026, 1, 1, tzinfo=timezone.utc)


def test_image_is_live_missing_row() -> None:
    assert image_is_live(None) is False


def test_image_is_live_normal_row() -> None:
    assert image_is_live(_img()) is True


def test_image_is_live_binned_row() -> None:
    assert image_is_live(_img(deleted_at=_DELETED)) is False


def test_live_images_clause_sql() -> None:
    assert str(live_images_clause()) == "images.deleted_at IS NULL"


def test_viewer_context_deleted_invisible_to_admin() -> None:
    ctx = _ViewerContext(_user("admin"), None)
    assert ctx.can_view_image(_img()) is True
    assert ctx.can_view_image(_img(deleted_at=_DELETED)) is False


def test_viewer_context_deleted_invisible_to_student() -> None:
    ctx = _ViewerContext(_user("student"), set())
    assert ctx.can_view_image(_img()) is True
    assert ctx.can_view_image(_img(deleted_at=_DELETED)) is False


def test_board_viewer_context_deleted_invisible_to_admin() -> None:
    ctx = BoardViewerContext(_user("admin"), None)
    assert ctx.can_view_image(_img()) is True
    assert ctx.can_view_image(_img(deleted_at=_DELETED)) is False


def test_board_viewer_context_deleted_invisible_to_student() -> None:
    ctx = BoardViewerContext(_user("student"), set())
    assert ctx.can_view_image(_img()) is True
    assert ctx.can_view_image(_img(deleted_at=_DELETED)) is False


def test_visible_images_drops_binned_members() -> None:
    live, binned = _img(id=1), _img(id=2, deleted_at=_DELETED)
    links = [SimpleNamespace(image=live), SimpleNamespace(image=binned)]
    ctx = _ViewerContext(_user("admin"), None)
    collection = SimpleNamespace(image_links=links)
    assert [img.id for img in ctx.visible_images(collection)] == [1]
