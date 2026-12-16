"""custom_covers

Revision ID: 0059_custom_covers
Revises: 0058_bin_home_memory
Create Date: 2026-12-16 00:48:53.900914

"""
from typing import Sequence, Union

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


# revision identifiers, used by Alembic.
revision: str = '0059_custom_covers'
down_revision: Union[str, Sequence[str], None] = '0058_bin_home_memory'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    for table in ("categories", "collections"):
        op.add_column(table, sa.Column("custom_cover_key", sa.String(32), nullable=True))
        op.add_column(table, sa.Column("custom_cover_jpeg", sa.LargeBinary(), nullable=True))


def downgrade() -> None:
    """Downgrade schema."""
    for table in ("categories", "collections"):
        op.drop_column(table, "custom_cover_jpeg")
        op.drop_column(table, "custom_cover_key")
