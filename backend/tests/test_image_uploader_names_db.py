"""uploader_names_by_image against real PostgreSQL (#1657)."""

import os
from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.image_source_info import uploader_names_by_image
from app.models import Image, SourceImage, User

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


def _source(image: Image, uploader: User | None, status: str = "completed") -> SourceImage:
    return SourceImage(
        original_filename="scan.tif",
        stored_path=f"/tmp/{uuid4().hex}",
        status=status,
        image_id=image.id,
        uploaded_by=uploader.id if uploader else None,
    )


async def test_names_come_from_each_image_latest_completed_source(db) -> None:
    suffix = uuid4().hex
    mira, alex = (
        User(name=name, email=f"{suffix}-{name}@example.test", role="instructor")
        for name in ("Mira", "Alex")
    )
    replaced, single, pending_only, anonymous, bare = (
        Image(name=name, thumb="", tile_sources="")
        for name in ("replaced", "single", "pending-only", "anonymous", "bare")
    )
    db.add_all([mira, alex, replaced, single, pending_only, anonymous, bare])
    await db.flush()
    # Insert in order so ids rise: the latest completed source wins.
    for source in (
        _source(replaced, mira),
        _source(replaced, alex),
        _source(replaced, mira, status="pending"),
        _source(single, mira),
        _source(pending_only, alex, status="pending"),
        _source(anonymous, mira),
        _source(anonymous, None),
    ):
        db.add(source)
        await db.flush()

    names = await uploader_names_by_image(db)

    assert names[replaced.id] == "Alex"
    assert names[single.id] == "Mira"
    # No completed source, an anonymous latest upload, or no upload at all.
    assert pending_only.id not in names
    assert anonymous.id not in names
    assert bare.id not in names
