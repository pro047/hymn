"""community board: conti_post_reports, conti_posts.hidden_at

Revision ID: f3c8a1d5e7b9
Revises: e8b4d2f6a1c9
Create Date: 2026-12-16 00:00:00.000000

One nullable column and one new table, so the old image keeps running through
the deploy window. Existing posts stay shown (hidden_at NULL).

Downgrade refuses, before any DDL, when there is a report or a hidden post:
dropping hidden_at would put a hidden post back on the board.
"""

import sqlalchemy as sa
from alembic import op

revision = "f3c8a1d5e7b9"
down_revision = "e8b4d2f6a1c9"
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
)

# Copied from app.models.CONTI_POST_REPORT_REASONS rather than imported: a
# migration has to stay pinned to the rule it ran with.
_REASON_CHECK = "reason IN ('ad', 'abuse', 'personal_info', 'other')"


def _count(bind, table: str) -> int:
    return bind.execute(sa.text(f"SELECT count(*) FROM {table}")).scalar_one()


def _counts(bind) -> dict[str, int]:
    return {t: _count(bind, t) for t in _EXISTING_TABLES}


def _hidden_count(bind) -> int:
    query = "SELECT count(*) FROM conti_posts WHERE hidden_at IS NOT NULL"
    return bind.execute(sa.text(query)).scalar_one()


def _expect(label: str, actual: int, expected: int) -> None:
    if actual != expected:
        raise RuntimeError(f"{label}: expected {expected}, got {actual}")


def upgrade() -> None:
    bind = op.get_bind()
    before = _counts(bind)

    op.add_column("conti_posts", sa.Column("hidden_at", sa.DateTime(), nullable=True))

    # No standalone post_id index: the UNIQUE below leads with post_id and
    # serves the FK lookup and the CASCADE.
    op.create_table(
        "conti_post_reports",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("post_id", sa.String(36), nullable=False),
        sa.Column("reporter_id", sa.String(36), nullable=True),
        sa.Column("reason", sa.String(32), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["post_id"],
            ["conti_posts.id"],
            name="fk_conti_post_reports_post_id_conti_posts",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["reporter_id"],
            ["users.id"],
            name="fk_conti_post_reports_reporter_id_users",
            ondelete="SET NULL",
        ),
        sa.CheckConstraint(_REASON_CHECK, name="ck_conti_post_reports_reason"),
        sa.UniqueConstraint("post_id", "reporter_id", name="uq_conti_post_reports_post_reporter"),
    )
    op.create_index("ix_conti_post_reports_reporter_id", "conti_post_reports", ["reporter_id"])

    for table, n in before.items():
        _expect(table, _count(bind, table), n)
    _expect("hidden conti_posts", _hidden_count(bind), 0)
    _expect("conti_post_reports", _count(bind, "conti_post_reports"), 0)


def downgrade() -> None:
    bind = op.get_bind()
    reports = _count(bind, "conti_post_reports")
    hidden = _hidden_count(bind)
    if reports or hidden:
        raise RuntimeError(f"새 데이터가 있어 되돌리면 잃는다 — 신고 {reports}개, 숨긴 글 {hidden}개")

    before = _counts(bind)

    op.drop_index("ix_conti_post_reports_reporter_id", table_name="conti_post_reports")
    op.drop_table("conti_post_reports")
    op.drop_column("conti_posts", "hidden_at")

    for table, n in before.items():
        _expect(table, _count(bind, table), n)
