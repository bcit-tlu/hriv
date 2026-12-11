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
    # Rows binned before this column existed kept the live RESTRICT key:
    # binning a homed image set deleted_at but left home_collection_id
    # pointing at the collection, so the collection could never be deleted
    # afterwards. Move the pointer into the tombstone, NULL the live key,
    # and rebuild the display label as "<filing path> › <collection name>"
    # (the path separator mirrors recycle_bin.CATEGORY_PATH_SEPARATOR).
    # Pre-upgrade binning never wrote a label for a homed image (its
    # category_id is NULL), so overwriting is safe.
    op.execute(
        """
        WITH RECURSIVE chain AS (
            -- Cast: ``categories.label`` is varchar(255) but the recursive
            -- concatenation widens to plain varchar — Postgres rejects a
            -- recursive CTE whose terms disagree on the column type.
            SELECT c.id, c.label::text AS path
            FROM categories c
            WHERE c.parent_id IS NULL
            UNION ALL
            SELECT c.id, chain.path || ' › ' || c.label
            FROM categories c
            JOIN chain ON c.parent_id = chain.id
        )
        UPDATE images
        SET deleted_from_home_collection_id = home_collection_id,
            home_collection_id = NULL,
            deleted_from_label = COALESCE(
                (
                    SELECT chain.path || ' › ' || col.name
                    FROM collections col
                    JOIN chain ON chain.id = col.category_id
                    WHERE col.id = images.home_collection_id
                ),
                (
                    SELECT col.name
                    FROM collections col
                    WHERE col.id = images.home_collection_id
                )
            )
        WHERE deleted_at IS NOT NULL AND home_collection_id IS NOT NULL
        """
    )


def downgrade() -> None:
    """Downgrade schema."""
    # Reverse the upgrade's data move before dropping the column: rows whose
    # remembered home collection still exists AND is still an eligible home
    # get the live RESTRICT key back (pre-upgrade binning kept it), and the
    # synthesized display label is cleared so the pre-#2096 bin code does not
    # mistake them for orphaned category images. Rows whose collection was
    # deleted in between — or became ineligible (a collection can turn
    # student-owned once its last image is binned, since the tombstone no
    # longer counts as a holding) — keep their label, so the legacy restore
    # still asks for a destination instead of re-homing into them. The
    # eligibility predicate mirrors home_eligibility_error (epic rule 8).
    op.execute(
        """
        UPDATE images
        SET home_collection_id = deleted_from_home_collection_id,
            deleted_from_label = NULL
        WHERE deleted_at IS NOT NULL
          AND deleted_from_home_collection_id IS NOT NULL
          AND category_id IS NULL
          AND EXISTS(
              SELECT 1 FROM collections c
              WHERE c.id = images.deleted_from_home_collection_id
                AND c.type = 'sequence'
                AND c.visibility <> 'private'
                AND (
                    c.owner_program_id IS NOT NULL
                    OR EXISTS(
                        SELECT 1 FROM collection_owners co
                        JOIN users u ON u.id = co.user_id
                        WHERE co.collection_id = c.id
                          AND u.role IN ('admin', 'instructor')
                    )
                )
          )
        """
    )
    op.drop_column("images", "deleted_from_home_collection_id")
