"""collection_home_writes

Revision ID: 0057_collection_home_writes
Revises: 0056_image_home_collection
Create Date: 2026-12-10 00:00:00.000000

"""
from alembic import op
import sqlalchemy as sa

__all__ = (
    "revision",
    "down_revision",
    "branch_labels",
    "depends_on",
    "upgrade",
    "downgrade",
)

revision = "0057_collection_home_writes"
down_revision = "0056_image_home_collection"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Upgrade schema."""
    # Collection-home destinations (epic #2091, sub-issue #2094): upload and
    # bulk import persist their target collection on the SourceImage / job
    # row so processing — including a retry after failure — homes the image
    # where the request asked. Both columns mirror images.home_collection_id:
    # ``ON DELETE RESTRICT`` so a collection cannot be deleted out from under
    # in-flight writes, and a CHECK mirroring ck_images_single_home keeps one
    # destination per row (never both a category and a collection).
    for table in ("source_images", "bulk_import_jobs"):
        op.add_column(
            table,
            sa.Column("home_collection_id", sa.Integer(), nullable=True),
        )
        op.create_foreign_key(
            f"fk_{table}_home_collection_collections",
            table,
            "collections",
            ["home_collection_id"],
            ["id"],
            ondelete="RESTRICT",
        )
        op.create_check_constraint(
            f"ck_{table}_single_home",
            table,
            "category_id IS NULL OR home_collection_id IS NULL",
        )
    op.create_index(
        "idx_source_images_home_collection",
        "source_images",
        ["home_collection_id"],
        unique=False,
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("idx_source_images_home_collection", table_name="source_images")
    for table in ("bulk_import_jobs", "source_images"):
        op.drop_constraint(f"ck_{table}_single_home", table, type_="check")
        op.drop_constraint(
            f"fk_{table}_home_collection_collections", table, type_="foreignkey"
        )
        op.drop_column(table, "home_collection_id")
