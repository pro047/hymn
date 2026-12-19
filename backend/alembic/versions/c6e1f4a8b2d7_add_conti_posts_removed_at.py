"""community board: conti_posts.removed_at

Revision ID: c6e1f4a8b2d7
Revises: a9d3e7c1b5f2
Create Date: 2026-12-18 00:00:00.000000

One nullable column, so the old image keeps running through the deploy window.
Existing posts stay up (removed_at NULL).

Downgrade refuses, before any DDL, when a post has been taken down: dropping
removed_at would put it back on the board.
"""

import sqlalchemy as sa
from alembic import op

revision = "c6e1f4a8b2d7"
down_revision = "a9d3e7c1b5f2"
branch_labels = None
depends_on = None

_EXISTING_TABLES = (
    "churches",
    "teams",
    "users",
    "memberships",
    "songs",
    "contis",
    "scores",
    "conti_posts",
    "conti_post_songs",
    "conti_post_reports",
)


def _count(bind, table: str) -> int:
    return bind.execute(sa.text(f"SELECT count(*) FROM {table}")).scalar_one()


def _counts(bind) -> dict[str, int]:
    return {t: _count(bind, t) for t in _EXISTING_TABLES}


def _removed_count(bind) -> int:
    query = "SELECT count(*) FROM conti_posts WHERE removed_at IS NOT NULL"
    return bind.execute(sa.text(query)).scalar_one()


def _expect(label: str, actual: int, expected: int) -> None:
    if actual != expected:
        raise RuntimeError(f"{label}: expected {expected}, got {actual}")


def upgrade() -> None:
    bind = op.get_bind()
    before = _counts(bind)

    op.add_column("conti_posts", sa.Column("removed_at", sa.DateTime(), nullable=True))

    for table, n in before.items():
        _expect(table, _count(bind, table), n)
    _expect("removed conti_posts", _removed_count(bind), 0)


def downgrade() -> None:
    bind = op.get_bind()
    removed = _removed_count(bind)
    if removed:
        raise RuntimeError(f"새 데이터가 있어 되돌리면 잃는다 — 내린 글 {removed}개")

    before = _counts(bind)

    op.drop_column("conti_posts", "removed_at")

    for table, n in before.items():
        _expect(table, _count(bind, table), n)
