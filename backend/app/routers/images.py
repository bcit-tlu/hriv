import contextlib
from copy import deepcopy
import errno
import json
import logging
import os
import uuid
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, Header, HTTPException, Request, Response, UploadFile
from opentelemetry import trace
from sqlalchemy import select, update as sql_update
from sqlalchemy.ext.asyncio import AsyncSession

from ..auth import admin_access_opt_in, get_current_user, require_role
from ..browse_state import bump_browse_revision
from ..collection_homes import (
    drop_home_membership,
    ensure_home_membership,
    move_required_detail,
    validate_home_collection,
)
from ..collection_slots import cleanup_slot_thumbs
from ..collection_views import (
    _ViewerContext,
    collection_summary_out,
    collections_accessible_to,
    image_ids_in_collections,
    image_out,
    resolve_image_locations,
)
from ..database import async_session, get_db, settings
from ..filenames import sanitize_upload_filename, storage_extension
from ..image_validation import is_valid_image
from ..image_source_info import (
    UPLOADER_NAME_ROLES,
    build_image_source_info,
    uploader_names_by_image,
)
from ..markers import require_markers_enabled
from ..recycle_bin import soft_delete_images
from .markers import image_markers, reorder_image_markers
from ..upload_staging import (
    UploadTooLargeError,
    cleanup_unowned_final,
    discard_staging,
    staging_path_for,
    write_upload_to_staging,
)
from ..models import Collection, CollectionImage, Image, SourceImage, User
from ..schemas import (
    MAX_NOTE_LENGTH,
    CollectionRefOut,
    CollectionSummaryOut,
    ImageBulkDelete,
    ImageBulkUpdate,
    ImageCreate,
    ImageListItemOut,
    ImageOut,
    ImageSourceInfoOut,
    ImageUpdate,
    MarkerOut,
    SourceImageOut,
    normalize_note_value,
)
from ..tile_order import bump_scopes, scope_key_for
from ..tracing import record_exception_if_server_error
from ..visibility import (
    can_student_open_image,
    get_student_excluded_category_ids,
    get_student_visible_home_collection_ids,
    image_is_live,
    live_images_clause,
    student_visible_images_clause,
)
from ..worker import TaskQueueUnavailableError

logger = logging.getLogger(__name__)
tracer = trace.get_tracer(__name__)

router = APIRouter(prefix="/images", tags=["images"])
router.add_api_route(
    "/{image_id}/markers", image_markers, methods=["GET"],
    response_model=list[MarkerOut],
    dependencies=[Depends(require_markers_enabled)],
)
router.add_api_route(
    "/{image_id}/markers/order", reorder_image_markers, methods=["PUT"],
    response_model=list[MarkerOut],
    dependencies=[Depends(require_markers_enabled)],
)


@router.get("/", response_model=list[ImageListItemOut])
async def list_images(
    _user: Annotated[User, Depends(get_current_user)],
    category_id: int | None = None,
    uncategorized: bool = False,
    db: AsyncSession = Depends(get_db),
    # Location filter (#2095). Declared after ``db`` so positional test
    # callers of the pre-#2095 signature keep working.
    home_collection_id: int | None = None,
):
    stmt = select(Image).where(live_images_clause())
    if uncategorized:
        # The Browse root bucket: no category AND no collection home (epic
        # #2091) — a homed image's home is its collection, never the root.
        stmt = stmt.where(
            Image.category_id.is_(None), Image.home_collection_id.is_(None)
        )
    elif home_collection_id is not None:
        # Location filter (epic #2095): "in collection X" — images homed
        # there. Students still pass the visibility clause below, so an
        # invisible collection simply yields no rows.
        stmt = stmt.where(Image.home_collection_id == home_collection_id)
    elif category_id is not None:
        stmt = stmt.where(Image.category_id == category_id)
    if _user.role == "student":
        user_program_ids = {p.id for p in _user.programs}
        user_group_ids = {g.id for g in _user.groups}
        excluded = await get_student_excluded_category_ids(
            db, user_program_ids, user_group_ids
        )
        visible_homes = await get_student_visible_home_collection_ids(
            db, _user, user_program_ids, user_group_ids, excluded
        )
        stmt = stmt.where(student_visible_images_clause(excluded, visible_homes))
    stmt = stmt.order_by(Image.sort_order, Image.name)
    result = await db.execute(stmt)
    scrub = _user.role == "student"
    names = await uploader_names_by_image(db) if _user.role in UPLOADER_NAME_ROLES else {}
    rows = result.scalars().all()
    locations = await resolve_image_locations(db, rows, _user)
    items = []
    for img in rows:
        item = image_out(img, scrub_instructor_note=scrub, model=ImageListItemOut)
        item.uploaded_by_name = names.get(img.id)
        item.location = locations.get(img.id)
        items.append(item)
    return items


# Literal routes must register before `/{image_id}` — FastAPI matches in
# registration order, so a later static route would be swallowed by the
# parameterized one and 422 on the int conversion.
@router.get("/collections-map", response_model=dict[int, list[CollectionRefOut]])
async def image_collections_map(
    _user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Per-image collection membership for the Manage images table's
    Collections column — ``{image_id: [{id, name}]}`` covering every
    membership where BOTH the collection and the image are visible to the
    caller (students never learn a private/restricted collection exists, nor
    a membership on an image they cannot see).

    Bulk sibling of ``GET /api/images/{id}/collections``: one query instead
    of per-row calls, fetched lazily by the frontend only while the column
    is enabled. Self-gated by ``COLLECTIONS_ENABLED`` — the
    ``CollectionsFeatureMiddleware`` prefix only covers ``/api/collections``.
    """
    if not settings.collections_enabled or not collections_accessible_to(_user):
        raise HTTPException(status_code=404, detail="Not Found")

    stmt = (
        select(CollectionImage.image_id, Image, Collection)
        .join(Collection, CollectionImage.collection_id == Collection.id)
        .join(Image, CollectionImage.image_id == Image.id)
        .order_by(CollectionImage.image_id, Collection.name, Collection.id)
    )
    rows = (await db.execute(stmt)).all()

    ctx = await _ViewerContext.build(db, _user, admin_access)
    result: dict[int, list[CollectionRefOut]] = {}
    for image_id, img, collection in rows:
        if not ctx.can_view_image(img) or not ctx.can_view(collection):
            continue
        refs = result.setdefault(image_id, [])
        if not any(ref.id == collection.id for ref in refs):
            refs.append(CollectionRefOut(id=collection.id, name=collection.name))
    return result


@router.get("/{image_id}", response_model=ImageOut)
async def get_image(
    image_id: int,
    _user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
):
    img = await _get_visible_image(db, _user, image_id)
    out = image_out(img, scrub_instructor_note=_user.role == "student")
    locations = await resolve_image_locations(db, [img], _user)
    out.location = locations.get(img.id)
    return out


async def _get_visible_image(db: AsyncSession, user: User, image_id: int) -> Image:
    img = await db.get(Image, image_id)
    # A binned image is indistinguishable from a missing one, for every role.
    if not image_is_live(img):
        raise HTTPException(status_code=404, detail="Image not found")
    if user.role == "student":
        user_program_ids = {p.id for p in user.programs}
        user_group_ids = {g.id for g in user.groups}
        if not await can_student_open_image(
            db, img, user, user_program_ids, user_group_ids
        ):
            raise HTTPException(status_code=404, detail="Image not found")
    return img


@router.get("/{image_id}/source-info", response_model=ImageSourceInfoOut)
async def get_image_source_info(
    image_id: int,
    user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
) -> ImageSourceInfoOut:
    await _get_visible_image(db, user, image_id)
    return await build_image_source_info(db, image_id, user)


@router.get("/{image_id}/collections", response_model=list[CollectionSummaryOut])
async def list_image_collections(
    image_id: int,
    _user: Annotated[User, Depends(get_current_user)],
    db: AsyncSession = Depends(get_db),
    admin_access: Annotated[bool, Depends(admin_access_opt_in)] = False,
):
    """Collections the given image belongs to that the caller may view (#1586).

    Self-gated by ``COLLECTIONS_ENABLED``: the ``CollectionsFeatureMiddleware``
    prefix only covers ``/api/collections``, so this ``/images`` path checks the
    flag here or it would leak collection names while the feature is dark-launched
    off. The image is behind the same 404 gate as ``GET /api/images/{id}`` (a
    hidden/inactive image is indistinguishable from a missing one), then the
    collection set is filtered through ``_ViewerContext.can_view`` so a student
    never learns a private/restricted collection exists.
    """
    if not settings.collections_enabled or not collections_accessible_to(_user):
        raise HTTPException(status_code=404, detail="Not Found")

    await _get_visible_image(db, _user, image_id)

    stmt = (
        select(Collection)
        .join(CollectionImage, CollectionImage.collection_id == Collection.id)
        .where(CollectionImage.image_id == image_id)
        .order_by(Collection.name.asc(), Collection.id.asc())
    )
    collections = (await db.execute(stmt)).scalars().unique().all()

    ctx = await _ViewerContext.build(db, _user, admin_access)
    visible = [c for c in collections if ctx.can_view(c)]
    return [collection_summary_out(ctx, c) for c in visible]


@router.post("/", response_model=ImageOut, status_code=201)
async def create_image(
    body: ImageCreate,
    _user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
):
    with tracer.start_as_current_span("image.create") as span:
        try:
            img = Image(
                name=body.name,
                thumb=body.thumb,
                tile_sources=body.tile_sources,
                category_id=body.category_id,
                copyright=body.copyright,
                description=body.description,
                instructor_note=body.instructor_note,
                active=body.active,
                sort_order=body.sort_order,
                metadata_=body.metadata_extra or {},
                width=body.width,
                height=body.height,
                file_size=body.file_size,
            )
            db.add(img)
            if body.category_id is not None:
                await bump_browse_revision(db)
            await db.commit()
            await db.refresh(img)
            span.set_attribute("image.id", img.id)
            span.set_attribute("image.category_id", body.category_id or 0)
            return img
        except Exception as exc:
            record_exception_if_server_error(span, exc)
            raise


@router.patch("/bulk", response_model=list[ImageOut])
async def bulk_update_images(
    body: ImageBulkUpdate,
    _user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
):
    """Bulk-update fields for multiple images."""
    with tracer.start_as_current_span("image.bulk_update") as span:
        try:
            span.set_attribute("image.count", len(body.image_ids))
            stmt = select(Image).where(Image.id.in_(body.image_ids), live_images_clause())
            result = await db.execute(stmt)
            images = result.scalars().all()
            if len(images) != len(set(body.image_ids)):
                raise HTTPException(status_code=404, detail="One or more images not found")
            update_data = body.model_dump(exclude_unset=True, exclude={"image_ids"})
            # Collection homes (epic #2091): destination keys are handled as
            # a per-image home transition, not plain column writes.
            home_key_present = "home_collection_id" in update_data
            target_home = update_data.pop("home_collection_id", None)
            keep_link = bool(update_data.pop("keep_link", False))
            home_collection = None
            if home_key_present and target_home is not None:
                home_collection = await validate_home_collection(
                    db, _user, target_home
                )
            # Homing always unfiles; with no home key the category write
            # (or the existing value) stands.
            new_category_value = (
                None if home_key_present else update_data.get("category_id")
            )

            def _home_transition(img: Image) -> tuple[bool, bool]:
                """(rehome, unhome) for one image under this request."""
                rehome = (
                    home_key_present
                    and target_home is not None
                    and target_home != img.home_collection_id
                )
                # Same echo guard as update_image: only a category write
                # naming an actual category moves a homed image out; an
                # echoed null leaves the home intact.
                unhome = img.home_collection_id is not None and (
                    (home_key_present and target_home is None)
                    or (
                        not home_key_present
                        and update_data.get("category_id") is not None
                    )
                )
                return rehome, unhome

            # A bulk category move changes scope membership: invalidate the
            # tile-order revisions of every source scope and the destination
            # scope so clients of PUT /api/tile-order get a 409 instead of
            # silently overwriting. Revision locks are taken before any row
            # mutation, matching PUT /api/tile-order's revision-then-rows
            # lock order (docs/tile-ordering.md).
            if "category_id" in update_data or home_key_present:
                moved = [
                    img
                    for img in images
                    if img.category_id != new_category_value
                    or any(_home_transition(img))
                ]
                if moved:
                    affected = {scope_key_for(img.category_id) for img in moved}
                    affected.add(scope_key_for(new_category_value))
                    await bump_scopes(db, affected)

            # Only apply changes and bump the per-image version when this image
            # is actually changing. Skip both the version bump and the write for
            # unchanged rows so a no-op bulk edit does not advance versions behind
            # a stale 304 (issue #975 / #1108).
            browse_dirty = False
            changed_images = []
            for img in images:
                new_category_id = (
                    new_category_value
                    if "category_id" in update_data or home_key_present
                    else img.category_id
                )
                rehome, unhome = _home_transition(img)
                fields_dirty = any(
                    getattr(img, key) != value for key, value in update_data.items()
                )
                if img.category_id is None and new_category_id is None and not (rehome or unhome):
                    # Uncategorized and staying uncategorized — still count as
                    # changed if any provided field differs, but it cannot affect
                    # the browse tree.
                    if fields_dirty:
                        changed_images.append(img)
                    continue
                if fields_dirty or rehome or unhome:
                    changed_images.append(img)
                    browse_dirty = True

            # When the batch rehomes into a collection, every changed image
            # is unfiled by the transition itself — keep the generic setattr
            # loop from re-filing it.
            if home_key_present and target_home is not None:
                update_data.pop("category_id", None)

            removed_home_thumbs: list[str | None] = []
            for img in changed_images:
                rehome, unhome = _home_transition(img)
                # Home transition first (epic #2091 rule 6 / decision 8):
                # membership follows the home in the same transaction, and
                # a homed image is never filed in a category.
                if unhome:
                    removed_home_thumbs += await drop_home_membership(
                        db, img, keep_link=keep_link
                    )
                    img.home_collection_id = None
                if rehome:
                    assert home_collection is not None
                    if img.home_collection_id is not None:
                        removed_home_thumbs += await drop_home_membership(
                            db, img, keep_link=keep_link
                        )
                    img.home_collection_id = home_collection.id
                    # A homed image is never filed in a category
                    # (CHECK ck_images_single_home) — homing unfiles it.
                    img.category_id = None
                    await ensure_home_membership(db, img, home_collection.id)
                for key, value in update_data.items():
                    setattr(img, key, value)
                img.version = img.version + 1
            if not browse_dirty:
                # Uncategorized-staying images can still affect the list
                # rows / tree via collections that render their
                # thumb/active state.
                root_ids = [
                    img.id for img in changed_images if img.category_id is None
                ]
                if root_ids and await image_ids_in_collections(db, root_ids):
                    browse_dirty = True
            if browse_dirty:
                await bump_browse_revision(db)
            await db.commit()
            await cleanup_slot_thumbs(removed_home_thumbs)
            # Reload updated images
            stmt = select(Image).where(Image.id.in_(body.image_ids), live_images_clause()).order_by(Image.sort_order, Image.name)
            result = await db.execute(stmt)
            return result.scalars().all()
        except Exception as exc:
            record_exception_if_server_error(span, exc)
            raise


@router.patch("/{image_id}", response_model=ImageOut)
async def update_image(
    image_id: int,
    body: ImageUpdate,
    request: Request,
    _user: Annotated[User, Depends(require_role("admin", "instructor"))],
    db: AsyncSession = Depends(get_db),
):
    with tracer.start_as_current_span("image.update") as span:
        try:
            span.set_attribute("image.id", image_id)
            img = await db.get(Image, image_id)
            if not image_is_live(img):
                raise HTTPException(status_code=404, detail="Image not found")

            # An ordering write (sort_order or a category move) must
            # invalidate the affected scopes' tile-order revisions so a
            # client holding an older revision gets a 409 instead of
            # silently overwriting this change. Revision locks are taken
            # before any row mutation, matching PUT /api/tile-order's
            # revision-then-rows lock order (docs/tile-ordering.md).
            # Only an actual value change invalidates: edit dialogs echo the
            # current category_id/sort_order back on every save, and bumping
            # on presence alone would 409 clients whose cached revision is
            # still accurate.
            ordering_fields = body.model_dump(exclude_unset=True)

            # Collection homes (epic #2091): the destination keys are handled
            # as a home transition, not as plain column writes — pop them
            # before the generic dirty/setattr loops. ``home_collection_id``
            # non-null moves the home to that collection; explicit null (or
            # a ``category_id`` write on a homed image) moves out.
            home_key_present = "home_collection_id" in ordering_fields
            target_home = ordering_fields.get("home_collection_id")
            keep_link = bool(ordering_fields.get("keep_link", False))
            home_collection = None
            if home_key_present and target_home is not None:
                home_collection = await validate_home_collection(
                    db, _user, target_home
                )
            # Homing always unfiles; with no home key the category write
            # (or the existing value) stands.
            new_category_id = (
                None
                if home_key_present
                else ordering_fields.get("category_id", img.category_id)
            )
            rehome = (
                home_key_present
                and target_home is not None
                and target_home != img.home_collection_id
            )
            # A ``category_id`` write moves a homed image out only when it
            # names an actual category. Edit dialogs echo ``category_id:
            # null`` on every save (the image is unfiled while homed), and
            # reading that echo as "move to root" would publish the image
            # past its home's restrictions. Moving to the Browse root
            # requires an explicit ``home_collection_id: null``.
            unhome = img.home_collection_id is not None and (
                (home_key_present and target_home is None)
                or (
                    not home_key_present
                    and ordering_fields.get("category_id") is not None
                )
            )
            home_dirty = rehome or unhome

            sort_changed = (
                "sort_order" in ordering_fields and ordering_fields["sort_order"] != img.sort_order
            )
            category_changed = (
                "category_id" in ordering_fields
                and ordering_fields["category_id"] != img.category_id
            )
            if sort_changed or category_changed or home_dirty:
                affected = {scope_key_for(img.category_id)}
                if category_changed or home_dirty:
                    affected.add(scope_key_for(new_category_id))
                await bump_scopes(db, affected)

            update_data = body.model_dump(exclude_unset=True)
            update_data.pop("home_collection_id", None)
            update_data.pop("keep_link", None)
            if "metadata_extra" in update_data:
                update_data["metadata_"] = update_data.pop("metadata_extra")
            # Server-side partial merge: apply provided keys to existing metadata.
            # Keys with None values are deleted; all other keys are set/updated.
            merge_patch = update_data.pop("metadata_extra_merge", None)
            if merge_patch is not None:
                current = dict(img.metadata_ or {})
                for key, value in merge_patch.items():
                    if value is None:
                        current.pop(key, None)
                    else:
                        current[key] = value
                update_data["metadata_"] = current if current else None

            # Do not bump the entity version or the browse revision when the
            # submitted values equal the current values. A no-op save should not
            # stale the client's If-Match copy or invalidate every viewer's tree
            # cache.
            is_dirty = home_dirty or any(
                getattr(img, key) != value for key, value in update_data.items()
            )
            browse_affects_tree = (
                img.category_id is not None
                or new_category_id is not None
                # Every home transition changes collection tile membership.
                or home_dirty
                # An uncategorized image can still render on a collection's
                # row/tile (cover/count), filed or not — see #1527, #1619.
                or bool(
                    await image_ids_in_collections(db, {img.id})
                )
            )
            browse_dirty = browse_affects_tree and is_dirty

            if_match = request.headers.get("If-Match")
            client_version: int | None = None
            if if_match is not None:
                span.set_attribute("image.optimistic_lock", True)
                try:
                    client_version = int(if_match.strip('"'))
                except (ValueError, TypeError):
                    raise HTTPException(status_code=400, detail="Invalid If-Match header")
            else:
                span.set_attribute("image.optimistic_lock", False)

            # Optimistic concurrency: if the client sends If-Match, verify the
            # version has not changed since the client last read the resource.
            # When the request changes data the check is performed atomically
            # via a single UPDATE … WHERE version = :client_version statement;
            # when it is a no-op the current version is re-read with a plain
            # SELECT — no UPDATE fires and nothing is expired or refreshed. The
            # version is only incremented when the request actually changes
            # data, so no-op saves do not stale the client's If-Match copy,
            # and a stale If-Match still fails with 409 either way.
            if client_version is not None:
                if is_dirty:
                    new_version = client_version + 1
                    cas = await db.execute(
                        sql_update(Image)
                        .where(Image.id == image_id, Image.version == client_version)
                        .values(version=new_version)
                    )
                    if cas.rowcount == 0:
                        raise HTTPException(
                            status_code=409,
                            detail="Resource has been modified by another client",
                        )
                    img.version = new_version
                else:
                    current_version = await db.scalar(
                        select(Image.version).where(Image.id == image_id)
                    )
                    if current_version is None:
                        raise HTTPException(status_code=404, detail="Image not found")
                    if current_version != client_version:
                        raise HTTPException(
                            status_code=409,
                            detail="Resource has been modified by another client",
                        )
            elif is_dirty:
                img.version = img.version + 1

            if is_dirty:
                # Home transition first (epic #2091 rule 6 / decision 8):
                # membership follows the home in the same transaction, and
                # a homed image is never filed in a category.
                removed_home_thumbs: list[str | None] = []
                if unhome:
                    removed_home_thumbs += await drop_home_membership(
                        db, img, keep_link=keep_link
                    )
                    img.home_collection_id = None
                if rehome:
                    assert home_collection is not None
                    if img.home_collection_id is not None:
                        # Collection → collection: the old home's membership
                        # is dropped (or kept as a link) like any move-out.
                        removed_home_thumbs += await drop_home_membership(
                            db, img, keep_link=keep_link
                        )
                    img.home_collection_id = home_collection.id
                    img.category_id = None
                    update_data.pop("category_id", None)
                    await ensure_home_membership(db, img, home_collection.id)
                for key, value in update_data.items():
                    setattr(img, key, value)

                if browse_dirty:
                    await bump_browse_revision(db)
                await db.commit()
                await cleanup_slot_thumbs(removed_home_thumbs)
                await db.refresh(img)

            response = Response(
                content=ImageOut.model_validate(img).model_dump_json(),
                media_type="application/json",
            )
            response.headers["ETag"] = f'"{img.version}"'
            return response
        except Exception as exc:
            record_exception_if_server_error(span, exc)
            raise





@router.post("/{image_id}/replace", response_model=SourceImageOut, status_code=201)
async def replace_image(
    image_id: int,
    file: Annotated[UploadFile, File()],
    background_tasks: BackgroundTasks,
    _user: Annotated[User, Depends(require_role("admin", "instructor"))],
    request: Request,
    db: AsyncSession = Depends(get_db),
    name: Annotated[str | None, Form()] = None,
    category_id: Annotated[str | None, Form()] = None,
    copyright: Annotated[str | None, Form()] = None,
    description: Annotated[str | None, Form()] = None,
    instructor_note: Annotated[str | None, Form()] = None,
    # Deprecated alias for `description` (frontend <2.0.0).
    note: Annotated[str | None, Form()] = None,
    active: Annotated[str | None, Form()] = None,
    metadata_extra: Annotated[str | None, Form()] = None,
) -> SourceImage:
    """Replace an existing image file, optionally updating metadata atomically.

    Uploads a new source file and triggers background processing that will
    regenerate tiles and thumbnails, update image dimensions and file size,
    and clear all canvas annotations and overlay metadata.

    When metadata fields are included in the multipart form, the image record
    is updated in the same transaction as the source-image creation, ensuring
    both succeed or both fail.

    In required task-execution mode, a rejected enqueue restores the target
    metadata and version when no concurrent image update has superseded it.
    """
    with tracer.start_as_current_span("image.replace") as span:
        try:
            span.set_attribute("image.id", image_id)
            img = await db.get(Image, image_id)
            if not image_is_live(img):
                raise HTTPException(status_code=404, detail="Image not found")

            if not file.filename:
                raise HTTPException(status_code=400, detail="No file provided")

            if not is_valid_image(file.filename, file.content_type):
                raise HTTPException(status_code=400, detail="File must be an image")

            original_filename = sanitize_upload_filename(file.filename)

            # FastAPI turns an empty multipart field into None, same as an
            # omitted one; recover an explicit "" so it clears the value.
            form = await request.form()
            category_id, copyright, description, instructor_note, note = (
                "" if value is None and key in form else value
                for key, value in (
                    ("category_id", category_id),
                    ("copyright", copyright),
                    ("description", description),
                    ("instructor_note", instructor_note),
                    ("note", note),
                )
            )
            if note is not None:
                if description is not None:
                    raise HTTPException(
                        status_code=400,
                        detail="note and description are mutually exclusive",
                    )
                description = note

            # ── Apply optional metadata updates atomically ──────────
            has_metadata = any(
                v is not None
                for v in (
                    name, category_id, copyright, description, instructor_note,
                    active, metadata_extra,
                )
            )
            # Parse and validate all metadata fields up front so 400s fire
            # before any disk or database work, and so no lock is held
            # while the client streams the file.
            parsed_cat: int | None = None
            parsed_description: str | None = None
            parsed_instructor_note: str | None = None
            parsed_metadata: dict | list | None = None
            span.set_attribute("image.metadata_update", has_metadata)
            if has_metadata:
                if category_id is not None:
                    try:
                        parsed_cat = int(category_id) if category_id != "" else None
                    except (ValueError, TypeError):
                        raise HTTPException(status_code=400, detail="Invalid category_id")
                    # A homed image is never filed in a category (CHECK
                    # ck_images_single_home) and moves only via Move Image
                    # (epic #2091 decision 8) — reject a re-file attempt
                    # here rather than failing on the constraint at commit.
                    if parsed_cat is not None and img.home_collection_id is not None:
                        raise HTTPException(
                            status_code=422,
                            detail=move_required_detail([image_id]),
                        )
                try:
                    parsed_description = normalize_note_value(description)
                except ValueError:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Description must be {MAX_NOTE_LENGTH} characters or fewer",
                    )
                try:
                    parsed_instructor_note = normalize_note_value(instructor_note)
                except ValueError:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Instructor note must be {MAX_NOTE_LENGTH} characters or fewer",
                    )
                if metadata_extra is not None:
                    try:
                        parsed_metadata = json.loads(metadata_extra) if metadata_extra else None
                    except (json.JSONDecodeError, TypeError):
                        raise HTTPException(status_code=400, detail="Invalid metadata_extra")

            os.makedirs(settings.source_images_dir, exist_ok=True)

            ext = storage_extension(original_filename)
            unique_name = f"{uuid.uuid4().hex}{ext}"
            stored_path = os.path.join(settings.source_images_dir, unique_name)
            staging_path = staging_path_for(stored_path)

            # Stream to a staging name that is never committed to the
            # database: a request cancelled or killed mid-stream leaves a
            # sweepable artifact, not an apparently authoritative file
            # (#1248). The rename precedes the commit so a committed row
            # always has its file.
            try:
                file_size = await write_upload_to_staging(file, staging_path)
                os.replace(staging_path, stored_path)
            except UploadTooLargeError as exc:
                discard_staging(staging_path)
                raise HTTPException(status_code=413, detail=exc.detail)
            except OSError as exc:
                discard_staging(staging_path)
                if exc.errno == errno.ENOSPC:
                    logger.error(
                        "Replace upload failed: no space left on device",
                        extra={
                            "event": "replace.enospc",
                            "image_id": image_id,
                            "original_filename": original_filename,
                            "stored_path": stored_path,
                        },
                    )
                    raise HTTPException(
                        status_code=507,
                        detail="Insufficient storage \u2014 the data volume is full",
                    )
                raise
            except BaseException:
                # Cancellation or any other non-OSError exit mid-stream.
                discard_staging(staging_path)
                raise

            metadata_snapshot = {
                "name": img.name,
                "category_id": img.category_id,
                "copyright": img.copyright,
                "description": img.description,
                "instructor_note": img.instructor_note,
                "active": img.active,
                "metadata_": deepcopy(img.metadata_),
                "version": img.version,
            }

            # Everything below runs after the staged file was renamed to
            # its final path; failures before the commit attempt may only
            # remove the file when no committed row owns it, and once
            # commit is attempted the file is always retained — a commit
            # error does not prove the server rolled back (#1248).
            commit_attempted = False
            try:
                # Apply metadata before creating the SourceImage so the target
                # update and source-image insert remain one transaction.
                if has_metadata:
                    if category_id is not None and parsed_cat != img.category_id:
                        # A category move changes scope membership: invalidate
                        # both scopes' tile-order revisions so clients holding
                        # older revisions get a 409 instead of silently
                        # overwriting (same rule as PATCH /images/{id}).
                        await bump_scopes(
                            db,
                            {scope_key_for(img.category_id), scope_key_for(parsed_cat)},
                        )
                    if category_id is not None:
                        img.category_id = parsed_cat
                    if name is not None:
                        img.name = name
                    if copyright is not None:
                        img.copyright = copyright if copyright != "" else None
                    if description is not None:
                        img.description = parsed_description
                    if instructor_note is not None:
                        img.instructor_note = parsed_instructor_note
                    if active is not None:
                        img.active = active.lower() in ("true", "1")
                    if metadata_extra is not None:
                        img.metadata_ = parsed_metadata
                    img.version = img.version + 1

                src = SourceImage(
                    original_filename=original_filename,
                    stored_path=stored_path,
                    status="pending",
                    name=img.name,
                    category_id=img.category_id,
                    copyright=img.copyright,
                    description=img.description,
                    instructor_note=img.instructor_note,
                    active=img.active,
                    file_size=file_size,
                    uploaded_by=_user.id,
                    image_id=image_id,
                )
                db.add(src)
                if has_metadata and (
                    metadata_snapshot["category_id"] is not None
                    or img.category_id is not None
                    or await image_ids_in_collections(db, {img.id})
                ):
                    await bump_browse_revision(db)
                commit_attempted = True
                await db.commit()
                await db.refresh(src)
            except BaseException:
                if commit_attempted:
                    # Same rule as the upload route: retain the file
                    # unconditionally once COMMIT may have reached the
                    # server; an ownership query can race the in-flight
                    # transaction.
                    logger.warning(
                        "Replace commit outcome unknown; retaining file",
                        extra={
                            "event": "replace.commit_outcome_unknown",
                            "stored_path": stored_path,
                            "image_id": image_id,
                        },
                    )
                else:
                    await cleanup_unowned_final(stored_path)
                raise

            span.set_attribute("source_image.id", src.id)
            span.set_attribute("image.enqueued", False)

            logger.info(
                "Replacement image uploaded, queuing for processing",
                extra={
                    "event": "replace.accepted",
                    "source_image_id": src.id,
                    "target_image_id": image_id,
                    "original_filename": original_filename,
                },
            )

            from ..processing import process_replace_image
            from ..worker import enqueue_replace_image

            source_image_id = src.id
            target_image_id = image_id
            try:
                enqueue_result = await enqueue_replace_image(
                    source_image_id,
                    target_image_id,
                )
            except TaskQueueUnavailableError:
                try:
                    src.status = "failed"
                    src.status_message = "Failed"
                    src.error_message = (
                        "Task queue unavailable; image replacement was not started."
                    )
                    await db.commit()
                except Exception:
                    logger.exception(
                        "Failed to mark replacement source image after queue rejection",
                        extra={
                            "event": "replace.queue_rejection_bookkeeping_failed",
                            "source_image_id": source_image_id,
                            "target_image_id": target_image_id,
                        },
                    )
                    with contextlib.suppress(Exception):
                        await db.rollback()
                    try:
                        async with async_session() as recovery_db:
                            await recovery_db.execute(
                                sql_update(SourceImage)
                                .where(
                                    SourceImage.id == source_image_id,
                                    SourceImage.status == "pending",
                                )
                                .values(
                                    status="failed",
                                    status_message="Failed",
                                    error_message=(
                                        "Task queue unavailable; image replacement "
                                        "was not started."
                                    ),
                                )
                            )
                            await recovery_db.commit()
                    except Exception:
                        logger.exception(
                            "Fresh-session replacement source-image bookkeeping failed",
                            extra={
                                "event": "replace.queue_rejection_recovery_failed",
                                "source_image_id": source_image_id,
                                "target_image_id": target_image_id,
                            },
                        )
                if has_metadata:
                    try:
                        restore_result = await db.execute(
                            sql_update(Image)
                            .where(
                                Image.id == target_image_id,
                                Image.version == metadata_snapshot["version"] + 1,
                            )
                            .values(
                                name=metadata_snapshot["name"],
                                category_id=metadata_snapshot["category_id"],
                                copyright=metadata_snapshot["copyright"],
                                description=metadata_snapshot["description"],
                                instructor_note=metadata_snapshot["instructor_note"],
                                active=metadata_snapshot["active"],
                                metadata_=metadata_snapshot["metadata_"],
                                version=metadata_snapshot["version"],
                            )
                        )
                        if restore_result.rowcount == 1:
                            # The restore reverts any browse-visible fields (name,
                            # copyright, description, instructor_note, active, metadata) on a categorized image
                            # or a collection member, so the tree/list content can
                            # change. Bump the browse revision whenever the image was
                            # or becomes categorized or is a member, matching the
                            # forward-apply condition.
                            new_category_id = img.category_id
                            db.expire(img)
                            if (
                                metadata_snapshot["category_id"] is not None
                                or new_category_id is not None
                                or await image_ids_in_collections(
                                    db, {target_image_id}
                                )
                            ):
                                await bump_browse_revision(db)
                            await db.commit()
                        else:
                            await db.rollback()
                            logger.warning(
                                "Skipped replacement metadata restore after a concurrent update",
                                extra={
                                    "event": "replace.metadata_restore_skipped",
                                    "source_image_id": source_image_id,
                                    "target_image_id": target_image_id,
                                    "expected_version": metadata_snapshot["version"] + 1,
                                },
                            )
                    except Exception:
                        logger.exception(
                            "Replacement metadata restore failed after queue rejection",
                            extra={
                                "event": "replace.metadata_restore_failed",
                                "source_image_id": source_image_id,
                                "target_image_id": target_image_id,
                            },
                        )
                # The committed failed row owns stored_path, so the file
                # is retained to keep row and file consistent (#1248).
                raise
            span.set_attribute("image.enqueued", enqueue_result.queued)
            if not enqueue_result.queued:
                background_tasks.add_task(
                    process_replace_image,
                    source_image_id,
                    target_image_id,
                )

            return src
        except Exception as exc:
            record_exception_if_server_error(span, exc)
            raise


@router.delete("/bulk", status_code=204)
async def bulk_delete_images(
    body: ImageBulkDelete,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    x_client_synthetic: Annotated[bool, Header(alias="X-Client-Synthetic")] = False,
    db: AsyncSession = Depends(get_db),
):
    """Bulk-delete multiple images. The rows are binned (soft-deleted); an
    admin can restore them or purge them permanently from Recently deleted."""
    with tracer.start_as_current_span("image.bulk_delete") as span:
        try:
            span.set_attribute("image.count", len(body.image_ids))
            stmt = select(Image).where(Image.id.in_(body.image_ids), live_images_clause()).order_by(Image.id).with_for_update()
            result = await db.execute(stmt)
            images = result.scalars().all()
            if len(images) != len(set(body.image_ids)):
                raise HTTPException(status_code=404, detail="One or more images not found")
            await soft_delete_images(
                db, images, user=user, client_synthetic=x_client_synthetic
            )
        except Exception as exc:
            record_exception_if_server_error(span, exc)
            raise


@router.delete("/{image_id}", status_code=204)
async def delete_image(
    image_id: int,
    user: Annotated[User, Depends(require_role("admin", "instructor"))],
    x_client_synthetic: Annotated[bool, Header(alias="X-Client-Synthetic")] = False,
    db: AsyncSession = Depends(get_db),
):
    with tracer.start_as_current_span("image.delete") as span:
        try:
            span.set_attribute("image.id", image_id)
            img = await db.get(Image, image_id, with_for_update=True)
            if not image_is_live(img):
                raise HTTPException(status_code=404, detail="Image not found")
            await soft_delete_images(
                db, [img], user=user, client_synthetic=x_client_synthetic
            )
        except Exception as exc:
            record_exception_if_server_error(span, exc)
            raise
