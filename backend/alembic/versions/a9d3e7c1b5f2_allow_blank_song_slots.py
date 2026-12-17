"""allow blank song slots: songs.file_url, scores.file_url nullable

Revision ID: a9d3e7c1b5f2
Revises: f3c8a1d5e7b9
Create Date: 2026-12-17 00:00:00.000000

A conti imported from another church can name a song this church does not
have a sheet for. That slot is a song/usage with no file at all (file_url and
file_uri both NULL). Upgrade moves no data. Downgrade refuses, before any DDL,
while a blank row exists: NOT NULL cannot be restored over NULLs, and deleting
those rows to make it pass would be silent data loss.
"""

import sqlalchemy as sa
from alembic import op

revision = "a9d3e7c1b5f2"
down_revision = "f3c8a1d5e7b9"
branch_labels = None
depends_on = None


def _count(bind, sql: str) -> int:
    return bind.execute(sa.text(sql)).scalar_one()


def upgrade() -> None:
    bind = op.get_bind()
    n_songs = _count(bind, "SELECT count(*) FROM songs")
    n_scores = _count(bind, "SELECT count(*) FROM scores")

    op.alter_column("songs", "file_url", existing_type=sa.String(1024), nullable=True)
    op.alter_column("scores", "file_url", existing_type=sa.String(1024), nullable=True)

    if _count(bind, "SELECT count(*) FROM songs") != n_songs:
        raise RuntimeError("songs 행수가 달라졌다")
    if _count(bind, "SELECT count(*) FROM scores") != n_scores:
        raise RuntimeError("scores 행수가 달라졌다")
    n_null = _count(bind, "SELECT count(*) FROM songs WHERE file_url IS NULL") + _count(
        bind, "SELECT count(*) FROM scores WHERE file_url IS NULL"
    )
    if n_null != 0:
        raise RuntimeError(f"upgrade 가 file_url 을 비웠다: {n_null}행")


def downgrade() -> None:
    # Guard first, before any DDL, so a refusal leaves schema and data as they were.
    bind = op.get_bind()
    n_blank = _count(bind, "SELECT count(*) FROM songs WHERE file_url IS NULL") + _count(
        bind, "SELECT count(*) FROM scores WHERE file_url IS NULL"
    )
    if n_blank > 0:
        raise RuntimeError(
            f"file_url 이 비어 있는 행이 {n_blank}개 있어 되돌리지 않는다 — "
            "지우지 않고 멈춘다. 빈 자리를 채우거나 정리한 뒤 다시 시도할 것"
        )

    op.alter_column("songs", "file_url", existing_type=sa.String(1024), nullable=False)
    op.alter_column("scores", "file_url", existing_type=sa.String(1024), nullable=False)
