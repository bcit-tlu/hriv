"""Real PostgreSQL schema and cascade checks; requires a migrated test DB."""

import os
from uuid import uuid4

import pytest
from sqlalchemy import delete, inspect, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models import (
    Board, BoardMarker, Image, Marker, Program, User, marker_favourites,
)
from app.routers.users import _delete_sole_owned_markers_and_boards

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
pytestmark = pytest.mark.skipif(not DB_URL, reason="TEST_DATABASE_URL not set")


@pytest.fixture
async def db():
    engine = create_async_engine(DB_URL)
    async with engine.connect() as connection:
        transaction = await connection.begin()
        async with AsyncSession(bind=connection, expire_on_commit=False) as session:
            yield session
        await transaction.rollback()
    await engine.dispose()


async def test_migrated_schema_and_constraint(db) -> None:
    connection = await db.connection()
    tables = await connection.run_sync(lambda conn: inspect(conn).get_table_names())
    assert set(tables) >= {
        "markers", "marker_owners", "marker_favourites", "boards",
        "board_owners", "board_programs", "board_groups", "board_markers",
    }
    checks = await connection.run_sync(
        lambda conn: inspect(conn).get_check_constraints("boards")
    )
    assert any(c["name"] == "ck_boards_visibility" for c in checks)
    with pytest.raises(IntegrityError):
        async with db.begin_nested():
            await db.execute(text("INSERT INTO boards (name, visibility) VALUES ('bad', 'invalid')"))


async def test_image_cascades(db) -> None:
    image = Image(name="marker-test", thumb="", tile_sources="")
    board = Board(name="board-test")
    db.add_all([image, board])
    await db.flush()
    bookmark = Marker(image_id=image.id, title="point", x=0.2, y=0.4, zoom=2)
    db.add(bookmark)
    await db.flush()
    db.add(BoardMarker(board_id=board.id, marker_id=bookmark.id))
    await db.flush()
    assert await db.scalar(select(BoardMarker.marker_id)) == bookmark.id
    assert await db.scalar(select(Marker.id)) == bookmark.id
    await db.execute(delete(Image).where(Image.id == image.id))
    assert await db.scalar(select(Marker.id)) is None
    assert await db.scalar(select(BoardMarker.marker_id)) is None
    assert await db.scalar(select(Board.id)) == board.id


@pytest.mark.parametrize("bulk", [False, True])
async def test_departing_owners_cleanup(db, bulk) -> None:
    suffix = uuid4().hex
    users = [
        User(name=f"owner-{i}", email=f"{suffix}-{i}@example.test", role="student")
        for i in range(3)
    ]
    program = Program(name=f"program-{suffix}")
    image = Image(name="test", thumb="", tile_sources="")
    db.add_all([*users, program, image])
    await db.flush()
    departing = users[:2] if bulk else users[:1]
    boards = [
        Board(name="sole", owners=departing, created_by_user_id=users[0].id),
        Board(name="co-owned", owners=[*departing, users[2]], created_by_user_id=users[0].id),
        Board(name="program", owners=departing, owner_program_id=program.id, created_by_user_id=users[0].id),
        Board(name="orphan", owners=[]),
    ]
    bookmarks = [
        Marker(image_id=image.id, title="sole", x=0, y=0, zoom=1, owners=departing),
        Marker(image_id=image.id, title="shared", x=0, y=0, zoom=1, owners=[*departing, users[2]]),
    ]
    db.add_all([*boards, *bookmarks])
    await db.flush()
    await _delete_sole_owned_markers_and_boards(db, {u.id for u in departing})
    await db.flush()
    await db.execute(delete(User).where(User.id.in_([u.id for u in departing])))
    await db.flush()
    assert set((await db.scalars(select(Board.name))).all()) == {"co-owned", "program", "orphan"}
    assert (await db.scalars(select(Marker.title))).all() == ["shared"]
    assert await db.scalar(select(Board.created_by_user_id).where(Board.name == "co-owned")) is None
    await db.execute(delete(Program).where(Program.id == program.id))
    assert await db.scalar(select(Board.id).where(Board.name == "program")) is not None
    await db.execute(delete(Board).where(Board.name == "co-owned"))
    assert await db.scalar(select(Marker.title)) == "shared"


async def test_empty_cleanup(db) -> None:
    await _delete_sole_owned_markers_and_boards(db, set())
    await _delete_sole_owned_markers_and_boards(db, {-1})


async def test_departing_co_owner_prunes_unbacked_pointers(db) -> None:
    suffix = uuid4().hex
    author = User(name="author", email=f"{suffix}-a@example.test", role="instructor")
    departing = User(name="departing", email=f"{suffix}-d@example.test", role="student")
    staying = User(name="staying", email=f"{suffix}-s@example.test", role="student")
    image = Image(name="ptr-clean", thumb="", tile_sources="")
    db.add_all([author, departing, staying, image])
    await db.flush()
    auth_board = Board(name="auth", owners=[author], visibility="public")
    shared_board = Board(name="shared", owners=[departing, staying], visibility="private")
    marker = Marker(image_id=image.id, title="pt", x=0.5, y=0.5, zoom=2, owners=[author])
    db.add_all([auth_board, shared_board, marker])
    await db.flush()
    db.add_all([
        BoardMarker(board_id=auth_board.id, marker_id=marker.id, is_pointer=False),
        BoardMarker(board_id=shared_board.id, marker_id=marker.id, is_pointer=True),
    ])
    await db.execute(
        marker_favourites.insert().values(user_id=departing.id, marker_id=marker.id)
    )
    await db.flush()

    await _delete_sole_owned_markers_and_boards(db, {departing.id})
    await db.flush()
    remaining_boards = set((await db.scalars(
        select(BoardMarker.board_id).where(BoardMarker.marker_id == marker.id)
    )).all())
    assert remaining_boards == {auth_board.id}


async def test_departing_user_ignores_unrelated_pointers_on_other_boards(db) -> None:
    """Regression (#2070): when Bob's Board holds a pointer to departing Alice's
    Marker AND a pointer to third-party Charlie's Marker, deleting Alice must
    not scan or require locks on Charlie's Board (no 409)."""
    suffix = uuid4().hex
    alice = User(name="alice", email=f"{suffix}-alice@example.test", role="instructor")
    bob = User(name="bob", email=f"{suffix}-bob@example.test", role="student")
    charlie = User(name="charlie", email=f"{suffix}-charlie@example.test", role="instructor")
    image = Image(name="unrelated-ptr", thumb="", tile_sources="")
    db.add_all([alice, bob, charlie, image])
    await db.flush()
    alice_board = Board(name="alice-b", owners=[alice], visibility="public")
    bob_board = Board(name="bob-b", owners=[bob], visibility="private")
    charlie_board = Board(name="charlie-b", owners=[charlie], visibility="public")
    m_alice = Marker(image_id=image.id, title="m-alice", x=0.2, y=0.2, zoom=2, owners=[alice])
    m_charlie = Marker(image_id=image.id, title="m-charlie", x=0.4, y=0.4, zoom=2, owners=[charlie])
    db.add_all([alice_board, bob_board, charlie_board, m_alice, m_charlie])
    await db.flush()
    await db.execute(marker_favourites.insert(), [
        {"user_id": bob.id, "marker_id": m_alice.id},
        {"user_id": bob.id, "marker_id": m_charlie.id},
    ])
    db.add_all([
        BoardMarker(board_id=alice_board.id, marker_id=m_alice.id, is_pointer=False),
        BoardMarker(board_id=charlie_board.id, marker_id=m_charlie.id, is_pointer=False),
        BoardMarker(board_id=bob_board.id, marker_id=m_alice.id, is_pointer=True),
        BoardMarker(board_id=bob_board.id, marker_id=m_charlie.id, is_pointer=True),
    ])
    await db.flush()

    await _delete_sole_owned_markers_and_boards(db, {alice.id})
    await db.flush()
    await db.execute(delete(User).where(User.id == alice.id))
    await db.flush()
    assert await db.get(Marker, m_alice.id) is None
    assert await db.get(Marker, m_charlie.id) is not None
    bob_links = (await db.scalars(
        select(BoardMarker.marker_id).where(BoardMarker.board_id == bob_board.id)
    )).all()
    assert bob_links == [m_charlie.id]


async def test_migration_0054_upgrade_and_downgrade(db) -> None:
    import importlib
    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    mod = importlib.import_module("app.migrations.versions.0054_marker_favourites")
    assert len(mod.revision) <= 32

    def run_op(conn, fn):
        ctx = MigrationContext.configure(conn)
        with Operations.context(ctx):
            fn()

    connection = await db.connection()
    await connection.run_sync(lambda conn: run_op(conn, mod.downgrade))

    suffix = uuid4().hex
    u1 = User(name="u1", email=f"{suffix}-1@example.test", role="instructor")
    u2 = User(name="u2", email=f"{suffix}-2@example.test", role="student")
    u3 = User(name="u3", email=f"{suffix}-3@example.test", role="instructor")
    img = Image(name="mig-img", thumb="", tile_sources="")
    db.add_all([u1, u2, u3, img])
    await db.flush()
    b_inst = Board(name="inst", owners=[u1], visibility="public")
    b_stud = Board(name="stud", owners=[u2], visibility="private")
    db.add_all([b_inst, b_stud])
    await db.flush()

    res = await db.execute(text(
        "INSERT INTO markers (image_id, title, x, y, zoom, favourite, created_by_user_id) "
        "VALUES (:img, 'owned_fav', 0.1, 0.1, 2, true, :u1), "
        "(:img, 'creator_fav', 0.2, 0.2, 2, true, :u3), "
        "(:img, 'unfav', 0.3, 0.3, 2, false, :u1) "
        "RETURNING id"
    ), {"img": img.id, "u1": u1.id, "u3": u3.id})
    m_owned, m_creator, m_unfav = [row[0] for row in res.fetchall()]
    await db.execute(text(
        "INSERT INTO marker_owners (marker_id, user_id) VALUES (:m1, :u1), (:m1, :u2), (:m3, :u1)"
    ), {"m1": m_owned, "m3": m_unfav, "u1": u1.id, "u2": u2.id})
    await db.execute(text(
        "INSERT INTO board_markers (board_id, marker_id, sort_order) VALUES "
        "(:bi, :m1, 0), (:bi, :m2, 1), (:bi, :m3, 2)"
    ), {"bi": b_inst.id, "m1": m_owned, "m2": m_creator, "m3": m_unfav})

    await connection.run_sync(lambda conn: run_op(conn, mod.upgrade))

    fav_pairs = set((await db.execute(
        select(marker_favourites.c.user_id, marker_favourites.c.marker_id)
    )).all())
    assert fav_pairs == {(u1.id, m_owned), (u2.id, m_owned), (u3.id, m_creator)}

    # Add a non-owner student pointer on ``m_unfav``, then verify downgrade
    # strips ``is_pointer = true`` links so they never become authoritative.
    await db.execute(
        marker_favourites.insert().values(user_id=u2.id, marker_id=m_unfav)
    )
    await db.execute(text(
        "INSERT INTO board_markers (board_id, marker_id, sort_order, is_pointer) "
        "VALUES (:bs, :m3, 0, true)"
    ), {"bs": b_stud.id, "m3": m_unfav})

    await connection.run_sync(lambda conn: run_op(conn, mod.downgrade))

    pointer_survived = await db.scalar(text(
        "SELECT COUNT(*) FROM board_markers WHERE board_id = :bs AND marker_id = :m3"
    ), {"bs": b_stud.id, "m3": m_unfav})
    assert pointer_survived == 0
    downgraded = dict((await db.execute(text(
        "SELECT id, favourite FROM markers WHERE id IN (:m1, :m2, :m3)"
    ), {"m1": m_owned, "m2": m_creator, "m3": m_unfav})).all())
    assert downgraded == {m_owned: True, m_creator: True, m_unfav: False}

    await connection.run_sync(lambda conn: run_op(conn, mod.upgrade))
