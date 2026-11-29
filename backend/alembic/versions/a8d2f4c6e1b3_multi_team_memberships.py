"""multi team memberships

Revision ID: a8d2f4c6e1b3
Revises: f1a7c3e9b2d4
Create Date: 2026-11-28 00:00:00.000000

An account may belong to several teams, and the invite code moves from the
church to the team.

memberships: UNIQUE(user_id) becomes UNIQUE(user_id, team_id). Rows are not
touched. teams.join_code is new: a default team inherits its church's code, so
the code a leader handed out before the deploy keeps working; any other team
gets a fresh one. churches.join_code stays (the old image reads it during the
deploy window) and is dropped by a later migration.

Downgrade refuses, before any DDL, when an account holds two memberships: the
old schema cannot hold them and deleting one would be data loss.
"""

import secrets

import sqlalchemy as sa
from alembic import op

revision = "a8d2f4c6e1b3"
down_revision = "f1a7c3e9b2d4"
branch_labels = None
depends_on = None

# Copied from app.models rather than imported: a migration must keep working
# after the app module changes.
_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"
_LENGTH = 8


def _count(bind, sql: str, **params) -> int:
    return bind.execute(sa.text(sql), params).scalar_one()


def _expect(label: str, actual: int, expected: int) -> None:
    if actual != expected:
        raise RuntimeError(f"{label}: expected {expected}, got {actual}")


def _new_code(taken: set[str]) -> str:
    while True:
        code = "".join(secrets.choice(_ALPHABET) for _ in range(_LENGTH))
        if code not in taken:
            taken.add(code)
            return code


def upgrade() -> None:
    bind = op.get_bind()
    n_teams = _count(bind, "SELECT count(*) FROM teams")
    n_default = _count(bind, "SELECT count(*) FROM teams WHERE is_default")
    n_members = _count(bind, "SELECT count(*) FROM memberships")

    # 1. teams.join_code, nullable until every row has one
    op.add_column("teams", sa.Column("join_code", sa.String(16), nullable=True))

    # 2. a default team keeps the code its church already handed out
    result = bind.execute(
        sa.text(
            "UPDATE teams t SET join_code = c.join_code FROM churches c "
            "WHERE c.id = t.church_id AND t.is_default"
        )
    )
    _expect("default team codes", result.rowcount, n_default)

    # 3. every other team gets a fresh code, distinct from all codes in use
    taken = {row[0] for row in bind.execute(sa.text("SELECT join_code FROM teams WHERE join_code IS NOT NULL"))}
    taken |= {row[0] for row in bind.execute(sa.text("SELECT join_code FROM churches"))}
    others = bind.execute(sa.text("SELECT id FROM teams WHERE join_code IS NULL")).all()
    updated = 0
    for (team_id,) in others:
        result = bind.execute(
            sa.text("UPDATE teams SET join_code = :code WHERE id = :id"),
            {"code": _new_code(taken), "id": team_id},
        )
        updated += result.rowcount
    _expect("other team codes", updated, n_teams - n_default)

    # 4. NOT NULL + UNIQUE
    _expect("teams without code", _count(bind, "SELECT count(*) FROM teams WHERE join_code IS NULL"), 0)
    op.alter_column("teams", "join_code", existing_type=sa.String(16), nullable=False)
    op.create_unique_constraint("uq_teams_join_code", "teams", ["join_code"])

    # 5. one membership per (account, team) instead of per account
    op.drop_constraint("uq_memberships_user_id", "memberships", type_="unique")
    op.create_unique_constraint("uq_memberships_user_team", "memberships", ["user_id", "team_id"])
    # The dropped constraint was this column's index; the lookup by account
    # still needs one.
    op.create_index("ix_memberships_user_id", "memberships", ["user_id"])

    _expect("memberships", _count(bind, "SELECT count(*) FROM memberships"), n_members)


def downgrade() -> None:
    bind = op.get_bind()

    # Guard first, before any DDL, so a refusal leaves schema and data as they were.
    n_multi = _count(
        bind,
        "SELECT count(*) FROM (SELECT user_id FROM memberships GROUP BY user_id HAVING count(*) > 1) s",
    )
    if n_multi > 0:
        raise RuntimeError(
            f"소속이 2개 이상인 계정이 {n_multi}개 있다 — 옛 스키마는 계정당 소속 1개라 멈춘다"
        )

    n_default = _count(bind, "SELECT count(*) FROM teams WHERE is_default")
    # The old image reads churches.join_code, so the default team's current
    # code goes back there; codes of other teams have no column to return to.
    result = bind.execute(
        sa.text(
            "UPDATE churches c SET join_code = t.join_code FROM teams t "
            "WHERE t.church_id = c.id AND t.is_default"
        )
    )
    _expect("church codes", result.rowcount, n_default)

    op.drop_index("ix_memberships_user_id", table_name="memberships")
    op.drop_constraint("uq_memberships_user_team", "memberships", type_="unique")
    op.create_unique_constraint("uq_memberships_user_id", "memberships", ["user_id"])

    op.drop_constraint("uq_teams_join_code", "teams", type_="unique")
    op.drop_column("teams", "join_code")
