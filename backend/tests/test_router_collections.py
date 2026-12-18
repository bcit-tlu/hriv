"""Tests for the collections router: list/detail visibility, image filtering,
the write API (create / update / delete / images / viewport + OCC), and
ownership transfer / orphan handling."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, call

import pytest
from fastapi import FastAPI, HTTPException, Response
from fastapi.testclient import TestClient
from sqlalchemy.exc import InvalidRequestError
from sqlalchemy.sql.dml import Update

from app.auth import get_current_user
from app.models import Category, Collection, CollectionImage, Group, Image, Program, User
from app.routers import collections as collections_router
from app.routers.collections import (
    _unseen_links,
    _ViewerContext,
    bulk_delete_collections,
    bulk_update_collections,
    collection_graph,
    collections_graph,
    create_collection,
    delete_collection,
    get_collection,
    list_collection_owners,
    list_collections,
    move_collection,
    replace_collection_images,
    replace_collection_owners,
    replace_collection_viewport,
    require_collections_enabled,
    transfer_collection,
    update_collection,
)
from app.schemas import (
    CollectionBulkDelete,
    CollectionBulkUpdate,
    CollectionCreate,
    CollectionImagesUpdate,
    CollectionMove,
    CollectionOwnersUpdate,
    CollectionTransfer,
    CollectionUpdate,
    CollectionViewportUpdate,
)

NOW = datetime.now(timezone.utc)


def _user(
    role: str = "admin",
    id: int = 1,
    programs: list[int] | None = None,
    groups: list[int] | None = None,
    active: bool = True,
) -> User:
    """A real (transient) ORM user — ``create_collection`` assigns it to the
    ``Collection.owners`` relationship, which rejects plain namespaces.
    """
    u = User(
        id=id, role=role, name=f"user{id}", email=f"u{id}@e.com", active=active
    )
    u.programs = [Program(id=p, name=f"P{p}") for p in (programs or [])]
    u.groups = [Group(id=g, name=f"G{g}") for g in (groups or [])]
    return u


def _image(id: int, category_id: int | None = None, active: bool = True) -> SimpleNamespace:
    return SimpleNamespace(
        id=id,
        name=f"img{id}",
        thumb=f"/thumbs/{id}.jpg",
        tile_sources=f"/tiles/{id}.dzi",
        category_id=category_id,
        home_collection_id=None,
        copyright=None,
        description=None,
        active=active,
        sort_order=0,
        metadata_=None,
        deleted_at=None,
        version=1,
        width=None,
        height=None,
        file_size=None,
        created_at=NOW,
        updated_at=NOW,
    )


def _collection(
    id: int = 1,
    visibility: str = "private",
    user_id: int | None = 10,
    owner_ids: list[int] | None = None,
    owner_roles: dict[int, str] | None = None,
    creator_role: str | None = None,
    owner_program_id: int | None = None,
    images: list | None = None,
    programs: list[int] | None = None,
    groups: list[int] | None = None,
    type: str = "sequence",
    category_id: int | None = None,
    sort_order: int = 0,
    hidden: bool = False,
    cover_image_id: int | None = None,
    cover_blank: bool = False,
) -> SimpleNamespace:
    # ``user_id`` is the creator audit column; ownership is the ``owners``
    # list (``collection_owners`` rows), defaulting to the creator like the
    # 0032 backfill. Pass ``owner_ids`` explicitly for co-owned / orphaned /
    # program-only states. Production users always carry a role, so the
    # doubles default to instructor — ``owner_roles``/``creator_role``
    # override it per user.
    if owner_ids is None:
        owner_ids = [user_id] if user_id is not None else []
    role_map = owner_roles or {}
    owners = [
        SimpleNamespace(id=uid, name=f"user{uid}", role=role_map.get(uid, "instructor"))
        for uid in owner_ids
    ]
    owner_program = (
        SimpleNamespace(id=owner_program_id, name=f"P{owner_program_id}")
        if owner_program_id
        else None
    )
    return SimpleNamespace(
        id=id,
        name=f"C{id}",
        description=None,
        type=type,
        visibility=visibility,
        user_id=user_id,
        owner_program_id=owner_program_id,
        creator=(
            SimpleNamespace(
                id=user_id,
                name=f"user{user_id}",
                role=creator_role or "instructor",
            )
            if user_id
            else None
        ),
        owners=owners,
        owner_program=owner_program,
        category_id=category_id,
        sort_order=sort_order,
        hidden=hidden,
        cover_image_id=cover_image_id,
        cover_blank=cover_blank,
        viewport_state={"1": {"zoom": 1.0}},
        version=3,
        created_at=NOW,
        # Distinct recency per id so the default ``updated_at desc`` sort
        # reproduces the input order the old SQL ``ORDER BY`` used to leave
        # to the database (rows with equal timestamps came back unordered).
        updated_at=NOW - timedelta(seconds=id),
        programs=[SimpleNamespace(id=p) for p in (programs or [])],
        groups=[SimpleNamespace(id=g) for g in (groups or [])],
        image_links=[
            SimpleNamespace(id=i + 1, sort_order=i, image_id=img.id, image=img,
                            viewport_state=None, thumb=None, label=None)
            for i, img in enumerate(images or [])
        ],
    )


def _mock_db(collections: list | None = None, get: object = None) -> AsyncMock:
    db = AsyncMock()
    db.get = AsyncMock(return_value=get)
    result = MagicMock()
    result.scalars.return_value.unique.return_value.all.return_value = collections or []
    db.execute = AsyncMock(return_value=result)
    return db


def _program(id: int) -> Program:
    # Real (transient) ORM rows: they are assigned to ``Collection.programs``
    # on a mapped instance during create, which rejects plain namespaces.
    return Program(id=id, name=f"P{id}")


def _group(id: int, instructors: list[int] | None = None) -> Group:
    return Group(
        id=id,
        name=f"G{id}",
        instructors=[
            User(id=i, name=f"user{i}", email=f"u{i}@e.com", role="instructor")
            for i in (instructors or [])
        ],
    )


def _write_db(
    get: object = None,
    images: list | None = None,
    programs: list | None = None,
    groups: list | None = None,
    users: list | None = None,
    collection_count: int = 0,
    categories: list | None = None,
    cas_rowcount: int = 1,
) -> AsyncMock:
    """Mock session for the write API.

    ``execute`` answers ``SELECT`` by entity (Image / Program / Group / User)
    with the supplied rows and answers the optimistic-concurrency ``UPDATE``
    with ``cas_rowcount``. ``refresh`` and eager ``get`` fill server-generated columns on
    freshly created ORM instances so ``collection_out`` can serialize them.
    """
    db = AsyncMock()
    db.add = MagicMock()
    # The decision-11 guards' "holds images" EXISTS probes (#2094) — no
    # write-flow test seeds homed images, so both read empty.
    db.scalar = AsyncMock(return_value=None)
    category_by_id = {category.id: category for category in categories or []}

    async def _get(entity, entity_id, **kwargs):
        if entity is Category:
            return category_by_id.get(entity_id)
        if entity is Collection and kwargs.get("populate_existing") and db.add.called:
            created = db.add.call_args.args[0]
            await _refresh(created)
            return created
        return get

    db.get = AsyncMock(side_effect=_get)
    rows_by_entity = {
        Image: images or [],
        Program: programs or [],
        Group: groups or [],
        User: users or [],
        # The student viewer context's collection-home scan (#2093) — no
        # write-flow test seeds homes, so an empty set suffices.
        Collection: [],
        # ``resolve_image_locations`` (#2095) loads every category in one
        # select when ``collection_out`` serializes members.
        Category: categories or [],
    }

    async def _execute(stmt):
        result = MagicMock()
        if isinstance(stmt, Update):
            result.rowcount = cas_rowcount
            return result
        if stmt.column_descriptions[0]["name"] == "count":
            result.scalar_one.return_value = collection_count
            return result
        entity = stmt.column_descriptions[0]["entity"]
        result.scalars.return_value.all.return_value = rows_by_entity[entity]
        return result

    async def _refresh(obj, *args, **kwargs):
        if isinstance(obj, Collection):
            if obj.id is None:
                obj.id = 1
            if obj.hidden is None:
                obj.hidden = False
            if obj.created_at is None:
                obj.created_at = NOW
            if obj.updated_at is None:
                obj.updated_at = NOW

    db.execute = AsyncMock(side_effect=_execute)
    db.refresh = AsyncMock(side_effect=_refresh)
    return db


def _db_by_entity(
    collections: list | None = None,
    categories: list | None = None,
    counts: list[tuple[int, int]] | None = None,
) -> AsyncMock:
    """Mock session for the list endpoint's multi-statement flow (#1631).

    The first ``select(Collection)`` is the list query (``image_links``
    noloaded); a later ``select(Collection)`` hydrates the page — both
    answer with *collections*. ``select(Category)`` answers *categories*
    and the grouped member-count statement answers *counts* as
    ``[(collection_id, n)]`` rows.
    """
    db = AsyncMock()
    db.get = AsyncMock(return_value=None)

    async def _execute(stmt):
        result = MagicMock()
        entity = stmt.column_descriptions[0].get("entity")
        if entity is Collection:
            result.scalars.return_value.unique.return_value.all.return_value = (
                list(collections or [])
            )
            # The viewer context's home scan (#2093) uses a plain
            # ``.scalars().all()`` chain — same rows.
            result.scalars.return_value.all.return_value = list(
                collections or []
            )
        elif entity is Category:
            result.scalars.return_value.all.return_value = list(
                categories or []
            )
        else:
            # select(CollectionImage.collection_id, func.count()).group_by(...)
            result.all.return_value = list(counts or [])
        return result

    db.execute = AsyncMock(side_effect=_execute)
    return db


def _links(collection) -> list[tuple[int, int]]:
    return [(link.image_id, link.sort_order) for link in collection.image_links]


@pytest.fixture(autouse=True)
def _no_excluded(monkeypatch: pytest.MonkeyPatch) -> None:
    """Default: student visibility excludes nothing; tests override as needed."""
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value=set()),
    )
    # Revision bumps (tile-order scopes / browse ETag) write to real tables;
    # stub them here — tests that assert on them install their own spies.
    monkeypatch.setattr(
        collections_router, "bump_scopes", AsyncMock()
    )
    monkeypatch.setattr(
        collections_router, "bump_browse_revision", AsyncMock(return_value=1)
    )
    # The list endpoint reads the browse revision for its ETag (#1619);
    # tests that assert on it install their own value.
    monkeypatch.setattr(
        collections_router, "get_browse_revision", AsyncMock(return_value=1)
    )


# ── feature flag ──────────────────────────────────────────


def test_router_gated_by_collections_enabled_dependency() -> None:
    gates = [
        dep.dependency for dep in collections_router.router.dependencies
    ]
    assert require_collections_enabled in gates


def test_require_collections_enabled_404_when_off(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(collections_router.settings, "collections_enabled", False)
    with pytest.raises(HTTPException) as exc:
        require_collections_enabled()
    assert exc.value.status_code == 404
    assert exc.value.detail == "Not Found"


def test_require_collections_enabled_passes_when_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(collections_router.settings, "collections_enabled", True)
    assert require_collections_enabled() is None


@pytest.mark.parametrize("role,expected", [
    ("student", 403), ("staff", 403), ("instructor", 422), ("admin", 422),
])
def test_move_originals_rejects_non_curators_and_duplicate_targets(
    monkeypatch, role, expected,
) -> None:
    db = _mock_db()
    client = _graph_app(monkeypatch, db)
    client.app.dependency_overrides[get_current_user] = lambda: _user(role)
    monkeypatch.setattr(collections_router.settings, "collections_student_access", True)
    move = {
        "image_id": 1, "source_category_id": 2, "source_collection_id": None,
        "destination_id": 3, "destination_version": 1,
    }
    response = client.post(
        "/collections/move-linked-originals",
        json={"moves": [move, {**move, "destination_id": 4}]},
    )
    assert response.status_code == expected
    if expected == 422:
        assert "one destination per original" in response.text
    db.execute.assert_not_awaited()


# ── list ──────────────────────────────────────────────────


@pytest.mark.parametrize("role", ["student", "staff", "instructor", "admin"])
@pytest.mark.parametrize("student_access", [False, True])
async def test_student_access_defense_in_depth(monkeypatch, role, student_access):
    monkeypatch.setattr(collections_router.settings, "collections_student_access", student_access)
    user = _user(role, id=10)
    ctx = _ViewerContext(user, set() if role == "student" else None)
    assert ctx.can_view(_collection(user_id=10)) is (role != "student" or student_access)


def test_gated_student_owner_routes_return_404(monkeypatch):
    from app.auth import get_current_user
    from app.database import get_db
    from app.routers import images

    user = _user("student", id=10)
    owned = _collection(user_id=10)
    db = _mock_db([owned], get=owned)
    app = FastAPI()
    app.include_router(collections_router.router, prefix="/api")
    app.include_router(images.router, prefix="/api")
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[get_db] = lambda: db
    monkeypatch.setattr(collections_router.settings, "collections_enabled", True)
    monkeypatch.setattr(collections_router.settings, "collections_student_access", False)
    with TestClient(app) as client:
        for method, path, body in (
            ("GET", "/api/collections", None),
            ("GET", "/api/collections/1", None),
            ("POST", "/api/collections", {"name": "New", "type": "sequence"}),
            ("PATCH", "/api/collections/1", {"name": "Updated", "version": 3}),
            ("DELETE", "/api/collections/1", None),
            ("GET", "/api/collections/graph", None),
            ("GET", "/api/images/collections-map", None),
            ("GET", "/api/images/1/collections", None),
        ):
            response = client.request(method, path, json=body)
            assert response.status_code == 404, (method, path, response.text)
            assert response.json() == {"detail": "Not Found"}
    db.execute.assert_not_awaited()
    db.get.assert_not_awaited()


@pytest.mark.parametrize("role", ["student", "staff", "instructor", "admin"])
@pytest.mark.parametrize("student_access", [False, True])
def test_collection_reads_student_access_matrix(monkeypatch, role, student_access):
    from app.auth import get_current_user
    from app.routers import images

    client = _graph_app(monkeypatch, _mock_db([], get=_image(1)))
    client.app.include_router(images.router)
    client.app.dependency_overrides[get_current_user] = lambda: _user(role)
    monkeypatch.setattr(collections_router.settings, "collections_student_access", student_access)
    expected = 404 if role == "student" and not student_access else 200
    for path in ("/collections", "/images/collections-map", "/images/1/collections"):
        response = client.get(path)
        assert response.status_code == expected, response.text



async def test_list_non_students_see_everything() -> None:
    """Non-students see every non-private row. A stranger's Private stays
    owners-only — only an admin's ``admin_access`` opt-in reveals it."""
    cols = [
        _collection(1, "private", user_id=10),
        _collection(2, "restricted", user_id=11, programs=[1], groups=[5]),
    ]
    for role in ("admin", "instructor", "staff"):
        out = await list_collections(_user(role, id=99), db=_mock_db(cols))
        assert [c.id for c in out] == [2]
    out = await list_collections(
        _user("admin", id=99), db=_mock_db(cols), admin_access=True
    )
    assert [c.id for c in out] == [1, 2]


async def test_list_student_filters_private_and_dual_gate() -> None:
    cols = [
        _collection(1, "private", user_id=10),  # someone else's private
        _collection(2, "private", user_id=2),  # own private
        _collection(3, "public", user_id=10),
        _collection(4, "restricted", user_id=10, programs=[1], groups=[5]),  # pass
        _collection(5, "restricted", user_id=10, programs=[1], groups=[6]),  # group fails
        _collection(6, "restricted", user_id=10, programs=[9], groups=[5]),  # program fails
        _collection(7, "restricted", user_id=10),  # no target — §6 admits none
    ]
    student = _user("student", id=2, programs=[1], groups=[5])
    out = await list_collections(student, db=_mock_db(cols))
    assert [c.id for c in out] == [2, 3, 4]


async def test_list_summary_fields_and_permissions_for_owner() -> None:
    images = [_image(1), _image(2)]
    col = _collection(1, "private", user_id=2, images=images)
    out = await list_collections(_user("student", id=2), db=_mock_db([col]))
    summary = out[0]
    assert summary.image_count == 2
    assert summary.cover_thumb == "/thumbs/1.jpg"
    assert [(o.user_id, o.name) for o in summary.owners] == [(2, "user2")]
    assert summary.owners[0].program_id is None
    assert summary.permissions.can_edit is True
    # Student sole owner: scope + delete allowed; transfer never (#1531).
    assert summary.permissions.can_change_scope is True
    assert summary.permissions.can_delete is True
    assert summary.permissions.can_transfer is False
    assert summary.version == 3
    # Non-restricted collections carry an empty scope on summaries (#1567).
    assert summary.program_ids == []
    assert summary.group_ids == []


async def test_list_summary_owner_entries_carry_role() -> None:
    """User owners serialize their role so the frontend can label curator
    type; program entries carry ``role=None``."""
    col = _collection(
        1,
        "public",
        owner_ids=[10, 4],
        owner_roles={10: "student", 4: "instructor"},
        owner_program_id=3,
    )
    out = await list_collections(_user("admin"), db=_mock_db([col]))
    roles = {o.user_id: o.role for o in out[0].owners}
    assert roles[10] == "student" and roles[4] == "instructor"
    program_entry = [o for o in out[0].owners if o.program_id is not None][0]
    assert program_entry.role is None


async def test_list_summary_student_curated_flag() -> None:
    """``student_curated`` is true when the creator or any user-owner is a
    student; program-only ownership and staff/instructor/admin owners never
    qualify."""
    cases = [
        _collection(1, "public", owner_ids=[10], owner_roles={10: "student"}),
        _collection(
            2,
            "public",
            owner_ids=[10, 4],
            owner_roles={10: "instructor", 4: "student"},
        ),
        # Creator audit survives removal from the owner list.
        _collection(3, "public", user_id=10, owner_ids=[], creator_role="student"),
        _collection(4, "public", owner_ids=[10], owner_roles={10: "staff"}),
        _collection(5, "public", owner_ids=[10], owner_roles={10: "instructor"}),
        _collection(6, "public", user_id=None, owner_ids=[], owner_program_id=3),
    ]
    expected = {1: True, 2: True, 3: True, 4: False, 5: False, 6: False}
    out = await list_collections(_user("admin"), db=_mock_db(cases))
    assert {c.id: c.student_curated for c in out} == expected


async def test_list_summary_student_curated_defaults_false_without_student_roles() -> None:
    """Non-student creators/owners never trip the marker."""
    col = _collection(1, "public", user_id=10)
    out = await list_collections(_user("admin"), db=_mock_db([col]))
    assert out[0].student_curated is False
    assert out[0].owners[0].role == "instructor"


async def test_list_summary_carries_restriction_scope() -> None:
    """Summaries expose program/group ids so Browse tiles can render the
    collection's own restriction chips like category tiles do (#1567)."""
    col = _collection(1, "restricted", user_id=10, programs=[1, 2], groups=[5])
    out = await list_collections(_user("admin", id=1), db=_mock_db([col]))
    summary = out[0]
    assert summary.program_ids == [1, 2]
    assert summary.group_ids == [5]


async def test_list_co_owned_permissions_for_student_co_owner() -> None:
    """A student co-owner edits content but not scope/delete/owners (#1531)."""
    col = _collection(1, "private", owner_ids=[10, 2])
    out = await list_collections(_user("student", id=2), db=_mock_db([col]))
    perms = out[0].permissions
    assert perms.can_edit is True
    assert perms.can_change_scope is False
    assert perms.can_delete is False
    assert perms.can_transfer is False


async def test_list_co_owned_collection_is_visible_to_co_owner_student() -> None:
    """A private co-owned collection is visible to every user-owner."""
    col = _collection(1, "private", owner_ids=[10, 2])
    out = await list_collections(_user("student", id=2), db=_mock_db([col]))
    assert [c.id for c in out] == [1]
    assert sorted(o.user_id for o in out[0].owners) == [2, 10]


async def test_list_staff_owner_has_student_parity_rights() -> None:
    """Staff see everything like instructors, and hold student-parity rights
    on collections they own (#1531): a sole-owner staff member may edit,
    change scope, and delete — but can never manage owners or transfer."""
    col = _collection(1, "private", user_id=3)
    out = await list_collections(_user("staff", id=3), db=_mock_db([col]))
    perms = out[0].permissions
    assert perms.can_edit is True
    assert perms.can_change_scope is True
    assert perms.can_delete is True
    assert perms.can_transfer is False


async def test_list_staff_co_owner_cannot_scope_or_delete() -> None:
    """A staff member who is one of several co-owners may edit content but
    not scope/delete — the same co-owner rule students get (#1531)."""
    col = _collection(1, "private", owner_ids=[3, 4])
    out = await list_collections(_user("staff", id=3), db=_mock_db([col]))
    perms = out[0].permissions
    assert perms.can_edit is True
    assert perms.can_change_scope is False
    assert perms.can_delete is False
    assert perms.can_transfer is False


async def test_list_program_owned_owner_and_instructor_permissions() -> None:
    col = _collection(1, "public", user_id=None, owner_program_id=3)
    out = await list_collections(
        _user("instructor", id=7, programs=[3]), db=_mock_db([col])
    )
    assert len(out[0].owners) == 1
    assert out[0].owners[0].program_id == 3 and out[0].owners[0].name == "P3"
    assert out[0].permissions.can_edit is True
    assert out[0].permissions.can_change_scope is True
    assert out[0].permissions.can_transfer is True
    other = await list_collections(
        _user("instructor", id=8, programs=[4]), db=_mock_db([col])
    )
    assert other[0].permissions.can_edit is False


async def test_list_user_and_program_owners_serialize_together() -> None:
    """A program-owned collection with user co-owners lists both kinds."""
    col = _collection(1, "public", owner_ids=[10, 4], owner_program_id=3)
    out = await list_collections(_user("admin"), db=_mock_db([col]))
    kinds = [(o.user_id, o.program_id) for o in out[0].owners]
    # User owners sort by name ("user10" < "user4" lexicographically);
    # the program entry follows.
    assert kinds == [(10, None), (4, None), (None, 3)]


async def test_list_orphaned_owner_is_none() -> None:
    col = _collection(1, "public", user_id=None, owner_program_id=None)
    out = await list_collections(_user("admin"), db=_mock_db([col]), orphaned=True)
    assert out[0].owners == []
    assert out[0].permissions.can_edit is True


async def test_list_orphaned_filter_admin_only() -> None:
    for role in ("instructor", "staff", "student"):
        with pytest.raises(HTTPException) as exc:
            await list_collections(_user(role), db=_mock_db([]), orphaned=True)
        assert exc.value.status_code == 403


async def test_list_rejects_unknown_type() -> None:
    with pytest.raises(HTTPException) as exc:
        await list_collections(_user("admin"), db=_mock_db([]), type="bogus")
    assert exc.value.status_code == 422


async def test_list_applies_query_filters_to_statement() -> None:
    db = _mock_db([])
    await list_collections(
        _user("admin"),
        db=db,
        type="synchronized",
        mine=True,
        owner_user_id=4,
        owner_program_id=5,
        orphaned=True,
        limit=2,
    )
    # [0] is the list query; the hydrate select is the last execute (#1631).
    sql = str(db.execute.call_args_list[0].args[0])
    assert "collections.type =" in sql
    # mine / owner_user_id resolve through collection_owners membership
    # (#1531); orphaned = no owner rows AND no program owner.
    assert "collection_owners" in sql and "users.id =" in sql
    assert "collections.owner_program_id =" in sql
    assert "NOT" in sql and "EXISTS" in sql
    assert "collections.owner_program_id IS NULL" in sql
    assert "ORDER BY collections.updated_at DESC" in sql
    assert "LIMIT" not in sql


async def test_list_limits_summaries_after_visibility_filter(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    collections = [_collection(id=i, visibility="public") for i in range(1, 6)]
    can_view = MagicMock(side_effect=lambda collection: collection.id != 2)
    ctx = SimpleNamespace(can_view=can_view)
    summary_out = MagicMock(side_effect=lambda _ctx, collection: collection.id)
    monkeypatch.setattr(
        collections_router._ViewerContext, "build", AsyncMock(return_value=ctx)
    )
    monkeypatch.setattr(collections_router, "collection_summary_out", summary_out)

    rows = await list_collections(
        _user("admin"), db=_mock_db(collections), limit=2
    )

    assert rows == [1, 3]
    assert can_view.call_count == len(collections)
    assert [call.args[1].id for call in summary_out.call_args_list] == [1, 3]


def test_list_rejects_out_of_range_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.auth import get_current_user
    from app.database import get_db, settings

    test_app = FastAPI()
    test_app.include_router(collections_router.router)

    async def current_user():
        return _user("admin")

    async def unused_db():
        yield AsyncMock()

    test_app.dependency_overrides[get_current_user] = current_user
    test_app.dependency_overrides[get_db] = unused_db
    monkeypatch.setattr(settings, "collections_enabled", True)

    with TestClient(test_app) as client:
        for limit in (0, 101):
            response = client.get(f"/collections?limit={limit}")
            assert response.status_code == 422


async def test_list_student_image_count_omits_hidden_images(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    excluded = AsyncMock(return_value={20})
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids", excluded
    )
    images = [_image(1, category_id=20), _image(2, category_id=21), _image(3, active=False)]
    col = _collection(1, "public", user_id=10, images=images)
    student = _user("student", id=2, programs=[1], groups=[5])
    out = await list_collections(student, db=_mock_db([col]))
    assert out[0].image_count == 1
    assert out[0].cover_thumb == "/thumbs/2.jpg"
    # Both gates are passed through — never omit user_group_ids.
    excluded.assert_awaited_once()
    assert excluded.await_args.args[1:] == ({1}, {5})


async def test_list_non_student_does_not_compute_exclusions(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    excluded = AsyncMock(return_value=set())
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids", excluded
    )
    col = _collection(1, "public", user_id=10, images=[_image(1, active=False)])
    out = await list_collections(_user("staff", id=3), db=_mock_db([col]))
    assert out[0].image_count == 1
    excluded.assert_not_awaited()


# ── detail ────────────────────────────────────────────────


async def test_get_collection_detail_shape() -> None:
    images = [_image(1), _image(2)]
    col = _collection(1, "restricted", user_id=10, images=images, programs=[1], groups=[5])
    out = await get_collection(1, _user("instructor", id=7), db=_mock_db(get=col))
    assert [i.id for i in out.images] == [1, 2]
    assert out.program_ids == [1]
    assert out.group_ids == [5]
    assert out.viewport_state == {"1": {"zoom": 1.0}}
    assert out.image_count == 2
    dumped = out.model_dump()
    assert dumped["images"][0]["tile_sources"].startswith("/tiles/1.dzi")
    assert dumped["cover_thumb"].startswith("/thumbs/1.jpg")


async def test_get_collection_member_count_counts_hidden_members(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # member_count is nominal (all members) for viewers whose image list is
    # unfiltered so the UI can distinguish a truly empty collection from one
    # whose members are all restricted (#1529).
    excluded = AsyncMock(return_value={20})
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids", excluded
    )
    images = [_image(1, category_id=20), _image(2, category_id=20), _image(3)]
    col = _collection(1, "public", user_id=10, images=images)
    instructor = _user("instructor", id=7, programs=[1], groups=[5])
    out = await get_collection(1, instructor, db=_mock_db(get=col))
    assert out.image_count == 3
    assert out.member_count == 3


async def test_get_collection_member_count_clamps_restricted_total(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Students must not learn how many members are restricted: member_count
    # is clamped to len(visible) + 1 — enough to signal that hidden members
    # exist (which the restricted-members message already reveals) without
    # disclosing the true nominal total (#1529).
    excluded = AsyncMock(return_value={20})
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids", excluded
    )
    images = [
        _image(1, category_id=20),
        _image(2, category_id=20),
        _image(3, category_id=20),
        _image(4),
    ]
    col = _collection(1, "public", user_id=10, images=images)
    student = _user("student", id=2, programs=[1], groups=[5])
    out = await get_collection(1, student, db=_mock_db(get=col))
    assert [i.id for i in out.images] == [4]
    assert out.image_count == 1
    assert out.member_count == 2  # visible + 1, not the nominal 4

    all_hidden = _collection(2, "public", user_id=10, images=images[:3])
    out2 = await get_collection(2, student, db=_mock_db(get=all_hidden))
    assert out2.images == []
    assert out2.image_count == 0
    assert out2.member_count == 1  # > 0: all-restricted, nominal still hidden


async def test_get_collection_member_count_omitted_from_summaries(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Summaries deliberately omit member_count so list rows and Browse tiles
    # cannot leak that hidden members exist (#1529).
    excluded = AsyncMock(return_value={20})
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids", excluded
    )
    col = _collection(1, "public", user_id=10, images=[_image(1, category_id=20)])
    student = _user("student", id=2, programs=[1], groups=[5])
    out = await list_collections(student, db=_mock_db([col]))
    assert out[0].image_count == 0
    assert not hasattr(out[0], "member_count")


async def test_get_collection_missing_is_404() -> None:
    with pytest.raises(HTTPException) as exc:
        await get_collection(99, _user("admin"), db=_mock_db(get=None))
    assert exc.value.status_code == 404


async def test_get_collection_hidden_from_student_is_404_not_403() -> None:
    col = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await get_collection(1, _user("student", id=2), db=_mock_db(get=col))
    assert exc.value.status_code == 404
    assert exc.value.detail == "Collection not found"


async def test_get_collection_student_omits_invisible_images(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={20}),
    )
    images = [
        _image(1, category_id=20),
        _image(2, category_id=None),
        _image(3, category_id=21, active=False),
        _image(4, category_id=21),
    ]
    col = _collection(1, "public", user_id=10, images=images, type="synchronized")
    out = await get_collection(1, _user("student", id=2), db=_mock_db(get=col))
    assert [i.id for i in out.images] == [2, 4]
    assert out.image_count == 2


async def test_get_collection_skips_dangling_links() -> None:
    col = _collection(1, "public", user_id=10, images=[_image(1)])
    col.image_links.append(SimpleNamespace(sort_order=5, image_id=999, image=None))
    out = await get_collection(1, _user("admin"), db=_mock_db(get=col))
    assert [i.id for i in out.images] == [1]


# ── create ────────────────────────────────────────────────


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_create_visibility_omitted_role_default(role: str) -> None:
    """Epic #1975 §3: a curator's visibility-omitted collection is created
    Hidden (``hidden=true``, public audience); every other new collection
    is Private. The caller is always the first owner."""
    curator = role in {"admin", "instructor"}
    db = _write_db(
        images=[_image(1), _image(2)],
        categories=[Category(id=1, label="C1")] if curator else [],
    )
    body = CollectionCreate(
        name="  Mine ",
        type="sequence",
        image_ids=[2, 1],
        category_id=1 if curator else None,
    )
    out = await create_collection(body, _user(role, id=42), db=db)
    created = db.add.call_args.args[0]
    assert isinstance(created, Collection)
    assert created.user_id == 42 and created.owner_program_id is None
    assert [o.id for o in created.owners] == [42]
    assert created.name == "Mine"
    assert created.category_id == body.category_id
    if curator:
        assert created.visibility == "public" and created.hidden is True
        assert out.access_level == "hidden"
    else:
        assert created.visibility == "private" and created.hidden is False
        assert out.access_level == "private"
    assert created.version == 1
    assert created.viewport_state == {}
    assert _links(created) == [(2, 0), (1, 1)]
    assert out.version == 1 and out.type == "sequence"
    db.commit.assert_awaited_once()
    if curator:
        collections_router.bump_scopes.assert_awaited_once()
    else:
        collections_router.bump_scopes.assert_not_awaited()
    # Unconditional since #1619 — an unfiled collection is still a new row
    # in GET /api/collections.
    collections_router.bump_browse_revision.assert_awaited_once()


@pytest.mark.parametrize("role", ["admin", "instructor"])
async def test_create_curator_requires_category(role: str) -> None:
    with pytest.raises(HTTPException) as exc:
        await create_collection(
            CollectionCreate(name="C", type="sequence"),
            _user(role),
            db=_write_db(),
        )
    assert exc.value.status_code == 422
    assert exc.value.detail == "A category is required when creating a collection"


async def test_create_curator_rejects_unknown_category() -> None:
    with pytest.raises(HTTPException) as exc:
        await create_collection(
            CollectionCreate(name="C", type="sequence", category_id=9),
            _user("admin"),
            db=_write_db(),
        )
    assert exc.value.status_code == 422
    assert exc.value.detail == "Invalid category ID: 9"


@pytest.mark.parametrize("role", ["staff", "student"])
async def test_create_non_curator_cannot_file_collection(role: str) -> None:
    with pytest.raises(HTTPException) as exc:
        await create_collection(
            CollectionCreate(name="C", type="sequence", category_id=1),
            _user(role),
            db=_write_db(),
        )
    assert exc.value.status_code == 403
    assert exc.value.detail == "Only admins and instructors may file collections"


@pytest.mark.parametrize("role", ["staff", "student"])
async def test_create_non_curator_collection_is_unfiled(role: str) -> None:
    db = _write_db()
    out = await create_collection(
        CollectionCreate(name="C", type="sequence"),
        _user(role),
        db=db,
    )
    assert out.category_id is None
    collections_router.bump_scopes.assert_not_awaited()
    # Unfiled collections still appear in the list — the bump is
    # unconditional since #1619.
    collections_router.bump_browse_revision.assert_awaited_once()


@pytest.mark.parametrize("collection_type", ("sequence", "synchronized"))
async def test_create_student_collection_count_cap_per_type(collection_type: str) -> None:
    body = CollectionCreate(name="Tenth", type=collection_type)
    db = _write_db(collection_count=9)
    await create_collection(body, _user("student", id=42), db=db)
    assert isinstance(db.add.call_args.args[0], Collection)
    statements = [call.args[0] for call in db.execute.await_args_list]
    assert statements[0]._for_update_arg is not None
    assert statements[1].column_descriptions[0]["name"] == "count"

    db = _write_db(collection_count=10)
    with pytest.raises(HTTPException) as exc:
        await create_collection(body, _user("student", id=42), db=db)
    assert exc.value.status_code == 422
    assert exc.value.detail == f"Students may own at most 10 {collection_type} collections"
    assert db.add.call_count == 0


async def test_create_student_sequence_cap_is_422() -> None:
    body = CollectionCreate(
        name="Long sequence", type="sequence", image_ids=list(range(1, 22))
    )
    db = _write_db(collection_count=0)
    with pytest.raises(HTTPException) as exc:
        await create_collection(body, _user("student", id=42), db=db)
    assert exc.value.status_code == 422
    assert exc.value.detail == "Students may add at most 20 images to a sequence collection"
    assert db.add.call_count == 0


async def test_create_restricted_admin_attaches_any_program_and_group() -> None:
    db = _write_db(
        programs=[_program(1), _program(2)],
        groups=[_group(5, [99])],
        categories=[Category(id=1, label="C1")],
    )
    body = CollectionCreate(
        name="R", type="synchronized", visibility="restricted",
        program_ids=[1, 2], group_ids=[5], category_id=1,
    )
    out = await create_collection(body, _user("admin"), db=db)
    created = db.add.call_args.args[0]
    assert [p.id for p in created.programs] == [1, 2]
    assert [g.id for g in created.groups] == [5]
    assert out.program_ids == [1, 2] and out.group_ids == [5]


async def test_create_restricted_instructor_own_program_and_managed_group() -> None:
    db = _write_db(
        programs=[_program(1)],
        groups=[_group(5, [7])],
        categories=[Category(id=1, label="C1")],
    )
    body = CollectionCreate(
        name="R", type="sequence", visibility="restricted",
        program_ids=[1], group_ids=[5], category_id=1,
    )
    out = await create_collection(body, _user("instructor", id=7, programs=[1]), db=db)
    assert out.program_ids == [1] and out.group_ids == [5]


async def test_create_restricted_instructor_foreign_program_is_403() -> None:
    db = _write_db(programs=[_program(2)], categories=[Category(id=1, label="C1")])
    body = CollectionCreate(
        name="R", type="sequence", visibility="restricted", program_ids=[2], category_id=1,
    )
    with pytest.raises(HTTPException) as exc:
        await create_collection(body, _user("instructor", id=7, programs=[1]), db=db)
    assert exc.value.status_code == 403
    db.commit.assert_not_awaited()


async def test_create_restricted_instructor_unmanaged_group_is_403() -> None:
    db = _write_db(groups=[_group(5, [8])], categories=[Category(id=1, label="C1")])
    body = CollectionCreate(
        name="R", type="sequence", visibility="restricted", group_ids=[5], category_id=1,
    )
    with pytest.raises(HTTPException) as exc:
        await create_collection(body, _user("instructor", id=7), db=db)
    assert exc.value.status_code == 403


@pytest.mark.parametrize("role", ["staff", "student"])
async def test_create_restricted_staff_and_student_are_403(role: str) -> None:
    body = CollectionCreate(name="R", type="sequence", visibility="restricted")
    with pytest.raises(HTTPException) as exc:
        await create_collection(body, _user(role, id=3), db=_write_db())
    assert exc.value.status_code == 403


async def test_create_restricted_unknown_program_or_group_is_422() -> None:
    body = CollectionCreate(
        name="R", type="sequence", visibility="restricted", program_ids=[1, 9], category_id=1,
    )
    with pytest.raises(HTTPException) as exc:
        await create_collection(
            body,
            _user("admin"),
            db=_write_db(
                programs=[_program(1)],
                categories=[Category(id=1, label="C1")],
            ),
        )
    assert exc.value.status_code == 422 and "[9]" in exc.value.detail

    body = CollectionCreate(
        name="R", type="sequence", visibility="restricted", group_ids=[5], category_id=1,
    )
    with pytest.raises(HTTPException) as exc:
        await create_collection(
            body,
            _user("admin"),
            db=_write_db(categories=[Category(id=1, label="C1")]),
        )
    assert exc.value.status_code == 422 and "[5]" in exc.value.detail


async def test_create_with_missing_image_id_is_422() -> None:
    body = CollectionCreate(name="C", type="sequence", image_ids=[1, 7], category_id=1)
    with pytest.raises(HTTPException) as exc:
        await create_collection(
            body,
            _user("admin"),
            db=_write_db(
                images=[_image(1)],
                categories=[Category(id=1, label="C1")],
            ),
        )
    assert exc.value.status_code == 422 and "[7]" in exc.value.detail


async def test_create_student_invisible_image_is_422(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    excluded = AsyncMock(return_value={20})
    monkeypatch.setattr("app.collection_views.get_student_excluded_category_ids", excluded)
    images = [_image(1, category_id=20), _image(2, category_id=21), _image(3, active=False)]
    body = CollectionCreate(name="C", type="sequence", image_ids=[1, 2, 3])
    student = _user("student", id=2, programs=[1], groups=[5])
    with pytest.raises(HTTPException) as exc:
        await create_collection(body, student, db=_write_db(images=images))
    assert exc.value.status_code == 422 and "[1, 3]" in exc.value.detail
    assert excluded.await_args.args[1:] == ({1}, {5})


@pytest.mark.parametrize("role", ["instructor", "staff"])
async def test_create_non_student_may_add_inactive_image(role: str) -> None:
    curator = role == "instructor"
    db = _write_db(
        images=[_image(3, active=False)],
        categories=[Category(id=1, label="C1")] if curator else [],
    )
    body = CollectionCreate(
        name="C", type="sequence", image_ids=[3], category_id=1 if curator else None
    )
    await create_collection(body, _user(role, id=3), db=db)
    assert _links(db.add.call_args.args[0]) == [(3, 0)]


# ── access levels: role × level rules (epic #1975 / #1981) ──────────


@pytest.mark.parametrize("role", ["staff", "student"])
async def test_create_hidden_field_non_curator_is_403(role: str) -> None:
    """``hidden`` is curatorial on create too — supplying a value at all
    needs hide authority (mirrors the hidden-only PATCH gate)."""
    for hidden in (True, False):
        with pytest.raises(HTTPException) as exc:
            await create_collection(
                CollectionCreate(name="C", type="sequence", hidden=hidden),
                _user(role, id=3),
                db=_write_db(),
            )
        assert exc.value.status_code == 403


@pytest.mark.parametrize("role", ["admin", "instructor"])
async def test_create_curator_hidden_without_visibility_stays_hidden(
    role: str,
) -> None:
    """A curator's ``hidden=true`` create keeps the role default: Hidden
    with a public audience, filed as usual."""
    db = _write_db(categories=[Category(id=1, label="C1")])
    out = await create_collection(
        CollectionCreate(
            name="C", type="sequence", hidden=True, category_id=1,
        ),
        _user(role),
        db=db,
    )
    created = db.add.call_args.args[0]
    assert created.visibility == "public" and created.hidden is True
    assert out.access_level == "hidden"


async def test_create_curator_private_stays_unfiled() -> None:
    """#1981: a curator may create a Private collection — it stays
    unfiled (§5)."""
    body = CollectionCreate(name="C", type="sequence", visibility="private")
    db = _write_db(categories=[Category(id=1, label="C1")])
    out = await create_collection(body, _user("admin"), db=db)
    created = db.add.call_args.args[0]
    assert created.visibility == "private" and created.category_id is None
    assert out.access_level == "private"


@pytest.mark.parametrize("role", ["staff", "student"])
async def test_create_private_open_to_non_curators(
    role: str,
) -> None:
    """Students/staff create Private collections freely too."""
    out = await create_collection(
        CollectionCreate(name="C", type="sequence", visibility="private"),
        _user(role, id=3),
        db=_write_db(),
    )
    assert out.access_level == "private"


async def test_create_private_with_category_is_422_private_filed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Epic #1975 §5: a Private collection is never in Browse — the 422
    carries a machine-readable ``code``."""
    with pytest.raises(HTTPException) as exc:
        await create_collection(
            CollectionCreate(
                name="C", type="sequence", visibility="private",
                category_id=1,
            ),
            _user("admin"),
            db=_write_db(categories=[Category(id=1, label="C1")]),
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_collection_filed"
    assert exc.value.detail["category_id"] == 1


async def test_create_private_hidden_is_422(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Epic #1975 §4: a Private item is never hidden — the CHECK's API-side
    rejection is a machine-readable 422."""
    body = CollectionCreate(
        name="C", type="sequence", visibility="private", hidden=True,
    )
    with pytest.raises(HTTPException) as exc:
        await create_collection(body, _user("admin"), db=_write_db())
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_hidden"


async def test_create_restricted_without_target_is_422() -> None:
    """Epic #1975 §6: Restricted needs a target."""
    body = CollectionCreate(
        name="R", type="sequence", visibility="restricted", category_id=1,
    )
    with pytest.raises(HTTPException) as exc:
        await create_collection(
            body,
            _user("admin"),
            db=_write_db(categories=[Category(id=1, label="C1")]),
        )
    assert exc.value.status_code == 422
    assert "at least one program or group" in exc.value.detail


async def test_update_filed_to_private_is_422_machine_readable() -> None:
    """§5: PATCHing a filed collection to ``private`` is rejected — the
    caller must unfile it via ``POST …/move`` first."""
    col = _collection(1, "public", user_id=2, category_id=7)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1,
            _patch(visibility="private"),
            _user("student", id=2),
            db=_write_db(get=col),
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_collection_filed"
    assert exc.value.detail["category_id"] == 7


async def test_update_curator_to_private_allowed() -> None:
    """#1981: a curator may PATCH an unfiled public collection to
    Private (a filed one is §5's separate 422)."""
    col = _collection(1, "public", user_id=2)
    out = await update_collection(
        1,
        _patch(visibility="private"),
        _user("admin"),
        db=_write_db(get=col),
    )
    assert out.visibility == "private" and out.access_level == "private"


async def test_update_student_to_private_always_allowed() -> None:
    """A student sole owner may set private (Boards and collections take
    private from every role)."""
    col = _collection(1, "public", user_id=2)
    out = await update_collection(
        1,
        _patch(visibility="private"),
        _user("student", id=2),
        db=_write_db(get=col),
    )
    assert out.visibility == "private"


async def test_update_program_only_collection_to_private_is_422(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Epic #1975 §3: program ownership never grants Private access — a
    program-only collection going Private would strand it, so the write
    is rejected for every role."""
    col = _collection(
        1, "public", user_id=None, owner_ids=[], owner_program_id=3
    )
    instructor = _user("instructor", id=7, programs=[3])
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1,
            _patch(visibility="private"),
            instructor,
            db=_write_db(get=col),
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_no_owners"
    # A program-only collection has no user owner, so even a curator
    # cannot take it Private — nothing to own it afterwards.
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1,
            _patch(visibility="private"),
            _user("admin"),
            db=_write_db(get=col),
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_no_owners"


async def test_update_hidden_collection_scope_fields_locked_for_owner() -> None:
    """Epic #1975 §4: a curator's hide locks the level — the non-curator
    sole owner can still edit content but cannot touch scope fields."""
    col = _collection(1, "public", user_id=2, hidden=True)
    owner = _user("student", id=2)
    out = await update_collection(
        1, _patch(name="still fine"), owner, db=_write_db(get=col)
    )
    assert out.name == "still fine"
    version = out.version
    for scope_body in (
        {"visibility": "private"},
        {"visibility": "restricted", "program_ids": [1]},
    ):
        with pytest.raises(HTTPException) as exc:
            await update_collection(
                1,
                _patch(version=version, **scope_body),
                owner,
                db=_write_db(get=col),
            )
        assert exc.value.status_code == 403
        assert "hidden" in exc.value.detail
    # A curator's unhide releases the lock.
    out = await update_collection(
        1,
        _patch(version=version, hidden=False),
        _user("instructor", id=7),
        db=_write_db(get=col),
    )
    assert out.hidden is False


async def test_update_restricted_scope_empty_is_422() -> None:
    """§6: a scope write that would leave both dimensions empty is
    rejected — whether switching in or emptying the lists."""
    col = _collection(1, "public", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1,
            _patch(visibility="restricted"),
            _user("admin"),
            db=_write_db(get=col),
        )
    assert exc.value.status_code == 422
    assert "at least one program or group" in exc.value.detail
    col2 = _collection(2, "restricted", user_id=10, programs=[1])
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            2,
            _patch(program_ids=[]),
            _user("admin"),
            db=_write_db(get=col2),
        )
    assert exc.value.status_code == 422


async def test_list_hidden_filter_selects_flagged_rows() -> None:
    """The ``hidden`` query param filters on the stored flag (§10)."""
    cols = [
        _collection(1, "public", user_id=10, hidden=True),
        _collection(2, "public", user_id=10),
        _collection(3, "private", user_id=10),
    ]
    out = await list_collections(
        _user("admin"), db=_db_by_entity(collections=cols), hidden=True,
        admin_access=True,
    )
    assert [c.id for c in out] == [1]
    out = await list_collections(
        _user("admin"), db=_db_by_entity(collections=cols), hidden=False,
        admin_access=True,
    )
    assert [c.id for c in out] == [2, 3]


async def test_move_private_collection_to_category_is_422() -> None:
    """§5 on the move path: a Private collection is never in Browse."""
    col = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await move_collection(
            1,
            CollectionMove(category_id=7, version=3),
            _user("admin"),
            db=_write_db(get=col),
            admin_access=True,
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_collection_filed"
    assert exc.value.detail["category_id"] == 7
    # Unfiling stays legal.
    out = await move_collection(
        1,
        CollectionMove(category_id=None, version=3),
        _user("admin"),
        db=_write_db(get=col),
        admin_access=True,
    )
    assert out.category_id is None


async def test_bulk_update_rejects_filing_private() -> None:
    cols = [_collection(1, "private", user_id=10)]
    db = _bulk_db(cols, category=SimpleNamespace(id=7))
    with pytest.raises(HTTPException) as exc:
        await bulk_update_collections(
            CollectionBulkUpdate(collection_ids=[1], category_id=7),
            _user("admin"),
            db=db,
            admin_access=True,
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_collection_filed"
    assert exc.value.detail["collection_ids"] == [1]


async def test_bulk_update_rejects_hiding_private() -> None:
    cols = [_collection(1, "private", user_id=10)]
    with pytest.raises(HTTPException) as exc:
        await bulk_update_collections(
            CollectionBulkUpdate(collection_ids=[1], hidden=True),
            _user("admin"),
            db=_bulk_db(cols),
            admin_access=True,
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_hidden"
    assert exc.value.detail["collection_ids"] == [1]


# ── edit / delete authority matrix ────────────────────────


def _patch(version: int = 3, **kwargs) -> CollectionUpdate:
    return CollectionUpdate(version=version, **kwargs)


async def test_update_hidden_collection_is_404_not_403() -> None:
    col = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await update_collection(1, _patch(name="x"), _user("student", id=2), db=_write_db(get=col))
    assert exc.value.status_code == 404


async def test_update_missing_collection_is_404() -> None:
    with pytest.raises(HTTPException) as exc:
        await update_collection(9, _patch(name="x"), _user("admin"), db=_write_db(get=None))
    assert exc.value.status_code == 404


async def test_update_viewable_but_not_editable_is_403() -> None:
    col = _collection(1, "public", user_id=10)
    for user in (_user("staff", id=3), _user("student", id=2), _user("instructor", id=7)):
        with pytest.raises(HTTPException) as exc:
            await update_collection(1, _patch(name="x"), user, db=_write_db(get=col))
        assert exc.value.status_code == 403


@pytest.mark.parametrize("role", ["admin", "instructor", "student"])
async def test_owner_or_admin_may_update(role: str) -> None:
    col = _collection(1, "private", user_id=2)
    user = _user(role, id=2 if role != "admin" else 1)
    out = await update_collection(
        1, _patch(name="New"), user, db=_write_db(get=col),
        admin_access=role == "admin",
    )
    assert out.name == "New"


async def test_staff_owner_may_update() -> None:
    """Staff hold student-parity rights on collections they own (#1531)."""
    col = _collection(1, "private", user_id=2)
    out = await update_collection(
        1, _patch(name="New"), _user("staff", id=2), db=_write_db(get=col)
    )
    assert out.name == "New"


@pytest.mark.parametrize("role", ["student", "staff"])
async def test_co_owner_edits_content_but_not_scope(role: str) -> None:
    """Field-level PATCH authority (#1531): a co-owning student or staff
    member may change name/description but not visibility/program/group
    scope."""
    col = _collection(1, "private", owner_ids=[10, 2])
    user = _user(role, id=2)
    out = await update_collection(
        1, _patch(name="New", description="d"), user, db=_write_db(get=col)
    )
    assert out.name == "New"
    for body in (
        _patch(visibility="public"),
        _patch(program_ids=[1]),
        _patch(group_ids=[5]),
    ):
        with pytest.raises(HTTPException) as exc:
            await update_collection(1, body, user, db=_write_db(get=col))
        assert exc.value.status_code == 403


@pytest.mark.parametrize("role", ["student", "staff"])
async def test_sole_owner_may_change_scope(role: str) -> None:
    col = _collection(1, "private", user_id=2)
    out = await update_collection(
        1, _patch(visibility="public"), _user(role, id=2), db=_write_db(get=col)
    )
    assert out.visibility == "public"


@pytest.mark.parametrize("role", ["student", "staff"])
async def test_co_owner_cannot_delete(role: str) -> None:
    """Delete follows the scope rule: students and staff need sole
    ownership (#1531)."""
    col = _collection(1, "public", owner_ids=[10, 2])
    with pytest.raises(HTTPException) as exc:
        await delete_collection(1, _user(role, id=2), db=_write_db(get=col))
    assert exc.value.status_code == 403


async def test_instructor_of_owning_program_may_update_and_delete() -> None:
    col = _collection(1, "public", user_id=None, owner_program_id=3)
    db = _write_db(get=col)
    out = await update_collection(
        1, _patch(name="N"), _user("instructor", id=7, programs=[3]), db=db
    )
    assert out.name == "N"
    await delete_collection(1, _user("instructor", id=7, programs=[3]), db=_write_db(get=col))

    other = _user("instructor", id=8, programs=[4])
    with pytest.raises(HTTPException) as exc:
        await update_collection(1, _patch(name="N"), other, db=_write_db(get=col))
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        await delete_collection(1, other, db=_write_db(get=col))
    assert exc.value.status_code == 403


async def test_orphaned_collection_is_admin_only() -> None:
    col = _collection(1, "public", user_id=None, owner_program_id=None)
    out = await update_collection(1, _patch(name="N"), _user("admin"), db=_write_db(get=col))
    assert out.name == "N"
    await delete_collection(1, _user("admin"), db=_write_db(get=col))
    for user in (_user("instructor", id=7, programs=[3]), _user("staff", id=3)):
        with pytest.raises(HTTPException) as exc:
            await update_collection(1, _patch(name="N"), user, db=_write_db(get=col))
        assert exc.value.status_code == 403
        with pytest.raises(HTTPException) as exc:
            await delete_collection(1, user, db=_write_db(get=col))
        assert exc.value.status_code == 403


async def test_delete_owner_returns_204_and_deletes() -> None:
    col = _collection(1, "private", user_id=2)
    db = _write_db(get=col)
    response = await delete_collection(1, _user("student", id=2), db=db)
    assert response.status_code == 204
    db.delete.assert_awaited_once_with(col)
    db.commit.assert_awaited_once()


async def test_delete_hidden_is_404_and_visible_non_owner_is_403() -> None:
    hidden = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await delete_collection(1, _user("student", id=2), db=_write_db(get=hidden))
    assert exc.value.status_code == 404
    public = _collection(2, "public", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await delete_collection(2, _user("staff", id=3), db=_write_db(get=public))
    assert exc.value.status_code == 403


# ── update semantics ──────────────────────────────────────


async def test_update_changes_fields_and_increments_version() -> None:
    col = _collection(1, "private", user_id=2)
    db = _write_db(get=col)
    out = await update_collection(
        1,
        _patch(name="Renamed", description="  d  ", type="sequence"),
        _user("student", id=2),
        db=db,
    )
    assert col.name == "Renamed" and col.description == "d"
    assert col.version == 4 and out.version == 4
    cas = db.execute.call_args.args[0]
    assert isinstance(cas, Update)
    assert "collections.version =" in str(cas)
    db.commit.assert_awaited_once()
    db.refresh.assert_awaited_once_with(col)


async def test_update_blank_description_clears_it() -> None:
    col = _collection(1, "private", user_id=2)
    col.description = "old"
    await update_collection(1, _patch(description=""), _user("student", id=2), db=_write_db(get=col))
    assert col.description is None


async def test_update_type_change_is_422_same_type_is_ok() -> None:
    col = _collection(1, "private", user_id=2, type="sequence")
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(type="synchronized"), _user("student", id=2), db=_write_db(get=col)
        )
    assert exc.value.status_code == 422
    assert col.version == 3


async def test_update_stale_version_is_409_with_current_collection() -> None:
    col = _collection(1, "private", user_id=2)
    db = _write_db(get=col)
    with pytest.raises(HTTPException) as exc:
        await update_collection(1, _patch(version=2, name="x"), _user("student", id=2), db=db)
    assert exc.value.status_code == 409
    detail = exc.value.detail
    assert detail["id"] == 1 and detail["version"] == 3 and detail["name"] == "C1"
    assert detail["viewport_state"] == {"1": {"zoom": 1.0}}
    assert col.name == "C1"
    db.commit.assert_not_awaited()
    db.refresh.assert_awaited_once_with(col)


async def test_update_lost_cas_race_is_409() -> None:
    """Version matched in memory but the atomic UPDATE hit zero rows."""
    col = _collection(1, "private", user_id=2)
    db = _write_db(get=col, cas_rowcount=0)
    with pytest.raises(HTTPException) as exc:
        await update_collection(1, _patch(name="x"), _user("student", id=2), db=db)
    assert exc.value.status_code == 409
    assert exc.value.detail["version"] == 3
    db.commit.assert_not_awaited()


async def test_update_to_restricted_requires_admin_or_instructor() -> None:
    for role in ("staff", "student"):
        col = _collection(1, "private", user_id=2)
        with pytest.raises(HTTPException) as exc:
            await update_collection(
                1, _patch(visibility="restricted"), _user(role, id=2), db=_write_db(get=col)
            )
        assert exc.value.status_code == 403


async def test_update_restricted_scope_rechecks_attach_authority() -> None:
    col = _collection(1, "restricted", user_id=7, programs=[1])
    db = _write_db(get=col, programs=[_program(1), _program(2)])
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(program_ids=[1, 2]), _user("instructor", id=7, programs=[1]), db=db
        )
    assert exc.value.status_code == 403
    db.commit.assert_not_awaited()

    # Already-attached programs are retained without re-checking; dropping is free.
    col = _collection(1, "restricted", user_id=7, programs=[1, 2])
    db = _write_db(get=col, programs=[_program(2)])
    out = await update_collection(
        1, _patch(program_ids=[2]), _user("instructor", id=7, programs=[1]), db=db
    )
    assert out.program_ids == [2]


async def test_update_restricted_groups_admin_any_instructor_managed_only() -> None:
    col = _collection(1, "restricted", user_id=1)
    db = _write_db(get=col, groups=[_group(5, [8])])
    out = await update_collection(1, _patch(group_ids=[5]), _user("admin"), db=db)
    assert out.group_ids == [5]

    col = _collection(1, "restricted", user_id=7)
    db = _write_db(get=col, groups=[_group(5, [8])])
    with pytest.raises(HTTPException) as exc:
        await update_collection(1, _patch(group_ids=[5]), _user("instructor", id=7), db=db)
    assert exc.value.status_code == 403


async def test_update_leaving_restricted_clears_scope() -> None:
    col = _collection(1, "restricted", user_id=1, programs=[1], groups=[5])
    out = await update_collection(
        1, _patch(visibility="public"), _user("admin"), db=_write_db(get=col)
    )
    assert col.visibility == "public"
    assert col.programs == [] and col.groups == []
    assert out.program_ids == [] and out.group_ids == []


async def test_update_scope_on_non_restricted_is_422() -> None:
    col = _collection(1, "public", user_id=1)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(program_ids=[1]), _user("admin"), db=_write_db(get=col)
        )
    assert exc.value.status_code == 422
    assert col.version == 3


# ── curatorial hide (#1559) ────────────────────────────────


async def test_list_hidden_collection_visible_to_owning_student_only() -> None:
    """A hidden collection drops out of every student's list unless the
    student is a user-owner — owners keep access."""
    cols = [
        _collection(1, "public", user_id=10, hidden=True),
        _collection(2, "public", user_id=2, hidden=True),
        _collection(3, "public", user_id=10),
    ]
    out = await list_collections(_user("student", id=2), db=_mock_db(cols))
    assert [c.id for c in out] == [2, 3]


async def test_list_non_students_see_hidden_collections() -> None:
    col = _collection(1, "public", user_id=10, hidden=True)
    for role in ("admin", "instructor", "staff"):
        out = await list_collections(_user(role, id=99), db=_mock_db([col]))
        assert [c.id for c in out] == [1]


async def test_get_hidden_collection_is_404_for_nonowner_student() -> None:
    col = _collection(1, "public", user_id=10, hidden=True)
    with pytest.raises(HTTPException) as exc:
        await get_collection(1, _user("student", id=2), db=_mock_db(get=col))
    assert exc.value.status_code == 404


async def test_get_hidden_collection_visible_to_owning_student() -> None:
    col = _collection(1, "public", user_id=2, hidden=True)
    out = await get_collection(1, _user("student", id=2), db=_mock_db(get=col))
    assert out.hidden is True


@pytest.mark.parametrize("role", ["admin", "instructor"])
async def test_update_hidden_curators_may_hide_any_collection(role: str) -> None:
    """Hide is curatorial and global — a non-owning instructor may hide a
    collection via a hidden-only PATCH; the owner-edit gate does not apply."""
    col = _collection(1, "public", user_id=10)
    out = await update_collection(
        1, _patch(hidden=True), _user(role, id=7), db=_write_db(get=col)
    )
    assert col.hidden is True
    assert out.hidden is True


async def test_update_hidden_private_collection_needs_audience_422() -> None:
    """Epic #1975 §4: a Private collection is never hidden — hiding one
    requires the audience the hide keeps in the same PATCH."""
    col = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(hidden=True), _user("admin", id=7),
            db=_write_db(get=col), admin_access=True,
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_hidden"
    # Supplying the audience alongside the hide is the sanctioned path.
    out = await update_collection(
        1,
        _patch(hidden=True, visibility="public"),
        _user("admin", id=7),
        db=_write_db(get=col),
        admin_access=True,
    )
    assert out.hidden is True and out.visibility == "public"


async def test_update_hidden_noop_repeat_still_allowed_for_curator() -> None:
    """A hidden-only PATCH whose value matches the current flag is still a
    curator action — the gate keys on the field being supplied, not on the
    value changing (Devin Review on #1560)."""
    col = _collection(1, "public", user_id=10, hidden=True)
    out = await update_collection(
        1, _patch(hidden=True), _user("instructor", id=7), db=_write_db(get=col)
    )
    assert out.hidden is True


@pytest.mark.parametrize("role", ["student", "staff"])
async def test_update_hidden_noncurator_owner_is_403(role: str) -> None:
    """Owners may not hide — the toggle belongs to admins and instructors.
    Supplying `hidden` at all requires curatorial rights, even a no-op."""
    col = _collection(1, "private", user_id=2)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(hidden=True), _user(role, id=2), db=_write_db(get=col)
        )
    assert exc.value.status_code == 403


async def test_update_hidden_noop_value_from_owner_is_403() -> None:
    """An owner supplying `hidden` — even the current value — is still a
    hide/show request and requires curatorial rights."""
    col = _collection(1, "public", user_id=2, hidden=True)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(hidden=True), _user("student", id=2), db=_write_db(get=col)
        )
    assert exc.value.status_code == 403


async def test_update_hidden_owner_cannot_unhide() -> None:
    col = _collection(1, "public", user_id=2, hidden=True)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(hidden=False), _user("student", id=2), db=_write_db(get=col)
        )
    assert exc.value.status_code == 403


async def test_update_hidden_mixed_body_still_requires_edit_rights() -> None:
    """Bundling ``hidden`` with content edits still requires can_edit — the
    hidden-only carve-out for curators is exact."""
    col = _collection(1, "public", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(hidden=True, name="x"), _user("instructor", id=7), db=_write_db(get=col)
        )
    assert exc.value.status_code == 403


@pytest.mark.parametrize(
    "role,expected",
    [("admin", True), ("instructor", True), ("student", False), ("staff", False)],
)
async def test_permissions_can_hide_serializes_by_role(
    role: str, expected: bool
) -> None:
    col = _collection(1, "private", user_id=2)
    out = await update_collection(
        1, _patch(name="x"), _user(role, id=2 if role != "admin" else 1),
        db=_write_db(get=col), admin_access=role == "admin",
    )
    assert out.permissions.can_hide is expected


# ── pinned cover ──────────────────────────────────────────


async def test_update_cover_pins_member_and_serializes() -> None:
    col = _collection(1, "private", user_id=2, images=[_image(1), _image(2)])
    out = await update_collection(
        1, _patch(cover_image_id=2), _user("student", id=2), db=_write_db(get=col)
    )
    assert col.cover_image_id == 2
    assert out.cover_image_id == 2
    assert out.cover_thumb.endswith("/thumbs/2.jpg")
    assert col.version == 4


async def test_update_cover_null_restores_first_member_fallback() -> None:
    col = _collection(
        1, "private", user_id=2, images=[_image(1), _image(2)], cover_image_id=2
    )
    out = await update_collection(
        1, _patch(cover_image_id=None), _user("student", id=2), db=_write_db(get=col)
    )
    assert col.cover_image_id is None
    assert out.cover_image_id is None
    assert out.cover_thumb.endswith("/thumbs/1.jpg")


async def test_update_cover_blank_sets_flag_and_clears_pin() -> None:
    """The picker's "None" row — an explicit blank wins over any stored
    pin and reports no thumb even with members present."""
    col = _collection(
        1,
        "private",
        user_id=2,
        images=[_image(1), _image(2)],
        cover_image_id=2,
    )
    out = await update_collection(
        1, _patch(cover_blank=True), _user("student", id=2), db=_write_db(get=col)
    )
    assert col.cover_blank is True
    assert col.cover_image_id is None
    assert out.cover_blank is True
    assert out.cover_image_id is None
    assert out.cover_thumb is None


async def test_update_cover_blank_false_restores_fallback() -> None:
    """Un-blanking (the picker's "Automatic" row) returns the tile to the
    first-member fallback."""
    col = _collection(
        1, "private", user_id=2, images=[_image(1), _image(2)], cover_blank=True
    )
    out = await update_collection(
        1, _patch(cover_blank=False), _user("student", id=2), db=_write_db(get=col)
    )
    assert col.cover_blank is False
    assert out.cover_thumb.endswith("/thumbs/1.jpg")


async def test_update_cover_pin_clears_blank() -> None:
    """A member pin is mutually exclusive with the blank flag — picking a
    member from the picker un-blanks the tile."""
    col = _collection(
        1, "private", user_id=2, images=[_image(1), _image(2)], cover_blank=True
    )
    out = await update_collection(
        1, _patch(cover_image_id=2), _user("student", id=2), db=_write_db(get=col)
    )
    assert col.cover_blank is False
    assert col.cover_image_id == 2
    assert out.cover_blank is False
    assert out.cover_thumb.endswith("/thumbs/2.jpg")


@pytest.mark.parametrize("role", ["staff", "student"])
async def test_custom_cover_upload_requires_curator_even_for_owner(role: str) -> None:
    col = _collection(1, "private", user_id=2)
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(custom_cover="not decoded"), _user(role, id=2), db=_write_db(get=col)
        )
    assert exc.value.status_code == 403
    assert col.version == 3


@pytest.mark.parametrize("fields", [{"cover_image_id": 2}, {"cover_image_id": None}, {"cover_blank": True}])
async def test_member_auto_and_blank_replace_custom_cover(fields: dict) -> None:
    col = _collection(1, "public", user_id=2, images=[_image(1), _image(2)])
    col.custom_cover_key = "existing"
    col.custom_cover_jpeg = b"old"
    out = await update_collection(
        1, _patch(**fields), _user("instructor", id=2), db=_write_db(get=col)
    )
    assert not out.has_custom_cover
    assert col.custom_cover_key is None and col.custom_cover_jpeg is None
    expected_id = fields.get("cover_image_id") or 1
    assert out.cover_thumb == (None if fields.get("cover_blank") else f"/thumbs/{expected_id}.jpg")


async def test_update_cover_nonmember_is_422() -> None:
    col = _collection(1, "private", user_id=2, images=[_image(1)])
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(cover_image_id=9), _user("student", id=2), db=_write_db(get=col)
        )
    assert exc.value.status_code == 422
    assert col.cover_image_id is None and col.version == 3


async def test_update_cover_invisible_member_is_422(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A member hidden from the caller cannot be pinned — the picker never
    offers it and naming one must not leak its membership."""
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={20}),
    )
    col = _collection(
        1,
        "private",
        user_id=2,
        images=[_image(1), _image(2, category_id=20)],
    )
    with pytest.raises(HTTPException) as exc:
        await update_collection(
            1, _patch(cover_image_id=2), _user("student", id=2), db=_write_db(get=col)
        )
    assert exc.value.status_code == 422
    assert col.cover_image_id is None and col.version == 3


async def test_summary_cover_falls_back_for_unseen_pinned_member(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A pin on a member the viewer cannot see is reported as no pin, and
    the thumb falls back to the first visible member."""
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={20}),
    )
    col = _collection(
        1,
        "private",
        user_id=2,
        images=[_image(1), _image(2, category_id=20)],
        cover_image_id=2,
    )
    out = await update_collection(
        1, _patch(name="x"), _user("student", id=2), db=_write_db(get=col)
    )
    assert out.cover_image_id is None
    assert out.cover_thumb.endswith("/thumbs/1.jpg")


async def test_replace_images_clears_cover_on_dropped_member() -> None:
    col = _collection(
        1, "private", user_id=2, images=[_image(1), _image(2)], cover_image_id=2
    )
    db = _write_db(get=col, images=[_image(1)])
    out = await replace_collection_images(
        1, _images_body([1]), _user("student", id=2), db=db
    )
    assert col.cover_image_id is None
    assert out.cover_image_id is None
    assert out.cover_thumb.endswith("/thumbs/1.jpg")


async def test_replace_images_keeps_cover_on_retained_unseen_member(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A pin on a member the editor cannot view survives member edits —
    the retained unseen link still counts as membership."""
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={20}),
    )
    col = _collection(
        1,
        "private",
        user_id=2,
        images=[_image(1), _image(2, category_id=20)],
        cover_image_id=2,
    )
    db = _write_db(get=col, images=[_image(1), _image(3)])
    await replace_collection_images(
        1, _images_body([3, 1]), _user("student", id=2), db=db
    )
    assert [link.image_id for link in col.image_links] == [3, 1, 2]
    assert col.cover_image_id == 2


# ── images ────────────────────────────────────────────────


def _images_body(ids: list[int], version: int = 3) -> CollectionImagesUpdate:
    return CollectionImagesUpdate(image_ids=ids, version=version)


async def test_replace_images_rewrites_sort_order_and_reuses_links() -> None:
    col = _collection(1, "private", user_id=2, images=[_image(1), _image(2), _image(3)])
    kept = {link.image_id: link for link in col.image_links}
    db = _write_db(get=col, images=[_image(1), _image(3), _image(4)])
    out = await replace_collection_images(
        1, _images_body([4, 3, 1]), _user("student", id=2), db=db
    )
    assert _links(col) == [(4, 0), (3, 1), (1, 2)]
    assert col.image_links[1] is kept[3] and col.image_links[2] is kept[1]
    assert isinstance(col.image_links[0], CollectionImage)
    assert col.version == 4 and out.version == 4
    db.commit.assert_awaited_once()


async def test_replace_images_empty_list_clears_collection() -> None:
    col = _collection(1, "private", user_id=2, images=[_image(1)])
    db = _write_db(get=col)
    out = await replace_collection_images(1, _images_body([]), _user("student", id=2), db=db)
    assert col.image_links == [] and out.image_count == 0
    # Two executes: the viewer context's collection-home scan (#2093) and
    # the version CAS — still no image lookup for an empty replacement.
    assert db.execute.await_count == 2


async def test_replace_images_missing_id_is_422() -> None:
    col = _collection(1, "private", user_id=2)
    db = _write_db(get=col, images=[_image(1)])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(1, _images_body([1, 8]), _user("student", id=2), db=db)
    assert exc.value.status_code == 422 and "[8]" in exc.value.detail
    assert col.version == 3
    db.commit.assert_not_awaited()


async def test_replace_images_duplicates_are_422() -> None:
    with pytest.raises(ValueError):
        CollectionImagesUpdate(image_ids=[1, 1], version=3)
    col = _collection(1, "private", user_id=2)
    body = SimpleNamespace(image_ids=[1, 1], version=3)
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(1, body, _user("student", id=2), db=_write_db(get=col))
    assert exc.value.status_code == 422


async def test_replace_images_synchronized_cap_is_422() -> None:
    col = _collection(1, "private", user_id=2, type="synchronized")
    images = [_image(i) for i in range(1, 6)]
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(
            1, _images_body([1, 2, 3, 4, 5]), _user("student", id=2), db=_write_db(get=col, images=images)
        )
    assert exc.value.status_code == 422 and "at most 4" in exc.value.detail
    out = await replace_collection_images(
        1, _images_body([1, 2, 3, 4]), _user("student", id=2), db=_write_db(get=col, images=images)
    )
    assert _links(col) == [(1, 0), (2, 1), (3, 2), (4, 3)] and out.version == 4


async def test_replace_images_sequence_has_no_cap() -> None:
    col = _collection(1, "private", user_id=2, type="sequence")
    images = [_image(i) for i in range(1, 22)]
    await replace_collection_images(
        1,
        _images_body(list(range(1, 22))),
        _user("instructor", id=2),
        db=_write_db(get=col, images=images),
    )
    assert [o for _, o in _links(col)] == list(range(21))


async def test_replace_images_student_sequence_cap_rejects_new_images() -> None:
    member_images = [_image(i) for i in range(1, 22)]
    col = _collection(1, "private", user_id=2, type="sequence", images=member_images)
    db = _write_db(get=col, images=[*member_images, _image(22)])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(
            1, _images_body([*range(1, 22), 22]), _user("student", id=2), db=db
        )
    assert exc.value.status_code == 422
    assert exc.value.detail == "Students may add at most 20 images to a sequence collection"
    assert col.version == 3
    assert not any(isinstance(call.args[0], Update) for call in db.execute.await_args_list)


async def test_replace_images_over_cap_sequence_allows_removal_and_reorder() -> None:
    member_images = [_image(i) for i in range(1, 23)]
    col = _collection(1, "private", user_id=2, type="sequence", images=member_images)
    db = _write_db(get=col, images=member_images)
    out = await replace_collection_images(
        1,
        _images_body(list(range(22, 2, -1))),
        _user("student", id=2),
        db=db,
    )
    assert [image_id for image_id, _ in _links(col)] == list(range(22, 2, -1))
    assert out.version == 4


async def test_replace_images_over_cap_sequence_rejects_remove_two_add_one() -> None:
    member_images = [_image(i) for i in range(1, 23)]
    col = _collection(1, "private", user_id=2, type="sequence", images=member_images)
    db = _write_db(get=col, images=[*member_images, _image(23)])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(
            1,
            _images_body([*range(3, 23), 23]),
            _user("student", id=2),
            db=db,
        )
    assert exc.value.status_code == 422
    assert exc.value.detail == "Students may add at most 20 images to a sequence collection"
    assert col.version == 3


async def test_replace_images_student_sequence_retained_unseen_count_toward_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={20}),
    )
    hidden = [_image(20, category_id=20), _image(21, category_id=20)]
    visible = [_image(i) for i in range(1, 19)]
    new_image = _image(30)
    col = _collection(1, "private", user_id=2, type="sequence", images=[*hidden, *visible])
    db = _write_db(get=col, images=[*visible, new_image])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(
            1,
            _images_body([*range(1, 19), 30]),
            _user("student", id=2),
            db=db,
        )
    assert exc.value.status_code == 422
    assert exc.value.detail == "Students may add at most 20 images to a sequence collection"
    assert col.version == 3


async def test_replace_images_student_invisible_is_422(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    excluded = AsyncMock(return_value={20})
    monkeypatch.setattr("app.collection_views.get_student_excluded_category_ids", excluded)
    col = _collection(1, "private", user_id=2)
    images = [_image(1, category_id=20), _image(2, category_id=21), _image(3, active=False)]
    student = _user("student", id=2, programs=[1], groups=[5])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(
            1, _images_body([2, 1]), student, db=_write_db(get=col, images=images)
        )
    assert exc.value.status_code == 422 and "[1]" in exc.value.detail
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(
            1, _images_body([3]), student, db=_write_db(get=col, images=images)
        )
    assert exc.value.status_code == 422 and "[3]" in exc.value.detail
    assert excluded.await_args.args[1:] == ({1}, {5})
    out = await replace_collection_images(
        1, _images_body([2]), student, db=_write_db(get=col, images=images)
    )
    assert _links(col) == [(2, 0)] and out.version == 4


async def test_replace_images_authority_and_version() -> None:
    col = _collection(1, "public", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(1, _images_body([]), _user("staff", id=3), db=_write_db(get=col))
    assert exc.value.status_code == 403
    hidden = _collection(2, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(2, _images_body([]), _user("student", id=2), db=_write_db(get=hidden))
    assert exc.value.status_code == 404
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(1, _images_body([], version=1), _user("admin"), db=_write_db(get=col))
    assert exc.value.status_code == 409 and exc.value.detail["version"] == 3


def test_unseen_links_filters_by_viewer_and_keeps_relative_order() -> None:
    col = _collection(
        1, images=[_image(1, category_id=20), _image(2), _image(3, active=False), _image(4, category_id=20)]
    )
    col.image_links.append(SimpleNamespace(sort_order=4, image_id=9, image=None))  # dangling
    col.image_links[0].sort_order = 7  # sort_order gaps / out-of-order rows are honoured
    student = _ViewerContext(_user("student", id=2), excluded_category_ids={20})
    assert [link.image_id for link in _unseen_links(student, col)] == [3, 4, 1]
    assert _unseen_links(_ViewerContext(_user("admin"), excluded_category_ids=None), col) == []


async def test_replace_images_student_retains_unseen_members(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # GET omits images 1 (excluded category) and 3 (inactive), so a client
    # can only ever submit [2, 4]; the PUT must not drop the hidden members.
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids", AsyncMock(return_value={20})
    )
    hidden_a, visible_b, hidden_c, visible_d = (
        _image(1, category_id=20),
        _image(2),
        _image(3, active=False),
        _image(4, category_id=21),
    )
    col = _collection(1, "private", user_id=2, images=[hidden_a, visible_b, hidden_c, visible_d])
    kept = {link.image_id: link for link in col.image_links}
    db = _write_db(get=col, images=[visible_b, visible_d, _image(5)])
    out = await replace_collection_images(
        1, _images_body([5, 4, 2]), _user("student", id=2), db=db
    )
    assert _links(col) == [(5, 0), (4, 1), (2, 2), (1, 3), (3, 4)]
    assert col.image_links[3] is kept[1] and col.image_links[4] is kept[3]
    # The mock never hydrates ``link.image`` for the new row (5); the point is
    # that the retained hidden members stay out of the response.
    assert [i.id for i in out.images] == [4, 2] and out.image_count == 2
    assert col.version == 4 and out.version == 4
    db.commit.assert_awaited_once()

    # Removing every visible image still keeps the hidden ones.
    col = _collection(1, "private", user_id=2, images=[hidden_a, visible_b, hidden_c])
    await replace_collection_images(1, _images_body([]), _user("student", id=2), db=_write_db(get=col))
    assert _links(col) == [(1, 0), (3, 1)]

    # Naming a hidden member explicitly is still 422 (no probing).
    col = _collection(1, "private", user_id=2, images=[hidden_a, visible_b])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(
            1, _images_body([2, 1]), _user("student", id=2), db=_write_db(get=col, images=[hidden_a, visible_b])
        )
    assert exc.value.status_code == 422 and "[1]" in exc.value.detail


async def test_replace_images_unseen_members_count_toward_synchronized_cap(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids", AsyncMock(return_value={20})
    )
    hidden = _image(9, category_id=20)
    visible = [_image(i) for i in range(1, 5)]
    col = _collection(1, "private", user_id=2, type="synchronized", images=[hidden, *visible[:2]])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(
            1, _images_body([1, 2, 3, 4]), _user("student", id=2), db=_write_db(get=col, images=visible)
        )
    assert exc.value.status_code == 422
    assert "at most 4" in exc.value.detail and "1 not visible" in exc.value.detail
    assert col.version == 3 and _links(col) == [(9, 0), (1, 1), (2, 2)]
    out = await replace_collection_images(
        1, _images_body([1, 2, 3]), _user("student", id=2), db=_write_db(get=col, images=visible)
    )
    assert _links(col) == [(1, 0), (2, 1), (3, 2), (9, 3)]
    assert [i.id for i in out.images] == [1, 2] and out.version == 4


async def test_replace_images_non_student_drops_inactive_members() -> None:
    # Non-students see every image, so nothing is retained behind their back:
    # omitting an inactive member really removes it.
    col = _collection(1, "private", user_id=10, images=[_image(1, active=False), _image(2)])
    db = _write_db(get=col, images=[_image(2)])
    out = await replace_collection_images(
        1, _images_body([2]), _user("admin"), db=db, admin_access=True
    )
    assert _links(col) == [(2, 0)] and out.image_count == 1


# ── viewport ──────────────────────────────────────────────


async def test_replace_viewport_is_whole_replacement() -> None:
    col = _collection(1, "private", user_id=2)  # has {"1": {"zoom": 1.0}}
    db = _write_db(get=col)
    body = CollectionViewportUpdate(viewport_state={"2": {"pan": [0, 1]}}, version=3)
    out = await replace_collection_viewport(1, body, _user("student", id=2), db=db)
    assert col.viewport_state == {"2": {"pan": [0, 1]}}  # key "1" not merged in
    assert out.viewport_state == {"2": {"pan": [0, 1]}}
    assert col.version == 4 and out.version == 4
    db.commit.assert_awaited_once()

    out = await replace_collection_viewport(
        1, CollectionViewportUpdate(viewport_state={}, version=4), _user("student", id=2), db=db
    )
    assert col.viewport_state == {} and out.version == 5


async def test_replace_viewport_keeps_binned_member_positions() -> None:
    """A binned member never renders a pane, so its key cannot appear in the
    save payload — the overwrite keeps it or restore loses the position."""
    binned = _image(1)
    binned.deleted_at = NOW
    col = _collection(1, "private", user_id=2, images=[binned, _image(2)])
    col.viewport_state = {"1": {"zoom": 1.0}, "2": {"pan": [0, 0]}}
    db = _write_db(get=col)
    body = CollectionViewportUpdate(viewport_state={"2": {"pan": [0, 1]}}, version=3)
    out = await replace_collection_viewport(1, body, _user("student", id=2), db=db)
    # Key "1" (binned member) is retained; key "2" is overwritten as usual.
    assert col.viewport_state == {"1": {"zoom": 1.0}, "2": {"pan": [0, 1]}}
    assert out.viewport_state == {"1": {"zoom": 1.0}, "2": {"pan": [0, 1]}}


async def test_replace_viewport_stale_version_is_409() -> None:
    col = _collection(1, "private", user_id=2)
    body = CollectionViewportUpdate(viewport_state={"x": 1}, version=1)
    with pytest.raises(HTTPException) as exc:
        await replace_collection_viewport(1, body, _user("student", id=2), db=_write_db(get=col))
    assert exc.value.status_code == 409
    assert exc.value.detail["viewport_state"] == {"1": {"zoom": 1.0}}
    assert col.viewport_state == {"1": {"zoom": 1.0}}


async def test_replace_viewport_authority() -> None:
    body = CollectionViewportUpdate(viewport_state={}, version=3)
    with pytest.raises(HTTPException) as exc:
        await replace_collection_viewport(
            1, body, _user("staff", id=3), db=_write_db(get=_collection(1, "public", user_id=10))
        )
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        await replace_collection_viewport(
            1, body, _user("student", id=2), db=_write_db(get=_collection(1, "private", user_id=10))
        )
    assert exc.value.status_code == 404


# ── ownership (PUT /owners + program transfer, #1531) ─────


def _target_user(id: int, active: bool = True) -> SimpleNamespace:
    return SimpleNamespace(id=id, name=f"user{id}", role="instructor", active=active)


def _transfer_db(
    collection: object,
    users: list | None = None,
    programs: list | None = None,
    cas_rowcount: int = 1,
) -> AsyncMock:
    """``_write_db`` whose ``get`` dispatches on the entity (Collection /
    Program) and whose ``execute`` answers ``SELECT User`` — the owner
    resolver — with the supplied rows."""
    db = _write_db(get=collection, users=users, cas_rowcount=cas_rowcount)
    by_entity: dict[type, dict[int, object]] = {
        Collection: {collection.id: collection} if collection else {},
        User: {u.id: u for u in (users or [])},
        Program: {p.id: p for p in (programs or [])},
    }

    async def _get(entity, key):
        return by_entity[entity].get(key)

    db.get = AsyncMock(side_effect=_get)
    return db


def _owners_body(user_ids: list[int], version: int = 3) -> CollectionOwnersUpdate:
    return CollectionOwnersUpdate(user_ids=user_ids, version=version)


def _to_program(program_id: int | None, version: int = 3) -> CollectionTransfer:
    return CollectionTransfer(program_id=program_id, version=version)


async def test_owners_admin_replaces_user_owner_set() -> None:
    col = _collection(1, "private", user_id=10)
    targets = [_target_user(20), _target_user(30)]
    db = _transfer_db(col, users=targets)
    out = await replace_collection_owners(
        1, _owners_body([20, 30]), _user("admin"), db=db, admin_access=True
    )
    assert [o.id for o in col.owners] == [20, 30]
    # The creator audit column is untouched by ownership changes.
    assert col.user_id == 10
    assert [o.user_id for o in out.owners] == [20, 30]
    assert col.version == 4 and out.version == 4
    cas = db.execute.call_args.args[0]
    assert isinstance(cas, Update)
    db.commit.assert_awaited_once()
    db.refresh.assert_awaited_once_with(col)


async def test_owners_admin_may_target_any_active_role() -> None:
    """Co-ownership is not role-restricted — students may be added (#1531)."""
    col = _collection(1, "private", user_id=10)
    student = _target_user(30)
    student.role = "student"
    db = _transfer_db(col, users=[student])
    out = await replace_collection_owners(
        1, _owners_body([30]), _user("admin"), db=db, admin_access=True
    )
    assert [o.user_id for o in out.owners] == [30]


async def test_owners_dedupes_submitted_ids() -> None:
    assert _owners_body([20, 20, 30]).user_ids == [20, 30]


async def test_owners_unknown_and_inactive_targets_are_422() -> None:
    col = _collection(1, "private", user_id=10)
    db = _transfer_db(col, users=[_target_user(20)])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            1, _owners_body([20, 99]), _user("admin"), db=db, admin_access=True
        )
    assert exc.value.status_code == 422 and "99" in exc.value.detail

    db = _transfer_db(col, users=[_target_user(20, active=False)])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            1, _owners_body([20]), _user("admin"), db=db, admin_access=True
        )
    assert exc.value.status_code == 422 and "deactivated" in exc.value.detail
    assert [o.id for o in col.owners] == [10] and col.version == 3
    db.commit.assert_not_awaited()


async def test_owners_empty_set_orphan_guard() -> None:
    """Emptying user owners is 422 unless a program owner remains."""
    col = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            1, _owners_body([]), _user("admin"), db=_transfer_db(col),
            admin_access=True,
        )
    assert exc.value.status_code == 422
    assert [o.id for o in col.owners] == [10] and col.version == 3

    # With a program owner the same request succeeds (program still owns it).
    program_owned = _collection(2, "public", owner_ids=[10], owner_program_id=3)
    out = await replace_collection_owners(
        2, _owners_body([]), _user("admin"), db=_transfer_db(program_owned)
    )
    assert program_owned.owners == [] and out.owners[0].program_id == 3


async def test_owners_empty_set_on_private_under_flag_is_422(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Epic #1975 §3: even with an owning program, a Private collection
    keeps ≥1 user owner — emptying the set would strand it (the owning
    instructor calls, since only an owner can see the row)."""
    col = _collection(1, "private", user_id=10, owner_program_id=3)
    owner = _user("instructor", id=10, programs=[3])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            1, _owners_body([]), owner, db=_transfer_db(col)
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_no_owners"
    assert [o.id for o in col.owners] == [10]


async def test_owners_instructor_manages_own_and_program_collections() -> None:
    own = _collection(1, "private", user_id=7)
    instructor = _user("instructor", id=7, programs=[3])
    out = await replace_collection_owners(
        1,
        _owners_body([7, 20]),
        instructor,
        db=_transfer_db(own, users=[_target_user(7), _target_user(20)]),
    )
    assert sorted(o.user_id for o in out.owners) == [7, 20]

    program_owned = _collection(2, "public", owner_ids=[9], owner_program_id=3)
    out = await replace_collection_owners(
        2,
        _owners_body([9, 21]),
        instructor,
        db=_transfer_db(program_owned, users=[_target_user(9), _target_user(21)]),
    )
    assert sorted(o.user_id for o in out.owners if o.user_id) == [9, 21]


async def test_owners_instructor_unrelated_collection_is_403() -> None:
    col = _collection(1, "public", user_id=10)
    outsider = _user("instructor", id=7, programs=[3])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            1, _owners_body([7]), outsider, db=_transfer_db(col)
        )
    assert exc.value.status_code == 403
    db_unused = _transfer_db(col)
    db_unused.commit.assert_not_awaited()


@pytest.mark.parametrize("role", ["staff", "student"])
async def test_owners_staff_and_student_are_403_even_as_owner(role: str) -> None:
    """Students and staff can never manage owners — even sole owners (#1531)."""
    col = _collection(1, "private", user_id=2)
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            1, _owners_body([2, 20]), _user(role, id=2), db=_transfer_db(col)
        )
    assert exc.value.status_code == 403
    assert [o.id for o in col.owners] == [2] and col.version == 3


async def test_owners_hidden_collection_is_404_not_403() -> None:
    col = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            1, _owners_body([2]), _user("student", id=2), db=_transfer_db(col)
        )
    assert exc.value.status_code == 404


async def test_owners_missing_collection_is_404() -> None:
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            9, _owners_body([20]), _user("admin"), db=_transfer_db(None)
        )
    assert exc.value.status_code == 404


async def test_owners_stale_version_is_409_with_current_collection() -> None:
    col = _collection(1, "private", user_id=10)
    db = _transfer_db(col, users=[_target_user(20)])
    with pytest.raises(HTTPException) as exc:
        await replace_collection_owners(
            1, _owners_body([20], version=2), _user("admin"), db=db,
            admin_access=True,
        )
    assert exc.value.status_code == 409
    assert exc.value.detail["version"] == 3
    assert exc.value.detail["owners"] == [
        {"user_id": 10, "program_id": None, "name": "user10", "role": "instructor"}
    ]
    assert [o.id for o in col.owners] == [10]
    db.commit.assert_not_awaited()


async def test_transfer_admin_to_program_sets_program_and_clears_user_owners() -> None:
    col = _collection(1, "public", user_id=10)
    prog = _program(5)
    out = await transfer_collection(
        1, _to_program(5), _user("admin"), db=_transfer_db(col, programs=[prog])
    )
    assert col.owner_program_id == 5 and col.owner_program is prog
    # Transfer-to-program makes the program the sole owner (#1531); the
    # creator audit column is untouched.
    assert col.owners == [] and col.user_id == 10
    assert [o.model_dump() for o in out.owners] == [
        {"user_id": None, "program_id": 5, "name": "P5", "role": None}
    ]
    assert out.version == 4


async def test_transfer_private_to_program_is_422_under_flag(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Epic #1975 §3: a program transfer clears every user owner, which
    would strand a Private collection (program ownership never grants
    Private access) — under the flag the transfer needs a non-Private
    level first. The flag-off path stays allowed (existing tests)."""
    col = _collection(1, "private", user_id=7)
    instructor = _user("instructor", id=7, programs=[3])
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(
            1,
            _to_program(3),
            instructor,
            db=_transfer_db(col, programs=[_program(3)]),
        )
    assert exc.value.status_code == 422
    assert exc.value.detail["code"] == "private_no_owners"
    assert [o.id for o in col.owners] == [7] and col.owner_program_id is None


async def test_transfer_clear_program_keeps_user_owners() -> None:
    """``program_id: null`` clears program ownership; user owners remain."""
    col = _collection(1, "public", owner_ids=[10, 4], owner_program_id=3)
    db = _transfer_db(col, programs=[_program(3)])
    out = await transfer_collection(1, _to_program(None), _user("admin"), db=db)
    assert col.owner_program_id is None and col.owner_program is None
    assert sorted(o.id for o in col.owners) == [4, 10]
    assert all(o.program_id is None for o in out.owners)


async def test_transfer_clear_program_with_no_user_owners_is_422() -> None:
    col = _collection(1, "public", user_id=None, owner_program_id=3)
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(1, _to_program(None), _user("admin"), db=_transfer_db(col))
    assert exc.value.status_code == 422
    assert col.owner_program_id == 3 and col.version == 3


async def test_transfer_admin_unknown_program_is_422() -> None:
    col = _collection(1, "public", user_id=10)
    db = _transfer_db(col)
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(1, _to_program(99), _user("admin"), db=db)
    assert exc.value.status_code == 422 and "99" in exc.value.detail
    assert col.owner_program_id is None and col.version == 3
    db.commit.assert_not_awaited()


async def test_transfer_instructor_own_collection_to_own_program() -> None:
    col = _collection(1, "public", user_id=7)
    instructor = _user("instructor", id=7, programs=[3])
    out = await transfer_collection(
        1, _to_program(3), instructor, db=_transfer_db(col, programs=[_program(3)])
    )
    assert col.owners == [] and col.owner_program_id == 3
    assert out.owners[0].program_id == 3 and out.version == 4
    # Still an instructor in the owning program, so still an editor.
    assert out.permissions.can_edit and out.permissions.can_transfer


async def test_transfer_instructor_own_collection_to_foreign_program_is_403() -> None:
    col = _collection(1, "public", user_id=7)
    db = _transfer_db(col, programs=[_program(4)])
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(1, _to_program(4), _user("instructor", id=7, programs=[3]), db=db)
    assert exc.value.status_code == 403
    assert "P4" in exc.value.detail
    assert [o.id for o in col.owners] == [7] and col.owner_program_id is None
    assert col.version == 3
    db.commit.assert_not_awaited()


async def test_transfer_instructor_in_owning_program_to_other_own_program() -> None:
    col = _collection(1, "public", user_id=None, owner_program_id=3)
    instructor = _user("instructor", id=7, programs=[3, 4])
    out = await transfer_collection(
        1, _to_program(4), instructor, db=_transfer_db(col, programs=[_program(4)])
    )
    assert col.owner_program_id == 4
    assert out.owners[0].program_id == 4 and out.version == 4


async def test_transfer_instructor_in_owning_program_to_foreign_program_is_403() -> None:
    col = _collection(1, "public", user_id=None, owner_program_id=3)
    db = _transfer_db(col, programs=[_program(5)])
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(1, _to_program(5), _user("instructor", id=7, programs=[3]), db=db)
    assert exc.value.status_code == 403
    assert col.owner_program_id == 3


async def test_transfer_instructor_outside_owning_program_is_403() -> None:
    col = _collection(1, "public", user_id=None, owner_program_id=3)
    outsider = _user("instructor", id=8, programs=[4])
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(
            1, _to_program(4), outsider, db=_transfer_db(col, programs=[_program(4)])
        )
    assert exc.value.status_code == 403
    assert exc.value.detail == "You may not transfer this collection"


async def test_transfer_instructor_not_owner_of_user_collection_is_403() -> None:
    col = _collection(1, "public", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(
            1, _to_program(3), _user("instructor", id=7, programs=[3]),
            db=_transfer_db(col, programs=[_program(3)]),
        )
    assert exc.value.status_code == 403


@pytest.mark.parametrize("role", ["staff", "student"])
async def test_transfer_staff_and_student_are_403_even_as_owner(role: str) -> None:
    col = _collection(1, "public", user_id=2)
    db = _transfer_db(col, programs=[_program(3)])
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(1, _to_program(3), _user(role, id=2), db=db)
    assert exc.value.status_code == 403
    db.commit.assert_not_awaited()
    assert [o.id for o in col.owners] == [2] and col.version == 3


async def test_transfer_hidden_collection_is_404_not_403() -> None:
    col = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(
            1, _to_program(3), _user("student", id=2, programs=[3]),
            db=_transfer_db(col, programs=[_program(3)]),
        )
    assert exc.value.status_code == 404


async def test_transfer_missing_collection_is_404() -> None:
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(
            9, _to_program(3), _user("admin"), db=_transfer_db(None)
        )
    assert exc.value.status_code == 404


async def test_transfer_stale_version_is_409_with_current_collection() -> None:
    col = _collection(1, "public", user_id=10)
    db = _transfer_db(col, programs=[_program(3)])
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(
            1, _to_program(3, version=2), _user("admin"), db=db
        )
    assert exc.value.status_code == 409
    assert exc.value.detail["version"] == 3
    assert exc.value.detail["owners"] == [
        {"user_id": 10, "program_id": None, "name": "user10", "role": "instructor"}
    ]
    assert [o.id for o in col.owners] == [10]
    db.commit.assert_not_awaited()


async def test_transfer_lost_cas_race_is_409() -> None:
    col = _collection(1, "public", user_id=10)
    db = _transfer_db(col, programs=[_program(3)], cas_rowcount=0)
    with pytest.raises(HTTPException) as exc:
        await transfer_collection(1, _to_program(3), _user("admin"), db=db)
    assert exc.value.status_code == 409
    assert [o.id for o in col.owners] == [10] and col.version == 3


async def test_transfer_body_program_id_nullable_but_required() -> None:
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        CollectionTransfer(version=1)  # program_id missing
    assert CollectionTransfer(program_id=None, version=1).program_id is None
    assert CollectionTransfer(program_id=2, version=1).program_id == 2


# ── orphaned collections (program deleted) ────────────────────


def _orphan(id: int = 1, visibility: str = "public", **kwargs) -> SimpleNamespace:
    return _collection(id, visibility, user_id=None, owner_program_id=None, **kwargs)


async def test_orphan_admin_reassigns_via_transfer_or_owners() -> None:
    col = _orphan(programs=[3])  # restricted scope row may outlive its program
    prog = _program(4)
    out = await transfer_collection(
        1, _to_program(4), _user("admin"), db=_transfer_db(col, programs=[prog])
    )
    assert col.owner_program_id == 4 and out.owners[0].program_id == 4
    col2 = _orphan(2)
    out = await replace_collection_owners(
        2, _owners_body([20]), _user("admin"), db=_transfer_db(col2, users=[_target_user(20)])
    )
    assert [o.user_id for o in out.owners] == [20]


async def test_orphan_transfer_is_admin_only() -> None:
    col = _orphan(programs=[3])
    for user in (
        _user("instructor", id=7, programs=[3]),
        _user("staff", id=3),
        _user("student", id=2, programs=[3]),
    ):
        db = _transfer_db(col, programs=[_program(3)])
        with pytest.raises(HTTPException) as exc:
            await transfer_collection(1, _to_program(3), user, db=db)
        assert exc.value.status_code == 403
        db.commit.assert_not_awaited()
        with pytest.raises(HTTPException) as exc:
            await replace_collection_owners(
                1, _owners_body([3]), user, db=_transfer_db(col)
            )
        assert exc.value.status_code == 403
    assert col.owner_program_id is None and col.owners == []


async def test_orphan_edit_and_delete_403_for_instructor_owning_nothing() -> None:
    col = _orphan(programs=[3])
    instructor = _user("instructor", id=7, programs=[3])
    with pytest.raises(HTTPException) as exc:
        await update_collection(1, _patch(name="N"), instructor, db=_write_db(get=col))
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        await replace_collection_images(1, _images_body([]), instructor, db=_write_db(get=col))
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        await replace_collection_viewport(
            1, CollectionViewportUpdate(viewport_state={}, version=3), instructor, db=_write_db(get=col)
        )
    assert exc.value.status_code == 403
    with pytest.raises(HTTPException) as exc:
        await delete_collection(1, instructor, db=_write_db(get=col))
    assert exc.value.status_code == 403
    assert col.name == "C1" and col.version == 3


async def test_orphan_public_collection_visible_to_students() -> None:
    col = _orphan(1, "public", images=[_image(1)])
    student = _user("student", id=2)
    out = await get_collection(1, student, db=_mock_db(get=col))
    assert out.id == 1 and out.owners == [] and out.image_count == 1
    assert out.permissions.can_edit is False
    assert out.permissions.can_transfer is False
    listed = await list_collections(student, db=_mock_db([col]))
    assert [c.id for c in listed] == [1]


async def test_orphan_private_collection_hidden_from_students() -> None:
    col = _orphan(1, "private")
    with pytest.raises(HTTPException) as exc:
        await get_collection(1, _user("student", id=2), db=_mock_db(get=col))
    assert exc.value.status_code == 404
    assert await list_collections(_user("student", id=2), db=_mock_db([col])) == []


async def test_orphan_restricted_scope_still_gates_students() -> None:
    """Restricted needs a target (epic #1975 §6): a program/group delete
    demotes an emptied Restricted item to Hidden *before* the FK cascade
    can empty its scope, so it never becomes student-visible; a surviving
    scope row keeps gating students."""
    demoted = _orphan(1, "public", hidden=True)  # the post-demote shape
    gated = _orphan(2, "restricted", groups=[8])
    listed = await list_collections(
        _user("student", id=2), db=_mock_db([demoted, gated])
    )
    assert [c.id for c in listed] == []
    listed = await list_collections(
        _user("student", id=2, groups=[8]), db=_mock_db([demoted, gated])
    )
    assert [c.id for c in listed] == [2]


async def test_orphan_admin_list_filter_and_permissions() -> None:
    col = _orphan(1, "public")
    out = await list_collections(_user("admin"), orphaned=True, db=_mock_db([col]))
    assert out[0].owners == []
    assert out[0].permissions.can_edit and out[0].permissions.can_transfer


# ── write helpers (direct) ────────────────────────────────


def test_replace_image_links_reuses_rows_and_rewrites_order() -> None:
    col = Collection(id=1, name="C", type="sequence", visibility="private", version=1)
    keep = CollectionImage(image_id=1, sort_order=0)
    drop = CollectionImage(image_id=2, sort_order=1)
    col.image_links = [keep, drop]
    collections_router._replace_image_links(col, [_image(3), _image(1)])
    assert _links(col) == [(3, 0), (1, 1)]
    assert col.image_links[1] is keep and drop not in col.image_links
    collections_router._replace_image_links(col, [])
    assert col.image_links == []


async def test_bump_version_matches_and_increments() -> None:
    col = _collection(1, "private", user_id=2)
    db = _write_db(get=col)
    ctx = await collections_router._ViewerContext.build(db, _user("student", id=2))
    await collections_router._bump_version_or_409(db, ctx, col, 3)
    assert col.version == 4
    stmt = db.execute.call_args.args[0]
    assert isinstance(stmt, Update)
    compiled = str(stmt.compile(compile_kwargs={"literal_binds": True}))
    assert "collections.version = 3" in compiled and "SET version=4" in compiled
    db.refresh.assert_not_awaited()


async def test_bump_version_mismatch_skips_update_and_raises_409() -> None:
    col = _collection(1, "private", user_id=2)
    db = _write_db(get=col)
    ctx = await collections_router._ViewerContext.build(db, _user("student", id=2))
    # Discount the context build's collection-home scan (#2093): the
    # assertion targets the bump itself.
    db.execute.reset_mock()
    with pytest.raises(HTTPException) as exc:
        await collections_router._bump_version_or_409(db, ctx, col, 2)
    assert exc.value.status_code == 409
    assert exc.value.detail["version"] == 3
    db.execute.assert_not_awaited()
    db.refresh.assert_awaited_once_with(col)
    assert col.version == 3


async def test_bump_version_after_concurrent_delete_is_404() -> None:
    col = _collection(1, "private", user_id=2)
    db = _write_db(get=col, cas_rowcount=0)
    db.refresh = AsyncMock(side_effect=InvalidRequestError("Could not refresh instance"))
    ctx = await collections_router._ViewerContext.build(db, _user("student", id=2))
    with pytest.raises(HTTPException) as exc:
        await collections_router._bump_version_or_409(db, ctx, col, 3)
    assert exc.value.status_code == 404


async def test_get_editable_collection_or_error_matrix() -> None:
    col = _collection(1, "public", user_id=10)
    ctx, got = await collections_router.get_editable_collection_or_error(
        _write_db(get=col), _user("admin"), 1
    )
    assert got is col and ctx.excluded_category_ids is None
    with pytest.raises(HTTPException) as exc:
        await collections_router.get_editable_collection_or_error(
            _write_db(get=col), _user("staff", id=3), 1
        )
    assert exc.value.status_code == 403
    hidden = _collection(2, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await collections_router.get_editable_collection_or_error(
            _write_db(get=hidden), _user("student", id=2), 2
        )
    assert exc.value.status_code == 404


def test_require_restricted_authority() -> None:
    collections_router._require_restricted_authority(_user("admin"))
    collections_router._require_restricted_authority(_user("instructor", id=7))
    for role in ("staff", "student"):
        with pytest.raises(HTTPException) as exc:
            collections_router._require_restricted_authority(_user(role, id=3))
        assert exc.value.status_code == 403


# ── move (browse placement, #1527) ────────────────────────


def _move_db(
    collection=None,
    category=None,
    cas_rowcount: int = 1,
) -> AsyncMock:
    """Mock session for ``move_collection``: ``db.get`` answers Collection /
    Category lookups, ``execute`` answers the optimistic-concurrency UPDATE.
    """
    db = AsyncMock()

    async def _get(entity, pk):
        if entity is Collection:
            return collection
        if entity is Category:
            return category
        return None

    db.get = AsyncMock(side_effect=_get)
    result = MagicMock()
    result.rowcount = cas_rowcount
    db.execute = AsyncMock(return_value=result)
    db.commit = AsyncMock()
    db.refresh = AsyncMock()
    return db


def _move(category_id: int | None, version: int = 3) -> CollectionMove:
    return CollectionMove(category_id=category_id, version=version)


async def test_move_endpoint_is_admin_instructor_only() -> None:
    route = next(
        r for r in collections_router.router.routes if r.path.endswith("/move")
    )
    gate = next(
        dep.call
        for dep in route.dependant.dependencies
        if dep.call.__name__ == "_check"
    )
    for role in ("student", "staff"):
        with pytest.raises(HTTPException) as exc:
            await gate(current_user=_user(role))
        assert exc.value.status_code == 403
    for role in ("admin", "instructor"):
        assert (await gate(current_user=_user(role))).role == role


async def test_move_admin_files_collection_into_category(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    col = _collection(1, "public", user_id=10, category_id=7, sort_order=2)
    cat = SimpleNamespace(id=3)
    db = _move_db(collection=col, category=cat)
    out = await move_collection(1, _move(3), _user("admin"), db=db)
    assert col.category_id == 3
    assert col.version == 4 and out.version == 4
    collections_router.bump_scopes.assert_awaited_once()
    assert collections_router.bump_scopes.call_args.args[1] == {7, 3}
    collections_router.bump_browse_revision.assert_awaited_once()
    db.commit.assert_awaited_once()
    db.refresh.assert_awaited_once_with(col)


async def test_move_instructor_to_root_via_null(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    col = _collection(1, "private", user_id=99, category_id=7)
    db = _move_db(collection=col)
    out = await move_collection(1, _move(None), _user("instructor", id=99), db=db)
    assert col.category_id is None
    collections_router.bump_scopes.assert_awaited_once()
    assert collections_router.bump_scopes.call_args.args[1] == {7}
    collections_router.bump_browse_revision.assert_awaited_once()
    assert out.category_id is None


async def test_move_uncategorized_into_category() -> None:
    col = _collection(1, "public", user_id=10, category_id=None)
    cat = SimpleNamespace(id=9)
    db = _move_db(collection=col, category=cat)
    await move_collection(1, _move(9), _user("admin"), db=db)
    assert col.category_id == 9
    assert collections_router.bump_scopes.call_args.args[1] == {9}


async def test_move_same_category_skips_scope_bump_only() -> None:
    col = _collection(1, "public", user_id=10, category_id=3)
    cat = SimpleNamespace(id=3)
    db = _move_db(collection=col, category=cat)
    out = await move_collection(1, _move(3), _user("admin"), db=db)
    assert col.category_id == 3
    collections_router.bump_scopes.assert_not_awaited()
    # The CAS still ran and advanced version/updated_at, which the list
    # ETag covers — the browse bump is unconditional (#1619).
    collections_router.bump_browse_revision.assert_awaited_once()
    # The version CAS still runs so stale tokens get a 409.
    assert col.version == 4 and out.version == 4


async def test_move_missing_collection_is_404() -> None:
    db = _move_db(collection=None)
    with pytest.raises(HTTPException) as exc:
        await move_collection(9, _move(3), _user("admin"), db=db)
    assert exc.value.status_code == 404
    db.commit.assert_not_awaited()


async def test_move_unknown_category_is_422() -> None:
    col = _collection(1, "public", user_id=10, category_id=None)
    db = _move_db(collection=col, category=None)
    with pytest.raises(HTTPException) as exc:
        await move_collection(1, _move(99), _user("admin"), db=db)
    assert exc.value.status_code == 422 and "99" in exc.value.detail
    assert col.category_id is None
    db.commit.assert_not_awaited()


async def test_move_stale_version_is_409_with_current_collection() -> None:
    col = _collection(1, "public", user_id=10, category_id=7)
    db = _move_db(collection=col, category=SimpleNamespace(id=3), cas_rowcount=0)
    with pytest.raises(HTTPException) as exc:
        await move_collection(1, _move(3, version=1), _user("admin"), db=db)
    assert exc.value.status_code == 409
    assert exc.value.detail["id"] == 1 and exc.value.detail["version"] == 3
    assert col.category_id == 7


async def test_move_stale_version_after_private_flip_is_404() -> None:
    """A collection that went Private between the visibility check and
    the version CAS must not echo its refreshed state through the 409
    detail — it reports like a missing row."""
    col = _collection(1, "public", user_id=10, category_id=7)
    db = _move_db(collection=col, category=SimpleNamespace(id=3), cas_rowcount=0)

    async def _refresh(obj, *args, **kwargs):  # noqa: ANN002, ANN003, ANN202
        # The winning write turned the row Private.
        obj.visibility = "private"

    db.refresh = AsyncMock(side_effect=_refresh)
    with pytest.raises(HTTPException) as exc:
        await move_collection(1, _move(3, version=1), _user("admin"), db=db)
    assert exc.value.status_code == 404


async def test_move_body_rejects_missing_version() -> None:
    with pytest.raises(Exception):
        CollectionMove(category_id=3)


async def test_move_does_not_change_sort_order() -> None:
    col = _collection(1, "public", user_id=10, category_id=7, sort_order=4)
    db = _move_db(collection=col, category=SimpleNamespace(id=3))
    out = await move_collection(1, _move(3), _user("admin"), db=db)
    assert col.sort_order == 4 and out.sort_order == 4


async def test_move_lock_order_scopes_then_row_then_browse() -> None:
    """Deadlock guard (epic #1525): move must lock scope revisions, then the
    collection row (via the version CAS), then browse_state — the same
    row-before-browse order as PATCH, so concurrent move+PATCH cannot
    deadlock."""
    order: list[str] = []
    collections_router.bump_scopes.side_effect = lambda *a, **k: order.append(
        "scopes"
    )
    collections_router.bump_browse_revision.side_effect = (
        lambda *a, **k: order.append("browse")
    )
    col = _collection(1, "public", user_id=10, category_id=7)
    db = _move_db(collection=col, category=SimpleNamespace(id=3))
    inner = db.execute

    async def _record(stmt):
        order.append("row")
        return await inner(stmt)

    db.execute = AsyncMock(side_effect=_record)
    await move_collection(1, _move(3), _user("admin"), db=db)
    assert order == ["scopes", "row", "browse"]


async def test_delete_lock_order_scopes_then_row_then_browse() -> None:
    order: list[str] = []
    collections_router.bump_scopes.side_effect = lambda *a, **k: order.append(
        "scopes"
    )
    collections_router.bump_browse_revision.side_effect = (
        lambda *a, **k: order.append("browse")
    )
    col = _collection(1, "public", user_id=10, category_id=7)
    owner = _user("instructor", id=10)
    db = AsyncMock()
    db.get = AsyncMock(return_value=col)
    db.delete = AsyncMock(side_effect=lambda *a: order.append("row"))
    db.commit = AsyncMock()
    # No homed images or in-flight writes block the delete (epic #2091).
    db.scalar = AsyncMock(return_value=None)
    result = MagicMock()
    result.scalars.return_value = []
    db.execute = AsyncMock(return_value=result)
    await delete_collection(1, owner, db=db)
    assert order == ["scopes", "row", "browse"]


async def test_delete_unfiled_collection_skips_scope_bump() -> None:
    col = _collection(1, "public", user_id=10, category_id=None)
    db = AsyncMock()
    db.get = AsyncMock(return_value=col)
    db.delete = AsyncMock()
    db.commit = AsyncMock()
    # No homed images or in-flight writes block the delete (epic #2091).
    db.scalar = AsyncMock(return_value=None)
    result = MagicMock()
    result.scalars.return_value = []
    db.execute = AsyncMock(return_value=result)

    await delete_collection(1, _user("admin"), db=db)

    collections_router.bump_scopes.assert_not_awaited()
    collections_router.bump_browse_revision.assert_awaited_once()


async def test_list_uncategorized_filter() -> None:
    cols = [_collection(1, "public", user_id=10)]
    db = _mock_db(cols)
    await list_collections(_user("admin"), db=db, uncategorized=True)
    stmt = db.execute.call_args_list[0].args[0]
    compiled = str(stmt.compile(compile_kwargs={"literal_binds": True}))
    assert "category_id IS NULL" in compiled


async def test_list_student_hides_collections_in_excluded_categories(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A student-visible collection filed into an excluded category must not
    surface in the list — the category ancestor gate applies on top of the
    collection's own visibility gate."""
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={8}),
    )
    cols = [
        _collection(1, "public", user_id=10, category_id=8),  # hidden category
        _collection(2, "public", user_id=10, category_id=3),  # visible category
        _collection(3, "public", user_id=10),  # uncategorized
    ]
    student = _user("student", id=2, programs=[1], groups=[5])
    out = await list_collections(student, db=_mock_db(cols))
    assert [c.id for c in out] == [2, 3]


# ── list search / sort / paging (#1631) ─────────────────


async def test_list_q_matches_name_description_and_owner() -> None:
    cols = [
        _collection(1, "public", user_id=10),
        _collection(2, "public", user_id=10),
        _collection(3, "public", owner_ids=[42]),
        _collection(4, "public", user_id=None, owner_ids=[], owner_program_id=8),
    ]
    cols[1].description = "A needle in the description"
    admin = _user("admin")
    assert [
        c.id for c in await list_collections(admin, db=_mock_db(cols), q="C1")
    ] == [1]
    assert {
        c.id for c in await list_collections(admin, db=_mock_db(cols), q="NEEDLE")
    } == {2}
    # Owner label: user owners then "<program> (program)" — case-insensitive.
    assert {
        c.id for c in await list_collections(admin, db=_mock_db(cols), q="user42")
    } == {3}
    assert {
        c.id
        for c in await list_collections(admin, db=_mock_db(cols), q="p8 (PROGRAM)")
    } == {4}
    # Blank q is a no-op.
    assert len(await list_collections(admin, db=_mock_db(cols), q="   ")) == 4


async def test_list_q_treats_wildcards_as_literal() -> None:
    cols = [_collection(1, "public", user_id=10), _collection(2, "public", user_id=10)]
    cols[0].name = "100% off"
    admin = _user("admin")
    assert {
        c.id for c in await list_collections(admin, db=_mock_db(cols), q="%")
    } == {1}
    assert {
        c.id for c in await list_collections(admin, db=_mock_db(cols), q="100%")
    } == {1}
    assert await list_collections(admin, db=_mock_db(cols), q="_") == []


async def test_list_visibility_filter() -> None:
    cols = [
        _collection(1, "private", user_id=1),
        _collection(2, "public", user_id=10),
        _collection(3, "restricted", user_id=10, programs=[1], groups=[5]),
    ]
    admin = _user("admin", id=1)
    out = await list_collections(
        admin, db=_mock_db(cols), visibility=["public", "restricted"]
    )
    assert {c.id for c in out} == {2, 3}
    out = await list_collections(admin, db=_mock_db(cols), visibility=["private"])
    assert {c.id for c in out} == {1}


async def test_list_visibility_invalid_value_is_422() -> None:
    with pytest.raises(HTTPException) as exc:
        await list_collections(
            _user("admin"), db=_mock_db([]), visibility=["bogus"]
        )
    assert exc.value.status_code == 422


async def test_list_student_curated_filter() -> None:
    """``student_curated=true`` keeps only rows the marker badge shows;
    ``false`` keeps every other curator kind; unset returns both."""
    cols = [
        _collection(1, "public", owner_ids=[10], owner_roles={10: "student"}),
        _collection(2, "public", owner_ids=[4], owner_roles={4: "instructor"}),
        _collection(3, "public", user_id=None, owner_ids=[], owner_program_id=3),
    ]
    admin = _user("admin")
    out = await list_collections(admin, db=_mock_db(cols), student_curated=True)
    assert {c.id for c in out} == {1}
    out = await list_collections(admin, db=_mock_db(cols), student_curated=False)
    assert {c.id for c in out} == {2, 3}
    out = await list_collections(admin, db=_mock_db(cols))
    assert {c.id for c in out} == {1, 2, 3}


async def test_list_category_id_filter_matches_descendants() -> None:
    categories = [
        Category(id=1, label="A"),
        Category(id=2, label="B", parent_id=1),
        Category(id=3, label="C", parent_id=2),
        Category(id=9, label="Other"),
    ]
    cols = [
        _collection(1, "public", user_id=10, category_id=1),
        _collection(2, "public", user_id=10, category_id=3),  # grandchild of 1
        _collection(3, "public", user_id=10, category_id=9),
        _collection(4, "public", user_id=10),  # unfiled never matches
    ]
    out = await list_collections(
        _user("admin"),
        db=_db_by_entity(collections=cols, categories=categories),
        category_id=[1],
    )
    assert {c.id for c in out} == {1, 2}


async def test_list_sort_name_directions_and_tie_break() -> None:
    cols = [_collection(i, "public", user_id=10) for i in (1, 2, 3)]
    cols[0].name, cols[1].name, cols[2].name = "beta", "Alpha", "gamma"
    admin = _user("admin")
    asc = await list_collections(admin, db=_mock_db(cols), sort="name")
    assert [c.id for c in asc] == [2, 1, 3]  # default direction asc, casefolded
    desc = await list_collections(
        admin, db=_mock_db(cols), sort="name", direction="desc"
    )
    assert [c.id for c in desc] == [3, 1, 2]
    # Equal keys break on id in the same direction.
    cols[2].name = "alpha"
    tied = await list_collections(admin, db=_mock_db(cols), sort="name")
    assert [c.id for c in tied] == [2, 3, 1]


async def test_list_sort_scalar_columns() -> None:
    cols = [_collection(i, "public", user_id=10) for i in (1, 2, 3)]
    cols[0].description = "banana"
    cols[1].description = "Apple"
    cols[0].type = "synchronized"
    cols[0].visibility = "restricted"
    cols[2].visibility = "public"
    admin = _user("admin")
    # description: None sorts as ""; "apple" < "banana".
    out = await list_collections(admin, db=_mock_db(cols), sort="description")
    assert [c.id for c in out] == [3, 2, 1]
    out = await list_collections(
        admin, db=_mock_db(cols), sort="description", direction="desc"
    )
    assert [c.id for c in out] == [1, 2, 3]
    # type: "sequence" < "synchronized".
    out = await list_collections(admin, db=_mock_db(cols), sort="type")
    assert [c.id for c in out] == [2, 3, 1]
    # visibility: the derived-level ladder (epic #1975 §10) — private(2)
    # < hidden(1: restricted + hidden flag) < public(3).
    cols[0].hidden = True
    cols[1].visibility = "private"
    out = await list_collections(
        admin, db=_mock_db(cols), sort="visibility", admin_access=True
    )
    assert [c.id for c in out] == [2, 1, 3]
    # owner label is a casefolded string ("user10" < "user3" < "user42").
    cols[1].owners = [SimpleNamespace(id=42, name="user42", role="instructor")]
    out = await list_collections(
        admin, db=_mock_db(cols), sort="owner", admin_access=True
    )
    assert [c.id for c in out] == [1, 3, 2]
    # Timestamps and id default to desc.
    cols[0].created_at = NOW - timedelta(days=2)
    cols[1].created_at = NOW
    cols[2].created_at = NOW - timedelta(days=1)
    out = await list_collections(
        admin, db=_mock_db(cols), sort="created_at", admin_access=True
    )
    assert [c.id for c in out] == [2, 3, 1]
    out = await list_collections(
        admin, db=_mock_db(cols), sort="id", admin_access=True
    )
    assert [c.id for c in out] == [3, 2, 1]
    out = await list_collections(
        admin, db=_mock_db(cols), sort="id", direction="asc",
        admin_access=True,
    )
    assert [c.id for c in out] == [1, 2, 3]


async def test_list_sort_category_path_and_unfiled() -> None:
    categories = [
        Category(id=1, label="Anatomy"),
        Category(id=2, label="Bone", parent_id=1),
    ]
    cols = [
        _collection(1, "public", user_id=10, category_id=2),  # "Anatomy › Bone"
        _collection(2, "public", user_id=10),                 # "Unfiled"
        _collection(3, "public", user_id=10, category_id=1),  # "Anatomy"
    ]
    db = _db_by_entity(collections=cols, categories=categories)
    out = await list_collections(_user("admin"), db=db, sort="category")
    assert [c.id for c in out] == [3, 1, 2]


async def test_list_sort_hidden_includes_hidden_category_ancestors() -> None:
    categories = [
        Category(id=1, label="Hidden", status="hidden"),
        Category(id=2, label="Child", parent_id=1),  # hidden via ancestor
        Category(id=3, label="Open"),
    ]
    cols = [
        _collection(1, "public", user_id=10, category_id=2),
        _collection(2, "public", user_id=10, hidden=True),
        _collection(3, "public", user_id=10, category_id=3),
        _collection(4, "public", user_id=10),
    ]
    db = _db_by_entity(collections=cols, categories=categories)
    asc = await list_collections(_user("admin"), db=db, sort="hidden")
    assert [c.id for c in asc] == [3, 4, 1, 2]
    desc = await list_collections(
        _user("admin"), db=db, sort="hidden", direction="desc"
    )
    assert [c.id for c in desc] == [2, 1, 4, 3]


async def test_list_sort_access_level_uses_derived_level() -> None:
    # The Scope column displays the derived level, so it sorts by it
    # (#1979): the epic §10 ladder Private < Hidden < Restricted < Public —
    # a hidden restricted row sorts beside a hidden public one instead of
    # straddling the visible restricted rows the stored visibility would
    # interleave. ``sort=access_level`` and ``sort=visibility`` share the
    # ladder (#1981).
    cols = [
        _collection(1, "private", user_id=10),
        _collection(2, "public", user_id=10, hidden=True),
        _collection(3, "restricted", user_id=10),
        _collection(4, "public", user_id=10),
        _collection(5, "restricted", user_id=10, hidden=True),
    ]
    admin = _user("admin")
    asc = await list_collections(
        admin, db=_mock_db(cols), sort="access_level", admin_access=True
    )
    assert [c.id for c in asc] == [1, 2, 5, 3, 4]
    desc = await list_collections(
        admin, db=_mock_db(cols), sort="access_level", direction="desc",
        admin_access=True,
    )
    assert [c.id for c in desc] == [4, 3, 5, 2, 1]
    # A private row is never "hidden" — the flag cannot flip its level.
    cols[0].hidden = True
    out = await list_collections(
        admin, db=_mock_db(cols), sort="access_level", admin_access=True
    )
    assert [c.id for c in out] == [1, 2, 5, 3, 4]


async def test_list_sort_image_count_uses_grouped_count() -> None:
    cols = [_collection(i, "public", user_id=10) for i in (1, 2, 3)]
    db = _db_by_entity(collections=cols, counts=[(1, 5), (3, 2)])
    admin = _user("admin")
    # Default direction is desc; a collection without a count row is 0.
    desc = await list_collections(admin, db=db, sort="image_count")
    assert [c.id for c in desc] == [1, 3, 2]
    asc = await list_collections(
        admin, db=db, sort="image_count", direction="asc"
    )
    assert [c.id for c in asc] == [2, 3, 1]
    # Statement [1] is the grouped count over collection_images ⨝ images.
    count_sql = str(db.execute.await_args_list[1].args[0])
    assert "collection_images" in count_sql and "GROUP BY" in count_sql


async def test_list_sort_image_count_student_filters_hidden_members(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={8}),
    )
    cols = [_collection(1, "public", user_id=10)]
    student = _user("student", id=2)
    db = _db_by_entity(collections=cols, counts=[(1, 2)])
    await list_collections(student, db=db, sort="image_count")
    # The context's collection-home scan (#2093) shifts statement indexes;
    # find the grouped count by shape rather than position.
    count_sqls = [
        str(call.args[0]) for call in db.execute.await_args_list
        if "collection_images" in str(call.args[0])
    ]
    assert len(count_sqls) == 1
    count_sql = count_sqls[0]
    # Mirrors can_view_image: active-only and excluded categories not counted.
    assert "images.active" in count_sql and "NOT IN" in count_sql

    admin_db = _db_by_entity(collections=cols, counts=[(1, 2)])
    await list_collections(_user("admin"), db=admin_db, sort="image_count")
    admin_sql = str(admin_db.execute.await_args_list[1].args[0])
    assert "images.active" not in admin_sql


async def test_list_rejects_invalid_sort_and_direction() -> None:
    with pytest.raises(HTTPException) as exc:
        await list_collections(_user("admin"), db=_mock_db([]), sort="bogus")
    assert exc.value.status_code == 422
    with pytest.raises(HTTPException) as exc:
        await list_collections(
            _user("admin"), db=_mock_db([]), direction="sideways"
        )
    assert exc.value.status_code == 422


async def test_list_paging_param_validation() -> None:
    with pytest.raises(HTTPException) as exc:
        await list_collections(_user("admin"), db=_mock_db([]), page=2)
    assert exc.value.status_code == 422
    with pytest.raises(HTTPException) as exc:
        await list_collections(
            _user("admin"), db=_mock_db([]), limit=5, page_size=10
        )
    assert exc.value.status_code == 422
    # page_size alone is page 1.
    cols = [_collection(i, "public", user_id=10) for i in (1, 2, 3)]
    out = await list_collections(
        _user("admin"),
        db=_mock_db(cols),
        sort="id",
        direction="asc",
        page_size=2,
    )
    assert [c.id for c in out] == [1, 2]


async def test_list_pages_after_visibility_and_reports_total(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    collections = [_collection(id=i, visibility="public") for i in range(1, 6)]
    can_view = MagicMock(side_effect=lambda collection: collection.id != 2)
    ctx = SimpleNamespace(can_view=can_view)
    monkeypatch.setattr(
        collections_router._ViewerContext, "build", AsyncMock(return_value=ctx)
    )
    monkeypatch.setattr(
        collections_router,
        "collection_summary_out",
        MagicMock(side_effect=lambda _ctx, collection: collection.id),
    )

    page1_response = Response()
    page1 = await list_collections(
        _user("admin"),
        db=_mock_db(collections),
        sort="id",
        direction="asc",
        page_size=2,
        page=1,
        response=page1_response,
    )
    assert page1 == [1, 3]
    assert page1_response.headers["X-Total-Count"] == "4"

    page2_response = Response()
    page2 = await list_collections(
        _user("admin"),
        db=_mock_db(collections),
        sort="id",
        direction="asc",
        page_size=2,
        page=2,
        response=page2_response,
    )
    assert page2 == [4, 5]
    assert page2_response.headers["X-Total-Count"] == "4"

    # limit still caps the visible list; the header reports the full count.
    limit_response = Response()
    rows = await list_collections(
        _user("admin"),
        db=_mock_db(collections),
        sort="id",
        direction="asc",
        limit=2,
        response=limit_response,
    )
    assert rows == [1, 3]
    assert limit_response.headers["X-Total-Count"] == "4"


# ── GET /collections/owners (#1631) ──────────────────────


async def test_owners_dedupes_excludes_non_visible_and_sorts() -> None:
    cols = [
        _collection(1, "public", owner_ids=[3, 1], owner_program_id=7),
        _collection(2, "public", owner_ids=[1]),  # user1 deduped across cols
        _collection(3, "private", user_id=10),  # invisible to the student
        _collection(4, "private", user_id=2),   # the student's own
        _collection(5, "public", user_id=None, owner_ids=[]),  # orphan
    ]
    out = await list_collection_owners(
        _user("student", id=2), db=_mock_db(cols)
    )
    # Sorted by (name.casefold(), kind, id): "p7" < "user1" < ...
    assert [(o.user_id, o.program_id, o.name) for o in out] == [
        (None, 7, "P7"),
        (1, None, "user1"),
        (2, None, "user2"),
        (3, None, "user3"),
    ]


async def test_owners_type_filter_applies_to_statement() -> None:
    db = _mock_db([])
    await list_collection_owners(_user("admin"), db=db, type="sequence")
    sql = str(db.execute.call_args.args[0])
    assert "collections.type =" in sql
    with pytest.raises(HTTPException) as exc:
        await list_collection_owners(_user("admin"), db=db, type="bogus")
    assert exc.value.status_code == 422


# ── bulk operations (#1578) ─────────────────────────────


def _bulk_db(
    collections: list | None = None,
    category: object = None,
    locked: list | None = None,
) -> AsyncMock:
    """Mock session for the bulk endpoints: the first ``execute`` answers
    the unlocked ``select(Collection)`` load with *collections*; the
    second is the FOR UPDATE re-read and answers with *locked* (defaults
    to the same rows — no concurrent drift). ``db.get`` returns *category*
    for the ``category_id`` validity check."""
    db = AsyncMock()
    db.get = AsyncMock(return_value=category)
    first = MagicMock()
    first.scalars.return_value.all.return_value = collections or []
    second = MagicMock()
    second.scalars.return_value.all.return_value = (
        collections if locked is None else locked
    ) or []
    pending = [first, second]

    async def _execute(*args, **kwargs):  # noqa: ANN002, ANN003, ANN202
        return pending.pop(0) if pending else first

    db.execute = AsyncMock(side_effect=_execute)
    # ``collection_delete_blocker`` (epic #2091) probes for homed images and
    # in-flight writes via ``db.scalar`` — an auto-mocked truthy would read
    # as "cannot delete". None means no blockers.
    db.scalar = AsyncMock(return_value=None)
    return db


def test_bulk_endpoints_registered_before_id_routes() -> None:
    """``/bulk`` must precede ``/{collection_id}`` in the route table for
    each method or "bulk" would be parsed as an id (422, not a bulk call)."""
    for method in ("PATCH", "DELETE"):
        routes = [r for r in collections_router.router.routes if method in r.methods]
        paths = [r.path for r in routes]
        assert paths.index("/collections/bulk") < paths.index(
            "/collections/{collection_id}"
        )


async def test_bulk_update_endpoint_is_admin_instructor_only() -> None:
    route = next(
        r
        for r in collections_router.router.routes
        if r.path.endswith("/bulk") and "PATCH" in r.methods
    )
    gate = next(
        dep.call
        for dep in route.dependant.dependencies
        if dep.call.__name__ == "_check"
    )
    for role in ("student", "staff"):
        with pytest.raises(HTTPException) as exc:
            await gate(current_user=_user(role))
        assert exc.value.status_code == 403
    for role in ("admin", "instructor"):
        assert (await gate(current_user=_user(role))).role == role


async def test_bulk_update_hidden_and_category() -> None:
    cols = [
        _collection(1, "public", user_id=10, category_id=None),
        _collection(2, "public", user_id=10, category_id=3),
    ]
    db = _bulk_db(cols, category=SimpleNamespace(id=7))
    out = await bulk_update_collections(
        CollectionBulkUpdate(collection_ids=[1, 2], category_id=7, hidden=True),
        _user("instructor", id=9),
        db=db,
    )
    for c in cols:
        assert c.category_id == 7 and c.hidden is True and c.version == 4
    collections_router.bump_scopes.assert_awaited_once()
    # Only filed source and destination scopes are affected.
    assert collections_router.bump_scopes.call_args.args[1] == {3, 7}
    collections_router.bump_browse_revision.assert_awaited_once()
    db.commit.assert_awaited_once()
    assert [s.id for s in out] == [1, 2]
    assert all(s.hidden and s.category_id == 7 for s in out)


async def test_bulk_update_hidden_only_bumps_browse_not_scopes() -> None:
    cols = [
        _collection(1, "public", hidden=False),
        _collection(2, "public", hidden=False),
    ]
    db = _bulk_db(cols)
    await bulk_update_collections(
        CollectionBulkUpdate(collection_ids=[1, 2], hidden=True),
        _user("admin"),
        db=db,
    )
    assert all(c.hidden for c in cols)
    assert all(c.version == 4 for c in cols)
    collections_router.bump_scopes.assert_not_awaited()
    collections_router.bump_browse_revision.assert_awaited_once()
    db.commit.assert_awaited_once()


async def test_bulk_update_noop_skips_versions_and_bumps() -> None:
    """Echoing current values must not advance versions or revisions —
    mirrors PATCH /images/bulk so a no-op bulk edit stays a no-op."""
    cols = [
        _collection(1, "public", category_id=7, hidden=True),
        _collection(2, "public", category_id=7, hidden=True),
    ]
    db = _bulk_db(cols, category=SimpleNamespace(id=7))
    out = await bulk_update_collections(
        CollectionBulkUpdate(collection_ids=[1, 2], category_id=7, hidden=True),
        _user("admin"),
        db=db,
    )
    collections_router.bump_scopes.assert_not_awaited()
    collections_router.bump_browse_revision.assert_not_awaited()
    assert [c.version for c in cols] == [3, 3]
    assert len(out) == 2
    db.commit.assert_awaited_once()


async def test_bulk_update_partial_move_bumps_only_moved_sources() -> None:
    """Only collections actually changing category contribute source scopes."""
    cols = [
        _collection(1, "public", category_id=7),
        _collection(2, "public", category_id=3),
    ]
    db = _bulk_db(cols, category=SimpleNamespace(id=7))
    await bulk_update_collections(
        CollectionBulkUpdate(collection_ids=[1, 2], category_id=7),
        _user("admin"),
        db=db,
    )
    collections_router.bump_scopes.assert_awaited_once()
    assert collections_router.bump_scopes.call_args.args[1] == {3, 7}
    assert cols[0].version == 3 and cols[1].version == 4


async def test_bulk_update_unfiles_to_null_without_root_scope_bump() -> None:
    cols = [_collection(1, "public", category_id=7)]
    db = _bulk_db(cols)
    await bulk_update_collections(
        CollectionBulkUpdate(collection_ids=[1], category_id=None),
        _user("admin"),
        db=db,
    )
    assert cols[0].category_id is None
    assert collections_router.bump_scopes.call_args.args[1] == {7}
    collections_router.bump_browse_revision.assert_awaited_once()
    db.get.assert_not_awaited()


async def test_bulk_update_missing_collection_is_404() -> None:
    db = _bulk_db([_collection(1)])
    with pytest.raises(HTTPException) as exc:
        await bulk_update_collections(
            CollectionBulkUpdate(collection_ids=[1, 2], hidden=True),
            _user("admin"),
            db=db,
        )
    assert exc.value.status_code == 404
    db.commit.assert_not_awaited()


async def test_bulk_update_invisible_and_missing_share_404_detail() -> None:
    """Existence-probe guard: a non-owner's Private collection reports
    the same 404 body as a missing id on the unlocked read — and on the
    post-lock re-read when the row went Private between them."""
    invisible = _collection(1, "private", user_id=10)
    missing = _bulk_db([_collection(2, "public", user_id=10)])
    for db, ids in (
        (_bulk_db([invisible]), [1]),
        (missing, [2, 99]),
        (_bulk_db([_collection(1, "public", user_id=10)], locked=[invisible]), [1]),
    ):
        with pytest.raises(HTTPException) as exc:
            await bulk_update_collections(
                CollectionBulkUpdate(collection_ids=ids, hidden=True),
                _user("admin"),
                db=db,
            )
        assert exc.value.status_code == 404
        assert exc.value.detail == "One or more collections not found"
    missing.commit.assert_not_awaited()


async def test_bulk_delete_invisible_and_missing_share_404_detail(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The bulk DELETE answers the same way — a Private row turning
    invisible before or during the lock is indistinguishable from a
    missing id."""
    invisible = _collection(1, "private", user_id=10)
    for db, ids in (
        (_bulk_db([invisible]), [1]),
        (_bulk_db([_collection(2, "public", user_id=10)]), [2, 99]),
        (_bulk_db([_collection(1, "public", user_id=10)], locked=[invisible]), [1]),
    ):
        with pytest.raises(HTTPException) as exc:
            await bulk_delete_collections(
                CollectionBulkDelete(collection_ids=ids),
                _user("admin"),
                db=db,
            )
        assert exc.value.status_code == 404
        assert exc.value.detail == "One or more collections not found"


async def test_bulk_update_unknown_category_is_422() -> None:
    cols = [_collection(1, category_id=3)]
    db = _bulk_db(cols, category=None)
    with pytest.raises(HTTPException) as exc:
        await bulk_update_collections(
            CollectionBulkUpdate(collection_ids=[1], category_id=99),
            _user("admin"),
            db=db,
            admin_access=True,
        )
    assert exc.value.status_code == 422 and "99" in exc.value.detail
    collections_router.bump_scopes.assert_not_awaited()
    db.commit.assert_not_awaited()


async def test_bulk_delete_admin_deletes_all() -> None:
    cols = [
        _collection(1, "public", user_id=10, category_id=7),
        _collection(2, "private", user_id=11, category_id=None),
    ]
    db = _bulk_db(cols)
    resp = await bulk_delete_collections(
        CollectionBulkDelete(collection_ids=[1, 2]), _user("admin"), db=db,
        admin_access=True,
    )
    assert resp.status_code == 204
    assert db.delete.await_count == 2
    collections_router.bump_scopes.assert_awaited_once()
    assert collections_router.bump_scopes.call_args.args[1] == {7}
    collections_router.bump_browse_revision.assert_awaited_once()
    db.commit.assert_awaited_once()


async def test_bulk_delete_student_sole_owner() -> None:
    """A student sole-owner may bulk-delete their own collections — the
    same can_delete_collection gate as the single DELETE, at scale."""
    cols = [_collection(1, "private", user_id=5)]
    db = _bulk_db(cols)
    resp = await bulk_delete_collections(
        CollectionBulkDelete(collection_ids=[1]), _user("student", id=5), db=db
    )
    assert resp.status_code == 204
    db.delete.assert_awaited_once_with(cols[0])


async def test_bulk_delete_unfiled_collections_skips_scope_bump() -> None:
    cols = [_collection(1, "private", user_id=10, category_id=None)]
    db = _bulk_db(cols)

    resp = await bulk_delete_collections(
        CollectionBulkDelete(collection_ids=[1]), _user("admin"), db=db,
        admin_access=True,
    )

    assert resp.status_code == 204
    collections_router.bump_scopes.assert_not_awaited()
    collections_router.bump_browse_revision.assert_awaited_once()


async def test_bulk_delete_student_forbidden_on_others() -> None:
    """A viewable-but-not-deletable row in the set fails the whole call."""
    cols = [
        _collection(1, "private", user_id=5),
        _collection(2, "public", user_id=10),
    ]
    db = _bulk_db(cols)
    with pytest.raises(HTTPException) as exc:
        await bulk_delete_collections(
            CollectionBulkDelete(collection_ids=[1, 2]),
            _user("student", id=5),
            db=db,
        )
    assert exc.value.status_code == 403
    db.delete.assert_not_awaited()
    db.commit.assert_not_awaited()


async def test_bulk_delete_unviewable_is_404_not_403() -> None:
    """A private collection the caller cannot see answers 404 like the
    single DELETE — private ids cannot be probed."""
    cols = [
        _collection(1, "private", user_id=5),
        _collection(2, "private", user_id=10),
    ]
    db = _bulk_db(cols)
    with pytest.raises(HTTPException) as exc:
        await bulk_delete_collections(
            CollectionBulkDelete(collection_ids=[1, 2]),
            _user("student", id=5),
            db=db,
        )
    assert exc.value.status_code == 404
    db.delete.assert_not_awaited()


async def test_bulk_delete_missing_is_404() -> None:
    db = _bulk_db([_collection(1, "public", user_id=5)])
    with pytest.raises(HTTPException) as exc:
        await bulk_delete_collections(
            CollectionBulkDelete(collection_ids=[1, 2]), _user("admin"), db=db
        )
    assert exc.value.status_code == 404
    db.delete.assert_not_awaited()


async def test_bulk_delete_lock_order_scopes_then_rows_then_browse() -> None:
    order: list[str] = []
    collections_router.bump_scopes.side_effect = lambda *a, **k: order.append(
        "scopes"
    )
    collections_router.bump_browse_revision.side_effect = (
        lambda *a, **k: order.append("browse")
    )
    cols = [
        _collection(1, "public", user_id=10, category_id=7),
        _collection(2, "public", user_id=10, category_id=3),
    ]
    db = _bulk_db(cols)
    db.delete = AsyncMock(side_effect=lambda *a: order.append("row"))
    await bulk_delete_collections(
        CollectionBulkDelete(collection_ids=[1, 2]), _user("admin"), db=db
    )
    assert order == ["scopes", "row", "row", "browse"]


async def test_bulk_update_concurrent_move_is_409() -> None:
    """A collection refiled between the unlocked read and the row lock
    leaves its real source scope unbumped — 409 lets the caller retry
    rather than silently skipping the tile-order invalidation."""
    cols = [_collection(1, "public", category_id=7)]
    drifted = _collection(1, "public", category_id=8)
    db = _bulk_db(cols, category=SimpleNamespace(id=9), locked=[drifted])
    with pytest.raises(HTTPException) as exc:
        await bulk_update_collections(
            CollectionBulkUpdate(collection_ids=[1], category_id=9),
            _user("admin"),
            db=db,
        )
    assert exc.value.status_code == 409
    assert cols[0].category_id == 7  # speculative write never applied
    db.commit.assert_not_awaited()


async def test_bulk_update_missing_at_lock_is_409() -> None:
    """A row deleted before the FOR UPDATE re-read is drift too."""
    db = _bulk_db(
        [_collection(1), _collection(2)],
        locked=[_collection(1)],
    )
    with pytest.raises(HTTPException) as exc:
        await bulk_update_collections(
            CollectionBulkUpdate(collection_ids=[1, 2], hidden=True),
            _user("admin"),
            db=db,
            admin_access=True,
        )
    assert exc.value.status_code == 409
    db.commit.assert_not_awaited()


async def test_bulk_update_refreshes_changed_rows_for_updated_at() -> None:
    """``updated_at`` is SQL-generated — only changed rows are refreshed
    post-commit so summaries carry the committed modification time."""
    cols = [
        _collection(1, "public", hidden=False),
        _collection(2, "public", hidden=True),
    ]
    db = _bulk_db(cols)
    await bulk_update_collections(
        CollectionBulkUpdate(collection_ids=[1, 2], hidden=True),
        _user("admin"),
        db=db,
    )
    db.refresh.assert_awaited_once_with(cols[0])


async def test_bulk_delete_concurrent_move_is_409() -> None:
    cols = [_collection(1, "public", user_id=10, category_id=7)]
    drifted = _collection(1, "public", user_id=10, category_id=8)
    db = _bulk_db(cols, locked=[drifted])
    with pytest.raises(HTTPException) as exc:
        await bulk_delete_collections(
            CollectionBulkDelete(collection_ids=[1]), _user("admin"), db=db
        )
    assert exc.value.status_code == 409
    db.delete.assert_not_awaited()
    db.commit.assert_not_awaited()


# ── graph endpoints (#1628) ───────────────────────────────


def _graph_app(monkeypatch: pytest.MonkeyPatch, db: AsyncMock) -> TestClient:
    """TestClient mounting the collections router with stubbed auth + db.

    ``db`` must be a ``_mock_db``-style session so ``scalars().unique()``
    chains resolve; the feature flag is forced on unless a test flips it.
    """
    from app.auth import get_current_user
    from app.database import get_db, settings

    test_app = FastAPI()
    test_app.include_router(collections_router.router)

    async def current_user():
        return _user("admin")

    async def session():
        yield db

    test_app.dependency_overrides[get_current_user] = current_user
    test_app.dependency_overrides[get_db] = session
    monkeypatch.setattr(settings, "collections_enabled", True)
    return TestClient(test_app)


def test_graph_route_does_not_parse_as_collection_id(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``GET /collections/graph`` must reach the graph handler, not the
    ``/{collection_id}`` int path parameter (a 422 would mean the route is
    registered too late)."""
    client = _graph_app(monkeypatch, _mock_db([]))
    response = client.get("/collections/graph")
    assert response.status_code == 200
    assert response.json() == {
        "order": 1,
        "collections": [],
        "images": [],
        "categories": [],
    }


def test_graph_order_validation(monkeypatch: pytest.MonkeyPatch) -> None:
    client = _graph_app(monkeypatch, _mock_db([]))
    for path in (
        "/collections/graph?order=0",
        "/collections/graph?order=4",
        "/collections/1/graph?order=0",
        "/collections/1/graph?order=4",
    ):
        assert client.get(path).status_code == 422, path


def test_graph_flag_off_is_404(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.database import settings

    client = _graph_app(monkeypatch, _mock_db([]))
    monkeypatch.setattr(settings, "collections_enabled", False)
    assert client.get("/collections/graph").status_code == 404
    assert client.get("/collections/1/graph").status_code == 404


async def test_graph_collections_match_list_for_student() -> None:
    """The student's node set is exactly their unfiltered
    ``GET /api/collections`` set; another user's private collection appears
    in neither ``collections`` nor any ``collection_ids``."""
    shared = _image(2)
    cols = [
        _collection(1, "public", user_id=10, images=[_image(1), shared]),
        _collection(2, "private", user_id=10, images=[shared, _image(3)]),
        _collection(3, "private", user_id=2, images=[_image(4)]),
    ]
    student = _user("student", id=2)
    listed = await list_collections(student, db=_mock_db(cols))
    out = await collections_graph(student, order=2, db=_mock_db(cols))

    assert {c.id for c in out.collections} == {c.id for c in listed} == {1, 3}
    assert all(2 not in node.collection_ids for node in out.images)
    by_id = {i.id: i for i in out.images}
    assert by_id[2].collection_ids == [1]  # only the visible public holder


async def test_graph_nodes_carry_student_curated_marker() -> None:
    """The graph payload omits owners entirely, so the marker is the only
    signal the frontend's badge/legend needs."""
    cols = [
        _collection(1, "public", owner_ids=[10], owner_roles={10: "student"}),
        _collection(2, "public", owner_ids=[10], owner_roles={10: "instructor"}),
    ]
    out = await collections_graph(_user("admin"), order=1, db=_mock_db(cols))
    assert {c.id: c.student_curated for c in out.collections} == {1: True, 2: False}


async def test_graph_order2_instructor_sees_shared_image_bridges() -> None:
    shared = _image(2)
    cols = [
        _collection(1, "public", user_id=10, images=[_image(1), shared]),
        _collection(2, "private", user_id=10, owner_ids=[10, 7], images=[shared]),
    ]
    out = await collections_graph(
        _user("instructor", id=7), order=2, db=_mock_db(cols)
    )
    assert {c.id for c in out.collections} == {1, 2}
    by_id = {i.id: i for i in out.images}
    assert by_id[2].collection_ids == [1, 2]
    assert by_id[1].collection_ids == [1]
    # Images sorted by id; collections keep the list's updated_at/id desc order.
    assert [i.id for i in out.images] == sorted(i.id for i in out.images)


async def test_graph_order1_omits_images() -> None:
    col = _collection(1, "public", user_id=10, images=[_image(1)])
    out = await collections_graph(_user("admin"), order=1, db=_mock_db([col]))
    assert out.order == 1
    assert out.images == []
    assert out.collections[0].image_count == 1


async def test_graph_hidden_category_image_filtered_and_not_counted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """An image whose category is hidden/restricted for the student is
    absent from ``images`` and ``image_count``; the instructor still sees it
    and it still counts."""
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={20}),
    )
    cols = [
        _collection(
            1,
            "public",
            user_id=10,
            images=[_image(1, category_id=20), _image(2, category_id=21)],
        )
    ]
    student_out = await collections_graph(
        _user("student", id=2), order=2, db=_mock_db(cols)
    )
    assert [i.id for i in student_out.images] == [2]
    assert student_out.collections[0].image_count == 1

    instructor_out = await collections_graph(
        _user("instructor", id=7), order=2, db=_mock_db(cols)
    )
    assert [i.id for i in instructor_out.images] == [1, 2]
    assert instructor_out.collections[0].image_count == 2


async def test_collection_graph_order1_member_order() -> None:
    col = _collection(1, "public", user_id=10, images=[_image(5), _image(3)])
    out = await collection_graph(1, _user("admin"), order=1, db=_mock_db(get=col))
    assert out.collection.id == 1
    assert [i.id for i in out.images] == [5, 3]  # member order, not id order
    assert all(i.collection_ids == [1] for i in out.images)
    assert out.related_collections == []


async def test_collection_graph_order2_related_collections() -> None:
    shared_a, shared_b, only_other = _image(1), _image(2), _image(4)
    hub = _collection(1, "public", user_id=10, images=[shared_a, shared_b])
    related = _collection(2, "public", user_id=10, images=[shared_b, only_other])
    hidden = _collection(3, "private", user_id=10, images=[shared_b])
    student = _user("student", id=2)
    out = await collection_graph(
        1, student, order=2, db=_mock_db(collections=[related, hidden], get=hub)
    )
    # The private collection neither bridges the shared image nor appears.
    assert {c.id for c in out.related_collections} == {2}
    by_id = {i.id: i for i in out.images}
    assert by_id[1].collection_ids == [1]
    assert by_id[2].collection_ids == [1, 2]
    # order=1 hides the perspective switch entirely
    out1 = await collection_graph(1, student, order=1, db=_mock_db(get=hub))
    assert out1.related_collections == []
    assert all(i.collection_ids == [1] for i in out1.images)


async def test_collection_graph_hidden_from_student_is_404() -> None:
    col = _collection(1, "private", user_id=10)
    with pytest.raises(HTTPException) as exc:
        await collection_graph(1, _user("student", id=2), db=_mock_db(get=col))
    assert exc.value.status_code == 404
    assert exc.value.detail == "Collection not found"


async def test_collection_graph_student_image_count_is_visible_only(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """``image_count`` never leaks the nominal member total."""
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={20}),
    )
    col = _collection(
        1,
        "public",
        user_id=10,
        images=[
            _image(1, category_id=20),
            _image(2, category_id=20),
            _image(3),
        ],
    )
    out = await collection_graph(
        1, _user("student", id=2), order=1, db=_mock_db(get=col)
    )
    assert out.collection.image_count == 1
    assert [i.id for i in out.images] == [3]


# ── graph order=3: category nodes (#1633) ─────────────────


def _category(id: int, label: str | None = None, parent_id: int | None = None):
    return SimpleNamespace(id=id, label=label or f"cat{id}", parent_id=parent_id)


def _graph_db(
    collections: list | None = None,
    get: object = None,
    categories: list | None = None,
    counts: dict[int, int] | None = None,
) -> AsyncMock:
    """Mock session for the graph reads, dispatching on the statement:
    entity selects (``Collection``/``Category``) return their rows and the
    grouped ``(category_id, count)`` select returns ``counts`` pairs.
    Executed statements are recorded on ``db._executed`` for inspection."""
    db = _mock_db(collections, get)
    db._executed = []

    async def _execute(stmt):
        db._executed.append(stmt)
        result = MagicMock()
        desc = stmt.column_descriptions
        if desc and desc[0]["name"] == "category_id":
            result.all.return_value = list((counts or {}).items())
            return result
        rows = (
            {Collection: collections or [], Category: categories or []}.get(
                desc[0].get("entity"), []
            )
            if desc
            else []
        )
        result.scalars.return_value.all.return_value = rows
        result.scalars.return_value.unique.return_value.all.return_value = rows
        return result

    db.execute = AsyncMock(side_effect=_execute)
    return db


async def test_graph_order3_category_nodes() -> None:
    """Every caller-visible category with ≥1 visible image is a node —
    including one covered by no collection (the isolated-node case) — and
    categories with no visible images are excluded."""
    categories = [
        _category(1, "Hematology"),
        _category(10, "Slide 23", parent_id=1),
        _category(11, "Empty", parent_id=1),
        _category(12, "Uncovered", parent_id=1),
    ]
    col = _collection(1, "public", user_id=10, images=[_image(7, category_id=10)])
    db = _graph_db(
        collections=[col], categories=categories, counts={10: 4, 12: 2}
    )
    out = await collections_graph(_user("admin"), order=3, db=db)

    assert [c.id for c in out.categories] == [10, 12]
    covered = next(c for c in out.categories if c.id == 10)
    assert covered.label == "Slide 23"
    assert covered.path == "Hematology › Slide 23"
    assert covered.image_count == 4
    # 12: visible images but no collection → still a node (isolated)
    uncovered = next(c for c in out.categories if c.id == 12)
    assert uncovered.image_count == 2
    # images carry category_id at every order
    assert out.images[0].category_id == 10


async def test_graph_order3_student_excludes_restricted_categories(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A category outside the student's visible set has images yet never
    appears; the instructor sees it. ``image_count`` is the visible-only
    per-category count."""
    monkeypatch.setattr(
        "app.collection_views.get_student_excluded_category_ids",
        AsyncMock(return_value={10}),
    )
    categories = [_category(10, "Restricted"), _category(12, "Open")]
    db = _graph_db(categories=categories, counts={10: 4, 12: 2})

    student_out = await collections_graph(_user("student", id=2), order=3, db=db)
    assert [c.id for c in student_out.categories] == [12]
    assert student_out.categories[0].image_count == 2

    instructor_out = await collections_graph(
        _user("instructor", id=7), order=3, db=db
    )
    assert [c.id for c in instructor_out.categories] == [10, 12]


async def test_graph_order2_categories_empty_but_category_id_present() -> None:
    col = _collection(1, "public", user_id=10, images=[_image(7, category_id=10)])
    out = await collections_graph(
        _user("admin"), order=2, db=_graph_db(collections=[col])
    )
    assert out.categories == []
    assert out.images[0].category_id == 10


async def test_collection_graph_order3_is_local() -> None:
    """``/{id}/graph?order=3`` categories are limited to the hub's member
    categories — an uncovered category with visible images is a main-page
    concern and does not appear here."""
    hub = _collection(
        1,
        "public",
        user_id=10,
        images=[_image(7, category_id=10), _image(8, category_id=None)],
    )
    categories = [_category(10, "Member"), _category(12, "Uncovered")]
    db = _graph_db(get=hub, categories=categories, counts={10: 3, 12: 9})
    out = await collection_graph(1, _user("admin"), order=3, db=db)

    assert [c.id for c in out.categories] == [10]
    assert out.categories[0].image_count == 3
    assert [i.category_id for i in out.images] == [10, None]


async def test_graph_order3_count_filters_active_for_students_only() -> None:
    """The grouped per-category count mirrors ``can_view_image``: the
    ``active`` predicate is applied for students but not for non-students
    (who see inactive images), so instructor counts match their nodes."""
    categories = [_category(10, "Member")]

    def _count_sql(db: AsyncMock) -> str:
        stmt = next(
            s
            for s in db._executed
            if s.column_descriptions[0]["name"] == "category_id"
        )
        return str(stmt)

    db = _graph_db(categories=categories, counts={10: 3})
    await collections_graph(_user("admin"), order=3, db=db)
    assert "active" not in _count_sql(db)

    db = _graph_db(categories=categories, counts={10: 1})
    await collections_graph(_user("instructor", id=7), order=3, db=db)
    assert "active" not in _count_sql(db)

    db = _graph_db(categories=categories, counts={10: 1})
    await collections_graph(_user("student", id=2), order=3, db=db)
    assert "images.active" in _count_sql(db)


# ── list ETag / 304 (#1619) ──────────────────────────────


@pytest.fixture
def _collections_list_instruments(
    monkeypatch: pytest.MonkeyPatch,
) -> tuple[MagicMock, MagicMock]:
    """Swap the OTel counter/histogram for mocks (#1619)."""
    requests = MagicMock()
    duration = MagicMock()
    monkeypatch.setattr(
        collections_router, "_collections_list_requests", requests
    )
    monkeypatch.setattr(
        collections_router, "_collections_list_build_duration", duration
    )
    return requests, duration


def _list_request(if_none_match: str | None = None) -> MagicMock:
    request = MagicMock()
    request.headers = (
        {"if-none-match": if_none_match} if if_none_match is not None else {}
    )
    return request


async def _list_etag_of(user: User, **kwargs) -> str:
    """Run the list endpoint and return the emitted ETag."""
    response = Response()
    kwargs.setdefault("db", _mock_db([]))
    await list_collections(
        user, request=_list_request(), response=response, **kwargs
    )
    return response.headers["ETag"]


async def test_list_collections_sets_etag_and_records_full(
    _collections_list_instruments: tuple[MagicMock, MagicMock],
) -> None:
    requests_mock, duration_mock = _collections_list_instruments
    collections_router.get_browse_revision.return_value = 7
    response = Response()
    cols = [_collection(1, "public")]

    out = await list_collections(
        _user("admin"),
        request=_list_request(),
        response=response,
        db=_mock_db(cols),
    )

    assert [c.id for c in out] == [1]
    assert response.headers["ETag"].startswith('W/"collections-7-')
    assert response.headers["Cache-Control"] == "private, no-cache"
    assert response.headers["X-Browse-Revision"] == "7"
    requests_mock.add.assert_called_once_with(1, {"outcome": "full"})
    duration_mock.record.assert_called_once()


async def test_list_collections_304_short_circuits(
    _collections_list_instruments: tuple[MagicMock, MagicMock],
) -> None:
    """A matching If-None-Match returns 304 before the collection select."""
    requests_mock, duration_mock = _collections_list_instruments
    collections_router.get_browse_revision.return_value = 7
    user = _user("admin")
    etag = await _list_etag_of(user)
    assert etag.startswith('W/"collections-7-')

    db = _mock_db([_collection(1, "public")])
    result = await list_collections(
        user, request=_list_request(etag), response=Response(), db=db
    )

    assert result.status_code == 304
    assert result.headers["ETag"] == etag
    assert result.headers["Cache-Control"] == "private, no-cache"
    assert result.headers["X-Browse-Revision"] == "7"
    # The revision lookup is stubbed — no collection query may run.
    db.execute.assert_not_awaited()
    assert requests_mock.add.call_args_list == [
        call(1, {"outcome": "full"}),
        call(1, {"outcome": "not_modified"}),
    ]
    duration_mock.record.assert_called_once()


async def test_list_collections_304_on_star(
    _collections_list_instruments: tuple[MagicMock, MagicMock],
) -> None:
    requests_mock, _duration_mock = _collections_list_instruments
    collections_router.get_browse_revision.return_value = 3
    db = _mock_db([])

    result = await list_collections(
        _user("admin"), request=_list_request("*"), db=db
    )

    assert result.status_code == 304
    db.execute.assert_not_awaited()
    requests_mock.add.assert_called_once_with(1, {"outcome": "not_modified"})


async def test_list_collections_etag_varies_by_query() -> None:
    collections_router.get_browse_revision.return_value = 7
    user = _user("admin")
    base = await _list_etag_of(user)
    assert await _list_etag_of(user, mine=True) != base
    # ``admin_access`` is part of the fingerprint (#1984): an opted-in
    # admin's list never shares the default response's ETag.
    assert await _list_etag_of(user, admin_access=True) != base
    assert await _list_etag_of(user, page=2, page_size=5) != base
    assert await _list_etag_of(user, q=" Foo ") != base
    # ``q`` is normalized (strip + casefold) into the hash.
    assert await _list_etag_of(user, q="foo") == await _list_etag_of(
        user, q="FOO "
    )
    # Revision is part of the tag.
    collections_router.get_browse_revision.return_value = 8
    assert await _list_etag_of(user) != base


async def test_list_collections_etag_varies_by_viewer() -> None:
    collections_router.get_browse_revision.return_value = 7
    etag_a = await _list_etag_of(_user("admin", id=1))
    assert await _list_etag_of(_user("admin", id=2)) != etag_a
    assert (
        await _list_etag_of(_user("instructor", id=1, programs=[3]))
        != etag_a
    )
    assert (
        await _list_etag_of(_user("instructor", id=1, programs=[4]))
        != await _list_etag_of(_user("instructor", id=1, programs=[3]))
    )
    assert (
        await _list_etag_of(_user("student", id=1, groups=[2]))
        != await _list_etag_of(_user("student", id=1))
    )


def test_etag_matches_uses_weak_comparison() -> None:
    """RFC 9110: ``If-None-Match`` matches weakly — a client sending the
    strong form (no ``W/``) must match our weak tag, and vice versa."""
    weak = 'W/"collections-7-abc"'
    assert collections_router._etag_matches('*', weak)
    assert collections_router._etag_matches(weak, weak)
    # Strong form from the client still matches the weak tag.
    assert collections_router._etag_matches('"collections-7-abc"', weak)
    # Comma-separated lists match on any entry.
    assert collections_router._etag_matches(
        f'"other", {weak}', weak
    )
    assert collections_router._etag_matches(
        'W/"collections-7-abc", "x"', '"collections-7-abc"'
    )
    # A different opaque value never matches.
    assert not collections_router._etag_matches(
        '"collections-7-different"', weak
    )
    assert not collections_router._etag_matches('', weak)


async def test_list_collections_304_on_strong_if_none_match(
    _collections_list_instruments: tuple[MagicMock, MagicMock],
) -> None:
    """A client that strips the ``W/`` prefix still gets 304 (weak
    comparison, RFC 9110)."""
    collections_router.get_browse_revision.return_value = 7
    user = _user("admin")
    etag = await _list_etag_of(user)
    strong = etag.removeprefix("W/")

    db = _mock_db([_collection(1, "public")])
    result = await list_collections(
        user, request=_list_request(strong), response=Response(), db=db
    )

    assert result.status_code == 304
    db.execute.assert_not_awaited()


@pytest.mark.parametrize(
    ("role", "expected"),
    [("student", None), ("staff", "staff only"), ("instructor", "staff only"), ("admin", "staff only")],
)
async def test_collection_out_scrubs_instructor_note_for_students(role, expected) -> None:
    from app.collection_views import collection_out

    img = _image(1)
    img.description = "public"
    img.instructor_note = "staff only"
    col = _collection(1, "public", user_id=10, images=[img])
    ctx = _ViewerContext(_user(role, id=2), set() if role == "student" else None)
    # ``resolve_image_locations`` queries categories (none here).
    db = AsyncMock()
    empty = MagicMock()
    empty.scalars.return_value.all.return_value = []
    db.execute = AsyncMock(return_value=empty)

    out = await collection_out(ctx, col, db)

    assert [(m.description, m.instructor_note) for m in out.images] == [("public", expected)]
