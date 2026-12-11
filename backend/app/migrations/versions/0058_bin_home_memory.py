"""bin_home_memory

Revision ID: 0058_bin_home_memory
Revises: 0057_collection_home_writes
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

revision = "0058_bin_home_memory"
down_revision = "0057_collection_home_writes"
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Upgrade schema."""
    # Recycle-bin memory of a binned image's home collection (epic #2091,
    # #2096). Binning NULLs ``home_collection_id`` — the RESTRICT key from
    # 0056 must never pin a collection against deletion because of a binned
    # row — and copies the id here. Deliberately no foreign key: the whole
    # point is that the collection may legitimately be deleted afterwards,
    # in which case Restore asks for a destination instead.
    op.add_column(
        "images",
        sa.Column("deleted_from_home_collection_id", sa.Integer(), nullable=True),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column("images", "deleted_from_home_collection_id")
