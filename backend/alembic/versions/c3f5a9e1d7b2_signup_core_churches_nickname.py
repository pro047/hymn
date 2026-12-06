"""signup core: churches without unique names, kakao place, nickname

Revision ID: c3f5a9e1d7b2
Revises: a8d2f4c6e1b3
Create Date: 2026-12-06 00:00:00.000000

A church is no longer found by its name, so churches.name loses its UNIQUE
constraint. NOT NULL stays: a church picked from Kakao stores "" (the place
name is never kept), and an older image rolled back onto this schema validates
"" in its response models but rejects NULL.

New columns are all nullable, so the old image's INSERTs keep working during
the deploy window: churches.kakao_place_id / kakao_place_url / name_key,
teams.church_name, users.nickname (+ a case-insensitive unique index).

Downgrade refuses, before any DDL, when it would lose data: a nickname, a
Kakao-placed church, or two churches that share a name (the restored UNIQUE
could not hold them).
"""

import re
import unicodedata

import sqlalchemy as sa
from alembic import op

revision = "c3f5a9e1d7b2"
down_revision = "a8d2f4c6e1b3"
branch_labels = None
depends_on = None


def _count(bind, sql: str, **params) -> int:
    return bind.execute(sa.text(sql), params).scalar_one()


def _expect(label: str, actual: int, expected: int) -> None:
    if actual != expected:
        raise RuntimeError(f"{label}: expected {expected}, got {actual}")


# Copied from app.services.song.normalize_title rather than imported: a
# migration has to stay pinned to the rule it ran with.
def _name_key(name: str) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFC", name)).lower()


def upgrade() -> None:
    bind = op.get_bind()
    n_churches = _count(bind, "SELECT count(*) FROM churches")
    n_teams = _count(bind, "SELECT count(*) FROM teams")
    n_users = _count(bind, "SELECT count(*) FROM users")

    op.drop_constraint("churches_name_key", "churches", type_="unique")
    op.add_column("churches", sa.Column("kakao_place_id", sa.String(32), nullable=True))
    op.add_column("churches", sa.Column("kakao_place_url", sa.String(255), nullable=True))
    op.add_column("churches", sa.Column("name_key", sa.String(255), nullable=True))
    op.create_unique_constraint("uq_churches_kakao_place_id", "churches", ["kakao_place_id"])
    op.create_index("ix_churches_name_key", "churches", ["name_key"])

    updated = 0
    for church_id, name in bind.execute(sa.text("SELECT id, name FROM churches")).all():
        result = bind.execute(
            sa.text("UPDATE churches SET name_key = :key WHERE id = :id"),
            {"key": _name_key(name), "id": church_id},
        )
        updated += result.rowcount
    _expect("churches name_key", updated, n_churches)

    op.add_column("teams", sa.Column("church_name", sa.String(255), nullable=True))
    result = bind.execute(
        sa.text(
            "UPDATE teams t SET church_name = c.name FROM churches c WHERE c.id = t.church_id"
        )
    )
    _expect("teams church_name", result.rowcount, n_teams)
    _expect("teams without church_name", _count(bind, "SELECT count(*) FROM teams WHERE church_name IS NULL"), 0)

    op.add_column("users", sa.Column("nickname", sa.String(12), nullable=True))
    op.create_index(
        "uq_users_nickname_lower", "users", [sa.text("lower(nickname)")], unique=True
    )

    _expect("churches", _count(bind, "SELECT count(*) FROM churches"), n_churches)
    _expect("teams", _count(bind, "SELECT count(*) FROM teams"), n_teams)
    _expect("users", _count(bind, "SELECT count(*) FROM users"), n_users)
    _expect("kakao churches", _count(bind, "SELECT count(*) FROM churches WHERE kakao_place_id IS NOT NULL"), 0)
    _expect("nicknames", _count(bind, "SELECT count(*) FROM users WHERE nickname IS NOT NULL"), 0)


def downgrade() -> None:
    bind = op.get_bind()

    # Guard first, before any DDL, so a refusal leaves schema and data as they were.
    n_dupe_names = _count(
        bind,
        "SELECT count(*) FROM (SELECT name FROM churches GROUP BY name HAVING count(*) > 1) s",
    )
    n_nicknames = _count(bind, "SELECT count(*) FROM users WHERE nickname IS NOT NULL")
    n_kakao = _count(bind, "SELECT count(*) FROM churches WHERE kakao_place_id IS NOT NULL")
    if n_dupe_names or n_nicknames or n_kakao:
        raise RuntimeError(
            "새 데이터가 있어 되돌리면 잃는다 — "
            f"이름이 겹치는 교회 {n_dupe_names}개, 닉네임 계정 {n_nicknames}개, "
            f"카카오 장소 교회 {n_kakao}개"
        )

    n_churches = _count(bind, "SELECT count(*) FROM churches")
    n_teams = _count(bind, "SELECT count(*) FROM teams")
    n_users = _count(bind, "SELECT count(*) FROM users")

    op.drop_index("uq_users_nickname_lower", table_name="users")
    op.drop_column("users", "nickname")
    op.drop_column("teams", "church_name")
    op.drop_index("ix_churches_name_key", table_name="churches")
    op.drop_constraint("uq_churches_kakao_place_id", "churches", type_="unique")
    op.drop_column("churches", "name_key")
    op.drop_column("churches", "kakao_place_url")
    op.drop_column("churches", "kakao_place_id")
    op.create_unique_constraint("churches_name_key", "churches", ["name"])

    _expect("churches", _count(bind, "SELECT count(*) FROM churches"), n_churches)
    _expect("teams", _count(bind, "SELECT count(*) FROM teams"), n_teams)
    _expect("users", _count(bind, "SELECT count(*) FROM users"), n_users)
