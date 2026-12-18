from __future__ import annotations

from datetime import datetime, timezone
from typing import TYPE_CHECKING, Annotated, Literal

from pydantic import BaseModel, Field, computed_field, field_serializer, field_validator, model_serializer, model_validator

if TYPE_CHECKING:
    from .measurement.detector import DetectorParams

MAX_NOTE_LENGTH = 500


# ── Overlay Rect (shared validation for locked_overlays in metadata_extra) ────

class OverlayRectSchema(BaseModel):
    x: float
    y: float
    w: float
    h: float


def _validate_locked_overlays(meta: dict | None) -> dict | None:
    """Validate the ``locked_overlays`` key inside a metadata dict.

    Each entry must have numeric ``x``, ``y``, ``w``, ``h`` properties.
    Malformed entries are silently dropped; if the resulting list is empty
    the key is removed entirely.
    """
    if meta is None:
        return meta
    raw = meta.get("locked_overlays")
    if raw is None:
        return meta
    if not isinstance(raw, list):
        meta.pop("locked_overlays", None)
        return meta
    valid: list[dict] = []
    for item in raw:
        try:
            valid.append(OverlayRectSchema.model_validate(item).model_dump())
        except Exception:
            continue
    if valid:
        meta["locked_overlays"] = valid
    else:
        meta.pop("locked_overlays", None)
    return meta


def normalize_nonblank_value(v: str | None) -> str | None:
    if isinstance(v, str):
        v = v.strip()
        if not v:
            raise ValueError("must not be blank")
        return v
    return v


def normalize_optional_nonblank_value(v: str | None) -> str | None:
    if v is None:
        return v
    return normalize_nonblank_value(v)


# ── Program ──────────────────────────────────────────────

class ProgramBase(BaseModel):
    name: str


def _normalize_oidc_group(v: str | None) -> str | None:
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


def normalize_note_value(v: str | None) -> str | None:
    if v is None:
        return v
    if isinstance(v, str):
        if len(v) > MAX_NOTE_LENGTH:
            raise ValueError(f"must be {MAX_NOTE_LENGTH} characters or fewer")
        return v or None
    return v


def _fold_legacy_note(model: BaseModel) -> BaseModel:
    """Fold the deprecated ``note`` input into ``description``.

    Frontends released before the #1925 split (frontend <2.0.0) still send
    ``note`` on image writes; accept it as a temporary compatibility alias
    until those clients and their cached bundles are gone. Sending both
    keys is rejected rather than silently choosing one.
    """
    if "note" in model.model_fields_set:
        if "description" in model.model_fields_set:
            raise ValueError("note and description are mutually exclusive")
        model.description = model.note
    return model


class ProgramCreate(ProgramBase):
    oidc_group: str | None = None

    _validate_name = field_validator("name", mode="before")(normalize_nonblank_value)
    _norm_oidc = field_validator("oidc_group", mode="before")(_normalize_oidc_group)


class ProgramUpdate(BaseModel):
    name: str | None = None
    oidc_group: str | None = None

    _validate_name = field_validator("name", mode="before")(normalize_optional_nonblank_value)
    _norm_oidc = field_validator("oidc_group", mode="before")(_normalize_oidc_group)


class ProgramOut(ProgramBase):
    id: int
    oidc_group: str | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# ── Group ─────────────────────────────────────────────────

class GroupBase(BaseModel):
    name: str
    description: str | None = None


class GroupCreate(GroupBase):
    _validate_name = field_validator("name", mode="before")(normalize_nonblank_value)


class GroupUpdate(BaseModel):
    name: str | None = None
    description: str | None = None

    _validate_name = field_validator("name", mode="before")(normalize_optional_nonblank_value)


class GroupMemberOut(BaseModel):
    """Minimal user representation for group member/instructor listings."""

    id: int
    name: str
    email: str
    role: str

    model_config = {"from_attributes": True}


class GroupOut(GroupBase):
    id: int
    created_by_user_id: int | None = None
    member_ids: list[int] = []
    instructor_ids: list[int] = []
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}

    @model_validator(mode="before")
    @classmethod
    def extract_member_ids(cls, data: object) -> object:
        """Flatten the members/instructors relationships into id lists."""
        if hasattr(data, "members"):
            result = {
                name: getattr(data, name)
                for name in cls.model_fields
                if hasattr(data, name)
            }
            result["member_ids"] = [m.id for m in data.members]
            result["instructor_ids"] = [i.id for i in data.instructors]
            return result
        return data


class GroupMembersBulk(BaseModel):
    """Payload for bulk add/remove of group members or instructors."""

    user_ids: list[int]


# ── Announcement ─────────────────────────────────────────

ANNOUNCEMENT_MESSAGE_MAX_CHARS = 10_000


def _assume_utc(v: datetime | None) -> datetime | None:
    """Naive timestamps are taken as UTC so comparisons with ``now()`` never raise."""
    if isinstance(v, datetime) and v.tzinfo is None:
        return v.replace(tzinfo=timezone.utc)
    return v


AnnouncementAudience = Literal[
    "everyone", "staff", "admins", "instructors", "staff_only", "targeted"
]


class AnnouncementCreate(BaseModel):
    """``POST /api/announcements``.

    ``publish_at`` omitted → published now unless ``draft`` is true.
    ``audience='targeted'`` needs at least one program or group id.
    """

    title: str = Field(min_length=1, max_length=255)
    message: str = Field(default="", max_length=ANNOUNCEMENT_MESSAGE_MAX_CHARS)
    kind: Literal["notice", "event", "reminder", "celebration", "release", "warning"] = "notice"
    audience: AnnouncementAudience = "targeted"
    program_ids: list[int] = Field(default_factory=list)
    group_ids: list[int] = Field(default_factory=list)
    publish_at: datetime | None = None
    expires_at: datetime | None = None
    draft: bool = False
    pinned: bool = False
    banner: bool = False

    _validate_title = field_validator("title", mode="before")(normalize_nonblank_value)
    _utc_dates = field_validator("publish_at", "expires_at", mode="after")(_assume_utc)

    @model_validator(mode="after")
    def _check_targets_and_window(self) -> "AnnouncementCreate":
        if self.audience == "targeted" and not (self.program_ids or self.group_ids):
            raise ValueError("A targeted announcement needs at least one program or group")
        if self.audience != "targeted" and (self.program_ids or self.group_ids):
            raise ValueError("program_ids/group_ids are only valid with audience='targeted'")
        if self.publish_at and self.expires_at and self.expires_at <= self.publish_at:
            raise ValueError("expires_at must be after publish_at")
        return self


class AnnouncementUpdate(BaseModel):
    """``PATCH /api/announcements/{id}``.

    Only supplied fields change. ``draft=true`` unpublishes; ``draft=false``
    publishes now when no ``publish_at`` is given. ``notify_again`` bumps
    ``notified_at`` so every reader sees the announcement as new again.
    """

    title: str | None = Field(default=None, min_length=1, max_length=255)
    message: str | None = Field(default=None, max_length=ANNOUNCEMENT_MESSAGE_MAX_CHARS)
    kind: Literal["notice", "event", "reminder", "celebration", "release", "warning"] | None = None
    audience: AnnouncementAudience | None = None
    program_ids: list[int] | None = None
    group_ids: list[int] | None = None
    publish_at: datetime | None = None
    expires_at: datetime | None = None
    clear_expires_at: bool = False
    draft: bool | None = None
    pinned: bool | None = None
    banner: bool | None = None
    notify_again: bool = False

    _validate_title = field_validator("title", mode="before")(normalize_optional_nonblank_value)
    _utc_dates = field_validator("publish_at", "expires_at", mode="after")(_assume_utc)

    def touches_targeting(self) -> bool:
        return (
            self.audience is not None
            or self.program_ids is not None
            or self.group_ids is not None
        )


class AnnouncementOut(BaseModel):
    """One card in ``inbox`` / ``mine``. ``seen_count`` / ``audience_size`` are
    only populated for admin, instructor and staff callers."""

    id: int
    title: str
    message: str
    kind: str
    icon: str
    severity: str
    audience: str
    author_id: int | None
    author_name: str
    author_role: str | None = None
    program_ids: list[int]
    program_names: list[str]
    group_ids: list[int]
    group_names: list[str]
    publish_at: datetime | None
    expires_at: datetime | None
    notified_at: datetime | None
    pinned: bool
    banner: bool
    status: Literal["draft", "scheduled", "live", "expired"]
    seen: bool
    reactions: dict[str, int]
    my_reactions: list[str]
    media_tokens: dict[str, str]
    can_edit: bool
    seen_count: int | None = None
    audience_size: int | None = None
    created_at: datetime
    updated_at: datetime


class AnnouncementBroadcastOut(BaseModel):
    """Minimal public shape for the login screen (``GET /api/announcements/broadcast``)."""

    id: int
    title: str
    message: str
    kind: str
    icon: str
    severity: str
    publish_at: datetime | None
    expires_at: datetime | None
    updated_at: datetime
    media_tokens: dict[str, str]


class ReactionsOut(BaseModel):
    reactions: dict[str, int]
    my_reactions: list[str]


class MediaUploadOut(BaseModel):
    """``POST /api/media/``: ``tokenized_url`` is ready to paste into Markdown."""

    id: int
    url: str
    tokenized_url: str
    content_type: str
    size_bytes: int
    original_name: str


# ── Long-running Job ─────────────────────────────────────

JobStatus = Literal[
    "queued",
    "running",
    "completed",
    "completed_with_errors",
    "failed",
    "cancelling",
    "cancelled",
]

JobItemStatus = Literal[
    "queued",
    "running",
    "completed",
    "skipped",
    "failed",
    "cancelled",
]


class JobItemOut(BaseModel):
    id: int
    job_id: int
    resource_type: str
    resource_id: str | None = None
    status: JobItemStatus
    attempts: int
    progress: int
    error_message: str | None = None
    heartbeat_at: datetime | None = None
    lease_expires_at: datetime | None = None
    retry_not_before: datetime | None = None
    arq_job_id: str | None = None
    metadata_extra: Annotated[dict | None, Field(validation_alias="metadata_")] = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True, "populate_by_name": True}


class JobOut(BaseModel):
    id: int
    job_type: str
    status: JobStatus
    progress: int
    total_count: int
    completed_count: int
    failed_count: int
    skipped_count: int = 0
    cancelled_count: int
    # Derived per-request from job_items (not persisted columns on Job).
    queued_count: int = 0
    running_count: int = 0
    error_message: str | None = None
    metadata_extra: Annotated[dict | None, Field(validation_alias="metadata_")] = None
    requested_by: int | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True, "populate_by_name": True}


class JobItemsPageOut(BaseModel):
    """One keyset-paginated page of job items, ordered by ``id`` ascending."""

    items: list[JobItemOut]
    next_after_id: int | None = None


class JobRetryOut(BaseModel):
    """Result of an explicit item-retry mutation on a job."""

    requeued_count: int
    job: JobOut


class RebuildTilesCapabilityOut(BaseModel):
    """Whether this deployment accepts parallel tile-rebuild creation."""

    enabled: bool
    parallelism: int


# ── Category ──────────────────────────────────────────────

class CategoryWarning(BaseModel):
    """Non-blocking advisory returned on category create/update.

    Emitted when program and group restrictions intersect such that the
    effective (AND-gated) student audience is narrower than either dimension
    alone. The operation still succeeds; this is purely informational.
    """

    code: str
    message: str


class CategoryBase(BaseModel):
    label: str
    parent_id: int | None = None
    program_ids: list[int] = []
    group_ids: list[int] = []
    status: str | None = "active"
    sort_order: int = 0
    metadata_extra: Annotated[dict | None, Field(validation_alias="metadata_")] = None


class CategoryCreate(CategoryBase):
    _validate_label = field_validator("label", mode="before")(normalize_nonblank_value)


class CategoryUpdate(BaseModel):
    custom_cover: str | None = None
    label: str | None = None
    parent_id: int | None = None
    program_ids: list[int] | None = None
    group_ids: list[int] | None = None
    status: str | None = None
    sort_order: int | None = None
    metadata_extra: dict | None = None

    _validate_label = field_validator("label", mode="before")(normalize_optional_nonblank_value)


class TileOrderScope(BaseModel):
    parent_category_id: int | None = None


class TileOrderItemRef(BaseModel):
    type: Literal["category", "collection", "image"]
    id: int


class TileOrderRequest(BaseModel):
    scope: TileOrderScope
    expected_revision: int
    operation_id: str | None = Field(None, max_length=64)
    items: list[TileOrderItemRef]


class TileOrderItemOut(TileOrderItemRef):
    sort_order: int


class TileOrderResponse(BaseModel):
    scope: TileOrderScope
    revision: int
    browse_revision: int
    items: list[TileOrderItemOut]


class CategoryOut(CategoryBase):
    id: int
    version: int = 1
    created_at: datetime
    updated_at: datetime
    warnings: list[CategoryWarning] = []
    # Category tile cover (#1609): resolved server-side from
    # ``metadata.card_image_id`` — the pinned image id when it resolves to an
    # image in this category's subtree, plus its thumbnail URL. Resolution
    # deliberately ignores image/category visibility so the cover still
    # renders for students; ``card_thumb`` is tokenized with a
    # thumbnail-only token so it cannot unlock the full tile set.
    card_image_id: int | None = None
    card_thumb: str | None = None
    has_custom_cover: bool = False

    model_config = {"from_attributes": True, "populate_by_name": True}

    @field_serializer("card_thumb")
    def _tokenize_card_thumb(self, value: str | None) -> str | None:
        """Tokenize the card thumbnail with the thumbnail-only purpose.

        Issued only here, at serialization — after the routers' auth +
        student-visibility filtering — and never mutates the persisted
        ``thumb`` column. Non-tile URLs pass through unchanged. See
        docs/tile-delivery-boundary.md.
        """
        if value is None:
            return None
        from .tile_tokens import append_thumb_token

        return append_thumb_token(value)

    @model_validator(mode="before")
    @classmethod
    def extract_program_ids(cls, data: object) -> object:
        """Convert the 'programs'/'groups' relationships into id lists."""
        if hasattr(data, "programs"):
            result = {
                name: getattr(data, name)
                for name in cls.model_fields
                if hasattr(data, name)
            }
            result["program_ids"] = [p.id for p in data.programs]
            result["group_ids"] = [g.id for g in data.groups]
            result["metadata_extra"] = data.metadata_
            result["warnings"] = getattr(data, "_category_warnings", [])
            # Routers attach the resolved card pin (and, for students, a
            # scrubbed metadata dict without ``card_image_id``) as private
            # attributes — same pattern as ``_category_warnings``.
            metadata_override = getattr(data, "_metadata_extra_override", None)
            if metadata_override is not None:
                result["metadata_extra"] = metadata_override
            result["card_image_id"] = getattr(data, "_card_image_id", None)
            result["card_thumb"] = getattr(data, "_card_thumb", None)
            result["has_custom_cover"] = bool(getattr(data, "custom_cover_key", None))
            return result
        return data


class CategoryDeleteImpactOut(BaseModel):
    """Preflight for the delete-category confirmation (#2088, #2096).

    ``image_count`` covers live images in the subtree — the ones that move
    to the recycle bin. ``collections`` lists the collections filed
    anywhere in the subtree: the delete is a 409 while any exist (epic
    decision 24). ``linked_elsewhere`` is the warning lookup for the
    images that would be binned — which other collections link them.
    """

    subcategory_count: int
    image_count: int
    collection_count: int
    collections: list["CollectionRefOut"] = []
    linked_elsewhere: list["LinkedElsewhereImageOut"] = []


class CategoryTree(CategoryOut):
    children: list["CategoryTree"] = []
    images: list["ImageOut"] = []
    # Collections filed into this category (epic #1525). Present only when the
    # ``COLLECTIONS_ENABLED`` flag is on; unfiled collections are not Browse
    # tiles and are listed separately through the unfiled queue.
    collections: list["CollectionSummaryOut"] = []
    # Direct-member counts (#2095) so the UI can say "2 sub-categories,
    # 1 collection, 14 images" without walking the arrays. Direct members
    # only — sub-category images are never rolled up, and images inside
    # collections are counted on the collection, never here (epic rule 7:
    # a homed image belongs to its collection, not to any category).
    child_count: int = 0
    collection_count: int = 0
    image_count: int = 0


# ── Image ─────────────────────────────────────────────────

class ImageBase(BaseModel):
    name: str
    thumb: str
    tile_sources: str
    category_id: int | None = None
    copyright: str | None = None
    description: str | None = None
    instructor_note: str | None = None
    active: bool = True
    sort_order: int = 0
    metadata_extra: Annotated[dict | None, Field(validation_alias="metadata_")] = None
    width: int | None = None
    height: int | None = None
    file_size: int | None = None


class ImageCreate(ImageBase):
    # Deprecated input alias for `description` (frontend <2.0.0); excluded
    # from dumps so it never reaches the ORM as a stray attribute.
    note: Annotated[str | None, Field(exclude=True)] = None

    _validate_note = field_validator("description", "instructor_note", "note", mode="before")(normalize_note_value)
    _note_alias = model_validator(mode="after")(_fold_legacy_note)


def _validate_single_home_destination(
    category_id: int | None, home_collection_id: int | None
) -> None:
    """Epic #2091 decision 1: exactly one home. A write may carry a category
    or a collection destination, never both non-null."""
    if category_id is not None and home_collection_id is not None:
        raise ValueError(
            "category_id and home_collection_id are mutually exclusive"
        )


class ImageUpdate(BaseModel):
    name: str | None = None
    thumb: str | None = None
    tile_sources: str | None = None
    category_id: int | None = None
    # Collection homes (epic #2091): move the image's home to this
    # collection. Mutually exclusive with a non-null ``category_id``;
    # explicit null moves a homed image to the Browse root.
    home_collection_id: int | None = None
    # On move-out of a home collection, keep the image as a linked member
    # instead of dropping its membership (epic decision 8 / rule 6).
    keep_link: bool = False
    copyright: str | None = None
    description: str | None = None
    instructor_note: str | None = None
    # Deprecated input alias for `description` (frontend <2.0.0); see ImageCreate.
    note: Annotated[str | None, Field(exclude=True)] = None
    active: bool | None = None
    sort_order: int | None = None
    metadata_extra: dict | None = None
    metadata_extra_merge: dict | None = None

    _validate_note = field_validator("description", "instructor_note", "note", mode="before")(normalize_note_value)
    _note_alias = model_validator(mode="after")(_fold_legacy_note)

    @model_validator(mode="after")
    def validate_overlay_shapes(self) -> "ImageUpdate":
        if "metadata_extra" in self.model_fields_set and "metadata_extra_merge" in self.model_fields_set:
            raise ValueError(
                "metadata_extra and metadata_extra_merge are mutually exclusive"
            )
        if self.metadata_extra is not None:
            _validate_locked_overlays(self.metadata_extra)
        if self.metadata_extra_merge is not None:
            raw = self.metadata_extra_merge.get("locked_overlays")
            if raw is not None:
                _validate_locked_overlays(self.metadata_extra_merge)
        return self

    @model_validator(mode="after")
    def validate_home_destination(self) -> "ImageUpdate":
        _validate_single_home_destination(self.category_id, self.home_collection_id)
        return self


class ImageLocationOut(BaseModel):
    """Where an image lives (epic #2091, #2095) — resolved server-side so
    clients never rebuild it from the tree.

    ``category_path`` is the ``›``-joined label chain of the image's
    category, or — for a homed image — of the category its home collection
    is filed in (``None`` when the home collection is unfiled, or when a
    non-homed image sits at the Browse root). ``home_collection_id`` /
    ``home_collection_name`` are set only for homed images.
    """

    category_path: str | None = None
    home_collection_id: int | None = None
    home_collection_name: str | None = None
    # Picker cue for editors, including homes not filed in Browse.
    home_collection_hidden: bool | None = None


class ImageOut(ImageBase):
    id: int
    version: int = 1
    created_at: datetime
    updated_at: datetime
    # Collection homes (epic #2091): the collection this image is homed in;
    # mutually exclusive with ``category_id`` (both null = Browse root).
    # Read-only on responses — writes arrive through the destination picker
    # flows (#2094), never through ImageCreate/ImageUpdate. Always present,
    # null until a collection homes the image.
    home_collection_id: int | None = None
    # Resolved server-side where images are listed/opened (#2095); ``None``
    # only on payloads that never wire the resolver.
    location: ImageLocationOut | None = None

    model_config = {"from_attributes": True, "populate_by_name": True}

    @computed_field
    @property
    def note(self) -> str | None:
        """Deprecated response alias for ``description`` — kept until
        frontends <2.0.0 and cached bundles stop reading ``note``."""
        return self.description

    @field_serializer("thumb", "tile_sources")
    def _tokenize_tile_url(self, value: str) -> str:
        """Append an image-scoped ``tile_token`` at response time.

        Issuance happens only here, at serialization — after the routers'
        auth + student-visibility filtering — and never mutates the
        persisted ``thumb`` / ``tile_sources`` columns. Non-tile URLs pass
        through unchanged. See docs/tile-delivery-boundary.md.
        """
        # Imported lazily to keep this schemas module import-light.
        from .tile_tokens import append_tile_token

        return append_tile_token(value)


class ImageListItemOut(ImageOut):
    """``GET /images`` row: adds the uploader's name for admins and
    instructors (#1657); ``None`` for everyone else."""

    uploaded_by_name: str | None = None


class ImageSourceInfoOut(BaseModel):
    original_filename: str | None = None
    file_type: str | None = None
    uploaded_by_name: str | None = None
    uploaded_by_role: str | None = None


# ── Source Image ─────────────────────────────────────────

class SourceImageOut(BaseModel):
    id: int
    original_filename: str
    status: str
    progress: int = 0
    error_message: str | None = None
    status_message: str | None = None
    name: str | None = None
    category_id: int | None = None
    # Collection homes (epic #2091): destination collection the processed
    # image will be homed in; mutually exclusive with ``category_id``.
    home_collection_id: int | None = None
    copyright: str | None = None
    description: str | None = None
    instructor_note: str | None = None
    active: bool = True
    image_id: int | None = None
    file_size: int | None = None
    source_checksum: str | None = None
    tile_settings_hash: str | None = None
    tiles_generated_at: datetime | None = None
    tile_cache_status: str
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}

    @computed_field
    @property
    def note(self) -> str | None:
        """Deprecated response alias for ``description`` (frontend <2.0.0)."""
        return self.description


# ── Tile Rebuild (issue #735) ─────────────────────────────

class RebuildTilesRequest(BaseModel):
    """Parameters for an operator-triggered tile rebuild.

    ``scope`` selects which tile sets to rebuild; ``image_ids`` optionally
    narrows the population to specific images. Already-current tile sets are
    skipped unless ``scope == "all"``, keeping the operation idempotent.
    """

    scope: str = "missing_stale"
    image_ids: list[int] | None = None

    @field_validator("scope")
    @classmethod
    def _validate_scope(cls, value: str) -> str:
        # Mirrors ``processing.REBUILD_SCOPES`` — duplicated deliberately so this
        # schema does not import ``processing`` (which pulls in pyvips at parse
        # time). Keep the two in sync; the runner re-validates as a backstop.
        allowed = {"missing", "stale", "missing_stale", "all"}
        if value not in allowed:
            raise ValueError(
                f"scope must be one of {sorted(allowed)}, got {value!r}"
            )
        return value


class FileRestoreRequest(BaseModel):
    """Parameters for restoring a single file from a snapshot."""

    snapshot_name: str
    member_path: str

    _validate_snapshot = field_validator("snapshot_name", mode="before")(normalize_nonblank_value)
    _validate_member_path = field_validator("member_path", mode="before")(normalize_nonblank_value)


class FilesImportArchiveOut(BaseModel):
    archive_task_id: int
    original_filename: str | None = None
    size_bytes: int
    created_at: datetime
    last_status: str


class FilesImportArchiveRetentionPolicyOut(BaseModel):
    """Active retention policy for retained files-import archives.

    ``0`` means that dimension is disabled (retain indefinitely).
    """

    retention_count: int
    retention_days: int


class FilesImportRerunRequest(BaseModel):
    archive_task_id: int


class UploadChunkResponse(BaseModel):
    """Status returned after appending a chunk to an in-progress upload."""

    bytes_received: int
    status: str


class UploadFinalizeRequest(BaseModel):
    """Finalize a chunked filesystem-import upload once all bytes are received."""

    total_bytes: int = Field(..., ge=1)


class UploadStatusResponse(BaseModel):
    """Current offset for resuming a chunked filesystem-import upload."""

    bytes_received: int
    status: str


# ── Bulk Import Job ──────────────────────────────────────

class BulkImportJobOut(BaseModel):
    id: int
    status: str
    category_id: int | None = None
    # Collection homes (epic #2091): batch destination collection;
    # mutually exclusive with ``category_id``.
    home_collection_id: int | None = None
    total_count: int
    completed_count: int
    failed_count: int
    errors: list[dict] | None = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


# ── User ──────────────────────────────────────────────────

class UserBase(BaseModel):
    name: str
    email: str
    role: str = "student"
    active: bool = True
    program_ids: list[int] = []
    metadata_extra: Annotated[dict | None, Field(validation_alias="metadata_")] = None


class PasswordSetupRequest(BaseModel):
    token: str
    password: str = Field(min_length=8)

    @field_validator("password")
    @classmethod
    def validate_password_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Password must be at most 72 UTF-8 bytes")
        return value


class ChangePasswordRequest(BaseModel):
    current_password: str | None = None
    new_password: str = Field(min_length=8)

    @field_validator("new_password")
    @classmethod
    def validate_password_bytes(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Password must be at most 72 UTF-8 bytes")
        return value


class PasswordSetupLinkOut(BaseModel):
    setup_token: str
    expires_at: datetime


class UserCreate(UserBase):
    password: str | None = Field(default=None, min_length=8)
    must_change_password: bool = False

    _validate_name = field_validator("name", mode="before")(normalize_nonblank_value)
    _validate_email = field_validator("email", mode="before")(normalize_nonblank_value)


class UserUpdate(BaseModel):
    name: str | None = None
    email: str | None = None
    role: str | None = None
    active: bool | None = None
    program_ids: list[int] | None = None
    password: str | None = Field(default=None, min_length=8)
    must_change_password: bool | None = None
    metadata_extra: dict | None = None
    # Epic #2091 decision 21: required when the edit would strand a
    # collection that holds images (demoting or deactivating its last
    # eligible owner); the router 409s ``reassign_required`` otherwise.
    reassign_to_user_id: int | None = None

    _validate_name = field_validator("name", mode="before")(normalize_optional_nonblank_value)
    _validate_email = field_validator("email", mode="before")(normalize_optional_nonblank_value)


class UserBulkUpdate(BaseModel):
    user_ids: list[int]
    program_ids: list[int] = []


class UserBulkRoleUpdate(BaseModel):
    user_ids: list[int]
    role: str
    reassign_to_user_id: int | None = None


class UserBulkActiveUpdate(BaseModel):
    user_ids: list[int]
    active: bool
    reassign_to_user_id: int | None = None


class UserBulkDelete(BaseModel):
    user_ids: list[int]
    reassign_to_user_id: int | None = None


# ── Image Bulk Operations ────────────────────────────────

class LinkedOriginalMove(BaseModel):
    image_id: int = Field(gt=0)
    source_category_id: int | None = Field(gt=0)
    source_collection_id: int | None = Field(gt=0)
    destination_id: int = Field(gt=0)
    destination_version: int = Field(gt=0)


class MoveLinkedOriginals(BaseModel):
    moves: list[LinkedOriginalMove] = Field(min_length=1)

    @field_validator("moves")
    @classmethod
    def unique_originals(cls, moves: list[LinkedOriginalMove]) -> list[LinkedOriginalMove]:
        if len({move.image_id for move in moves}) != len(moves):
            raise ValueError("Choose only one destination per original")
        return moves


class ImageBulkUpdate(BaseModel):
    image_ids: list[int]
    category_id: int | None = None
    # Collection homes (epic #2091): move every listed image's home to this
    # collection. Mutually exclusive with a non-null ``category_id``;
    # explicit null moves homed images to the Browse root.
    home_collection_id: int | None = None
    # On move-out of a home collection, keep images as linked members
    # instead of dropping their membership (epic decision 8 / rule 6).
    keep_link: bool = False
    copyright: str | None = None
    description: str | None = None
    instructor_note: str | None = None
    # Deprecated input alias for `description` (frontend <2.0.0); see ImageCreate.
    note: Annotated[str | None, Field(exclude=True)] = None
    active: bool | None = None

    _validate_note = field_validator("description", "instructor_note", "note", mode="before")(normalize_note_value)
    _note_alias = model_validator(mode="after")(_fold_legacy_note)

    @model_validator(mode="after")
    def validate_home_destination(self) -> "ImageBulkUpdate":
        _validate_single_home_destination(self.category_id, self.home_collection_id)
        return self


class ImageBulkDelete(BaseModel):
    image_ids: list[int]


# ── Recycle bin ──────────────────────────────────────────────


class RecycleBinImageOut(BaseModel):
    """One row of the admin Recently deleted list.

    ``thumb`` carries a thumbnail-only token (never a full tile token), like
    category card covers. ``original_location`` is the live category path,
    or the label snapshotted at deletion time when the category is gone;
    null means the Browse root.
    """

    id: int
    name: str
    thumb: str | None = None
    original_location: str | None = None
    deleted_by: str | None = None
    deleted_at: datetime
    file_size: int | None = None

    @field_serializer("thumb")
    def _tokenize_thumb(self, value: str | None) -> str | None:
        if value is None:
            return None
        from .tile_tokens import append_thumb_token

        return append_thumb_token(value)


class RecycleBinImagesPageOut(BaseModel):
    items: list[RecycleBinImageOut]
    total: int


class RecycleBinRestoreRequest(BaseModel):
    """``category_id`` omitted restores each image to its original home —
    its category, or its home collection when it was homed and the
    collection still exists and can still be a home (422
    ``original_category_missing`` when it is gone); explicit null files at
    the Browse root; an id files into that category. ``collection_id``
    instead homes every image in that collection (epic #2091 — the
    destination a delete-to-bin restore needs when the original home
    collection no longer exists). ``fallback_category_id`` keeps per-image
    original homes and files only the ones whose original is gone —
    explicit null for the Browse root. The destination modes are mutually
    exclusive."""

    image_ids: list[int] = Field(min_length=1)
    category_id: int | None = None
    collection_id: int | None = None
    fallback_category_id: int | None = None

    @model_validator(mode="after")
    def _single_destination_mode(self) -> "RecycleBinRestoreRequest":
        chosen = [
            f
            for f in ("category_id", "collection_id", "fallback_category_id")
            if f in self.model_fields_set
        ]
        if len(chosen) > 1:
            raise ValueError(
                "category_id, collection_id and fallback_category_id are "
                "mutually exclusive"
            )
        if "collection_id" in self.model_fields_set and self.collection_id is None:
            raise ValueError(
                "collection_id must name a collection — explicit null is "
                "not a destination (use category_id: null for the Browse root)"
            )
        return self


class RecycleBinDroppedMembership(BaseModel):
    """One collection membership dropped on restore (epic rule 4).

    ``collection_id``/``collection_name`` are null when the caller may not
    view the collection — owners-only Private (epic #1975 §5) applies to
    admins without the explicit opt-in.
    """

    image_id: int
    collection_id: int | None
    collection_name: str | None
    reason: str


class RecycleBinRestoreOut(BaseModel):
    restored: list[int]
    dropped_memberships: list[RecycleBinDroppedMembership] = []


class RecycleBinPurgeRequest(BaseModel):
    image_ids: list[int] | None = None
    all: bool = False

    @model_validator(mode="after")
    def exactly_one_selection(self) -> "RecycleBinPurgeRequest":
        if self.all and self.image_ids is not None:
            raise ValueError("image_ids and all are mutually exclusive")
        if not self.all and not self.image_ids:
            raise ValueError("image_ids or all=true is required")
        return self


class UserMiniOut(UserBase):
    id: int
    last_access: datetime | None = None
    created_at: datetime
    updated_at: datetime
    program_names: list[str] = []
    group_ids: list[int] = []
    group_names: list[str] = []

    model_config = {"from_attributes": True, "populate_by_name": True}


class UserOut(UserMiniOut):
    has_local_password: bool
    oidc_linked: bool
    must_change_password: bool


# ── Collection ────────────────────────────────────────────

class CollectionOwnerOut(BaseModel):
    """One owner of a collection: a user (``user_id``) or the owning program
    (``program_id``). Exactly one of the two ids is set.

    ``role`` is the user owner's current role — it lets the frontend label
    student-curated collections without a second lookup. ``None`` on program
    entries.
    """

    user_id: int | None = None
    program_id: int | None = None
    name: str
    role: str | None = None


class OwnerlessCollectionsSummaryOut(BaseModel):
    """Ownerless (orphaned) collections split for the Admin page notice
    (epic #2091 decision 18, #2097): no user-owner rows and no owning
    program, split by whether the collection holds images."""

    total: int
    holds_images: int
    links_only: int


class CollectionPermissionsOut(BaseModel):
    """Caller-specific capabilities, mirrored from ``authz``. UX hints only —
    the backend re-checks authority on every mutation.
    """

    can_edit: bool = False
    can_change_scope: bool = False
    can_delete: bool = False
    can_transfer: bool = False
    can_hide: bool = False


class CollectionRefOut(BaseModel):
    """Thin ``{id, name}`` collection reference — used where a full
    ``CollectionSummaryOut`` would be overkill (e.g. the per-image membership
    map behind the Manage images Collections column).
    """

    id: int
    name: str


class CollectionSummaryOut(BaseModel):
    id: int
    name: str
    description: str | None = None
    type: str
    visibility: str
    # Curatorial hide (#1559): hidden collections are invisible to students
    # who don't own them; owners keep access.
    hidden: bool = False
    # Derived read-only access level (epic #1975): ``private`` when
    # ``visibility='private'``, else ``hidden`` when the flag is set, else
    # the ``visibility`` value. ``hidden`` is never set on a private row.
    access_level: Literal["private", "hidden", "restricted", "public"]
    # Co-owners (#1531): one entry per ``collection_owners`` row, plus an
    # entry for the owning program when set. Empty = orphaned (admin-managed).
    owners: list[CollectionOwnerOut] = []
    # Student-curated marker: the creator or any user-owner is a student.
    # Drives the scope-cluster badge (tile, table Scope cell, detail
    # header) and the graph legend — computed server-side so every view
    # agrees.
    student_curated: bool = False
    # Curator picker hint only. Edit authority is checked independently.
    home_eligible: bool | None = None
    image_count: int = 0
    # Epic #2091: visible-member split by home. ``homed_count`` counts
    # caller-visible members homed in this collection; ``linked_count``
    # the caller-visible members linked from elsewhere (their home is a
    # category, the Browse root, or another collection). Same visible-only
    # convention as ``image_count`` — students never learn hidden totals.
    homed_count: int = 0
    linked_count: int = 0
    cover_thumb: str | None = None
    has_custom_cover: bool = False
    # Pinned cover member (``collections.cover_image_id``) when it resolves
    # to an image visible to the caller and no custom cover is set.
    cover_image_id: int | None = None
    # Explicit "no cover" pick: the tile renders the type-logo placeholder
    # and ``cover_thumb`` is ``None`` even with members present.
    cover_blank: bool = False
    # Restriction scope rides on summaries too so Browse tiles can render the
    # collection's own program/group chips like category tiles do (#1567).
    # Empty unless ``visibility == "restricted"``.
    program_ids: list[int] = []
    group_ids: list[int] = []
    version: int = 1
    # Browse placement (epic #1525): the category the collection is filed in
    # (``None`` = unfiled, not on Browse) and its tile-order position.
    category_id: int | None = None
    sort_order: int = 0
    created_at: datetime
    updated_at: datetime
    permissions: CollectionPermissionsOut = CollectionPermissionsOut()

    @field_serializer("cover_thumb")
    def _tokenize_cover_thumb(self, value: str | None) -> str | None:
        """Tokenize the cover thumbnail like ``ImageOut.thumb`` (issued only
        after the router's visibility filtering; see docs/tile-delivery-boundary.md).
        """
        if value is None:
            return None
        from .tile_tokens import append_tile_token

        return append_tile_token(value)


class SlotViewport(BaseModel):
    x: Annotated[float, Field(strict=True, allow_inf_nan=False)]
    y: Annotated[float, Field(strict=True, allow_inf_nan=False)]
    zoom: Annotated[float, Field(strict=True, gt=0, allow_inf_nan=False)]
    rotation: Annotated[float, Field(strict=True, allow_inf_nan=False)] | None = None

    @model_serializer
    def _viewport_fields(self) -> dict[str, float]:
        result = {"x": self.x, "y": self.y, "zoom": self.zoom}
        if self.rotation is not None:
            result["rotation"] = self.rotation
        return result


class CollectionSlotOut(BaseModel):
    id: int
    viewport_state: SlotViewport | None = None
    thumb: str | None = None
    label: str | None = None

    @field_serializer("thumb")
    def _tokenize_thumb(self, value: str | None) -> str | None:
        from .tile_tokens import append_slot_thumb_token
        return append_slot_thumb_token(value) if value else None


class CollectionMemberOut(ImageOut):
    slot: CollectionSlotOut | None = None
    # Epic #2091: whether this member is homed in the collection being
    # serialized (vs linked from elsewhere). Linked members carry their
    # true ``location`` so the UI can mark them (#2100 designs the visual
    # treatment).
    homed_here: bool = False

    @model_serializer(mode="wrap")
    def _without_empty_slot(self, handler):
        result = handler(self)
        if self.slot is None:
            result.pop("slot", None)
        return result


class CollectionOut(CollectionSummaryOut):
    images: list[CollectionMemberOut] = []
    viewport_state: dict = {}
    # Nominal member count for unfiltered viewers (non-students), so the
    # detail view can distinguish "empty collection" from "all members are
    # restricted" (epic #1525 / #1529). For students the count is clamped to
    # ``len(images) + 1`` when members are hidden: it signals that restricted
    # members exist — the restricted-members message intentionally reveals
    # that — without disclosing how many. Detail-only: summaries keep the
    # visible-only ``image_count`` so tiles never reveal hidden membership.
    member_count: int = 0


class CollectionGraphNodeOut(BaseModel):
    """One collection node in a graph payload (#1628).

    ``image_count`` is the count of members visible to the *caller* — the
    same visible-only number ``CollectionSummaryOut.image_count`` reports —
    so the graph can never disclose how many members are restricted from a
    student.
    """

    id: int
    name: str
    type: str
    image_count: int
    hidden: bool = False
    # Same student-curated marker ``CollectionSummaryOut`` carries — the
    # payload otherwise omits owners entirely.
    student_curated: bool = False
    category_id: int | None = None


class CollectionGraphImageOut(BaseModel):
    """One image node: every *visible* collection containing it is listed in
    ``collection_ids`` (edges are implied — no explicit edge list).

    ``category_id`` is always populated (``None`` for uncategorized images)
    at every order — the client does not have to special-case order 3.
    """

    id: int
    name: str
    collection_ids: list[int]
    category_id: int | None = None
    # Epic #2091: a homed image's location is its home collection's filing
    # path plus the collection itself — never a bare ``category_id=None``.
    location: ImageLocationOut | None = None


class CollectionGraphCategoryOut(BaseModel):
    """One category node (#1633). ``image_count`` counts caller-visible
    images filed directly in the category (not descendants); ``path`` is
    the label chain from the root for tooltips."""

    id: int
    label: str
    path: str
    image_count: int


class LinkedElsewhereImageOut(BaseModel):
    """One homed image linked from at least one other collection (#2095).

    Backs the convert/delete linked-elsewhere warnings (epic #2091).
    ``collections`` names only the linking collections the caller may
    view; ``hidden_count`` counts the rest without revealing them.
    """

    image_id: int
    image_name: str
    collections: list[CollectionRefOut] = []
    hidden_count: int = 0


class LinkedElsewhereOut(BaseModel):
    """``GET /api/collections/{id}/linked-elsewhere`` payload."""

    images: list[LinkedElsewhereImageOut] = []


class DroppedLinkedMemberOut(BaseModel):
    """One linked member dropped by a collection-to-category conversion
    (epic #2091 decision 23): linked members are not moved — their
    membership rows go with the deleted collection."""

    image_id: int
    image_name: str


class ConvertToCategoryRequest(BaseModel):
    """``POST /api/collections/{id}/convert-to-category`` body.

    Omitted ``parent_category_id`` files the new category where the
    collection was filed; a personal (unfiled) collection must name one.
    Explicit null means the Browse root — rejected for Restricted or
    Hidden collections, whose carried restrictions need ancestor context.
    """

    parent_category_id: int | None = None


class ConvertToCategoryOut(BaseModel):
    """Conversion result: the new category plus what went with the
    collection — linked members dropped and member saved views / labels
    discarded."""

    category: "CategoryOut"
    dropped_members: list[DroppedLinkedMemberOut] = []
    discarded_saved_views: int = 0
    discarded_labels: int = 0


class ConvertToCategoryImpactOut(BaseModel):
    """Preflight for the convert-to-category confirmation (#2096): the
    linked members that would be dropped, how many member saved views and
    labels would be discarded, and the linked-elsewhere warning lookup for
    the homed images (epic decision 13)."""

    linked_members: list[DroppedLinkedMemberOut] = []
    saved_view_count: int = 0
    label_count: int = 0
    linked_elsewhere: list[LinkedElsewhereImageOut] = []


class DuplicatesReportCollectionOut(BaseModel):
    """The collection half of a duplicates-report row (#2103)."""

    id: int
    name: str
    # Where the collection is filed now — never null in the report (only
    # course collections are candidates).
    category_id: int


class DuplicatesReportCategoryOut(BaseModel):
    """The mirrored category half of a duplicates-report row (#2103)."""

    id: int
    label: str
    # Null when the category sits at the Browse root — absorb needs the
    # parent to re-file the collection, so such rows are never exact copies.
    parent_id: int | None


class DuplicatesReportRowOut(BaseModel):
    """One row of ``GET /api/collections/duplicates-report`` (#2103, epic
    #2091 decision 15): a sequence course collection whose live members are
    all homed in the same category.

    ``exact_copy`` is true only when the distinct member set equals the
    category's live direct images and the category has no sub-categories,
    no filed collections and a parent — the cases
    ``POST …/absorb-category`` accepts. Otherwise the difference fields
    describe why not. Members are always a subset of the category's images
    (every member is homed there), so the only set difference direction is
    ``extra_in_category``.
    """

    collection: DuplicatesReportCollectionOut
    category: DuplicatesReportCategoryOut
    member_count: int
    category_image_count: int
    exact_copy: bool
    extra_in_category: int
    subcategory_count: int
    category_collection_count: int


class AbsorbCategoryRequest(BaseModel):
    """``POST /api/collections/{id}/absorb-category`` body: the category
    the collection absorbs — the one its members are all homed in."""

    category_id: int


class CollectionDeleteImpactOut(BaseModel):
    """Preflight for the delete-collection confirmation (#2096): how many
    images the collection holds (they move to the recycle bin), how many
    ordinary linked members it has (their rows go with it), and the
    linked-elsewhere warning lookup for the homed images."""

    homed_count: int = 0
    linked_count: int = 0
    linked_elsewhere: list[LinkedElsewhereImageOut] = []


class CollectionsGraphOut(BaseModel):
    """Hub-and-spoke graph of all viewable collections (#1628).

    ``collections`` is ordered like ``GET /api/collections`` (``updated_at``
    desc, ``id`` desc). ``images`` is populated for ``order`` ≥ 2, sorted
    by id, each ``collection_ids`` ascending. ``categories`` is populated
    only for ``order=3`` and contains every caller-visible category holding
    ≥1 caller-visible image — including categories with no collection, so
    instructors can spot collections still to create.
    """

    order: int
    collections: list[CollectionGraphNodeOut]
    images: list[CollectionGraphImageOut] = []
    categories: list[CollectionGraphCategoryOut] = []


class CollectionGraphOut(BaseModel):
    """Single-collection perspective graph (#1628).

    ``images`` are the hub collection's caller-visible members in member
    order; ``collection_ids`` lists every visible collection containing the
    image (just ``[collection.id]`` at ``order=1``).
    ``related_collections`` are the other viewable collections sharing at
    least one visible member (``order`` ≥ 2), sorted by name then id.
    ``categories`` (``order=3`` only) is limited to the categories of the
    hub's visible members.
    """

    order: int
    collection: CollectionGraphNodeOut
    images: list[CollectionGraphImageOut] = []
    related_collections: list[CollectionGraphNodeOut] = []
    categories: list[CollectionGraphCategoryOut] = []


CollectionType = Literal["synchronized", "sequence"]
CollectionVisibility = Literal["private", "public", "restricted"]

# Mirrors ``models.SYNCHRONIZED_COLLECTION_MAX_IMAGES``; kept here so the
# request schemas stay import-free of the ORM layer.
SYNCHRONIZED_COLLECTION_MAX_IMAGES = 4
COLLECTION_NAME_MAX_LENGTH = 255  # ``collections.name`` is ``String(255)``


def normalize_collection_description(v: str | None) -> str | None:
    """Strip whitespace; a blank description clears the field (``None``)."""
    if isinstance(v, str):
        v = v.strip()
        return v or None
    return v


def validate_collection_image_ids(
    image_ids: list[int], collection_type: str | None,
) -> list[int]:
    """Reject duplicate image ids and enforce the synchronized image cap.

    Existence and per-caller visibility of each id are checked by the router
    against the database; this is the request-shape half of the contract.
    """
    from .database import settings
    if not settings.markers_enabled and len(set(image_ids)) != len(image_ids):
        raise ValueError("image_ids must not contain duplicates")
    if (
        collection_type == "synchronized"
        and len(image_ids) > SYNCHRONIZED_COLLECTION_MAX_IMAGES
    ):
        raise ValueError(
            "synchronized collections hold at most "
            f"{SYNCHRONIZED_COLLECTION_MAX_IMAGES} images"
        )
    return image_ids


class CollectionSlotInput(BaseModel):
    id: int | None = Field(default=None, gt=0)
    image_id: int = Field(gt=0)
    marker_id: int | None = Field(default=None, gt=0)
    viewport_state: SlotViewport | None = None
    label: str | None = Field(default=None, max_length=255)


class CollectionSlotSources(BaseModel):
    slots: list[CollectionSlotInput] | None = None
    source_board_id: int | None = Field(default=None, gt=0)
    marker_ids: list[int] | None = None

    @model_validator(mode="after")
    def _gate_slots(self):
        from .database import settings
        fields = {"slots", "source_board_id", "marker_ids"}
        if not settings.markers_enabled and self.model_fields_set & fields:
            raise ValueError("Collection slots require Markers to be enabled")
        return self


class CollectionCreate(CollectionSlotSources):
    name: str = Field(max_length=COLLECTION_NAME_MAX_LENGTH)
    description: str | None = None
    type: CollectionType
    visibility: CollectionVisibility = "private"
    # None applies the default: with collection domains, filed creations
    # start visible and unfiled creations cannot set the field. Otherwise
    # only a curator's visibility-omitted create starts Hidden.
    hidden: bool | None = None
    category_id: int | None = None
    image_ids: list[int] = []
    program_ids: list[int] = []
    group_ids: list[int] = []

    _validate_name = field_validator("name", mode="before")(normalize_nonblank_value)
    _validate_description = field_validator("description", mode="before")(
        normalize_collection_description
    )

    @model_validator(mode="after")
    def _check_images_and_scope(self) -> "CollectionCreate":
        validate_collection_image_ids(self.image_ids, self.type)
        if self.visibility != "restricted" and (self.program_ids or self.group_ids):
            raise ValueError(
                "program_ids/group_ids may only be set when visibility is 'restricted'"
            )
        return self


class CollectionUpdate(BaseModel):
    """PATCH body. ``type`` is immutable: it may be echoed back unchanged but
    the router rejects any change with 422. ``version`` is the optimistic
    concurrency token (must equal the collection's current version).
    """

    name: str | None = Field(None, max_length=COLLECTION_NAME_MAX_LENGTH)
    description: str | None = None
    type: CollectionType | None = None
    visibility: CollectionVisibility | None = None
    program_ids: list[int] | None = None
    group_ids: list[int] | None = None
    hidden: bool | None = None
    # Pinned tile cover: must reference a member the caller can view
    # (``null`` restores the first-member fallback). Content field — same
    # authority as ``name``/``description``.
    cover_image_id: int | None = None
    # Explicit "no cover" pick (the type-logo placeholder). ``true`` clears
    # any pinned member; a ``cover_image_id`` write clears the flag — the
    # two states are mutually exclusive.
    cover_blank: bool | None = None
    custom_cover: str | None = None
    version: int

    _validate_name = field_validator("name", mode="before")(normalize_optional_nonblank_value)
    _validate_description = field_validator("description", mode="before")(
        normalize_collection_description
    )


class CollectionMove(BaseModel):
    """POST ``/{id}/move`` body filing a collection into a category.

    ``category_id`` is required but nullable: an explicit ``null`` unfiles
    the collection so it no longer appears on Browse. ``version`` is the
    optimistic concurrency token.
    """

    category_id: int | None
    version: int


class CollectionImagesUpdate(CollectionSlotSources):
    """PUT body replacing the whole ordered image list (add/remove/reorder).

    The synchronized cap is enforced by the router, which knows the
    collection's type; duplicates are rejected here.
    """

    image_ids: list[int] = []
    version: int

    @model_validator(mode="after")
    def _require_legacy_images(self):
        from .database import settings
        if not settings.markers_enabled and "image_ids" not in self.model_fields_set:
            raise ValueError("image_ids is required")
        return self

    @field_validator("image_ids")
    @classmethod
    def _no_duplicates(cls, v: list[int]) -> list[int]:
        return validate_collection_image_ids(v, None)


class CollectionViewportUpdate(BaseModel):
    """PUT body replacing ``viewport_state`` wholesale (never a partial merge)."""

    viewport_state: dict = Field(default_factory=dict)
    version: int
    slot_viewports: dict[int, SlotViewport | None] | None = None

    @model_validator(mode="after")
    def _gate_slot_viewports(self):
        from .database import settings
        if not settings.markers_enabled:
            if "slot_viewports" in self.model_fields_set:
                raise ValueError("Slot viewports require Markers to be enabled")
            if "viewport_state" not in self.model_fields_set:
                raise ValueError("viewport_state is required")
        return self


class CollectionOwnersUpdate(BaseModel):
    """PUT ``…/owners`` body (#1531): replace the whole user-owner set.
    Targets may be any active user; ``version`` is the optimistic
    concurrency token. The router 422s when the result would orphan the
    collection (empty owner set with no program owner).
    """

    user_ids: list[int]
    version: int

    @field_validator("user_ids")
    @classmethod
    def _dedupe(cls, v: list[int]) -> list[int]:
        return list(dict.fromkeys(v))


class CollectionTransfer(BaseModel):
    """POST ``…/transfer`` body (#1531): reassign *program* ownership.

    ``program_id`` is required but nullable — an explicit ``null`` clears
    the program owner (mirroring ``CollectionMove.category_id``), which the
    router 422s unless user-owners remain. Setting a program clears the
    user-owner rows; user ownership is managed wholesale through
    ``PUT /owners`` instead.
    """

    program_id: int | None
    version: int


class CollectionBulkUpdate(BaseModel):
    """PATCH ``/collections/bulk`` body (#1578): curatorial fields only.

    ``hidden`` and ``category_id`` are the bulk-editable fields — both are
    curatorial (admin/instructor) like ``POST …/move`` and a hidden-only
    PATCH, so a single role gate covers the endpoint. ``category_id: null``
    unfiles collections from Browse (``CollectionMove`` semantics).
    Scope fields (``visibility``/``program_ids``/``group_ids``) are
    deliberately absent: scope authority is per-collection (sole owner vs
    co-owner, program membership) and ``restricted`` needs per-collection
    attach lists. No ``version`` token — bulk writes apply like
    ``PATCH /images/bulk`` and bump ``version`` on actually-changed rows.
    """

    collection_ids: list[int]
    category_id: int | None = None
    hidden: bool | None = None


class CollectionBulkDelete(BaseModel):
    """DELETE ``/collections/bulk`` body (#1578)."""

    collection_ids: list[int]


# ── Object counting (epic #1661, ephemeral jobs — no DB tables) ────────────


class CountSelection(BaseModel):
    """Selection rectangle in level-0 image pixels."""

    x: int
    y: int
    width: int = Field(gt=0)
    height: int = Field(gt=0)


class CountCreate(BaseModel):
    """``POST /api/images/{image_id}/counts`` body."""

    mode: Literal["cells", "nuclei"]
    selection: CountSelection


class CountGroupOut(BaseModel):
    group: int
    count: int


class CountObjectOut(BaseModel):
    group: int
    centroid: list[float] = Field(min_length=2, max_length=2)
    polygon: list[list[float]]


class CountJobCreatedOut(BaseModel):
    """``POST /api/images/{image_id}/counts`` -> 202."""

    job_id: str
    status: Literal["queued"]
    queue_position: int | None


class CountJobOut(BaseModel):
    """``GET /api/counts/{job_id}`` — result contract from the epic.

    Result fields (``total``/``groups``/``objects``/``preview``) are
    populated only when ``status`` is ``"done"``; ``queue_position`` only
    while ``"queued"``. ``cancelled`` and ``expired`` appear in the contract
    for the frontend but are never returned by this endpoint — cancellation
    deletes the job record and expiry is Redis TTL eviction, so both read
    as a 404.
    """

    job_id: str
    status: Literal[
        "queued", "running", "done", "failed", "cancelled", "expired"
    ]
    queue_position: int | None
    mode: Literal["cells", "nuclei"]
    selection: CountSelection
    total: int | None
    groups: list[CountGroupOut]
    objects: list[CountObjectOut]
    error: str | None
    preview: str | None


class MeasurementScanRequest(BaseModel):
    limit: int = Field(default=10, ge=1, le=50)
    category_id: int | None = None
    """True: re-detect images whose findings predate the current detector."""
    rescan: bool = False
    """True: queue every candidate, ignoring ``limit``."""
    all: bool = False


class MeasurementScanOut(BaseModel):
    image_ids: list[int]
    mode: Literal["queued", "fallback"]


class MeasurementScanProgressOut(BaseModel):
    total: int
    done: int


class MeasurementScanRemainingOut(BaseModel):
    remaining: int


# Int-typed DetectorParams fields (``advanced`` values are rounded into them).
_DETECTOR_INT_FIELDS = frozenset({
    "sat_above_background",
    "purple_hue_min",
    "purple_hue_max",
    "purple_sat_min",
})


class DetectionTuning(BaseModel):
    """Instructor-facing detection tuning (epic #1865, #1866).

    The small semantic set the review dialog exposes — raw detector
    constants never leave the backend. ``advanced`` may override any
    ``DetectorParams`` field by name for API callers but is not surfaced
    in the UI.
    """

    # 0 → strict (only obvious cells), 1 → permissive (fainter cells).
    sensitivity: float = Field(default=0.6, ge=0.0, le=1.0)
    # Smallest component radius (work-image px) that counts as a cell.
    min_cell_size: float = Field(default=3.0, gt=0.0, le=100.0)
    # Exclude dark purple-stained objects (leukocyte nuclei).
    exclude_nuclei: bool = True
    # Optional raw DetectorParams field overrides, kept out of the UI.
    advanced: dict[str, float] | None = None

    @field_validator("advanced")
    @classmethod
    def _advanced_keys_known(
        cls, value: dict[str, float] | None
    ) -> dict[str, float] | None:
        if value is None:
            return value
        from .measurement.detector import DetectorParams

        unknown = set(value) - set(DetectorParams.__dataclass_fields__)
        if unknown:
            raise ValueError(f"unknown detector params: {sorted(unknown)}")
        return value

    @model_validator(mode="after")
    def _translatable(self) -> "DetectionTuning":
        """Reject tuning that cannot become a valid ``DetectorParams``.

        ``__post_init__`` range checks (e.g. ``advanced.min_radius_px=0``)
        raise ``ValueError`` — catching it here turns what would be a 500 in
        the preview/PATCH handlers into a 422 at request validation.
        """
        try:
            self.to_detector_params()
        except ValueError as exc:
            raise ValueError(f"invalid detector params: {exc}") from exc
        return self

    def to_detector_params(self) -> DetectorParams:
        """Translate the semantic set into raw ``DetectorParams``."""
        from .measurement.detector import DetectorParams

        # Sensitivity is the inverse of the background threshold:
        # 0 → 30 (strict), ~0.6 → 15 (shipped default), 1 → 5 (faint).
        overrides: dict = {
            "sat_above_background": round(30 - 25 * self.sensitivity),
            "min_radius_px": self.min_cell_size,
        }
        if not self.exclude_nuclei:
            # ``sat > 255`` is never true — the purple mask comes out
            # empty and every foreground component is kept, nuclei too.
            overrides["purple_sat_min"] = 255
        if self.advanced:
            overrides.update(self.advanced)
        overrides = {
            k: int(round(v)) if k in _DETECTOR_INT_FIELDS else v
            for k, v in overrides.items()
        }
        return DetectorParams(**overrides)


class MeasurementFindingOut(BaseModel):
    id: int
    image_id: int
    image_name: str
    image_thumb: str
    category_id: int | None
    category_path: str | None = None
    image_width: int | None
    image_height: int | None
    status: str
    source: str
    # Epic #2091: the image's true location — ``category_path`` covers the
    # home collection's filing for homed images, whose ``category_id`` is
    # always null.
    location: ImageLocationOut | None = None
    proposed_scale: float | None
    proposed_unit: str
    objective: str | None
    confidence: float
    evidence: dict | None
    detector_version: str
    approved_scale: float | None
    approved_unit: str | None
    approved_objective: str | None
    # Calibrated px/µm per objective for this camera; None for unknown cameras.
    objective_scales: dict[str, float] | None
    # Instructor-tuned detection values saved on the finding; None = defaults.
    params: DetectionTuning | None
    reviewed_by: int | None
    reviewed_at: datetime | None
    created_at: datetime

    @field_serializer("image_thumb")
    def _tokenize_thumb(self, value: str) -> str:
        from .tile_tokens import append_tile_token

        return append_tile_token(value)


class MeasurementFindingCategoryOut(BaseModel):
    id: int
    # Full path from the root, e.g. "Hematology › Blood films".
    path: str
    count: int


class MeasurementFindingsPageOut(BaseModel):
    items: list[MeasurementFindingOut]
    total: int


class MeasurementApprove(BaseModel):
    """Optional reviewer correction; omitted fields keep the proposed value."""

    scale: float | None = Field(default=None, gt=0)
    unit: Literal["um", "nm", "mm", "cm"] | None = None
    # Omitted keeps the detected objective; an explicit null approves without one.
    objective: Literal["4", "10", "20", "40", "50", "60", "100"] | None = None


class MeasurementBulkApprove(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=200)


class MeasurementPreviewRequest(BaseModel):
    # Candidate tuning to preview; the default maps to shipped constants.
    tuning: DetectionTuning = DetectionTuning()
    # Extra payload opt-ins; "outline" adds the component-outline raster.
    include: list[Literal["outline"]] | None = None


class DetectionPreviewOut(BaseModel):
    """Read-only detection + calibration preview under candidate tuning."""

    diameter_px: float | None
    component_count: int | None
    selected_count: int | None
    peak_fraction: float | None
    proposed_scale: float | None
    proposed_unit: str
    objective: str | None
    confidence: float
    # Why no proposal was produced: source_missing, slide_too_large_for_rbc,
    # detect_failed or no_rbc_population; None on success.
    reason: str | None
    # work-image px per source px — divide mask coords by it for level-0.
    work_scale: float | None = None
    # Base64 PNG (include=outline only): 0 none, 1 rejected fill, 2 selected fill.
    outline: str | None = None


class MeasurementFindingUpdate(BaseModel):
    # Tuned detection values persisted on a pending finding; null clears.
    params: DetectionTuning | None


class MeasurementBulkApproveOut(BaseModel):
    approved: list[int]
    skipped: list[int]


class BoardCreate(BaseModel):
    name: str = Field(max_length=255)
    description: str | None = None
    visibility: Literal["private", "public", "restricted"] = "private"
    # Curatorial hide (epic #1975): supplying the field at all needs hide
    # authority — a new Board defaults to unhidden.
    hidden: bool | None = None
    program_ids: list[int] = []
    group_ids: list[int] = []

    _name = field_validator("name", mode="before")(normalize_nonblank_value)
    _description = field_validator("description", mode="before")(normalize_collection_description)

    @model_validator(mode="after")
    def _scope(self) -> "BoardCreate":
        if self.visibility != "restricted" and (self.program_ids or self.group_ids):
            raise ValueError("program_ids/group_ids require restricted visibility")
        return self


class BoardUpdate(BaseModel):
    name: str | None = Field(None, max_length=255)
    description: str | None = None
    visibility: Literal["private", "public", "restricted"] | None = None
    program_ids: list[int] | None = None
    group_ids: list[int] | None = None
    # Curatorial hide (epic #1975): a hidden-only PATCH needs hide
    # authority, not edit authority — the same carve-out collections have.
    hidden: bool | None = None
    # Pinned tile cover member; ``null`` clears the pin (first-member
    # fallback). Distinguished from "unset" via ``model_fields_set``.
    cover_marker_id: int | None = None
    # Explicit "no cover" pick — the tile renders the placeholder.
    cover_blank: bool | None = None
    version: int | None = Field(None, ge=1)

    _name = field_validator("name", mode="before")(normalize_optional_nonblank_value)
    _description = field_validator("description", mode="before")(normalize_collection_description)


class BoardOwnersUpdate(BaseModel):
    user_ids: list[int]
    version: int | None = Field(None, ge=1)

    @field_validator("user_ids")
    @classmethod
    def _dedupe(cls, value: list[int]) -> list[int]:
        return list(dict.fromkeys(value))


class BoardTransfer(BaseModel):
    program_id: int | None
    version: int | None = Field(None, ge=1)


class BoardOrderItem(BaseModel):
    board_id: int
    version: int | None = Field(None, ge=1)


class BoardOrderUpdate(BaseModel):
    items: list[BoardOrderItem]

    @model_validator(mode="after")
    def _unique(self) -> "BoardOrderUpdate":
        if len({item.board_id for item in self.items}) != len(self.items):
            raise ValueError("Duplicate Board IDs")
        return self


class BoardAssignment(BaseModel):
    board_id: int = Field(gt=0)
    sort_order: int | None = None


def validate_board_assignments(value: list[BoardAssignment]) -> list[BoardAssignment]:
    if len({item.board_id for item in value}) != len(value):
        raise ValueError("Duplicate Board assignments")
    return value


class MarkerCreate(BaseModel):
    image_id: int
    title: str = Field(max_length=255)
    description: str | None = None
    x: float = Field(allow_inf_nan=False)
    y: float = Field(allow_inf_nan=False)
    zoom: float = Field(gt=0, allow_inf_nan=False)
    rotation: float = Field(0, allow_inf_nan=False)
    favourite: bool = False
    board_assignments: list[BoardAssignment] = Field(min_length=1)

    _title = field_validator("title", mode="before")(normalize_nonblank_value)
    _description = field_validator("description", mode="before")(normalize_collection_description)
    _assignments = field_validator("board_assignments")(validate_board_assignments)


class MarkerUpdate(BaseModel):
    title: str | None = Field(None, max_length=255)
    description: str | None = None
    x: float | None = Field(None, allow_inf_nan=False)
    y: float | None = Field(None, allow_inf_nan=False)
    zoom: float | None = Field(None, gt=0, allow_inf_nan=False)
    rotation: float | None = Field(None, allow_inf_nan=False)
    favourite: bool | None = None
    board_assignments: list[BoardAssignment] | None = None
    version: int | None = Field(None, ge=1)

    _title = field_validator("title", mode="before")(normalize_optional_nonblank_value)
    _description = field_validator("description", mode="before")(normalize_collection_description)

    @field_validator("x", "y", "zoom", "rotation", "favourite", "board_assignments")
    @classmethod
    def _not_null(
        cls, value: float | bool | list[BoardAssignment] | None,
    ) -> float | bool | list[BoardAssignment]:
        if value is None:
            raise ValueError("Field may not be null")
        return value

    @field_validator("board_assignments")
    @classmethod
    def _assignments(cls, value: list[BoardAssignment] | None) -> list[BoardAssignment] | None:
        return validate_board_assignments(value) if value is not None else value


class MarkerOrderItem(BaseModel):
    marker_id: int
    version: int | None = Field(None, ge=1)


class MarkerOrderUpdate(BaseModel):
    items: list[MarkerOrderItem]

    @model_validator(mode="after")
    def _unique(self) -> "MarkerOrderUpdate":
        if len({item.marker_id for item in self.items}) != len(self.items):
            raise ValueError("Duplicate Marker IDs")
        return self


class BoardMarkerOrderItem(BaseModel):
    marker_id: int


class BoardMarkerAdd(BaseModel):
    marker_id: int = Field(gt=0)
    version: int | None = Field(None, ge=1)


class BoardMarkersOrder(BaseModel):
    items: list[BoardMarkerOrderItem]
    version: int | None = Field(None, ge=1)

    @model_validator(mode="after")
    def _unique(self) -> "BoardMarkersOrder":
        if len({item.marker_id for item in self.items}) != len(self.items):
            raise ValueError("Duplicate Marker IDs")
        return self


class BoardPermissionsOut(BaseModel):
    can_edit: bool
    can_change_scope: bool
    can_delete: bool
    can_transfer: bool
    # Curatorial hide authority (epic #1975): any admin or instructor may
    # hide/show a Board they can see — mirrors ``can_hide`` on collections.
    can_hide: bool = False


class MarkerPermissionsOut(BaseModel):
    can_edit: bool
    can_delete: bool


class MarkerOut(BaseModel):
    id: int
    image_id: int
    category_name: str | None = None
    title: str
    description: str | None = None
    x: float
    y: float
    zoom: float
    rotation: float
    thumb: str | None = None
    favourite: bool
    sort_order: int
    image_sort_order: int
    version: int
    owners: list[CollectionOwnerOut]
    board_ids: list[int]
    pointer_board_ids: list[int] = []
    source: Literal["mine", "instructor", "public"] | None = None
    permissions: MarkerPermissionsOut
    created_at: datetime
    updated_at: datetime


class BoardSummaryOut(BaseModel):
    id: int
    name: str
    description: str | None = None
    visibility: Literal["private", "public", "restricted"]
    # Curatorial hide (epic #1975): a hidden Board drops out for students
    # who do not own it; owners keep access. Never set on a private row.
    hidden: bool = False
    # Derived read-only access level: ``private`` when
    # ``visibility='private'``, else ``hidden`` when the flag is set, else
    # the ``visibility`` value.
    access_level: Literal["private", "hidden", "restricted", "public"]
    owners: list[CollectionOwnerOut]
    owner_program_id: int | None = None
    program_ids: list[int]
    group_ids: list[int]
    marker_count: int
    cover_thumb: str | None = None
    # Pinned cover member (``boards.cover_marker_id``) when it resolves to
    # a marker visible to the caller; ``None`` means the tile uses the
    # first-member fallback.
    cover_marker_id: int | None = None
    # Explicit "no cover" pick: the tile renders the Board-icon placeholder
    # and ``cover_thumb`` is ``None`` even with members present.
    cover_blank: bool = False
    sort_order: int
    version: int
    permissions: BoardPermissionsOut
    created_at: datetime
    updated_at: datetime


class BoardOut(BoardSummaryOut):
    markers: list[MarkerOut]


class FeaturesOut(BaseModel):
    """``GET /api/features``: deployment-level feature flags the frontend
    reads at boot to decide which surfaces to render. Flags are not secrets;
    the backend still enforces each one independently.
    """

    collections: bool
    markers: bool
    collections_student_access: bool
    collection_domains: bool
    # Tracks `collections`; kept for one release so SPAs built before the
    # gate's removal (which hide the My collections Browse shelf unless
    # this is true) keep rendering it. The shelf is now always on (#2104).
    collections_home_shelf: bool = True
    # Always true; kept for one release so SPAs built before the gate's
    # removal (which hide owners-only Private, curator Private and the
    # admin view-all opt-in unless this is true) keep rendering them.
    # Unified access levels are now always on (epic #1975 closes, #1986).
    access_levels: bool = True
    # Tracks `collections`; kept for one release so SPAs built before the
    # gate's removal (which hide the My Collections page and collection
    # image homes unless this is true) keep rendering them. Collection
    # homes are now always on (#2104).
    collection_homes: bool = True
    # Always true; kept for one release so SPAs built before the gate's
    # removal (which hide the counting UI unless this is true) keep rendering
    # it. Object counting is now always on (#1859).
    counting: bool = True
    # Always true; kept for one release so SPAs built before the gate's removal
    # (which hide the announcement UI unless this is true) keep rendering it.
    announcements: bool = True


# Rebuild forward refs for nested models (``CategoryTree`` embeds
# ``ImageOut`` and ``CollectionSummaryOut``, both defined below it;
# ``CategoryDeleteImpactOut`` references ``CollectionRefOut`` /
# ``LinkedElsewhereImageOut``, likewise defined below it).
CategoryTree.model_rebuild()
CategoryDeleteImpactOut.model_rebuild()
