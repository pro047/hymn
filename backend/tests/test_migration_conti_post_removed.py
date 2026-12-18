"""Runs the M10 10.2 take-down migration against a real database, both ways.

Up: conti_posts gains removed_at (NULL = up); nothing that was there changes.
Down: refuses, touching nothing, while any post has been taken down — dropping
the column would put that post back on the board.

Each test gets a database of its own rather than the session's: downgrading the
shared one would take the schema out from under every other test in the run.
"""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from conftest import ADMIN_DB_URL, BASE_DIR

PREVIOUS_REVISION = "a9d3e7c1b5f2"
REMOVED_REVISION = "c6e1f4a8b2d7"
MIGRATION_DB_NAME = "hymn_conti_post_removed_migration_test"
MIGRATION_DB_URL = ADMIN_DB_URL.rsplit("/", 1)[0] + f"/{MIGRATION_DB_NAME}"

EXISTING_TABLES = (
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
SEED_COUNTS = (1, 1, 2, 1, 1, 1, 1, 2, 3, 1)
EMPTY_COUNTS = (0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
REMOVED_AT_COLUMN = ("YES", "timestamp without time zone", None)
POST_FIELDS = "id, author_id, title, worship_date::text, season, hidden_at"
SEED_POSTS = [
    ("p1", "u1", "성탄 콘티", "2026-12-20", "christmas", None),
    ("p2", None, "주일 콘티", "2026-12-13", None, None),
]
SONG_TITLE = "주 은혜임을"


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


def _fresh_database() -> None:
    _drop_database(MIGRATION_DB_NAME)
    admin_engine = create_engine(ADMIN_DB_URL, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{MIGRATION_DB_NAME}"'))
    admin_engine.dispose()


@pytest.fixture()
def migration_env():
    """Points alembic at a database of its own; yields an engine on it, at PREVIOUS_REVISION, empty."""
    _fresh_database()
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
    """Production's shape plus the board: a church, its team, a leader and a second
    account, a song, a conti and its sheet, two posts — one with an author, one
    whose author is gone — three post songs and one report."""
    statements = [
        "INSERT INTO churches (id, name, join_code, timezone, created_at) "
        "VALUES ('c1', '우리 교회', 'aaaa2222', 'Asia/Seoul', now())",
        "INSERT INTO teams (id, church_id, name, is_default, join_code, created_at) "
        "VALUES ('t1', 'c1', '찬양팀', true, 'bbbb3333', now())",
        "INSERT INTO users (id, email, name, nickname, created_at) "
        "VALUES ('u1', 'u1@example.com', 'u1', '인도자', now())",
        "INSERT INTO users (id, email, name, nickname, created_at) "
        "VALUES ('u2', 'u2@example.com', 'u2', '이웃', now())",
        "INSERT INTO memberships (id, user_id, team_id, role, created_at) VALUES ('m1', 'u1', 't1', 'leader', now())",
        "INSERT INTO songs (id, team_id, uploader_id, title, title_key, file_url, file_uri, created_at, updated_at) "
        f"VALUES ('s1', 't1', 'u1', '{SONG_TITLE}', '주은혜임을', 'https://b/s1.png', 'scores/t1/s1.png', "
        "now(), now())",
        "INSERT INTO contis (id, team_id, week_of, created_at) VALUES ('k1', 't1', '2026-12-20', now())",
        "INSERT INTO scores (id, team_id, conti_id, order_no, song_id, uploader_id, title, file_url, file_uri, "
        "created_at, updated_at) VALUES "
        f"('a1', 't1', 'k1', 1, 's1', 'u1', '{SONG_TITLE}', 'https://b/a1.png', 'scores/t1/a1.png', now(), now())",
        "INSERT INTO conti_posts (id, author_id, title, worship_date, season, created_at) "
        "VALUES ('p1', 'u1', '성탄 콘티', '2026-12-20', 'christmas', now())",
        "INSERT INTO conti_posts (id, author_id, title, worship_date, season, created_at) "
        "VALUES ('p2', NULL, '주일 콘티', '2026-12-13', NULL, now())",
        f"INSERT INTO conti_post_songs (id, post_id, order_no, title) VALUES ('ps1', 'p1', 1, '{SONG_TITLE}')",
        "INSERT INTO conti_post_songs (id, post_id, order_no, title) VALUES ('ps2', 'p1', 2, '은혜')",
        "INSERT INTO conti_post_songs (id, post_id, order_no, title) VALUES ('ps3', 'p2', 1, '찬양')",
        "INSERT INTO conti_post_reports (id, post_id, reporter_id, reason, created_at) "
        "VALUES ('r1', 'p1', 'u2', 'ad', now())",
    ]
    for statement in statements:
        _execute(migration_env, statement)
    return migration_env


def _all(engine, sql: str, **params) -> list:
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text(sql), params).all()]


def _one(engine, sql: str, **params):
    with engine.connect() as conn:
        return conn.execute(text(sql), params).scalar_one()


def _execute(engine, sql: str, **params) -> None:
    with engine.begin() as conn:
        conn.execute(text(sql), params)


def _version(engine) -> str:
    return _one(engine, "SELECT version_num FROM alembic_version")


def _columns(engine, table: str) -> dict[str, tuple[str, str, int | None]]:
    """column -> (is_nullable, data_type, character_maximum_length)."""
    return {
        row[0]: (row[1], row[2], row[3])
        for row in _all(
            engine,
            "SELECT column_name, is_nullable, data_type, character_maximum_length "
            "FROM information_schema.columns WHERE table_schema = 'public' AND table_name = :t",
            t=table,
        )
    }


def _counts(engine) -> tuple[int, ...]:
    return tuple(_one(engine, f"SELECT count(*) FROM {table}") for table in EXISTING_TABLES)


def _posts(engine) -> list[tuple]:
    return _all(engine, f"SELECT {POST_FIELDS} FROM conti_posts ORDER BY id")


def _reports(engine) -> list[tuple]:
    return _all(engine, "SELECT id, post_id, reporter_id, reason FROM conti_post_reports ORDER BY id")


def _upgrade() -> None:
    command.upgrade(_alembic_config(), REMOVED_REVISION)


def _downgrade() -> None:
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)


# AC-14
def test_upgrade_should_add_removed_at_and_keep_every_row_AC_14(migration_db):
    # Arrange
    counts_before = _counts(migration_db)
    posts_before = _posts(migration_db)

    # Act
    _upgrade()

    # Assert
    assert _version(migration_db) == REMOVED_REVISION
    assert _columns(migration_db, "conti_posts")["removed_at"] == REMOVED_AT_COLUMN
    assert _counts(migration_db) == counts_before == SEED_COUNTS
    assert _all(migration_db, "SELECT id, removed_at FROM conti_posts ORDER BY id") == [("p1", None), ("p2", None)]
    assert _posts(migration_db) == posts_before == SEED_POSTS
    assert _reports(migration_db) == [("r1", "p1", "u2", "ad")]


# AC-14 — the other columns of conti_posts are left exactly as they were.
def test_upgrade_should_add_only_removed_at_to_conti_posts_AC_14(migration_db):
    # Arrange
    before = _columns(migration_db, "conti_posts")
    assert "removed_at" not in before

    # Act
    _upgrade()

    # Assert
    after = _columns(migration_db, "conti_posts")
    assert set(after) - set(before) == {"removed_at"}
    assert {name: kind for name, kind in after.items() if name != "removed_at"} == before


# AC-14 — a new post written after the upgrade starts up (NULL), with no value given.
def test_a_post_inserted_after_upgrade_without_removed_at_should_start_up_AC_14(migration_db):
    # Arrange
    _upgrade()

    # Act
    _execute(
        migration_db,
        "INSERT INTO conti_posts (id, author_id, title, worship_date, season, created_at) "
        "VALUES ('p3', 'u2', '새 글', '2026-12-27', NULL, now())",
    )

    # Assert
    assert _one(migration_db, "SELECT removed_at FROM conti_posts WHERE id = 'p3'") is None


# AC-15 — a report and an author-less post do not stop it: only a taken-down post would.
def test_downgrade_with_no_taken_down_post_should_drop_removed_at_and_keep_every_row_AC_15(migration_db):
    # Arrange
    counts_before = _counts(migration_db)
    posts_before = _posts(migration_db)
    _upgrade()

    # Act
    _downgrade()

    # Assert
    assert _version(migration_db) == PREVIOUS_REVISION
    assert "removed_at" not in _columns(migration_db, "conti_posts")
    assert "hidden_at" in _columns(migration_db, "conti_posts")
    assert _counts(migration_db) == counts_before == SEED_COUNTS
    assert _posts(migration_db) == posts_before
    assert _reports(migration_db) == [("r1", "p1", "u2", "ad")]


# AC-15
def test_upgrade_after_a_downgrade_should_land_on_removed_at_again_with_the_seed_intact_AC_15(migration_db):
    # Arrange
    counts_before = _counts(migration_db)

    # Act
    _upgrade()
    _downgrade()
    _upgrade()

    # Assert
    assert _version(migration_db) == REMOVED_REVISION
    assert _columns(migration_db, "conti_posts")["removed_at"] == REMOVED_AT_COLUMN
    assert _all(migration_db, "SELECT id, removed_at FROM conti_posts ORDER BY id") == [("p1", None), ("p2", None)]
    assert _counts(migration_db) == counts_before == SEED_COUNTS


# AC-15
def test_an_empty_database_should_go_up_down_and_up_again_AC_15(migration_env):
    # Act
    _upgrade()
    _downgrade()
    _upgrade()

    # Assert
    assert _version(migration_env) == REMOVED_REVISION
    assert _columns(migration_env, "conti_posts")["removed_at"] == REMOVED_AT_COLUMN
    assert _counts(migration_env) == EMPTY_COUNTS


def _snapshot(engine) -> dict:
    return {
        "version": _version(engine),
        "post_columns": _columns(engine, "conti_posts"),
        "posts": _all(engine, f"SELECT {POST_FIELDS}, removed_at IS NOT NULL FROM conti_posts ORDER BY id"),
        "reports": _reports(engine),
        "counts": _counts(engine),
    }


# AC-16 — either post taken down (one with an author, one without) blocks it.
@pytest.mark.parametrize("post_id", ["p1", "p2"])
def test_downgrade_should_refuse_and_change_nothing_while_a_post_is_taken_down_AC_16(migration_db, post_id):
    # Arrange
    _upgrade()
    _execute(migration_db, "UPDATE conti_posts SET removed_at = now() WHERE id = :id", id=post_id)
    before = _snapshot(migration_db)

    # Act / Assert
    with pytest.raises(RuntimeError):
        _downgrade()
    assert _snapshot(migration_db) == before
    assert before["version"] == REMOVED_REVISION
    assert before["post_columns"]["removed_at"] == REMOVED_AT_COLUMN
    assert [row[0] for row in before["posts"] if row[-1]] == [post_id]
    assert before["reports"] == [("r1", "p1", "u2", "ad")]
    assert before["counts"] == SEED_COUNTS
