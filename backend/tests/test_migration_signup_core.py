"""Runs the F-3a signup-core migration against a real database, both ways.

Up: churches.name stops being unique but stays NOT NULL (a Kakao church's name
is ""; two churches may share one), churches gain kakao_place_id / kakao_place_url /
name_key, teams gain the church label their creator typed (backfilled from the
church), and users gain a nickname unique case-insensitively. Down: refuses,
touching nothing, while any row holds what the old schema cannot.

Each test gets a database of its own rather than the session's: downgrading the
shared one would take the schema out from under every other test in the run.
"""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.exc import IntegrityError

from conftest import ADMIN_DB_URL, BASE_DIR

PREVIOUS_REVISION = "a8d2f4c6e1b3"
SIGNUP_CORE_REVISION = "c3f5a9e1d7b2"
MIGRATION_DB_NAME = "hymn_signup_core_migration_test"
MIGRATION_DB_URL = ADMIN_DB_URL.rsplit("/", 1)[0] + f"/{MIGRATION_DB_NAME}"

CHURCH_NAME = "우리  사랑 교회"
CHURCH_NAME_KEY = "우리사랑교회"
NEW_CHURCH_COLUMNS = {"kakao_place_id", "kakao_place_url", "name_key"}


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
    """Production's shape: one church, its default team, one account in it."""
    _execute(
        migration_env,
        "INSERT INTO churches (id, name, join_code, timezone, created_at) "
        "VALUES ('c1', :name, 'aaaa2222', 'Asia/Seoul', now())",
        name=CHURCH_NAME,
    )
    _execute(
        migration_env,
        "INSERT INTO teams (id, church_id, name, is_default, join_code, created_at) "
        "VALUES ('t1', 'c1', '찬양팀', true, 'bbbb3333', now())",
    )
    _add_user(migration_env, "u1")
    _execute(
        migration_env,
        "INSERT INTO memberships (id, user_id, team_id, role, created_at) VALUES ('m1', 'u1', 't1', 'leader', now())",
    )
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


def _add_user(engine, user_id: str) -> None:
    _execute(
        engine,
        "INSERT INTO users (id, email, name, created_at) VALUES (:id, :email, :id, now())",
        id=user_id,
        email=f"{user_id}@example.com",
    )


def _version(engine) -> str:
    return _one(engine, "SELECT version_num FROM alembic_version")


def _columns(engine, table: str) -> dict[str, str]:
    """column -> is_nullable."""
    return dict(
        _all(engine, "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = :t", t=table)
    )


def _indexes(engine, table: str) -> set[str]:
    """Index names — a UNIQUE constraint shows up here under its own name too."""
    return {row[0] for row in _all(engine, "SELECT indexname FROM pg_indexes WHERE tablename = :t", t=table)}


def _counts(engine) -> tuple[int, int, int, int]:
    return tuple(
        _one(engine, f"SELECT count(*) FROM {table}") for table in ("churches", "teams", "users", "memberships")
    )


def _upgrade() -> None:
    command.upgrade(_alembic_config(), SIGNUP_CORE_REVISION)


def _downgrade() -> None:
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)


# AC-20
def test_upgrade_should_free_the_church_name_and_backfill_the_team_label_and_name_key_AC_20(migration_db):
    # Arrange
    counts_before = _counts(migration_db)

    # Act
    _upgrade()

    # Assert
    assert _version(migration_db) == SIGNUP_CORE_REVISION
    assert "churches_name_key" not in _indexes(migration_db, "churches")
    church_columns = _columns(migration_db, "churches")
    # NOT NULL is kept so an image rolled back to the old code never reads a NULL name.
    assert church_columns["name"] == "NO"
    assert NEW_CHURCH_COLUMNS <= set(church_columns)
    assert {"uq_churches_kakao_place_id", "ix_churches_name_key"} <= _indexes(migration_db, "churches")
    assert "uq_users_nickname_lower" in _indexes(migration_db, "users")
    assert _all(migration_db, "SELECT id, name, name_key, kakao_place_id, kakao_place_url FROM churches") == [
        ("c1", CHURCH_NAME, CHURCH_NAME_KEY, None, None)
    ]
    assert _all(migration_db, "SELECT id, church_name FROM teams") == [("t1", CHURCH_NAME)]
    assert _all(migration_db, "SELECT id, nickname FROM users") == [("u1", None)]
    assert _counts(migration_db) == counts_before == (1, 1, 1, 1)


# AC-20 — two churches may now share a name; a church still may not be without one.
def test_upgrade_should_accept_a_second_church_of_the_same_name_but_still_refuse_a_null_name_AC_20(migration_db):
    # Arrange
    _upgrade()

    # Act
    _execute(
        migration_db,
        "INSERT INTO churches (id, name, join_code, timezone, created_at) "
        "VALUES ('c2', :name, 'cccc4444', 'Asia/Seoul', now()), "
        "('c3', '', 'dddd5555', 'Asia/Seoul', now())",
        name=CHURCH_NAME,
    )

    # Assert
    assert _all(migration_db, "SELECT id FROM churches WHERE name = :n ORDER BY id", n=CHURCH_NAME) == [
        ("c1",),
        ("c2",),
    ]
    assert _all(migration_db, "SELECT id FROM churches WHERE name = ''") == [("c3",)]
    with pytest.raises(IntegrityError, match="not-null|null value"):
        _execute(
            migration_db,
            "INSERT INTO churches (id, name, join_code, timezone, created_at) "
            "VALUES ('c4', NULL, 'eeee5555', 'Asia/Seoul', now())",
        )
    assert _one(migration_db, "SELECT count(*) FROM churches WHERE name IS NULL") == 0


# AC-20 — one church row per Kakao place; nicknames unique regardless of case, NULL repeatable.
def test_upgrade_should_make_the_place_id_unique_and_the_nickname_unique_ignoring_case_AC_20(migration_db):
    # Arrange
    _upgrade()
    _execute(
        migration_db,
        "INSERT INTO churches (id, name, kakao_place_id, join_code, timezone, created_at) "
        "VALUES ('k1', '', '23965497', 'eeee6666', 'Asia/Seoul', now())",
    )
    _execute(migration_db, "UPDATE users SET nickname = 'Hong_1' WHERE id = 'u1'")
    _add_user(migration_db, "u2")

    # Act / Assert
    with pytest.raises(IntegrityError, match="uq_churches_kakao_place_id"):
        _execute(
            migration_db,
            "INSERT INTO churches (id, name, kakao_place_id, join_code, timezone, created_at) "
            "VALUES ('k2', '', '23965497', 'ffff7777', 'Asia/Seoul', now())",
        )
    with pytest.raises(IntegrityError, match="uq_users_nickname_lower"):
        _execute(migration_db, "UPDATE users SET nickname = 'hong_1' WHERE id = 'u2'")
    _add_user(migration_db, "u3")
    assert _one(migration_db, "SELECT count(*) FROM users WHERE nickname IS NULL") == 2


# AC-20 — the backfill reaches every team of every church, default or not.
def test_upgrade_should_label_every_team_with_its_own_churchs_name_AC_20(migration_env):
    # Arrange
    _execute(
        migration_env,
        "INSERT INTO churches (id, name, join_code, timezone, created_at) VALUES "
        "('c1', '첫째 교회', 'aaaa2222', 'Asia/Seoul', now()), "
        "('c2', 'Second Church', 'cccc4444', 'Asia/Seoul', now())",
    )
    _execute(
        migration_env,
        "INSERT INTO teams (id, church_id, name, is_default, join_code, created_at) VALUES "
        "('t1', 'c1', '찬양팀', true, 'bbbb3333', now()), ('t1b', 'c1', '2부', false, 'gggg8888', now()), "
        "('t2', 'c2', 'Team', true, 'hhhh9999', now())",
    )

    # Act
    _upgrade()

    # Assert
    assert _all(migration_env, "SELECT id, church_name FROM teams ORDER BY id") == [
        ("t1", "첫째 교회"),
        ("t1b", "첫째 교회"),
        ("t2", "Second Church"),
    ]
    assert _all(migration_env, "SELECT id, name_key FROM churches ORDER BY id") == [
        ("c1", "첫째교회"),
        ("c2", "secondchurch"),
    ]


# AC-20
def test_downgrade_of_untouched_data_should_restore_the_unique_church_name_AC_20(migration_db):
    # Arrange
    _upgrade()

    # Act
    _downgrade()

    # Assert
    assert _version(migration_db) == PREVIOUS_REVISION
    assert "churches_name_key" in _indexes(migration_db, "churches")
    church_columns = _columns(migration_db, "churches")
    assert church_columns["name"] == "NO"
    assert not NEW_CHURCH_COLUMNS & set(church_columns)
    assert "church_name" not in _columns(migration_db, "teams")
    assert "nickname" not in _columns(migration_db, "users")
    assert _counts(migration_db) == (1, 1, 1, 1)
    assert _all(migration_db, "SELECT id, name FROM churches") == [("c1", CHURCH_NAME)]
    with pytest.raises(IntegrityError, match="churches_name_key"):
        _execute(
            migration_db,
            "INSERT INTO churches (id, name, join_code, timezone, created_at) "
            "VALUES ('c2', :name, 'cccc4444', 'Asia/Seoul', now())",
            name=CHURCH_NAME,
        )


# AC-20 — up, down and up again on the seeded data lands on the same values.
def test_upgrade_after_a_downgrade_should_backfill_the_same_values_again_AC_20(migration_db):
    # Arrange
    _upgrade()
    _downgrade()

    # Act
    _upgrade()

    # Assert
    assert _version(migration_db) == SIGNUP_CORE_REVISION
    assert _all(migration_db, "SELECT id, name_key FROM churches") == [("c1", CHURCH_NAME_KEY)]
    assert _all(migration_db, "SELECT id, church_name FROM teams") == [("t1", CHURCH_NAME)]
    assert _counts(migration_db) == (1, 1, 1, 1)


# AC-20
def test_an_empty_database_should_go_up_down_and_up_again_AC_20(migration_env):
    # Act
    _upgrade()
    _downgrade()
    _upgrade()

    # Assert
    assert _version(migration_env) == SIGNUP_CORE_REVISION
    assert "nickname" in _columns(migration_env, "users")
    assert _counts(migration_env) == (0, 0, 0, 0)


def _snapshot(engine) -> dict:
    return {
        "version": _version(engine),
        "church_columns": _columns(engine, "churches"),
        "team_columns": set(_columns(engine, "teams")),
        "user_columns": set(_columns(engine, "users")),
        "church_indexes": _indexes(engine, "churches"),
        "user_indexes": _indexes(engine, "users"),
        "churches": _all(engine, "SELECT id, name, kakao_place_id, name_key FROM churches ORDER BY id"),
        "teams": _all(engine, "SELECT id, church_name FROM teams ORDER BY id"),
        "users": _all(engine, "SELECT id, nickname FROM users ORDER BY id"),
        "counts": _counts(engine),
    }


REFUSING_ROWS = {
    "account_with_nickname": ["UPDATE users SET nickname = '홍길동' WHERE id = 'u1'"],
    "kakao_place_church": [
        "INSERT INTO churches (id, name, kakao_place_id, kakao_place_url, join_code, timezone, created_at) "
        "VALUES ('k1', '', '23965497', 'http://place.map.kakao.com/23965497', 'eeee6666', 'Asia/Seoul', now())",
    ],
    "two_churches_one_name": [
        "INSERT INTO churches (id, name, join_code, timezone, created_at) "
        f"VALUES ('c2', '{CHURCH_NAME}', 'cccc4444', 'Asia/Seoul', now())",
    ],
}


# AC-20 — any row the old schema cannot hold stops the downgrade before it changes anything.
@pytest.mark.parametrize("case", sorted(REFUSING_ROWS))
def test_downgrade_should_refuse_and_change_nothing_while_new_data_exists_AC_20(migration_db, case):
    # Arrange
    _upgrade()
    for statement in REFUSING_ROWS[case]:
        _execute(migration_db, statement)
    before = _snapshot(migration_db)

    # Act / Assert
    with pytest.raises(RuntimeError):
        _downgrade()
    assert _snapshot(migration_db) == before
    assert before["version"] == SIGNUP_CORE_REVISION
