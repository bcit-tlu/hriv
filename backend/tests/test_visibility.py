"""Tests for program-scoped visibility helpers."""

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

from app.board_views import BoardViewerContext
from app.collection_views import _ViewerContext
from app.visibility import (
    get_student_excluded_category_ids,
    home_collection_admits_student,
    image_is_live,
    image_row_visible_to_student,
    is_category_visible_to_student,
    live_images_clause,
    student_visible_images_clause,
    visible_home_collection_ids,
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
    home_collection_id: int | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=id, category_id=category_id, active=active, deleted_at=deleted_at,
        home_collection_id=home_collection_id,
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


# ── collection homes (epic #2091) ────────────────────────────


def _coll(
    id: int,
    visibility: str = "public",
    hidden: bool = False,
    category_id: int | None = None,
    programs: list | None = None,
    groups: list | None = None,
    owners: list | None = None,
    owner_program_id: int | None = None,
) -> SimpleNamespace:
    return SimpleNamespace(
        id=id, visibility=visibility, hidden=hidden, category_id=category_id,
        programs=programs or [], groups=groups or [], owners=owners or [],
        owner_program_id=owner_program_id,
    )


def _owner(id: int) -> SimpleNamespace:
    return SimpleNamespace(id=id)


# ── image_row_visible_to_student ─────────────────────────────


def test_row_inactive_never_visible() -> None:
    assert image_row_visible_to_student(
        _img(active=False, category_id=None), set(), set()
    ) is False
    assert image_row_visible_to_student(
        _img(active=False, home_collection_id=7), set(), {7}
    ) is False


def test_row_browse_root_visible() -> None:
    assert image_row_visible_to_student(
        _img(category_id=None), {1, 2}, set()
    ) is True


def test_row_category_home_follows_excluded_set() -> None:
    assert image_row_visible_to_student(_img(category_id=1), set(), set()) is True
    assert image_row_visible_to_student(_img(category_id=1), {1}, set()) is False


def test_row_collection_home_follows_visible_homes() -> None:
    assert image_row_visible_to_student(
        _img(category_id=None, home_collection_id=7), set(), {7}
    ) is True
    assert image_row_visible_to_student(
        _img(category_id=None, home_collection_id=7), set(), {8}
    ) is False
    assert image_row_visible_to_student(
        _img(category_id=None, home_collection_id=7), set(), set()
    ) is False


def test_row_collection_home_ignores_category_column() -> None:
    # CHECK ck_images_single_home keeps this row impossible in production,
    # but the home branch must win regardless: an image whose home is a
    # visible collection is visible even if category_id somehow points
    # into the excluded set.
    assert image_row_visible_to_student(
        _img(category_id=1, home_collection_id=7), {1}, {7}
    ) is True


# ── home_collection_admits_student ───────────────────────────


def test_home_public_unfiled_admits() -> None:
    coll = _coll(1, visibility="public")
    assert home_collection_admits_student(
        coll, _user("student"), set(), set(), set()
    ) is True


def test_home_public_filed_in_visible_category_admits() -> None:
    coll = _coll(1, visibility="public", category_id=5)
    assert home_collection_admits_student(
        coll, _user("student"), set(), set(), {1, 2}
    ) is True


def test_home_public_filed_in_excluded_category_denies() -> None:
    # Containers only narrow: a Public home filed in a category the
    # student cannot see admits no one.
    coll = _coll(1, visibility="public", category_id=5)
    assert home_collection_admits_student(
        coll, _user("student"), set(), set(), {5}
    ) is False


def test_home_restricted_dual_gate() -> None:
    coll = _coll(
        1, visibility="restricted", programs=[_prog(10)], groups=[_group(20)]
    )
    assert home_collection_admits_student(
        coll, _user("student"), {10}, {20}, set()
    ) is True
    assert home_collection_admits_student(
        coll, _user("student"), {10}, {99}, set()
    ) is False
    assert home_collection_admits_student(
        coll, _user("student"), {99}, {20}, set()
    ) is False


def test_home_restricted_empty_scope_denies() -> None:
    coll = _coll(1, visibility="restricted")
    assert home_collection_admits_student(
        coll, _user("student"), {10}, {20}, set()
    ) is False


def test_home_hidden_denies_non_owner_admits_owner() -> None:
    coll = _coll(1, visibility="public", hidden=True, owners=[_owner(42)])
    stranger = SimpleNamespace(id=1, role="student", programs=[], groups=[])
    owner = SimpleNamespace(id=42, role="student", programs=[], groups=[])
    assert home_collection_admits_student(coll, stranger, set(), set(), set()) is False
    assert home_collection_admits_student(coll, owner, set(), set(), set()) is True


def test_home_private_denies_student_non_owner() -> None:
    # Private collections can never hold images (epic model), but the gate
    # must still deny rather than leak if a row ever appears.
    coll = _coll(1, visibility="private", owners=[_owner(42)])
    assert home_collection_admits_student(
        coll, _user("student"), set(), set(), set()
    ) is False


def test_visible_home_collection_ids_batch() -> None:
    colls = [
        _coll(1, visibility="public"),
        _coll(2, visibility="restricted", programs=[_prog(10)]),
        _coll(3, visibility="public", category_id=5),
        _coll(4, visibility="public", hidden=True),
    ]
    # 1 admits (public unfiled); 2 denies (no program overlap); 3 denies
    # (filed in excluded category 5); 4 denies (hidden, not owned).
    assert visible_home_collection_ids(
        colls, _user("student"), set(), set(), {5}
    ) == {1}
    # A student in program 10 also gains collection 2.
    assert visible_home_collection_ids(
        colls, _user("student"), {10}, set(), {5}
    ) == {1, 2}


# ── student_visible_images_clause (SQL twin) ─────────────────


def test_sql_twin_includes_active_and_home_branches() -> None:
    sql = str(
        student_visible_images_clause({1, 2}, {7}).compile(
            compile_kwargs={"literal_binds": True}
        )
    )
    assert "images.active IS true" in sql
    assert "images.home_collection_id IS NULL" in sql
    assert "images.category_id NOT IN (1, 2)" in sql
    assert "images.home_collection_id IN (7)" in sql


def test_sql_twin_empty_sets_degenerate_safely() -> None:
    sql = str(
        student_visible_images_clause(set(), set()).compile(
            compile_kwargs={"literal_binds": True}
        )
    )
    # No excluded categories → no NOT IN clause; no visible homes → no
    # IN clause, so collection-home rows can never pass.
    assert sql == (
        "images.active IS true AND images.home_collection_id IS NULL"
    )


def test_sql_twin_no_excluded_categories() -> None:
    sql = str(
        student_visible_images_clause(set(), {7}).compile(
            compile_kwargs={"literal_binds": True}
        )
    )
    assert "NOT IN" not in sql
    assert "images.home_collection_id IN (7)" in sql


# ── viewer contexts honour the home rule ─────────────────────


def test_viewer_context_collection_home() -> None:
    ctx = _ViewerContext(
        _user("student"), set(), visible_home_collection_ids={7}
    )
    assert ctx.can_view_image(_img(category_id=None, home_collection_id=7)) is True
    assert ctx.can_view_image(_img(category_id=None, home_collection_id=8)) is False
    # Category-home behaviour unchanged.
    assert ctx.can_view_image(_img(category_id=1)) is True


def test_viewer_context_default_homes_deny() -> None:
    # A context built without the homes set (legacy callers) denies
    # collection-home rows — safe default until all callers are migrated.
    ctx = _ViewerContext(_user("student"), set())
    assert ctx.can_view_image(_img(category_id=None, home_collection_id=7)) is False


def test_viewer_context_non_student_bypasses_home_rule() -> None:
    ctx = _ViewerContext(_user("admin"), None)
    assert ctx.can_view_image(_img(category_id=None, home_collection_id=7)) is True
    assert ctx.can_view_image(_img(active=False, home_collection_id=7)) is True


def test_board_viewer_context_collection_home() -> None:
    ctx = BoardViewerContext(
        _user("student"), set(), visible_home_collection_ids={7}
    )
    assert ctx.can_view_image(_img(category_id=None, home_collection_id=7)) is True
    assert ctx.can_view_image(_img(category_id=None, home_collection_id=8)) is False


def test_board_viewer_context_non_student_bypasses_home_rule() -> None:
    ctx = BoardViewerContext(_user("instructor"), None)
    assert ctx.can_view_image(_img(category_id=None, home_collection_id=7)) is True
