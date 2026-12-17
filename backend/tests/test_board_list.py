"""GET /conti-posts?year=&month=&season= — the board's month list.

One answer carries the month's rows, the month's count per season, the months
of that year that have posts, the board's total and the years that have posts.
Posts are mostly inserted straight into the test database (a post with no songs
cannot be made through the API); at least one per test that needs it is posted
through POST /teams/{team_id}/conti-posts.

The service's helpers are read off their module (not imported by name), so a
missing one fails the test that needs it instead of the whole file.
"""

import itertools
import json
from datetime import date, datetime, timedelta
from uuid import uuid4

import pytest

from account_helpers import legacy_signup
from app.models import ContiPost, ContiPostSong, User
from app.services import board as board_service
from song_helpers import file_usage

THIS_WEEK = date.today() - timedelta(days=(date.today().weekday() + 1) % 7)
POSTED_WORSHIP_DATE = "2026-12-27"

PASSWORD = "Password1"
LEADER_NICKNAME = "list_lead"
OTHER_NICKNAME = "list_other"
LEADER_EMAIL = "list-leader@example.com"
CHURCH_NAME = "List Church A"
POSTED_SONGS = ("Amazing Grace", "Blessed Assurance", "Come Thou Fount", "Draw Me Close")

TOP_KEYS = {"posts", "season_counts", "months_with_posts", "total", "years_with_posts"}
ROW_KEYS = {
    "id",
    "title",
    "worship_date",
    "season",
    "author_nickname",
    "song_count",
    "first_song_titles",
    "is_mine",
    "created_at",
}
COUNT_KEYS = {"all", "easter", "wheat_harvest", "thanksgiving", "christmas"}
FORBIDDEN_KEYS = {
    "church_id",
    "team_id",
    "church",
    "church_name",
    "team_name",
    "file_url",
    "file_uri",
    "url",
    "s3_key",
    "author_id",
    "email",
    "songs",
}
ZERO_COUNTS = {"all": 0, "easter": 0, "wheat_harvest": 0, "thanksgiving": 0, "christmas": 0}
POST_NOT_FOUND = {"detail": "게시글을 찾을 수 없습니다."}

LOW_ID = "00000000-0000-4000-8000-000000000000"
HIGH_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff"

# Each signup gets its own address so the signup budget is never what a test runs into.
_signup_ips = (f"198.51.100.{n}" for n in itertools.cycle(range(1, 250)))


def _headers(account: dict) -> dict:
    return {"Authorization": f"Bearer {account['tokens']['access_token']}"}


def _leader(client, *, email: str, nickname: str, church: str) -> dict:
    response = legacy_signup(
        client,
        {
            "name": email.split("@")[0],
            "email": email,
            "password": PASSWORD,
            "nickname": nickname,
            "church": church,
            "church_address": "Seoul",
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _member(client, *, email: str, join_code: str) -> dict:
    response = legacy_signup(
        client,
        {"name": "member", "email": email, "password": PASSWORD, "agreed_terms": True, "join_code": join_code},
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert response.status_code == 201, response.text
    assert response.json()["user"]["role"] == "member"
    return response.json()


def _teamless(client, *, email: str) -> dict:
    response = client.post(
        "/auth/signup",
        json={
            "name": email.split("@")[0],
            "email": email,
            "password": PASSWORD,
            "nickname": "u_" + uuid4().hex[:10],
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert response.status_code == 201, response.text
    assert response.json()["user"]["team_id"] is None
    return response.json()


def _insert(
    db_session,
    *,
    worship_date: date,
    title: str | None = None,
    season: str | None = None,
    author_id: str | None = None,
    created_at: datetime | None = None,
    songs: tuple[tuple[int, str], ...] = (),
    post_id: str | None = None,
) -> str:
    """A post written straight into the test database; songs are (order_no, title)
    and are added in the order given."""
    post = ContiPost(
        id=post_id or str(uuid4()),
        author_id=author_id,
        title=title or f"post {worship_date.isoformat()}",
        worship_date=worship_date,
        season=season,
        created_at=created_at or datetime(2026, 1, 1, 9, 0, 0),
    )
    db_session.add(post)
    db_session.flush()
    for order_no, song_title in songs:
        db_session.add(ContiPostSong(post_id=post.id, order_no=order_no, title=song_title))
    db_session.commit()
    db_session.expire_all()
    return post.id


def _list(client, headers, query: str):
    return client.get(f"/conti-posts?{query}", headers=headers)


def _ok(client, headers, query: str) -> dict:
    response = _list(client, headers, query)
    assert response.status_code == 200, response.text
    return response.json()


def _titles(body: dict) -> list[str]:
    return [row["title"] for row in body["posts"]]


def _walk_keys(value) -> set[str]:
    """Every dict key at any depth of a decoded JSON value."""
    if isinstance(value, dict):
        return set(value) | {key for child in value.values() for key in _walk_keys(child)}
    if isinstance(value, list):
        return {key for child in value for key in _walk_keys(child)}
    return set()


class Board:
    """Church A's leader, who has a nickname and four songs on this Sunday."""

    def __init__(self, client, db_session):
        self.client = client
        self.db_session = db_session
        account = _leader(client, email=LEADER_EMAIL, nickname=LEADER_NICKNAME, church=CHURCH_NAME)
        self.account = account
        self.leader = _headers(account)
        self.leader_id = account["user"]["id"]
        self.church_id = account["user"]["church_id"]
        self.team_id = account["user"]["team_id"]
        self.join_code = account["church"]["code"]
        for title in POSTED_SONGS:
            file_usage(client, self.leader, title=title, week=THIS_WEEK)

    def post_week(self, **overrides) -> dict:
        body = {
            "title": "API로 올린 콘티",
            "worship_date": POSTED_WORSHIP_DATE,
            "season": "christmas",
            "week_of": THIS_WEEK.isoformat(),
        }
        body.update(overrides)
        response = self.client.post(f"/teams/{self.team_id}/conti-posts", json=body, headers=self.leader)
        assert response.status_code == 201, response.text
        return response.json()

    def other_author_id(self) -> str:
        """A second account, signed up, with its own nickname."""
        other = _leader(
            self.client, email="list-other@example.com", nickname=OTHER_NICKNAME, church="List Church B"
        )
        return other["user"]["id"]


@pytest.fixture()
def board(client, db_session):
    return Board(client, db_session)


@pytest.fixture()
def reader(client):
    """A signed-in account with no team — the plainest reader of the board."""
    return _headers(_teamless(client, email="list-reader@example.com"))


# ---------------------------------------------------------------------------
# Pure helpers (services/board.py)
# ---------------------------------------------------------------------------


# AC-1 — the month is [first day, first day of the next month); December rolls into January.
@pytest.mark.parametrize(
    ("year", "month", "expected"),
    [
        (2026, 12, (date(2026, 12, 1), date(2027, 1, 1))),
        (2028, 2, (date(2028, 2, 1), date(2028, 3, 1))),
        (2026, 11, (date(2026, 11, 1), date(2026, 12, 1))),
        (1, 1, (date(1, 1, 1), date(1, 2, 1))),
        (9998, 12, (date(9998, 12, 1), date(9999, 1, 1))),
    ],
)
def test_month_range_should_span_the_month_up_to_the_next_months_first_day_AC_1(year, month, expected):
    # Act
    result = board_service.month_range(year, month)

    # Assert
    assert result == expected


# AC-6 — GROUP BY gives no row for a season with no posts; the counts fill it with 0.
def test_season_counts_should_fill_missing_seasons_with_zero_and_count_no_season_in_all_AC_6():
    # Act
    counts = board_service.season_counts([(None, 1), ("christmas", 2), ("thanksgiving", 1)])

    # Assert
    assert counts.model_dump() == {"all": 4, "easter": 0, "wheat_harvest": 0, "thanksgiving": 1, "christmas": 2}


# AC-6 — no rows at all is five zeros.
def test_season_counts_of_no_rows_should_be_all_zero_AC_6():
    # Act
    counts = board_service.season_counts([])

    # Assert
    assert counts.model_dump() == ZERO_COUNTS


# AC-4 · AC-5 — one row built from a post object, without the database.
def test_a_list_item_should_count_songs_keep_the_first_three_and_know_its_author_AC_4_AC_5():
    # Arrange
    author = User(id="author-1", nickname="새벽찬양")
    post = ContiPost(
        id="post-1",
        author_id="author-1",
        author=author,
        title="성탄 감사 예배",
        worship_date=date(2026, 12, 25),
        season="christmas",
        created_at=datetime(2026, 12, 20, 9, 0, 0),
        songs=[ContiPostSong(order_no=n, title=f"song {n}") for n in range(1, 7)],
    )

    # Act
    mine = board_service.conti_post_list_item(post, "author-1")
    theirs = board_service.conti_post_list_item(post, "someone-else")

    # Assert
    assert mine.model_dump() == {
        "id": "post-1",
        "title": "성탄 감사 예배",
        "worship_date": date(2026, 12, 25),
        "season": "christmas",
        "author_nickname": "새벽찬양",
        "song_count": 6,
        "first_song_titles": ["song 1", "song 2", "song 3"],
        "is_mine": True,
        "created_at": datetime(2026, 12, 20, 9, 0, 0),
    }
    assert theirs.is_mine is False


# AC-5 — a post whose author is gone is no one's, not even a viewer with no id match.
def test_a_list_item_whose_author_is_gone_should_be_nobodys_and_have_no_nickname_AC_5():
    # Arrange
    post = ContiPost(
        id="post-2",
        author_id=None,
        author=None,
        title="고아 글",
        worship_date=date(2026, 12, 6),
        season=None,
        created_at=datetime(2026, 12, 1, 9, 0, 0),
        songs=[],
    )

    # Act
    item = board_service.conti_post_list_item(post, "anyone")

    # Assert
    assert item.is_mine is False
    assert item.author_nickname is None
    assert item.song_count == 0
    assert item.first_song_titles == []
    assert item.season is None


# ---------------------------------------------------------------------------
# GET /conti-posts
# ---------------------------------------------------------------------------


# AC-1
def test_a_month_should_list_only_posts_whose_worship_date_falls_inside_it_AC_1(client, db_session, reader):
    # Arrange
    _insert(db_session, worship_date=date(2026, 11, 30), title="11-30")
    _insert(db_session, worship_date=date(2026, 12, 1), title="12-01")
    _insert(db_session, worship_date=date(2026, 12, 31), title="12-31")
    _insert(db_session, worship_date=date(2027, 1, 1), title="01-01")
    # Written in November, worshipped in December: the worship date decides.
    _insert(
        db_session,
        worship_date=date(2026, 12, 15),
        title="written in Nov",
        created_at=datetime(2026, 11, 20, 9, 0, 0),
    )

    # Act
    december = _ok(client, reader, "year=2026&month=12")
    january = _ok(client, reader, "year=2027&month=1")
    november = _ok(client, reader, "year=2026&month=11")

    # Assert
    assert _titles(december) == ["12-31", "written in Nov", "12-01"]
    assert _titles(january) == ["01-01"]
    assert _titles(november) == ["11-30"]


# AC-1 — a month with no posts answers an empty list, not an error.
def test_a_month_with_no_posts_should_answer_an_empty_list_AC_1(client, db_session, reader):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 25))

    # Act
    body = _ok(client, reader, "year=2026&month=6")

    # Assert
    assert body["posts"] == []


# AC-2
def test_a_season_filter_should_keep_only_that_seasons_posts_of_the_month_AC_2(client, db_session, reader):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 25), title="christmas 1", season="christmas")
    _insert(db_session, worship_date=date(2026, 12, 24), title="christmas 2", season="christmas")
    _insert(db_session, worship_date=date(2026, 12, 6), title="thanksgiving", season="thanksgiving")
    _insert(db_session, worship_date=date(2026, 12, 13), title="no season")
    _insert(db_session, worship_date=date(2025, 12, 25), title="last year's christmas", season="christmas")
    _insert(db_session, worship_date=date(2027, 1, 3), title="next month's christmas", season="christmas")

    # Act
    christmas = _ok(client, reader, "year=2026&month=12&season=christmas")
    everything = _ok(client, reader, "year=2026&month=12")
    easter = _ok(client, reader, "year=2026&month=12&season=easter")

    # Assert
    assert _titles(christmas) == ["christmas 1", "christmas 2"]
    assert _titles(everything) == ["christmas 1", "christmas 2", "no season", "thanksgiving"]
    assert [row["season"] for row in everything["posts"]] == ["christmas", "christmas", None, "thanksgiving"]
    assert easter["posts"] == []


# AC-3
def test_posts_should_be_ordered_by_worship_date_then_created_at_then_id_all_descending_AC_3(
    client, db_session, reader
):
    # Arrange — inserted in an order that matches none of the keys.
    same_moment = datetime(2026, 12, 1, 8, 0, 0)
    _insert(db_session, worship_date=date(2026, 12, 10), title="tie low id", created_at=same_moment, post_id=LOW_ID)
    _insert(
        db_session,
        worship_date=date(2026, 12, 25),
        title="25 written first",
        created_at=datetime(2026, 12, 20, 9, 0, 0),
    )
    _insert(
        db_session,
        worship_date=date(2026, 12, 31),
        title="31 written early",
        created_at=datetime(2026, 12, 1, 7, 0, 0),
    )
    _insert(db_session, worship_date=date(2026, 12, 10), title="tie high id", created_at=same_moment, post_id=HIGH_ID)
    _insert(
        db_session,
        worship_date=date(2026, 12, 25),
        title="25 written later",
        created_at=datetime(2026, 12, 21, 9, 0, 0),
    )

    # Act
    body = _ok(client, reader, "year=2026&month=12")

    # Assert
    assert _titles(body) == ["31 written early", "25 written later", "25 written first", "tie high id", "tie low id"]
    assert [row["id"] for row in body["posts"]][-2:] == [HIGH_ID, LOW_ID]


# AC-4
def test_each_row_should_carry_its_song_count_and_first_three_titles_in_running_order_AC_4(
    client, db_session, reader
):
    # Arrange — the five songs go in shuffled; order_no decides.
    _insert(db_session, worship_date=date(2026, 12, 6), title="no songs")
    _insert(db_session, worship_date=date(2026, 12, 13), title="two songs", songs=((2, "둘째"), (1, "첫째")))
    _insert(
        db_session,
        worship_date=date(2026, 12, 20),
        title="five songs",
        songs=((4, "넷째"), (2, "둘째"), (5, "다섯째"), (1, "첫째"), (3, "셋째")),
    )

    # Act
    body = _ok(client, reader, "year=2026&month=12")

    # Assert
    rows = {row["title"]: (row["song_count"], row["first_song_titles"]) for row in body["posts"]}
    assert rows == {
        "no songs": (0, []),
        "two songs": (2, ["첫째", "둘째"]),
        "five songs": (5, ["첫째", "둘째", "셋째"]),
    }


# AC-4 — a post made through the API lists what its detail shows, cut to three.
def test_a_posted_weeks_row_should_match_the_first_three_songs_of_its_detail_AC_4(board, reader):
    # Arrange
    posted = board.post_week()
    detail = board.client.get(f"/conti-posts/{posted['id']}", headers=reader)
    assert detail.status_code == 200, detail.text
    songs = detail.json()["songs"]
    assert len(songs) == 4

    # Act
    body = _ok(board.client, reader, "year=2026&month=12")

    # Assert
    assert len(body["posts"]) == 1
    row = body["posts"][0]
    assert row["id"] == posted["id"]
    assert row["song_count"] == 4
    assert row["first_song_titles"] == [song["title"] for song in songs[:3]]
    assert row["first_song_titles"] == list(POSTED_SONGS[:3])
    assert row["worship_date"] == POSTED_WORSHIP_DATE
    assert row["season"] == "christmas"
    assert row["title"] == "API로 올린 콘티"
    assert row["author_nickname"] == LEADER_NICKNAME
    assert row["created_at"] == posted["created_at"]


# AC-5
def test_is_mine_should_be_true_only_on_the_viewers_own_posts_AC_5(board, db_session):
    # Arrange
    other_id = board.other_author_id()
    _insert(db_session, worship_date=date(2026, 12, 6), title="mine", author_id=board.leader_id)
    _insert(db_session, worship_date=date(2026, 12, 13), title="theirs", author_id=other_id)
    _insert(db_session, worship_date=date(2026, 12, 20), title="author gone", author_id=None)

    # Act
    body = _ok(board.client, board.leader, "year=2026&month=12")

    # Assert
    rows = {row["title"]: (row["is_mine"], row["author_nickname"]) for row in body["posts"]}
    assert rows == {
        "mine": (True, LEADER_NICKNAME),
        "theirs": (False, OTHER_NICKNAME),
        "author gone": (False, None),
    }


# AC-6
def test_season_counts_should_describe_the_whole_month_whatever_the_filter_AC_6(client, db_session, reader):
    # Arrange — the AC-2 month, plus christmas in another month that must not count.
    _insert(db_session, worship_date=date(2026, 12, 25), season="christmas")
    _insert(db_session, worship_date=date(2026, 12, 24), season="christmas")
    _insert(db_session, worship_date=date(2026, 12, 6), season="thanksgiving")
    _insert(db_session, worship_date=date(2026, 12, 13))
    _insert(db_session, worship_date=date(2025, 12, 25), season="christmas")
    _insert(db_session, worship_date=date(2027, 1, 3), season="easter")
    expected = {"all": 4, "easter": 0, "wheat_harvest": 0, "thanksgiving": 1, "christmas": 2}

    # Act
    answers = [
        _ok(client, reader, query)
        for query in ("year=2026&month=12", "year=2026&month=12&season=christmas", "year=2026&month=12&season=easter")
    ]

    # Assert
    assert [answer["season_counts"] for answer in answers] == [expected, expected, expected]
    assert [len(answer["posts"]) for answer in answers] == [4, 2, 0]


# AC-6 — a month with no posts has five zero counts.
def test_season_counts_of_an_empty_month_should_be_all_zero_AC_6(client, db_session, reader):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 25), season="christmas")

    # Act
    body = _ok(client, reader, "year=2026&month=6")

    # Assert
    assert body["season_counts"] == ZERO_COUNTS


# AC-7
@pytest.mark.parametrize(
    "query",
    [
        "year=2026&month=1",
        "year=2026&month=4",
        "year=2026&month=6",
        "year=2026&month=12",
        "year=2026&month=4&season=easter",
    ],
)
def test_months_with_posts_should_list_that_years_months_once_each_in_order_AC_7(client, db_session, reader, query):
    # Arrange — two posts in December must still name December once.
    _insert(db_session, worship_date=date(2026, 12, 25), season="christmas")
    _insert(db_session, worship_date=date(2026, 12, 6))
    _insert(db_session, worship_date=date(2026, 4, 5), season="easter")
    _insert(db_session, worship_date=date(2025, 12, 25), season="christmas")
    _insert(db_session, worship_date=date(2027, 1, 3))

    # Act
    body = _ok(client, reader, query)

    # Assert
    assert body["months_with_posts"] == [4, 12]


# AC-7 — a year with no posts names no month.
def test_months_with_posts_of_an_empty_year_should_be_empty_AC_7(client, db_session, reader):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 25))
    _insert(db_session, worship_date=date(2025, 12, 31))

    # Act
    body = _ok(client, reader, "year=2024&month=12")

    # Assert
    assert body["months_with_posts"] == []


# AC-8
@pytest.mark.parametrize(
    "query",
    [
        "",
        "year=2026",
        "month=12",
        "year=2026&month=0",
        "year=2026&month=13",
        "year=2026&month=abc",
        "year=0&month=12",
        "year=9999&month=12",
        "year=2026&month=12&season=Easter",
        "year=2026&month=12&season=advent",
        "year=2026&month=12&season=",
    ],
    ids=[
        "neither",
        "year-only",
        "month-only",
        "month-0",
        "month-13",
        "month-abc",
        "year-0",
        "year-9999",
        "season-Easter",
        "season-advent",
        "season-empty",
    ],
)
def test_a_bad_query_should_be_422_AC_8(client, reader, query):
    # Act
    response = client.get(f"/conti-posts?{query}" if query else "/conti-posts", headers=reader)

    # Assert
    assert response.status_code == 422, response.text


# AC-8 — the edges of the year range are served.
@pytest.mark.parametrize("year", [1, 9998])
def test_the_first_and_last_allowed_year_should_be_served_AC_8(client, reader, year):
    # Act
    body = _ok(client, reader, f"year={year}&month=12")

    # Assert
    assert body["posts"] == []
    assert body["season_counts"] == ZERO_COUNTS
    assert body["months_with_posts"] == []


# AC-9
@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Bearer not-a-token"}],
    ids=["no-token", "bad-token"],
)
def test_listing_without_a_valid_token_should_be_401_AC_9(client, headers):
    # Act
    response = client.get("/conti-posts?year=2026&month=12", headers=headers)

    # Assert
    assert response.status_code == 401, response.text


# AC-10
def test_the_answer_should_have_exactly_these_keys_and_nothing_that_leads_back_to_a_church_AC_10(
    board, db_session, reader
):
    # Arrange
    posted = board.post_week()
    _insert(db_session, worship_date=date(2026, 12, 6), title="inserted", author_id=board.leader_id, songs=((1, "x"),))
    revealing = [board.church_id, board.team_id, CHURCH_NAME, board.leader_id, LEADER_EMAIL]
    assert all(revealing)

    # Act
    response = _list(board.client, reader, "year=2026&month=12&season=christmas")
    unfiltered = _list(board.client, board.leader, "year=2026&month=12")

    # Assert
    for answer in (response, unfiltered):
        assert answer.status_code == 200, answer.text
        body = answer.json()
        assert set(body) == TOP_KEYS
        assert body["posts"]
        assert all(set(row) == ROW_KEYS for row in body["posts"])
        assert set(body["season_counts"]) == COUNT_KEYS
        assert _walk_keys(body) & FORBIDDEN_KEYS == set()
        raw = answer.text + json.dumps(body, ensure_ascii=False)
        leaked = [value for value in revealing if value in raw]
        assert leaked == []
    assert [row["id"] for row in response.json()["posts"]] == [posted["id"]]


# AC-11
def test_every_kind_of_signed_in_account_should_see_the_same_posts_AC_11(board, db_session):
    # Arrange
    posted = board.post_week()
    _insert(db_session, worship_date=date(2026, 12, 6), title="author gone")
    teamless = _headers(_teamless(board.client, email="list-teamless@example.com"))
    outsider = _headers(
        _leader(board.client, email="list-outsider@example.com", nickname="list_out", church="List Church C")
    )
    member = _headers(_member(board.client, email="list-member@example.com", join_code=board.join_code))
    readers = {
        "author": board.leader,
        "account with no team": teamless,
        "leader of another church": outsider,
        "member of the posting team": member,
    }

    # Act
    answers = {name: _ok(board.client, headers, "year=2026&month=12") for name, headers in readers.items()}

    # Assert
    def without_is_mine(body: dict) -> list[dict]:
        return [{key: value for key, value in row.items() if key != "is_mine"} for row in body["posts"]]

    reference = without_is_mine(answers["author"])
    assert [row["title"] for row in reference] == ["API로 올린 콘티", "author gone"]
    for name, body in answers.items():
        assert without_is_mine(body) == reference, name
        mine = {row["id"]: row["is_mine"] for row in body["posts"]}
        if name == "author":
            assert mine[posted["id"]] is True, name
        else:
            assert mine[posted["id"]] is False, name
        assert [value for post_id, value in mine.items() if post_id != posted["id"]] == [False], name


# AC-13 — the detail route still answers under the new list route.
def test_the_detail_should_still_answer_after_the_list_route_is_added_AC_13(board, reader):
    # Arrange
    posted = board.post_week()

    # Act
    detail = board.client.get(f"/conti-posts/{posted['id']}", headers=reader)
    not_an_id = board.client.get("/conti-posts/not-a-uuid", headers=reader)
    listed = board.client.get("/conti-posts?year=2026&month=12", headers=reader)

    # Assert
    assert detail.status_code == 200, detail.text
    # AC-40 — the reader is not the author: only is_mine differs from the posting answer.
    assert detail.json() == {**posted, "is_mine": False}
    assert not_an_id.status_code == 404, not_an_id.text
    assert not_an_id.json() == POST_NOT_FOUND
    assert listed.status_code == 200, listed.text
    assert [row["id"] for row in listed.json()["posts"]] == [posted["id"]]


# AC-14
def test_total_and_years_should_describe_the_whole_board_whatever_the_query_AC_14(client, db_session, reader):
    # Arrange
    _insert(db_session, worship_date=date(2025, 12, 25), season="christmas")
    _insert(db_session, worship_date=date(2026, 4, 5), season="easter")
    _insert(db_session, worship_date=date(2026, 12, 6))
    _insert(db_session, worship_date=date(2028, 1, 2))

    # Act
    answers = [
        _ok(client, reader, query)
        for query in ("year=2026&month=12&season=christmas", "year=2024&month=6", "year=2028&month=1&season=easter")
    ]

    # Assert
    assert [answer["total"] for answer in answers] == [4, 4, 4]
    assert [answer["years_with_posts"] for answer in answers] == [[2025, 2026, 2028]] * 3
    assert answers[0]["posts"] == []


# AC-14 — two posts in the same year name that year once.
def test_years_with_posts_should_name_each_year_once_AC_14(client, db_session, reader):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 6))
    _insert(db_session, worship_date=date(2026, 1, 4))
    _insert(db_session, worship_date=date(2026, 12, 25))

    # Act
    body = _ok(client, reader, "year=2026&month=12")

    # Assert
    assert body["total"] == 3
    assert body["years_with_posts"] == [2026]


# AC-14 — an empty board.
def test_an_empty_board_should_have_no_total_and_no_years_AC_14(client, reader):
    # Act
    body = _ok(client, reader, "year=2026&month=12")

    # Assert
    assert body == {
        "posts": [],
        "season_counts": ZERO_COUNTS,
        "months_with_posts": [],
        "total": 0,
        "years_with_posts": [],
    }
