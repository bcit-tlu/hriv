"""PostgreSQL-backed tests for collection-home database import (#2092).

Devin Review on the epic's schema PR: once an image has a collection home,
the RESTRICT FK on ``images.home_collection_id`` blocked the importer's
cleanup phase — it deletes collections before images — so every restore
after the first homed image failed. The importer now clears existing homes
before deleting collections (lossless: the archive's homes are restored in
the second pass after the collections import). These tests restore real
archives over a database that already contains a collection-homed image.
#2094 added the same RESTRICT keys on ``source_images`` and
``bulk_import_jobs``: completed upload rows are deleted before collections,
and surviving bulk-import jobs are detached, so a restore over finished
collection uploads/imports completes. Gated on ``TEST_DATABASE_URL`` like
``test_category_delete_bin_db.py``.
"""

import json
import os
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi import HTTPException
from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import (
    async_sessionmaker,
    create_async_engine,
)
from unittest.mock import patch

from app.admin_ops import run_db_export, run_db_import
from app.database import settings
from app.models import (
    AdminTask,
    BulkImportJob,
    Category,
    Collection,
    CollectionImage,
    Image,
    Job,
    JobItem,
    SourceImage,
    User,
    collection_owners,
)
from app.routers.collections import update_collection
from app.routers.users import update_user
from app.schemas import CollectionUpdate, UserUpdate

DB_URL = os.environ.get("TEST_DATABASE_URL", "")
TEST_PREFIX = "dbtest-"

pytestmark = pytest.mark.skipif(
    not DB_URL,
    reason="TEST_DATABASE_URL not set (needs a migrated PostgreSQL database)",
)


@pytest.fixture
async def session_factory():
    engine = create_async_engine(DB_URL)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    task_ids: list[int] = []
    try:
        yield factory, task_ids
    finally:
        # A db import wipes the whole database by design; what remains to
        # clean up is what the archive re-inserted plus the task rows.
        # Homes are cleared first — the RESTRICT FK blocks deleting a
        # collection that still homes an image.
        async with factory() as session:
            await session.execute(
                text(
                    "UPDATE images SET home_collection_id = NULL "
                    "WHERE name LIKE :prefix"
                ),
                {"prefix": f"{TEST_PREFIX}%"},
            )
            await session.execute(
                delete(CollectionImage).where(
                    CollectionImage.collection_id.in_(
                        select(Collection.id).where(
                            Collection.name.like(f"{TEST_PREFIX}%")
                        )
                    )
                )
            )
            await session.execute(
                text(
                    "DELETE FROM collection_owners WHERE collection_id IN "
                    "(SELECT id FROM collections WHERE name LIKE :prefix)"
                ),
                {"prefix": f"{TEST_PREFIX}%"},
            )
            await session.execute(
                delete(Collection).where(Collection.name.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(delete(Image).where(Image.name.like(f"{TEST_PREFIX}%")))
            await session.execute(
                delete(Category).where(Category.label.like(f"{TEST_PREFIX}%"))
            )
            await session.execute(delete(User).where(User.name.like(f"{TEST_PREFIX}%")))
            if task_ids:
                await session.execute(delete(AdminTask).where(AdminTask.id.in_(task_ids)))
            # Bulk import jobs (and their durable supervisor rows) are not
            # exported, so seeded rows survive the restore detached (home
            # NULL, requester SET NULL) — nothing test-shaped identifies
            # them afterward. These tests wipe the whole database on every
            # restore, so removing them wholesale here cannot interfere
            # with anything else.
            await session.execute(text("DELETE FROM bulk_import_jobs"))
            await session.execute(text("DELETE FROM job_items"))
            await session.execute(text("DELETE FROM jobs"))
            await session.commit()
        await engine.dispose()


async def _seed_homed_image(session) -> tuple[User, Collection, Image]:
    """A sequence collection holding one image as its home (rule 6: the
    image is also a member). Written via the ORM column directly — nothing
    in the app writes homes until the epic's destination sub-issue (#2094)."""
    suffix = uuid4().hex[:8]
    admin = User(
        name=f"{TEST_PREFIX}admin-{suffix}",
        email=f"{TEST_PREFIX}admin-{suffix}@example.test",
        role="admin",
    )
    session.add(admin)
    await session.flush()
    collection = Collection(
        name=f"{TEST_PREFIX}coll-{suffix}",
        type="sequence",
        visibility="public",
        user_id=admin.id,
        viewport_state={},
        version=1,
    )
    session.add(collection)
    await session.flush()
    await session.execute(
        collection_owners.insert(),
        [{"collection_id": collection.id, "user_id": admin.id}],
    )
    image = Image(
        name=f"{TEST_PREFIX}img-{suffix}",
        thumb="/api/tiles/0/thumbnail.jpeg",
        tile_sources="/api/tiles/0/image.dzi",
        category_id=None,
        home_collection_id=collection.id,
        active=True,
        sort_order=0,
        metadata_={},
    )
    session.add(image)
    await session.flush()
    session.add(
        CollectionImage(collection_id=collection.id, image_id=image.id, sort_order=0)
    )
    await session.commit()
    return admin, collection, image


def _archive(*, with_homes: bool) -> dict:
    """Minimal valid dump. ``access_model`` marks a post-#1975 archive so
    the legacy conversion replay is skipped."""
    image_row = {
        "id": 10,
        "name": f"{TEST_PREFIX}archived-img",
        "thumb": "/t",
        "tile_sources": "/ts",
    }
    if with_homes:
        image_row["home_collection_id"] = 7
    return {
        "access_model": "access_levels",
        "announcements": [],
        "users": [
            {"id": 1, "name": f"{TEST_PREFIX}archived-admin",
             "email": f"{TEST_PREFIX}archived@example.test", "role": "admin"},
        ],
        "categories": [
            {"id": 1, "label": f"{TEST_PREFIX}archived-root", "parent_id": None},
        ],
        "images": [image_row],
        "collections": [
            {"id": 7, "name": f"{TEST_PREFIX}archived-coll", "type": "sequence",
             "visibility": "public", "owner_ids": [1],
             "slots": [{"image_id": 10}]},
        ],
    }


async def _run_import(factory, task_ids, archive: dict, tmp_path) -> AdminTask:
    input_file = tmp_path / "dump.json"
    input_file.write_text(json.dumps(archive))
    async with factory() as session:
        task = AdminTask(
            task_type="db_import", status="pending", input_path=str(input_file),
        )
        session.add(task)
        await session.flush()
        task_ids.append(task.id)
        task_id = task.id
        await session.commit()
    with patch("app.admin_ops.get_async_session", return_value=factory):
        await run_db_import(task_id)
    async with factory() as session:
        return await session.get(AdminTask, task_id)


async def test_personal_hold_survives_promotion_and_archive_round_trip(
    session_factory, tmp_path, monkeypatch,
) -> None:
    monkeypatch.setattr(settings, "collection_domains_enabled", True)
    monkeypatch.setattr(settings, "source_images_dir", str(tmp_path))
    monkeypatch.setattr("app.admin_ops._TASKS_DIR", str(tmp_path))
    factory, task_ids = session_factory
    archive = _archive(with_homes=False)
    archive["users"].append({
        "id": 2, "name": f"{TEST_PREFIX}author",
        "email": f"{TEST_PREFIX}author@example.test", "role": "student",
    })
    archive["collections"][0]["owner_ids"] = [2]
    task = await _run_import(factory, task_ids, archive, tmp_path)
    assert task.status == "completed", task.error_message
    async with factory() as session:
        admin = await session.get(User, 1)
        held = await update_collection(7, CollectionUpdate(hidden=True, version=1), admin, session)
        await update_user(2, UserUpdate(role="instructor"), admin, session)
        export = AdminTask(task_type="db_export", status="pending")
        session.add(export)
        await session.commit()
        task_ids.append(export.id)
        with patch("app.admin_ops.get_async_session", return_value=factory):
            await run_db_export(export.id)
        await session.refresh(export)
        assert export.status == "completed", export.error_message
        dump = json.loads(Path(export.result_path).read_text())
    restored = await _run_import(factory, task_ids, dump, tmp_path)
    assert restored.status == "completed", restored.error_message
    async with factory() as session:
        owner = await session.get(User, 2)
        assert owner.role == "instructor" and (await session.get(Collection, 7)).hidden
        release = CollectionUpdate(hidden=False, version=held.version)
        with pytest.raises(HTTPException) as exc:
            await update_collection(7, release, owner, session)
        assert exc.value.status_code == 403
        admin = await session.get(User, 1)
        shown = await update_collection(7, release, admin, session)
        assert not shown.hidden and not shown.permissions.can_hide


async def test_restore_without_homes_over_homed_image(session_factory, tmp_path) -> None:
    """The Devin Review scenario: the database holds a collection-homed
    image and the archive predates collection homes. The RESTRICT FK must
    not block the cleanup — the import completes and the restored image is
    unhomed."""
    factory, task_ids = session_factory
    async with factory() as session:
        await _seed_homed_image(session)

    task = await _run_import(factory, task_ids, _archive(with_homes=False), tmp_path)

    assert task.status == "completed", task.error_message
    async with factory() as session:
        image = (await session.execute(
            select(Image).where(Image.name == f"{TEST_PREFIX}archived-img")
        )).scalars().one()
        assert image.home_collection_id is None
        assert image.category_id is None


@pytest.mark.parametrize("domains", [False, True])
async def test_restore_rehomes_images_over_homed_image(
    session_factory, tmp_path, monkeypatch, domains
) -> None:
    """Restoring an archive that carries homes over existing homed state:
    the wipe clears homes, the collections import recreates the home, and
    the second pass re-attaches the image (epic #2091)."""
    factory, task_ids = session_factory
    async with factory() as session:
        await _seed_homed_image(session)

    monkeypatch.setattr(settings, "collection_domains_enabled", domains)
    archive = _archive(with_homes=True)
    if domains:
        rejected = await _run_import(factory, task_ids, archive, tmp_path)
        assert rejected.status == "failed"
        async with factory() as session:
            assert await session.scalar(select(Image.home_collection_id)) is not None
        archive["collections"][0]["category_id"] = 1
    task = await _run_import(factory, task_ids, archive, tmp_path)

    assert task.status == "completed", task.error_message
    async with factory() as session:
        image = (await session.execute(
            select(Image).where(Image.name == f"{TEST_PREFIX}archived-img")
        )).scalars().one()
        collection = (await session.execute(
            select(Collection).where(Collection.name == f"{TEST_PREFIX}archived-coll")
        )).scalars().one()
        assert image.home_collection_id == collection.id
        # Rule 6 round-trip: the homed image is a member of its home.
        member = (await session.execute(
            select(CollectionImage).where(
                CollectionImage.collection_id == collection.id,
                CollectionImage.image_id == image.id,
            )
        )).scalars().one_or_none()
        assert member is not None


async def test_restore_over_completed_collection_uploads_and_imports(
    session_factory, tmp_path, monkeypatch
) -> None:
    """#2094 review: the write destinations put RESTRICT keys on
    ``source_images`` and ``bulk_import_jobs`` too. A restore over a
    database holding a *completed* collection upload and a *completed*
    import must still complete: source rows are deleted before collections,
    and the surviving job row is detached from its destination."""
    factory, task_ids = session_factory
    async with factory() as session:
        admin, collection, image = await _seed_homed_image(session)
        suffix = uuid4().hex[:8]
        # Completed upload whose processed image has already landed.
        session.add(
            SourceImage(
                original_filename=f"{TEST_PREFIX}upload-{suffix}.png",
                stored_path="/data/source_images/upload.png",
                status="completed",
                home_collection_id=collection.id,
                image_id=image.id,
                active=True,
                uploaded_by=admin.id,
            )
        )
        # Completed bulk import homed to the same collection. Job rows are
        # never exported, so this row must survive the restore — detached.
        session.add(
            BulkImportJob(
                status="completed",
                home_collection_id=collection.id,
                total_count=1,
                completed_count=1,
                failed_count=0,
                errors=[],
                requested_by=admin.id,
                file_manifest=[],
            )
        )
        # A job still queued when the restore starts must never resume
        # against replaced data: the restore cancels it (not just detaches
        # it), or the coordinator would home its images at the Browse root
        # — exposing restricted-destined content (round-2 review finding).
        staged = tmp_path / f"{TEST_PREFIX}staged-{suffix}.tif"
        staged.write_bytes(b"not-a-real-tiff")
        supervisor = Job(
            job_type="bulk_import",
            status="running",
            coordinator_token="tok",
        )
        session.add(supervisor)
        await session.flush()
        pending_job = BulkImportJob(
            status="pending",
            home_collection_id=collection.id,
            total_count=2,
            completed_count=0,
            failed_count=0,
            errors=[],
            requested_by=admin.id,
            file_manifest=[["staged.tif", str(staged)]],
            job_id=supervisor.id,
        )
        session.add(pending_job)
        await session.flush()
        session.add(
            JobItem(
                job_id=supervisor.id,
                resource_type="bulk_import",
                resource_id=str(pending_job.id),
                status="queued",
                claim_token="claim",
            )
        )
        await session.commit()

    task = await _run_import(factory, task_ids, _archive(with_homes=True), tmp_path)

    assert task.status == "completed", task.error_message
    async with factory() as session:
        # The surviving jobs are detached from their wiped destination; the
        # in-flight one is cancelled so the coordinator skips it.
        jobs = (await session.execute(select(BulkImportJob))).scalars().all()
        assert len(jobs) == 2
        assert all(job.home_collection_id is None for job in jobs)
        by_status = {job.status: job for job in jobs}
        assert "cancelled" in by_status
        # Round-3 findings: the supervisor and its queued items are
        # terminalized with the batch — never permanently-unfinished work
        # in the Jobs API — and the staged files are unlinked post-commit.
        supervisor = (
            await session.execute(select(Job))
        ).scalars().one()
        assert supervisor.status == "cancelled"
        assert supervisor.coordinator_token is None
        assert supervisor.completed_at is not None
        item = (await session.execute(select(JobItem))).scalars().one()
        assert item.status == "cancelled"
        assert item.claim_token is None
        assert item.completed_at is not None
    assert not staged.exists()


async def test_final_pass_preserves_restore_cancellation(session_factory) -> None:
    """Round-4 review finding: a coordinator losing its lease after a
    restore still runs its final pass. With failed items present,
    ``refresh_bulk_import_supervisor`` must re-aggregate the counts without
    replacing the restore-imposed terminal ``cancelled`` — the batch and
    the supervisor must not disagree."""
    from unittest.mock import patch

    from app.bulk_import_jobs import finalize_bulk_import_supervisor

    factory, _task_ids = session_factory
    async with factory() as session:
        suffix = uuid4().hex[:8]
        admin = User(
            name=f"{TEST_PREFIX}admin-{suffix}",
            email=f"{TEST_PREFIX}admin-{suffix}@example.test",
            role="admin",
        )
        session.add(admin)
        await session.flush()
        supervisor = Job(job_type="bulk_import", status="cancelled")
        session.add(supervisor)
        await session.flush()
        batch = BulkImportJob(
            status="cancelled",
            total_count=3,
            completed_count=1,
            failed_count=1,
            errors=[],
            requested_by=admin.id,
            file_manifest=[],
            job_id=supervisor.id,
        )
        session.add(batch)
        await session.flush()
        for idx, item_status in enumerate(("completed", "failed", "cancelled")):
            session.add(
                JobItem(
                    job_id=supervisor.id,
                    resource_type="bulk_import",
                    resource_id=f"{batch.id}:{idx}",
                    status=item_status,
                )
            )
        await session.commit()
        supervisor_id = supervisor.id
        batch_id = batch.id

    with patch("app.bulk_import_jobs.get_async_session", return_value=factory):
        counts = await finalize_bulk_import_supervisor(
            job_id=supervisor_id, bulk_import_job_id=batch_id
        )

    # Counts re-aggregate honestly; only the status is pinned.
    assert counts["failed"] == 1
    assert counts["cancelled"] == 1
    assert counts["completed"] == 1
    async with factory() as session:
        supervisor = await session.get(Job, supervisor_id)
        assert supervisor.status == "cancelled"
        assert supervisor.completed_at is not None
        batch = await session.get(BulkImportJob, batch_id)
        assert batch.status == "cancelled"


async def test_restore_roundtrips_home_memory_tombstone(
    session_factory, tmp_path
) -> None:
    """A binned homed image's tombstone round-trips through db_import
    (#2096); a pre-#2096 archive lacking the key imports it as null."""
    factory, task_ids = session_factory
    binned_row = {
        "id": 10,
        "name": f"{TEST_PREFIX}archived-binned",
        "thumb": "/t",
        "tile_sources": "/ts",
        "deleted_at": "2026-01-01T00:00:00+00:00",
        "deleted_from_label": "Root › Sub",
        "deleted_from_home_collection_id": 7,
    }
    legacy_row = {
        "id": 11,
        "name": f"{TEST_PREFIX}archived-legacy",
        "thumb": "/t",
        "tile_sources": "/ts",
    }
    archive = {
        "access_model": "access_levels",
        "announcements": [],
        "users": [
            {"id": 1, "name": f"{TEST_PREFIX}archived-admin",
             "email": f"{TEST_PREFIX}archived@example.test", "role": "admin"},
        ],
        "categories": [
            {"id": 1, "label": f"{TEST_PREFIX}archived-root", "parent_id": None},
        ],
        "images": [binned_row, legacy_row],
        "collections": [
            {"id": 7, "name": f"{TEST_PREFIX}archived-coll", "type": "sequence",
             "visibility": "public", "owner_ids": [1],
             "slots": [{"image_id": 10}]},
        ],
    }

    task = await _run_import(factory, task_ids, archive, tmp_path)

    assert task.status == "completed", task.error_message
    async with factory() as session:
        binned = (await session.execute(
            select(Image).where(Image.name == f"{TEST_PREFIX}archived-binned")
        )).scalars().one()
        collection = (await session.execute(
            select(Collection).where(Collection.name == f"{TEST_PREFIX}archived-coll")
        )).scalars().one()
        assert binned.deleted_at is not None
        assert binned.deleted_from_home_collection_id == collection.id
        assert binned.home_collection_id is None
        legacy = (await session.execute(
            select(Image).where(Image.name == f"{TEST_PREFIX}archived-legacy")
        )).scalars().one()
        assert legacy.deleted_from_home_collection_id is None
        assert legacy.deleted_at is None


async def test_import_sequence_floor_covers_home_memory(
    session_factory, tmp_path
) -> None:
    """The collections id sequence must clear tombstone references: a binned
    image remembering home id 7 must never share that id with a collection
    created after the import, or a default restore would publish it there."""
    factory, task_ids = session_factory
    archive = {
        "access_model": "access_levels",
        "announcements": [],
        "users": [
            {"id": 1, "name": f"{TEST_PREFIX}archived-admin",
             "email": f"{TEST_PREFIX}archived@example.test", "role": "admin"},
        ],
        "categories": [
            {"id": 1, "label": f"{TEST_PREFIX}archived-root", "parent_id": None},
        ],
        "images": [
            {"id": 10, "name": f"{TEST_PREFIX}archived-binned",
             "thumb": "/t", "tile_sources": "/ts",
             "deleted_at": "2026-01-01T00:00:00+00:00",
             "deleted_from_label": "Root",
             # No collection 7 survives the import — it was deleted before
             # the export. The tombstone still references it.
             "deleted_from_home_collection_id": 7},
        ],
        "collections": [],
    }

    task = await _run_import(factory, task_ids, archive, tmp_path)

    assert task.status == "completed", task.error_message
    async with factory() as session:
        last_value = await session.scalar(
            text("SELECT last_value FROM collections_id_seq")
        )
        assert last_value >= 7
