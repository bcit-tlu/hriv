"""PostgreSQL-backed write contracts, including filesystem commit boundaries."""

import os
import threading
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pyvips
import pytest
from fastapi import Depends, FastAPI
from sqlalchemy import event, func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app import auth, board_writes, processing
from app.database import get_db, settings
from app.models import (
    Board, BoardMarker, Category, Group, Image, Marker,
    Program, SourceImage, User,
)
from app.routers import boards, images as images_router, markers, users as users_router

DB_URL = os.environ.get("TEST_DATABASE_URL", "")


@pytest.fixture
async def world(tmp_path, monkeypatch):
    if not DB_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    monkeypatch.setattr(settings, "markers_enabled", True)
    monkeypatch.setattr(settings, "tiles_dir", str(tmp_path))
    engine = create_async_engine(DB_URL)
    async with engine.connect() as connection:
        outer = await connection.begin()
        sessions = async_sessionmaker(
            connection, expire_on_commit=False, join_transaction_mode="create_savepoint",
        )
        async with sessions() as db:
            suffix = uuid4().hex
            programs = [Program(name=f"write-{suffix}-{i}") for i in range(2)]
            users = {
                role: User(
                    name=role, email=f"{suffix}-{role}@example.test", role=role,
                    programs=[programs[0]], groups=[],
                )
                for role in ("admin", "instructor", "staff", "student")
            }
            users["other"] = User(
                name="other", email=f"{suffix}-other@example.test",
                role="student", programs=[], groups=[],
            )
            users["inactive"] = User(
                name="inactive", email=f"{suffix}-inactive@example.test",
                role="student", active=False, programs=[], groups=[],
            )
            groups = [
                Group(name=f"write-{suffix}-g0", instructors=[users["instructor"]], members=[users["student"]]),
                Group(name=f"write-{suffix}-g1", instructors=[], members=[]),
            ]
            hidden = Category(label="hidden-write", status="hidden", programs=[], groups=[])
            db.add_all([*programs, *users.values(), *groups, hidden])
            await db.flush()
            images = {
                key: Image(
                    name=key, active=active, category_id=category,
                    tile_sources="/api/tiles/42/image.dzi", thumb="/api/tiles/42/thumbnail.jpeg",
                )
                for key, active, category in [
                    ("visible", True, None), ("inactive", False, None), ("hidden", True, hidden.id),
                ]
            }
            bs = {
                role: Board(name=f"{role} board", owners=[users[role]], visibility="public")
                for role in ("admin", "instructor", "staff", "student", "other")
            }
            bs["private"] = Board(name="Private other", owners=[users["other"]], visibility="private")
            bs["shared"] = Board(name="Shared", owners=[users["student"], users["other"]], visibility="public")
            db.add_all([*images.values(), *bs.values()])
            await db.flush()
            user_ids = {key: value.id for key, value in users.items()}
            board_ids = {key: value.id for key, value in bs.items()}
            image_ids = {key: value.id for key, value in images.items()}
            program_ids = [program.id for program in programs]
            group_ids = [group.id for group in groups]
            await db.commit()

        caller = {"role": "student"}

        async def session():
            async with sessions() as db:
                yield db

        async def current_user(db=Depends(get_db)):
            return await db.get(User, user_ids[caller["role"]])

        app = FastAPI()
        app.include_router(boards.router, prefix="/api")
        app.include_router(markers.router, prefix="/api")
        app.include_router(images_router.router, prefix="/api")
        app.include_router(users_router.router, prefix="/api")
        app.dependency_overrides[get_db] = session
        app.dependency_overrides[auth.get_current_user] = current_user
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
            async def create(*, assignments=None, image="visible", title="Point"):
                if assignments is None:
                    assignments = [{"board_id": board_ids[caller["role"]]}]
                result = await client.post("/api/markers", json={
                    "image_id": image_ids[image], "title": title, "x": .5, "y": .375, "zoom": 2,
                    "board_assignments": assignments,
                })
                assert result.status_code == 201, result.text
                return result.json()

            async def board(key):
                result = await client.get(f"/api/boards/{board_ids[key]}")
                assert result.status_code == 200, result.text
                return result.json()

            yield NS(
                client=client, sessions=sessions, caller=caller, users=user_ids,
                boards=board_ids, images=image_ids,
                programs=program_ids, groups=group_ids, root=tmp_path, engine=engine,
                create=create, board=board,
            )
        await outer.rollback()
    await engine.dispose()


@pytest.mark.parametrize("method,path,body", [
    ("POST", "/api/boards", {}), ("PATCH", "/api/boards/1", {}),
    ("DELETE", "/api/boards/1", None), ("PUT", "/api/boards/order", {}),
    ("PUT", "/api/boards/1/owners", {}), ("POST", "/api/boards/1/transfer", {}),
    ("POST", "/api/boards/1/markers", {}),
    ("PUT", "/api/boards/1/markers/order", {}), ("DELETE", "/api/boards/1/markers/1", None),
    ("POST", "/api/markers", {}), ("PATCH", "/api/markers/1", {}),
    ("DELETE", "/api/markers/1", None), ("PUT", "/api/markers/order", {}),
    ("PUT", "/api/markers/1/favourite", None),
    ("DELETE", "/api/markers/1/favourite", None),
    ("PUT", "/api/markers/1/owners", {}),
    ("PUT", "/api/images/1/markers/order", {}),
])
async def test_disabled_write_dependencies_precede_parsing(monkeypatch, method, path, body):
    monkeypatch.setattr(settings, "markers_enabled", False)
    app = FastAPI()
    app.include_router(boards.router, prefix="/api")
    app.include_router(markers.router, prefix="/api")
    app.include_router(images_router.router, prefix="/api")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        result = await client.request(method, path, json=body)
    assert result.status_code == 404


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_own_board_and_marker_crud_occ(world, role):
    world.caller["role"] = role
    created = await world.client.post("/api/boards", json={"name": "  New board  "})
    assert created.status_code == 201, created.text
    board = created.json()
    assert board["name"] == "New board" and board["version"] == 1
    path = f"/api/boards/{board['id']}"
    result = await world.client.patch(path, json={"name": "Missing token"})
    assert result.status_code == 428
    result = await world.client.patch(path, json={"name": "Bad token"}, headers={"If-Match": "bad"})
    assert result.status_code == 400
    changed = await world.client.patch(path, json={"name": "Renamed"}, headers={"If-Match": '"1"'})
    assert changed.status_code == 200, changed.text
    assert changed.json()["version"] == 2
    stale = await world.client.patch(path, json={"version": 1, "description": "stale"})
    assert stale.status_code == 409 and stale.json()["detail"]["version"] == 2
    result = await world.client.delete(path)
    assert result.status_code == 428
    result = await world.client.delete(path, headers={"If-Match": "1"})
    assert result.status_code == 409
    result = await world.client.delete(path, headers={"If-Match": "2"})
    assert result.status_code == 204
    item = await world.create()
    path = f"/api/markers/{item['id']}"
    result = await world.client.patch(path, json={"title": "missing"})
    assert result.status_code == 428
    changed = await world.client.patch(path, json={"version": 1, "title": "Edited", "favourite": True})
    assert changed.status_code == 200, changed.text
    assert changed.json()["version"] == 2 and changed.json()["favourite"]
    stale = await world.client.patch(path, json={"version": 1, "title": "stale"})
    assert stale.status_code == 409 and stale.json()["detail"]["title"] == "Edited"
    result = await world.client.delete(path)
    assert result.status_code == 428
    result = await world.client.delete(path, headers={"If-Match": "1"})
    assert result.status_code == 409
    result = await world.client.delete(path, headers={"If-Match": "2"})
    assert result.status_code == 204


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_non_owner_write_authority(world, role):
    world.caller["role"] = "other"
    item = await world.create()
    world.caller["role"] = role
    expected = 200 if role == "admin" else 403
    result = await world.client.patch(f"/api/boards/{world.boards['other']}", json={"version": 2, "name": "Changed"})
    assert result.status_code == expected, result.text
    result = await world.client.patch(f"/api/markers/{item['id']}", json={"version": 1, "title": "Changed"})
    assert result.status_code == expected, result.text
    if role != "admin":
        result = await world.client.delete(f"/api/markers/{item['id']}", headers={"If-Match": "1"})
        assert result.status_code == 403
    if role == "student":
        result = await world.client.patch(f"/api/boards/{world.boards['private']}", json={"version": 1, "name": "Probe"})
        assert result.status_code == 404


async def test_board_cover_marker_pin(world):
    """PATCH cover_marker_id pins a member marker; non-members 422."""
    await world.create(title="First")
    second = await world.create(title="Second")
    path = f"/api/boards/{world.boards[world.caller['role']]}"
    board = await world.board(world.caller["role"])
    assert board["cover_marker_id"] is None and board["cover_blank"] is False
    pinned = await world.client.patch(
        path, json={"version": board["version"], "cover_marker_id": second["id"]},
    )
    assert pinned.status_code == 200, pinned.text
    assert pinned.json()["cover_marker_id"] == second["id"]
    # A marker that is not a member of the board is rejected.
    non_member = await world.create(assignments=[{"board_id": world.boards["shared"]}])
    rejected = await world.client.patch(
        path, json={"version": pinned.json()["version"], "cover_marker_id": non_member["id"]},
    )
    assert rejected.status_code == 422, rejected.text
    # The blank tile clears the pin.
    blank = await world.client.patch(
        path, json={"version": pinned.json()["version"], "cover_blank": True},
    )
    assert blank.status_code == 200, blank.text
    assert blank.json()["cover_blank"] is True and blank.json()["cover_marker_id"] is None
    assert blank.json()["cover_thumb"] is None
    # Clearing the pin restores the first-member fallback.
    cleared = await world.client.patch(
        path, json={"version": blank.json()["version"], "cover_blank": False},
    )
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()["cover_blank"] is False
    summary = await world.client.get("/api/boards")
    row = next(row for row in summary.json() if row["id"] == board["id"])
    assert row["cover_marker_id"] is None and row["cover_blank"] is False


async def test_ownership_checks_precede_target_validation(world):
    for key, expected in [("private", 404), ("other", 403), ("student", 403)]:
        result = await world.client.put(
            f"/api/boards/{world.boards[key]}/owners",
            json={"version": 1, "user_ids": [2147483647]},
        )
        assert result.status_code == expected, result.text
    world.caller["role"] = "other"
    item = await world.create()
    world.caller["role"] = "student"
    result = await world.client.put(
        f"/api/markers/{item['id']}/owners",
        json={"version": 1, "user_ids": [2147483647]},
    )
    assert result.status_code == 403
    result = await world.client.put(
        "/api/markers/2147483647/owners",
        json={"version": 1, "user_ids": [2147483647]},
    )
    assert result.status_code == 404


async def test_reorder_checks_version_before_membership_validation(world):
    before = await world.board("student")
    path = f"/api/boards/{before['id']}"
    resource = "markers"
    order = {"items": []}
    await world.create()
    current = await world.board("student")
    result = await world.client.put(
        f"{path}/{resource}/order", json={**order, "version": before["version"]},
    )
    assert result.status_code == 409, result.text
    assert result.json()["detail"]["version"] == current["version"]
    assert len(result.json()["detail"][resource]) == len(current[resource])
    result = await world.client.put(
        f"{path}/{resource}/order", json={**order, "version": current["version"]},
    )
    assert result.status_code == 422
    after = await world.board("student")
    assert after["version"] == current["version"]


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_creation_image_visibility(world, role):
    world.caller["role"] = role
    for key in ("inactive", "hidden"):
        result = await world.client.post("/api/markers", json={
            "image_id": world.images[key], "title": "Point", "x": .5, "y": .375, "zoom": 2,
            "board_assignments": [{"board_id": world.boards[role]}],
        })
        assert result.status_code == (404 if role == "student" else 201), result.text


async def test_geometry_writes_lock_image_before_boards_and_markers(world):
    statements = []

    def capture(_connection, _cursor, statement, _parameters, _context, _executemany):
        statements.append(" ".join(statement.split()))

    event.listen(world.engine.sync_engine, "before_cursor_execute", capture)
    try:
        item = await world.create()
        image_lock = next(i for i, sql in enumerate(statements) if "FROM images" in sql and "FOR SHARE" in sql)
        board_lock = next(i for i, sql in enumerate(statements) if "FROM boards" in sql and "FOR UPDATE" in sql)
        insert = next(i for i, sql in enumerate(statements) if sql.startswith("INSERT INTO markers "))
        assert image_lock < board_lock < insert
        statements.clear()
        result = await world.client.patch(
            f"/api/markers/{item['id']}", json={"version": 1, "zoom": 3},
        )
        assert result.status_code == 200, result.text
        image_lock = next(i for i, sql in enumerate(statements) if "FROM images" in sql and "FOR SHARE" in sql)
        board_lock = next(i for i, sql in enumerate(statements) if "FROM boards" in sql and "FOR UPDATE" in sql)
        item_lock = next(i for i, sql in enumerate(statements) if "FROM markers" in sql and "FOR UPDATE" in sql)
        assert image_lock < board_lock < item_lock
    finally:
        event.remove(world.engine.sync_engine, "before_cursor_execute", capture)


async def test_assignment_validation_last_board_and_preservation(world):
    base = {"image_id": world.images["visible"], "title": "Point", "x": .5, "y": .375, "zoom": 2}
    result = await world.client.post("/api/markers", json=base)
    assert result.status_code == 422
    result = await world.client.post("/api/markers", json={**base, "board_assignments": []})
    assert result.status_code == 422
    for assignment, status in [
        ({"board_id": world.boards["other"]}, 403),
        ({"board_id": world.boards["private"]}, 404),
    ]:
        result = await world.client.post("/api/markers", json={**base, "board_assignments": [assignment]})
        assert result.status_code == status, result.text
    item = await world.create()
    path = f"/api/markers/{item['id']}"
    result = await world.client.patch(path, json={"version": 1, "board_assignments": []})
    assert result.status_code == 422
    board = await world.board("student")
    result = await world.client.delete(f"/api/boards/{board['id']}/markers/{item['id']}", headers={"If-Match": str(board["version"])})
    assert result.status_code == 422
    world.caller["role"] = "admin"
    result = await world.client.patch(path, json={"version": 1, "board_assignments": [
        {"board_id": world.boards["student"]},
        {"board_id": world.boards["private"], "sort_order": 77},
    ]})
    assert result.status_code == 200, result.text
    world.caller["role"] = "student"
    result = await world.client.patch(path, json={"version": 2, "board_assignments": [{"board_id": world.boards["student"]}]})
    assert result.status_code == 200, result.text
    assert result.json()["board_ids"] == [world.boards["student"]]
    result = await world.client.patch(path, json={"version": 3, "board_assignments": []})
    assert result.status_code == 200 and result.json()["board_ids"] == []
    async with world.sessions() as db:
        links = (await db.execute(select(BoardMarker).where(BoardMarker.marker_id == item["id"]))).scalars().all()
        assert [(link.board_id, link.sort_order) for link in links] == [
            (world.boards["private"], 77),
        ]


async def test_flag_on_private_board_and_marker_write_surfaces_are_404(
    world, monkeypatch,
):
    """Epic #1975 §5/§7: with ``ACCESS_LEVELS_ENABLED`` another owner's
    Private Board — and a Marker reachable only through it — is 404 on
    every write surface too, admins included (never 403)."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    world.caller["role"] = "other"
    item = await world.create(
        assignments=[{"board_id": world.boards["private"]}],
    )
    world.caller["role"] = "admin"
    board_id = world.boards["private"]
    base = f"/api/boards/{board_id}"
    for method, url, kwargs in [
        ("PATCH", base, {"json": {"version": 1, "name": "x"}}),
        ("DELETE", base, {"headers": {"If-Match": "1"}}),
        ("PUT", "/api/boards/order", {"json": {"items": [{"board_id": board_id, "version": 1}]}}),
        ("PUT", f"{base}/owners", {"json": {"version": 1, "user_ids": [world.users["admin"]]}}),
        ("POST", f"{base}/transfer", {"json": {"program_id": world.programs[0], "version": 1}}),
        ("PUT", f"{base}/markers/order", {"json": {"version": 1, "items": []}}),
        ("DELETE", f"{base}/markers/{item['id']}", {"headers": {"If-Match": "1"}}),
    ]:
        result = await world.client.request(method, url, **kwargs)
        assert result.status_code == 404, (method, url, result.status_code, result.text)
    path = f"/api/markers/{item['id']}"
    for method, url, kwargs in [
        ("PATCH", path, {"json": {"version": 1, "title": "x"}}),
        ("DELETE", path, {"headers": {"If-Match": "1"}}),
        ("PUT", "/api/markers/order", {"json": {"items": [{"marker_id": item["id"], "version": 1}]}}),
        ("PUT", f"{path}/owners", {"json": {"version": 1, "user_ids": [world.users["other"]]}}),
    ]:
        result = await world.client.request(method, url, **kwargs)
        assert result.status_code == 404, (method, url, result.status_code, result.text)


async def test_image_marker_order(world):
    """``PUT /api/images/{id}/markers/order`` sets the per-image drawer
    order (``image_sort_order``) without touching the shared
    ``sort_order`` or Board member order (#2040)."""
    image_id = world.images["visible"]
    path = f"/api/images/{image_id}/markers/order"
    first = await world.create(title="First")
    second = await world.create(title="Second")
    board = await world.board("student")
    result = await world.client.put(path, json={"items": [
        {"marker_id": second["id"], "version": second["version"]},
        {"marker_id": first["id"], "version": first["version"]},
    ]})
    assert result.status_code == 200, result.text
    assert [row["id"] for row in result.json()] == [second["id"], first["id"]]
    drawer = await world.client.get(f"/api/images/{image_id}/markers")
    assert drawer.status_code == 200, drawer.text
    # Fresh Markers take their id as the drawer position — the reorder
    # permutes exactly those values.
    assert [(row["id"], row["image_sort_order"]) for row in drawer.json()] == [
        (second["id"], first["id"]), (first["id"], second["id"]),
    ]
    # The shared overview order and the Board member order stay put.
    assert [row["sort_order"] for row in drawer.json()] == [0, 0]
    after = await world.board("student")
    assert [row["id"] for row in after["markers"]] == [row["id"] for row in board["markers"]]


async def test_image_marker_order_scope_and_authz(world):
    image_id = world.images["visible"]
    path = f"/api/images/{image_id}/markers/order"
    world.caller["role"] = "admin"
    foreign = await world.create(image="inactive")
    item = await world.create()
    # A Marker belonging to another Image is a 422, not a 404.
    result = await world.client.put(path, json={
        "items": [{"marker_id": foreign["id"], "version": foreign["version"]}],
    })
    assert result.status_code == 422
    # A stale Marker version trips the OCC check; a non-editable Marker 403s.
    result = await world.client.put(
        path, json={"items": [{"marker_id": item["id"], "version": item["version"] + 1}]},
    )
    assert result.status_code == 409
    world.caller["role"] = "other"
    other = await world.create()
    world.caller["role"] = "student"
    result = await world.client.put(path, json={
        "items": [{"marker_id": other["id"], "version": other["version"]}],
    })
    assert result.status_code == 403
    # An Image the caller cannot see reports 404.
    result = await world.client.put(
        f"/api/images/{world.images['hidden']}/markers/order", json={"items": []},
    )
    assert result.status_code == 404


async def test_image_marker_order_preserves_unseen(world, monkeypatch):
    """A reorder (or its Undo) that submits only the caller-visible Markers
    must not renumber Markers the caller cannot see: the submitted sequence
    fills the slots its members held, so omitted rows keep their relative
    order and a replay restores the exact stored values."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    image_id = world.images["visible"]
    path = f"/api/images/{image_id}/markers/order"
    world.caller["role"] = "other"
    a = await world.create(
        title="A", assignments=[{"board_id": world.boards["shared"]}],
    )
    b = await world.create(
        title="B", assignments=[{"board_id": world.boards["shared"]}],
    )
    c = await world.create(
        title="C", assignments=[{"board_id": world.boards["private"]}],
    )
    # The owner orders their Markers C, A, B.
    result = await world.client.put(path, json={"items": [
        {"marker_id": c["id"], "version": c["version"]},
        {"marker_id": a["id"], "version": a["version"]},
        {"marker_id": b["id"], "version": b["version"]},
    ]})
    assert result.status_code == 200, result.text
    versions = {row["id"]: row["version"] for row in result.json()}
    stored = {row["id"]: row["image_sort_order"] for row in result.json()}
    # An admin sees A and B through the shared public Board but cannot see
    # C on the private Board — the drag payload omits it entirely.
    world.caller["role"] = "admin"
    result = await world.client.put(path, json={"items": [
        {"marker_id": b["id"], "version": versions[b["id"]]},
        {"marker_id": a["id"], "version": versions[a["id"]]},
    ]})
    assert result.status_code == 200, result.text
    versions = {row["id"]: row["version"] for row in result.json()}
    # In the owner's drawer C still leads; only A and B traded places.
    world.caller["role"] = "other"
    drawer = await world.client.get(f"/api/images/{image_id}/markers")
    assert [row["id"] for row in drawer.json()] == [c["id"], b["id"], a["id"]]
    # Undo restores the exact stored order, not just A and B's relative one.
    world.caller["role"] = "admin"
    result = await world.client.put(path, json={"items": [
        {"marker_id": a["id"], "version": versions[a["id"]]},
        {"marker_id": b["id"], "version": versions[b["id"]]},
    ]})
    assert result.status_code == 200, result.text
    world.caller["role"] = "other"
    drawer = await world.client.get(f"/api/images/{image_id}/markers")
    assert [row["id"] for row in drawer.json()] == [c["id"], a["id"], b["id"]]
    assert [row["image_sort_order"] for row in drawer.json()] == [
        stored[c["id"]], stored[a["id"]], stored[b["id"]],
    ]


async def test_image_marker_order_keeps_untouched_slots(world):
    """Regression: two contributors' Markers hold unique per-image
    positions, so a subset reorder moves only the submitted rows in every
    viewer's drawer — the untouched Marker keeps position, version and
    ``updated_at`` — and Undo restores the exact stored positions."""
    image_id = world.images["visible"]
    path = f"/api/images/{image_id}/markers/order"
    # Alice (``other``) and Bob (``student``) co-own ``shared``; their
    # Markers all land in the same source tier for a third viewer.
    world.caller["role"] = "other"
    a = await world.create(
        title="A", assignments=[{"board_id": world.boards["shared"]}],
    )
    b = await world.create(
        title="B", assignments=[{"board_id": world.boards["shared"]}],
    )
    world.caller["role"] = "student"
    c = await world.create(
        title="C", assignments=[{"board_id": world.boards["shared"]}],
    )
    world.caller["role"] = "admin"
    before = await world.client.get(f"/api/images/{image_id}/markers")
    assert [row["id"] for row in before.json()] == [a["id"], b["id"], c["id"]]
    untouched = {row["id"]: row for row in before.json()}[c["id"]]
    # Alice drags B above A — the payload omits Bob's C entirely.
    world.caller["role"] = "other"
    result = await world.client.put(path, json={"items": [
        {"marker_id": b["id"], "version": b["version"]},
        {"marker_id": a["id"], "version": a["version"]},
    ]})
    assert result.status_code == 200, result.text
    versions = {row["id"]: row["version"] for row in result.json()}
    world.caller["role"] = "admin"
    drawer = await world.client.get(f"/api/images/{image_id}/markers")
    assert [row["id"] for row in drawer.json()] == [b["id"], a["id"], c["id"]]
    # C was never written — same position, version and updated_at.
    row = {row["id"]: row for row in drawer.json()}[c["id"]]
    assert (
        row["image_sort_order"], row["version"], row["updated_at"],
    ) == (
        untouched["image_sort_order"], untouched["version"], untouched["updated_at"],
    )
    # Undo restores the exact stored positions, not just A/B's order.
    world.caller["role"] = "other"
    result = await world.client.put(path, json={"items": [
        {"marker_id": a["id"], "version": versions[a["id"]]},
        {"marker_id": b["id"], "version": versions[b["id"]]},
    ]})
    assert result.status_code == 200, result.text
    world.caller["role"] = "admin"
    drawer = await world.client.get(f"/api/images/{image_id}/markers")
    assert [row["id"] for row in drawer.json()] == [a["id"], b["id"], c["id"]]
    assert [row["image_sort_order"] for row in drawer.json()] == [
        row["image_sort_order"] for row in before.json()
    ]


async def test_image_marker_order_repairs_ties(world):
    """A Marker created by a pre-0053 replica during a rolling upgrade
    lands on the column default and can tie with other positions; the
    next reorder repairs the submitted footprint by minting around the
    tied cluster — omitted rows are never written and keep their display
    slots between the reordered ones — instead of reporting a no-op
    success."""
    image_id = world.images["visible"]
    path = f"/api/images/{image_id}/markers/order"
    world.caller["role"] = "other"
    a = await world.create(
        title="A", assignments=[{"board_id": world.boards["shared"]}],
    )
    b = await world.create(
        title="B", assignments=[{"board_id": world.boards["shared"]}],
    )
    world.caller["role"] = "student"
    c = await world.create(
        title="C", assignments=[{"board_id": world.boards["shared"]}],
    )
    # Simulate the pre-0053 replica's inserts: all three tie on the
    # default, so the drawer shows them id-ordered — A, C, B.
    async with world.sessions() as db:
        for marker_id in (a["id"], b["id"], c["id"]):
            (await db.get(Marker, marker_id)).image_sort_order = 0
        await db.commit()
    # Alice drags B above A — the tie is repaired around the cluster:
    # B mints below it, A above it, and the omitted C keeps its slot.
    world.caller["role"] = "other"
    result = await world.client.put(path, json={"items": [
        {"marker_id": b["id"], "version": b["version"]},
        {"marker_id": a["id"], "version": a["version"]},
    ]})
    assert result.status_code == 200, result.text
    world.caller["role"] = "admin"
    drawer = await world.client.get(f"/api/images/{image_id}/markers")
    assert [row["id"] for row in drawer.json()] == [b["id"], c["id"], a["id"]]
    assert [row["image_sort_order"] for row in drawer.json()] == [-1, 0, 1]
    # An Undo replay of the prior sequence restores A, C, B exactly.
    result = await world.client.put(path, json={"items": [
        {"marker_id": a["id"], "version": a["version"] + 1},
        {"marker_id": b["id"], "version": b["version"] + 1},
    ]})
    assert result.status_code == 200, result.text
    drawer = await world.client.get(f"/api/images/{image_id}/markers")
    assert [row["id"] for row in drawer.json()] == [a["id"], c["id"], b["id"]]
    assert [row["image_sort_order"] for row in drawer.json()] == [-1, 0, 1]


async def test_flag_on_invisible_board_links_are_retained(world, monkeypatch):
    """Epic #1975 §7: a link to a Board the caller cannot *see* is
    retained like an uneditable one — an admin and a co-owner each save
    a Marker that is also on another owner's Private Board without
    dropping that membership, and invisible links count toward the
    at-least-one-Board rule."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    world.caller["role"] = "other"
    item = await world.create(assignments=[
        {"board_id": world.boards["private"]},
        {"board_id": world.boards["shared"]},
    ])
    path = f"/api/markers/{item['id']}"
    # The admin sees and edits the Marker through ``shared``; the private
    # Board's link is invisible to them — naming it is 404, not 403.
    world.caller["role"] = "admin"
    detail = await world.client.get(path)
    assert detail.status_code == 200
    assert detail.json()["board_ids"] == [world.boards["shared"]]
    probe = await world.client.patch(path, json={
        "version": detail.json()["version"],
        "board_assignments": [{"board_id": world.boards["private"]}],
    })
    assert probe.status_code == 404
    saved = await world.client.patch(path, json={
        "version": detail.json()["version"],
        "board_assignments": [{"board_id": world.boards["shared"]}],
    })
    assert saved.status_code == 200, saved.text
    assert saved.json()["board_ids"] == [world.boards["shared"]]
    # An empty assignment list is allowed while an invisible link keeps
    # the Marker on ≥1 Board — the survivor is the private membership.
    saved = await world.client.patch(path, json={
        "version": saved.json()["version"], "board_assignments": [],
    })
    assert saved.status_code == 200, saved.text
    assert saved.json()["board_ids"] == []
    async with world.sessions() as db:
        links = (await db.execute(
            select(BoardMarker).where(BoardMarker.marker_id == item["id"])
        )).scalars().all()
        assert [link.board_id for link in links] == [world.boards["private"]]
    # A marker co-owner who cannot see the private Board gets the same
    # retention on their own save.
    world.caller["role"] = "other"
    detail = await world.client.get(path)
    assert detail.status_code == 200, detail.text
    owners = await world.client.put(f"{path}/owners", json={
        "version": detail.json()["version"],
        "user_ids": [world.users["other"], world.users["student"]],
    })
    assert owners.status_code == 200, owners.text
    world.caller["role"] = "student"
    detail = await world.client.get(path)
    assert detail.status_code == 200
    # The Marker is only on the invisible private Board now — the
    # co-owner sees it through ownership with an empty board_ids.
    assert detail.json()["board_ids"] == []
    saved = await world.client.patch(path, json={
        "version": detail.json()["version"],
        "board_assignments": [{"board_id": world.boards["shared"]}],
    })
    assert saved.status_code == 200, saved.text
    async with world.sessions() as db:
        links = (await db.execute(
            select(BoardMarker).where(BoardMarker.marker_id == item["id"])
        )).scalars().all()
        assert sorted(link.board_id for link in links) == sorted(
            [world.boards["private"], world.boards["shared"]]
        )


async def test_board_editor_can_reorder_and_remove_others_items(world):
    item = await world.create(assignments=[{"board_id": world.boards["student"]}])
    world.caller["role"] = "admin"
    result = await world.client.patch(f"/api/markers/{item['id']}", json={"version": 1, "board_assignments": [
        {"board_id": world.boards["student"]},
        {"board_id": world.boards["instructor"]},
    ]})
    assert result.status_code == 200, result.text
    world.caller["role"] = "instructor"
    board = await world.board("instructor")
    path = f"/api/boards/{board['id']}"
    result = await world.client.put(f"{path}/markers/order", json={
        "version": board["version"], "items": [{"marker_id": item["id"]}],
    })
    assert result.status_code == 200, result.text
    board = result.json()
    result = await world.client.delete(f"{path}/markers/{item['id']}", headers={"If-Match": str(board["version"])})
    assert result.status_code == 200 and result.json()["markers"] == []
    async with world.sessions() as db:
        assert await db.get(Marker, item["id"]) is not None


async def test_reorders_and_ownership_validation(world):
    item = await world.create()
    second = await world.create(title="Second")
    result = await world.client.put("/api/markers/order", json={"items": [
        {"marker_id": second["id"], "version": 1}, {"marker_id": item["id"], "version": 1},
    ]})
    assert result.status_code == 200, result.text
    assert [(r["id"], r["sort_order"], r["version"]) for r in result.json()] == [(second["id"], 0, 2), (item["id"], 1, 2)]
    result = await world.client.put("/api/markers/order", json={"items": [{"marker_id": item["id"]}]})
    assert result.status_code == 428
    result = await world.client.put("/api/boards/order", json={"items": [{"board_id": world.boards["student"], "version": 3}]})
    assert result.status_code == 200, result.text
    result = await world.client.put(f"/api/markers/{item['id']}/owners", json={"version": 2, "user_ids": []})
    assert result.status_code == 422
    for uid in (world.users["inactive"], 2147483647):
        result = await world.client.put(f"/api/markers/{item['id']}/owners", json={"version": 2, "user_ids": [uid]})
        assert result.status_code == 422
    result = await world.client.put(f"/api/markers/{item['id']}/owners", json={"version": 2, "user_ids": [world.users["student"], world.users["other"]]})
    assert result.status_code == 200 and len(result.json()["owners"]) == 2
    result = await world.client.put(f"/api/markers/{item['id']}/owners", json={"version": 2, "user_ids": [world.users["student"]]})
    assert result.status_code == 409
    result = await world.client.patch(f"/api/boards/{world.boards['shared']}", json={"version": 1, "visibility": "private"})
    assert result.status_code == 403
    result = await world.client.patch(f"/api/boards/{world.boards['shared']}", json={"version": 1, "name": "Edited co-owned"})
    assert result.status_code == 200
    result = await world.client.delete(f"/api/boards/{world.boards['shared']}", headers={"If-Match": "2"})
    assert result.status_code == 403


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_restricted_attach_and_board_transfer_rules(world, role):
    world.caller["role"] = role
    body = {"name": "Restricted", "visibility": "restricted", "program_ids": [world.programs[0]], "group_ids": [world.groups[0]]}
    result = await world.client.post("/api/boards", json=body)
    if role in ("staff", "student"):
        assert result.status_code == 403
        return
    assert result.status_code == 201, result.text
    board = result.json()
    result = await world.client.patch(f"/api/boards/{board['id']}", json={"version": 1, "program_ids": [world.programs[1]]})
    assert result.status_code == (200 if role == "admin" else 403)
    result = await world.client.post("/api/boards", json={**body, "group_ids": [world.groups[1]]})
    assert result.status_code == (201 if role == "admin" else 403)
    own = await world.board(role)
    path = f"/api/boards/{own['id']}"
    result = await world.client.put(f"{path}/owners", json={"version": 1, "user_ids": []})
    assert result.status_code == 422
    result = await world.client.post(f"{path}/transfer", json={"version": 1, "program_id": world.programs[0]})
    assert result.status_code == 200, result.text
    assert result.json()["owner_program_id"] == world.programs[0] and len(result.json()["owners"]) == 1
    assert result.json()["owners"][0]["program_id"] == world.programs[0]
    result = await world.client.post(f"{path}/transfer", json={"version": 2, "program_id": None})
    assert result.status_code == 422
    result = await world.client.put(f"{path}/owners", json={"version": 2, "user_ids": [world.users["student"]]})
    assert result.status_code == 200, result.text
    result = await world.client.post(f"{path}/transfer", json={"version": 3, "program_id": None})
    assert result.status_code == 200 and result.json()["owner_program_id"] is None


@pytest.mark.parametrize("kind,cap", [("board", 10), ("marker", 200)])
async def test_student_caps_include_coownership_and_owner_additions(world, kind, cap):
    async with world.sessions() as db:
        student = await db.get(User, world.users["student"])
        if kind == "board":
            count = await db.scalar(select(func.count()).select_from(Board).where(Board.owners.any(User.id == student.id)))
            db.add_all([Board(name=f"Quota {i}", owners=[student]) for i in range(cap - count)])
        else:
            items = [Marker(title=f"Quota {i}", image_id=world.images["visible"], owners=[student], x=0, y=0, zoom=1) for i in range(cap)]
            db.add_all(items)
            await db.flush()
            db.add_all([BoardMarker(board_id=world.boards["student"], marker_id=item.id) for item in items])
        await db.commit()
    if kind == "board":
        result = await world.client.post("/api/boards", json={"name": "Over cap"})
    else:
        result = await world.client.post("/api/markers", json={"image_id": world.images["visible"], "title": "Over cap", "x": 0, "y": 0, "zoom": 1, "board_assignments": [{"board_id": world.boards["student"]}]})
    assert result.status_code == 422
    world.caller["role"] = "admin"
    if kind == "board":
        result = await world.client.put(f"/api/boards/{world.boards['admin']}/owners", json={"version": 1, "user_ids": [world.users["student"]]})
    else:
        item = await world.create()
        result = await world.client.put(f"/api/markers/{item['id']}/owners", json={"version": 1, "user_ids": [world.users["student"]]})
    assert result.status_code == 422


def make_pyramid(world):
    root = world.root / "42"
    root.mkdir()
    pyvips.Image.black(640, 480).new_from_image([200, 150, 100]).dzsave(
        str(root / "image"), tile_size=126, overlap=1, suffix=".png",
    )
    return root


async def test_thumbnail_generation_regeneration_fallback_and_delete(world, monkeypatch):
    root = make_pyramid(world)
    original = board_writes.generate_marker_thumbnail
    threads = []

    def generate(*args):
        threads.append(threading.get_ident())
        return original(*args)

    monkeypatch.setattr(board_writes, "generate_marker_thumbnail", generate)
    item = await world.create()
    path = root / "markers" / f"{item['id']}.jpg"
    assert path.exists() and "/markers/" in item["thumb"]
    assert threads and threads[0] != threading.get_ident()
    result = await world.client.patch(f"/api/markers/{item['id']}", json={"version": 1, "title": "No geometry change"})
    assert result.status_code == 200 and len(threads) == 1
    result = await world.client.patch(f"/api/markers/{item['id']}", json={"version": 2, "x": .6})
    assert result.status_code == 200 and len(threads) == 2 and path.exists()

    def broken(*args):
        raise RuntimeError("thumbnail failed")

    monkeypatch.setattr(board_writes, "generate_marker_thumbnail", broken)
    result = await world.client.patch(f"/api/markers/{item['id']}", json={"version": 3, "rotation": 90})
    assert result.status_code == 200, result.text
    assert "thumbnail.jpeg" in result.json()["thumb"] and not path.exists()
    item2 = await world.create(title="Failure on create")
    assert "thumbnail.jpeg" in item2["thumb"]
    monkeypatch.setattr(board_writes, "generate_marker_thumbnail", original)
    item3 = await world.create()
    path3 = root / "markers" / f"{item3['id']}.jpg"
    assert path3.exists()
    result = await world.client.delete(f"/api/markers/{item3['id']}", headers={"If-Match": "1"})
    assert result.status_code == 204 and not path3.exists()


async def test_board_delete_orphan_cleanup_preserves_other_boards_and_files(world):
    root = make_pyramid(world)
    orphan = await world.create()
    shared = await world.create(assignments=[{"board_id": world.boards["student"]}, {"board_id": world.boards["shared"]}])
    board = await world.board("student")
    result = await world.client.delete(f"/api/boards/{board['id']}", headers={"If-Match": str(board["version"])})
    assert result.status_code == 204, result.text
    async with world.sessions() as db:
        assert await db.get(Marker, orphan["id"]) is None
        assert await db.get(Marker, shared["id"]) is not None
        assert (await db.execute(select(BoardMarker.board_id).where(BoardMarker.marker_id == shared["id"]))).scalars().all() == [world.boards["shared"]]
    assert not (root / "markers" / f"{orphan['id']}.jpg").exists()
    assert (root / "markers" / f"{shared['id']}.jpg").exists()


async def test_marker_delete_and_assignment_changes_invalidate_every_affected_board(world):
    assignment = [{"board_id": world.boards["student"]}, {"board_id": world.boards["shared"]}]
    item = await world.create(assignments=assignment)
    before_student, before_shared = await world.board("student"), await world.board("shared")
    result = await world.client.patch(f"/api/markers/{item['id']}", json={
        "version": 1, "board_assignments": [{"board_id": world.boards["shared"]}],
    })
    assert result.status_code == 200, result.text
    after_student, after_shared = await world.board("student"), await world.board("shared")
    assert after_student["version"] == before_student["version"] + 1
    assert after_shared["version"] == before_shared["version"] + 1
    result = await world.client.delete(f"/api/markers/{item['id']}", headers={"If-Match": "2"})
    assert result.status_code == 204, result.text
    final = await world.board("shared")
    assert final["version"] == after_shared["version"] + 1
    result = await world.client.patch(f"/api/boards/{final['id']}", json={"version": after_shared["version"], "name": "Stale"})
    assert result.status_code == 409 and result.json()["detail"]["version"] == final["version"]
    final_student = await world.board("student")
    assert final_student["version"] == after_student["version"]


@pytest.mark.parametrize("bulk", [False, True])
async def test_image_delete_invalidates_linked_boards(world, bulk):
    world.caller["role"] = "admin"
    await world.create()
    before = await world.board("admin")
    statements = []

    def capture(_connection, _cursor, statement, _parameters, _context, _executemany):
        statements.append(" ".join(statement.split()))

    event.listen(world.engine.sync_engine, "before_cursor_execute", capture)
    try:
        if bulk:
            result = await world.client.request("DELETE", "/api/images/bulk", json={"image_ids": [world.images["visible"]]})
        else:
            result = await world.client.delete(f"/api/images/{world.images['visible']}")
    finally:
        event.remove(world.engine.sync_engine, "before_cursor_execute", capture)
    assert result.status_code == 204, result.text
    image_lock = next(i for i, sql in enumerate(statements) if "FROM images" in sql and "FOR UPDATE" in sql)
    board_update = next(i for i, sql in enumerate(statements) if "UPDATE boards SET" in sql)
    assert image_lock < board_update
    after = await world.board("admin")
    assert after["version"] == before["version"] + 1 and after["markers"] == []


@pytest.mark.parametrize("bulk", [False, True])
async def test_user_deletion_cleans_board_orphans_and_sole_owned_files(world, bulk):
    root = make_pyramid(world)
    world.caller["role"] = "admin"
    orphan = await world.create(assignments=[{"board_id": world.boards["other"]}])
    shared = await world.create(assignments=[{"board_id": world.boards["other"]}, {"board_id": world.boards["admin"]}])
    world.caller["role"] = "other"
    sole = await world.create(assignments=[{"board_id": world.boards["shared"]}])
    before = await world.board("shared")
    world.caller["role"] = "admin"
    if bulk:
        result = await world.client.request("DELETE", "/api/users/bulk", json={"user_ids": [world.users["other"]]})
    else:
        result = await world.client.delete(f"/api/users/{world.users['other']}")
    assert result.status_code == 204, result.text
    async with world.sessions() as db:
        assert await db.get(Marker, orphan["id"]) is None
        assert await db.get(Marker, sole["id"]) is None
        assert await db.get(Marker, shared["id"]) is not None
    for item in (orphan, sole):
        assert not (root / "markers" / f"{item['id']}.jpg").exists()
    assert (root / "markers" / f"{shared['id']}.jpg").exists()
    after = await world.board("shared")
    assert after["version"] == before["version"] + 1


async def test_commit_failure_preserves_rows_and_thumbnails(world, monkeypatch):
    root = make_pyramid(world)
    item = await world.create()
    monkeypatch.setattr(markers, "commit_write", AsyncMock(side_effect=RuntimeError("commit failed")))
    with pytest.raises(RuntimeError, match="commit failed"):
        await world.client.delete(f"/api/markers/{item['id']}", headers={"If-Match": "1"})
    assert (root / "markers" / f"{item['id']}.jpg").exists()
    async with world.sessions() as db:
        assert await db.get(Marker, item["id"]) is not None


async def test_replace_deletes_rows_links_and_old_files(world, monkeypatch):
    root = make_pyramid(world)
    item = await world.create()
    before = await world.board("student")
    async with world.sessions() as db:
        source = SourceImage(original_filename="new.tiff", stored_path="/unused", status="pending", file_size=1)
        db.add(source)
        await db.flush()
        source_id = source.id
        await db.commit()
    monkeypatch.setattr(processing, "async_session", world.sessions)
    monkeypatch.setattr(processing, "detect_pyramid_info", lambda _: None)
    monkeypatch.setattr(processing, "generate_tiles", lambda *args: ("image.dzi", "thumbnail.jpeg", 640, 480))
    monkeypatch.setattr(processing, "_flush_tracker_progress", AsyncMock())
    monkeypatch.setattr(processing, "_best_effort_source_checksum", AsyncMock(return_value=None))
    monkeypatch.setattr(processing, "image_ids_in_collections", AsyncMock(return_value=set()))
    monkeypatch.setattr(processing, "scan_after_processing", AsyncMock())
    statements = []

    def capture(_connection, _cursor, statement, _parameters, _context, _executemany):
        statements.append(" ".join(statement.split()))

    event.listen(world.engine.sync_engine, "before_cursor_execute", capture)
    try:
        await processing.process_replace_image(source_id, world.images["visible"])
    finally:
        event.remove(world.engine.sync_engine, "before_cursor_execute", capture)
    image_lock = next(i for i, sql in enumerate(statements) if "FROM images" in sql and "FOR UPDATE" in sql)
    delete = next(i for i, sql in enumerate(statements) if sql.startswith("DELETE FROM markers "))
    assert image_lock < delete
    async with world.sessions() as db:
        source = await db.get(SourceImage, source_id)
        assert source.status == "completed", source.error_message
        assert await db.get(Marker, item["id"]) is None
        assert await db.scalar(select(func.count()).select_from(BoardMarker).where(BoardMarker.marker_id == item["id"])) == 0
    assert not (root / "markers").exists()
    after = await world.board("student")
    assert after["version"] == before["version"] + 1
    result = await world.client.patch(
        f"/api/boards/{after['id']}", json={"version": before["version"], "name": "Stale"},
    )
    assert result.status_code == 409 and result.json()["detail"]["version"] == after["version"]


# ── access levels: role × level rules (epic #1975 / #1981) ──────────


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_board_create_level_by_role(world, role):
    """Every role may create private/public Boards; ``restricted`` and
    ``hidden`` are curator-only (epic #1975 §3)."""
    world.caller["role"] = role
    curator = role in ("admin", "instructor")
    for visibility in ("private", "public"):
        result = await world.client.post(
            "/api/boards",
            json={"name": f"{visibility} board", "visibility": visibility},
        )
        assert result.status_code == 201, result.text
        assert result.json()["visibility"] == visibility
    # Restricted without a target is a 422 for curators (§6), a 403 for
    # everyone else (they may not use the level at all).
    result = await world.client.post(
        "/api/boards", json={"name": "empty restricted", "visibility": "restricted"}
    )
    assert result.status_code == (422 if curator else 403), result.text
    if curator:
        result = await world.client.post(
            "/api/boards",
            json={
                "name": "scoped restricted", "visibility": "restricted",
                "program_ids": [world.programs[0]],
            },
        )
        assert result.status_code == 201, result.text
    # ``hidden`` is curatorial — supplying it at all needs hide authority.
    result = await world.client.post(
        "/api/boards",
        json={"name": "hidden", "visibility": "public", "hidden": True},
    )
    assert result.status_code == (201 if curator else 403), result.text
    if curator:
        assert result.json()["hidden"] is True
        assert result.json()["access_level"] == "hidden"


async def test_board_create_private_hidden_is_422(world):
    """Epic #1975 §4: a Private Board is never hidden."""
    world.caller["role"] = "admin"
    result = await world.client.post(
        "/api/boards",
        json={"name": "bad", "visibility": "private", "hidden": True},
    )
    assert result.status_code == 422, result.text


async def test_board_patch_hidden_carve_out_and_level_lock(world):
    """A hidden-only PATCH needs hide authority (the carve-out), and a
    curator's hide locks scope fields for callers without it (§4)."""
    # The student owns a public Board.
    world.caller["role"] = "student"
    board = await world.board("student")
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={"version": board["version"], "hidden": True},
    )
    assert result.status_code == 403, result.text
    # A curator's hidden-only PATCH hides it — no owner-edit needed.
    world.caller["role"] = "instructor"
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={"version": board["version"], "hidden": True},
    )
    assert result.status_code == 200, result.text
    assert result.json()["hidden"] is True
    assert result.json()["access_level"] == "hidden"
    # The owner keeps access and can still edit content…
    world.caller["role"] = "student"
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={"version": result.json()["version"], "name": "content edit"},
    )
    assert result.status_code == 200, result.text
    version = result.json()["version"]
    # …but not touch the level while it stays hidden (§4 lock).
    for body in ({"visibility": "private"}, {"program_ids": world.programs}):
        result = await world.client.patch(
            f"/api/boards/{board['id']}",
            json={"version": version, **body},
        )
        assert result.status_code == 403, result.text
    # A curator's unhide releases the lock.
    world.caller["role"] = "instructor"
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={"version": version, "hidden": False},
    )
    assert result.status_code == 200, result.text
    assert result.json()["hidden"] is False


async def test_board_patch_private_needs_audience_to_hide(world):
    """Hiding a private Board must name the audience the hide keeps (§4)."""
    world.caller["role"] = "other"
    board = await world.board("private")
    # The owner may not hide at all — hide is curatorial.
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={"version": board["version"], "hidden": True},
    )
    assert result.status_code == 403, result.text
    world.caller["role"] = "admin"
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={"version": board["version"], "hidden": True},
    )
    assert result.status_code == 422, result.text
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={
            "version": board["version"], "hidden": True,
            "visibility": "public",
        },
    )
    assert result.status_code == 200, result.text
    assert result.json()["hidden"] is True
    assert result.json()["access_level"] == "hidden"


async def test_board_patch_restricted_needs_target(world):
    """§6: a scope write that leaves both dimensions empty is rejected."""
    world.caller["role"] = "admin"
    board = await world.board("admin")
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={"version": board["version"], "visibility": "restricted"},
    )
    assert result.status_code == 422, result.text
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={
            "version": board["version"], "visibility": "restricted",
            "group_ids": [world.groups[0]],
        },
    )
    assert result.status_code == 200, result.text


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_board_permissions_can_hide_by_role(world, role):
    """``permissions.can_hide`` serializes hide authority per role."""
    world.caller["role"] = role
    board = await world.board("shared")
    assert board["permissions"]["can_hide"] is (role in ("admin", "instructor"))


async def test_board_list_hidden_filter_and_visibility_ladder(world):
    """``?hidden=`` filters the stored flag; ``sort=visibility`` follows
    the derived-level ladder Private < Hidden < Restricted < Public."""
    world.caller["role"] = "admin"
    board = await world.board("shared")
    result = await world.client.patch(
        f"/api/boards/{board['id']}",
        json={"version": board["version"], "hidden": True},
    )
    assert result.status_code == 200, result.text
    hidden_rows = (await world.client.get("/api/boards?hidden=true")).json()
    assert {row["id"] for row in hidden_rows} == {board["id"]}
    shown = (await world.client.get("/api/boards?hidden=false")).json()
    assert board["id"] not in {row["id"] for row in shown}
    rows = (
        await world.client.get("/api/boards?sort=visibility&order=asc")
    ).json()
    order = {"private": 0, "hidden": 1, "restricted": 2, "public": 3}
    levels = [row["access_level"] for row in rows]
    assert levels == sorted(levels, key=order.__getitem__)


async def test_flag_on_private_board_needs_a_user_owner(world, monkeypatch):
    """Epic #1975 §3: under ACCESS_LEVELS_ENABLED no write may strand a
    Private Board with zero user owners — a program transfer, an owner
    replacement emptying the set, or a scope write flipping a
    program-only Board to Private all 422 (program ownership never
    grants Private access). The flag-off behaviour is unchanged."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    async with world.sessions() as db:
        instructor = await db.get(User, world.users["instructor"])
        private_board = Board(
            name="private-guard", owners=[instructor], visibility="private",
        )
        program_board = Board(
            name="program-board", owners=[], visibility="public",
            owner_program_id=world.programs[0],
        )
        shared_private = Board(
            name="shared-private", owners=[instructor],
            visibility="private", owner_program_id=world.programs[1],
        )
        db.add_all([private_board, program_board, shared_private])
        await db.commit()
        private_id, program_id, shared_id = (
            private_board.id, program_board.id, shared_private.id,
        )
    world.caller["role"] = "instructor"
    # Transfer to a program clears every user owner → 422.
    result = await world.client.post(
        f"/api/boards/{private_id}/transfer",
        json={"program_id": world.programs[0], "version": 1},
    )
    assert result.status_code == 422
    assert "user owner" in result.json()["detail"]
    # Emptying the user-owner set leaves only the program owner → 422.
    result = await world.client.put(
        f"/api/boards/{shared_id}/owners",
        json={"user_ids": [], "version": 1},
    )
    assert result.status_code == 422
    # A program-only Board going Private would be ownerless → 422.
    result = await world.client.patch(
        f"/api/boards/{program_id}",
        json={"visibility": "private", "version": 1},
    )
    assert result.status_code == 422
    # Flag off the same writes behave exactly as before.
    monkeypatch.setattr(settings, "access_levels_enabled", False)
    result = await world.client.post(
        f"/api/boards/{private_id}/transfer",
        json={"program_id": world.programs[0], "version": 1},
    )
    assert result.status_code == 200, result.text
    result = await world.client.put(
        f"/api/boards/{shared_id}/owners",
        json={"user_ids": [], "version": 1},
    )
    assert result.status_code == 200, result.text
    result = await world.client.patch(
        f"/api/boards/{program_id}",
        json={"visibility": "private", "version": 1},
    )
    assert result.status_code == 200, result.text


# ── per-user favourites & saved pointers (epic #2064 / #2065) ────────


async def test_per_user_favourite_and_pointer_board_lifecycle(world):
    """Any viewer can star/unstar a visible Marker without bumping its
    version; non-owners may attach starred pointers onto their own Boards,
    remove pointers while keeping the Marker starred, and unstar to prune
    all of their non-authoritative pointers."""
    world.caller["role"] = "instructor"
    inst_marker = await world.create(
        assignments=[{"board_id": world.boards["instructor"]}],
        title="Glomerulus",
    )
    assert inst_marker["favourite"] is False
    initial_version = inst_marker["version"]

    # Student cannot attach an unfavourited non-owned Marker to their Board.
    world.caller["role"] = "student"
    stud_board = await world.board("student")
    rejected = await world.client.post(
        f"/api/boards/{stud_board['id']}/markers",
        json={"marker_id": inst_marker["id"], "version": stud_board["version"]},
    )
    assert rejected.status_code == 422

    # 1-click favourite works for read-only student without bumping Marker.version.
    starred = await world.client.put(f"/api/markers/{inst_marker['id']}/favourite")
    assert starred.status_code == 200, starred.text
    assert starred.json()["favourite"] is True
    assert starred.json()["version"] == initial_version
    # Idempotent repeat PUT.
    again = await world.client.put(f"/api/markers/{inst_marker['id']}/favourite")
    assert again.status_code == 200 and again.json()["favourite"] is True

    # Instructor still sees favourite=False (per-user isolation).
    world.caller["role"] = "instructor"
    inst_view = await world.client.get(f"/api/markers/{inst_marker['id']}")
    assert inst_view.status_code == 200 and inst_view.json()["favourite"] is False

    # Student attaches starred pointer to two of their Boards; provenance stays 'instructor'.
    world.caller["role"] = "student"
    second_resp = await world.client.post(
        "/api/boards", json={"name": "Exam cram", "visibility": "private"}
    )
    assert second_resp.status_code == 201
    cram = second_resp.json()

    added_1 = await world.client.post(
        f"/api/boards/{stud_board['id']}/markers",
        json={"marker_id": inst_marker["id"], "version": stud_board["version"]},
    )
    assert added_1.status_code == 200, added_1.text
    assert [m["id"] for m in added_1.json()["markers"]] == [inst_marker["id"]]
    assert added_1.json()["markers"][0]["source"] == "instructor"
    # Duplicate add is 422.
    dup = await world.client.post(
        f"/api/boards/{stud_board['id']}/markers",
        json={"marker_id": inst_marker["id"], "version": added_1.json()["version"]},
    )
    assert dup.status_code == 422

    added_2 = await world.client.post(
        f"/api/boards/{cram['id']}/markers",
        json={"marker_id": inst_marker["id"], "version": cram["version"]},
    )
    assert added_2.status_code == 200, added_2.text
    # Pin pointer as cover on ``cram``.
    pinned = await world.client.patch(
        f"/api/boards/{cram['id']}",
        json={"cover_marker_id": inst_marker["id"], "version": added_2.json()["version"]},
    )
    assert pinned.status_code == 200 and pinned.json()["cover_marker_id"] == inst_marker["id"]

    # Removing pointer from ``stud_board`` keeps it starred and on ``cram``.
    removed = await world.client.delete(
        f"/api/boards/{stud_board['id']}/markers/{inst_marker['id']}",
        headers={"If-Match": str(added_1.json()["version"])},
    )
    assert removed.status_code == 200 and removed.json()["markers"] == []
    check_fav = await world.client.get(f"/api/markers/{inst_marker['id']}")
    assert check_fav.json()["favourite"] is True

    # Unstarring removes ``marker_favourites`` AND prunes the pointer + cover on ``cram``.
    before_unstar = (await world.client.get(f"/api/markers/{inst_marker['id']}")).json()
    assert before_unstar["board_ids"] == [world.boards["instructor"]]
    assert before_unstar["pointer_board_ids"] == [cram["id"]]
    unstarred = await world.client.delete(f"/api/markers/{inst_marker['id']}/favourite")
    assert unstarred.status_code == 200
    assert unstarred.json()["favourite"] is False
    assert unstarred.json()["pointer_board_ids"] == []
    cram_after = (await world.client.get(f"/api/boards/{cram['id']}")).json()
    assert cram_after["markers"] == []
    assert cram_after["marker_count"] == 0
    assert cram_after["cover_marker_id"] is None

    # Unstarring a user's OWN Marker keeps it on their authoritative Board.
    own_resp = await world.client.post("/api/markers", json={
        "image_id": world.images["visible"],
        "title": "My own landmark",
        "x": 0.25, "y": 0.25, "zoom": 3,
        "favourite": True,
        "board_assignments": [{"board_id": cram["id"]}],
    })
    assert own_resp.status_code == 201 and own_resp.json()["favourite"] is True
    own_id = own_resp.json()["id"]
    own_unstarred = await world.client.delete(f"/api/markers/{own_id}/favourite")
    assert own_unstarred.status_code == 200 and own_unstarred.json()["favourite"] is False
    cram_still = (await world.client.get(f"/api/boards/{cram['id']}")).json()
    assert [m["id"] for m in cram_still["markers"]] == [own_id]


@pytest.mark.parametrize("flag", [False, True])
async def test_pointer_exam_hide_narrowing_and_author_orphan_delete(
    world, monkeypatch, flag,
):
    """Pointers never widen access or survive an exam hide: hiding an
    instructor's Board conceals pointers across detail, summaries, covers,
    and lists until unhidden; restricted pointers on a student's Public
    Board stay invisible to peers outside scope; deleting the author's
    last Board deletes the Marker + thumbnail despite student pointers."""
    monkeypatch.setattr(settings, "access_levels_enabled", flag)
    root = make_pyramid(world)

    world.caller["role"] = "instructor"
    lab_resp = await world.client.post("/api/boards", json={
        "name": "Lab 3",
        "visibility": "restricted",
        "program_ids": [world.programs[0]],
    })
    assert lab_resp.status_code == 201, lab_resp.text
    lab = lab_resp.json()
    marker = await world.create(
        assignments=[{"board_id": lab["id"]}],
        title="Exam target",
    )
    assert (root / "markers" / f"{marker['id']}.jpg").exists()

    # Student (in programs[0]) stars ``marker`` and places a pointer on
    # BOTH a Private study Board (pinned as cover) and their Public Board.
    world.caller["role"] = "student"
    assert (await world.client.put(f"/api/markers/{marker['id']}/favourite")).status_code == 200
    cram = (await world.client.post(
        "/api/boards", json={"name": "Private cram", "visibility": "private"}
    )).json()
    cram = (await world.client.post(
        f"/api/boards/{cram['id']}/markers",
        json={"marker_id": marker["id"], "version": cram["version"]},
    )).json()
    cram = (await world.client.patch(
        f"/api/boards/{cram['id']}",
        json={"cover_marker_id": marker["id"], "version": cram["version"]},
    )).json()
    assert cram["cover_thumb"] is not None

    pub_board = await world.board("student")
    pub_board = (await world.client.post(
        f"/api/boards/{pub_board['id']}/markers",
        json={"marker_id": marker["id"], "version": pub_board["version"]},
    )).json()

    # ``other`` student is NOT in ``programs[0]``: viewing ``student``'s
    # Public Board must NOT leak the restricted Marker or its cover!
    world.caller["role"] = "other"
    peer_detail = (await world.client.get(f"/api/boards/{pub_board['id']}")).json()
    assert peer_detail["markers"] == []
    assert peer_detail["marker_count"] == 0
    assert peer_detail["cover_thumb"] is None
    assert (await world.client.get(f"/api/markers/{marker['id']}")).status_code == 404

    # Instructor hides ``Lab 3`` for an exam.
    world.caller["role"] = "instructor"
    hidden_lab = await world.client.patch(
        f"/api/boards/{lab['id']}",
        json={"hidden": True, "version": (await world.board_by_id(lab['id']) if hasattr(world, 'board_by_id') else (await world.client.get(f"/api/boards/{lab['id']}")).json())["version"]},
    )
    assert hidden_lab.status_code == 200, hidden_lab.text

    # Student loses access everywhere while hidden — including cover_thumb!
    world.caller["role"] = "student"
    assert (await world.client.get(f"/api/markers/{marker['id']}")).status_code == 404
    assert (await world.client.get("/api/markers?favourite=true")).json() == []
    assert (await world.client.get(f"/api/images/{world.images['visible']}/markers")).json() == []
    cram_hidden = (await world.client.get(f"/api/boards/{cram['id']}")).json()
    assert cram_hidden["markers"] == []
    assert cram_hidden["marker_count"] == 0
    assert cram_hidden["cover_thumb"] is None
    assert cram_hidden["cover_marker_id"] is None
    listed_cram = next(
        row for row in (await world.client.get("/api/boards")).json()
        if row["id"] == cram["id"]
    )
    assert listed_cram["marker_count"] == 0 and listed_cram["cover_thumb"] is None
    # Reordering visible members on ``cram`` while pointer is hidden succeeds.
    reordered = await world.client.put(
        f"/api/boards/{cram['id']}/markers/order",
        json={"items": [], "version": cram_hidden["version"]},
    )
    assert reordered.status_code == 200

    # Instructor unhides ``Lab 3`` after the exam → Student's pointer returns!
    world.caller["role"] = "instructor"
    shown_lab = await world.client.patch(
        f"/api/boards/{lab['id']}",
        json={"hidden": False, "version": hidden_lab.json()["version"]},
    )
    assert shown_lab.status_code == 200
    world.caller["role"] = "student"
    cram_restored = (await world.client.get(f"/api/boards/{cram['id']}")).json()
    assert [m["id"] for m in cram_restored["markers"]] == [marker["id"]]
    assert cram_restored["cover_marker_id"] == marker["id"]

    # Instructor deletes ``Lab 3`` (sole authoritative Board) → Marker +
    # thumbnail are deleted as orphans despite Student's pointers!
    world.caller["role"] = "instructor"
    deleted = await world.client.delete(
        f"/api/boards/{lab['id']}",
        headers={"If-Match": str(shown_lab.json()["version"])},
    )
    assert deleted.status_code == 204
    assert not (root / "markers" / f"{marker['id']}.jpg").exists()
    async with world.sessions() as db:
        assert await db.get(Marker, marker["id"]) is None
        assert await db.scalar(
            select(func.count()).select_from(BoardMarker).where(BoardMarker.marker_id == marker["id"])
        ) == 0


async def test_shared_board_pointer_survives_until_last_co_owner_unstars(world):
    """On a co-owned Board, a pointer remains valid while ANY Board co-owner
    still favourites the Marker, and is pruned when the last one unstars."""
    world.caller["role"] = "instructor"
    marker = await world.create(
        assignments=[{"board_id": world.boards["instructor"]}],
        title="Co-starred",
    )
    shared_id = world.boards["shared"]

    for role in ("student", "other"):
        world.caller["role"] = role
        assert (await world.client.put(f"/api/markers/{marker['id']}/favourite")).status_code == 200

    world.caller["role"] = "student"
    shared = await world.board("shared")
    added = await world.client.post(
        f"/api/boards/{shared_id}/markers",
        json={"marker_id": marker["id"], "version": shared["version"]},
    )
    assert added.status_code == 200

    # ``student`` unstars → ``other`` still favourites it, so pointer stays on ``shared``.
    await world.client.delete(f"/api/markers/{marker['id']}/favourite")
    still_there = await world.board("shared")
    assert [m["id"] for m in still_there["markers"]] == [marker["id"]]

    # ``other`` unstars → no co-owner favourites it anymore, so pointer is pruned.
    world.caller["role"] = "other"
    await world.client.delete(f"/api/markers/{marker['id']}/favourite")
    gone = await world.board("shared")
    assert gone["markers"] == []


async def test_ownership_transitions_and_public_pointer_drawer_visibility(
    world, monkeypatch,
):
    """Owner changes on Markers/Boards maintain pointer invariants, and a
    student saving a pointer to a public-source Marker surfaces it in their
    drawer under ACCESS_LEVELS_ENABLED until removed/unstarred."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)

    # ``other`` student creates a Marker on ``other``'s public Board.
    world.caller["role"] = "other"
    pub_marker = await world.create(
        assignments=[{"board_id": world.boards["other"]}],
        title="Peer landmark",
    )

    # Under ACCESS_LEVELS_ENABLED, ``student``'s drawer omits ``public``-source
    # rows until ``student`` explicitly saves a pointer onto their own Board.
    world.caller["role"] = "student"
    drawer_before = (
        await world.client.get(f"/api/images/{world.images['visible']}/markers")
    ).json()
    assert pub_marker["id"] not in {m["id"] for m in drawer_before}

    await world.client.put(f"/api/markers/{pub_marker['id']}/favourite")
    stud_board = await world.board("student")
    added = await world.client.post(
        f"/api/boards/{stud_board['id']}/markers",
        json={"marker_id": pub_marker["id"], "version": stud_board["version"]},
    )
    assert added.status_code == 200
    drawer_saved = (
        await world.client.get(f"/api/images/{world.images['visible']}/markers")
    ).json()
    assert pub_marker["id"] in {m["id"] for m in drawer_saved}

    # Security regression (#2070): neither Marker owner updates nor Board owner
    # updates nor Admin assignment PATCHes may promote ``is_pointer=True`` to an
    # authoritative link (which would bypass Restricted scope on a public Board).
    world.caller["role"] = "instructor"
    restricted_board = (await world.client.post("/api/boards", json={
        "name": "Restricted source",
        "visibility": "restricted",
        "program_ids": [world.programs[0]],
    })).json()
    restricted_marker = await world.create(
        assignments=[{"board_id": restricted_board["id"]}],
        title="Scoped secret",
    )
    world.caller["role"] = "student"
    assert (await world.client.put(f"/api/markers/{restricted_marker['id']}/favourite")).status_code == 200
    stud_board = await world.board("student")
    stud_added = await world.client.post(
        f"/api/boards/{stud_board['id']}/markers",
        json={"marker_id": restricted_marker["id"], "version": stud_board["version"]},
    )
    assert stud_added.status_code == 200

    # Admin adds ``instructor`` (the Marker owner) to ``stud_board``'s owners
    # AND patches ``restricted_marker`` assignments — pointer stays a pointer!
    world.caller["role"] = "admin"
    owners_resp = await world.client.put(
        f"/api/boards/{stud_board['id']}/owners",
        json={
            "user_ids": [world.users["student"], world.users["instructor"]],
            "version": stud_added.json()["version"],
        },
    )
    assert owners_resp.status_code == 200
    extra_board = await world.board("admin")
    admin_view = (await world.client.get(f"/api/markers/{restricted_marker['id']}")).json()
    assert admin_view["board_ids"] == [restricted_board["id"]]
    assert admin_view["pointer_board_ids"] == [stud_board["id"]]
    stud_before = await world.board("student")
    # Submitting a pointer Board in ``board_assignments`` is rejected with 422
    # and leaves both pointer ``sort_order`` and Board ``version`` untouched.
    rejected_ptr = await world.client.patch(
        f"/api/markers/{restricted_marker['id']}",
        json={
            "version": admin_view["version"],
            "board_assignments": [
                {"board_id": restricted_board["id"]},
                {"board_id": stud_board["id"], "sort_order": 99},
            ],
        },
    )
    assert rejected_ptr.status_code == 422
    stud_after_reject = await world.board("student")
    assert stud_after_reject["version"] == stud_before["version"]
    assert [m["sort_order"] for m in stud_after_reject["markers"]] == [
        m["sort_order"] for m in stud_before["markers"]
    ]
    patched = await world.client.patch(
        f"/api/markers/{restricted_marker['id']}",
        json={
            "version": admin_view["version"],
            "board_assignments": [
                {"board_id": restricted_board["id"]},
                {"board_id": extra_board["id"]},
            ],
        },
    )
    assert patched.status_code == 200
    assert sorted(patched.json()["board_ids"]) == sorted([restricted_board["id"], extra_board["id"]])
    assert patched.json()["pointer_board_ids"] == [stud_board["id"]]

    # Remove ``extra_board`` so ``restricted_board`` is the sole authoritative
    # Board again; ``other`` (outside programs[0]) still cannot see it via ``stud_board``.
    reverted = await world.client.patch(
        f"/api/markers/{restricted_marker['id']}",
        json={
            "version": patched.json()["version"],
            "board_assignments": [{"board_id": restricted_board["id"]}],
        },
    )
    assert reverted.status_code == 200
    world.caller["role"] = "other"
    assert (await world.client.get(f"/api/markers/{restricted_marker['id']}")).status_code == 404
    assert [
        m["id"] for m in (await world.client.get(f"/api/boards/{stud_board['id']}")).json()["markers"]
    ] == [pub_marker["id"]]

    # Program-only Boards have no user owners, so adding a saved pointer 422s;
    # transferring a user Board to a program prunes existing pointers.
    world.caller["role"] = "instructor"
    prog_board = (await world.client.post(
        "/api/boards", json={"name": "To transfer", "visibility": "public"}
    )).json()
    assert (await world.client.put(f"/api/markers/{pub_marker['id']}/favourite")).status_code == 200
    prog_added = await world.client.post(
        f"/api/boards/{prog_board['id']}/markers",
        json={"marker_id": pub_marker["id"], "version": prog_board["version"]},
    )
    assert prog_added.status_code == 200
    transferred = await world.client.post(
        f"/api/boards/{prog_board['id']}/transfer",
        json={"program_id": world.programs[0], "version": prog_added.json()["version"]},
    )
    assert transferred.status_code == 200
    assert transferred.json()["markers"] == []
    rejected_prog = await world.client.post(
        f"/api/boards/{prog_board['id']}/markers",
        json={"marker_id": pub_marker["id"], "version": transferred.json()["version"]},
    )
    assert rejected_prog.status_code == 422


async def test_concurrent_add_pointer_and_unstar_never_strands_pointer(world, monkeypatch):
    """Two-session concurrency regression (#2070): whether unstar commits first
    after add built its initial BoardViewerContext, OR add commits a new Board
    link after unstar read the initial membership graph, no unstarred pointer
    is ever left behind."""
    import asyncio
    from app.board_views import BoardViewerContext

    world.caller["role"] = "instructor"
    marker = await world.create(
        assignments=[{"board_id": world.boards["instructor"]}],
        title="Race target",
    )

    # Ordering 1: ``add_board_marker`` builds ``BoardViewerContext`` (seeing the
    # star), then ``unfavourite_marker`` runs in another session and commits
    # before ``add_board_marker`` acquires locks -> ``add_board_marker`` 422s!
    world.caller["role"] = "student"
    assert (await world.client.put(f"/api/markers/{marker['id']}/favourite")).status_code == 200
    target_board = (await world.client.post(
        "/api/boards", json={"name": "Race board 1", "visibility": "private"}
    )).json()

    orig_build = BoardViewerContext.build
    entered = asyncio.Event()
    proceed = asyncio.Event()
    hooked = False

    async def hooked_build(db, user, admin_access=False):
        nonlocal hooked
        ctx = await orig_build(db, user, admin_access)
        if not hooked:
            hooked = True
            entered.set()
            await proceed.wait()
        return ctx

    monkeypatch.setattr(BoardViewerContext, "build", hooked_build)
    add_task = asyncio.create_task(world.client.post(
        f"/api/boards/{target_board['id']}/markers",
        json={"marker_id": marker["id"], "version": target_board["version"]},
    ))
    await entered.wait()
    monkeypatch.setattr(BoardViewerContext, "build", orig_build)
    unstar_1 = await world.client.delete(f"/api/markers/{marker['id']}/favourite")
    assert unstar_1.status_code == 200
    proceed.set()
    add_1 = await add_task
    assert add_1.status_code == 422
    assert (await world.client.get(f"/api/boards/{target_board['id']}")).json()["markers"] == []

    # Ordering 2: ``unfavourite_marker`` reads initial ``BoardMarker`` parents
    # before ``target_board`` is linked, then ``add_board_marker`` commits the
    # pointer -> ``unfavourite_marker`` retries ``lock_marker_graph`` and prunes!
    assert (await world.client.put(f"/api/markers/{marker['id']}/favourite")).status_code == 200
    orig_lock_boards = board_writes.lock_boards
    entered_2 = asyncio.Event()
    proceed_2 = asyncio.Event()
    hooked_2 = False

    async def hooked_lock_boards(db, ids):
        nonlocal hooked_2
        if not hooked_2:
            hooked_2 = True
            entered_2.set()
            await proceed_2.wait()
        return await orig_lock_boards(db, ids)

    monkeypatch.setattr(board_writes, "lock_boards", hooked_lock_boards)
    unstar_task = asyncio.create_task(
        world.client.delete(f"/api/markers/{marker['id']}/favourite")
    )
    await entered_2.wait()
    monkeypatch.setattr(board_writes, "lock_boards", orig_lock_boards)
    tb_fresh = (await world.client.get(f"/api/boards/{target_board['id']}")).json()
    add_2 = await world.client.post(
        f"/api/boards/{target_board['id']}/markers",
        json={"marker_id": marker["id"], "version": tb_fresh["version"]},
    )
    assert add_2.status_code == 200
    proceed_2.set()
    unstar_2 = await unstar_task
    assert unstar_2.status_code == 200, unstar_2.text
    assert unstar_2.json()["favourite"] is False
    assert (await world.client.get(f"/api/boards/{target_board['id']}")).json()["markers"] == []
