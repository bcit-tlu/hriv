"""Flag-independent, lossless admin archive records for saved views."""

from datetime import datetime
import re

from sqlalchemy import DateTime, select
from sqlalchemy.ext.asyncio import AsyncSession

from .access_levels import ACCESS_MODEL
from .models import (
    Board, BoardMarker, Marker, User,
    board_groups, board_owners, board_programs, marker_favourites, marker_owners,
)

SAVED_VIEW_TABLES = (
    Board.__table__, Marker.__table__,
    board_owners, board_programs, board_groups, marker_owners,
    marker_favourites, BoardMarker.__table__,
)
SAVED_VIEW_ID_TABLES = ("boards", "markers")

# Archives written before the Marker rename keyed saved-view tables and their
# FK column by the former names; keep them importable.
LEGACY_TABLE_KEYS = {
    "markers": "inuksuks",
    "board_markers": "board_inuksuks",
    "marker_owners": "inuksuk_owners",
}
LEGACY_COLUMN_KEYS = {"inuksuk_id": "marker_id"}
# Persisted thumb URLs in those dumps still point at the former tiles path.
LEGACY_THUMB_URL = re.compile(r"^(/api/tiles/[0-9]+/)inuksuks(/[1-9][0-9]*\.jpg)$")


async def export_saved_views(db: AsyncSession, image_ids: set[int]) -> dict:
    # ``access_model`` stamps the archive with the access model it was
    # written under (epic #1975); dumps without it are legacy and get the
    # section-12 conversion applied after their rows are loaded.
    result: dict = {"access_model": ACCESS_MODEL}
    for table in SAVED_VIEW_TABLES:
        rows = (await db.execute(select(table).order_by(*table.primary_key.columns))).mappings().all()
        result[table.name] = [
            {key: value.isoformat() if isinstance(value, datetime) else value
             for key, value in row.items()}
            for row in rows
            if table.name != "markers" or row["image_id"] in image_ids
        ]
    item_ids = {row["id"] for row in result["markers"]}
    for name in ("marker_owners", "marker_favourites", "board_markers"):
        result[name] = [row for row in result[name] if row["marker_id"] in item_ids]
    return result


async def clear_saved_views(db: AsyncSession) -> None:
    for table in reversed(SAVED_VIEW_TABLES):
        await db.execute(table.delete())


async def import_saved_views(db: AsyncSession, dump: dict) -> None:
    # Columns present in the model but absent from a dump (``boards.hidden``
    # in pre-#1980 archives) take their server default on insert; the
    # section-12 conversion runs afterwards for dumps lacking
    # ``access_model``.
    for table in SAVED_VIEW_TABLES:
        dump_rows = dump.get(table.name)
        if dump_rows is None:
            dump_rows = dump.get(LEGACY_TABLE_KEYS.get(table.name, ""), [])
        rows = [
            {column.name: (
                datetime.fromisoformat(row[column.name])
                if isinstance(column.type, DateTime) and isinstance(row[column.name], str)
                else row[column.name]
            ) for column in table.columns if column.name in row}
            for row in (
                {LEGACY_COLUMN_KEYS.get(key, key): value for key, value in dump_row.items()}
                for dump_row in dump_rows
            )
        ]
        if table.name == "markers":
            for row in rows:
                thumb = row.get("thumb")
                if isinstance(thumb, str):
                    row["thumb"] = LEGACY_THUMB_URL.sub(r"\g<1>markers\g<2>", thumb)
            # Pre-0053 archives carry no per-image drawer order — the
            # drawer used ``sort_order`` then. Assign a dense rank per
            # image in (sort_order, id) order, continuing past positions
            # the archive already carries, so imported positions stay
            # unique per image like the 0053 backfill.
            missing = [row for row in rows if "image_sort_order" not in row]
            by_image: dict[int, list[dict]] = {}
            for row in missing:
                by_image.setdefault(row["image_id"], []).append(row)
            for image_rows in by_image.values():
                explicit = [
                    row["image_sort_order"] for row in rows
                    if row["image_id"] == image_rows[0]["image_id"]
                    and "image_sort_order" in row
                ]
                position = max(explicit, default=-1) + 1
                for row in sorted(
                    image_rows,
                    key=lambda row: (row.get("sort_order", 0), row["id"]),
                ):
                    row["image_sort_order"] = position
                    position += 1
        if rows:
            await db.execute(table.insert(), rows)
    if "marker_favourites" not in dump:
        raw_markers = dump.get("markers")
        if raw_markers is None:
            raw_markers = dump.get(LEGACY_TABLE_KEYS["markers"], [])
        raw_owners = dump.get("marker_owners")
        if raw_owners is None:
            raw_owners = dump.get(LEGACY_TABLE_KEYS["marker_owners"], [])
        valid_user_ids = set((await db.execute(select(User.id))).scalars())
        valid_marker_ids = set((await db.execute(select(Marker.id))).scalars())
        owners_by_marker: dict[int, list[int]] = {}
        for raw_owner in raw_owners:
            mid = raw_owner.get("marker_id") if "marker_id" in raw_owner else raw_owner.get("inuksuk_id")
            uid = raw_owner.get("user_id")
            if mid in valid_marker_ids and uid in valid_user_ids:
                owners_by_marker.setdefault(mid, []).append(uid)
        seen_pairs: set[tuple[int, int]] = set()
        fav_rows: list[dict] = []
        for raw_marker in raw_markers:
            mid = raw_marker.get("id")
            if mid not in valid_marker_ids or raw_marker.get("favourite") is not True:
                continue
            target_users = owners_by_marker.get(mid, [])
            if not target_users:
                creator_id = raw_marker.get("created_by_user_id")
                if creator_id in valid_user_ids:
                    target_users = [creator_id]
            for uid in target_users:
                if (uid, mid) not in seen_pairs:
                    seen_pairs.add((uid, mid))
                    fav_rows.append({"user_id": uid, "marker_id": mid})
        if fav_rows:
            await db.execute(marker_favourites.insert(), fav_rows)
