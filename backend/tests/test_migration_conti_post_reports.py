"""Runs the M8 8.5 report migration against a real database, both ways.

Up: conti_posts gains hidden_at (NULL = shown) and a new table conti_post_reports
holds one report per (post, reporter); nothing that was there changes. Down:
refuses, touching nothing, while any report or any hidden post exists — going
down would lose the reports, or show a hidden post again.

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

PREVIOUS_REVISION = "e8b4d2f6a1c9"
REPORTS_REVISION = "f3c8a1d5e7b9"
MIGRATION_DB_NAME = "hymn_conti_post_reports_migration_test"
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
)
SEED_COUNTS = (1, 1, 2, 1, 1, 1, 1, 2, 3)
REPORT_COLUMNS = {
    "id": ("NO", "character varying", 36),
    "post_id": ("NO", "character varying", 36),
    "reporter_id": ("YES", "character varying", 36),
    "reason": ("NO", "character varying", 32),
    "created_at": ("NO", "timestamp without time zone", None),
}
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
    account, a song, a conti and its sheet, and two posts — one with an author,
    one whose author is gone."""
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


def _report_table_exists(engine) -> bool:
    return _one(
        engine,
        "SELECT count(*) FROM information_schema.tables "
        "WHERE table_schema = 'public' AND table_name = 'conti_post_reports'",
    ) == 1


def _secondary_indexes(engine, table: str) -> dict[str, str]:
    """Non-primary index name -> its definition. A UNIQUE constraint shows up here too."""
    return dict(
        _all(
            engine,
            "SELECT ci.relname, pg_get_indexdef(i.indexrelid) FROM pg_index i "
            "JOIN pg_class ci ON ci.oid = i.indexrelid JOIN pg_class t ON t.oid = i.indrelid "
            "WHERE t.relname = :t AND NOT i.indisprimary",
            t=table,
        )
    )


def _report_foreign_keys(engine) -> set[tuple[str, str]]:
    return set(
        _all(
            engine,
            "SELECT c.conname, pg_get_constraintdef(c.oid) FROM pg_constraint c "
            "JOIN pg_class t ON t.oid = c.conrelid WHERE c.contype = 'f' AND t.relname = 'conti_post_reports'",
        )
    )


def _counts(engine) -> tuple[int, ...]:
    return tuple(_one(engine, f"SELECT count(*) FROM {table}") for table in EXISTING_TABLES)


def _add_report(engine, report_id: str, post_id: str, reporter_id: str | None, reason: str = "ad") -> None:
    _execute(
        engine,
        "INSERT INTO conti_post_reports (id, post_id, reporter_id, reason, created_at) "
        "VALUES (:id, :post, :reporter, :reason, now())",
        id=report_id,
        post=post_id,
        reporter=reporter_id,
        reason=reason,
    )


def _reports(engine) -> list[tuple]:
    return _all(engine, "SELECT id, post_id, reporter_id, reason FROM conti_post_reports ORDER BY id")


def _upgrade() -> None:
    command.upgrade(_alembic_config(), REPORTS_REVISION)


def _downgrade() -> None:
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)


# AC-24
def test_upgrade_should_add_hidden_at_and_the_report_table_and_keep_every_row_AC_24(migration_db):
    # Arrange
    counts_before = _counts(migration_db)
    posts_before = _all(migration_db, "SELECT id, author_id, title, worship_date::text, season FROM conti_posts")

    # Act
    _upgrade()

    # Assert
    assert _version(migration_db) == REPORTS_REVISION
    assert _columns(migration_db, "conti_posts")["hidden_at"] == ("YES", "timestamp without time zone", None)
    assert _columns(migration_db, "conti_post_reports") == REPORT_COLUMNS
    assert _counts(migration_db) == counts_before == SEED_COUNTS
    assert _all(migration_db, "SELECT id, hidden_at FROM conti_posts ORDER BY id") == [("p1", None), ("p2", None)]
    assert _all(
        migration_db, "SELECT id, author_id, title, worship_date::text, season FROM conti_posts"
    ) == posts_before
    assert _one(migration_db, "SELECT count(*) FROM conti_post_reports") == 0


# AC-24 — the old columns of conti_posts are left exactly as they were.
def test_upgrade_should_add_only_hidden_at_to_conti_posts_AC_24(migration_db):
    # Arrange
    before = _columns(migration_db, "conti_posts")

    # Act
    _upgrade()

    # Assert
    after = _columns(migration_db, "conti_posts")
    assert set(after) - set(before) == {"hidden_at"}
    assert {name: kind for name, kind in after.items() if name != "hidden_at"} == before


# AC-25
def test_upgrade_should_refuse_an_unknown_reason_and_accept_the_four_keys_AC_25(migration_db):
    # Arrange
    _upgrade()

    # Act
    for n, reason in enumerate(("ad", "abuse", "personal_info", "other")):
        _add_report(migration_db, f"r{n}", "p1", None, reason)

    # Assert
    assert [row[3] for row in _reports(migration_db)] == ["ad", "abuse", "personal_info", "other"]
    for reason in ("spam", "", "AD", "광고"):
        with pytest.raises(IntegrityError, match="ck_conti_post_reports_reason"):
            _add_report(migration_db, "bad", "p2", "u2", reason)
    assert len(_reports(migration_db)) == 4


# AC-25
def test_upgrade_should_refuse_a_second_report_by_the_same_reporter_but_allow_two_without_one_AC_25(migration_db):
    # Arrange
    _upgrade()
    _add_report(migration_db, "r1", "p1", "u2")

    # Act / Assert — the same person again: refused, on any reason.
    with pytest.raises(IntegrityError, match="uq_conti_post_reports_post_reporter"):
        _add_report(migration_db, "r2", "p1", "u2", "other")
    # The same person on another post: fine.
    _add_report(migration_db, "r3", "p2", "u2")
    # Two reports whose reporters are gone: both kept.
    _add_report(migration_db, "r4", "p1", None)
    _add_report(migration_db, "r5", "p1", None)

    # Assert
    assert _reports(migration_db) == [
        ("r1", "p1", "u2", "ad"),
        ("r3", "p2", "u2", "ad"),
        ("r4", "p1", None, "ad"),
        ("r5", "p1", None, "ad"),
    ]


# AC-25
def test_deleting_a_post_should_take_its_reports_and_deleting_a_reporter_should_keep_theirs_AC_25(migration_db):
    # Arrange
    _upgrade()
    _add_report(migration_db, "r1", "p1", "u2")
    _add_report(migration_db, "r2", "p2", "u2", "abuse")

    # Act
    _execute(migration_db, "DELETE FROM conti_posts WHERE id = 'p1'")
    _execute(migration_db, "DELETE FROM users WHERE id = 'u2'")

    # Assert
    assert _reports(migration_db) == [("r2", "p2", None, "abuse")]


# AC-25
def test_upgrade_should_add_exactly_these_indexes_and_foreign_keys_AC_25(migration_db):
    # Act
    _upgrade()

    # Assert
    indexes = _secondary_indexes(migration_db, "conti_post_reports")
    assert set(indexes) == {"uq_conti_post_reports_post_reporter", "ix_conti_post_reports_reporter_id"}
    assert indexes["uq_conti_post_reports_post_reporter"].startswith("CREATE UNIQUE INDEX")
    assert indexes["uq_conti_post_reports_post_reporter"].endswith("(post_id, reporter_id)")
    assert indexes["ix_conti_post_reports_reporter_id"].endswith("(reporter_id)")
    assert _report_foreign_keys(migration_db) == {
        (
            "fk_conti_post_reports_post_id_conti_posts",
            "FOREIGN KEY (post_id) REFERENCES conti_posts(id) ON DELETE CASCADE",
        ),
        (
            "fk_conti_post_reports_reporter_id_users",
            "FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE SET NULL",
        ),
    }
    with pytest.raises(IntegrityError, match="fk_conti_post_reports_post_id_conti_posts"):
        _add_report(migration_db, "r1", "no-such-post", None)
    with pytest.raises(IntegrityError, match="fk_conti_post_reports_reporter_id_users"):
        _add_report(migration_db, "r2", "p1", "nobody")


# AC-26
def test_downgrade_with_no_report_and_no_hidden_post_should_drop_both_and_keep_every_row_AC_26(migration_db):
    # Arrange
    counts_before = _counts(migration_db)
    _upgrade()

    # Act
    _downgrade()

    # Assert
    assert _version(migration_db) == PREVIOUS_REVISION
    assert _report_table_exists(migration_db) is False
    assert "hidden_at" not in _columns(migration_db, "conti_posts")
    assert _counts(migration_db) == counts_before == SEED_COUNTS


# AC-26
def test_upgrade_after_a_downgrade_should_land_on_the_reports_again_with_the_seed_intact_AC_26(migration_db):
    # Arrange
    counts_before = _counts(migration_db)

    # Act
    _upgrade()
    _downgrade()
    _upgrade()

    # Assert
    assert _version(migration_db) == REPORTS_REVISION
    assert _columns(migration_db, "conti_post_reports") == REPORT_COLUMNS
    assert _all(migration_db, "SELECT id, hidden_at FROM conti_posts ORDER BY id") == [("p1", None), ("p2", None)]
    assert _counts(migration_db) == counts_before == SEED_COUNTS


# AC-26
def test_an_empty_database_should_go_up_down_and_up_again_AC_26(migration_env):
    # Act
    _upgrade()
    _downgrade()
    _upgrade()

    # Assert
    assert _version(migration_env) == REPORTS_REVISION
    assert _report_table_exists(migration_env) is True
    assert _counts(migration_env) == (0, 0, 0, 0, 0, 0, 0, 0, 0)


def _snapshot(engine) -> dict:
    return {
        "version": _version(engine),
        "report_table": _report_table_exists(engine),
        "post_columns": _columns(engine, "conti_posts"),
        "posts": _all(engine, "SELECT id, author_id, title, hidden_at IS NOT NULL FROM conti_posts ORDER BY id"),
        "reports": _reports(engine),
        "counts": _counts(engine),
    }


# AC-27
@pytest.mark.parametrize("case", ["one_report", "one_hidden_post"])
def test_downgrade_should_refuse_and_change_nothing_while_a_report_or_a_hidden_post_exists_AC_27(
    migration_db, case
):
    # Arrange
    _upgrade()
    if case == "one_report":
        _add_report(migration_db, "r1", "p1", "u2")
    else:
        _execute(migration_db, "UPDATE conti_posts SET hidden_at = now() WHERE id = 'p2'")
    before = _snapshot(migration_db)

    # Act / Assert
    with pytest.raises(RuntimeError):
        _downgrade()
    assert _snapshot(migration_db) == before
    assert before["version"] == REPORTS_REVISION
    assert before["report_table"] is True
    assert "hidden_at" in before["post_columns"]
    if case == "one_report":
        assert before["reports"] == [("r1", "p1", "u2", "ad")]
    else:
        assert ("p2", None, "주일 콘티", True) in before["posts"]
