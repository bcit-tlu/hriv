"""Read API integration tests against migrated PostgreSQL, without service mocks."""

import os
from types import SimpleNamespace as NS
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import jwt
import pytest
from fastapi import FastAPI
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app import auth, board_views
from app.access_levels import ACCESS_LEVEL_SORT_ORDER
from app.database import get_db, settings
from app.middleware import MarkersFeatureMiddleware
from app.models import (
    Board, BoardMarker, Category, Group, Image, Marker, Program, User,
    marker_favourites,
)
from app.routers import boards, images, markers
from app.tile_tokens import TileTokenError, validate_tile_token

DB_URL = os.environ.get("TEST_DATABASE_URL", "")


def make_app() -> FastAPI:
    app = FastAPI()
    app.include_router(boards.router, prefix="/api")
    app.include_router(markers.router, prefix="/api")
    app.include_router(images.router, prefix="/api")
    return app


@pytest.mark.parametrize("path", [
    "/api/boards", "/api/boards/1", "/api/markers", "/api/markers/1", "/api/images/1/markers",
])
async def test_router_dependency_flag_off_before_auth_or_database(monkeypatch, path):
    monkeypatch.setattr(settings, "markers_enabled", False)
    app = make_app()

    def forbidden():
        raise AssertionError("Feature gate must run first")

    app.dependency_overrides[auth.get_current_user] = forbidden
    app.dependency_overrides[get_db] = forbidden
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
        result = await client.get(path)
    assert result.status_code == 404
    assert result.json() == {"detail": "Not Found"}


def test_main_registers_read_routes(tmp_path, monkeypatch):
    from app import admin_ops

    monkeypatch.setattr(settings, "tiles_dir", str(tmp_path / "tiles"))
    monkeypatch.setattr(settings, "source_images_dir", str(tmp_path / "source_images"))
    monkeypatch.setattr(admin_ops, "_TASKS_DIR", str(tmp_path / "admin_tasks"))
    from app.main import app

    paths = set(app.openapi()["paths"])
    assert {
        "/api/boards", "/api/boards/{board_id}", "/api/markers",
        "/api/images/{image_id}/markers", "/api/markers/{marker_id}",
    } <= paths


@pytest.fixture
async def world(monkeypatch):
    if not DB_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    monkeypatch.setattr(settings, "markers_enabled", True)
    monkeypatch.setattr(board_views.time, "time", lambda: 10000)
    engine = create_async_engine(DB_URL)
    async with engine.connect() as connection:
        transaction = await connection.begin()
        async with AsyncSession(bind=connection, expire_on_commit=False) as db:
            suffix = uuid4().hex
            p1, p2 = [Program(name=f"board-read-{suffix}-{i}") for i in range(2)]
            users = {
                role: User(
                    name=role, email=f"{suffix}-{role}@example.test", role=role,
                    programs=[p1], groups=[],
                )
                for role in ("admin", "instructor", "staff", "student")
            }
            other = User(name="other", email=f"{suffix}-other@example.test", role="student", programs=[], groups=[])
            g1 = Group(name=f"board-read-{suffix}-g1", members=[users["student"]], instructors=[users["instructor"]])
            g2 = Group(name=f"board-read-{suffix}-g2", members=[], instructors=[users["instructor"]])
            db.add_all([p1, p2, *users.values(), other, g1, g2])
            await db.flush()
            await db.refresh(users["student"], ["groups"])
            hidden = Category(label="hidden", status="hidden", programs=[], groups=[])
            program = Category(label="wrong program", programs=[p2], groups=[])
            group = Category(label="wrong group", programs=[p1], groups=[g2])
            db.add_all([hidden, program, group])
            await db.flush()
            child = Category(label="hidden child", parent_id=hidden.id, programs=[], groups=[])
            db.add(child)
            await db.flush()
            imgs = {
                key: Image(
                    name=key, active=active, category_id=cat,
                    thumb="/api/tiles/42/thumbnail.jpeg", tile_sources="/api/tiles/42/image.dzi",
                )
                for key, active, cat in [
                    ("visible", True, None), ("inactive", False, None),
                    ("hidden", True, child.id), ("program", True, program.id),
                    ("group", True, group.id),
                ]
            }
            bs = {
                "private": Board(name="Private student", visibility="private", owners=[other]),
                "mine": Board(name="Mine", visibility="private", owners=[users["student"]]),
                "public": Board(name="Alpha public", visibility="public", owners=[other]),
                "instructor": Board(name="Instructor", visibility="public", owners=[users["instructor"]]),
                "restricted": Board(name="Restricted", visibility="restricted", owners=[other], programs=[p1], groups=[g1]),
                "wrong_program": Board(name="Wrong program", visibility="restricted", owners=[other], programs=[p2]),
                "wrong_group": Board(name="Wrong group", visibility="restricted", owners=[other], programs=[p1], groups=[g2]),
                "empty_scope": Board(name="Empty scope", visibility="restricted", owners=[]),
                # Program-owned AND program-scoped: Restricted needs a
                # target (epic #1975 §6), and the student member sees it
                # through the p1 gate.
                "program": Board(name="Program owned", visibility="restricted", owner_program=p1, owners=[], programs=[p1]),
                "private_instructor": Board(name="Private instructor", visibility="private", owners=[users["instructor"]]),
                # Curator-hidden: admins may view it, but it supplies no
                # drawer source — a marker kept only here must stay out of
                # the drawer even under the admin opt-in.
                "hidden_board": Board(name="Hidden board", visibility="public", hidden=True, owners=[other]),
            }
            db.add_all([*imgs.values(), *bs.values()])
            await db.flush()
            items = {}

            def add(key, *, owner=None, image="visible", on=("public",), favourite=False, thumb=False):
                resolved_owner = owner if owner is not None else other
                item = Marker(
                    title=key, image=imgs[image], x=.5, y=.375, zoom=2,
                    owners=[resolved_owner],
                    sort_order=100,
                )
                db.add(item)
                items[key] = (item, on, thumb, resolved_owner if favourite else None)
                return item

            add("mine", owner=users["student"], on=("private", "public", "instructor"), favourite=True, thumb=True)
            add("instructor", on=("public", "instructor"))
            add("program", on=("program",))
            add("public", on=("public", "private_instructor"))
            add("restricted", on=("restricted",))
            add("private", on=("private",))
            add("hidden_only", on=("hidden_board",))
            add("owner_only", owner=users["student"], on=("private",))
            for key in ("inactive", "hidden", "program", "group"):
                add(f"image_{key}", image=key, owner=users["student"])
            await db.flush()
            for item, on, thumb, fav_user in items.values():
                if thumb:
                    item.thumb = f"/api/tiles/42/markers/{item.id}.jpg"
                if fav_user is not None:
                    await db.execute(
                        marker_favourites.insert().values(
                            user_id=fav_user.id, marker_id=item.id,
                        )
                    )
                for index, key in enumerate(on):
                    db.add(BoardMarker(
                        board_id=bs[key].id, marker_id=item.id,
                        sort_order=item.id % 10 + index,
                    ))
            await db.flush()
            # Fresh identities force the API to prove every relationship load.
            ids = {key: value.id for key, value in users.items()}
            item_ids = {key: item.id for key, (item, _, _, _) in items.items()}
            board_ids = {key: board.id for key, board in bs.items()}
            image_ids = {key: img.id for key, img in imgs.items()}
            db.expunge_all()
            caller = {"role": "student"}

            async def current_user():
                result = await db.execute(select(User).where(User.id == ids[caller["role"]]))
                return result.scalars().unique().one()

            async def session():
                yield db

            app = make_app()
            app.add_middleware(MarkersFeatureMiddleware)
            app.dependency_overrides[auth.get_current_user] = current_user
            app.dependency_overrides[get_db] = session
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                yield NS(
                    client=client, db=db, engine=engine, caller=caller,
                    boards=board_ids, items=item_ids, images=image_ids,
                )
        await transaction.rollback()
    await engine.dispose()


def by_title(response):
    assert response.status_code == 200, response.text
    return {row["title"]: row for row in response.json()}


async def test_marker_detail_projection_and_conditional_get(world):
    item_id = world.items["mine"]
    url = f"/api/markers/{item_id}"
    response = await world.client.get(url)
    assert response.status_code == 200, response.text
    row = response.json()
    assert row["id"] == item_id
    assert row["category_name"] is None
    assert row["board_ids"] == sorted([world.boards["public"], world.boards["instructor"]])
    assert row["permissions"]["can_edit"] is True
    token = parse_qs(urlsplit(row["thumb"]).query)["tile_token"][0]
    payload = jwt.decode(token, options={"verify_signature": False})
    assert payload["purpose"] == "thumb"
    assert response.headers["cache-control"] == "private, no-cache"
    cached = await world.client.get(url, headers={"If-None-Match": response.headers["etag"]})
    assert cached.status_code == 304
    assert cached.content == b""


@pytest.mark.parametrize("role", ["student", "staff"])
async def test_marker_category_name_uses_eager_visible_image(world, role):
    world.caller["role"] = role
    category = Category(label="Architectural details", programs=[], groups=[])
    world.db.add(category)
    await world.db.flush()
    image = await world.db.get(Image, world.images["visible"])
    image.category_id = category.id
    await world.db.flush()
    world.db.expunge_all()
    endpoints = [
        f"/api/markers/{world.items['mine']}",
        "/api/markers",
        f"/api/images/{world.images['visible']}/markers",
        f"/api/boards/{world.boards['public']}",
    ]
    for endpoint in endpoints:
        world.db.expunge_all()
        response = await world.client.get(endpoint)
        assert response.status_code == 200, response.text
        payload = response.json()
        rows = payload if isinstance(payload, list) else payload.get("markers", [payload])
        row = next(row for row in rows if row["id"] == world.items["mine"])
        assert row["category_name"] == "Architectural details"


@pytest.mark.parametrize("key", ["image_hidden", "image_inactive", "image_program", "image_group", "private", "missing"])
async def test_marker_detail_conceals_invisible_or_missing_items(world, key):
    response = await world.client.get(f"/api/markers/{world.items.get(key, -1)}")
    assert response.status_code == 404
    assert response.json() == {"detail": "Marker not found"}


async def test_marker_detail_owner_without_visible_board_matches_list(world):
    response = await world.client.get(f"/api/markers/{world.items['owner_only']}")
    assert response.status_code == 200
    assert response.json()["board_ids"] == []


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_board_list_visibility_and_image_gate(world, role):
    world.caller["role"] = role
    response = await world.client.get("/api/boards?sort=name&order=asc")
    assert response.status_code == 200, response.text
    ids = {row["id"] for row in response.json()}
    expected = set(world.boards.values())
    if role == "student":
        # ``empty_scope`` is Restricted with no scope target: epic #1975
        # §6 admits no student — the read-path backstop.
        expected -= {
            world.boards[key]
            for key in (
                "private", "wrong_program", "wrong_group",
                "private_instructor", "empty_scope", "hidden_board",
            )
        }
    assert ids == expected
    public = next(row for row in response.json() if row["id"] == world.boards["public"])
    # Inactive/hidden/program/group image gates apply only to students.
    assert public["marker_count"] == (3 if role == "student" else 7)


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_hidden_board_drops_out_for_students(world, role):
    """epic #1975: a hidden Board drops out of student view unless the
    student owns it — mirrors the collection hidden gate. ``hidden`` and
    the derived ``access_level`` ride on the summary payload."""
    world.caller["role"] = role
    student = (await world.db.execute(
        select(User).where(User.email.like("%-student@example.test"))
    )).scalar_one()
    hidden_owned = Board(
        name="Hidden owned", visibility="public", hidden=True,
        owners=[student],
    )
    hidden_other = Board(
        name="Hidden other", visibility="restricted", hidden=True,
        programs=[], groups=[], owners=[],
    )
    world.db.add_all([hidden_owned, hidden_other])
    await world.db.flush()
    world.db.expunge_all()

    response = await world.client.get("/api/boards")
    assert response.status_code == 200, response.text
    rows = {row["id"]: row for row in response.json()}
    assert hidden_other.id in rows if role != "student" else hidden_other.id not in rows
    assert hidden_owned.id in rows
    if hidden_owned.id in rows:
        assert rows[hidden_owned.id]["hidden"] is True
        assert rows[hidden_owned.id]["access_level"] == "hidden"
    detail = await world.client.get(f"/api/boards/{hidden_other.id}")
    assert detail.status_code == (200 if role != "student" else 404)


async def test_invisible_board_404_and_visible_detail_order(world):
    hidden = await world.client.get(f"/api/boards/{world.boards['private']}")
    assert hidden.status_code == 404
    filtered = await world.client.get(f"/api/markers?board_id={world.boards['private']}")
    assert filtered.status_code == 404
    missing = await world.client.get("/api/boards/2147483647")
    assert missing.status_code == 404
    result = await world.client.get(f"/api/boards/{world.boards['public']}")
    assert result.status_code == 200, result.text
    body = result.json()
    assert "sections" not in body
    assert len(body["markers"]) == 3
    assert [r["sort_order"] for r in body["markers"]] == sorted(r["sort_order"] for r in body["markers"])
    assert all("section_id" not in r for r in body["markers"])


async def test_drawer_source_precedence_and_visible_board_ids(world):
    rows = by_title(await world.client.get(f"/api/images/{world.images['visible']}/markers"))
    assert {key: row["source"] for key, row in rows.items()} == {
        "mine": "mine", "owner_only": "mine", "instructor": "instructor",
        "program": "instructor", "public": "public",
    }
    assert rows["mine"]["board_ids"] == sorted([world.boards["public"], world.boards["instructor"]])
    assert rows["owner_only"]["board_ids"] == []
    assert rows["public"]["board_ids"] == [world.boards["public"]]
    assert len({row["id"] for row in rows.values()}) == len(rows)
    world.caller["role"] = "staff"
    rows = by_title(await world.client.get(f"/api/images/{world.images['visible']}/markers"))
    assert "private" not in rows and "restricted" not in rows
    assert rows["public"]["source"] == "instructor"
    assert "owner_only" not in rows


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_flag_on_private_boards_are_owners_only(world, monkeypatch, role):
    """Epic #1975 §5: with ``ACCESS_LEVELS_ENABLED`` a Private Board is
    visible only to its user owners — the list, the detail 404, and the
    explicit ``board_id`` marker filter all apply to admins too."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    world.caller["role"] = role
    response = await world.client.get("/api/boards")
    assert response.status_code == 200, response.text
    ids = {row["id"] for row in response.json()}
    # ``private`` is owned by ``other`` — unreachable for every caller.
    assert world.boards["private"] not in ids
    assert (world.boards["mine"] in ids) == (role == "student")
    assert (world.boards["private_instructor"] in ids) == (role == "instructor")
    owner_role = {
        "private": None, "mine": "student",
        "private_instructor": "instructor",
    }
    for key, expected_role in owner_role.items():
        detail = await world.client.get(f"/api/boards/{world.boards[key]}")
        assert detail.status_code == (200 if role == expected_role else 404)
    filtered = await world.client.get(
        f"/api/markers?board_id={world.boards['private']}"
    )
    assert filtered.status_code == 404


async def test_admin_access_opt_in_boards(world, monkeypatch):
    """Epic #1975 §8 (#1984): ``admin_access=true`` lets an admin see
    Private items they do not own — on the boards list, board detail,
    and the marker surface — while the flag is on. Without the parameter
    the admin is a non-owner; any other role passing it gets 403, and
    the parameter 404s while ``ACCESS_LEVELS_ENABLED`` is off."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    world.caller["role"] = "admin"
    rows = await world.client.get("/api/boards?admin_access=true")
    ids = {row["id"] for row in rows.json()}
    assert world.boards["private"] in ids
    assert world.boards["private_instructor"] in ids
    detail = await world.client.get(
        f"/api/boards/{world.boards['private']}?admin_access=true"
    )
    assert detail.status_code == 200
    # Marker reachable only through ``other``'s private Board.
    markers = await world.client.get(
        f"/api/markers?board_id={world.boards['private']}&admin_access=true"
    )
    assert markers.status_code == 200
    assert {row["title"] for row in markers.json()} == {
        "mine", "owner_only", "private",
    }
    marker = await world.client.get(
        f"/api/markers/{world.items['private']}?admin_access=true"
    )
    assert marker.status_code == 200
    # The image drawer keeps a Marker another user holds only on a
    # Private Board for an opted-in admin — its detail already 200s.
    drawer = await world.client.get(
        f"/api/images/{world.images['visible']}/markers?admin_access=true"
    )
    drawer_titles = by_title(drawer)
    assert "private" in drawer_titles
    # A marker kept only on a curator-hidden or Restricted Board still
    # contributes no drawer source — the opt-in admits Private Boards only.
    assert "hidden_only" not in drawer_titles
    assert "restricted" not in drawer_titles
    assert "private" not in by_title(
        await world.client.get(f"/api/images/{world.images['visible']}/markers")
    )
    # Without the opt-in the admin remains a non-owner.
    assert (
        await world.client.get(f"/api/boards/{world.boards['private']}")
    ).status_code == 404
    assert world.boards["private"] not in {
        row["id"] for row in (await world.client.get("/api/boards")).json()
    }


@pytest.mark.parametrize("role", ["instructor", "staff", "student"])
async def test_admin_access_opt_in_rejects_non_admins(world, monkeypatch, role):
    """The opt-in parameter is admin-only: 403 for every other role."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    world.caller["role"] = role
    assert (
        await world.client.get("/api/boards?admin_access=true")
    ).status_code == 403
    assert (
        await world.client.get(f"/api/markers?admin_access=true")
    ).status_code == 403


async def test_admin_access_opt_in_flag_off_is_404(world, monkeypatch):
    """With ``ACCESS_LEVELS_ENABLED`` off the parameter is rejected like
    any absent feature — 404, even for an admin."""
    monkeypatch.setattr(settings, "access_levels_enabled", False)
    world.caller["role"] = "admin"
    assert (
        await world.client.get("/api/boards?admin_access=true")
    ).status_code == 404
    assert (
        await world.client.get(
            f"/api/markers/{world.items['public']}?admin_access=true"
        )
    ).status_code == 404


async def test_board_owner_filters(world, monkeypatch):
    """``GET /api/boards`` gains the collections owner facets (#1984):
    ``owner_user_id`` / ``owner_program_id`` / ``orphaned`` — the last
    admin-only."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    world.caller["role"] = "admin"
    rows = {
        row["name"]: row
        for row in (await world.client.get("/api/boards?admin_access=true")).json()
    }
    instructor_id = rows["Instructor"]["owners"][0]["user_id"]
    program_id = rows["Program owned"]["owner_program_id"]
    # The private row joins the owner filter only under the opt-in.
    by_owner = await world.client.get(
        f"/api/boards?owner_user_id={instructor_id}&admin_access=true"
    )
    assert {row["name"] for row in by_owner.json()} == {
        "Instructor", "Private instructor",
    }
    by_owner = await world.client.get(f"/api/boards?owner_user_id={instructor_id}")
    assert {row["name"] for row in by_owner.json()} == {"Instructor"}
    by_program = await world.client.get(
        f"/api/boards?owner_program_id={program_id}"
    )
    assert {row["name"] for row in by_program.json()} == {"Program owned"}
    orphaned = await world.client.get("/api/boards?orphaned=true")
    assert {row["name"] for row in orphaned.json()} == {"Empty scope"}
    world.caller["role"] = "instructor"
    assert (
        await world.client.get("/api/boards?orphaned=true")
    ).status_code == 403


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_flag_on_marker_gate_is_owner_or_visible_board(
    world, monkeypatch, role,
):
    """Epic #1975 §7: a Marker reachable only through another owner's
    Private Board is invisible to every other role — absent from the
    list, 404 on detail — and an owner keeps their Marker even with no
    visible Board (``board_ids`` is empty rather than 403)."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    world.caller["role"] = role
    rows = by_title(await world.client.get("/api/markers"))
    # ``private`` is owned by ``other`` and sits only on ``other``'s
    # private Board: invisible to every caller in this matrix.
    assert "private" not in rows
    detail = await world.client.get(f"/api/markers/{world.items['private']}")
    assert detail.status_code == 404
    # ``owner_only`` is owned by the student but sits only on ``other``'s
    # private Board — owner-or-visible-Board, not both.
    assert ("owner_only" in rows) == (role == "student")
    detail = await world.client.get(f"/api/markers/{world.items['owner_only']}")
    assert detail.status_code == (200 if role == "student" else 404)
    if role == "student":
        assert detail.json()["board_ids"] == []


@pytest.mark.parametrize("role", ["admin", "instructor", "staff", "student"])
async def test_flag_on_drawer_and_visible_board_ids(world, monkeypatch, role):
    """Epic #1975 §7 flag-on drawer (ports superseded #1960): another
    owner's Private Board contributes neither Marker visibility nor a
    source tag, ``board_ids`` lists only caller-visible Boards, and a
    student's drawer omits ``public``-source rows entirely."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    world.caller["role"] = role
    rows = by_title(
        await world.client.get(f"/api/images/{world.images['visible']}/markers")
    )
    if role == "student":
        assert {key: row["source"] for key, row in rows.items()} == {
            "mine": "mine", "owner_only": "mine",
            "instructor": "instructor", "program": "instructor",
        }
        # ``public``-source Markers stay discoverable through All Boards —
        # only the drawer drops them.
        all_rows = by_title(await world.client.get("/api/markers"))
        assert all_rows["public"]["source"] == "public"
        assert rows["mine"]["board_ids"] == sorted(
            [world.boards["public"], world.boards["instructor"]]
        )
        assert rows["owner_only"]["board_ids"] == []
    else:
        expected = {
            "mine": "instructor", "instructor": "instructor",
            "program": "instructor",
            # ``private_instructor`` is invisible to everyone but its
            # owner — it no longer tags ``public`` "instructor" for
            # admins/staff, only for the instructor who owns it.
            "public": "instructor" if role == "instructor" else "public",
        }
        assert {key: row["source"] for key, row in rows.items()} == expected
        assert rows["mine"]["board_ids"] == sorted(
            [world.boards["public"], world.boards["instructor"]]
        )
        expected_ids = [world.boards["public"]]
        if role == "instructor":
            expected_ids.append(world.boards["private_instructor"])
        assert rows["public"]["board_ids"] == expected_ids


@pytest.mark.parametrize("key", ["inactive", "hidden", "program", "group"])
async def test_flag_on_public_board_never_widens_image_access(
    world, monkeypatch, key,
):
    """Epic #1975 §7: a Public Board membership never widens image access
    — a student outside the image's scope still cannot see its Markers,
    its contribution to ``marker_count``, or its cover."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    rows = by_title(await world.client.get("/api/markers"))
    assert f"image_{key}" not in rows
    result = await world.client.get(f"/api/images/{world.images[key]}/markers")
    assert result.status_code == 404
    board = await world.client.get(f"/api/boards/{world.boards['public']}")
    assert board.status_code == 200
    assert f"image_{key}" not in {
        row["title"] for row in board.json()["markers"]
    }
    summary = await world.client.get("/api/boards")
    public = next(
        row for row in summary.json() if row["id"] == world.boards["public"]
    )
    assert public["marker_count"] == 3


def test_hidden_board_contributes_no_marker_source():
    """Epic #1975 §8: a Hidden Board contributes nothing to the drawer —
    curators can *view* it (so it reaches ``ctx.source``) but it supplies
    neither an ``instructor`` nor a ``public`` tag."""
    curator = User(id=1, name="Cur", email="c@x", role="instructor")
    marker_owner = User(id=2, name="M", email="m@x", role="student")
    viewer = User(id=3, name="V", email="v@x", role="staff")
    marker = Marker(image_id=1, title="t", x=0.0, y=0.0, zoom=1.0)
    marker.owners = [marker_owner]
    hidden_board = Board(
        name="b", visibility="public", hidden=True, owner_program_id=1,
    )
    hidden_board.owners = [curator]
    ctx = board_views.BoardViewerContext(viewer, None)
    assert ctx.source(marker, [hidden_board]) is None
    hidden_board.hidden = False
    assert ctx.source(marker, [hidden_board]) == "instructor"


@pytest.mark.parametrize("key", ["inactive", "hidden", "program", "group"])
async def test_image_restrictions_hide_owned_public_markers_and_drawer(world, key):
    rows = by_title(await world.client.get("/api/markers"))
    assert f"image_{key}" not in rows
    result = await world.client.get(f"/api/images/{world.images[key]}/markers")
    assert result.status_code == 404


@pytest.mark.parametrize("role", ["admin", "instructor", "staff"])
async def test_non_students_see_inactive_image_markers(world, role):
    world.caller["role"] = role
    image_id = world.images["inactive"]
    rows = by_title(await world.client.get(f"/api/markers?image_id={image_id}"))
    assert set(rows) == {"image_inactive"}
    drawer = by_title(await world.client.get(f"/api/images/{image_id}/markers"))
    assert set(drawer) == {"image_inactive"}
    assert drawer["image_inactive"]["source"] == "public"
    detail = await world.client.get(f"/api/boards/{world.boards['public']}")
    assert detail.status_code == 200
    assert "image_inactive" in {row["title"] for row in detail.json()["markers"]}


async def test_marker_filters_and_unlabelled_items(world):
    rows = by_title(await world.client.get("/api/markers"))
    assert "restricted" in rows and rows["restricted"]["source"] is None
    assert "private" not in rows and rows["owner_only"]["source"] == "mine"
    for scope in ("mine", "instructor", "public"):
        filtered = by_title(await world.client.get(f"/api/markers?scope={scope}"))
        assert filtered and all(row["source"] == scope for row in filtered.values())
    fav = by_title(await world.client.get("/api/markers?favourite=true"))
    assert set(fav) == {"mine"}
    non_fav = by_title(await world.client.get("/api/markers?favourite=false"))
    assert "mine" not in non_fav and "instructor" in non_fav
    assert by_title(await world.client.get(f"/api/markers?image_id={world.images['inactive']}")) == {}
    world.caller["role"] = "staff"
    rows = by_title(await world.client.get("/api/markers"))
    assert rows["private"]["source"] is None
    assert rows["mine"]["favourite"] is False
    assert by_title(await world.client.get("/api/markers?favourite=true")) == {}


async def test_thumbnail_scopes_are_never_full_tile_tokens(world):
    rows = by_title(await world.client.get("/api/markers"))
    for key, mid in [("mine", world.items["mine"]), ("public", None)]:
        token = parse_qs(urlsplit(rows[key]["thumb"]).query)["tile_token"][0]
        payload = jwt.decode(token, auth.auth_settings.jwt_secret, algorithms=[auth.auth_settings.jwt_algorithm])
        assert payload["purpose"] == "thumb"
        assert payload.get("mid") == mid
        path = f"markers/{mid}.jpg" if mid else "thumbnail.jpeg"
        validate_tile_token(token, 42, path)
        for denied in ("image_files/0/0_0.jpeg", f"markers/{world.items['instructor']}.jpg"):
            with pytest.raises(TileTokenError):
                validate_tile_token(token, 42, denied)


@pytest.mark.parametrize("endpoint", ["boards", "board", "markers", "drawer"])
async def test_conditional_get_and_viewer_binding(world, endpoint):
    url = {
        "boards": "/api/boards",
        "board": f"/api/boards/{world.boards['public']}",
        "markers": "/api/markers",
        "drawer": f"/api/images/{world.images['visible']}/markers",
    }[endpoint]
    response = await world.client.get(url)
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "private, no-cache"
    etag = response.headers["etag"]
    cached = await world.client.get(url, headers={"If-None-Match": f'"unrelated", {etag.removeprefix("W/")}'})
    assert cached.status_code == 304 and cached.content == b""
    world.caller["role"] = "staff"
    changed = await world.client.get(url, headers={"If-None-Match": etag})
    assert changed.status_code == 200 and changed.headers["etag"] != etag


async def test_etag_changes_after_visibility_update_and_token_epoch(world, monkeypatch):
    first = await world.client.get("/api/markers")
    item = await world.db.get(Image, world.images["visible"])
    item.active = False
    await world.db.flush()
    changed = await world.client.get("/api/markers", headers={"If-None-Match": first.headers["etag"]})
    assert changed.status_code == 200
    assert changed.headers["etag"] != first.headers["etag"]
    monkeypatch.setattr(board_views.time, "time", lambda: 100000)
    renewed = await world.client.get("/api/markers", headers={"If-None-Match": changed.headers["etag"]})
    assert renewed.status_code == 200


async def test_search_sort_pagination_and_validation(world):
    result = await world.client.get("/api/boards?q=  PUBLIC &sort=name&order=asc&page=1&page_size=1")
    assert result.status_code == 200, result.text
    assert [b["name"] for b in result.json()] == ["Alpha public"]
    assert result.headers["x-total-count"] == "1"
    result = await world.client.get("/api/markers?q=mine&sort=title&order=asc&limit=1")
    assert set(by_title(result)) == {"mine"}
    result = await world.client.get("/api/boards?page=999&page_size=1")
    assert result.status_code == 200 and result.json() == []
    assert int(result.headers["x-total-count"]) > 0
    for url in [
        "/api/boards?sort=bad", "/api/boards?visibility=bad",
        "/api/boards?order=bad", "/api/boards?page=1",
        "/api/boards?limit=1&page_size=1", "/api/markers?scope=bad",
        "/api/markers?sort=bad", "/api/markers?limit=0",
        "/api/markers?order=asc&direction=desc",
    ]:
        response = await world.client.get(url)
        assert response.status_code == 422, (url, response.text)


async def test_all_known_sort_accessors_preserve_order(world):
    for endpoint, fields in [
        ("boards", boards._SORTS), ("markers", markers._SORTS),
    ]:
        response = await world.client.get(f"/api/{endpoint}")
        assert response.status_code == 200
        rows = response.json()

        for field in fields:
            def key(row):
                if field == "owner":
                    value = ", ".join(
                        owner["name"] for owner in row["owners"]
                    )
                elif field == "visibility":
                    # The sort follows the derived access-level ladder
                    # (epic #1975 §10), not the stored audience string.
                    value = ACCESS_LEVEL_SORT_ORDER[row["access_level"]]
                else:
                    value = row[field]
                if value is None:
                    value = ""
                if isinstance(value, str):
                    value = value.casefold()
                return value, row["id"]

            for direction in ("asc", "desc"):
                expected = sorted(rows, key=key, reverse=direction == "desc")
                result = await world.client.get(
                    f"/api/{endpoint}?sort={field}&order={direction}"
                )
                assert result.status_code == 200, result.text
                assert [r["id"] for r in result.json()] == [r["id"] for r in expected]


async def test_empty_reads_and_no_n_plus_one(world):
    world.caller["role"] = "staff"
    statements = []

    def count(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement)

    event.listen(world.engine.sync_engine, "before_cursor_execute", count)
    try:
        response = await world.client.get("/api/markers")
    finally:
        event.remove(world.engine.sync_engine, "before_cursor_execute", count)
    assert response.status_code == 200, response.text
    # Eager loaders batch related sets; no single-row image/owner queries.
    image_selects = [s for s in statements if "FROM images" in s]
    assert len(image_selects) == 1
    assert " IN (" in image_selects[0]
    empty = await world.client.get(f"/api/boards/{world.boards['empty_scope']}")
    assert empty.status_code == 200
    assert empty.json()["markers"] == []
    assert empty.json()["cover_thumb"] is None
