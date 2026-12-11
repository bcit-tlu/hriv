"""Board authority matrix and Marker visibility/source rules."""

from types import SimpleNamespace as NS

import pytest

from app.authz import (
    can_change_board_scope, can_delete_board, can_delete_marker,
    can_edit_board, can_edit_marker, can_transfer_board, can_view_board,
    is_board_owner, is_marker_owner,
)
from app.board_views import BoardViewerContext
from app.database import settings


def user(role="student"):
    return NS(id=1, role=role, programs=[NS(id=10)], groups=[NS(id=20)])


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
@pytest.mark.parametrize("visibility", ["private", "public", "restricted"])
@pytest.mark.parametrize("programs", [[], [10], [99]])
@pytest.mark.parametrize("groups", [[], [20], [99]])
@pytest.mark.parametrize("owner", [False, True])
def test_board_visibility_matrix(role, visibility, programs, groups, owner):
    caller = user(role)
    board = NS(
        owners=[caller] if owner else [], visibility=visibility,
        programs=[NS(id=p) for p in programs], groups=[NS(id=g) for g in groups],
    )
    gate = (not programs or 10 in programs) and (not groups or 20 in groups)
    # Restricted needs a target (epic #1975 §6): a scopeless Restricted
    # board admits no student — the read-path backstop.
    restricted_visible = bool(programs or groups) and gate
    expected = (
        role != "student" or owner or visibility == "public"
        or (visibility == "restricted" and restricted_visible)
    )
    assert can_view_board(caller, board, {10}, {20}) == expected
    assert is_board_owner(caller, board) == owner


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
@pytest.mark.parametrize("visibility", ["private", "public", "restricted"])
@pytest.mark.parametrize("hidden", [False, True])
@pytest.mark.parametrize("owner", [False, True])
def test_context_board_gate_honours_hidden(role, visibility, hidden, owner):
    """epic #1975: a hidden Board drops out for students who do not own it;
    owners keep access. Non-students are unaffected. Private is never
    hidden (CHECK), so hidden+private rows collapse to private anyway."""
    caller = user(role)
    ctx = BoardViewerContext(caller, set() if role == "student" else None)
    board = NS(
        owners=[caller] if owner else [], visibility=visibility,
        hidden=hidden, programs=[], groups=[],
    )
    # Restricted needs a target (epic #1975 §6): this fixture has an empty
    # scope, so a student never sees it through the restricted gate.
    base = (
        role != "student" or owner or visibility == "public"
    )
    expected = base and (
        not hidden or visibility == "private" or role != "student" or owner
    )
    assert ctx.can_view_board(board) == expected


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
@pytest.mark.parametrize("owners", [[], [1], [1, 2], [2]])
@pytest.mark.parametrize("program", [None, 10, 99])
def test_board_write_authority(role, owners, program):
    caller = user(role)
    board = NS(owners=[NS(id=i) for i in owners], owner_program_id=program)
    owns = 1 in owners
    manages = role == "instructor" and (owns or program == 10)
    edit = role == "admin" or manages or (role in ("staff", "student") and owns)
    scope = (
        role == "admin" or manages
        or (role in ("staff", "student") and owners == [1] and program is None)
    )
    assert can_edit_board(caller, board) == edit
    assert can_change_board_scope(caller, board) == scope
    assert can_delete_board(caller, board) == scope
    assert can_transfer_board(caller, board) == (role == "admin" or manages)


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
@pytest.mark.parametrize("owners", [[], [1], [1, 2], [2]])
def test_marker_write_authority(role, owners):
    caller = user(role)
    item = NS(owners=[NS(id=i) for i in owners])
    assert is_marker_owner(caller, item) == (1 in owners)
    assert can_edit_marker(caller, item) == (role == "admin" or 1 in owners)
    assert can_delete_marker(caller, item) == (role == "admin" or 1 in owners)


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
@pytest.mark.parametrize("active,category_id", [(False, None), (True, 99), (True, None)])
@pytest.mark.parametrize("owner,board_visible", [(False, False), (False, True), (True, False)])
def test_image_gate_cannot_be_bypassed(role, active, category_id, owner, board_visible):
    caller = user(role)
    ctx = BoardViewerContext(caller, {99} if role == "student" else None)
    item = NS(
        owners=[caller] if owner else [],
        image=NS(
            active=active, category_id=category_id, deleted_at=None,
            home_collection_id=None,
        ),
    )
    expected = (
        (role != "student" or (active and category_id != 99))
        and (role != "student" or owner or board_visible)
    )
    assert ctx.can_view_marker(item, [NS()] if board_visible else []) == expected


async def test_context_passes_both_membership_dimensions(monkeypatch):
    from unittest.mock import AsyncMock
    from app import board_views

    excluded = AsyncMock(return_value={42})
    monkeypatch.setattr(board_views, "get_student_excluded_category_ids", excluded)
    homes = AsyncMock(return_value={7})
    monkeypatch.setattr(
        board_views, "get_student_visible_home_collection_ids", homes
    )
    caller = user()
    db = object()
    ctx = await BoardViewerContext.build(db, caller)
    excluded.assert_awaited_once_with(db, {10}, {20})
    homes.assert_awaited_once_with(db, caller, {10}, {20}, {42})
    assert ctx.excluded_category_ids == {42}
    assert ctx.visible_home_collection_ids == {7}


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
@pytest.mark.parametrize("visibility", ["private", "public", "restricted"])
@pytest.mark.parametrize("owner", [False, True])
def test_board_visibility_matrix_flag_on(monkeypatch, role, visibility, owner):
    """Epic #1975 §5: with ``ACCESS_LEVELS_ENABLED`` a Private Board is
    owners-only for every role — admins included (the admin view-all path
    is the later epic issue). Public/Restricted rules are unchanged."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    caller = user(role)
    board = NS(
        owners=[caller] if owner else [], visibility=visibility,
        owner_program_id=None, programs=[], groups=[],
    )
    expected = owner if visibility == "private" else (
        role != "student" or owner or visibility == "public"
    )
    assert can_view_board(caller, board, {10}, {20}) == expected


def test_flag_on_program_owned_private_board_grants_nothing(monkeypatch):
    """Program ownership never grants Private access (epic decision 2) —
    not even to an instructor of that program."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    board = NS(
        owners=[], visibility="private", owner_program_id=10,
        programs=[], groups=[],
    )
    for role in ("admin", "instructor", "staff", "student"):
        assert can_view_board(user(role), board, {10}, {20}) is False


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
@pytest.mark.parametrize(
    "owner,board_visible",
    [(False, False), (False, True), (True, False)],
)
def test_marker_gate_flag_on_is_owner_or_visible_board(
    monkeypatch, role, owner, board_visible,
):
    """Epic #1975 §7: flag on applies the student Marker rule to every
    role — the image must be visible AND the caller must own the Marker
    or see ≥1 of its Boards."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    caller = user(role)
    ctx = BoardViewerContext(caller, set() if role == "student" else None)
    item = NS(
        owners=[caller] if owner else [],
        image=NS(
            active=True, category_id=None, deleted_at=None,
            home_collection_id=None,
        ),
    )
    assert ctx.can_view_marker(
        item, [NS()] if board_visible else []
    ) == (owner or board_visible)


def test_flag_on_private_board_contributes_no_marker_access(monkeypatch):
    """Epic #1975 §7 (ports superseded #1960): another owner's Private
    Board is invisible entirely, so it neither makes a Marker viewable
    nor contributes a source tag."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    caller = user("instructor")
    ctx = BoardViewerContext(caller, None)
    private_admin = NS(
        id=1, visibility="private", hidden=False, owner_program_id=None,
        owners=[NS(id=99, role="admin")], programs=[], groups=[],
    )
    assert ctx.can_view_board(private_admin) is False
    item = NS(
        owners=[],
        image=NS(
            active=True, category_id=None, deleted_at=None,
            home_collection_id=None,
        ),
    )
    boards = ctx.visible_boards([NS(board=private_admin)])
    assert boards == []
    assert ctx.can_view_marker(item, boards) is False
    assert ctx.source(item, boards) is None


def test_source_precedence_and_unlabelled_private_student_content():
    caller = user("staff")
    ctx = BoardViewerContext(caller, None)
    item = NS(owners=[])
    public = NS(visibility="public", hidden=False, owner_program_id=None, owners=[NS(role="student")])
    hidden = NS(visibility="public", hidden=True, owner_program_id=None, owners=[NS(role="student")])
    instructor = NS(visibility="private", hidden=False, owner_program_id=None, owners=[NS(role="instructor")])
    program = NS(visibility="private", hidden=False, owner_program_id=10, owners=[])
    private = NS(visibility="private", hidden=False, owner_program_id=None, owners=[NS(role="student")])
    assert ctx.source(item, [private]) is None
    # A hidden Board never labels a marker "public" (epic #1975).
    assert ctx.source(item, [hidden]) is None
    assert ctx.source(item, [public]) == "public"
    assert ctx.source(item, [public, instructor]) == "instructor"
    assert ctx.source(item, [program]) == "instructor"
    item.owners = [caller]
    assert ctx.source(item, [public, instructor, program]) == "mine"
