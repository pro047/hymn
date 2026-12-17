"""Runs the blank-slot migration (a9d3e7c1b5f2) against a real database, both ways.

Up: songs.file_url and scores.file_url become nullable so a song can be in the
library — and on a Sunday — before anyone has its sheet (a "blank slot":
file_url and file_uri both NULL). Nothing that was there changes. Down: refuses,
touching nothing, while any blank row exists — NOT NULL cannot hold them.

Each test gets a database of its own rather than the session's: downgrading the
shared one would take the schema out from under every other test in the run.
"""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

from conftest import ADMIN_DB_URL, BASE_DIR

PREVIOUS_REVISION = "f3c8a1d5e7b9"
BLANK_REVISION = "a9d3e7c1b5f2"
MIGRATION_DB_NAME = "hymn_blank_song_slots_migration_test"
MIGRATION_DB_URL = ADMIN_DB_URL.rsplit("/", 1)[0] + f"/{MIGRATION_DB_NAME}"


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


def _execute(engine, sql: str) -> None:
    with engine.begin() as conn:
        conn.execute(text(sql))


@pytest.fixture()
def migration_db():
    """A database at f3c8a1d5e7b9 with production's shape: two songs with sheets,
    each filed on one Sunday."""
    _drop_database(MIGRATION_DB_NAME)
    admin_engine = create_engine(ADMIN_DB_URL, isolation_level="AUTOCOMMIT")
    with admin_engine.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{MIGRATION_DB_NAME}"'))
    admin_engine.dispose()

    original_url = os.environ["DATABASE_URL"]
    os.environ["DATABASE_URL"] = MIGRATION_DB_URL
    engine = create_engine(MIGRATION_DB_URL, future=True)
    try:
        command.upgrade(_alembic_config(), PREVIOUS_REVISION)
        for statement in (
            "INSERT INTO churches (id, name, join_code, timezone, created_at) "
            "VALUES ('c1', '우리 교회', 'aaaa2222', 'Asia/Seoul', now())",
            "INSERT INTO teams (id, church_id, name, is_default, join_code, created_at) "
            "VALUES ('t1', 'c1', '찬양팀', true, 'bbbb3333', now())",
            "INSERT INTO users (id, email, name, nickname, created_at) "
            "VALUES ('u1', 'u1@example.com', 'u1', '인도자', now())",
            "INSERT INTO songs (id, team_id, uploader_id, title, title_key, file_url, file_uri, "
            "created_at, updated_at) VALUES "
            "('s1', 't1', 'u1', '은혜', '은혜', 'https://b/s1.png', 'scores/t1/s1.png', now(), now()), "
            "('s2', 't1', 'u1', '평안', '평안', 'https://b/s2.png', 'scores/t1/s2.png', now(), now())",
            "INSERT INTO contis (id, team_id, week_of, created_at) VALUES ('k1', 't1', '2026-12-20', now())",
            "INSERT INTO scores (id, team_id, conti_id, order_no, song_id, uploader_id, title, file_url, "
            "file_uri, created_at, updated_at) VALUES "
            "('a1', 't1', 'k1', 1, 's1', 'u1', '은혜', 'https://b/s1.png', 'scores/t1/s1.png', now(), now()), "
            "('a2', 't1', 'k1', 2, 's2', 'u1', '평안', 'https://b/s2.png', 'scores/t1/s2.png', now(), now())",
        ):
            _execute(engine, statement)
        yield engine
    finally:
        engine.dispose()
        os.environ["DATABASE_URL"] = original_url
        _drop_database(MIGRATION_DB_NAME)


def _nullable(engine) -> dict[str, str]:
    with engine.connect() as conn:
        rows = conn.execute(
            text(
                "SELECT table_name, is_nullable FROM information_schema.columns "
                "WHERE table_name IN ('songs', 'scores') AND column_name = 'file_url' "
                "ORDER BY table_name"
            )
        ).all()
    return {table: nullable for table, nullable in rows}


def _data(engine) -> dict[str, list[tuple]]:
    with engine.connect() as conn:
        songs = conn.execute(text("SELECT id, title, file_url, file_uri FROM songs ORDER BY id")).all()
        scores = conn.execute(
            text("SELECT id, song_id, order_no, title, file_url, file_uri FROM scores ORDER BY id")
        ).all()
    return {"songs": [tuple(r) for r in songs], "scores": [tuple(r) for r in scores]}


def _version(engine) -> str:
    with engine.connect() as conn:
        return conn.execute(text("SELECT version_num FROM alembic_version")).scalar_one()


SEEDED = {
    "songs": [
        ("s1", "은혜", "https://b/s1.png", "scores/t1/s1.png"),
        ("s2", "평안", "https://b/s2.png", "scores/t1/s2.png"),
    ],
    "scores": [
        ("a1", "s1", 1, "은혜", "https://b/s1.png", "scores/t1/s1.png"),
        ("a2", "s2", 2, "평안", "https://b/s2.png", "scores/t1/s2.png"),
    ],
}


def _insert_blank_slot(engine) -> None:
    _execute(
        engine,
        "INSERT INTO songs (id, team_id, uploader_id, title, title_key, file_url, file_uri, "
        "created_at, updated_at) VALUES ('s3', 't1', 'u1', '빈곡', '빈곡', NULL, NULL, now(), now())",
    )
    _execute(
        engine,
        "INSERT INTO scores (id, team_id, conti_id, order_no, song_id, uploader_id, title, file_url, "
        "file_uri, created_at, updated_at) VALUES "
        "('a3', 't1', 'k1', 3, 's3', 'u1', '빈곡', NULL, NULL, now(), now())",
    )


# AC-1: up on existing data makes both columns nullable and moves no row.
def test_upgrade_with_existing_rows_should_make_file_url_nullable_and_keep_every_row(migration_db):
    # Arrange
    assert _nullable(migration_db) == {"scores": "NO", "songs": "NO"}
    assert _data(migration_db) == SEEDED

    # Act
    command.upgrade(_alembic_config(), BLANK_REVISION)

    # Assert
    assert _nullable(migration_db) == {"scores": "YES", "songs": "YES"}
    assert _data(migration_db) == SEEDED
    assert _version(migration_db) == BLANK_REVISION


# AC-1: after up, a blank song and a blank Sunday row can be stored.
def test_upgrade_should_accept_a_blank_song_and_its_blank_week_row(migration_db):
    # Arrange
    command.upgrade(_alembic_config(), BLANK_REVISION)

    # Act
    _insert_blank_slot(migration_db)

    # Assert
    data = _data(migration_db)
    assert data["songs"][2] == ("s3", "빈곡", None, None)
    assert data["scores"][2] == ("a3", "s3", 3, "빈곡", None, None)


# AC-1: with no blank rows, down restores NOT NULL and leaves the data as it was.
def test_downgrade_without_blank_rows_should_restore_not_null_and_keep_rows(migration_db):
    # Arrange
    command.upgrade(_alembic_config(), BLANK_REVISION)

    # Act
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)

    # Assert
    assert _nullable(migration_db) == {"scores": "NO", "songs": "NO"}
    assert _data(migration_db) == SEEDED
    assert _version(migration_db) == PREVIOUS_REVISION


# AC-1: up → down → up round trip.
def test_upgrade_after_downgrade_should_make_file_url_nullable_again(migration_db):
    # Arrange
    command.upgrade(_alembic_config(), BLANK_REVISION)
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)

    # Act
    command.upgrade(_alembic_config(), BLANK_REVISION)

    # Assert
    assert _nullable(migration_db) == {"scores": "YES", "songs": "YES"}
    assert _data(migration_db) == SEEDED
    assert _version(migration_db) == BLANK_REVISION


# AC-1: one blank row is enough for down to refuse, and nothing changes.
def test_downgrade_with_a_blank_row_should_raise_and_change_nothing(migration_db):
    # Arrange
    command.upgrade(_alembic_config(), BLANK_REVISION)
    _insert_blank_slot(migration_db)
    before = _data(migration_db)

    # Act
    with pytest.raises(RuntimeError):
        command.downgrade(_alembic_config(), PREVIOUS_REVISION)

    # Assert
    assert _nullable(migration_db) == {"scores": "YES", "songs": "YES"}
    assert _data(migration_db) == before
    assert _version(migration_db) == BLANK_REVISION


# AC-1: only a blank song (no Sunday row) still blocks down.
def test_downgrade_with_only_a_blank_song_should_raise(migration_db):
    # Arrange
    command.upgrade(_alembic_config(), BLANK_REVISION)
    _execute(
        migration_db,
        "INSERT INTO songs (id, team_id, uploader_id, title, title_key, file_url, file_uri, "
        "created_at, updated_at) VALUES ('s4', 't1', 'u1', '혼자', '혼자', NULL, NULL, now(), now())",
    )

    # Act
    with pytest.raises(RuntimeError):
        command.downgrade(_alembic_config(), PREVIOUS_REVISION)

    # Assert
    assert _nullable(migration_db) == {"scores": "YES", "songs": "YES"}
    assert _version(migration_db) == BLANK_REVISION
