from datetime import datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .database import Base

# Internal coordination table used only by the production backup service to
# force a bounded WAL record. It deliberately has no ORM/API model.
backup_recovery_wal_fence = Table(
    "backup_recovery_wal_fence",
    Base.metadata,
    Column("singleton", Boolean, nullable=False, primary_key=True),
    Column("generation", BigInteger, nullable=False),
    Column("fenced_at", DateTime(timezone=True), nullable=False),
    CheckConstraint(
        "singleton",
        name="ck_backup_recovery_wal_fence_singleton",
    ),
)

user_programs = Table(
    "user_programs",
    Base.metadata,
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("program_id", Integer, ForeignKey("programs.id", ondelete="CASCADE"), primary_key=True),
)

category_programs = Table(
    "category_programs",
    Base.metadata,
    Column("category_id", Integer, ForeignKey("categories.id", ondelete="CASCADE"), primary_key=True),
    Column("program_id", Integer, ForeignKey("programs.id", ondelete="CASCADE"), primary_key=True),
)

group_members = Table(
    "group_members",
    Base.metadata,
    Column("group_id", Integer, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("created_at", DateTime(timezone=True), server_default=func.now()),
)

group_instructors = Table(
    "group_instructors",
    Base.metadata,
    Column("group_id", Integer, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("created_at", DateTime(timezone=True), server_default=func.now()),
)

category_groups = Table(
    "category_groups",
    Base.metadata,
    Column("category_id", Integer, ForeignKey("categories.id", ondelete="CASCADE"), primary_key=True),
    Column("group_id", Integer, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
)


collection_programs = Table(
    "collection_programs",
    Base.metadata,
    Column("collection_id", Integer, ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True),
    Column("program_id", Integer, ForeignKey("programs.id", ondelete="CASCADE"), primary_key=True),
)

collection_groups = Table(
    "collection_groups",
    Base.metadata,
    Column("collection_id", Integer, ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True),
    Column("group_id", Integer, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
)

# Multi-owner co-management (#1531): each row grants one user an ownership
# stake in the collection. User-owners coexist with the optional
# ``owner_program_id`` program owner; a collection is orphaned only when it
# has no owner rows AND no program owner.
collection_owners = Table(
    "collection_owners",
    Base.metadata,
    Column("collection_id", Integer, ForeignKey("collections.id", ondelete="CASCADE"), primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Index("idx_collection_owners_user", "user_id"),
)


class Program(Base):
    __tablename__ = "programs"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    oidc_group: Mapped[str | None] = mapped_column(
        String(255), nullable=True, unique=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    users: Mapped[list["User"]] = relationship(
        "User", secondary=user_programs, back_populates="programs", viewonly=True,
    )


class Group(Base):
    """First-class, instructor-managed visibility group.

    Independent of programs: a category may be gated by programs and/or
    groups, and students must satisfy both dimensions (see ``visibility``).
    Group membership is students; ownership is the set of instructors in
    ``group_instructors``.  ``created_by_user_id`` is audit-only.
    """

    __tablename__ = "groups"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    members: Mapped[list["User"]] = relationship(
        "User", secondary=group_members, lazy="selectin",
    )
    instructors: Mapped[list["User"]] = relationship(
        "User", secondary=group_instructors, lazy="selectin",
    )
    categories: Mapped[list["Category"]] = relationship(
        "Category", secondary=category_groups, lazy="selectin", viewonly=True,
    )


class CustomCover:
    # Only the key travels with Browse queries. The JPEG is fetched on demand.
    custom_cover_key: Mapped[str | None] = mapped_column(String(32))
    custom_cover_jpeg: Mapped[bytes | None] = mapped_column(deferred=True)


class Category(CustomCover, Base):
    __tablename__ = "categories"
    __table_args__ = (
        # Named explicitly (matches the Alembic baseline) so that
        # ``alembic revision --autogenerate`` does not propose renaming the
        # default-generated ``ix_categories_parent_id`` to/from this index.
        Index("idx_categories_parent", "parent_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    label: Mapped[str] = mapped_column(String(255), nullable=False)
    parent_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="CASCADE"), nullable=True
    )
    status: Mapped[str | None] = mapped_column(
        String(50),
        nullable=True,
        default="active",
        server_default=text("'active'"),
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    metadata_: Mapped[dict | None] = mapped_column(
        "metadata",
        JSONB,
        nullable=True,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    children: Mapped[list["Category"]] = relationship(
        "Category", back_populates="parent", cascade="all, delete-orphan"
    )
    parent: Mapped["Category | None"] = relationship(
        "Category", back_populates="children", remote_side=[id]
    )
    images: Mapped[list["Image"]] = relationship(
        "Image", back_populates="category"
    )
    programs: Mapped[list["Program"]] = relationship(
        "Program", secondary=category_programs, lazy="selectin"
    )
    groups: Mapped[list["Group"]] = relationship(
        "Group", secondary=category_groups, lazy="selectin"
    )


class Image(Base):
    __tablename__ = "images"
    __table_args__ = (
        # Named explicitly (matches the Alembic baseline) so that
        # ``alembic revision --autogenerate`` does not propose renaming the
        # default-generated ``ix_images_category_id`` to/from this index.
        Index("idx_images_category", "category_id"),
        # Recycle bin lookup (epic #2084): the bin list scans rows where
        # ``deleted_at IS NOT NULL``.
        Index("idx_images_deleted_at", "deleted_at"),
        # Collection homes (epic #2091): lookup side of "which images are
        # homed in this collection".
        Index("idx_images_home_collection", "home_collection_id"),
        # Exactly one home (epic #2091 decision 1): a category, a
        # collection, or the Browse root (both null) — never both a
        # category and a collection.
        CheckConstraint(
            "category_id IS NULL OR home_collection_id IS NULL",
            name="ck_images_single_home",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    thumb: Mapped[str] = mapped_column(Text, nullable=False)
    tile_sources: Mapped[str] = mapped_column(Text, nullable=False)
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    # Collection homes (epic #2091): the collection this image lives in when
    # its home is a collection rather than a category. ``RESTRICT`` because
    # a collection that holds images is never deleted by cascade — the
    # delete path moves its images out first. Mutually exclusive with
    # ``category_id`` (CHECK ``ck_images_single_home``); both null means the
    # Browse root. Written only through the collection-home destination
    # flows (#2094); null on every pre-epic row.
    home_collection_id: Mapped[int | None] = mapped_column(
        ForeignKey("collections.id", ondelete="RESTRICT"), nullable=True
    )
    copyright: Mapped[str | None] = mapped_column(String(500), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    instructor_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    metadata_: Mapped[dict | None] = mapped_column(
        "metadata",
        JSONB,
        nullable=True,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    file_size: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    # Recycle bin (epic #2084): while ``deleted_at`` is set the image is
    # hidden from every read and write path for every role and is listed for
    # admins under Recently deleted. ``deleted_by_user_id`` survives the
    # deleting user's own deletion (SET NULL); ``deleted_from_label``
    # snapshots the category path at deletion time so the bin can display
    # the original location after the category itself is gone.
    deleted_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    deleted_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    deleted_from_label: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Collection homes (epic #2091, #2096): the collection the image was
    # homed in when binned. Binning NULLs ``home_collection_id`` so the
    # binned row never pins the collection against deletion (RESTRICT);
    # this plain-int tombstone (deliberately no FK — the collection may be
    # deleted later) lets Restore rehome the image when the collection
    # still exists and is still eligible.
    deleted_from_home_collection_id: Mapped[int | None] = mapped_column(
        Integer, nullable=True
    )

    category: Mapped["Category | None"] = relationship("Category", back_populates="images")


class TileOrderRevision(Base):
    """Durable ordering revision for one root/category tile scope.

    ``scope_key`` is the parent category ID, or ``ROOT_SCOPE_KEY`` (0) for the
    root scope (real category IDs start at 1). Every atomic tile-order write
    locks this row, verifies the caller's expected revision, and increments it
    in the same transaction (epic #975, issue #978).
    """

    __tablename__ = "tile_order_revisions"

    scope_key: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class BrowseState(Base):
    """Singleton browse-revision counter used to short-circuit category-tree reads.

    A single row (``id=1``) holds a monotonic revision. Any mutation that could
    affect the output of ``GET /categories/tree`` increments this value inside the
    same transaction, so clients can detect unchanged trees with a cheap ``304``
    response without loading or serializing the full tree (issue #1066).
    """

    __tablename__ = "browse_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    revision: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0, server_default="0")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class SourceImage(Base):
    __tablename__ = "source_images"
    __table_args__ = (
        # Named explicitly (matches the Alembic baseline) so that
        # ``alembic revision --autogenerate`` does not propose dropping
        # and recreating this index under a different name.
        Index("idx_source_images_status", "status"),
        # Exactly-once source-image creation per bulk-import manifest entry
        # (#1173): a resumed coordinator must never create a second
        # SourceImage for the same staged file, even when two coordinators
        # briefly overlap after a lease takeover. Partial so ordinary
        # (non-bulk) uploads are unaffected.
        Index(
            "uq_source_images_bulk_import_entry",
            "bulk_import_job_id",
            "stored_path",
            unique=True,
            postgresql_where=text("bulk_import_job_id IS NOT NULL"),
        ),
        # Lookup side of "does this collection have in-flight uploads homed
        # to it" (the level/ownership guards in collection_homes.py).
        Index("idx_source_images_home_collection", "home_collection_id"),
        # Exactly one destination (epic #2091 decision 1): the processed
        # image is filed in a category or homed in a collection, never both.
        CheckConstraint(
            "category_id IS NULL OR home_collection_id IS NULL",
            name="ck_source_images_single_home",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    original_filename: Mapped[str] = mapped_column(String(500), nullable=False)
    stored_path: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="pending",
        server_default=text("'pending'"),
    )
    progress: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    status_message: Mapped[str | None] = mapped_column(String(255), nullable=True)
    name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), nullable=True
    )
    # Collection homes (epic #2091): the destination the processed ``Image``
    # is homed in. Persisted here (not just on the request) so a failed job
    # retried later keeps its destination. Mirrors ``images`` — ``RESTRICT``
    # so a collection cannot be deleted out from under an in-flight upload,
    # and CHECK ``ck_source_images_single_home`` mirrors
    # ``ck_images_single_home``.
    home_collection_id: Mapped[int | None] = mapped_column(
        ForeignKey("collections.id", ondelete="RESTRICT"), nullable=True
    )
    copyright: Mapped[str | None] = mapped_column(String(500), nullable=True)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    instructor_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    image_id: Mapped[int | None] = mapped_column(
        ForeignKey("images.id", ondelete="SET NULL"), nullable=True
    )
    file_size: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    uploaded_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # Originating bulk-import job (#1173). Lets a resumed coordinator
    # distinguish manifest entries already converted into SourceImage rows
    # from untouched ones, and enforces one SourceImage per staged file via
    # ``uq_source_images_bulk_import_entry``.
    bulk_import_job_id: Mapped[int | None] = mapped_column(
        ForeignKey("bulk_import_jobs.id", ondelete="SET NULL"), nullable=True
    )
    # Tile-cache provenance (see app/tile_provenance.py and docs/tile-cache-provenance.md).
    # Recorded when tiles are generated so currentness can be evaluated after a
    # restore, replacement, or pipeline change without inspecting the filesystem.
    source_checksum: Mapped[str | None] = mapped_column(String(64), nullable=True)
    tile_settings_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    tiles_generated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    image: Mapped["Image | None"] = relationship("Image")
    uploader: Mapped["User | None"] = relationship("User")

    @property
    def tile_cache_status(self) -> str:
        """Effective tile-cache status (``current``/``missing``/``stale``/``failed``).

        Derived from the stored provenance fields plus the current pipeline
        settings; see :func:`app.tile_provenance.evaluate_tile_cache_status`.
        Computed (not stored) so it can never drift from the live settings hash
        when the tile-generation version changes.
        """
        from .tile_provenance import evaluate_tile_cache_status

        return evaluate_tile_cache_status(
            processing_status=self.status,
            tiles_generated_at=self.tiles_generated_at,
            tile_settings_hash=self.tile_settings_hash,
        )


class BulkImportJob(Base):
    __tablename__ = "bulk_import_jobs"
    __table_args__ = (
        # Named explicitly (matches the Alembic baseline) so that
        # ``alembic revision --autogenerate`` does not propose dropping
        # and recreating this index under a different name.
        Index("idx_bulk_import_jobs_status", "status"),
        # Enforces "at most one bulk import job is pending/processing at a
        # time" at the database level. The router's pre-check (SELECT for
        # active jobs, then INSERT) is a check-then-act race under
        # concurrent requests; this partial unique index is the actual
        # guarantee, and the router converts the resulting IntegrityError
        # into the same 409 response the pre-check produces.
        Index(
            "idx_bulk_import_jobs_single_active",
            text("(true)"),
            unique=True,
            postgresql_where=text("status IN ('pending', 'processing')"),
        ),
        # Exactly one destination (epic #2091 decision 1) — mirrors
        # ``ck_images_single_home`` for the batch-level target.
        CheckConstraint(
            "category_id IS NULL OR home_collection_id IS NULL",
            name="ck_bulk_import_jobs_single_home",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    status: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="pending",
        server_default=text("'pending'"),
    )
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), nullable=True, index=True
    )
    # Collection homes (epic #2091): batch-level destination collection,
    # copied onto each ``SourceImage`` the coordinator creates. ``RESTRICT``
    # so a collection cannot be deleted while an import into it is queued.
    home_collection_id: Mapped[int | None] = mapped_column(
        ForeignKey("collections.id", ondelete="RESTRICT"), nullable=True
    )
    total_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    completed_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    failed_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    errors: Mapped[list | None] = mapped_column(
        JSONB,
        nullable=True,
        default=list,
        server_default=text("'[]'::jsonb"),
    )
    # Staged [original_filename, stored_path] pairs for this job, persisted at
    # creation time (before the coordinator starts). If the API process is
    # restarted mid-import, startup reconciliation uses this to tell which
    # staged files were never picked up for processing and removes them
    # instead of leaking them on disk indefinitely. See
    # reconcile_stale_bulk_import_jobs.
    file_manifest: Mapped[list | None] = mapped_column(
        JSONB,
        nullable=True,
        default=list,
        server_default=text("'[]'::jsonb"),
    )
    # Durable supervisor link (#1173): points at the generic ``Job`` row
    # (``job_type="bulk_import"``) whose ``JobItem`` snapshot makes the import
    # resumable across API restarts. ``NULL`` for rows created before the
    # durable path shipped; those keep the legacy finalize-on-stale
    # reconciliation behaviour.
    job_id: Mapped[int | None] = mapped_column(
        ForeignKey("jobs.id", ondelete="SET NULL"), nullable=True
    )
    requested_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    category: Mapped["Category | None"] = relationship("Category")
    requester: Mapped["User | None"] = relationship("User")


ANNOUNCEMENT_KINDS: tuple[str, ...] = (
    "notice",
    "event",
    "reminder",
    "celebration",
    "release",
    "warning",
)
ANNOUNCEMENT_AUDIENCES: tuple[str, ...] = ("everyone", "staff", "targeted")
# ``audience='staff'`` resolves dynamically to these roles (no junction rows).
ANNOUNCEMENT_STAFF_ROLES: tuple[str, ...] = ("admin", "instructor", "staff")

announcement_programs = Table(
    "announcement_programs",
    Base.metadata,
    Column(
        "announcement_id",
        Integer,
        ForeignKey("announcements.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("program_id", Integer, ForeignKey("programs.id", ondelete="CASCADE"), primary_key=True),
)

announcement_groups = Table(
    "announcement_groups",
    Base.metadata,
    Column(
        "announcement_id",
        Integer,
        ForeignKey("announcements.id", ondelete="CASCADE"),
        primary_key=True,
    ),
    Column("group_id", Integer, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
)


class Announcement(Base):
    """A message posted to an audience (notice, event, release note, …).

    Replaces both the former singleton banner row and ``changelog_entries``
    (migration ``0042_announcements``).  ``publish_at IS NULL`` means draft;
    a row is *live* when ``publish_at <= now()`` and ``expires_at`` is NULL
    or in the future.  ``notified_at`` is the version marker compared against
    ``users.metadata_["announcement_seen"][str(id)]`` for unseen badges.
    """

    __tablename__ = "announcements"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('notice','event','reminder','celebration','release','warning')",
            name="ck_announcements_kind",
        ),
        CheckConstraint(
            "audience IN ('everyone','staff','admins','instructors','staff_only','targeted')",
            name="ck_announcements_audience",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    title: Mapped[str | None] = mapped_column(String(255), nullable=True)
    message: Mapped[str] = mapped_column(
        Text, nullable=False, default="", server_default=text("''")
    )
    kind: Mapped[str] = mapped_column(
        String(20), nullable=False, default="notice", server_default=text("'notice'")
    )
    author_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    audience: Mapped[str] = mapped_column(
        String(20), nullable=False, default="targeted", server_default=text("'targeted'")
    )
    publish_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    notified_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    pinned: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    banner: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=text("false")
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    author: Mapped["User | None"] = relationship("User", lazy="selectin")
    programs: Mapped[list["Program"]] = relationship(
        "Program", secondary=announcement_programs, lazy="selectin", passive_deletes=True
    )
    groups: Mapped[list["Group"]] = relationship(
        "Group", secondary=announcement_groups, lazy="selectin", passive_deletes=True
    )
    reactions: Mapped[list["AnnouncementReaction"]] = relationship(
        "AnnouncementReaction",
        back_populates="announcement",
        lazy="selectin",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class AnnouncementReaction(Base):
    """One emoji reaction by one user on one announcement."""

    __tablename__ = "announcement_reactions"
    __table_args__ = (
        # One reaction per reader per post (product decision, round 3 of #1832); the
        # database enforces it so concurrent PUTs cannot leave two.
        UniqueConstraint("announcement_id", "user_id", name="uq_announcement_reactions_user"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    announcement_id: Mapped[int] = mapped_column(
        ForeignKey("announcements.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[int] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    emoji: Mapped[str] = mapped_column(String(20), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    announcement: Mapped["Announcement"] = relationship(
        "Announcement", back_populates="reactions"
    )


class ContentMedia(Base):
    """An uploaded image/video referenced from announcement Markdown (#1835)."""

    __tablename__ = "content_media"

    id: Mapped[int] = mapped_column(primary_key=True)
    stored_name: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    original_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    uploader_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class User(Base):
    __tablename__ = "users"
    __table_args__ = (
        Index("ix_users_email_lower", text("lower(email)"), unique=True),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    oidc_subject: Mapped[str | None] = mapped_column(String(255), nullable=True, unique=True)
    invite_nonce: Mapped[str | None] = mapped_column(String(64), nullable=True)
    must_change_password: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=text("false")
    )
    role: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="student",
        server_default=text("'student'"),
    )
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    last_access: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    metadata_: Mapped[dict | None] = mapped_column(
        "metadata",
        JSONB,
        nullable=True,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    programs: Mapped[list["Program"]] = relationship(
        "Program", secondary=user_programs, back_populates="users", lazy="selectin"
    )
    groups: Mapped[list["Group"]] = relationship(
        "Group", secondary=group_members, lazy="selectin", viewonly=True,
    )


COLLECTION_TYPES: tuple[str, ...] = ("synchronized", "sequence")
COLLECTION_VISIBILITIES: tuple[str, ...] = ("private", "public", "restricted")

# Maximum images a ``synchronized`` collection may reference. The initial UI
# renders the first two; the extra slots are reserved for future layouts.
SYNCHRONIZED_COLLECTION_MAX_IMAGES = 4

# Student collection caps (#1583).
STUDENT_SEQUENCE_MAX_IMAGES = 20
STUDENT_MAX_COLLECTIONS_PER_TYPE = 10
STUDENT_MAX_BOARDS = 10
STUDENT_MAX_MARKERS = 200


marker_owners = Table(
    "marker_owners", Base.metadata,
    Column("marker_id", Integer, ForeignKey("markers.id", ondelete="CASCADE"), primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Index("idx_marker_owners_user", "user_id"),
)

marker_favourites = Table(
    "marker_favourites", Base.metadata,
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Column("marker_id", Integer, ForeignKey("markers.id", ondelete="CASCADE"), primary_key=True),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Index("idx_marker_favourites_marker", "marker_id"),
)

board_owners = Table(
    "board_owners", Base.metadata,
    Column("board_id", Integer, ForeignKey("boards.id", ondelete="CASCADE"), primary_key=True),
    Column("user_id", Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
    Index("idx_board_owners_user", "user_id"),
)

board_programs = Table(
    "board_programs", Base.metadata,
    Column("board_id", Integer, ForeignKey("boards.id", ondelete="CASCADE"), primary_key=True),
    Column("program_id", Integer, ForeignKey("programs.id", ondelete="CASCADE"), primary_key=True),
)

board_groups = Table(
    "board_groups", Base.metadata,
    Column("board_id", Integer, ForeignKey("boards.id", ondelete="CASCADE"), primary_key=True),
    Column("group_id", Integer, ForeignKey("groups.id", ondelete="CASCADE"), primary_key=True),
)


class Marker(Base):
    __tablename__ = "markers"
    __table_args__ = (Index("idx_markers_image", "image_id"),)

    id: Mapped[int] = mapped_column(primary_key=True)
    image_id: Mapped[int] = mapped_column(
        ForeignKey("images.id", ondelete="CASCADE"),
        nullable=False,
    )
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    x: Mapped[float] = mapped_column(Float, nullable=False)
    y: Mapped[float] = mapped_column(Float, nullable=False)
    zoom: Mapped[float] = mapped_column(Float, nullable=False)
    rotation: Mapped[float] = mapped_column(
        Float,
        nullable=False,
        default=0,
        server_default="0",
    )
    thumb: Mapped[str | None] = mapped_column(Text, nullable=True)
    sort_order: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    # Per-image drawer order (#2040): a Marker belongs to exactly one
    # Image, so its drawer position is independent of the shared
    # ``sort_order`` that drives the Boards & Markers overview list.
    image_sort_order: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
    )
    created_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
    )

    image: Mapped["Image"] = relationship("Image")
    creator: Mapped["User | None"] = relationship("User", lazy="selectin")
    owners: Mapped[list["User"]] = relationship(
        "User",
        secondary=marker_owners,
        lazy="selectin",
    )


class Board(Base):
    __tablename__ = "boards"
    __table_args__ = (
        CheckConstraint("visibility IN ('private', 'public', 'restricted')", name="ck_boards_visibility"),
        # Unified access levels (epic #1975): a Private board is never hidden.
        CheckConstraint("visibility <> 'private' OR NOT hidden", name="ck_boards_private_not_hidden"),
        Index("idx_boards_creator", "created_by_user_id"),
        Index("idx_boards_owner_program", "owner_program_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    visibility: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="private",
        server_default=text("'private'"),
    )
    sort_order: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    version: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=1,
        server_default="1",
    )
    # Pinned tile cover: a member marker picked via the tile's cover picker.
    # NULL = the tile falls back to the first member. SET NULL so deleting
    # the marker row clears the pin; the serializer also falls back when
    # the pinned marker is not a visible member.
    cover_marker_id: Mapped[int | None] = mapped_column(
        ForeignKey("markers.id", ondelete="SET NULL"), nullable=True,
    )
    # Explicit "no cover" state from the cover picker: the tile renders the
    # Board-icon placeholder instead of falling back to the first member.
    # Mutually exclusive with a pinned cover — writes to one clear the other.
    cover_blank: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Curatorial hide (epic #1975): a hidden Board drops out of student
    # view unless the student owns it — owners keep access, mirroring
    # ``Collection.hidden`` (#1559). Hidden is a flag over the audience;
    # ``visibility='private'`` is never hidden (CHECK).
    hidden: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_by_user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    owner_program_id: Mapped[int | None] = mapped_column(
        ForeignKey("programs.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
    )

    creator: Mapped["User | None"] = relationship("User", lazy="selectin")
    owners: Mapped[list["User"]] = relationship(
        "User",
        secondary=board_owners,
        lazy="selectin",
    )
    owner_program: Mapped["Program | None"] = relationship("Program", lazy="selectin")
    programs: Mapped[list["Program"]] = relationship(
        "Program",
        secondary=board_programs,
        lazy="selectin",
    )
    groups: Mapped[list["Group"]] = relationship(
        "Group",
        secondary=board_groups,
        lazy="selectin",
    )
    marker_links: Mapped[list["BoardMarker"]] = relationship(
        "BoardMarker",
        back_populates="board",
        cascade="all, delete-orphan",
        order_by="BoardMarker.sort_order",
        lazy="selectin",
    )


class BoardMarker(Base):
    __tablename__ = "board_markers"
    __table_args__ = (
        Index("idx_board_markers_order", "board_id", "sort_order"),
    )

    board_id: Mapped[int] = mapped_column(
        ForeignKey("boards.id", ondelete="CASCADE"),
        primary_key=True,
    )
    marker_id: Mapped[int] = mapped_column(
        ForeignKey("markers.id", ondelete="CASCADE"),
        primary_key=True,
    )
    sort_order: Mapped[int] = mapped_column(
        Integer,
        nullable=False,
        default=0,
        server_default="0",
    )
    is_pointer: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
        server_default="false",
    )

    board: Mapped["Board"] = relationship("Board", back_populates="marker_links")
    marker: Mapped["Marker"] = relationship("Marker", lazy="selectin")


class Collection(CustomCover, Base):
    """A user- and/or program-owned grouping of existing images.

    Collections never duplicate image or category rows; they reference
    ``images`` through ``collection_images``. User ownership is the set of
    ``collection_owners`` rows (co-management, #1531); ``owner_program_id``
    optionally names an owning program alongside them. A collection is
    *orphaned* — admin-managed until reassigned — when it has no owner rows
    AND ``owner_program_id IS NULL``. ``user_id`` is creator-only audit
    (SET NULL on user delete), not ownership. ``visibility == "restricted"``
    is scoped by ``collection_programs`` / ``collection_groups`` using the
    same dual-gate semantics as categories (see ``visibility``).
    """

    __tablename__ = "collections"
    __table_args__ = (
        CheckConstraint(
            "type IN ('synchronized', 'sequence')",
            name="ck_collections_type",
        ),
        CheckConstraint(
            "visibility IN ('private', 'public', 'restricted')",
            name="ck_collections_visibility",
        ),
        # Unified access levels (epic #1975): a Private collection is
        # never hidden and is never filed into a Browse category.
        CheckConstraint(
            "visibility <> 'private' OR NOT hidden",
            name="ck_collections_private_not_hidden",
        ),
        CheckConstraint(
            "visibility <> 'private' OR category_id IS NULL",
            name="ck_collections_private_unfiled",
        ),
        Index("idx_collections_user", "user_id"),
        Index("idx_collections_owner_program", "owner_program_id"),
        Index("idx_collections_category", "category_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    type: Mapped[str] = mapped_column(String(20), nullable=False)
    visibility: Mapped[str] = mapped_column(
        String(20),
        nullable=False,
        default="private",
        server_default=text("'private'"),
    )
    # Creator audit only (#1531): the owning users live in
    # ``collection_owners``, so this must not cascade-delete the collection.
    user_id: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True,
    )
    owner_program_id: Mapped[int | None] = mapped_column(
        ForeignKey("programs.id", ondelete="SET NULL"), nullable=True,
    )
    # Browse placement (epic #1525): the category the collection is filed in;
    # NULL = unfiled (not on Browse). Deleting the category unfiles the
    # collection rather than deleting it. ``sort_order`` is the tile-order
    # position inside a category scope.
    category_id: Mapped[int | None] = mapped_column(
        ForeignKey("categories.id", ondelete="SET NULL"), nullable=True,
    )
    sort_order: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Pinned tile cover: a member image picked via the tile's cover picker.
    # NULL = the tile falls back to the first member. SET NULL so deleting
    # the image row clears the pin; membership drops also clear it (the
    # serializer falls back when the pinned image is not a visible member).
    cover_image_id: Mapped[int | None] = mapped_column(
        ForeignKey("images.id", ondelete="SET NULL"), nullable=True,
    )
    # Explicit "no cover" state from the cover picker: the tile renders the
    # type-logo placeholder instead of falling back to the first member.
    # Mutually exclusive with a pinned cover — writes to one clear the other.
    cover_blank: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    # Curatorial hide (#1559): a hidden collection drops out of student
    # view unless the student owns it — owners keep access (unlike images,
    # collections can be student-owned). Toggle authority is curator-only
    # (admin/instructor), mirroring image/category hide.
    hidden: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    viewport_state: Mapped[dict] = mapped_column(
        JSONB,
        nullable=False,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    creator: Mapped["User | None"] = relationship("User", lazy="selectin")
    owners: Mapped[list["User"]] = relationship(
        "User", secondary=collection_owners, lazy="selectin",
    )
    owner_program: Mapped["Program | None"] = relationship("Program", lazy="selectin")
    programs: Mapped[list["Program"]] = relationship(
        "Program", secondary=collection_programs, lazy="selectin",
    )
    groups: Mapped[list["Group"]] = relationship(
        "Group", secondary=collection_groups, lazy="selectin",
    )
    image_links: Mapped[list["CollectionImage"]] = relationship(
        "CollectionImage",
        back_populates="collection",
        cascade="all, delete-orphan",
        order_by="CollectionImage.sort_order",
        lazy="selectin",
    )


class CollectionImage(Base):
    """Ordered membership of an ``Image`` in a ``Collection``."""

    __tablename__ = "collection_images"
    __table_args__ = (
        Index("idx_collection_images_order", "collection_id", "sort_order"),
        Index("idx_collection_images_image", "collection_id", "image_id"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    collection_id: Mapped[int] = mapped_column(
        ForeignKey("collections.id", ondelete="CASCADE"), nullable=False,
    )
    image_id: Mapped[int] = mapped_column(
        ForeignKey("images.id", ondelete="CASCADE"), nullable=False,
    )
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    viewport_state: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    thumb: Mapped[str | None] = mapped_column(Text, nullable=True)
    label: Mapped[str | None] = mapped_column(String(255), nullable=True)

    collection: Mapped["Collection"] = relationship("Collection", back_populates="image_links")
    image: Mapped["Image"] = relationship("Image", lazy="selectin")


# Canonical set of ``Job.status`` values that mean the job is still in-flight
# (not yet in a terminal ``cancelled``/``completed``/``completed_with_errors``/
# ``failed`` state).
ACTIVE_JOB_STATUSES: tuple[str, ...] = (
    "queued",
    "running",
    "cancelling",
)


class Job(Base):
    """Durable supervisor record for long-running multi-resource operations."""

    __tablename__ = "jobs"
    __table_args__ = (
        Index("idx_jobs_status", "status"),
        Index("idx_jobs_job_type", "job_type"),
        Index(
            "uq_jobs_active_rebuild_tiles",
            "job_type",
            unique=True,
            postgresql_where=text(
                "job_type = 'rebuild_tiles' "
                "AND status IN ('queued', 'running', 'cancelling')"
            ),
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    job_type: Mapped[str] = mapped_column(String(100), nullable=False)
    status: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="queued",
        server_default=text("'queued'"),
    )
    progress: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    total_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    completed_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    failed_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    skipped_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    cancelled_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    metadata_: Mapped[dict | None] = mapped_column(
        "metadata",
        JSONB,
        nullable=True,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    requested_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True,
    )
    # API-coordinator lease (#1173). Bulk-import supervisors are claimed by
    # whichever API replica wins this CAS-guarded lease; heartbeat/expiry
    # mirror the JobItem claim contract so a crashed coordinator's job can be
    # taken over exactly once. Unused by tile-rebuild jobs (their pump is
    # arq-scheduled) but kept generic on the shared supervisor row.
    coordinator_token: Mapped[str | None] = mapped_column(
        String(64), nullable=True,
    )
    coordinator_heartbeat_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    coordinator_lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    requester: Mapped["User | None"] = relationship("User")
    items: Mapped[list["JobItem"]] = relationship(
        "JobItem",
        back_populates="job",
        cascade="all, delete-orphan",
    )


class JobItem(Base):
    """Durable child-item state for a supervisor :class:`Job`."""

    __tablename__ = "job_items"
    __table_args__ = (
        Index("idx_job_items_job_status", "job_id", "status"),
        Index(
            "idx_job_items_job_retry",
            "job_id",
            "status",
            "retry_not_before",
        ),
        Index("idx_job_items_lease", "status", "lease_expires_at"),
        Index("idx_job_items_resource", "resource_type", "resource_id"),
        UniqueConstraint(
            "job_id",
            "resource_type",
            "resource_id",
            name="uq_job_items_job_resource",
            postgresql_nulls_not_distinct=True,
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = mapped_column(
        ForeignKey("jobs.id", ondelete="CASCADE"), nullable=False
    )
    resource_type: Mapped[str] = mapped_column(String(100), nullable=False)
    resource_id: Mapped[str | None] = mapped_column(String(255), nullable=True)
    status: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="queued",
        server_default=text("'queued'"),
    )
    attempts: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    progress: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    claim_token: Mapped[str | None] = mapped_column(
        String(64), nullable=True,
    )
    heartbeat_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    lease_expires_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    retry_not_before: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    arq_job_id: Mapped[str | None] = mapped_column(
        String(255), nullable=True,
    )
    metadata_: Mapped[dict | None] = mapped_column(
        "metadata",
        JSONB,
        nullable=True,
        default=dict,
        server_default=text("'{}'::jsonb"),
    )
    started_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    completed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    job: Mapped["Job"] = relationship("Job", back_populates="items")


# Canonical set of ``AdminTask.status`` values that mean the task is still
# in-flight (not yet in a terminal ``cancelled``/``completed``/``failed`` state).
# Shared so routers and background workers agree on what "active" means.
ACTIVE_TASK_STATUSES: tuple[str, ...] = (
    "uploading",
    "pending",
    "running",
    "cancelling",
)


class AdminTask(Base):
    """Tracks long-running admin operations (import/export) executed in the background."""

    __tablename__ = "admin_tasks"
    __table_args__ = (
        Index("idx_admin_tasks_status", "status"),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    task_type: Mapped[str] = mapped_column(
        String(50), nullable=False,
    )  # db_export, db_import, files_export, files_import, rebuild_tiles
    status: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
        default="pending",
        server_default=text("'pending'"),
    )  # uploading, pending, running, cancelling, cancelled, completed, failed
    progress: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0",
    )
    log: Mapped[str] = mapped_column(
        Text, nullable=False, default="", server_default=text("''"),
    )
    result_filename: Mapped[str | None] = mapped_column(String(500), nullable=True)
    result_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    input_path: Mapped[str | None] = mapped_column(Text, nullable=True)
    original_filename: Mapped[str | None] = mapped_column(
        String(500), nullable=True,
    )
    input_checksum: Mapped[str | None] = mapped_column(String(64), nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(),
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )

    creator: Mapped["User | None"] = relationship("User")


MEASUREMENT_FINDING_STATUSES: tuple[str, ...] = (
    "pending",
    "approved",
    "rejected",
    "superseded",
)


class MeasurementFinding(Base):
    """Proposed measurement scale awaiting admin/instructor review.

    Findings never touch ``Image.metadata_`` until approved; see
    docs/measurement-review.md.
    """

    __tablename__ = "measurement_findings"
    __table_args__ = (
        Index("idx_measurement_findings_status_conf", "status", "confidence"),
        Index("idx_measurement_findings_image", "image_id"),
        Index(
            "uq_measurement_findings_pending_image",
            "image_id",
            unique=True,
            postgresql_where=text("status = 'pending'"),
        ),
        CheckConstraint(
            "status IN ('pending', 'approved', 'rejected', 'superseded')",
            name="ck_measurement_findings_status",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    image_id: Mapped[int] = mapped_column(
        ForeignKey("images.id", ondelete="CASCADE"), nullable=False
    )
    status: Mapped[str] = mapped_column(
        String(20), nullable=False, default="pending", server_default=text("'pending'")
    )
    source: Mapped[str] = mapped_column(String(50), nullable=False)
    proposed_scale: Mapped[float | None] = mapped_column(Float, nullable=True)
    proposed_unit: Mapped[str] = mapped_column(
        String(10), nullable=False, default="um", server_default=text("'um'")
    )
    objective: Mapped[str | None] = mapped_column(String(20), nullable=True)
    confidence: Mapped[float] = mapped_column(
        Float, nullable=False, default=0.0, server_default="0"
    )
    evidence: Mapped[dict | None] = mapped_column(
        JSONB, nullable=True, default=dict, server_default=text("'{}'::jsonb")
    )
    # Instructor-tuned detection values (DetectionTuning); NULL = defaults.
    params: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    detector_version: Mapped[str] = mapped_column(String(50), nullable=False)
    approved_scale: Mapped[float | None] = mapped_column(Float, nullable=True)
    approved_unit: Mapped[str | None] = mapped_column(String(10), nullable=True)
    # Objective this approval wrote to ``objective_power``; None when it wrote none.
    approved_objective: Mapped[str | None] = mapped_column(String(20), nullable=True)
    reviewed_by: Mapped[int | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    image: Mapped["Image"] = relationship("Image")
    reviewer: Mapped["User | None"] = relationship("User")
