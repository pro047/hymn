"""The board's ORM models against the schema the migrations build (session DB = head).

The ORM writes its own SQL from metadata while the database was made by the
migration, so the same names and rules live in two places. These tests write
through the models and read back what the database kept.
"""

import datetime as dt

from sqlalchemy import CheckConstraint, UniqueConstraint, func, select, text

from app.models import CONTI_POST_SEASONS, ContiPost, ContiPostSong, User, naive_utc_now
from app.services.withdraw import withdraw_account

WORSHIP_DATE = dt.date(2026, 12, 20)


def _user(db_session, user_id: str = "board-u1") -> User:
    user = User(id=user_id, email=f"{user_id}@example.com", name=user_id, nickname="게시자")
    db_session.add(user)
    db_session.flush()
    return user


def _song_count(db_session, post_id: str) -> int:
    return db_session.scalar(select(func.count()).select_from(ContiPostSong).where(ContiPostSong.post_id == post_id))


# AC-12
def test_every_season_constant_and_none_should_be_accepted_by_the_database_check_AC_12(db_session):
    # Arrange
    posts = [
        ContiPost(id=f"season-{index}", title=f"절기 {index}", worship_date=WORSHIP_DATE, season=season)
        for index, season in enumerate([*CONTI_POST_SEASONS, None])
    ]

    # Act
    db_session.add_all(posts)
    db_session.flush()

    # Assert
    assert CONTI_POST_SEASONS == ("easter", "wheat_harvest", "thanksgiving", "christmas")
    stored = db_session.execute(
        text("SELECT id, season FROM conti_posts WHERE id LIKE 'season-%' ORDER BY id")
    ).all()
    assert [tuple(row) for row in stored] == [
        ("season-0", "easter"),
        ("season-1", "wheat_harvest"),
        ("season-2", "thanksgiving"),
        ("season-3", "christmas"),
        ("season-4", None),
    ]


# AC-12 / AC-2 — the names the ORM declares are the names the migration gave the database.
def test_orm_constraint_and_index_names_should_match_the_database_AC_12(db_session):
    # Arrange
    post_table = ContiPost.__table__
    song_table = ContiPostSong.__table__

    # Act
    db_indexes = {
        row[0]
        for row in db_session.execute(
            text(
                "SELECT ci.relname FROM pg_index i JOIN pg_class ci ON ci.oid = i.indexrelid "
                "JOIN pg_class t ON t.oid = i.indrelid WHERE t.relname = 'conti_posts' AND NOT i.indisprimary"
            )
        )
    }
    db_constraints = {
        row[0]
        for row in db_session.execute(
            text(
                "SELECT c.conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid "
                "WHERE t.relname IN ('conti_posts', 'conti_post_songs') AND c.contype IN ('c', 'f', 'u')"
            )
        )
    }

    # Assert
    assert {index.name for index in post_table.indexes} == db_indexes == {
        "ix_conti_posts_worship_date",
        "ix_conti_posts_season_worship_date",
        "ix_conti_posts_author_id",
    }
    orm_constraints = {
        constraint.name
        for table in (post_table, song_table)
        for constraint in table.constraints
        if isinstance(constraint, CheckConstraint | UniqueConstraint)
    } | {fk.constraint.name for table in (post_table, song_table) for fk in table.foreign_keys}
    assert {
        "ck_conti_posts_season",
        "uq_conti_post_songs_post_order",
        "fk_conti_posts_author_id_users",
        "fk_conti_post_songs_post_id_conti_posts",
    } == orm_constraints
    assert orm_constraints <= db_constraints


# AC-13
def test_songs_added_out_of_order_should_read_back_by_order_no_and_the_post_should_get_a_created_at_AC_13(
    db_session,
):
    # Arrange
    author = _user(db_session)
    post = ContiPost(
        id="order-p1", author_id=author.id, title="성탄 콘티", worship_date=WORSHIP_DATE, season="christmas"
    )
    post.songs.append(ContiPostSong(order_no=3, title="셋째"))
    post.songs.append(ContiPostSong(order_no=1, title="첫째"))
    post.songs.append(ContiPostSong(order_no=2, title="둘째"))
    db_session.add(post)
    started = naive_utc_now()

    # Act
    db_session.flush()
    db_session.expire_all()
    reread = db_session.get(ContiPost, "order-p1")

    # Assert
    assert [(song.order_no, song.title) for song in reread.songs] == [(1, "첫째"), (2, "둘째"), (3, "셋째")]
    assert all(song.post_id == "order-p1" for song in reread.songs)
    assert reread.created_at.tzinfo is None
    assert abs(reread.created_at - started) < dt.timedelta(minutes=5)
    assert reread.author.id == author.id
    assert reread.author.nickname == "게시자"


# AC-14
def test_deleting_a_post_through_the_session_should_remove_its_songs_only_AC_14(db_session):
    # Arrange
    doomed = ContiPost(id="del-p1", title="지울 글", worship_date=WORSHIP_DATE)
    kept = ContiPost(id="del-p2", title="남을 글", worship_date=WORSHIP_DATE)
    doomed.songs.extend([ContiPostSong(order_no=1, title="가"), ContiPostSong(order_no=2, title="나")])
    kept.songs.append(ContiPostSong(order_no=1, title="다"))
    db_session.add_all([doomed, kept])
    db_session.flush()

    # Act
    db_session.delete(doomed)
    db_session.flush()

    # Assert
    assert _song_count(db_session, "del-p1") == 0
    assert _song_count(db_session, "del-p2") == 1
    assert db_session.get(ContiPost, "del-p1") is None


# AC-15 — the real withdrawal path is a Core DELETE, so only the FK's SET NULL can keep the post.
def test_withdrawing_the_author_should_keep_the_post_without_an_author_AC_15(db_session):
    # Arrange
    author = _user(db_session, "board-withdraw")
    post = ContiPost(id="wd-p1", author_id=author.id, title="탈퇴 전 글", worship_date=WORSHIP_DATE, season="easter")
    post.songs.extend([ContiPostSong(order_no=1, title="가"), ContiPostSong(order_no=2, title="나")])
    db_session.add(post)
    db_session.flush()

    # Act
    plan = withdraw_account(db_session, user_id="board-withdraw", protected_church_id=None)

    # Assert
    db_session.expire_all()
    assert plan.delete_team_ids == ()
    assert db_session.get(User, "board-withdraw") is None
    reread = db_session.get(ContiPost, "wd-p1")
    assert reread is not None
    assert reread.author_id is None
    assert reread.author is None
    assert (reread.title, reread.worship_date, reread.season) == ("탈퇴 전 글", WORSHIP_DATE, "easter")
    assert _song_count(db_session, "wd-p1") == 2
