"""Independent collection membership snapshots, including real PostgreSQL writes."""

import importlib
import os
from types import SimpleNamespace as NS
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
import pyvips
import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import Depends, FastAPI
from pydantic import ValidationError
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app import auth
from app.board_archives import clear_saved_views, export_saved_views, import_saved_views
from app.collection_slots import (
    cleanup_slot_thumbs, export_slots, image_slot_thumbs, import_slots,
    SlotPlan, finish_slot_changes, slot_thumb_file, snapshot_thumbnail,
)
from app.database import get_db, settings
from app.models import Board, BoardMarker, Category, Collection, CollectionImage, Image, Marker, TileOrderRevision, User
from app.models import Group, Program, board_groups, board_owners, board_programs, marker_favourites
from app.routers import collections, images, tile_order
from app.schemas import CollectionCreate, CollectionImagesUpdate, CollectionViewportUpdate, SlotViewport
from app.tile_tokens import TileTokenError, append_slot_thumb_token, issue_slot_thumb_token, validate_tile_token

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
VIEW = {"x": .5, "y": .375, "zoom": 2.0}


@pytest.mark.parametrize("enabled", [False, True])
async def test_saved_view_archive_round_trip(world, monkeypatch, enabled):
    monkeypatch.setattr(settings, "markers_enabled", enabled)
    program = Program(name=f"archive-{uuid4().hex}")
    group = Group(name=f"archive-{uuid4().hex}")
    world.db.add_all([program, group])
    world.items[0].description = "Keep this description"
    await world.db.flush()
    await world.db.execute(
        marker_favourites.insert().values(
            user_id=world.users["student"].id, marker_id=world.items[0].id,
        )
    )
    await world.db.execute(board_owners.insert().values(board_id=world.board.id, user_id=world.users["admin"].id))
    await world.db.execute(board_programs.insert().values(board_id=world.board.id, program_id=program.id))
    await world.db.execute(board_groups.insert().values(board_id=world.board.id, group_id=group.id))
    image_ids = {world.image.id, world.secret.id}
    original = await export_saved_views(world.db, image_ids)
    assert "board_sections" not in original
    assert all(original[name] for name in ("boards", "markers", "board_owners", "board_programs", "board_groups", "marker_owners", "marker_favourites", "board_markers"))
    await clear_saved_views(world.db)
    assert all(
        not rows for key, rows in
        (await export_saved_views(world.db, image_ids)).items()
        if key != "access_model"
    )
    legacy = {**original, "board_sections": [{"id": 99, "board_id": world.board.id, "name": "Old"}]}
    legacy["board_markers"] = [{**row, "section_id": 99} for row in original["board_markers"]]
    await import_saved_views(world.db, legacy)
    assert await export_saved_views(world.db, image_ids) == original
    # Pre-0054 dump without ``marker_favourites`` converts ``markers.favourite``.
    await clear_saved_views(world.db)
    pre_0054 = {k: v for k, v in original.items() if k != "marker_favourites"}
    pre_0054["markers"] = [
        {**row, "favourite": row["id"] == world.items[0].id}
        for row in original["markers"]
    ]
    await import_saved_views(world.db, pre_0054)
    restored = await export_saved_views(world.db, image_ids)
    assert [
        (r["user_id"], r["marker_id"]) for r in restored["marker_favourites"]
    ] == [(world.users["student"].id, world.items[0].id)]
    filtered = await export_saved_views(world.db, {world.image.id})
    assert world.hidden.id not in {row["id"] for row in filtered["markers"]}
    assert world.hidden.id not in {row["marker_id"] for row in filtered["board_markers"]}
    assert world.hidden.id not in {row["marker_id"] for row in filtered["marker_owners"]}
    assert world.hidden.id not in {row["marker_id"] for row in filtered["marker_favourites"]}


async def test_legacy_archive_without_saved_views(world):
    await clear_saved_views(world.db)
    await import_saved_views(world.db, {"images": [], "users": [], "categories": []})
    assert all(
        not rows for key, rows in
        (await export_saved_views(world.db, {world.image.id})).items()
        if key != "access_model"
    )


async def test_legacy_pre_marker_archive_keys(world):
    image_ids = {world.image.id, world.secret.id}
    original = await export_saved_views(world.db, image_ids)
    await clear_saved_views(world.db)
    legacy = {}
    for key, legacy_key in (
        ("boards", "boards"), ("markers", "inuksuks"), ("board_owners", "board_owners"),
        ("board_programs", "board_programs"), ("board_groups", "board_groups"),
        ("marker_owners", "inuksuk_owners"), ("board_markers", "board_inuksuks"),
    ):
        legacy[legacy_key] = [
            {("inuksuk_id" if column == "marker_id" else column): value
             for column, value in row.items()}
            for row in original[key]
        ]
    # Legacy dumps persist thumb URLs under the former tiles namespace;
    # import must canonicalize them so marker-thumb tokens still match.
    thumb_id = legacy["inuksuks"][0]["id"]
    legacy["inuksuks"][0]["thumb"] = "/api/tiles/42/inuksuks/7.jpg"
    for row in original["markers"]:
        if row["id"] == thumb_id:
            row["thumb"] = "/api/tiles/42/markers/7.jpg"
    await import_saved_views(world.db, legacy)
    assert await export_saved_views(world.db, image_ids) == original


async def test_pre_0053_archive_restores_drawer_order(world):
    """A dump without ``image_sort_order`` (pre-#2040) restores a dense
    per-image drawer rank in (sort_order, id) order instead of zeroing
    it — positions stay unique per image so subset reorders can permute
    their own slots."""
    image_ids = {world.image.id, world.secret.id}
    original = await export_saved_views(world.db, image_ids)
    distinct = [{**row, "sort_order": index} for index, row in enumerate(original["markers"], 1)]
    await clear_saved_views(world.db)
    legacy = {
        **original,
        "markers": [
            {key: value for key, value in row.items() if key != "image_sort_order"}
            for row in distinct
        ],
    }
    await import_saved_views(world.db, legacy)
    restored = await export_saved_views(world.db, image_ids)
    by_image: dict[int, list] = {}
    for row in restored["markers"]:
        by_image.setdefault(row["image_id"], []).append(row)
    for image_rows in by_image.values():
        ordered = sorted(image_rows, key=lambda row: (row["sort_order"], row["id"]))
        assert [row["image_sort_order"] for row in ordered] == list(range(len(ordered)))


@pytest.mark.parametrize("field,value", [("x", float("nan")), ("y", float("inf")), ("zoom", 0), ("rotation", float("inf")), ("x", True), ("zoom", "2")])
def test_viewport_validation(field, value):
    with pytest.raises(ValidationError):
        SlotViewport.model_validate({**VIEW, field: value})


@pytest.mark.parametrize("payload", [{"slots": []}, {"source_board_id": 1}, {"marker_ids": []}, {"image_ids": [1, 1]}])
def test_flag_off_rejects_new_writes(monkeypatch, payload):
    monkeypatch.setattr(settings, "markers_enabled", False)
    with pytest.raises(ValidationError):
        CollectionCreate(name="test", type="sequence", **payload)
    with pytest.raises(ValidationError):
        CollectionImagesUpdate(version=1, **payload)
    with pytest.raises(ValidationError):
        CollectionViewportUpdate(version=1, slot_viewports={})
    with pytest.raises(ValidationError):
        CollectionViewportUpdate(version=1)


@pytest.mark.parametrize("path", ["image.dzi", "image_files/1/0_0.jpeg", "markers/8.jpg", "thumbnail.jpeg", "collection_slots/9.jpg", "collection_slots/../collection_slots/8.jpg"])
def test_slot_token_exact_scope(path):
    token = issue_slot_thumb_token(42, 8)
    validate_tile_token(token, 42, "collection_slots/8.jpg")
    with pytest.raises(TileTokenError) as error:
        validate_tile_token(token, 42, path)
    assert error.value.status_code == 403
    with pytest.raises(TileTokenError):
        validate_tile_token(token, 43, "collection_slots/8.jpg")


def test_slot_tokenizer_and_invalid_id():
    url = append_slot_thumb_token("/api/tiles/42/collection_slots/8.jpg?tile_token=old")
    token = parse_qs(urlsplit(url).query)["tile_token"]
    assert len(token) == 1
    validate_tile_token(token[0], 42, "collection_slots/8.jpg")
    assert append_slot_thumb_token("/legacy.jpg") == "/legacy.jpg"
    with pytest.raises(ValueError):
        issue_slot_thumb_token(42, 0)


@pytest.mark.parametrize("enabled", [False, True])
def test_export_import_slots_and_legacy(monkeypatch, enabled):
    monkeypatch.setattr(settings, "markers_enabled", enabled)
    original = Collection(image_links=[CollectionImage(image_id=7, viewport_state=VIEW, label="first", thumb="/api/tiles/42/collection_slots/8.jpg"), CollectionImage(image_id=7, label="second")])
    dump = export_slots(original, {7})
    restored = Collection(image_links=import_slots({"slots": dump, "image_ids": [999]}))
    assert export_slots(restored, {7}) == dump
    assert [row.sort_order for row in restored.image_links] == [0, 1]
    assert export_slots(original, {999}) == []
    assert [row.image_id for row in import_slots({"image_ids": [8, 7]})] == [8, 7]
    assert import_slots({"slots": []}) == []
    with pytest.raises(ValueError):
        import_slots({"slots": [{"image_id": 7, "thumb": "../../private"}]})
    assert [row.image_id for row in import_slots({"image_ids": [7, 7]})] == [7, 7]


async def test_cleanup_only_canonical_slot_paths(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "tiles_dir", str(tmp_path))
    directory = tmp_path / "42" / "collection_slots"
    directory.mkdir(parents=True)
    target = directory / "8.jpg"
    target.write_bytes(b"test")
    await cleanup_slot_thumbs(["/api/tiles/42/collection_slots/8.jpg", None, "../../etc/passwd"])
    assert not target.exists()
    assert slot_thumb_file("/api/tiles/42/markers/8.jpg") is None


def test_thumbnail_unavailable_and_symlink_safe(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "tiles_dir", str(tmp_path))
    image = Image(tile_sources="https://example.test/image.dzi")
    slot = CollectionImage(id=8, viewport_state=VIEW)
    assert snapshot_thumbnail(image, slot, None) is None
    (tmp_path / "42").mkdir()
    (tmp_path / "42" / "collection_slots").symlink_to(tmp_path, target_is_directory=True)
    assert slot_thumb_file("/api/tiles/42/collection_slots/8.jpg") is None


@pytest.fixture
async def world(monkeypatch, tmp_path):
    if not DB_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    monkeypatch.setattr(settings, "markers_enabled", True)
    monkeypatch.setattr(settings, "collections_student_access", True)
    monkeypatch.setattr(settings, "collections_enabled", True)
    monkeypatch.setattr(settings, "tiles_dir", str(tmp_path))
    root = tmp_path / "42"
    root.mkdir()
    pyvips.Image.black(640, 480).new_from_image([255, 255, 255]).dzsave(str(root / "image"), tile_size=126, overlap=1, suffix=".png")
    (root / "markers").mkdir()
    engine = create_async_engine(DB_URL)
    async with engine.connect() as connection:
        transaction = await connection.begin()
        async with AsyncSession(bind=connection, expire_on_commit=False) as db:
            suffix = uuid4().hex
            users = {role: User(name=role, email=f"{suffix}-{role}@example.test", role=role, groups=[], programs=[]) for role in ("admin", "student")}
            other = User(name="other", email=f"{suffix}-other@example.test", role="student", groups=[], programs=[])
            hidden = Category(label="Hidden", status="hidden", groups=[], programs=[])
            category = Category(label="Visible", groups=[], programs=[])
            image = Image(name="visible", active=True, tile_sources="/api/tiles/42/image.dzi", thumb="/api/tiles/42/thumbnail.jpeg")
            secret = Image(name="hidden", active=True, category=hidden, tile_sources="/api/tiles/42/image.dzi", thumb="/api/tiles/42/thumbnail.jpeg")
            public = Board(name="public", visibility="public", owners=[users["student"]], groups=[], programs=[])
            private = Board(name="private", visibility="private", owners=[other], groups=[], programs=[])
            db.add_all([*users.values(), other, image, secret, public, private, category])
            await db.flush()
            items = [Marker(image=image, title=f"view-{i}", x=.1 + i * .2, y=.25, zoom=2, rotation=i * 10, owners=[users["student"]]) for i in range(3)]
            hidden_item = Marker(image=secret, title="secret", x=.5, y=.3, zoom=2, owners=[users["student"]])
            private_item = Marker(image=image, title="private", x=.5, y=.3, zoom=2, owners=[other])
            db.add_all([*items, hidden_item, private_item])
            await db.flush()
            for i, item in enumerate(items):
                item.thumb = f"/api/tiles/42/markers/{item.id}.jpg"
                pyvips.Image.black(8, 8).new_from_image([i * 70, 0, 0]).jpegsave(str(root / "markers" / f"{item.id}.jpg"))
                db.add(BoardMarker(board_id=public.id, marker_id=item.id, sort_order=i))
            db.add_all([BoardMarker(board_id=public.id, marker_id=hidden_item.id, sort_order=4), BoardMarker(board_id=private.id, marker_id=private_item.id)])
            await db.flush()
            caller = {"role": "admin"}
            app = FastAPI()
            app.include_router(collections.router, prefix="/api")
            app.include_router(images.router, prefix="/api")
            app.include_router(tile_order.router, prefix="/api")

            async def current_user():
                return users[caller["role"]]

            async def session():
                yield db

            app.dependency_overrides[auth.get_current_user] = current_user
            app.dependency_overrides[get_db] = session
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                yield NS(db=db, client=client, app=app, image=image, secret=secret, items=items, hidden=hidden_item, private=private_item, board=public, private_board=private, root=root, caller=caller, users=users, category=category)
        await transaction.rollback()
    await engine.dispose()


@pytest.mark.parametrize("operation", ["create", "replace", "append"])
@pytest.mark.parametrize("source", ["marker_ids", "source_board_id", "slots", "image_ids"])
async def test_membership_response_with_fresh_request_session(world, operation, source):
    image_id, secret_id = world.image.id, world.secret.id
    expected = [image_id, image_id]
    payload = {}
    if source == "marker_ids":
        payload[source] = [item.id for item in world.items[:2]]
    elif source == "source_board_id":
        payload[source] = world.board.id
        expected = [image_id, image_id, image_id, secret_id]
    elif source == "slots":
        payload[source] = [{"image_id": image_id, "viewport_state": VIEW} for _ in range(2)]
    else:
        payload[source] = [image_id]
        expected = [image_id]
    if operation != "create":
        baseline = await create(world, image_ids=[secret_id])
        if operation == "append":
            if source == "image_ids":
                payload[source].insert(0, secret_id)
            else:
                payload["slots"] = [
                    {"id": baseline["images"][0]["slot"]["id"], "image_id": secret_id},
                    *payload.get("slots", []),
                ]
            expected.insert(0, secret_id)
        payload["version"] = baseline["version"]

    async def fresh_session():
        async with AsyncSession(
            bind=world.db.bind, expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        ) as db:
            yield db

    user_id = world.users[world.caller["role"]].id

    async def fresh_user(db: AsyncSession = Depends(get_db)):
        return await db.get(User, user_id)

    world.app.dependency_overrides[get_db] = fresh_session
    world.app.dependency_overrides[auth.get_current_user] = fresh_user
    if operation == "create":
        response = await world.client.post("/api/collections", json={
            "name": "fresh session", "type": "sequence",
            # Filed rows must not be private (ck_collections_private_unfiled).
            "category_id": world.category.id, "visibility": "public", **payload,
        })
        assert response.status_code == 201, response.text
    else:
        response = await world.client.put(f"/api/collections/{baseline['id']}/images", json=payload)
        assert response.status_code == 200, response.text
    body = response.json()
    assert [member["id"] for member in body["images"]] == expected
    assert len({member["slot"]["id"] for member in body["images"]}) == len(expected)
    assert body["member_count"] == len(expected)
    fetched = await world.client.get(f"/api/collections/{body['id']}")
    assert fetched.status_code == 200, fetched.text
    assert [
        (member["id"], member["slot"]["id"], member["slot"]["viewport_state"])
        for member in fetched.json()["images"]
    ] == [
        (member["id"], member["slot"]["id"], member["slot"]["viewport_state"])
        for member in body["images"]
    ]


async def create(world, **payload):
    # Filed rows must not be private (ck_collections_private_unfiled).
    filing = (
        {"category_id": world.category.id, "visibility": "public"}
        if world.caller["role"] == "admin" else {}
    )
    result = await world.client.post("/api/collections", json={"name": "slots", "type": "sequence", **filing, **payload})
    assert result.status_code == 201, result.text
    return result.json()


async def test_slot_image_locks_follow_destination_scope(world, monkeypatch):
    events = []
    bump = collections.bump_scopes
    lock = collections.lock_scope_revision
    resolve = collections.resolve_slots

    async def scoped(db, keys):
        await bump(db, keys)
        events.append("scope")

    async def resolved(*args):
        assert events == ["scope"]
        events.append("images")
        return await resolve(*args)

    async def locked(db, key):
        revision = await lock(db, key)
        events.append("scope")
        return revision

    monkeypatch.setattr(collections, "bump_scopes", scoped)
    monkeypatch.setattr(collections, "lock_scope_revision", locked)
    monkeypatch.setattr(collections, "resolve_slots", resolved)
    result = await create(world, image_ids=[world.image.id])
    assert events == ["scope", "images"]
    events.clear()
    response = await world.client.put(f"/api/collections/{result['id']}/images", json={
        "version": result["version"], "image_ids": [world.image.id],
    })
    assert response.status_code == 200, response.text
    assert events == ["scope", "images"]


async def test_slot_replacement_preserves_tile_order_revision(world):
    result = await create(world, image_ids=[world.image.id])
    statement = select(TileOrderRevision.revision).where(
        TileOrderRevision.scope_key == world.category.id
    )
    revision = (await world.db.execute(statement)).scalar_one()
    response = await world.client.put(f"/api/collections/{result['id']}/images", json={
        "version": result["version"], "slots": [{"image_id": world.image.id}] * 2,
    })
    assert response.status_code == 200, response.text
    assert (await world.db.execute(statement)).scalar_one() == revision
    reordered = await world.client.put("/api/tile-order", json={
        "scope": {"parent_category_id": world.category.id},
        "expected_revision": revision,
        "items": [{"type": "collection", "id": result["id"]}],
    })
    assert reordered.status_code == 200, reordered.text


async def test_three_markers_same_image_are_independent_snapshots(world):
    result = await create(world, marker_ids=[item.id for item in world.items])
    assert [row["id"] for row in result["images"]] == [world.image.id] * 3
    slots = [row["slot"] for row in result["images"]]
    assert len({slot["id"] for slot in slots}) == 3
    assert result["member_count"] == 3
    assert [slot["label"] for slot in slots] == [item.title for item in world.items]
    assert [slot["viewport_state"]["x"] for slot in slots] == [item.x for item in world.items]
    for slot, item in zip(slots, world.items):
        path = urlsplit(slot["thumb"]).path
        assert slot_thumb_file(path).read_bytes() == (world.root / "markers" / f"{item.id}.jpg").read_bytes()
        token = parse_qs(urlsplit(slot["thumb"]).query)["tile_token"][0]
        validate_tile_token(token, 42, f"collection_slots/{slot['id']}.jpg")
    members = await world.client.get("/api/images/collections-map")
    assert members.status_code == 200
    assert len(members.json()[str(world.image.id)]) == 1
    graph = await world.client.get("/api/collections/graph?order=2")
    assert graph.status_code == 200
    image = next(row for row in graph.json()["images"] if row["id"] == world.image.id)
    assert image["collection_ids"] == [result["id"]]
    graph = await world.client.get(f"/api/collections/{result['id']}/graph?order=2")
    assert graph.status_code == 200
    assert len(graph.json()["images"]) == 1


async def test_board_source_and_invalid_slot_references(world):
    result = await create(world, source_board_id=world.board.id)
    assert [row["slot"]["label"] for row in result["images"]] == [item.title for item in [*world.items, world.hidden]]
    other = await create(world, image_ids=[world.image.id])
    url = f"/api/collections/{result['id']}/images"
    foreign = {"id": other["images"][0]["slot"]["id"], "image_id": world.image.id}
    denied = await world.client.put(url, json={"version": result["version"], "slots": [foreign]})
    assert denied.status_code == 422
    slot = {"id": result["images"][0]["slot"]["id"], "image_id": world.image.id}
    denied = await world.client.put(url, json={"version": result["version"], "slots": [slot, slot]})
    assert denied.status_code == 422


async def test_flag_disabled_on_existing_slots_returns_unique_images(world, monkeypatch):
    result = await create(world, image_ids=[world.image.id] * 3)
    monkeypatch.setattr(settings, "markers_enabled", False)
    response = await world.client.get(f"/api/collections/{result['id']}")
    assert response.status_code == 200
    assert len(response.json()["images"]) == response.json()["member_count"] == 1
    assert "slot" not in response.json()["images"][0]


async def test_sync_slot_viewports_occ_and_markers_unchanged(world):
    result = await create(world, type="synchronized", marker_ids=[item.id for item in world.items[:2]])
    before = [(item.x, item.y, item.zoom, item.rotation, item.title) for item in world.items]
    slot_id = result["images"][0]["slot"]["id"]
    response = await world.client.put(f"/api/collections/{result['id']}/viewport", json={"version": result["version"], "slot_viewports": {str(slot_id): VIEW}})
    assert response.status_code == 200, response.text
    assert response.json()["images"][0]["slot"]["viewport_state"] == VIEW
    assert response.json()["viewport_state"] == result["viewport_state"]
    assert response.json()["version"] == result["version"] + 1
    for item in world.items:
        await world.db.refresh(item)
    assert before == [(item.x, item.y, item.zoom, item.rotation, item.title) for item in world.items]
    stale = await world.client.put(f"/api/collections/{result['id']}/viewport", json={"version": result["version"], "slot_viewports": {str(slot_id): None}})
    assert stale.status_code == 409
    invalid = await world.client.put(f"/api/collections/{result['id']}/viewport", json={"version": response.json()["version"], "slot_viewports": {"999999999": VIEW}})
    assert invalid.status_code == 422


async def test_student_filters_slots_and_board_seeds(world):
    result = await create(world, visibility="public", marker_ids=[world.items[0].id, world.hidden.id, world.items[1].id])
    world.caller["role"] = "student"
    visible = await world.client.get(f"/api/collections/{result['id']}")
    assert visible.status_code == 200
    assert visible.json()["member_count"] == 2
    assert len(visible.json()["images"]) == 2
    seeded = await create(world, source_board_id=world.board.id)
    assert [row["slot"]["label"] for row in seeded["images"]] == [world.items[i].title for i in (0, 1, 2)]
    for item_id in (world.hidden.id, world.private.id):
        denied = await world.client.post("/api/collections", json={"name": "bad", "type": "sequence", "marker_ids": [item_id]})
        assert denied.status_code == 404
    denied = await world.client.post("/api/collections", json={"name": "bad", "type": "sequence", "source_board_id": world.private_board.id})
    assert denied.status_code == 404


async def test_flag_on_private_board_sources_are_404_for_non_owners(world, monkeypatch):
    """Epic #1975 §5/§7: with ``ACCESS_LEVELS_ENABLED`` seeding from
    another owner's private Board — or from a Marker visible only through
    it — is 404 for admins too."""
    monkeypatch.setattr(settings, "access_levels_enabled", True)
    # The world caller is the admin.
    filing = {"category_id": world.category.id, "visibility": "public"}
    denied = await world.client.post("/api/collections", json={
        "name": "bad", "type": "sequence",
        "source_board_id": world.private_board.id, **filing,
    })
    assert denied.status_code == 404
    denied = await world.client.post("/api/collections", json={
        "name": "bad", "type": "sequence",
        "marker_ids": [world.private.id], **filing,
    })
    assert denied.status_code == 404
    result = await create(world, marker_ids=[world.items[0].id])
    assert result["member_count"] == 1


async def test_legacy_matching_explicit_slot_override_and_cleanup(world):
    result = await create(world, marker_ids=[item.id for item in world.items])
    old_slots = [row["slot"] for row in result["images"]]
    url = f"/api/collections/{result['id']}/images"
    result2 = await world.client.put(url, json={"version": result["version"], "image_ids": [world.image.id] * 3})
    assert result2.status_code == 200, result2.text
    for old, row in zip(old_slots, result2.json()["images"]):
        new = row["slot"]
        assert {key: value for key, value in old.items() if key != "thumb"} == {key: value for key, value in new.items() if key != "thumb"}
        assert urlsplit(old["thumb"]).path == urlsplit(new["thumb"]).path
    kept = old_slots[1]
    updated = await world.client.put(url, json={"version": result2.json()["version"], "slots": [{"id": kept["id"], "image_id": world.image.id, "label": "edited"}]})
    assert updated.status_code == 200, updated.text
    assert updated.json()["images"][0]["slot"]["viewport_state"] == kept["viewport_state"]
    assert updated.json()["images"][0]["slot"]["label"] == "edited"
    assert not slot_thumb_file(urlsplit(old_slots[0]["thumb"]).path).exists()
    path = slot_thumb_file(urlsplit(kept["thumb"]).path)
    assert path.exists()
    deleted = await world.client.delete(f"/api/collections/{result['id']}")
    assert deleted.status_code == 204
    assert not path.exists()


@pytest.mark.parametrize("bulk", [False, True])
async def test_missing_source_regenerates_and_image_delete_keeps_thumbs(world, bulk):
    """Binning keeps slot thumbnails — restore needs them (#2084). Purge is
    the path that removes files (covered in test_recycle_bin_api_db.py)."""
    (world.root / "markers" / f"{world.items[0].id}.jpg").unlink()
    result = await create(world, marker_ids=[world.items[0].id])
    slot = result["images"][0]["slot"]
    path = slot_thumb_file(urlsplit(slot["thumb"]).path)
    assert pyvips.Image.new_from_file(str(path)).width == 320
    deleted = await world.client.request("DELETE", "/api/images/bulk", json={"image_ids": [world.image.id]}) if bulk else await world.client.delete(f"/api/images/{world.image.id}")
    assert deleted.status_code == 204, deleted.text
    assert path.exists()


async def test_replacement_clear_preserves_slots_and_labels(world):
    result = await create(world, marker_ids=[world.items[0].id])
    slot = result["images"][0]["slot"]
    paths = await image_slot_thumbs(world.db, [world.image.id], clear=True)
    await world.db.commit()
    await cleanup_slot_thumbs(paths)
    link = await world.db.get(CollectionImage, slot["id"])
    assert link is not None and link.viewport_state is None and link.thumb is None
    assert link.label == slot["label"]
    assert not slot_thumb_file(urlsplit(slot["thumb"]).path).exists()


async def test_replacement_without_snapshot_invalidates_old_version(world, monkeypatch):
    result = await create(world, image_ids=[world.image.id])
    monkeypatch.setattr(settings, "markers_enabled", False)
    await image_slot_thumbs(world.db, [world.image.id], clear=True)
    await world.db.commit()
    collection = await world.db.get(Collection, result["id"])
    await world.db.refresh(collection)
    assert collection.version == result["version"] + 1
    monkeypatch.setattr(settings, "markers_enabled", True)
    response = await world.client.put(f"/api/collections/{result['id']}/viewport", json={
        "version": result["version"],
        "slot_viewports": {str(result["images"][0]["slot"]["id"]): VIEW},
    })
    assert response.status_code == 409


async def test_replacement_rechecks_blank_slots_after_viewport_save(world, monkeypatch):
    result = await create(world, image_ids=[world.image.id])
    slot_id = result["images"][0]["slot"]["id"]
    thumb = f"/api/tiles/42/collection_slots/{slot_id}.jpg"
    directory = world.root / "collection_slots"
    directory.mkdir()
    slot_thumb_file(thumb).write_bytes(b"racing snapshot")
    execute = world.db.execute
    scanned = False

    async def interleave(statement, *args, **kwargs):
        nonlocal scanned
        response = await execute(statement, *args, **kwargs)
        if not scanned and statement.is_select and statement.column_descriptions[0].get("entity") is CollectionImage:
            scanned = True
            response = response.freeze()()
            await execute(update(CollectionImage).where(CollectionImage.id == slot_id)
                          .values(viewport_state=VIEW, thumb=thumb)
                          .execution_options(synchronize_session=False))
            await execute(update(Collection).where(Collection.id == result["id"])
                          .values(version=Collection.version + 1)
                          .execution_options(synchronize_session=False))
        return response

    monkeypatch.setattr(world.db, "execute", interleave)
    paths = await image_slot_thumbs(world.db, [world.image.id], clear=True)
    assert scanned
    assert paths == [thumb]
    await world.db.commit()
    row = (await execute(select(CollectionImage).where(CollectionImage.id == slot_id)
                         .execution_options(populate_existing=True))).scalar_one()
    assert row.viewport_state is None and row.thumb is None
    await cleanup_slot_thumbs(paths)
    assert not slot_thumb_file(thumb).exists()


@pytest.mark.parametrize("count, status", [(0, 201), (1, 201), (2, 201), (4, 201), (5, 422)])
@pytest.mark.parametrize("field", ["slots", "image_ids"])
async def test_synchronized_caps_count_slots(world, count, status, field):
    response = await world.client.post("/api/collections", json={
        "name": "caps", "type": "synchronized", "category_id": world.category.id,
        "visibility": "public",
        field: ([{"image_id": world.image.id}] if field == "slots" else [world.image.id]) * count,
    })
    assert response.status_code == status, response.text
    if status == 201:
        assert len(response.json()["images"]) == count


@pytest.mark.parametrize("source", ["markers", "board"])
@pytest.mark.parametrize("count,status", [(0, 422), (1, 422), (2, 201), (4, 201), (5, 422)])
async def test_synchronized_seed_minimum_only_applies_on_create(world, source, count, status):
    ids = [world.items[0].id] * count
    if source == "markers":
        payload = {"marker_ids": ids}
    else:
        links = (await world.db.execute(select(BoardMarker).where(
            BoardMarker.board_id == world.board.id
        ))).scalars().all()
        for link in links:
            await world.db.delete(link)
        for index in range(count):
            item = Marker(image=world.image, title=f"seed-{index}", x=.5, y=.3,
                           zoom=2, owners=[world.users["student"]])
            world.db.add(item)
            await world.db.flush()
            world.db.add(BoardMarker(board_id=world.board.id, marker_id=item.id,
                                     sort_order=index))
        await world.db.commit()
        payload = {"source_board_id": world.board.id}
    response = await world.client.post("/api/collections", json={
        "name": "seeded", "type": "synchronized", "category_id": world.category.id,
        "visibility": "public",
        **payload,
    })
    assert response.status_code == status, response.text
    current = await create(world, type="synchronized", slots=[])
    response = await world.client.put(f"/api/collections/{current['id']}/images", json={
        "version": current["version"], **payload,
    })
    assert response.status_code == (422 if count > 4 else 200), response.text


async def test_synchronized_slot_edits_support_add_remove_and_undo(world):
    current = await create(world, type="synchronized", slots=[])
    for count in (1, 2, 1, 0, 1, 2):
        response = await world.client.put(f"/api/collections/{current['id']}/images", json={
            "version": current["version"],
            "slots": [{"image_id": world.image.id}] * count,
        })
        assert response.status_code == 200, response.text
        current = response.json()
        assert len(current["images"]) == count


async def test_student_reorder_is_by_slot_identity_and_preserves_hidden(world):
    result = await create(world, image_ids=[world.image.id] * 21)
    collection = await world.db.get(Collection, result["id"])
    collection.owners = [world.users["student"]]
    await world.db.commit()
    world.caller["role"] = "student"
    slots = [{"id": row["slot"]["id"], "image_id": row["id"]} for row in reversed(result["images"])]
    url = f"/api/collections/{result['id']}/images"
    reordered = await world.client.put(url, json={"version": result["version"], "slots": slots})
    assert reordered.status_code == 200, reordered.text
    added = await world.client.put(url, json={"version": reordered.json()["version"], "slots": [*slots[:20], {"image_id": world.image.id}]})
    assert added.status_code == 422


async def test_hidden_slot_survives_student_replacement(world):
    result = await create(world, marker_ids=[world.items[0].id, world.hidden.id, world.items[1].id])
    collection = await world.db.get(Collection, result["id"])
    collection.owners = [world.users["student"]]
    await world.db.commit()
    hidden_id = result["images"][1]["slot"]["id"]
    world.caller["role"] = "student"
    kept = result["images"][0]
    updated = await world.client.put(f"/api/collections/{result['id']}/images", json={"version": result["version"], "slots": [{"id": kept["slot"]["id"], "image_id": kept["id"]}]})
    assert updated.status_code == 200, updated.text
    assert updated.json()["member_count"] == 1
    assert await world.db.get(CollectionImage, hidden_id) is not None


async def test_source_changes_regenerate_original_snapshot(world):
    result = await create(world, marker_ids=[world.items[0].id])
    link = await world.db.get(CollectionImage, result["images"][0]["slot"]["id"])
    original_view = dict(link.viewport_state)
    world.items[0].x += .2
    await world.db.commit()
    await finish_slot_changes(world.db, [], [SlotPlan(link, original_view, link.label, render=True, source=world.items[0].thumb)])
    assert link.viewport_state == original_view
    assert pyvips.Image.new_from_file(str(slot_thumb_file(link.thumb))).width == 320


async def test_flag_off_response_shape_legacy_payloads_and_caps(world, monkeypatch):
    monkeypatch.setattr(settings, "markers_enabled", False)
    result = await create(world, image_ids=[world.image.id])
    assert "slot" not in result["images"][0]
    assert result["viewport_state"] == {}
    with pytest.raises(ValidationError):
        CollectionImagesUpdate(version=1)
    monkeypatch.setattr(settings, "markers_enabled", True)
    too_many = await world.client.post("/api/collections", json={"name": "bad", "type": "synchronized", "marker_ids": [world.items[0].id] * 5})
    assert too_many.status_code == 422
    world.caller["role"] = "student"
    too_many = await world.client.post("/api/collections", json={"name": "bad", "type": "sequence", "marker_ids": [world.items[0].id] * 21})
    assert too_many.status_code == 422


async def test_migration_preserves_members_and_collection_viewport():
    if not DB_URL:
        pytest.skip("TEST_DATABASE_URL not set")
    migration = importlib.import_module("app.migrations.versions.0047_collection_image_slots")
    engine = create_async_engine(DB_URL)
    async with engine.connect() as connection:
        transaction = await connection.begin()
        schema = f"slot_migration_{uuid4().hex}"
        await connection.execute(text(f'CREATE SCHEMA "{schema}"'))
        await connection.execute(text(f'SET LOCAL search_path TO "{schema}"'))
        await connection.execute(text("CREATE TABLE collections (id integer PRIMARY KEY, viewport_state jsonb)"))
        await connection.execute(text("CREATE TABLE images (id integer PRIMARY KEY)"))
        await connection.execute(text("CREATE TABLE collection_images (collection_id integer REFERENCES collections(id) ON DELETE CASCADE, image_id integer REFERENCES images(id) ON DELETE CASCADE, sort_order integer NOT NULL DEFAULT 0, PRIMARY KEY(collection_id,image_id))"))
        await connection.execute(text("CREATE INDEX idx_collection_images_order ON collection_images(collection_id,sort_order)"))
        await connection.execute(text("INSERT INTO collections VALUES (1, CAST(:viewport AS jsonb))"), {"viewport": '{"7":{"zoom":2}}'})
        await connection.execute(text("INSERT INTO images VALUES (7),(8)"))
        await connection.execute(text("INSERT INTO collection_images VALUES (1,7,0),(1,8,1)"))

        def upgrade(sync):
            with Operations.context(MigrationContext.configure(sync)):
                migration.upgrade()

        def downgrade(sync):
            with Operations.context(MigrationContext.configure(sync)):
                migration.downgrade()

        await connection.run_sync(upgrade)
        rows = (await connection.execute(text("SELECT id,collection_id,image_id,sort_order,viewport_state FROM collection_images ORDER BY sort_order"))).all()
        assert [(row.collection_id, row.image_id, row.sort_order, row.viewport_state) for row in rows] == [(1, 7, 0, None), (1, 8, 1, None)]
        assert len({row.id for row in rows}) == 2
        assert (await connection.execute(text("SELECT viewport_state FROM collections"))).scalar_one() == {"7": {"zoom": 2}}
        await connection.execute(text("INSERT INTO collection_images(collection_id,image_id,sort_order) VALUES (1,7,9)"))
        await connection.run_sync(downgrade)
        assert (await connection.execute(text("SELECT collection_id,image_id,sort_order FROM collection_images ORDER BY sort_order"))).all() == [(1, 7, 0), (1, 8, 1)]
        await transaction.rollback()
    await engine.dispose()
