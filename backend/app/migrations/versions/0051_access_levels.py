"""Unified access levels: ``boards.hidden``, data conversion, CHECK constraints (epic #1975).

Adds ``boards.hidden`` and converts existing collection and Board rows to
the unified model (epic section 12). The conversion lives in
``app.access_levels.LEGACY_ACCESS_UPDATE_STATEMENTS`` — the same
statements the admin archive import replays on legacy dumps — is
self-contained SQL with no model imports, and reads owner roles at
migration time:

* ``private`` rows with any admin/instructor owner, a program owner, or
  no owner → Hidden (``visibility='public'``, ``hidden=true``);
* ``private`` collections owned only by students or staff-role users and
  filed in a category → Hidden (audience public, stays filed);
* ``private`` rows owned only by students or staff-role users and not
  filed → stay Private with ``hidden`` cleared (the one deliberate access
  change);
* ``restricted`` rows with no programs and no groups → Public
  (``hidden`` unchanged);
* everything else is unchanged.

``version`` is bumped on every row whose stored fields change, and the
browse revision is bumped so cached lists and trees refresh. The CHECK
constraints — ``private`` is never ``hidden`` (collections and Boards),
and a ``private`` collection is never filed — are added after the data
step.

Downgrade is NOT a faithful inverse: it restores the schema. Hidden
Boards are set to ``visibility='private'`` (and unhidden) before
``boards.hidden`` is dropped so students never gain access; collection
rows are left as they are because the older code already honours
``collections.hidden``.

Revision ID: 0051_access_levels
Revises: 0050_board_cover_pin
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

from app.access_levels import LEGACY_ACCESS_UPDATE_STATEMENTS


# revision identifiers, used by Alembic.
revision: str = '0051_access_levels'
down_revision: Union[str, Sequence[str], None] = '0050_board_cover_pin'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        'boards',
        sa.Column('hidden', sa.Boolean(), server_default='false', nullable=False),
    )
    for statement in LEGACY_ACCESS_UPDATE_STATEMENTS:
        op.execute(sa.text(statement))
    # Refresh cached lists and trees (0036 precedent).
    op.execute(
        sa.text(
            "UPDATE browse_state "
            "SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP "
            "WHERE id = 1"
        )
    )
    op.create_check_constraint(
        'ck_collections_private_not_hidden', 'collections',
        "visibility <> 'private' OR NOT hidden",
    )
    op.create_check_constraint(
        'ck_collections_private_unfiled', 'collections',
        "visibility <> 'private' OR category_id IS NULL",
    )
    op.create_check_constraint(
        'ck_boards_private_not_hidden', 'boards',
        "visibility <> 'private' OR NOT hidden",
    )


def downgrade() -> None:
    # Not a faithful inverse (see module docstring): hidden Boards become
    # private so students never gain access; collection rows are kept.
    op.execute(
        sa.text(
            "UPDATE boards SET visibility = 'private', hidden = false, "
            "version = version + 1 WHERE hidden = true"
        )
    )
    op.drop_constraint(
        'ck_boards_private_not_hidden', 'boards', type_='check'
    )
    op.drop_constraint(
        'ck_collections_private_not_hidden', 'collections', type_='check'
    )
    op.drop_constraint(
        'ck_collections_private_unfiled', 'collections', type_='check'
    )
    op.drop_column('boards', 'hidden')
