"""Unified access levels for collections and Boards (epic #1975).

Two stored fields describe each item's access: ``visibility`` — the
audience, one of ``private | restricted | public`` — and ``hidden``, a
flag over that audience meaning "staff only, never students". The
derived, read-only ``access_level`` flattens the pair for API responses:
``private`` when ``visibility='private'``, else ``hidden`` when the flag
is set, else the ``visibility`` value.

``LEGACY_ACCESS_UPDATE_STATEMENTS`` is the single source for the
section-12 data conversion of the epic. Migration ``0051_access_levels``
executes it on live rows and ``run_db_import`` replays it on legacy
archives — dumps written without the ``access_model`` marker — after
their rows are loaded, so the migration and the import path convert
identical fixture data identically. Each statement is self-contained
(its WHERE clause does not rely on an earlier statement having run),
reads owner roles at execution time, and bumps ``version`` on every row
whose stored fields change.
"""

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

# Top-level dump key marking that an admin database archive was written
# under the unified access model. ``export_saved_views`` stamps it into
# new archives; ``run_db_import`` applies ``LEGACY_ACCESS_UPDATE_STATEMENTS``
# to dumps that lack it.
ACCESS_MODEL = "access_levels"

# Role sets used by the conversion: curators are admins and instructors;
# students and staff-role users keep Private for their own unfiled items.
_CURATOR_ROLES = "('admin', 'instructor')"


def access_level(visibility: str, hidden: bool) -> str:
    """Derived, read-only level: ``private | hidden | restricted | public``."""
    if visibility == "private":
        return "private"
    if hidden:
        return "hidden"
    return visibility


def _legacy_access_statements(
    table: str, owners: str, owner_fk: str,
    programs: str, groups: str,
) -> tuple[str, ...]:
    """Section-12 conversion for one item table.

    Rules, in the epic's order:

    * ``private`` with any admin/instructor owner, a program owner, or no
      owner → Hidden (``visibility='public'``, ``hidden=true``);
    * ``private`` and filed in a category, owned only by students or
      staff-role users → Hidden (audience public, stays filed);
    * ``private`` and not filed, owned only by students or staff-role
      users → stays Private with ``hidden`` cleared (the one deliberate
      access change; only rows that actually stored ``hidden`` change,
      so only they bump ``version``);
    * ``restricted`` with no programs and no groups → Public
      (``hidden`` unchanged — it was already visible to all students).

    The second rule only exists for collections: Boards never file into
    categories (no ``category_id``), so the filed statement is omitted
    for them.
    """
    curatorial_owner = f"""
      {table}.owner_program_id IS NOT NULL
      OR NOT EXISTS (
        SELECT 1 FROM {owners} o WHERE o.{owner_fk} = {table}.id)
      OR EXISTS (
        SELECT 1 FROM {owners} o JOIN users u ON u.id = o.user_id
        WHERE o.{owner_fk} = {table}.id AND u.role IN {_CURATOR_ROLES})"""
    personal_owner = f"""
      {table}.owner_program_id IS NULL
      AND EXISTS (
        SELECT 1 FROM {owners} o WHERE o.{owner_fk} = {table}.id)
      AND NOT EXISTS (
        SELECT 1 FROM {owners} o JOIN users u ON u.id = o.user_id
        WHERE o.{owner_fk} = {table}.id AND u.role IN {_CURATOR_ROLES})"""
    statements = [
        # 1 — private with a curatorial or absent owner → Hidden (public).
        f"""UPDATE {table}
SET visibility = 'public', hidden = true, version = version + 1
WHERE visibility = 'private' AND ({curatorial_owner})""",
    ]
    if table == "collections":
        # 2 — private, filed, student/staff-owned only → Hidden (public).
        statements.append(
            f"""UPDATE {table}
SET visibility = 'public', hidden = true, version = version + 1
WHERE visibility = 'private' AND category_id IS NOT NULL
  AND ({personal_owner})"""
        )
    # 3 — private, unfiled, student/staff-owned only → stays Private; the
    # flag clears (private is never hidden). Only stored ``hidden`` rows
    # change, so only they bump version.
    statements.append(
        f"""UPDATE {table}
SET hidden = false, version = version + 1
WHERE visibility = 'private' AND hidden = true
  AND ({personal_owner})
  {"AND category_id IS NULL" if table == "collections" else ""}"""
    )
    # 4 — restricted with an empty scope → Public (hidden unchanged).
    statements.append(
        f"""UPDATE {table}
SET visibility = 'public', version = version + 1
WHERE visibility = 'restricted'
  AND NOT EXISTS (SELECT 1 FROM {programs} p WHERE p.{owner_fk} = {table}.id)
  AND NOT EXISTS (SELECT 1 FROM {groups} g WHERE g.{owner_fk} = {table}.id)"""
    )
    return tuple(statements)


LEGACY_ACCESS_UPDATE_STATEMENTS: tuple[str, ...] = (
    *_legacy_access_statements(
        "collections", "collection_owners", "collection_id",
        "collection_programs", "collection_groups",
    ),
    *_legacy_access_statements(
        "boards", "board_owners", "board_id",
        "board_programs", "board_groups",
    ),
)


async def apply_legacy_access_model(session: AsyncSession) -> None:
    """Replay the section-12 conversion on freshly imported legacy rows.

    ``run_db_import`` calls this once all archive rows are loaded when the
    dump lacks the ``access_model`` marker — by then collections, Boards,
    their owner/scope junctions and the ``users`` rows the owner-role
    lookups need all exist.
    """
    for statement in LEGACY_ACCESS_UPDATE_STATEMENTS:
        await session.execute(text(statement))


def sanitize_legacy_collection_access(
    visibility: str, hidden: bool, category_id: int | None,
) -> tuple[str, bool]:
    """Coerce a legacy collection's ``(visibility, hidden)`` into a
    combination the access-level CHECK constraints accept, without
    changing the row's section-12 outcome.

    Import inserts run *before* the post-load conversion, but two legacy
    combinations fail the new constraints at insert time:

    * ``private`` + filed → every row of this shape maps to Hidden with a
      public audience whatever its owners are (curatorial owners via rule
      1, student/staff-only owners via rule 2), so the importer stores it
      directly as ``public`` + ``hidden``.
    * ``private`` + ``hidden`` → the flag clears early; the post-load
      conversion decides the level from owner roles, which never read
      ``hidden``.
    """
    if visibility != "private":
        return visibility, hidden
    if category_id is not None:
        return "public", True
    return visibility, False
