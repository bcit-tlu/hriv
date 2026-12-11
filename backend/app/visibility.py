"""Visibility helpers for student access filtering.

Categories can be restricted along two independent dimensions:

* **Programs** — admin/OIDC-managed.
* **Groups** — instructor-managed.

A student sees a category (and its images) only if it satisfies *both*
gates: for each dimension the category either has no restriction or shares
at least one entry with the student. The two gates are combined with AND.

Restrictions cascade: if a parent category is hidden, program-restricted, or
group-restricted away from the student, its entire subtree is also hidden.

Recycle bin (epic #2084): an image row with ``deleted_at`` set is invisible
to every role on every path — it answers 404 from single-image loaders, is
excluded from every list, count, cover and validation query, and cannot be
written. ``image_is_live`` / ``live_images_clause`` are the single shared
enforcement point; routers must not test ``deleted_at`` inline.

Collection homes (epic #2091): an image's home is exactly one of a category,
a collection, or the Browse root. ``can_student_open_image`` (loaded-row
predicate), ``image_row_visible_to_student`` (in-memory twin used by the
viewer contexts) and ``student_visible_images_clause`` (SQL twin for list
and count queries) are the single shared enforcement point for the student
image-access rule — routers must not test ``Image.category_id`` for student
visibility inline. Non-students bypass student filtering entirely, as
before. Until the epic's destination sub-issue writes
``images.home_collection_id`` the collection-home branch is unreachable, so
results are identical to the pre-epic rule on every row.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import raiseload, selectinload
from sqlalchemy.sql.elements import ColumnElement

from .authz import can_view_collection, is_collection_owner
from .models import Category, Collection, Image, User


def image_is_live(image: Image | None) -> bool:
    """True when *image* exists and is not in the recycle bin.

    ``None`` (a missing row) is not live, so nullable ``db.get`` results can
    be tested directly: ``if not image_is_live(img): raise 404``. A live
    image may still be invisible to a caller for other reasons (``active``,
    category gates) — deletion is the role-independent first gate.
    """
    return image is not None and image.deleted_at is None


def live_images_clause() -> ColumnElement[bool]:
    """SQL WHERE clause excluding recycle-bin rows — twin of the predicate.

    Queries add ``.where(live_images_clause())`` so binned rows never
    surface in lists, counts, covers, scope membership or validation sets.
    """
    return Image.deleted_at.is_(None)


def _passes_gates(
    category: Category,
    user_program_ids: set[int],
    user_group_ids: set[int],
) -> bool:
    """Return True if *category*'s own program AND group gates admit the user.

    Does not consider ``status`` or ancestry — callers handle those.
    """
    cat_prog_ids = {p.id for p in category.programs}
    if cat_prog_ids and not cat_prog_ids & user_program_ids:
        return False
    cat_group_ids = {g.id for g in category.groups}
    if cat_group_ids and not cat_group_ids & user_group_ids:
        return False
    return True


def compute_excluded_category_ids(
    categories: Sequence[Category],
    user_program_ids: set[int],
    user_group_ids: set[int],
) -> set[int]:
    """Pure in-memory computation of excluded category IDs.

    A category is excluded when any of the following is true:
    * Its ``status`` is ``"hidden"``.
    * It has program restrictions that do not overlap with
      *user_program_ids*.
    * It has group restrictions that do not overlap with *user_group_ids*.
    * Any ancestor is excluded (cascading rule).

    Categories with an empty programs/groups list are unrestricted on that
    dimension and visible to everyone.
    """
    cat_by_id: dict[int, Category] = {c.id: c for c in categories}
    children_by_parent: dict[int | None, list[int]] = {}
    for cat in categories:
        children_by_parent.setdefault(cat.parent_id, []).append(cat.id)

    excluded: set[int] = set()

    def _walk(parent_id: int | None) -> None:
        for cat_id in children_by_parent.get(parent_id, []):
            if parent_id is not None and parent_id in excluded:
                excluded.add(cat_id)
            elif cat_by_id[cat_id].status == "hidden":
                excluded.add(cat_id)
            elif not _passes_gates(
                cat_by_id[cat_id], user_program_ids, user_group_ids
            ):
                excluded.add(cat_id)
            _walk(cat_id)

    _walk(None)
    return excluded


async def get_student_excluded_category_ids(
    db: AsyncSession,
    user_program_ids: set[int],
    user_group_ids: set[int],
) -> set[int]:
    """Return the set of category IDs a student must not access.

    Loads all categories from the database and delegates to
    :func:`compute_excluded_category_ids`.
    """
    stmt = select(Category).order_by(Category.id)
    result = await db.execute(stmt)
    all_cats = result.scalars().unique().all()
    return compute_excluded_category_ids(
        all_cats, user_program_ids, user_group_ids
    )


async def is_category_visible_to_student(
    db: AsyncSession,
    category_id: int | None,
    user_program_ids: set[int],
    user_group_ids: set[int],
) -> bool:
    """Check whether *category_id* and all its ancestors are visible.

    Returns ``True`` for uncategorised items (``category_id is None``).
    Walks the ancestor chain; if any ancestor is hidden, program-restricted,
    or group-restricted away from the student the category is invisible.
    """
    if category_id is None:
        return True

    current_id: int | None = category_id
    while current_id is not None:
        cat = await db.get(Category, current_id)
        if cat is None:
            return True
        if cat.status == "hidden":
            return False
        if not _passes_gates(cat, user_program_ids, user_group_ids):
            return False
        current_id = cat.parent_id
    return True


# ── Collection homes (epic #2091) ────────────────────────────
#
# An image's home is exactly one of a category, a collection, or the Browse
# root (``images.home_collection_id`` / CHECK ``ck_images_single_home``).
# The student image-access rule follows the home:
#
# * **Category home** — the category chain must pass the dual gate, as
#   before.
# * **Browse root** (both null) — unrestricted, as before.
# * **Collection home** — the home collection's derived access level must
#   admit the student exactly as it does on the collections surface
#   (Hidden admits no student unless they own it, Restricted needs both
#   gates on the collection's own program/group scope, Public admits
#   everyone, Private — which can never hold images — stays owner-only),
#   AND when the collection is filed in a category that category's chain
#   must pass too (containers only narrow). A filed collection's chain is
#   tested the same way the tree tests it — membership in the excluded
#   set. An unfiled (personal) collection passes on its own level alone
#   (epic decision 12).
#
# ``active`` remains a student-only gate on top of the home rule; the
# recycle-bin gate (``image_is_live``) applies to every role before any of
# this. Non-students bypass all of it.


def home_collection_admits_student(
    collection: Collection,
    user: User,
    user_program_ids: set[int],
    user_group_ids: set[int],
    excluded_category_ids: set[int],
) -> bool:
    """Pure predicate: does this collection admit the student as a home?

    Mirrors the read side of ``collection_views._ViewerContext.can_view``
    — hidden owner carve-out, filed-category chain, then the access-level
    gate — except the collections-feature availability check: a home is
    where content lives, not the collections UI, so
    ``collections_student_access`` does not gate image access.
    """
    if collection.hidden and not is_collection_owner(user, collection):
        return False
    if (
        collection.category_id is not None
        and collection.category_id in excluded_category_ids
    ):
        return False
    return can_view_collection(
        user, collection, user_program_ids, user_group_ids
    )


def visible_home_collection_ids(
    collections: Iterable[Collection],
    user: User,
    user_program_ids: set[int],
    user_group_ids: set[int],
    excluded_category_ids: set[int],
) -> set[int]:
    """Ids of *collections* that admit the student as an image home.

    Pure batch evaluation over preloaded rows (programs/groups/owners
    eager-loaded) — the tree reuses its already-loaded collection set so
    this costs no extra query there.
    """
    return {
        c.id
        for c in collections
        if home_collection_admits_student(
            c, user, user_program_ids, user_group_ids, excluded_category_ids
        )
    }


# Loading shape for the permission scan: only the relationships the gate
# reads. ``raiseload(image_links)`` counters the model's ``lazy="selectin"``
# default — otherwise scanning collections would cascade-load every member
# link and image row just to evaluate access. (``raiseload`` rather than the
# deprecated ``noload``: an accidental access fails loudly instead of
# silently returning None.)
_HOME_SCAN_OPTIONS = (
    selectinload(Collection.programs),
    selectinload(Collection.groups),
    selectinload(Collection.owners),
    raiseload(Collection.image_links),
)


async def get_student_visible_home_collection_ids(
    db: AsyncSession,
    user: User,
    user_program_ids: set[int],
    user_group_ids: set[int],
    excluded_category_ids: set[int],
) -> set[int]:
    """Evaluate the home gate for *user* over the collections images home to.

    One flat query per student-scoped request — the same shape as
    :func:`get_student_excluded_category_ids`. Restricted to collections
    actually referenced by ``images.home_collection_id``: a collection that
    homes no image can never pass or fail a row check, so today (no homes
    written yet) this scans zero rows.
    """
    rows = (
        await db.execute(
            select(Collection)
            .options(*_HOME_SCAN_OPTIONS)
            .where(
                Collection.id.in_(
                    select(Image.home_collection_id).where(
                        Image.home_collection_id.isnot(None)
                    )
                )
            )
        )
    ).scalars().all()
    return visible_home_collection_ids(
        rows, user, user_program_ids, user_group_ids, excluded_category_ids
    )


def image_row_visible_to_student(
    image: Image,
    excluded_category_ids: set[int],
    visible_home_ids: set[int],
) -> bool:
    """In-memory twin of the student image-access rule — zero queries.

    Viewer contexts evaluate this per row against request-scoped sets.
    ``deleted_at`` is tested by callers (``image_is_live``) before this.
    """
    if not image.active:
        return False
    if image.home_collection_id is not None:
        return image.home_collection_id in visible_home_ids
    return (
        image.category_id is None
        or image.category_id not in excluded_category_ids
    )


def student_visible_images_clause(
    excluded_category_ids: set[int],
    visible_home_ids: set[int],
) -> ColumnElement[bool]:
    """SQL twin of :func:`image_row_visible_to_student` for list/count queries.

    Empty sets degenerate safely: no excluded categories means every
    category-home row passes, and no visible homes means no
    collection-home row passes.
    """
    category_branch: ColumnElement[bool]
    if excluded_category_ids:
        category_branch = and_(
            Image.home_collection_id.is_(None),
            or_(
                Image.category_id.is_(None),
                Image.category_id.not_in(excluded_category_ids),
            ),
        )
    else:
        category_branch = Image.home_collection_id.is_(None)
    branches: list[ColumnElement[bool]] = [category_branch]
    if visible_home_ids:
        branches.append(Image.home_collection_id.in_(visible_home_ids))
    return and_(Image.active.is_(True), or_(*branches))


async def can_student_open_image(
    db: AsyncSession,
    image: Image,
    user: User,
    user_program_ids: set[int],
    user_group_ids: set[int],
) -> bool:
    """Loaded-row predicate: may this student open this image?

    The single-image twin of :func:`image_row_visible_to_student` /
    :func:`student_visible_images_clause`, walking ancestor chains through
    the database instead of request-scoped sets. The matrix tests assert
    all three agree on the same fixtures. ``deleted_at`` is tested by
    callers (``image_is_live``) before this.
    """
    if not image.active:
        return False
    if image.home_collection_id is None:
        return await is_category_visible_to_student(
            db, image.category_id, user_program_ids, user_group_ids
        )
    home = (
        await db.execute(
            select(Collection)
            .options(*_HOME_SCAN_OPTIONS)
            .where(Collection.id == image.home_collection_id)
        )
    ).scalars().one_or_none()
    if home is None:
        # Unreachable through the RESTRICT FK; deny rather than guess.
        return False
    if not can_view_collection(
        user, home, user_program_ids, user_group_ids
    ):
        return False
    if home.hidden and not is_collection_owner(user, home):
        return False
    # Filed: the category chain must pass. Unfiled (personal collection):
    # passes on the collection's own level alone — decision 12.
    return await is_category_visible_to_student(
        db, home.category_id, user_program_ids, user_group_ids
    )
