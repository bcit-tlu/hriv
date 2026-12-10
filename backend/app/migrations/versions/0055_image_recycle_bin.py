"""image_recycle_bin

Revision ID: 0055_image_recycle_bin
Revises: 0054_marker_favourites
Create Date: 2026-12-09 00:00:00.000000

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

revision = "0055_image_recycle_bin"
down_revision = "0054_marker_favourites"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Upgrade schema."""
    # Recycle bin for images (epic #2084). All three columns stay null until
    # the soft-delete sub-issue lands, so this revision is a no-op for
    # behaviour. ``deleted_by_user_id`` outlives the deleting user
    # (SET NULL); ``deleted_from_label`` snapshots the category path so the
    # bin can display it after the category itself is deleted.
    op.add_column(
        "images",
        sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "images", sa.Column("deleted_by_user_id", sa.Integer(), nullable=True)
    )
    op.add_column(
        "images", sa.Column("deleted_from_label", sa.Text(), nullable=True)
    )
    op.create_index(
        "idx_images_deleted_at", "images", ["deleted_at"], unique=False
    )
    op.create_foreign_key(
        "fk_images_deleted_by_users",
        "images",
        "users",
        ["deleted_by_user_id"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint("fk_images_deleted_by_users", "images", type_="foreignkey")
    op.drop_index("idx_images_deleted_at", table_name="images")
    op.drop_column("images", "deleted_from_label")
    op.drop_column("images", "deleted_by_user_id")
    op.drop_column("images", "deleted_at")
