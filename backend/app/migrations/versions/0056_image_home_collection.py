"""image_home_collection

Revision ID: 0056_image_home_collection
Revises: 0055_image_recycle_bin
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

revision = "0056_image_home_collection"
down_revision = "0055_image_recycle_bin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Upgrade schema."""
    # Collections that hold their own images (epic #2091). The column stays
    # null until the epic's destination sub-issue (#2094) writes it, so this
    # revision is a no-op for behaviour. ``ON DELETE RESTRICT``: a collection
    # that holds images is never deleted by cascade — the delete path (#2096)
    # moves its images out first. The CHECK is decision 1: exactly one home —
    # a category, a collection, or the Browse root (both null).
    op.add_column(
        "images",
        sa.Column("home_collection_id", sa.Integer(), nullable=True),
    )
    op.create_index(
        "idx_images_home_collection", "images", ["home_collection_id"], unique=False
    )
    op.create_foreign_key(
        "fk_images_home_collection_collections",
        "images",
        "collections",
        ["home_collection_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_check_constraint(
        "ck_images_single_home",
        "images",
        "category_id IS NULL OR home_collection_id IS NULL",
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint("ck_images_single_home", "images", type_="check")
    op.drop_constraint(
        "fk_images_home_collection_collections", "images", type_="foreignkey"
    )
    op.drop_index("idx_images_home_collection", table_name="images")
    op.drop_column("images", "home_collection_id")
