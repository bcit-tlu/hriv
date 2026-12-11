"""PostgreSQL test for ``0058_bin_home_memory`` (epic #2091, #2096).

Rows binned before the tombstone column existed kept the live RESTRICT
``home_collection_id`` — pinning their collection against deletion
forever. ``upgrade()`` must move the pointer into
``deleted_from_home_collection_id``, NULL the live key, and rebuild the
display label as "<filing path> › <collection name>".

Runs the real ``upgrade()`` inside a scratch schema mirroring the 0057
shape of the touched tables, with fixture rows covering a live homed
image (untouched), a binned homed image in a filed collection, a binned
image that was never homed (untouched), and a binned homed image in an
unfiled collection (label is just the collection name).

Run with ``TEST_DATABASE_URL`` pointing at a migrated database; skipped
otherwise. Mirrors the ``test_migration_access_levels.py`` conventions.
"""

import importlib
import os
import uuid

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy.ext.asyncio import create_async_engine

migration = importlib.import_module("app.migrations.versions.0058_bin_home_memory")

DB_URL = os.environ.get("TEST_DATABASE_URL", "")

requires_db = pytest.mark.skipif(
    not DB_URL, reason="TEST_DATABASE_URL not set (needs PostgreSQL)",
)


@requires_db
async def test_upgrade_backfills_binned_homed_rows() -> None:
    engine = create_async_engine(DB_URL)
    schema = f"mig2096_{uuid.uuid4().hex[:10]}"
    ddl = [
        f"CREATE SCHEMA {schema}",
        f"SET search_path TO {schema}",
        # varchar(255) mirrors the real column — a recursive CTE over TEXT
        # would never catch the widening mismatch bootstrap hits in CI.
        "CREATE TABLE categories (id INTEGER PRIMARY KEY, label VARCHAR(255), parent_id INTEGER)",
        "CREATE TABLE collections (id INTEGER PRIMARY KEY, name VARCHAR(255), category_id INTEGER)",
        (
            "CREATE TABLE images (id INTEGER PRIMARY KEY, name TEXT, "
            "category_id INTEGER, home_collection_id INTEGER, "
            "deleted_at TIMESTAMPTZ, deleted_from_label TEXT)"
        ),
    ]
    try:
        async with engine.connect() as conn:
            for statement in ddl:
                await conn.execute(sa.text(statement))
            for row in [(1, "Root", None), (2, "Sub", 1)]:
                await conn.execute(
                    sa.text("INSERT INTO categories VALUES (:i, :l, :p)"),
                    {"i": row[0], "l": row[1], "p": row[2]},
                )
            for row in [(10, "Blood films", 2), (11, "Loose", None)]:
                await conn.execute(
                    sa.text("INSERT INTO collections VALUES (:i, :n, :c)"),
                    {"i": row[0], "n": row[1], "c": row[2]},
                )
            images = [
                # live homed — untouched by the backfill
                (100, "live", None, 10, None, None),
                # binned homed in a filed collection — backfilled
                (101, "binned-filed", None, 10, "now", None),
                # binned, never homed — untouched
                (102, "binned-plain", 2, None, "now", "already-there"),
                # binned homed in an unfiled collection — label is the name
                (103, "binned-unfiled", None, 11, "now", None),
            ]
            for row in images:
                await conn.execute(
                    sa.text(
                        "INSERT INTO images (id, name, category_id, "
                        "home_collection_id, deleted_at, deleted_from_label) "
                        "VALUES (:i, :n, :c, :h, "
                        "CASE WHEN :d = 'now' THEN now() ELSE NULL END, :l)"
                    ),
                    {"i": row[0], "n": row[1], "c": row[2], "h": row[3],
                     "d": row[4] or "", "l": row[5]},
                )
            await conn.commit()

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
            rows = (await conn.execute(sa.text(
                "SELECT id, home_collection_id, "
                "deleted_from_home_collection_id, deleted_from_label "
                "FROM images ORDER BY id"
            ))).all()
            assert {r[0]: r[1:] for r in rows} == {
                # live rows keep their live home; no tombstone
                100: (10, None, None),
                # binned homed rows: pointer moves, label rebuilt
                101: (None, 10, "Root › Sub › Blood films"),
                # never-homed rows untouched
                102: (None, None, "already-there"),
                # unfiled home: no filing path prefix
                103: (None, 11, "Loose"),
            }
    finally:
        async with engine.connect() as conn:
            await conn.execute(sa.text(f"DROP SCHEMA {schema} CASCADE"))
            await conn.execute(sa.text("SET search_path TO public"))
            await conn.commit()
        await engine.dispose()


@requires_db
async def test_downgrade_restores_surviving_homes() -> None:
    """Rollback moves the tombstone pointer back into the live key when the
    collection still exists (and clears the synthesized label so pre-#2096
    bin code doesn't misread the row); a deleted collection keeps the label.
    """
    engine = create_async_engine(DB_URL)
    schema = f"mig2096d_{uuid.uuid4().hex[:10]}"
    ddl = [
        f"CREATE SCHEMA {schema}",
        f"SET search_path TO {schema}",
        "CREATE TABLE categories (id INTEGER PRIMARY KEY, label VARCHAR(255), parent_id INTEGER)",
        "CREATE TABLE users (id INTEGER PRIMARY KEY, role TEXT)",
        (
            "CREATE TABLE collections (id INTEGER PRIMARY KEY, "
            "name VARCHAR(255), category_id INTEGER, type TEXT, "
            "visibility TEXT, owner_program_id INTEGER)"
        ),
        "CREATE TABLE collection_owners (collection_id INTEGER, user_id INTEGER)",
        (
            "CREATE TABLE images (id INTEGER PRIMARY KEY, name TEXT, "
            "category_id INTEGER, home_collection_id INTEGER, "
            "deleted_at TIMESTAMPTZ, deleted_from_label TEXT)"
        ),
    ]
    try:
        async with engine.connect() as conn:
            for statement in ddl:
                await conn.execute(sa.text(statement))
            await conn.execute(sa.text(
                "INSERT INTO categories VALUES (1, 'Root', NULL)"
            ))
            await conn.execute(sa.text(
                "INSERT INTO users VALUES (900, 'instructor'), (901, 'student')"
            ))
            # 10 filed + instructor-owned (eligible), 11 unfiled + instructor-
            # owned (deleted before downgrade), 12 student-owned (ineligible).
            for row in [(10, "Blood films", 1), (11, "Loose", None), (12, "Study set", None)]:
                await conn.execute(
                    sa.text(
                        "INSERT INTO collections (id, name, category_id, type, "
                        "visibility, owner_program_id) "
                        "VALUES (:i, :n, :c, 'sequence', 'public', NULL)"
                    ),
                    {"i": row[0], "n": row[1], "c": row[2]},
                )
            await conn.execute(
                sa.text("INSERT INTO collection_owners VALUES (:c, :u)"),
                {"c": 10, "u": 900},
            )
            await conn.execute(
                sa.text("INSERT INTO collection_owners VALUES (:c, :u)"),
                {"c": 11, "u": 900},
            )
            await conn.execute(
                sa.text("INSERT INTO collection_owners VALUES (:c, :u)"),
                {"c": 12, "u": 901},
            )
            for row in [(101, 10), (103, 11), (105, 12)]:
                await conn.execute(
                    sa.text(
                        "INSERT INTO images (id, name, category_id, "
                        "home_collection_id, deleted_at, deleted_from_label) "
                        "VALUES (:i, :n, NULL, :h, now(), NULL)"
                    ),
                    {"i": row[0], "n": f"img{row[0]}", "h": row[1]},
                )
            await conn.commit()

        def run(fn) -> None:
            def inner(sync_conn) -> None:
                sync_conn.execute(sa.text(f"SET search_path TO {schema}"))
                context = MigrationContext.configure(sync_conn)
                with Operations.context(context):
                    fn()
            return inner

        async with engine.connect() as conn:
            await conn.run_sync(run(migration.upgrade))
            await conn.commit()
        # The unfiled collection is deleted between upgrade and downgrade —
        # nothing can be restored for its images.
        async with engine.connect() as conn:
            await conn.execute(sa.text("DELETE FROM collections WHERE id = 11"))
            await conn.commit()
        async with engine.connect() as conn:
            await conn.run_sync(run(migration.downgrade))
            await conn.commit()

        async with engine.connect() as conn:
            await conn.execute(sa.text(f"SET search_path TO {schema}"))
            rows = (await conn.execute(sa.text(
                "SELECT id, home_collection_id, deleted_from_label "
                "FROM images ORDER BY id"
            ))).all()
            assert {r[0]: r[1:] for r in rows} == {
                # Surviving eligible home: pointer restored, label cleared.
                101: (10, None),
                # Deleted home: nothing to restore; label survives.
                103: (None, "Loose"),
                # Surviving but student-owned (ineligible) home: pointer NOT
                # restored — the label stays so the legacy restore asks for
                # a destination.
                105: (None, "Study set"),
            }
            assert (await conn.execute(sa.text(
                "SELECT count(*) FROM information_schema.columns "
                "WHERE table_schema = :s AND table_name = 'images' "
                "AND column_name = 'deleted_from_home_collection_id'"
            ), {"s": schema})).scalar_one() == 0
    finally:
        async with engine.connect() as conn:
            await conn.execute(sa.text(f"DROP SCHEMA {schema} CASCADE"))
            await conn.execute(sa.text("SET search_path TO public"))
            await conn.commit()
        await engine.dispose()
