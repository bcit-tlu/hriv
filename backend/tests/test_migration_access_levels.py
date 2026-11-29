"""PostgreSQL tests for ``0051_access_levels`` (epic #1975).

Runs the real ``upgrade()``/``downgrade()`` inside a scratch schema whose
tables mirror the ``0050`` shape (``boards`` has no ``hidden``), with
fixture rows covering every line of the epic's section-12 mapping table:
mixed-role co-owners, program-owned and ownerless items, private+hidden
rows, a filed collection owned only by a student, and Restricted with an
empty scope. The same fixture also drives ``apply_legacy_access_model``
(the admin-import path) so the migration and the import replay are tested
against the same table.

Run with ``TEST_DATABASE_URL`` pointing at a migrated database; skipped
otherwise.
"""

import importlib
import os
import uuid

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.access_levels import apply_legacy_access_model

migration = importlib.import_module("app.migrations.versions.0051_access_levels")

DB_URL = os.environ.get("TEST_DATABASE_URL", "")

requires_db = pytest.mark.skipif(
    not DB_URL, reason="TEST_DATABASE_URL not set (needs PostgreSQL)",
)

# users: 1 admin, 2 instructor, 3 student, 4 staff.
USERS = [(1, "admin"), (2, "instructor"), (3, "student"), (4, "staff")]

# (id, visibility, hidden, category_id, owner_program_id,
#  owner_user_ids, program_scope, group_scope,
#  expected_visibility, expected_hidden, expected_version)
COLLECTION_FIXTURE = [
    # Section 12, rule 1 — private with a curatorial or absent owner →
    # Hidden (audience public). A student who could not see the private
    # row still cannot see it (hidden drops out for non-owner students),
    # and an owner keeps access — no student's access changes.
    (1, "private", False, None, None, [], [], [], "public", True, 2),       # ownerless
    (2, "private", False, None, None, [1], [], [], "public", True, 2),     # admin owner
    (3, "private", False, None, None, [2], [], [], "public", True, 2),     # instructor owner
    (4, "private", False, None, 10, [], [], [], "public", True, 2),        # program-owned
    (5, "private", False, None, None, [3, 2], [], [], "public", True, 2),  # mixed roles
    (6, "private", True, None, None, [1], [], [], "public", True, 2),      # private+hidden
    # Rule 2 — private, owned only by students/staff, filed in a category →
    # Hidden, stays filed.
    (7, "private", False, 100, None, [3], [], [], "public", True, 2),
    (8, "private", False, 100, None, [4], [], [], "public", True, 2),
    (9, "private", True, 100, None, [3], [], [], "public", True, 2),
    # Rule 3 — private, owned only by students/staff, not filed → stays
    # Private with the flag cleared (the one deliberate access change).
    # Only the row that stored hidden=true has anything to change, so only
    # it bumps version.
    (10, "private", False, None, None, [3], [], [], "private", False, 1),
    (11, "private", True, None, None, [4], [], [], "private", False, 2),
    # Rule 4 — restricted with an empty scope → Public (hidden unchanged);
    # it was already visible to all students.
    (12, "restricted", False, None, None, [3], [], [], "public", False, 2),
    (13, "restricted", True, None, None, [3], [], [], "public", True, 2),
    # Everything else unchanged.
    (14, "restricted", False, None, None, [3], [10], [], "restricted", False, 1),
    (15, "restricted", False, None, None, [3], [], [20], "restricted", False, 1),
    (16, "public", False, 100, None, [3], [], [], "public", False, 1),
    (17, "public", True, 100, None, [3], [], [], "public", True, 1),
]

# (id, visibility, owner_program_id, owner_user_ids, program_scope,
#  group_scope, expected_visibility, expected_hidden, expected_version)
BOARD_FIXTURE = [
    (1, "private", None, [1], [], [], "public", True, 2),
    (2, "private", None, [], [], [], "public", True, 2),
    (3, "private", 10, [], [], [], "public", True, 2),
    (4, "private", None, [3, 2], [], [], "public", True, 2),
    (5, "private", None, [3], [], [], "private", False, 1),
    (6, "restricted", None, [3], [], [], "public", False, 2),
    (7, "restricted", None, [3], [10], [], "restricted", False, 1),
    (8, "public", None, [3], [], [], "public", False, 1),
]

async def _scratch_schema(engine, board_hidden: bool) -> str:
    """Create the 0050/0051-shaped scratch schema and return its name."""
    schema = f"mig1980_{uuid.uuid4().hex[:10]}"
    boards_hidden = ", hidden BOOLEAN NOT NULL DEFAULT false" if board_hidden else ""
    ddl = [
        f"CREATE SCHEMA {schema}",
        f"SET search_path TO {schema}",
        "CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT)",
        (
            "CREATE TABLE collections (id INTEGER PRIMARY KEY, "
            "visibility TEXT, hidden BOOLEAN NOT NULL DEFAULT false, "
            "category_id INTEGER, owner_program_id INTEGER, "
            "version INTEGER NOT NULL DEFAULT 1)"
        ),
        "CREATE TABLE collection_owners (collection_id INTEGER, user_id INTEGER)",
        "CREATE TABLE collection_programs (collection_id INTEGER, program_id INTEGER)",
        "CREATE TABLE collection_groups (collection_id INTEGER, group_id INTEGER)",
        (
            "CREATE TABLE boards (id INTEGER PRIMARY KEY, visibility TEXT, "
            "owner_program_id INTEGER, version INTEGER NOT NULL DEFAULT 1"
            f"{boards_hidden})"
        ),
        "CREATE TABLE board_owners (board_id INTEGER, user_id INTEGER)",
        "CREATE TABLE board_programs (board_id INTEGER, program_id INTEGER)",
        "CREATE TABLE board_groups (board_id INTEGER, group_id INTEGER)",
        (
            "CREATE TABLE browse_state (id INTEGER PRIMARY KEY, "
            "revision BIGINT NOT NULL, updated_at TIMESTAMPTZ DEFAULT now())"
        ),
        "INSERT INTO browse_state (id, revision) VALUES (1, 7)",
    ]
    async with engine.connect() as conn:
        for statement in ddl:
            await conn.execute(sa.text(statement))
        await conn.commit()
    return schema


async def _seed_fixture(engine, schema: str) -> None:
    async with engine.connect() as conn:
        await conn.execute(sa.text(f"SET search_path TO {schema}"))
        for user_id, role in USERS:
            await conn.execute(
                sa.text("INSERT INTO users (id, role) VALUES (:i, :r)"),
                {"i": user_id, "r": role},
            )
        for row in COLLECTION_FIXTURE:
            cid, vis, hidden, cat, prog, owners, progs, groups, *_ = row
            await conn.execute(
                sa.text(
                    "INSERT INTO collections (id, visibility, hidden, "
                    "category_id, owner_program_id, version) "
                    "VALUES (:i, :v, :h, :c, :p, 1)"
                ),
                {"i": cid, "v": vis, "h": hidden, "c": cat, "p": prog},
            )
            for uid in owners:
                await conn.execute(
                    sa.text("INSERT INTO collection_owners VALUES (:c, :u)"),
                    {"c": cid, "u": uid},
                )
            for pid in progs:
                await conn.execute(
                    sa.text("INSERT INTO collection_programs VALUES (:c, :p)"),
                    {"c": cid, "p": pid},
                )
            for gid in groups:
                await conn.execute(
                    sa.text("INSERT INTO collection_groups VALUES (:c, :g)"),
                    {"c": cid, "g": gid},
                )
        for row in BOARD_FIXTURE:
            bid, vis, prog, owners, progs, groups, *_ = row
            await conn.execute(
                sa.text(
                    "INSERT INTO boards (id, visibility, owner_program_id, "
                    "version) VALUES (:i, :v, :p, 1)"
                ),
                {"i": bid, "v": vis, "p": prog},
            )
            for uid in owners:
                await conn.execute(
                    sa.text("INSERT INTO board_owners VALUES (:b, :u)"),
                    {"b": bid, "u": uid},
                )
            for pid in progs:
                await conn.execute(
                    sa.text("INSERT INTO board_programs VALUES (:b, :p)"),
                    {"b": bid, "p": pid},
                )
            for gid in groups:
                await conn.execute(
                    sa.text("INSERT INTO board_groups VALUES (:b, :g)"),
                    {"b": bid, "g": gid},
                )
        await conn.commit()


async def _drop_schema(engine, schema: str) -> None:
    async with engine.connect() as conn:
        await conn.execute(sa.text(f"DROP SCHEMA {schema} CASCADE"))
        await conn.execute(sa.text("SET search_path TO public"))
        await conn.commit()


def _expected(fixture) -> dict[int, tuple]:
    return {row[0]: row[-3:] for row in fixture}


@requires_db
async def test_upgrade_converts_every_section_12_line() -> None:
    engine = create_async_engine(DB_URL)
    schema = await _scratch_schema(engine, board_hidden=False)
    try:
        await _seed_fixture(engine, schema)

        def run(sync_conn) -> None:
            sync_conn.execute(sa.text(f"SET search_path TO {schema}"))
            context = MigrationContext.configure(sync_conn)
            with Operations.context(context):
                migration.upgrade()

        async with engine.connect() as conn:
            await conn.run_sync(run)
            await conn.commit()

        async with engine.connect() as conn:
            await conn.execute(sa.text(f"SET search_path TO {schema}"))
            collections = (await conn.execute(sa.text(
                "SELECT id, visibility, hidden, version FROM collections ORDER BY id"
            ))).all()
            assert {r[0]: r[1:] for r in collections} == _expected(COLLECTION_FIXTURE)
            # Filed rows that mapped to Hidden keep their category.
            assert (await conn.execute(sa.text(
                "SELECT count(*) FROM collections WHERE id IN (7, 8, 9) "
                "AND category_id = 100"
            ))).scalar_one() == 3
            boards = (await conn.execute(sa.text(
                "SELECT id, visibility, hidden, version FROM boards ORDER BY id"
            ))).all()
            assert {r[0]: r[1:] for r in boards} == _expected(BOARD_FIXTURE)
            # The browse revision bumped once (7 → 8).
            assert (await conn.execute(sa.text(
                "SELECT revision FROM browse_state WHERE id = 1"
            ))).scalar_one() == 8
            # Every private row that became public is hidden — no student
            # can see anything after the migration they could not see
            # before (hidden drops out for non-owner students; owners keep
            # access through either shape).
            assert (await conn.execute(sa.text(
                "SELECT count(*) FROM collections "
                "WHERE visibility = 'public' AND NOT hidden AND id <= 11"
            ))).scalar_one() == 0
            # The CHECK constraints reject the new illegal combinations.
            with pytest.raises(IntegrityError):
                async with conn.begin_nested():
                    await conn.execute(sa.text(
                        "INSERT INTO collections (id, visibility, hidden) "
                        "VALUES (99, 'private', true)"
                    ))
            with pytest.raises(IntegrityError):
                async with conn.begin_nested():
                    await conn.execute(sa.text(
                        "INSERT INTO collections (id, visibility, category_id) "
                        "VALUES (98, 'private', 100)"
                    ))
            with pytest.raises(IntegrityError):
                async with conn.begin_nested():
                    await conn.execute(sa.text(
                        "INSERT INTO boards (id, visibility, hidden) "
                        "VALUES (99, 'private', true)"
                    ))
    finally:
        await _drop_schema(engine, schema)
        await engine.dispose()


@requires_db
async def test_import_replay_matches_migration_fixture() -> None:
    """``apply_legacy_access_model`` produces the section-12 outcome on the
    same fixture — the import path and the migration share the mapping."""
    engine = create_async_engine(DB_URL)
    schema = await _scratch_schema(engine, board_hidden=True)
    try:
        await _seed_fixture(engine, schema)

        async with engine.connect() as conn:
            await conn.execute(sa.text(f"SET search_path TO {schema}"))
            session = AsyncSession(bind=conn)
            await apply_legacy_access_model(session)
            # A session bound to an existing connection flushes on commit;
            # the outer connection holds the transaction.
            await conn.commit()

        async with engine.connect() as conn:
            await conn.execute(sa.text(f"SET search_path TO {schema}"))
            collections = (await conn.execute(sa.text(
                "SELECT id, visibility, hidden, version FROM collections ORDER BY id"
            ))).all()
            assert {r[0]: r[1:] for r in collections} == _expected(COLLECTION_FIXTURE)
            boards = (await conn.execute(sa.text(
                "SELECT id, visibility, hidden, version FROM boards ORDER BY id"
            ))).all()
            assert {r[0]: r[1:] for r in boards} == _expected(BOARD_FIXTURE)
    finally:
        await _drop_schema(engine, schema)
        await engine.dispose()


@requires_db
async def test_downgrade_hides_boards_before_dropping_column() -> None:
    """Downgrade restores the schema without giving students access: hidden
    Boards become private before ``boards.hidden`` is dropped."""
    engine = create_async_engine(DB_URL)
    schema = await _scratch_schema(engine, board_hidden=False)
    try:
        await _seed_fixture(engine, schema)

        def run(sync_conn) -> None:
            sync_conn.execute(sa.text(f"SET search_path TO {schema}"))
            context = MigrationContext.configure(sync_conn)
            with Operations.context(context):
                migration.upgrade()
                migration.downgrade()

        async with engine.connect() as conn:
            await conn.run_sync(run)
            await conn.commit()

        async with engine.connect() as conn:
            await conn.execute(sa.text(f"SET search_path TO {schema}"))
            # Hidden Boards (public+hidden after upgrade) went private:
            # students see nothing after downgrade they could not see
            # before.
            boards = (await conn.execute(sa.text(
                "SELECT id, visibility FROM boards ORDER BY id"
            ))).all()
            assert {r[0]: r[1] for r in boards} == {
                1: "private", 2: "private", 3: "private", 4: "private",
                5: "private", 6: "public", 7: "restricted", 8: "public",
            }
            # The column is gone and the constraints dropped.
            columns = (await conn.execute(sa.text(
                "SELECT column_name FROM information_schema.columns "
                "WHERE table_schema = :s AND table_name = 'boards'"
            ), {"s": schema})).all()
            assert "hidden" not in {r[0] for r in columns}
            constraints = (await conn.execute(sa.text(
                "SELECT constraint_name FROM information_schema.table_constraints "
                "WHERE table_schema = :s AND constraint_type = 'CHECK'"
            ), {"s": schema})).all()
            assert not {
                "ck_boards_private_not_hidden",
                "ck_collections_private_not_hidden",
                "ck_collections_private_unfiled",
            } & {r[0] for r in constraints}
            # Collection rows are left as they are (older code honours
            # collections.hidden already).
            assert (await conn.execute(sa.text(
                "SELECT count(*) FROM collections "
                "WHERE visibility = 'public' AND hidden"
            ))).scalar_one() > 0
    finally:
        await _drop_schema(engine, schema)
        await engine.dispose()
