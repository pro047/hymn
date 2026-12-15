"""Runs the M8 8.1 board migration against a real database, both ways.

Up: two new tables, conti_posts and conti_post_songs, and nothing else changes.
A post keeps only its author (SET NULL on withdrawal) — no church, no team, no
link to the songs or scores its titles were copied from. Down: refuses, touching
nothing, while the board holds any row.

Each test gets a database of its own rather than the session's: downgrading the
shared one would take the schema out from under every other test in the run.
"""

import os

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text
from sqlalchemy.exc import DataError, IntegrityError

from conftest import ADMIN_DB_URL, BASE_DIR

PREVIOUS_REVISION = "c3f5a9e1d7b2"
CONTI_POSTS_REVISION = "e8b4d2f6a1c9"
MIGRATION_DB_NAME = "hymn_conti_posts_migration_test"
MIGRATION_DB_URL = ADMIN_DB_URL.rsplit("/", 1)[0] + f"/{MIGRATION_DB_NAME}"

EXISTING_TABLES = ("churches", "teams", "users", "memberships", "songs", "contis", "scores")
SEASONS = ("easter", "wheat_harvest", "thanksgiving", "christmas")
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
    """Production's shape: a church, its default team, a leader, a song, a conti and its sheet."""
    statements = [
        "INSERT INTO churches (id, name, join_code, timezone, created_at) "
        "VALUES ('c1', '우리 교회', 'aaaa2222', 'Asia/Seoul', now())",
        "INSERT INTO teams (id, church_id, name, is_default, join_code, created_at) "
        "VALUES ('t1', 'c1', '찬양팀', true, 'bbbb3333', now())",
        "INSERT INTO users (id, email, name, nickname, created_at) "
        "VALUES ('u1', 'u1@example.com', 'u1', '인도자', now())",
        "INSERT INTO memberships (id, user_id, team_id, role, created_at) VALUES ('m1', 'u1', 't1', 'leader', now())",
        "INSERT INTO songs (id, team_id, uploader_id, title, title_key, file_url, file_uri, created_at, updated_at) "
        f"VALUES ('s1', 't1', 'u1', '{SONG_TITLE}', '주은혜임을', 'https://b/s1.png', 'scores/t1/s1.png', "
        "now(), now())",
        "INSERT INTO contis (id, team_id, week_of, created_at) VALUES ('k1', 't1', '2026-12-20', now())",
        "INSERT INTO scores (id, team_id, conti_id, order_no, song_id, uploader_id, title, file_url, file_uri, "
        "created_at, updated_at) VALUES "
        f"('a1', 't1', 'k1', 1, 's1', 'u1', '{SONG_TITLE}', 'https://b/a1.png', 'scores/t1/a1.png', now(), now())",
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


def _board_tables(engine) -> set[str]:
    return {
        row[0]
        for row in _all(
            engine,
            "SELECT table_name FROM information_schema.tables "
            "WHERE table_schema = 'public' AND table_name LIKE 'conti_post%'",
        )
    }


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


def _board_foreign_keys(engine) -> set[tuple[str, str, str]]:
    """(table, constraint name, definition) of every FK leaving the two board tables."""
    return set(
        _all(
            engine,
            "SELECT t.relname, c.conname, pg_get_constraintdef(c.oid) FROM pg_constraint c "
            "JOIN pg_class t ON t.oid = c.conrelid "
            "WHERE c.contype = 'f' AND t.relname IN ('conti_posts', 'conti_post_songs')",
        )
    )


def _counts(engine) -> tuple[int, ...]:
    return tuple(_one(engine, f"SELECT count(*) FROM {table}") for table in EXISTING_TABLES)


def _board_counts(engine) -> tuple[int, int]:
    return (
        _one(engine, "SELECT count(*) FROM conti_posts"),
        _one(engine, "SELECT count(*) FROM conti_post_songs"),
    )


def _add_post(engine, post_id: str, *, author_id: str | None = "u1", season: str | None = None) -> None:
    _execute(
        engine,
        "INSERT INTO conti_posts (id, author_id, title, worship_date, season, created_at) "
        "VALUES (:id, :author, :title, '2026-12-20', :season, now())",
        id=post_id,
        author=author_id,
        title=f"{post_id} 콘티",
        season=season,
    )


def _add_post_song(engine, song_id: str, post_id: str, order_no: int, title: str = SONG_TITLE) -> None:
    _execute(
        engine,
        "INSERT INTO conti_post_songs (id, post_id, order_no, title) VALUES (:id, :post, :order_no, :title)",
        id=song_id,
        post=post_id,
        order_no=order_no,
        title=title,
    )


def _upgrade() -> None:
    command.upgrade(_alembic_config(), CONTI_POSTS_REVISION)


def _downgrade() -> None:
    command.downgrade(_alembic_config(), PREVIOUS_REVISION)


# AC-1
def test_upgrade_should_add_the_two_board_tables_with_exactly_these_columns_and_keep_every_row_AC_1(migration_db):
    # Arrange
    counts_before = _counts(migration_db)

    # Act
    _upgrade()

    # Assert
    assert _version(migration_db) == CONTI_POSTS_REVISION
    assert _board_tables(migration_db) == {"conti_posts", "conti_post_songs"}
    assert _columns(migration_db, "conti_posts") == {
        "id": ("NO", "character varying", 36),
        "author_id": ("YES", "character varying", 36),
        "title": ("NO", "character varying", 100),
        "worship_date": ("NO", "date", None),
        "season": ("YES", "character varying", 32),
        "created_at": ("NO", "timestamp without time zone", None),
    }
    assert _columns(migration_db, "conti_post_songs") == {
        "id": ("NO", "character varying", 36),
        "post_id": ("NO", "character varying", 36),
        "order_no": ("NO", "integer", None),
        "title": ("NO", "character varying", 255),
    }
    assert _counts(migration_db) == counts_before == (1, 1, 1, 1, 1, 1, 1)
    assert _board_counts(migration_db) == (0, 0)


# AC-1 — the length limits are the ones the DDL names, at the edge.
def test_upgrade_should_hold_a_100_char_post_title_and_a_255_char_song_title_but_not_one_more_AC_1(migration_db):
    # Arrange
    _upgrade()

    # Act
    _execute(
        migration_db,
        "INSERT INTO conti_posts (id, author_id, title, worship_date, created_at) "
        "VALUES ('p1', 'u1', :title, '2026-12-20', now())",
        title="가" * 100,
    )
    _add_post_song(migration_db, "ps1", "p1", 1, title="나" * 255)

    # Assert
    assert _all(migration_db, "SELECT char_length(title) FROM conti_posts") == [(100,)]
    assert _all(migration_db, "SELECT char_length(title) FROM conti_post_songs") == [(255,)]
    with pytest.raises(DataError):
        _execute(
            migration_db,
            "INSERT INTO conti_posts (id, author_id, title, worship_date, created_at) "
            "VALUES ('p2', 'u1', :title, '2026-12-20', now())",
            title="가" * 101,
        )
    with pytest.raises(DataError):
        _add_post_song(migration_db, "ps2", "p1", 2, title="나" * 256)
    assert _board_counts(migration_db) == (1, 1)


# AC-2
def test_upgrade_should_add_exactly_these_indexes_and_only_the_author_and_post_foreign_keys_AC_2(migration_db):
    # Act
    _upgrade()

    # Assert
    post_indexes = _secondary_indexes(migration_db, "conti_posts")
    assert set(post_indexes) == {
        "ix_conti_posts_worship_date",
        "ix_conti_posts_season_worship_date",
        "ix_conti_posts_author_id",
    }
    assert post_indexes["ix_conti_posts_worship_date"].endswith("(worship_date)")
    assert post_indexes["ix_conti_posts_season_worship_date"].endswith("(season, worship_date)")
    assert post_indexes["ix_conti_posts_author_id"].endswith("(author_id)")
    song_indexes = _secondary_indexes(migration_db, "conti_post_songs")
    # No post_id index of its own: the unique pair leads with post_id.
    assert set(song_indexes) == {"uq_conti_post_songs_post_order"}
    assert song_indexes["uq_conti_post_songs_post_order"].startswith("CREATE UNIQUE INDEX")
    assert song_indexes["uq_conti_post_songs_post_order"].endswith("(post_id, order_no)")
    assert _board_foreign_keys(migration_db) == {
        (
            "conti_posts",
            "fk_conti_posts_author_id_users",
            "FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE SET NULL",
        ),
        (
            "conti_post_songs",
            "fk_conti_post_songs_post_id_conti_posts",
            "FOREIGN KEY (post_id) REFERENCES conti_posts(id) ON DELETE CASCADE",
        ),
    }


# AC-2 — the author FK is real: a post cannot name an account that is not there.
def test_upgrade_should_refuse_a_post_whose_author_does_not_exist_AC_2(migration_db):
    # Arrange
    _upgrade()

    # Act / Assert
    with pytest.raises(IntegrityError, match="fk_conti_posts_author_id_users"):
        _add_post(migration_db, "p1", author_id="nobody")
    with pytest.raises(IntegrityError, match="fk_conti_post_songs_post_id_conti_posts"):
        _add_post_song(migration_db, "ps1", "no-such-post", 1)
    assert _board_counts(migration_db) == (0, 0)


# AC-3
@pytest.mark.parametrize("season", [None, *SEASONS])
def test_upgrade_should_accept_no_season_and_each_of_the_four_keys_AC_3(migration_db, season):
    # Arrange
    _upgrade()

    # Act
    _add_post(migration_db, "p1", season=season)

    # Assert
    assert _all(migration_db, "SELECT id, season FROM conti_posts") == [("p1", season)]


# AC-3 — an empty string cannot pose as "no season"; only NULL can.
@pytest.mark.parametrize("season", ["", "EASTER", "부활절", "advent", "easter "])
def test_upgrade_should_refuse_any_other_season_value_AC_3(migration_db, season):
    # Arrange
    _upgrade()

    # Act / Assert
    with pytest.raises(IntegrityError, match="ck_conti_posts_season"):
        _add_post(migration_db, "p1", season=season)
    assert _board_counts(migration_db) == (0, 0)


# AC-4
def test_upgrade_should_refuse_a_second_song_at_the_same_place_in_one_post_but_not_in_another_AC_4(migration_db):
    # Arrange
    _upgrade()
    _add_post(migration_db, "p1")
    _add_post(migration_db, "p2")
    _add_post_song(migration_db, "ps1", "p1", 1)

    # Act / Assert
    with pytest.raises(IntegrityError, match="uq_conti_post_songs_post_order"):
        _add_post_song(migration_db, "ps2", "p1", 1, title="다른 곡")
    _add_post_song(migration_db, "ps3", "p2", 1)
    assert _all(migration_db, "SELECT id, post_id, order_no FROM conti_post_songs ORDER BY id") == [
        ("ps1", "p1", 1),
        ("ps3", "p2", 1),
    ]


# AC-5 — the copied title outlives the sheet and the song it came from.
def test_deleting_the_source_score_and_song_should_leave_the_posted_song_as_it_was_AC_5(migration_db):
    # Arrange
    _upgrade()
    _add_post(migration_db, "p1")
    _add_post_song(migration_db, "ps1", "p1", 1, title=_one(migration_db, "SELECT title FROM songs WHERE id = 's1'"))

    # Act
    _execute(migration_db, "DELETE FROM scores WHERE id = 'a1'")
    _execute(migration_db, "DELETE FROM songs WHERE id = 's1'")

    # Assert
    assert _one(migration_db, "SELECT count(*) FROM songs") == 0
    assert _all(migration_db, "SELECT id, post_id, order_no, title FROM conti_post_songs") == [
        ("ps1", "p1", 1, SONG_TITLE)
    ]


# AC-5 — renaming the source does not reach the copy.
def test_renaming_the_source_song_should_leave_the_posted_title_as_copied_AC_5(migration_db):
    # Arrange
    _upgrade()
    _add_post(migration_db, "p1")
    _add_post_song(migration_db, "ps1", "p1", 1, title=SONG_TITLE)

    # Act
    _execute(migration_db, "UPDATE songs SET title = '새 제목', title_key = '새제목' WHERE id = 's1'")

    # Assert
    assert _all(migration_db, "SELECT title FROM songs WHERE id = 's1'") == [("새 제목",)]
    assert _all(migration_db, "SELECT id, title FROM conti_post_songs") == [("ps1", SONG_TITLE)]


# AC-6
def test_deleting_the_author_account_should_keep_the_post_with_no_author_and_its_songs_AC_6(migration_db):
    # Arrange
    _upgrade()
    _add_post(migration_db, "p1", season="christmas")
    _add_post_song(migration_db, "ps1", "p1", 1)
    _add_post_song(migration_db, "ps2", "p1", 2, title="다른 곡")

    # Act
    _execute(migration_db, "DELETE FROM users WHERE id = 'u1'")

    # Assert
    assert _one(migration_db, "SELECT count(*) FROM users") == 0
    assert _all(migration_db, "SELECT id, author_id, title, worship_date::text, season FROM conti_posts") == [
        ("p1", None, "p1 콘티", "2026-12-20", "christmas")
    ]
    assert _board_counts(migration_db) == (1, 2)


# AC-7 — the post carries no team or church, so neither one's deletion reaches it.
def test_deleting_the_authors_team_and_then_church_should_leave_the_post_untouched_AC_7(migration_db):
    # Arrange
    _upgrade()
    _add_post(migration_db, "p1", season="easter")
    _add_post_song(migration_db, "ps1", "p1", 1)
    before = _all(migration_db, "SELECT id, author_id, title, worship_date::text, season FROM conti_posts")

    # Act
    _execute(migration_db, "DELETE FROM teams WHERE id = 't1'")
    after_team = _all(migration_db, "SELECT id, author_id, title, worship_date::text, season FROM conti_posts")
    _execute(migration_db, "DELETE FROM churches WHERE id = 'c1'")

    # Assert
    assert before == [("p1", "u1", "p1 콘티", "2026-12-20", "easter")]
    assert after_team == before
    assert _all(migration_db, "SELECT id, author_id, title, worship_date::text, season FROM conti_posts") == before
    assert _all(migration_db, "SELECT id, post_id, order_no, title FROM conti_post_songs") == [
        ("ps1", "p1", 1, SONG_TITLE)
    ]
    assert _one(migration_db, "SELECT count(*) FROM users") == 1
    assert _one(migration_db, "SELECT count(*) FROM teams") == 0


# AC-8
def test_deleting_a_post_should_cascade_to_its_songs_only_AC_8(migration_db):
    # Arrange
    _upgrade()
    _add_post(migration_db, "p1")
    _add_post(migration_db, "p2")
    _add_post_song(migration_db, "ps1", "p1", 1)
    _add_post_song(migration_db, "ps2", "p1", 2)
    _add_post_song(migration_db, "ps3", "p2", 1)

    # Act
    _execute(migration_db, "DELETE FROM conti_posts WHERE id = 'p1'")

    # Assert
    assert _one(migration_db, "SELECT count(*) FROM conti_post_songs WHERE post_id = 'p1'") == 0
    assert _all(migration_db, "SELECT id, post_id FROM conti_post_songs") == [("ps3", "p2")]
    assert _all(migration_db, "SELECT id FROM conti_posts") == [("p2",)]


# AC-9
def test_downgrade_of_an_empty_board_should_drop_both_tables_and_keep_every_row_AC_9(migration_db):
    # Arrange
    counts_before = _counts(migration_db)
    _upgrade()

    # Act
    _downgrade()

    # Assert
    assert _version(migration_db) == PREVIOUS_REVISION
    assert _board_tables(migration_db) == set()
    assert _counts(migration_db) == counts_before == (1, 1, 1, 1, 1, 1, 1)


# AC-10
def test_upgrade_after_a_downgrade_should_land_on_the_board_again_with_the_seed_intact_AC_10(migration_db):
    # Arrange
    counts_before = _counts(migration_db)

    # Act
    _upgrade()
    _downgrade()
    _upgrade()

    # Assert
    assert _version(migration_db) == CONTI_POSTS_REVISION
    assert _board_tables(migration_db) == {"conti_posts", "conti_post_songs"}
    assert _counts(migration_db) == counts_before == (1, 1, 1, 1, 1, 1, 1)
    assert _board_counts(migration_db) == (0, 0)


# AC-10
def test_an_empty_database_should_go_up_down_and_up_again_AC_10(migration_env):
    # Act
    _upgrade()
    _downgrade()
    _upgrade()

    # Assert
    assert _version(migration_env) == CONTI_POSTS_REVISION
    assert _board_tables(migration_env) == {"conti_posts", "conti_post_songs"}
    assert _counts(migration_env) == (0, 0, 0, 0, 0, 0, 0)


def _snapshot(engine) -> dict:
    return {
        "version": _version(engine),
        "board_tables": _board_tables(engine),
        "posts": _all(engine, "SELECT id, author_id, title, worship_date::text, season FROM conti_posts ORDER BY id"),
        "post_songs": _all(engine, "SELECT id, post_id, order_no, title FROM conti_post_songs ORDER BY id"),
        "counts": _counts(engine),
    }


REFUSING_BOARDS = {
    "post_without_songs": [("p1", "u1", [])],
    "post_with_songs": [("p1", "u1", [1, 2])],
    "authorless_post": [("p1", None, [1])],
}


# AC-11 — any post stops the downgrade before it changes anything.
@pytest.mark.parametrize("case", sorted(REFUSING_BOARDS))
def test_downgrade_should_refuse_and_change_nothing_while_the_board_holds_a_post_AC_11(migration_db, case):
    # Arrange
    _upgrade()
    for post_id, author_id, orders in REFUSING_BOARDS[case]:
        _add_post(migration_db, post_id, author_id=author_id)
        for order_no in orders:
            _add_post_song(migration_db, f"{post_id}-{order_no}", post_id, order_no)
    before = _snapshot(migration_db)

    # Act / Assert
    with pytest.raises(RuntimeError):
        _downgrade()
    assert _snapshot(migration_db) == before
    assert before["version"] == CONTI_POSTS_REVISION
    assert before["board_tables"] == {"conti_posts", "conti_post_songs"}
    assert before["posts"] != []
