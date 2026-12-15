"""community board: conti_posts, conti_post_songs

Revision ID: e8b4d2f6a1c9
Revises: c3f5a9e1d7b2
Create Date: 2026-12-15 00:00:00.000000

Two new tables and nothing else, so the old image keeps running through the
deploy window. A post keeps only its author (SET NULL on withdrawal) -- no
church or team -- and its songs are title copies with no FK to songs/scores.

Downgrade refuses, before any DDL, when the board holds a post or a posted song.
"""

import sqlalchemy as sa
from alembic import op

revision = "e8b4d2f6a1c9"
down_revision = "c3f5a9e1d7b2"
branch_labels = None
depends_on = None

_EXISTING_TABLES = ("churches", "teams", "users", "memberships", "songs", "contis", "scores")

# Copied from app.models.CONTI_POST_SEASONS rather than imported: a migration
# has to stay pinned to the rule it ran with.
_SEASON_CHECK = "season IS NULL OR season IN ('easter', 'wheat_harvest', 'thanksgiving', 'christmas')"


def _count(bind, table: str) -> int:
    return bind.execute(sa.text(f"SELECT count(*) FROM {table}")).scalar_one()


def _counts(bind) -> dict[str, int]:
    return {t: _count(bind, t) for t in _EXISTING_TABLES}


def _expect(label: str, actual: int, expected: int) -> None:
    if actual != expected:
        raise RuntimeError(f"{label}: expected {expected}, got {actual}")


def upgrade() -> None:
    bind = op.get_bind()
    before = _counts(bind)

    op.create_table(
        "conti_posts",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("author_id", sa.String(36), nullable=True),
        sa.Column("title", sa.String(100), nullable=False),
        sa.Column("worship_date", sa.Date(), nullable=False),
        sa.Column("season", sa.String(32), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["author_id"], ["users.id"], name="fk_conti_posts_author_id_users", ondelete="SET NULL"
        ),
        sa.CheckConstraint(_SEASON_CHECK, name="ck_conti_posts_season"),
    )
    op.create_index("ix_conti_posts_worship_date", "conti_posts", ["worship_date"])
    op.create_index("ix_conti_posts_season_worship_date", "conti_posts", ["season", "worship_date"])
    op.create_index("ix_conti_posts_author_id", "conti_posts", ["author_id"])

    # No standalone post_id index: the UNIQUE below leads with post_id and
    # serves the FK lookup and the CASCADE.
    op.create_table(
        "conti_post_songs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("post_id", sa.String(36), nullable=False),
        sa.Column("order_no", sa.Integer(), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.ForeignKeyConstraint(
            ["post_id"], ["conti_posts.id"], name="fk_conti_post_songs_post_id_conti_posts", ondelete="CASCADE"
        ),
        sa.UniqueConstraint("post_id", "order_no", name="uq_conti_post_songs_post_order"),
    )

    for table, n in before.items():
        _expect(table, _count(bind, table), n)
    _expect("conti_posts", _count(bind, "conti_posts"), 0)
    _expect("conti_post_songs", _count(bind, "conti_post_songs"), 0)


def downgrade() -> None:
    bind = op.get_bind()
    posts = _count(bind, "conti_posts")
    songs = _count(bind, "conti_post_songs")
    if posts or songs:
        raise RuntimeError(f"새 데이터가 있어 되돌리면 잃는다 — 게시글 {posts}개, 게시 곡 {songs}개")

    before = _counts(bind)

    op.drop_table("conti_post_songs")
    op.drop_index("ix_conti_posts_author_id", table_name="conti_posts")
    op.drop_index("ix_conti_posts_season_worship_date", table_name="conti_posts")
    op.drop_index("ix_conti_posts_worship_date", table_name="conti_posts")
    op.drop_table("conti_posts")

    for table, n in before.items():
        _expect(table, _count(bind, table), n)
