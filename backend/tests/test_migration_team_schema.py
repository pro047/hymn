"""Runs the people-and-teams migration (F-1) against a real database, both ways.

Every church becomes one default team whose id is the church's own, every
account a membership in it, every (church, Sunday) that has a song a conti,
and the order the conti read folded out of set_items becomes scores.order_no.
What is pinned here is that the data lands where the old reads put it, that no
file reference moves, and that a rollback either rebuilds what the old image
reads or refuses without touching anything.

Each test gets a database of its own rather than the session's: downgrading the
shared one would take the schema out from under every other test in the run.
"""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from conftest import ADMIN_DB_URL, BASE_DIR

PREVIOUS_REVISION = "e4b2c8d6f1a3"
TEAM_REVISION = "f1a7c3e9b2d4"
MIGRATION_DB_NAME = "hymn_team_schema_migration_test"
MIGRATION_DB_URL = ADMIN_DB_URL.rsplit("/", 1)[0] + f"/{MIGRATION_DB_NAME}"

W1 = "2026-09-06"
W2 = "2026-09-13"
EMPTY_WEEK = "2026-09-20"

# c1's Sunday W1, in the order the conti read shows it today:
# min(set_items.order_no) ASC NULLS LAST, created_at, id.
#   a3 -> set item 1, a1 -> 2, a5 -> two set items 3 and 9 (min 3), a2 -> 5, a4 -> none.
C1_W1_ORDER = ["a3", "a1", "a5", "a2", "a4"]


def _alembic_config() -> Config:
    config = Config(os.path.join(BASE_DIR, "alembic.ini"))
    config.set_main_option("script_location", os.path.join(BASE_DIR, "alembic"))
    return config


def _drop_database(name: str) -> None:
    admin_engine = create_engine(ADMIN_DB_URL, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(
            text(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                f"WHERE datname = '{name}' AND pid <> pg_backend_pid()"
            )
        )
        conn.execute(text(f'DROP DATABASE IF EXISTS "{name}"'))
    admin_engine.dispose()


def _fresh_database():
    _drop_database(MIGRATION_DB_NAME)
    admin_engine = create_engine(ADMIN_DB_URL, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{MIGRATION_DB_NAME}"'))
    admin_engine.dispose()


@pytest.fixture()
def migration_env():
    """Points alembic at a database of its own; yields an engine on it, at PREVIOUS_REVISION, empty."""
    _fresh_database()
    # alembic/env.py reads DATABASE_URL when it runs, not when it is imported,
    # so pointing it at this database is enough to keep the session's untouched.
    original_url = os.environ["DATABASE_URL"]
    os.environ["DATABASE_URL"] = MIGRATION_DB_URL
    engine = create_engine(MIGRATION_DB_URL, future=True)
    try:
        command.upgrade(_alembic_config(), PREVIOUS_REVISION)
        yield engine
    finally:
        engine.dispose()
        os.environ["DATABASE_URL"] = original_url
        _drop_database(MIGRATION_DB_NAME)


@pytest.fixture()
def migration_db(migration_env):
    """Two churches, mixed roles, Sundays with and without set items, library-only rows."""
    _seed(migration_env)
    return migration_env


def _seed(engine) -> None:
    statements = [
        "INSERT INTO churches (id, name, join_code, timezone, created_at) VALUES "
        "('c1', '첫째 교회', 'code0001', 'Asia/Seoul', now()), "
        "('c2', '둘째 교회', 'code0002', 'Asia/Seoul', now())",
        "INSERT INTO users (id, church_id, email, name, role, created_at) VALUES "
        "('u1', 'c1', 'u1@example.com', 'u1', 'leader', now()), "
        "('u2', 'c2', 'u2@example.com', 'u2', 'leader', now()), "
        "('u3', 'c2', 'u3@example.com', 'u3', 'member', now())",
        "INSERT INTO songs (id, church_id, uploader_id, title, title_key, file_url, file_uri, created_at, updated_at) "
        "VALUES "
        "('s1', 'c1', 'u1', '은혜', '은혜', 'https://b/s1.png', 'scores/c1/s1.png', now(), now()), "
        "('s2', 'c1', 'u1', '평안', '평안', 'https://b/s2.png', 'scores/.../s2.png', now(), now()), "
        "('s3', 'c1', NULL, '사랑', '사랑', 'https://b/s3.png', NULL, now(), now()), "
        "('s4', 'c2', 'u2', '은혜', '은혜', 'https://b/s4.png', 'scores/c2/s4.png', now(), now())",
        # c1 on W1: created_at runs a1 < a2 < a3 < a4 < a5, which the set items contradict.
        "INSERT INTO scores (id, church_id, song_id, uploader_id, title, week_of, file_url, file_uri, "
        "edited_file_uri, edit_source_uri, status, created_at, updated_at) VALUES "
        "('a1', 'c1', 's1', 'u1', '은혜', :w1, 'https://b/a1.png', 'scores/c1/a1.png', "
        "'scores/c1/a1-edit.png', 'scores/c1/a1.png', 'draft', '2026-09-01 10:00:01', now()), "
        "('a2', 'c1', 's2', 'u1', '평안', :w1, 'https://b/a2.png', 'scores/.../a2.png', "
        "NULL, NULL, 'published', '2026-09-01 10:00:02', now()), "
        "('a3', 'c1', 's3', NULL, '사랑', :w1, 'https://b/a3.png', NULL, "
        "NULL, NULL, 'draft', '2026-09-01 10:00:03', now()), "
        "('a4', 'c1', 's1', 'u1', '은혜 2', :w1, 'https://b/a4.png', 'scores/c1/a4.png', "
        "NULL, NULL, 'archived', '2026-09-01 10:00:04', now()), "
        "('a5', 'c1', 's2', 'u1', '평안 2', :w1, 'https://b/a5.png', 'scores/c1/a5.png', "
        "NULL, NULL, 'draft', '2026-09-01 10:00:05', now()), "
        "('b1', 'c1', 's1', 'u1', '은혜', :w2, 'https://b/b1.png', 'scores/c1/b1.png', "
        "NULL, NULL, 'draft', '2026-09-08 10:00:00', now()), "
        "('l1', 'c1', 's3', 'u1', '사랑', NULL, 'https://b/l1.png', 'scores/c1/l1.png', "
        "NULL, NULL, 'draft', '2026-08-01 10:00:00', now()), "
        "('d1', 'c2', 's4', 'u2', '은혜', :w1, 'https://b/d1.png', 'scores/c2/d1.png', "
        "NULL, NULL, 'draft', '2026-09-02 10:00:00', now()), "
        "('d2', 'c2', 's4', 'u3', '은혜', NULL, 'https://b/d2.png', 'scores/c2/d2.png', "
        "NULL, NULL, 'draft', '2026-08-02 10:00:00', now())",
        # Two weeks rows share W1 (the PK is (date, id)); EMPTY_WEEK has no song at all.
        "INSERT INTO weeks (date, id, created_at) VALUES "
        "(:w1, 'wk-1a', now()), (:w1, 'wk-1b', now()), (:w2, 'wk-2', now()), (:empty, 'wk-3', now())",
        "INSERT INTO set_items (id, week_id, week_date, order_no, score_id, starts_new_page, created_at) VALUES "
        "('si-a3', 'wk-1a', :w1, 1, 'a3', false, now()), "
        "('si-a1', 'wk-1a', :w1, 2, 'a1', true, now()), "
        "('si-a5a', 'wk-1a', :w1, 3, 'a5', false, now()), "
        "('si-a5b', 'wk-1b', :w1, 9, 'a5', true, now()), "
        "('si-a2', 'wk-1a', :w1, 5, 'a2', false, now()), "
        "('si-b1', 'wk-2', :w2, 1, 'b1', false, now()), "
        "('si-d1', 'wk-1b', :w1, 1, 'd1', false, now())",
    ]
    params = {"w1": W1, "w2": W2, "empty": EMPTY_WEEK}
    with engine.begin() as conn:
        for statement in statements:
            conn.execute(text(statement), params)


def _all(engine, sql: str, **params) -> list:
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text(sql), params).all()]


def _one(engine, sql: str, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar_one()


def _version(engine) -> str:
    return _one(engine, "SELECT version_num FROM alembic_version")


def _tables(engine) -> set[str]:
    return {
        row[0]
        for row in _all(engine, "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'")
    }


def _columns(engine, table: str) -> dict[str, str]:
    """column -> is_nullable."""
    return dict(
        _all(engine, "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = :t", t=table)
    )


def _users_church_fks(engine) -> list[tuple[str, str]]:
    return _all(
        engine,
        "SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conrelid = 'users'::regclass AND contype = 'f' AND confrelid = 'churches'::regclass",
    )


def _row_counts(engine) -> dict[str, int]:
    return {table: _one(engine, f"SELECT count(*) FROM {table}") for table in ("users", "songs", "scores")}


def _file_refs(engine) -> dict:
    return {
        "songs": _all(engine, "SELECT id, file_url, file_uri FROM songs ORDER BY id"),
        "scores": _all(
            engine, "SELECT id, file_url, file_uri, edited_file_uri, edit_source_uri FROM scores ORDER BY id"
        ),
    }


def _conti_id(engine, team_id: str, week_of: str) -> str:
    return _one(engine, "SELECT id FROM contis WHERE team_id = :t AND week_of = :w", t=team_id, w=week_of)


def _old_read_order(engine, church_id: str, week_of: str) -> list[str]:
    """The order services/conti.py reads a Sunday in before F-1."""
    rows = _all(
        engine,
        "SELECT s.id FROM scores s WHERE s.church_id = :c AND s.week_of = :w "
        "ORDER BY (SELECT min(si.order_no) FROM set_items si "
        "          WHERE si.score_id = s.id AND si.week_date = s.week_of) ASC NULLS LAST, "
        "s.created_at, s.id",
        c=church_id,
        w=week_of,
    )
    return [row[0] for row in rows]


def _new_read_order(engine, team_id: str, week_of: str) -> list[str]:
    rows = _all(
        engine,
        "SELECT id FROM scores WHERE conti_id = :conti ORDER BY order_no ASC NULLS LAST, created_at, id",
        conti=_conti_id(engine, team_id, week_of),
    )
    return [row[0] for row in rows]


# AC-17
def test_upgrade_should_give_every_church_a_default_team_and_every_account_a_membership_AC_17(migration_db):
    # Arrange
    counts_before = _row_counts(migration_db)
    old_values = {
        "users": _all(migration_db, "SELECT id, church_id, role::text FROM users ORDER BY id"),
        "scores": _all(migration_db, "SELECT id, church_id, week_of, status::text FROM scores ORDER BY id"),
        "songs": _all(migration_db, "SELECT id, church_id FROM songs ORDER BY id"),
    }

    # Act
    command.upgrade(_alembic_config(), TEAM_REVISION)

    # Assert
    assert _version(migration_db) == TEAM_REVISION
    assert _all(migration_db, "SELECT id, church_id, name, is_default FROM teams ORDER BY id") == [
        ("c1", "c1", "찬양팀", True),
        ("c2", "c2", "찬양팀", True),
    ]
    assert _all(migration_db, "SELECT user_id, team_id, role::text FROM memberships ORDER BY user_id") == [
        ("u1", "c1", "leader"),
        ("u2", "c2", "leader"),
        ("u3", "c2", "member"),
    ]
    assert _all(migration_db, "SELECT team_id, week_of::text FROM contis ORDER BY team_id, week_of") == [
        ("c1", W1),
        ("c1", W2),
        ("c2", W1),
    ]
    assert _all(migration_db, "SELECT id, team_id FROM songs ORDER BY id") == [
        ("s1", "c1"),
        ("s2", "c1"),
        ("s3", "c1"),
        ("s4", "c2"),
    ]
    # Every filed row points at its own (team, Sunday) conti; library-only rows at none.
    assert _all(
        migration_db,
        "SELECT s.id, s.team_id, c.team_id, c.week_of::text FROM scores s "
        "LEFT JOIN contis c ON c.id = s.conti_id ORDER BY s.id",
    ) == [
        ("a1", "c1", "c1", W1),
        ("a2", "c1", "c1", W1),
        ("a3", "c1", "c1", W1),
        ("a4", "c1", "c1", W1),
        ("a5", "c1", "c1", W1),
        ("b1", "c1", "c1", W2),
        ("d1", "c2", "c2", W1),
        ("d2", "c2", None, None),
        ("l1", "c1", None, None),
    ]
    assert _row_counts(migration_db) == counts_before
    assert _all(migration_db, "SELECT id, church_id, role::text FROM users ORDER BY id") == old_values["users"]
    assert (
        _all(migration_db, "SELECT id, church_id, week_of, status::text FROM scores ORDER BY id")
        == old_values["scores"]
    )
    assert _all(migration_db, "SELECT id, church_id FROM songs ORDER BY id") == old_values["songs"]


# AC-17 — the schema the new image and a church deletion rely on.
def test_upgrade_should_loosen_the_old_columns_and_let_a_church_delete_keep_its_accounts_AC_17(migration_db):
    # Act
    command.upgrade(_alembic_config(), TEAM_REVISION)

    # Assert
    users, songs, scores = (_columns(migration_db, t) for t in ("users", "songs", "scores"))
    assert (users["church_id"], users["role"]) == ("YES", "YES")
    assert (songs["church_id"], songs["team_id"]) == ("YES", "NO")
    assert (scores["church_id"], scores["team_id"], scores["conti_id"], scores["order_no"]) == (
        "YES",
        "NO",
        "YES",
        "YES",
    )
    assert scores["starts_new_page"] == "NO"
    fks = _users_church_fks(migration_db)
    assert len(fks) == 1
    assert "ON DELETE SET NULL" in fks[0][1]
    # A usage added by the new image names neither status nor starts_new_page.
    with migration_db.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO scores (id, team_id, title, file_url, created_at, updated_at) "
                "VALUES ('n0', 'c1', '새 곡', 'https://b/n0.png', now(), now())"
            )
        )
    assert _all(migration_db, "SELECT status::text, starts_new_page FROM scores WHERE id = 'n0'") == [
        ("draft", False)
    ]


# AC-18
def test_upgrade_should_freeze_the_current_conti_order_into_order_no_AC_18(migration_db):
    # Arrange
    before = _old_read_order(migration_db, "c1", W1)
    assert before == C1_W1_ORDER

    # Act
    command.upgrade(_alembic_config(), TEAM_REVISION)

    # Assert
    assert _new_read_order(migration_db, "c1", W1) == before
    assert _all(
        migration_db,
        "SELECT id, order_no, starts_new_page FROM scores WHERE conti_id = :c ORDER BY order_no",
        c=_conti_id(migration_db, "c1", W1),
    ) == [
        ("a3", 1, False),
        ("a1", 2, True),
        # Two set items (3, false) and (9, true) fold into one: min order, any break.
        ("a5", 3, True),
        ("a2", 4, False),
        # No set item: numbered last rather than left NULL.
        ("a4", 5, False),
    ]
    others = "SELECT id, order_no, starts_new_page FROM scores WHERE id IN ('b1', 'd1') ORDER BY id"
    assert _all(migration_db, others) == [
        ("b1", 1, False),
        ("d1", 1, False),
    ]
    assert _all(migration_db, "SELECT id, order_no FROM scores WHERE conti_id IS NULL ORDER BY id") == [
        ("d2", None),
        ("l1", None),
    ]


# AC-19
def test_upgrade_should_not_touch_any_file_reference_AC_19(migration_db):
    # Arrange
    before = _file_refs(migration_db)

    # Act
    command.upgrade(_alembic_config(), TEAM_REVISION)

    # Assert
    assert _file_refs(migration_db) == before


# AC-20
def test_upgrade_should_not_make_a_conti_of_a_sunday_without_songs_AC_20(migration_db):
    # Arrange — four weeks rows (W1 twice, W2, EMPTY_WEEK), three (church, Sunday) pairs with a song.
    assert _one(migration_db, "SELECT count(*) FROM weeks") == 4

    # Act
    command.upgrade(_alembic_config(), TEAM_REVISION)

    # Assert
    assert _one(migration_db, "SELECT count(*) FROM contis") == 3
    assert _one(migration_db, "SELECT count(*) FROM contis WHERE week_of = :w", w=EMPTY_WEEK) == 0
    assert _one(migration_db, "SELECT count(*) FROM weeks") == 4


# AC-21
def test_downgrade_should_rebuild_what_the_old_image_reads_in_the_new_order_AC_21(migration_db):
    # Arrange — reverse c1's W1 conti, then add a usage the way the new image writes one.
    command.upgrade(_alembic_config(), TEAM_REVISION)
    conti = _conti_id(migration_db, "c1", W1)
    with migration_db.begin() as conn:
        conn.execute(text("UPDATE scores SET order_no = 6 - order_no WHERE conti_id = :c"), {"c": conti})
        conn.execute(
            text(
                "INSERT INTO scores (id, team_id, conti_id, order_no, song_id, title, file_url, file_uri, "
                "created_at, updated_at) VALUES "
                "('n1', 'c1', :c, 6, 's1', '새 곡', 'https://b/n1.png', 'scores/c1/n1.png', now(), now())"
            ),
            {"c": conti},
        )
    counts_before = _row_counts(migration_db)

    # Act
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)

    # Assert
    assert _version(migration_db) == PREVIOUS_REVISION
    assert _all(migration_db, "SELECT church_id, week_of::text, status::text FROM scores WHERE id = 'n1'") == [
        ("c1", W1, "draft")
    ]
    assert _all(
        migration_db,
        "SELECT si.score_id, si.order_no, si.week_id, si.starts_new_page FROM set_items si "
        "JOIN scores s ON s.id = si.score_id WHERE s.church_id = 'c1' AND si.week_date = :w "
        "ORDER BY si.order_no",
        w=W1,
    ) == [
        # The reversed order, renumbered 1..N, every row under the lowest weeks id of its date.
        ("a4", 1, "wk-1a", False),
        ("a2", 2, "wk-1a", False),
        ("a5", 3, "wk-1a", True),
        ("a1", 4, "wk-1a", True),
        ("a3", 5, "wk-1a", False),
        ("n1", 6, "wk-1a", False),
    ]
    # Exactly one set item per filed score, none for library-only ones.
    assert _all(migration_db, "SELECT score_id, count(*) FROM set_items GROUP BY score_id ORDER BY score_id") == [
        (score_id, 1) for score_id in ("a1", "a2", "a3", "a4", "a5", "b1", "d1", "n1")
    ]
    assert _old_read_order(migration_db, "c1", W1) == ["a4", "a2", "a5", "a1", "a3", "n1"]
    unfiled = "SELECT id, church_id, week_of::text FROM scores WHERE id IN ('d2', 'l1') ORDER BY id"
    assert _all(migration_db, unfiled) == [
        ("d2", "c2", None),
        ("l1", "c1", None),
    ]
    users = _columns(migration_db, "users")
    assert (users["church_id"], users["role"]) == ("NO", "NO")
    assert _all(migration_db, "SELECT id, church_id, role::text FROM users ORDER BY id") == [
        ("u1", "c1", "leader"),
        ("u2", "c2", "leader"),
        ("u3", "c2", "member"),
    ]
    assert (_columns(migration_db, "songs")["church_id"], _columns(migration_db, "scores")["church_id"]) == (
        "NO",
        "NO",
    )
    assert _tables(migration_db).isdisjoint({"teams", "memberships", "contis"})
    assert "team_id" not in _columns(migration_db, "scores")
    assert "team_id" not in _columns(migration_db, "songs")
    assert {"conti_id", "order_no", "starts_new_page"}.isdisjoint(_columns(migration_db, "scores"))
    fks = _users_church_fks(migration_db)
    assert len(fks) == 1
    assert fks[0][0] == "users_church_id_fkey"
    assert "ON DELETE CASCADE" in fks[0][1]
    assert _row_counts(migration_db) == counts_before


# AC-21 — and the way back up again lands on the same teams, memberships and order.
def test_upgrade_after_a_downgrade_should_rebuild_the_same_teams_and_order_AC_21(migration_db):
    # Arrange
    command.upgrade(_alembic_config(), TEAM_REVISION)
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)

    # Act
    command.upgrade(_alembic_config(), TEAM_REVISION)

    # Assert
    assert _all(migration_db, "SELECT id, church_id, is_default FROM teams ORDER BY id") == [
        ("c1", "c1", True),
        ("c2", "c2", True),
    ]
    assert _one(migration_db, "SELECT count(*) FROM memberships") == 3
    assert _one(migration_db, "SELECT count(*) FROM contis") == 3
    assert _new_read_order(migration_db, "c1", W1) == C1_W1_ORDER


def test_an_empty_database_should_go_up_down_and_up_again(migration_env):
    # Act
    command.upgrade(_alembic_config(), TEAM_REVISION)
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)
    command.upgrade(_alembic_config(), TEAM_REVISION)

    # Assert
    assert _version(migration_env) == TEAM_REVISION
    assert {"teams", "memberships", "contis"} <= _tables(migration_env)
    assert _one(migration_env, "SELECT count(*) FROM teams") == 0


def _snapshot(engine) -> dict:
    return {
        "version": _version(engine),
        "tables": _tables(engine),
        "counts": {
            t: _one(engine, f"SELECT count(*) FROM {t}")
            for t in ("users", "songs", "scores", "teams", "memberships", "contis", "set_items", "weeks")
        },
        "users": _all(engine, "SELECT id, church_id, role::text FROM users ORDER BY id"),
    }


# AC-22
@pytest.mark.parametrize("blocker", ["account_without_membership", "second_team_in_a_church"])
def test_downgrade_should_refuse_and_change_nothing_when_the_old_schema_cannot_hold_the_data_AC_22(
    migration_db, blocker
):
    # Arrange
    command.upgrade(_alembic_config(), TEAM_REVISION)
    with migration_db.begin() as conn:
        if blocker == "account_without_membership":
            # What deleting a church leaves behind now: the account, with no church and no team.
            conn.execute(
                text(
                    "INSERT INTO users (id, email, name, created_at) "
                    "VALUES ('u-orphan', 'orphan@example.com', 'orphan', now())"
                )
            )
        else:
            conn.execute(
                text(
                    "INSERT INTO teams (id, church_id, name, is_default, created_at) "
                    "VALUES ('c1-second', 'c1', '2부', false, now())"
                )
            )
    before = _snapshot(migration_db)

    # Act / Assert
    with pytest.raises(RuntimeError):
        command.downgrade(_alembic_config(), PREVIOUS_REVISION)
    assert _snapshot(migration_db) == before
