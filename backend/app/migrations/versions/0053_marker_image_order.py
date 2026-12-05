"""marker_image_order

Revision ID: 0053_marker_image_order
Revises: 0052_image_description_split
Create Date: 2026-12-16 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0053_marker_image_order'
down_revision: Union[str, Sequence[str], None] = '0052_image_description_split'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column(
        'markers',
        sa.Column('image_sort_order', sa.Integer(), server_default='0', nullable=False),
    )
    # The drawer previously sorted by the shared ``sort_order``; backfilling
    # a dense per-image rank in (sort_order, id) order keeps every image's
    # current marker order unchanged while making positions unique — a
    # caller-visible subset can then permute its own slots without touching
    # markers the caller cannot see.
    op.execute(
        'UPDATE markers SET image_sort_order = ranked.position FROM ('
        'SELECT id, ROW_NUMBER() OVER ('
        'PARTITION BY image_id ORDER BY sort_order, id'
        ') - 1 AS position FROM markers'
        ') ranked WHERE markers.id = ranked.id'
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('markers', 'image_sort_order')
