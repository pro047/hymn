"""Runs the multi-team migration (F-2) against a real database, both ways.

The invite code moves from the church to the team: a default team inherits its
church's code, any other team gets a fresh one. The one-membership-per-account
UNIQUE moves from user_id to (user_id, team_id). A rollback either rebuilds what
the old image reads (churches.join_code, one membership per account) or refuses
without touching anything.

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

PREVIOUS_REVISION = "f1a7c3e9b2d4"
MULTI_TEAM_REVISION = "a8d2f4c6e1b3"
MIGRATION_DB_NAME = "hymn_multi_team_migration_test"
MIGRATION_DB_URL = ADMIN_DB_URL.rsplit("/", 1)[0] + f"/{MIGRATION_DB_NAME}"

# Copied from app.models (JOIN_CODE_ALPHABET / JOIN_CODE_LENGTH) on purpose: the
# migration must keep emitting the shape the app accepts even if the app moves on.
CODE_ALPHABET = set("abcdefghijkmnpqrstuvwxyz23456789")
CODE_LENGTH = 8

C1_CODE = "aaaa2222"
C2_CODE = "bbbb3333"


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
    """Two churches with their default teams, one extra team in c1, one account in each default team."""
    _seed(migration_env)
    return migration_env


def _seed(engine) -> None:
    statements = [
        "INSERT INTO churches (id, name, join_code, timezone, created_at) VALUES "
        "('c1', '첫째 교회', :c1_code, 'Asia/Seoul', now()), "
        "('c2', '둘째 교회', :c2_code, 'Asia/Seoul', now())",
        "INSERT INTO teams (id, church_id, name, is_default, created_at) VALUES "
        "('t1', 'c1', '찬양팀', true, now()), "
        "('t2', 'c2', '찬양팀', true, now()), "
        "('t1b', 'c1', '2부 찬양팀', false, now())",
        "INSERT INTO users (id, email, name, created_at) VALUES "
        "('u1', 'u1@example.com', 'u1', now()), "
        "('u2', 'u2@example.com', 'u2', now())",
        "INSERT INTO memberships (id, user_id, team_id, role, created_at) VALUES "
        "('m1', 'u1', 't1', 'leader', now()), "
        "('m2', 'u2', 't2', 'member', now())",
    ]
    params = {"c1_code": C1_CODE, "c2_code": C2_CODE}
    with engine.begin() as conn:
        for statement in statements:
            conn.execute(text(statement), params)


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


def _columns(engine, table: str) -> dict[str, str]:
    """column -> is_nullable."""
    return dict(
        _all(engine, "SELECT column_name, is_nullable FROM information_schema.columns WHERE table_name = :t", t=table)
    )


def _constraints(engine, table: str) -> set[str]:
    return {
        row[0]
        for row in _all(engine, "SELECT conname FROM pg_constraint WHERE conrelid = CAST(:t AS regclass)", t=table)
    }


def _memberships(engine) -> list:
    return _all(engine, "SELECT user_id, team_id, role::text FROM memberships ORDER BY user_id, team_id")


def _team_codes(engine) -> dict[str, str]:
    return dict(_all(engine, "SELECT id, join_code FROM teams"))


def _upgrade() -> None:
    command.upgrade(_alembic_config(), MULTI_TEAM_REVISION)


def _downgrade() -> None:
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)


# AC-18
def test_upgrade_should_hand_each_default_team_its_churchs_code_and_mint_one_for_other_teams_AC_18(migration_db):
    # Arrange
    memberships_before = _memberships(migration_db)

    # Act
    _upgrade()

    # Assert
    assert _version(migration_db) == MULTI_TEAM_REVISION
    codes = _team_codes(migration_db)
    assert (codes["t1"], codes["t2"]) == (C1_CODE, C2_CODE)
    minted = codes["t1b"]
    assert len(minted) == CODE_LENGTH
    assert set(minted) <= CODE_ALPHABET
    assert minted not in {C1_CODE, C2_CODE}
    assert _columns(migration_db, "teams")["join_code"] == "NO"
    assert "uq_teams_join_code" in _constraints(migration_db, "teams")
    assert _memberships(migration_db) == memberships_before == [("u1", "t1", "leader"), ("u2", "t2", "member")]
    # The church column stays for the old image until F-1b drops it.
    assert _all(migration_db, "SELECT id, join_code FROM churches ORDER BY id") == [("c1", C1_CODE), ("c2", C2_CODE)]


# AC-18 — the membership constraints are swapped, not added alongside.
def test_upgrade_should_replace_the_one_membership_per_account_unique_with_a_per_team_one_AC_18(migration_db):
    # Act
    _upgrade()

    # Assert
    constraints = _constraints(migration_db, "memberships")
    assert "uq_memberships_user_team" in constraints
    assert "uq_memberships_user_id" not in constraints
    indexes = {row[0] for row in _all(migration_db, "SELECT indexname FROM pg_indexes WHERE tablename = 'memberships'")}
    assert "ix_memberships_user_id" in indexes


# AC-19
def test_upgrade_should_let_an_account_join_a_second_team_but_not_the_same_one_twice_AC_19(migration_db):
    # Arrange
    _upgrade()

    # Act
    _execute(
        migration_db,
        "INSERT INTO memberships (id, user_id, team_id, role, created_at) VALUES ('m3', 'u1', 't1b', 'member', now())",
    )

    # Assert
    assert _all(migration_db, "SELECT team_id FROM memberships WHERE user_id = 'u1' ORDER BY team_id") == [
        ("t1",),
        ("t1b",),
    ]
    with pytest.raises(IntegrityError, match="uq_memberships_user_team"):
        _execute(
            migration_db,
            "INSERT INTO memberships (id, user_id, team_id, role, created_at) "
            "VALUES ('m4', 'u1', 't1b', 'leader', now())",
        )


# AC-19 — a new team without a code is refused, and two teams cannot share one.
def test_upgrade_should_require_a_unique_code_on_every_team_AC_19(migration_db):
    # Arrange
    _upgrade()

    # Act / Assert
    with pytest.raises(IntegrityError):
        _execute(
            migration_db,
            "INSERT INTO teams (id, church_id, name, is_default, created_at) "
            "VALUES ('t-null', 'c2', 'x', false, now())",
        )
    with pytest.raises(IntegrityError, match="uq_teams_join_code"):
        _execute(
            migration_db,
            "INSERT INTO teams (id, church_id, name, is_default, join_code, created_at) "
            "VALUES ('t-dup', 'c2', 'x', false, :code, now())",
            code=C1_CODE,
        )


def _snapshot(engine) -> dict:
    return {
        "version": _version(engine),
        "teams_columns": set(_columns(engine, "teams")),
        "team_codes": _team_codes(engine),
        "memberships": _memberships(engine),
        "membership_constraints": _constraints(engine, "memberships"),
        "church_codes": _all(engine, "SELECT id, join_code FROM churches ORDER BY id"),
    }


# AC-20
def test_downgrade_should_refuse_and_change_nothing_when_an_account_has_two_teams_AC_20(migration_db):
    # Arrange
    _upgrade()
    _execute(
        migration_db,
        "INSERT INTO memberships (id, user_id, team_id, role, created_at) VALUES ('m3', 'u1', 't1b', 'member', now())",
    )
    before = _snapshot(migration_db)

    # Act / Assert
    with pytest.raises(RuntimeError):
        _downgrade()
    assert _snapshot(migration_db) == before
    assert "join_code" in before["teams_columns"]
    assert [row for row in before["memberships"] if row[0] == "u1"] == [("u1", "t1", "leader"), ("u1", "t1b", "member")]


# AC-21
def test_downgrade_should_copy_the_default_teams_current_code_back_to_the_church_AC_21(migration_db):
    # Arrange — a rotation after the upgrade lands on the team only.
    _upgrade()
    _execute(migration_db, "UPDATE teams SET join_code = 'cccc4444' WHERE id = 't1'")

    # Act
    _downgrade()

    # Assert
    assert _version(migration_db) == PREVIOUS_REVISION
    assert _all(migration_db, "SELECT id, join_code FROM churches ORDER BY id") == [("c1", "cccc4444"), ("c2", C2_CODE)]
    assert "join_code" not in _columns(migration_db, "teams")
    constraints = _constraints(migration_db, "memberships")
    assert "uq_memberships_user_id" in constraints
    assert "uq_memberships_user_team" not in constraints
    assert _memberships(migration_db) == [("u1", "t1", "leader"), ("u2", "t2", "member")]
    # The old schema holds one membership per account again.
    with pytest.raises(IntegrityError, match="uq_memberships_user_id"):
        _execute(
            migration_db,
            "INSERT INTO memberships (id, user_id, team_id, role, created_at) "
            "VALUES ('m3', 'u1', 't1b', 'member', now())",
        )


# AC-21 — and back up again: the default team picks up the code the church now holds.
def test_upgrade_after_a_downgrade_should_hand_the_rotated_code_back_to_the_default_team_AC_21(migration_db):
    # Arrange
    _upgrade()
    _execute(migration_db, "UPDATE teams SET join_code = 'cccc4444' WHERE id = 't1'")
    _downgrade()

    # Act
    _upgrade()

    # Assert
    codes = _team_codes(migration_db)
    assert (codes["t1"], codes["t2"]) == ("cccc4444", C2_CODE)
    assert len(codes["t1b"]) == CODE_LENGTH
    assert _memberships(migration_db) == [("u1", "t1", "leader"), ("u2", "t2", "member")]


def test_an_empty_database_should_go_up_down_and_up_again(migration_env):
    # Act
    _upgrade()
    _downgrade()
    _upgrade()

    # Assert
    assert _version(migration_env) == MULTI_TEAM_REVISION
    assert "join_code" in _columns(migration_env, "teams")
    assert _one(migration_env, "SELECT count(*) FROM teams") == 0


def test_every_non_default_team_should_get_a_code_different_from_every_other(migration_env):
    # Arrange — several non-default teams in one church: each needs its own code.
    _execute(
        migration_env,
        "INSERT INTO churches (id, name, join_code, timezone, created_at) "
        "VALUES ('c1', '첫째 교회', :code, 'Asia/Seoul', now())",
        code=C1_CODE,
    )
    _execute(
        migration_env,
        "INSERT INTO teams (id, church_id, name, is_default, created_at) VALUES "
        "('t1', 'c1', '찬양팀', true, now()), ('x1', 'c1', 'a', false, now()), "
        "('x2', 'c1', 'b', false, now()), ('x3', 'c1', 'c', false, now())",
    )

    # Act
    _upgrade()

    # Assert
    codes = _team_codes(migration_env)
    assert codes["t1"] == C1_CODE
    assert len(set(codes.values())) == 4
    assert all(len(code) == CODE_LENGTH and set(code) <= CODE_ALPHABET for code in codes.values())
