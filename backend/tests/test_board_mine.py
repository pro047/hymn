"""GET /conti-posts/mine — the caller's own posts.

Every post whose author is the caller, in the board's order, with no period
filter and no paging. A post hidden by reports is left out. Rows are the
board's rows (ContiPostListItem). Posts are inserted straight into the test
database (a post with no songs cannot be made through the API).

The service's function is read off its module (not imported by name), so a
missing one fails the test that needs it instead of the whole file.
"""

import json
from datetime import date, datetime

import pytest

import test_church_isolation as isolation
from app.models import ContiPost
from app.services import board as board_service
from test_board_list import (
    FORBIDDEN_KEYS,
    HIGH_ID,
    LOW_ID,
    POST_NOT_FOUND,
    ROW_KEYS,
    _headers,
    _insert,
    _leader,
    _teamless,
    _walk_keys,
)
from test_leader_only import LEADER_ONLY, MEMBER_ALLOWED

MINE = "/conti-posts/mine"
A_NICKNAME = "mine_a"
B_NICKNAME = "mine_b"
A_EMAIL = "mine-a@example.com"
A_CHURCH = "Mine Church A"


def _account(client, *, email: str, nickname: str, church: str) -> dict:
    account = _leader(client, email=email, nickname=nickname, church=church)
    return {
        "headers": _headers(account),
        "id": account["user"]["id"],
        "church_id": account["user"]["church_id"],
        "team_id": account["user"]["team_id"],
    }


@pytest.fixture()
def a(client):
    return _account(client, email=A_EMAIL, nickname=A_NICKNAME, church=A_CHURCH)


@pytest.fixture()
def b(client):
    return _account(client, email="mine-b@example.com", nickname=B_NICKNAME, church="Mine Church B")


def _hide(db_session, post_id: str) -> None:
    post = db_session.get(ContiPost, post_id)
    post.hidden_at = datetime(2026, 12, 18, 10, 0, 0)
    db_session.commit()
    db_session.expire_all()


def _mine(client, headers, query: str = "") -> dict:
    response = client.get(f"{MINE}?{query}" if query else MINE, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


def _ids(body: dict) -> list[str]:
    return [row["id"] for row in body["posts"]]


# AC-1 — only the caller's posts; another account's and an author-less post stay out.
def test_my_posts_should_list_only_the_callers_posts_AC_1(client, db_session, a, b):
    # Arrange
    a_first = _insert(db_session, worship_date=date(2026, 12, 6), title="a 1", author_id=a["id"])
    a_second = _insert(db_session, worship_date=date(2026, 12, 13), title="a 2", author_id=a["id"])
    b_only = _insert(db_session, worship_date=date(2026, 12, 20), title="b 1", author_id=b["id"])
    _insert(db_session, worship_date=date(2026, 12, 27), title="author gone", author_id=None)

    # Act
    a_body = _mine(client, a["headers"])
    b_body = _mine(client, b["headers"])

    # Assert
    assert _ids(a_body) == [a_second, a_first]
    assert _ids(b_body) == [b_only]


# AC-2 — a post whose author is gone (author_id NULL) is in no one's list.
def test_a_post_whose_author_is_gone_should_be_in_no_ones_list_AC_2(client, db_session, a, b):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 6), title="gone 1", author_id=None)
    _insert(db_session, worship_date=date(2026, 12, 13), title="gone 2", author_id=None)

    # Act
    answers = [_mine(client, account["headers"]) for account in (a, b)]

    # Assert
    assert answers == [{"posts": []}, {"posts": []}]


# AC-3 — an account with no posts gets exactly an empty list, even while others have posts.
def test_an_account_with_no_posts_should_get_exactly_an_empty_list_AC_3(client, db_session, a, b):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 6), author_id=b["id"])

    # Act
    response = client.get(MINE, headers=a["headers"])

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"posts": []}


# AC-3 — an empty database is the same empty list.
def test_my_posts_on_an_empty_board_should_be_an_empty_list_AC_3(client, a):
    # Act
    body = _mine(client, a["headers"])

    # Assert
    assert body == {"posts": []}


# AC-4 — worship date, then created_at, then id, all descending; years mix in one list.
def test_my_posts_should_be_ordered_like_the_board_across_years_AC_4(client, db_session, a):
    # Arrange — inserted in an order that matches none of the keys.
    same_moment = datetime(2026, 4, 1, 8, 0, 0)
    _insert(
        db_session,
        worship_date=date(2026, 4, 5),
        title="tie low id",
        created_at=same_moment,
        post_id=LOW_ID,
        author_id=a["id"],
    )
    _insert(db_session, worship_date=date(2025, 12, 25), title="2025-12", author_id=a["id"])
    _insert(
        db_session,
        worship_date=date(2026, 12, 27),
        title="27 written first",
        created_at=datetime(2026, 12, 20, 9, 0, 0),
        author_id=a["id"],
    )
    _insert(db_session, worship_date=date(2027, 1, 3), title="2027-01", author_id=a["id"])
    _insert(
        db_session,
        worship_date=date(2026, 4, 5),
        title="tie high id",
        created_at=same_moment,
        post_id=HIGH_ID,
        author_id=a["id"],
    )
    _insert(
        db_session,
        worship_date=date(2026, 12, 27),
        title="27 written later",
        created_at=datetime(2026, 12, 21, 9, 0, 0),
        author_id=a["id"],
    )

    # Act
    body = _mine(client, a["headers"])

    # Assert
    assert [row["title"] for row in body["posts"]] == [
        "2027-01",
        "27 written later",
        "27 written first",
        "tie high id",
        "tie low id",
        "2025-12",
    ]
    assert _ids(body)[3:5] == [HIGH_ID, LOW_ID]


# AC-5 — the board's period query means nothing here: the same posts come back.
@pytest.mark.parametrize(
    "query",
    ["year=2026&month=12&season=christmas", "year=2025&month=1", "season=easter", "year=abc&month=13"],
)
def test_a_period_query_should_be_ignored_AC_5(client, db_session, a, query):
    # Arrange
    _insert(db_session, worship_date=date(2025, 12, 25), season="christmas", author_id=a["id"])
    _insert(db_session, worship_date=date(2026, 4, 5), season="easter", author_id=a["id"])
    _insert(db_session, worship_date=date(2026, 12, 6), author_id=a["id"])
    plain = _mine(client, a["headers"])

    # Act
    queried = _mine(client, a["headers"], query)

    # Assert
    assert len(plain["posts"]) == 3
    assert queried == plain


# AC-6 — each row is built from the post: song count, first three in running order, stored values.
def test_each_row_should_carry_the_posts_values_and_first_three_songs_in_order_AC_6(client, db_session, a):
    # Arrange — the five songs go in shuffled; order_no decides.
    no_songs = _insert(
        db_session,
        worship_date=date(2026, 12, 6),
        title="no songs",
        author_id=a["id"],
        created_at=datetime(2026, 12, 1, 9, 30, 0),
    )
    five_songs = _insert(
        db_session,
        worship_date=date(2026, 12, 25),
        title="성탄 감사 예배",
        season="christmas",
        author_id=a["id"],
        created_at=datetime(2026, 12, 18, 9, 0, 0),
        songs=((4, "넷째"), (2, "둘째"), (5, "다섯째"), (1, "첫째"), (3, "셋째")),
    )

    # Act
    body = _mine(client, a["headers"])

    # Assert
    assert body["posts"] == [
        {
            "id": five_songs,
            "title": "성탄 감사 예배",
            "worship_date": "2026-12-25",
            "season": "christmas",
            "author_nickname": A_NICKNAME,
            "song_count": 5,
            "first_song_titles": ["첫째", "둘째", "셋째"],
            "is_mine": True,
            "created_at": "2026-12-18T09:00:00",
        },
        {
            "id": no_songs,
            "title": "no songs",
            "worship_date": "2026-12-06",
            "season": None,
            "author_nickname": A_NICKNAME,
            "song_count": 0,
            "first_song_titles": [],
            "is_mine": True,
            "created_at": "2026-12-01T09:30:00",
        },
    ]


# AC-7 — every row is mine, and the same post reads the same in the board's month list.
def test_my_rows_should_be_mine_and_equal_the_boards_rows_for_the_same_posts_AC_7(client, db_session, a, b):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 6), author_id=a["id"], songs=((1, "x"), (2, "y")))
    _insert(db_session, worship_date=date(2026, 12, 13), season="christmas", author_id=a["id"])
    _insert(db_session, worship_date=date(2026, 12, 20), author_id=b["id"])

    # Act
    mine = _mine(client, a["headers"])
    board = client.get("/conti-posts?year=2026&month=12", headers=a["headers"])

    # Assert
    assert board.status_code == 200, board.text
    assert len(mine["posts"]) == 2
    assert [row["is_mine"] for row in mine["posts"]] == [True, True]
    board_rows = {row["id"]: row for row in board.json()["posts"]}
    assert len(board_rows) == 3
    for row in mine["posts"]:
        assert board_rows[row["id"]] == row


# AC-8
@pytest.mark.parametrize(
    "headers",
    [{}, {"Authorization": "Bearer not-a-token"}],
    ids=["no-token", "bad-token"],
)
def test_my_posts_without_a_valid_token_should_be_401_AC_8(client, headers):
    # Act
    response = client.get(MINE, headers=headers)

    # Assert
    assert response.status_code == 401, response.text


# AC-9 — exactly these keys, and nothing that leads back to a church, a team or the author's id.
def test_the_answer_should_have_exactly_these_keys_and_nothing_that_leads_back_to_a_church_AC_9(
    client, db_session, a
):
    # Arrange
    _insert(db_session, worship_date=date(2026, 12, 6), title="one", author_id=a["id"], songs=((1, "x"),))
    _insert(db_session, worship_date=date(2026, 12, 13), title="two", author_id=a["id"])
    revealing = [a["church_id"], a["team_id"], A_CHURCH, a["id"], A_EMAIL]
    assert all(revealing)

    # Act
    response = client.get(MINE, headers=a["headers"])

    # Assert
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body) == {"posts"}
    assert len(body["posts"]) == 2
    assert all(set(row) == ROW_KEYS for row in body["posts"])
    assert _walk_keys(body) & FORBIDDEN_KEYS == set()
    raw = response.text + json.dumps(body, ensure_ascii=False)
    assert [value for value in revealing if value in raw] == []


# AC-10 — an account with no team lists its own posts too.
def test_an_account_with_no_team_should_list_its_own_posts_AC_10(client, db_session):
    # Arrange
    teamless = _teamless(client, email="mine-teamless@example.com")
    nickname = teamless["user"]["nickname"]
    post_id = _insert(db_session, worship_date=date(2026, 12, 6), title="teamless", author_id=teamless["user"]["id"])

    # Act
    body = _mine(client, _headers(teamless))

    # Assert
    assert _ids(body) == [post_id]
    assert body["posts"][0]["author_nickname"] == nickname
    assert body["posts"][0]["is_mine"] is True


# AC-11 — a post hidden by reports leaves my list and my count (decision 1 = yes).
def test_a_post_hidden_by_reports_should_leave_my_list_and_count_AC_11(client, db_session, a):
    # Arrange
    shown = _insert(db_session, worship_date=date(2026, 12, 6), title="shown", author_id=a["id"])
    hidden = _insert(db_session, worship_date=date(2026, 12, 13), title="hidden", author_id=a["id"])
    _hide(db_session, hidden)

    # Act
    body = _mine(client, a["headers"])

    # Assert
    assert set(body) == {"posts"}
    assert _ids(body) == [shown]
    assert len(body["posts"]) == 1
    assert all(set(row) == ROW_KEYS for row in body["posts"])


# AC-11 — every post of mine hidden: the list is empty.
def test_when_all_my_posts_are_hidden_the_list_should_be_empty_AC_11(client, db_session, a):
    # Arrange
    _hide(db_session, _insert(db_session, worship_date=date(2026, 12, 6), author_id=a["id"]))

    # Act
    body = _mine(client, a["headers"])

    # Assert
    assert body == {"posts": []}


# AC-12 — the detail route still answers beside the new route.
def test_the_detail_should_still_answer_after_the_mine_route_is_added_AC_12(client, db_session, a):
    # Arrange
    post_id = _insert(db_session, worship_date=date(2026, 12, 6), title="detail", author_id=a["id"])
    mine = _mine(client, a["headers"])

    # Act
    detail = client.get(f"/conti-posts/{post_id}", headers=a["headers"])
    not_an_id = client.get("/conti-posts/not-a-uuid", headers=a["headers"])

    # Assert
    assert _ids(mine) == [post_id]
    assert detail.status_code == 200, detail.text
    assert detail.json()["id"] == post_id
    assert detail.json()["title"] == "detail"
    assert not_an_id.status_code == 404, not_an_id.text
    assert not_an_id.json() == POST_NOT_FOUND


# AC-13 — served, classified as signed-in only, and neither leader-only nor member-allowed.
def test_the_mine_route_should_be_served_and_classified_as_signed_in_only_AC_13():
    # Arrange
    route = ("GET", MINE)

    # Assert
    assert route in isolation._served_routes()
    assert route in isolation.NON_DATA_ROUTES
    assert route not in LEADER_ONLY
    assert route not in MEMBER_ALLOWED


# AC-14 — the service answers what the route answers: same ids, same order.
def test_the_service_should_return_the_same_posts_in_the_same_order_as_the_route_AC_14(
    client, db_session, a, b
):
    # Arrange
    _insert(db_session, worship_date=date(2025, 12, 25), author_id=a["id"])
    _insert(db_session, worship_date=date(2026, 12, 6), author_id=a["id"], songs=((1, "x"),))
    _insert(db_session, worship_date=date(2026, 12, 13), author_id=b["id"])
    _hide(db_session, _insert(db_session, worship_date=date(2026, 12, 20), author_id=a["id"]))
    http_ids = _ids(_mine(client, a["headers"]))

    # Act
    result = board_service.list_my_conti_posts(db_session, author_id=a["id"])

    # Assert
    assert len(http_ids) == 2
    assert [post.id for post in result.posts] == http_ids
    assert [post.is_mine for post in result.posts] == [True, True]
    assert result.model_dump(mode="json") == _mine(client, a["headers"])
