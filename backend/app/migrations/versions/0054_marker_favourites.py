"""marker_favourites

Revision ID: 0054_marker_favourites
Revises: 0053_marker_image_order
Create Date: 2026-12-07 00:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0054_marker_favourites'
down_revision: Union[str, Sequence[str], None] = '0053_marker_image_order'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        'marker_favourites',
        sa.Column('user_id', sa.Integer(), nullable=False),
        sa.Column('marker_id', sa.Integer(), nullable=False),
        sa.Column(
            'created_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['marker_id'], ['markers.id'], ondelete='CASCADE'),
        sa.PrimaryKeyConstraint('user_id', 'marker_id'),
    )
    op.create_index(
        'idx_marker_favourites_marker', 'marker_favourites', ['marker_id']
    )
    op.add_column(
        'board_markers',
        sa.Column('is_pointer', sa.Boolean(), server_default='false', nullable=False),
    )
    op.execute(
        'INSERT INTO marker_favourites (user_id, marker_id) '
        'SELECT mo.user_id, m.id FROM markers m '
        'JOIN marker_owners mo ON mo.marker_id = m.id '
        'WHERE m.favourite IS TRUE ON CONFLICT DO NOTHING'
    )
    op.execute(
        'INSERT INTO marker_favourites (user_id, marker_id) '
        'SELECT m.created_by_user_id, m.id FROM markers m '
        'JOIN users u ON u.id = m.created_by_user_id '
        'WHERE m.favourite IS TRUE AND m.created_by_user_id IS NOT NULL '
        'AND NOT EXISTS (SELECT 1 FROM marker_owners mo WHERE mo.marker_id = m.id) '
        'ON CONFLICT DO NOTHING'
    )
    op.drop_column('markers', 'favourite')


def downgrade() -> None:
    """Downgrade schema."""
    op.add_column(
        'markers',
        sa.Column('favourite', sa.Boolean(), server_default='false', nullable=False),
    )
    op.execute(
        'UPDATE markers m SET favourite = TRUE WHERE EXISTS ('
        'SELECT 1 FROM marker_favourites mf '
        'JOIN marker_owners mo ON mo.marker_id = m.id AND mo.user_id = mf.user_id '
        'WHERE mf.marker_id = m.id'
        ') OR ('
        'NOT EXISTS (SELECT 1 FROM marker_owners mo WHERE mo.marker_id = m.id) '
        'AND m.created_by_user_id IS NOT NULL '
        'AND EXISTS ('
        'SELECT 1 FROM marker_favourites mf '
        'WHERE mf.marker_id = m.id AND mf.user_id = m.created_by_user_id'
        '))'
    )
    op.execute('DELETE FROM board_markers WHERE is_pointer IS TRUE')
    op.drop_column('board_markers', 'is_pointer')
    op.drop_index('idx_marker_favourites_marker', table_name='marker_favourites')
    op.drop_table('marker_favourites')
