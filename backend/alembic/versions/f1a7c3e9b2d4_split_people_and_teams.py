"""split people and teams

Revision ID: f1a7c3e9b2d4
Revises: e4b2c8d6f1a3
Create Date: 2026-11-22 00:00:00.000000

Adds teams, memberships and contis and moves ownership of songs and scores
from the church to a team. Every church becomes one default team whose id is
the church's own id, so object keys `scores/{church_id}/...` stay valid.

Old columns and tables (weeks, set_items, score_assets, users.church_id/role,
songs/scores.church_id, scores.week_of/status) are kept, loosened where the new
code no longer writes them, and dropped by a later migration. Nothing is
deleted or rewritten: file references are never touched.

Downgrade rebuilds what the old image reads from the new columns, and refuses
(before any DDL) when the old schema cannot hold the data.
"""

import uuid

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "f1a7c3e9b2d4"
down_revision = "e4b2c8d6f1a3"
branch_labels = None
depends_on = None

_DEFAULT_TEAM_NAME = "찬양팀"
_USERS_FK_NEW = "fk_users_church_id_churches"
# What PostgreSQL names an unnamed FK; init created it without a name.
_USERS_FK_OLD = "users_church_id_fkey"


def _count(bind, sql: str, **params) -> int:
    return bind.execute(sa.text(sql), params).scalar_one()


def _expect(label: str, actual: int, expected: int) -> None:
    if actual != expected:
        raise RuntimeError(f"{label}: expected {expected}, got {actual}")


def _users_church_fk_name(bind) -> str:
    found = [
        fk["name"]
        for fk in sa.inspect(bind).get_foreign_keys("users")
        if fk["referred_table"] == "churches" and fk["constrained_columns"] == ["church_id"]
    ]
    if len(found) != 1:
        raise RuntimeError(f"users -> churches FK: expected exactly 1, found {found}")
    return found[0]


def upgrade() -> None:
    bind = op.get_bind()
    n_churches = _count(bind, "SELECT count(*) FROM churches")
    n_users = _count(bind, "SELECT count(*) FROM users")
    n_songs = _count(bind, "SELECT count(*) FROM songs")
    n_scores = _count(bind, "SELECT count(*) FROM scores")
    n_filed = _count(bind, "SELECT count(*) FROM scores WHERE week_of IS NOT NULL")
    pairs = bind.execute(
        sa.text("SELECT DISTINCT church_id, week_of FROM scores WHERE week_of IS NOT NULL")
    ).all()
    n_empty_weeks = _count(
        bind,
        "SELECT count(DISTINCT w.date) FROM weeks w "
        "WHERE NOT EXISTS (SELECT 1 FROM scores s WHERE s.week_of = w.date)",
    )

    # 1. teams
    op.create_table(
        "teams",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "church_id",
            sa.String(36),
            sa.ForeignKey("churches.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("is_default", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index("ix_teams_church_id", "teams", ["church_id"])
    op.create_index(
        "uq_teams_one_default_per_church",
        "teams",
        ["church_id"],
        unique=True,
        postgresql_where=sa.text("is_default"),
    )
    result = bind.execute(
        sa.text(
            "INSERT INTO teams (id, church_id, name, is_default, created_at) "
            "SELECT id, id, :name, true, now() FROM churches"
        ),
        {"name": _DEFAULT_TEAM_NAME},
    )
    _expect("teams", result.rowcount, n_churches)

    # 2. memberships
    postgresql.ENUM("leader", "member", name="membership_role").create(bind, checkfirst=True)
    op.create_table(
        "memberships",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "team_id",
            sa.String(36),
            sa.ForeignKey("teams.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "role",
            postgresql.ENUM("leader", "member", name="membership_role", create_type=False),
            nullable=False,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("user_id", name="uq_memberships_user_id"),
    )
    op.create_index("ix_memberships_team_id", "memberships", ["team_id"])
    users = bind.execute(sa.text("SELECT id, church_id, role::text FROM users")).all()
    if users:
        bind.execute(
            sa.text(
                "INSERT INTO memberships (id, user_id, team_id, role, created_at) "
                "VALUES (:id, :user_id, :team_id, CAST(:role AS membership_role), now())"
            ),
            [
                {"id": str(uuid.uuid4()), "user_id": u[0], "team_id": u[1], "role": u[2]}
                for u in users
            ],
        )
    _expect("memberships", _count(bind, "SELECT count(*) FROM memberships"), n_users)

    # 3. contis — only (church, Sunday) pairs that have a song; empty weeks rows are not moved.
    op.create_table(
        "contis",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "team_id",
            sa.String(36),
            sa.ForeignKey("teams.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("week_of", sa.Date(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("team_id", "week_of", name="uq_contis_team_week_of"),
        sa.UniqueConstraint("id", "team_id", name="uq_contis_id_team_id"),
    )
    if pairs:
        bind.execute(
            sa.text(
                "INSERT INTO contis (id, team_id, week_of, created_at) "
                "VALUES (:id, :team_id, :week_of, now())"
            ),
            [{"id": str(uuid.uuid4()), "team_id": p[0], "week_of": p[1]} for p in pairs],
        )
    _expect("contis", _count(bind, "SELECT count(*) FROM contis"), len(pairs))

    # 4. songs
    op.add_column("songs", sa.Column("team_id", sa.String(36), nullable=True))
    result = bind.execute(sa.text("UPDATE songs SET team_id = church_id"))
    _expect("songs.team_id", result.rowcount, n_songs)
    op.alter_column("songs", "team_id", existing_type=sa.String(36), nullable=False)
    op.create_foreign_key(
        "fk_songs_team_id_teams", "songs", "teams", ["team_id"], ["id"], ondelete="CASCADE"
    )
    op.create_index("ix_songs_team_id", "songs", ["team_id"])
    op.create_unique_constraint("uq_songs_team_title_key", "songs", ["team_id", "title_key"])

    # 5. scores
    op.add_column("scores", sa.Column("team_id", sa.String(36), nullable=True))
    op.add_column("scores", sa.Column("conti_id", sa.String(36), nullable=True))
    op.add_column("scores", sa.Column("order_no", sa.Integer(), nullable=True))
    op.add_column(
        "scores",
        sa.Column("starts_new_page", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    result = bind.execute(sa.text("UPDATE scores SET team_id = church_id"))
    _expect("scores.team_id", result.rowcount, n_scores)
    result = bind.execute(
        sa.text(
            "UPDATE scores s SET conti_id = c.id FROM contis c "
            "WHERE c.team_id = s.church_id AND c.week_of = s.week_of"
        )
    )
    _expect("scores.conti_id", result.rowcount, n_filed)
    # Freeze today's read order (min set item order, then created_at, id) into
    # order_no; a row with no set item is numbered last instead of left NULL.
    result = bind.execute(
        sa.text(
            "UPDATE scores s SET order_no = r.rn, starts_new_page = r.snp FROM ("
            "  SELECT s2.id AS id, "
            "         row_number() OVER (PARTITION BY s2.conti_id ORDER BY "
            "           (SELECT min(si.order_no) FROM set_items si "
            "              WHERE si.score_id = s2.id AND si.week_date = s2.week_of) ASC NULLS LAST, "
            "           s2.created_at, s2.id) AS rn, "
            "         coalesce((SELECT bool_or(si.starts_new_page) FROM set_items si "
            "              WHERE si.score_id = s2.id AND si.week_date = s2.week_of), false) AS snp "
            "  FROM scores s2 WHERE s2.conti_id IS NOT NULL"
            ") r WHERE s.id = r.id"
        )
    )
    _expect("scores.order_no", result.rowcount, n_filed)
    op.alter_column("scores", "team_id", existing_type=sa.String(36), nullable=False)
    op.create_foreign_key(
        "fk_scores_team_id_teams", "scores", "teams", ["team_id"], ["id"], ondelete="CASCADE"
    )
    op.create_index("ix_scores_team_id", "scores", ["team_id"])
    op.create_index("ix_scores_conti_id", "scores", ["conti_id"])
    op.create_foreign_key(
        "fk_scores_conti_team",
        "scores",
        "contis",
        ["conti_id", "team_id"],
        ["id", "team_id"],
        ondelete="CASCADE",
    )
    op.alter_column(
        "scores",
        "status",
        existing_type=postgresql.ENUM(name="score_status", create_type=False),
        server_default="draft",
    )

    # 6. loosen what the new code no longer writes
    op.alter_column("users", "role", existing_type=postgresql.ENUM(name="user_role", create_type=False), nullable=True)
    op.alter_column("users", "church_id", existing_type=sa.String(36), nullable=True)
    op.alter_column("songs", "church_id", existing_type=sa.String(36), nullable=True)
    op.alter_column("scores", "church_id", existing_type=sa.String(36), nullable=True)
    # Found by shape, not by name: init created this FK unnamed.
    op.drop_constraint(_users_church_fk_name(bind), "users", type_="foreignkey")
    op.create_foreign_key(
        _USERS_FK_NEW, "users", "churches", ["church_id"], ["id"], ondelete="SET NULL"
    )

    # 7. final assertions
    _expect("teams", _count(bind, "SELECT count(*) FROM teams"), n_churches)
    _expect("memberships", _count(bind, "SELECT count(*) FROM memberships"), n_users)
    _expect("contis", _count(bind, "SELECT count(*) FROM contis"), len(pairs))
    _expect("songs without team", _count(bind, "SELECT count(*) FROM songs WHERE team_id IS NULL"), 0)
    _expect("scores without team", _count(bind, "SELECT count(*) FROM scores WHERE team_id IS NULL"), 0)
    _expect(
        "filed scores without conti",
        _count(bind, "SELECT count(*) FROM scores WHERE week_of IS NOT NULL AND conti_id IS NULL"),
        0,
    )
    _expect("users", _count(bind, "SELECT count(*) FROM users"), n_users)
    _expect("songs", _count(bind, "SELECT count(*) FROM songs"), n_songs)
    _expect("scores", _count(bind, "SELECT count(*) FROM scores"), n_scores)
    # Recorded for the deploy log: weeks rows with no song, not carried over.
    print(f"f1a7c3e9b2d4: weeks dates without songs (not moved to contis): {n_empty_weeks}")


def downgrade() -> None:
    bind = op.get_bind()

    # Guards first, before any DDL, so a refusal leaves schema and data as they were.
    n_orphans = _count(
        bind,
        "SELECT count(*) FROM users u WHERE NOT EXISTS "
        "(SELECT 1 FROM memberships m WHERE m.user_id = u.id)",
    )
    if n_orphans > 0:
        raise RuntimeError(
            f"소속이 없는 계정이 {n_orphans}개 있다 — users.church_id NOT NULL 을 되살릴 수 없고 "
            "계정을 지우는 것은 데이터 손실이라 멈춘다"
        )
    n_multi = _count(
        bind,
        "SELECT count(*) FROM (SELECT church_id FROM teams GROUP BY church_id HAVING count(*) > 1) t",
    )
    if n_multi > 0:
        raise RuntimeError(
            f"팀이 2개 이상인 교회가 {n_multi}개 있다 — 옛 스키마는 팀을 구분하지 못해 멈춘다"
        )

    n_users = _count(bind, "SELECT count(*) FROM users")
    n_songs = _count(bind, "SELECT count(*) FROM songs")
    n_scores = _count(bind, "SELECT count(*) FROM scores")
    n_with_conti = _count(bind, "SELECT count(*) FROM scores WHERE conti_id IS NOT NULL")

    result = bind.execute(
        sa.text(
            "UPDATE users u SET church_id = t.church_id, role = m.role::text::user_role "
            "FROM memberships m JOIN teams t ON t.id = m.team_id WHERE m.user_id = u.id"
        )
    )
    _expect("users backfill", result.rowcount, n_users)
    result = bind.execute(
        sa.text("UPDATE songs s SET church_id = t.church_id FROM teams t WHERE t.id = s.team_id")
    )
    _expect("songs backfill", result.rowcount, n_songs)
    result = bind.execute(
        sa.text("UPDATE scores s SET church_id = t.church_id FROM teams t WHERE t.id = s.team_id")
    )
    _expect("scores backfill", result.rowcount, n_scores)
    # Every row, so a row the new image left without a conti reads as unfiled.
    bind.execute(sa.text("UPDATE scores SET week_of = NULL"))
    bind.execute(
        sa.text("UPDATE scores s SET week_of = c.week_of FROM contis c WHERE c.id = s.conti_id")
    )

    # weeks: one row per conti date the old tables do not already have.
    missing = bind.execute(
        sa.text(
            "SELECT DISTINCT c.week_of FROM contis c "
            "WHERE NOT EXISTS (SELECT 1 FROM weeks w WHERE w.date = c.week_of)"
        )
    ).all()
    if missing:
        bind.execute(
            sa.text("INSERT INTO weeks (date, id, created_at) VALUES (:d, :id, now())"),
            [{"d": row[0], "id": str(uuid.uuid4())} for row in missing],
        )

    # set_items: one row per filed score, in the order the new image shows.
    bind.execute(sa.text("DELETE FROM set_items"))
    rows = bind.execute(
        sa.text(
            "SELECT s.id, c.week_of, "
            "       (SELECT min(w.id) FROM weeks w WHERE w.date = c.week_of) AS week_id, "
            "       row_number() OVER (PARTITION BY s.conti_id "
            "         ORDER BY s.order_no ASC NULLS LAST, s.created_at, s.id) AS rn, "
            "       s.starts_new_page "
            "FROM scores s JOIN contis c ON c.id = s.conti_id"
        )
    ).all()
    _expect("set_items source", len(rows), n_with_conti)
    if rows:
        bind.execute(
            sa.text(
                "INSERT INTO set_items (id, week_id, week_date, order_no, score_id, starts_new_page, created_at) "
                "VALUES (:id, :week_id, :week_date, :order_no, :score_id, :snp, now())"
            ),
            [
                {
                    "id": str(uuid.uuid4()),
                    "week_id": r[2],
                    "week_date": r[1],
                    "order_no": r[3],
                    "score_id": r[0],
                    "snp": r[4],
                }
                for r in rows
            ],
        )

    op.alter_column("users", "church_id", existing_type=sa.String(36), nullable=False)
    op.alter_column("users", "role", existing_type=postgresql.ENUM(name="user_role", create_type=False), nullable=False)
    op.alter_column("songs", "church_id", existing_type=sa.String(36), nullable=False)
    op.alter_column("scores", "church_id", existing_type=sa.String(36), nullable=False)
    op.alter_column(
        "scores",
        "status",
        existing_type=postgresql.ENUM(name="score_status", create_type=False),
        server_default=None,
    )
    op.drop_constraint(_USERS_FK_NEW, "users", type_="foreignkey")
    op.create_foreign_key(
        _USERS_FK_OLD, "users", "churches", ["church_id"], ["id"], ondelete="CASCADE"
    )

    op.drop_constraint("fk_scores_conti_team", "scores", type_="foreignkey")
    op.drop_index("ix_scores_conti_id", table_name="scores")
    op.drop_index("ix_scores_team_id", table_name="scores")
    op.drop_constraint("fk_scores_team_id_teams", "scores", type_="foreignkey")
    op.drop_column("scores", "starts_new_page")
    op.drop_column("scores", "order_no")
    op.drop_column("scores", "conti_id")
    op.drop_column("scores", "team_id")

    op.drop_constraint("uq_songs_team_title_key", "songs", type_="unique")
    op.drop_index("ix_songs_team_id", table_name="songs")
    op.drop_constraint("fk_songs_team_id_teams", "songs", type_="foreignkey")
    op.drop_column("songs", "team_id")

    op.drop_table("contis")
    op.drop_index("ix_memberships_team_id", table_name="memberships")
    op.drop_table("memberships")
    postgresql.ENUM(name="membership_role").drop(bind, checkfirst=True)
    op.drop_index("uq_teams_one_default_per_church", table_name="teams")
    op.drop_index("ix_teams_church_id", table_name="teams")
    op.drop_table("teams")

    _expect("users", _count(bind, "SELECT count(*) FROM users"), n_users)
    _expect("songs", _count(bind, "SELECT count(*) FROM songs"), n_songs)
    _expect("scores", _count(bind, "SELECT count(*) FROM scores"), n_scores)
