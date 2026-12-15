"""Check #2152's aggregate report against temporary copies of the real schema."""

import os
from pathlib import Path

import pytest
from sqlalchemy.ext.asyncio import create_async_engine


DB_URL = os.environ.get("TEST_DATABASE_URL", "")
AUDIT = Path(__file__).parents[1] / "scripts" / "audit_collection_domains.sql"


@pytest.mark.skipif(not DB_URL, reason="Needs a migrated PostgreSQL test database")
async def test_collection_domain_audit() -> None:
    engine = create_async_engine(DB_URL)
    try:
        async with engine.connect() as conn:
            for table in (
                "users", "collections", "collection_owners", "collection_programs",
                "collection_groups", "images", "source_images", "bulk_import_jobs",
            ):
                await conn.exec_driver_sql(
                    f"CREATE TEMP TABLE {table} AS SELECT * FROM {table} WITH NO DATA"
                )
            await conn.exec_driver_sql("SET LOCAL search_path = pg_temp")
            query = AUDIT.read_text()
            assert not (await conn.exec_driver_sql(query)).all()
            await conn.exec_driver_sql("""
                INSERT INTO users (id, role, active) VALUES
                    (1,'instructor',true), (2,'student',true), (3,'staff',true),
                    (4,'instructor',false)
            """)
            await conn.exec_driver_sql("""
                INSERT INTO collections
                    (id, category_id, owner_program_id, type, visibility, hidden) VALUES
                    (1,NULL,NULL,'sequence','public',false),
                    (2,NULL,NULL,'sequence','public',true),
                    (3,NULL,1,'sequence','restricted',true),
                    (4,NULL,NULL,'sequence','public',false),
                    (5,NULL,NULL,'sequence','private',false),
                    (6,NULL,NULL,'sequence','public',false),
                    (7,1,1,'sequence','restricted',true),
                    (8,1,NULL,'sequence','public',false),
                    (9,1,NULL,'synchronized','restricted',false),
                    (10,NULL,NULL,'sequence','public',false)
            """)
            await conn.exec_driver_sql("""
                INSERT INTO collection_owners (collection_id, user_id) VALUES
                    (1,1),(2,2),(3,1),(3,3),(5,4),(6,2),(8,1),(8,2),(9,3),(10,1)
            """)
            await conn.exec_driver_sql("INSERT INTO collection_programs VALUES (3,1)")
            await conn.exec_driver_sql("INSERT INTO collection_groups VALUES (7,1)")
            await conn.exec_driver_sql("""
                INSERT INTO images (home_collection_id) VALUES (3),(3),(7),(9)
            """)
            await conn.exec_driver_sql("""
                INSERT INTO source_images (home_collection_id, status) VALUES
                    (1,'completed'),(3,'processing'),(6,'failed'),(10,'pending')
            """)
            await conn.exec_driver_sql("""
                INSERT INTO bulk_import_jobs (home_collection_id, status) VALUES (4,'pending')
            """)
            rows = (await conn.exec_driver_sql(query)).mappings().all()
            personal, course = rows
            assert personal["location"] == "unfiled"
            assert personal["total"] == 7 and personal["review_total"] == 5
            assert personal["holders"] == 3 and personal["pending_destination"] == 3
            assert personal["original_images_present"] == personal["hidden_holder"] == 1
            assert personal["hidden_student_owned"] == personal["inactive_only"] == 1
            assert personal["shared"] == personal["program_owned"] == personal["ownerless"] == 1
            assert course["total"] == 3 and course["review_total"] == 2
            assert course["scope_mismatch"] == course["invalid_home"] == 1
            assert course["student_owned"] == course["staff_owned"] == 1
    finally:
        await engine.dispose()
