"""Tests for the pure authorization predicate helpers in ``app.authz``."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.authz import (
    can_attach_group_to_category,
    can_attach_group_to_collection,
    can_attach_program_to_category,
    can_attach_program_to_collection,
    can_change_collection_scope,
    can_delete_collection,
    can_edit_category,
    can_edit_collection,
    can_manage_group,
    can_transfer_collection,
    can_view_collection,
    user_has_admin_program,
)


def _user(role: str, id: int = 1, programs: list | None = None) -> SimpleNamespace:
    return SimpleNamespace(
        id=id,
        role=role,
        programs=[SimpleNamespace(id=p) for p in (programs or [])],
    )


# ── can_edit_category ─────────────────────────────────────


def test_can_edit_category_admin_and_instructor() -> None:
    assert can_edit_category(_user("admin")) is True
    assert can_edit_category(_user("instructor")) is True


def test_can_edit_category_student_denied() -> None:
    assert can_edit_category(_user("student")) is False


# ── can_manage_group ──────────────────────────────────────


def test_can_manage_group_admin_always() -> None:
    assert can_manage_group(_user("admin"), []) is True
    assert can_manage_group(_user("admin"), [99]) is True


def test_can_manage_group_instructor_owner() -> None:
    assert can_manage_group(_user("instructor", id=7), [7, 8]) is True


def test_can_manage_group_instructor_non_owner() -> None:
    assert can_manage_group(_user("instructor", id=7), [8, 9]) is False


def test_can_manage_group_student_denied() -> None:
    assert can_manage_group(_user("student", id=7), [7]) is False


# ── can_attach_program_to_category ────────────────────────


def test_can_attach_program_admin_any() -> None:
    assert can_attach_program_to_category(_user("admin"), 123) is True


def test_can_attach_program_instructor_own_only() -> None:
    instructor = _user("instructor", programs=[1, 2])
    assert can_attach_program_to_category(instructor, 1) is True
    assert can_attach_program_to_category(instructor, 3) is False


def test_can_attach_program_student_denied() -> None:
    assert can_attach_program_to_category(_user("student", programs=[1]), 1) is False


# ── can_attach_group_to_category ──────────────────────────


def test_can_attach_group_admin_any() -> None:
    assert can_attach_group_to_category(_user("admin"), [99]) is True


def test_can_attach_group_instructor_owner_only() -> None:
    instructor = _user("instructor", id=5)
    assert can_attach_group_to_category(instructor, [5]) is True
    assert can_attach_group_to_category(instructor, [6]) is False


def test_can_attach_group_student_denied() -> None:
    assert can_attach_group_to_category(_user("student", id=5), [5]) is False


# ── user_has_admin_program ────────────────────────────────


def test_user_has_admin_program_true_when_admin_program() -> None:
    user = SimpleNamespace(programs=[SimpleNamespace(name="Admin")])
    assert user_has_admin_program(user) is True


def test_user_has_admin_program_false_for_other_programs() -> None:
    user = SimpleNamespace(programs=[SimpleNamespace(name="Nursing")])
    assert user_has_admin_program(user) is False


def test_user_has_admin_program_false_when_no_programs() -> None:
    user = SimpleNamespace(programs=[])
    assert user_has_admin_program(user) is False


# ── collections ───────────────────────────────────────────

def _collection(
    visibility: str = "private",
    user_id: int | None = 10,
    owner_ids: list[int] | None = None,
    owner_program_id: int | None = None,
    programs: list | None = None,
    groups: list | None = None,
) -> SimpleNamespace:
    # ``user_id`` is creator-only audit (#1531); ownership is the ``owners``
    # list, defaulting to the creator like the migration backfill.
    if owner_ids is None:
        owner_ids = [user_id] if user_id is not None else []
    return SimpleNamespace(
        visibility=visibility,
        user_id=user_id,
        owners=[SimpleNamespace(id=uid, name=f"user{uid}") for uid in owner_ids],
        owner_program_id=owner_program_id,
        programs=[SimpleNamespace(id=p) for p in (programs or [])],
        groups=[SimpleNamespace(id=g) for g in (groups or [])],
    )


def test_can_view_collection_non_students_see_all(monkeypatch) -> None:
    from app.database import settings

    monkeypatch.setattr(settings, "access_levels_enabled", False)
    private = _collection("private", user_id=10)
    for role in ("admin", "instructor", "staff"):
        assert can_view_collection(_user(role, id=1), private, set(), set()) is True


def test_can_view_collection_private_is_owners_only_with_flag(monkeypatch) -> None:
    """Epic #1975 §5: with ``ACCESS_LEVELS_ENABLED`` a ``private``
    collection is visible only to its user owners — sole or co-owners —
    for *every* role, admins included (the admin view-all path is the
    later epic issue). Program ownership never grants Private access
    (epic decision 2), and an owner-less Private row is unreachable."""
    from app.database import settings

    monkeypatch.setattr(settings, "access_levels_enabled", True)
    private = _collection("private", owner_ids=[10])
    co_owned = _collection("private", owner_ids=[10, 11])
    program_owned = _collection(
        "private", user_id=None, owner_ids=[], owner_program_id=3
    )
    orphaned = _collection(
        "private", user_id=None, owner_ids=[], owner_program_id=None
    )
    for role in ("admin", "instructor", "staff", "student"):
        assert can_view_collection(_user(role, id=10), private, set(), set()) is True
        assert can_view_collection(_user(role, id=11), co_owned, set(), set()) is True
        for probe in (private, co_owned):
            assert can_view_collection(_user(role, id=99), probe, set(), set()) is False
        # Program membership never stands in for a user-owner row.
        assert can_view_collection(
            _user(role, id=7, programs=[3]), program_owned, set(), set()
        ) is False
        assert can_view_collection(_user(role, id=1), orphaned, set(), set()) is False


def test_can_view_collection_admin_access_opt_in(monkeypatch) -> None:
    """Epic #1975 §8 (#1984): with the flag on, ``admin_access=True``
    admits a non-owner admin to a Private item. Other roles passing it
    stay denied (the dependency already 403s them — this is the
    defence-in-depth recheck), and an admin without the opt-in is still
    treated as a non-owner. With the flag off the gate ignores the
    parameter and falls through to the legacy rules."""
    from app.database import settings

    monkeypatch.setattr(settings, "access_levels_enabled", True)
    private = _collection("private", owner_ids=[10])
    assert can_view_collection(
        _user("admin", id=99), private, set(), set(), admin_access=True
    ) is True
    assert can_view_collection(
        _user("admin", id=99), private, set(), set()
    ) is False
    for role in ("instructor", "staff", "student"):
        assert can_view_collection(
            _user(role, id=99), private, set(), set(), admin_access=True
        ) is False

    monkeypatch.setattr(settings, "access_levels_enabled", False)
    # Flag off: legacy behaviour — admins already see everything.
    assert can_view_collection(
        _user("admin", id=99), private, set(), set(), admin_access=True
    ) is True


async def test_admin_access_opt_in_dependency(monkeypatch) -> None:
    """The shared dependency (#1984) admits only an explicit admin opt-in
    under ``ACCESS_LEVELS_ENABLED``: flag-off 404s like any absent
    feature, non-admins get 403, and an absent parameter resolves False
    for every role without touching the flag."""
    from app.auth import admin_access_opt_in
    from app.database import settings

    admin = _user("admin", id=1)
    instructor = _user("instructor", id=2)

    monkeypatch.setattr(settings, "access_levels_enabled", True)
    assert await admin_access_opt_in(admin, True) is True
    assert await admin_access_opt_in(admin, False) is False
    assert await admin_access_opt_in(instructor, False) is False
    with pytest.raises(HTTPException) as exc:
        await admin_access_opt_in(instructor, True)
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        await admin_access_opt_in(_user("student", id=3), True)
    assert exc.value.status_code == 403

    monkeypatch.setattr(settings, "access_levels_enabled", False)
    with pytest.raises(HTTPException) as exc:
        await admin_access_opt_in(admin, True)
    assert exc.value.status_code == 404
    # An absent parameter short-circuits before the flag check.
    assert await admin_access_opt_in(admin, False) is False


def test_can_view_collection_private_non_owner_matrix_when_flag_on(monkeypatch) -> None:
    """Flag-on public/restricted rules are unchanged for non-students —
    only ``private`` switches to owners-only."""
    from app.database import settings

    monkeypatch.setattr(settings, "access_levels_enabled", True)
    public = _collection("public", user_id=10)
    restricted = _collection("restricted", user_id=10, programs=[1])
    for role in ("admin", "instructor", "staff"):
        assert can_view_collection(_user(role, id=99), public, set(), set()) is True
        assert can_view_collection(_user(role, id=99), restricted, set(), set()) is True


def test_can_view_collection_student_owner_and_public() -> None:
    owner = _user("student", id=10)
    assert can_view_collection(owner, _collection("private", user_id=10), set(), set()) is True
    other = _user("student", id=2)
    assert can_view_collection(other, _collection("private", user_id=10), set(), set()) is False
    assert can_view_collection(other, _collection("public", user_id=10), set(), set()) is True


def test_can_view_collection_student_restricted_dual_gate() -> None:
    student = _user("student", id=2)
    both = _collection("restricted", programs=[1], groups=[5])
    assert can_view_collection(student, both, {1}, {5}) is True
    assert can_view_collection(student, both, {1}, {6}) is False  # group gate fails
    assert can_view_collection(student, both, {9}, {5}) is False  # program gate fails
    assert can_view_collection(student, both, set(), set()) is False
    # Empty scope on a dimension is unrestricted on that dimension.
    assert can_view_collection(student, _collection("restricted", programs=[1]), {1}, set()) is True
    assert can_view_collection(student, _collection("restricted", groups=[5]), set(), {5}) is True
    # Restricted needs a target (epic #1975 §6): a scopeless Restricted row
    # should not exist — the backstop admits no student if one ever does.
    assert can_view_collection(student, _collection("restricted"), set(), set()) is False


def test_can_edit_and_delete_collection() -> None:
    owned = _collection(user_id=10)
    co_owned = _collection(user_id=10, owner_ids=[10, 11])
    program_owned = _collection(user_id=None, owner_program_id=3)
    orphaned = _collection(user_id=None, owner_program_id=None)

    assert can_edit_collection(_user("admin", id=1), orphaned) is True
    assert can_delete_collection(_user("admin", id=1), owned) is True

    # Students: sole and co-owners edit content; strangers do not.
    assert can_edit_collection(_user("student", id=10), owned) is True
    assert can_edit_collection(_user("student", id=11), co_owned) is True
    assert can_edit_collection(_user("student", id=12), co_owned) is False
    # Staff hold the same ownership-based rights as students (#1531):
    # they edit collections they own or co-own, not strangers'.
    assert can_edit_collection(_user("staff", id=10), owned) is True
    assert can_edit_collection(_user("staff", id=11), co_owned) is True
    assert can_edit_collection(_user("staff", id=12), co_owned) is False

    assert can_edit_collection(_user("instructor", id=7, programs=[3]), program_owned) is True
    assert can_edit_collection(_user("instructor", id=7, programs=[4]), program_owned) is False
    assert can_edit_collection(_user("student", id=7, programs=[3]), program_owned) is False
    assert can_edit_collection(_user("instructor", id=7, programs=[3]), orphaned) is False
    assert can_edit_collection(_user("instructor", id=11), co_owned) is True
    assert can_delete_collection(_user("instructor", id=7, programs=[3]), program_owned) is True


def test_can_change_scope_and_delete_collection() -> None:
    """Scope changes and deletion: admins/instructors mirror edit; students
    and staff need sole ownership (no co-owners, no program owner)."""
    owned = _collection(user_id=10)
    co_owned = _collection(user_id=10, owner_ids=[10, 11])
    program_owned = _collection(user_id=None, owner_program_id=3)
    # A student may be the sole *user* owner of a program-owned collection —
    # that is still not "sole owner" for scope authority.
    program_plus_user = _collection(owner_ids=[10], owner_program_id=3)
    orphaned = _collection(user_id=None, owner_program_id=None)

    assert can_change_collection_scope(_user("admin", id=1), orphaned) is True
    assert can_delete_collection(_user("admin", id=1), orphaned) is True

    assert can_change_collection_scope(_user("instructor", id=11), co_owned) is True
    assert can_change_collection_scope(
        _user("instructor", id=7, programs=[3]), program_owned
    ) is True
    assert can_change_collection_scope(
        _user("instructor", id=7, programs=[4]), program_owned
    ) is False

    assert can_change_collection_scope(_user("student", id=10), owned) is True
    assert can_delete_collection(_user("student", id=10), owned) is True
    assert can_change_collection_scope(_user("student", id=10), co_owned) is False
    assert can_delete_collection(_user("student", id=10), co_owned) is False
    assert can_change_collection_scope(_user("student", id=10), program_plus_user) is False
    assert can_change_collection_scope(_user("student", id=11), co_owned) is False

    assert can_change_collection_scope(_user("staff", id=10), owned) is True
    assert can_delete_collection(_user("staff", id=10), owned) is True
    assert can_change_collection_scope(_user("staff", id=10), co_owned) is False
    assert can_delete_collection(_user("staff", id=10), co_owned) is False
    assert can_change_collection_scope(
        _user("staff", id=10), program_plus_user
    ) is False


def test_can_transfer_collection() -> None:
    owned = _collection(user_id=10)
    co_owned = _collection(user_id=10, owner_ids=[10, 11])
    program_owned = _collection(user_id=None, owner_program_id=3)
    orphaned = _collection(user_id=None, owner_program_id=None)

    assert can_transfer_collection(_user("admin", id=1), orphaned) is True
    assert can_transfer_collection(_user("instructor", id=10), owned) is True
    assert can_transfer_collection(_user("instructor", id=11), co_owned) is True
    assert can_transfer_collection(_user("instructor", id=12), co_owned) is False
    assert can_transfer_collection(_user("instructor", id=11, programs=[3]), program_owned) is True
    assert can_transfer_collection(_user("instructor", id=11, programs=[3]), orphaned) is False
    # Students and staff hold owner rows but can never manage ownership.
    assert can_transfer_collection(_user("student", id=10), owned) is False
    assert can_transfer_collection(_user("student", id=10), co_owned) is False
    assert can_transfer_collection(_user("staff", id=10), owned) is False


def test_can_attach_program_to_collection() -> None:
    assert can_attach_program_to_collection(_user("admin"), 99) is True
    assert can_attach_program_to_collection(_user("instructor", programs=[1, 2]), 2) is True
    assert can_attach_program_to_collection(_user("instructor", programs=[1, 2]), 3) is False
    assert can_attach_program_to_collection(_user("staff", programs=[1]), 1) is False
    assert can_attach_program_to_collection(_user("student", programs=[1]), 1) is False


def test_can_attach_group_to_collection() -> None:
    assert can_attach_group_to_collection(_user("admin"), []) is True
    assert can_attach_group_to_collection(_user("instructor", id=7), [7]) is True
    assert can_attach_group_to_collection(_user("instructor", id=7), [8]) is False
    assert can_attach_group_to_collection(_user("staff", id=7), [7]) is False
    assert can_attach_group_to_collection(_user("student", id=7), [7]) is False
