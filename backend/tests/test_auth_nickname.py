"""PUT /auth/nickname: a signed-in account sets or changes its own nickname.

The rule and the conflict answer are the signup's: the same Nickname type, and
the same 409 body when another account holds the name in any letter case.

The rate limit is read off its module (not imported by name), so a missing
constant fails the test that needs it instead of the whole file.
"""

import itertools
import unicodedata
from datetime import date, timedelta
from uuid import uuid4

import pytest

from account_helpers import legacy_signup
from app import rate_limit
from app.models import User
from song_helpers import file_usage

NICKNAME_PATH = "/auth/nickname"
PASSWORD = "Password1"
NICKNAME_TAKEN = {
    "detail": [{"type": "nickname_taken", "loc": ["body", "nickname"], "msg": "이미 사용 중인 닉네임입니다."}]
}
THIS_WEEK = date.today() - timedelta(days=(date.today().weekday() + 1) % 7)

# Each signup gets its own address so the signup budget (5/minute) is never
# what a test runs into.
_signup_ips = (f"198.51.100.{n}" for n in itertools.cycle(range(1, 250)))


def _account(client, email: str, nickname: str | None = None) -> dict:
    """A fresh account with no team: its id and auth header."""
    response = client.post(
        "/auth/signup",
        json={
            "name": email.split("@")[0],
            "email": email,
            "password": PASSWORD,
            "nickname": nickname or "u_" + uuid4().hex[:10],
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["user"]["team_id"] is None
    return {"id": body["user"]["id"], "auth": {"Authorization": f"Bearer {body['tokens']['access_token']}"}}


def _stored(db_session, user_id: str) -> str | None:
    db_session.expire_all()
    return db_session.get(User, user_id).nickname


def _clear_nickname(db_session, user_id: str) -> None:
    db_session.query(User).filter(User.id == user_id).update({"nickname": None})
    db_session.commit()
    db_session.expire_all()


def _put(client, account: dict, body):
    return client.put(NICKNAME_PATH, json=body, headers=account["auth"])


# AC-841
def test_an_account_without_a_nickname_setting_one_should_be_200_and_stored_AC_841(client, db_session):
    # Arrange
    account = _account(client, "nick-null@example.com")
    _clear_nickname(db_session, account["id"])
    assert _stored(db_session, account["id"]) is None

    # Act
    response = _put(client, account, {"nickname": "찬양_인도1"})

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": "찬양_인도1"}
    assert _stored(db_session, account["id"]) == "찬양_인도1"


# AC-842
def test_changing_a_nickname_should_free_the_old_one_for_another_account_AC_842(client, db_session):
    # Arrange
    first = _account(client, "nick-first@example.com", nickname="first_old")
    second = _account(client, "nick-second@example.com")

    # Act
    changed = _put(client, first, {"nickname": "first_new"})
    taken_over = _put(client, second, {"nickname": "first_old"})

    # Assert
    assert changed.status_code == 200, changed.text
    assert changed.json() == {"nickname": "first_new"}
    assert _stored(db_session, first["id"]) == "first_new"
    assert taken_over.status_code == 200, taken_over.text
    assert _stored(db_session, second["id"]) == "first_old"


# AC-843
@pytest.mark.parametrize(
    "nickname",
    ["a", "bad name", "a" * 13, "한글!", ""],
    ids=["one-char", "space", "thirteen-chars", "punctuation", "empty"],
)
def test_a_nickname_against_the_rule_should_be_422_and_change_nothing_AC_843(client, db_session, nickname):
    # Arrange
    account = _account(client, "nick-rule@example.com", nickname="keep_me")

    # Act
    response = _put(client, account, {"nickname": nickname})

    # Assert
    assert response.status_code == 422, response.text
    assert response.json()["detail"][0]["loc"] == ["body", "nickname"]
    assert _stored(db_session, account["id"]) == "keep_me"


# AC-843 — a nickname cannot be cleared: null is not a nickname.
@pytest.mark.parametrize("body", [{"nickname": None}, {}], ids=["null", "missing"])
def test_a_null_or_missing_nickname_should_be_422_and_change_nothing_AC_843(client, db_session, body):
    # Arrange
    account = _account(client, "nick-null-body@example.com", nickname="keep_me")

    # Act
    response = _put(client, account, body)

    # Assert
    assert response.status_code == 422, response.text
    assert _stored(db_session, account["id"]) == "keep_me"


# AC-843 — the boundary: twelve characters is accepted whole.
def test_a_twelve_character_nickname_should_be_accepted_AC_843(client, db_session):
    # Arrange
    account = _account(client, "nick-twelve@example.com")

    # Act
    response = _put(client, account, {"nickname": "abcdefghijkl"})

    # Assert
    assert response.status_code == 200, response.text
    assert _stored(db_session, account["id"]) == "abcdefghijkl"


# AC-843
def test_a_decomposed_korean_nickname_should_be_stored_composed_AC_843(client, db_session):
    # Arrange
    account = _account(client, "nick-nfd@example.com")
    composed = "찬양팀장"
    decomposed = unicodedata.normalize("NFD", composed)
    assert decomposed != composed

    # Act
    response = _put(client, account, {"nickname": decomposed})

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": composed}
    assert _stored(db_session, account["id"]) == composed


# AC-844
def test_a_nickname_another_account_holds_in_any_case_should_be_409_AC_844(client, db_session):
    # Arrange
    _account(client, "nick-holder@example.com", nickname="alpha")
    account = _account(client, "nick-taker@example.com", nickname="mine_now")

    # Act
    response = _put(client, account, {"nickname": "Alpha"})

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == NICKNAME_TAKEN
    assert _stored(db_session, account["id"]) == "mine_now"


# AC-844 — the same value, not just another case of it.
def test_the_exact_nickname_another_account_holds_should_be_409_AC_844(client, db_session):
    # Arrange
    _account(client, "nick-holder2@example.com", nickname="alpha")
    account = _account(client, "nick-taker2@example.com", nickname="mine_now")

    # Act
    response = _put(client, account, {"nickname": "alpha"})

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == NICKNAME_TAKEN
    assert _stored(db_session, account["id"]) == "mine_now"


# AC-845
def test_changing_only_the_case_of_my_own_nickname_should_be_200_AC_845(client, db_session):
    # Arrange
    account = _account(client, "nick-case@example.com", nickname="alpha")

    # Act
    response = _put(client, account, {"nickname": "Alpha"})

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": "Alpha"}
    assert _stored(db_session, account["id"]) == "Alpha"


# AC-845
def test_sending_my_own_nickname_again_should_be_200_AC_845(client, db_session):
    # Arrange
    account = _account(client, "nick-same@example.com", nickname="alpha")

    # Act
    response = _put(client, account, {"nickname": "alpha"})

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": "alpha"}
    assert _stored(db_session, account["id"]) == "alpha"


# AC-846
def test_an_account_with_no_team_should_set_its_nickname_AC_846(client, db_session):
    # Arrange — _account signs up only, so the token carries team_id null.
    account = _account(client, "nick-teamless@example.com")

    # Act
    response = _put(client, account, {"nickname": "팀없는사람"})

    # Assert
    assert response.status_code == 200, response.text
    assert _stored(db_session, account["id"]) == "팀없는사람"


# AC-846 — and an account with a team, too.
def test_a_team_leader_should_set_its_nickname_AC_846(client, db_session):
    # Arrange
    leader = legacy_signup(
        client,
        {
            "name": "leader",
            "email": "nick-leader@example.com",
            "password": PASSWORD,
            "church": "Nickname Church",
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert leader.status_code == 201, leader.text
    headers = {"Authorization": f"Bearer {leader.json()['tokens']['access_token']}"}

    # Act
    response = client.put(NICKNAME_PATH, json={"nickname": "인도자"}, headers=headers)

    # Assert
    assert response.status_code == 200, response.text
    assert _stored(db_session, leader.json()["user"]["id"]) == "인도자"


# AC-847
def test_setting_a_nickname_without_a_token_should_be_401_AC_847(client):
    # Act
    response = client.put(NICKNAME_PATH, json={"nickname": "anonymous"})

    # Assert
    assert response.status_code == 401, response.text


# AC-847
def test_a_body_with_another_field_should_be_422_and_change_nothing_AC_847(client, db_session):
    # Arrange
    account = _account(client, "nick-extra@example.com", nickname="keep_me")

    # Act
    response = _put(client, account, {"nickname": "new_name", "name": "smuggled"})

    # Assert
    assert response.status_code == 422, response.text
    assert _stored(db_session, account["id"]) == "keep_me"


# AC-848
def test_changing_a_nickname_past_the_limit_should_return_429_AC_848(client):
    # Arrange
    limit = rate_limit.NICKNAME_CHANGE_LIMIT
    allowed = int(limit.split("/", 1)[0])
    account = _account(client, "nick-burst@example.com")
    headers = {**account["auth"], "X-Real-IP": "203.0.113.48"}

    # Act
    statuses = [
        client.put(NICKNAME_PATH, json={"nickname": f"burst_{i}"}, headers=headers).status_code
        for i in range(allowed + 1)
    ]

    # Assert
    assert limit == "10/minute"
    assert statuses == [200] * allowed + [429]


# AC-849
def test_a_posts_author_nickname_should_follow_the_authors_current_nickname_AC_849(client):
    # Arrange
    leader = legacy_signup(
        client,
        {
            "name": "author",
            "email": "nick-author@example.com",
            "password": PASSWORD,
            "nickname": "before_name",
            "church": "Nickname Post Church",
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert leader.status_code == 201, leader.text
    headers = {"Authorization": f"Bearer {leader.json()['tokens']['access_token']}"}
    team_id = leader.json()["user"]["team_id"]
    file_usage(client, headers, title="Amazing Grace", week=THIS_WEEK)
    posted = client.post(
        f"/teams/{team_id}/conti-posts",
        json={"title": "주일 콘티", "worship_date": THIS_WEEK.isoformat(), "week_of": THIS_WEEK.isoformat()},
        headers=headers,
    )
    assert posted.status_code == 201, posted.text
    assert posted.json()["author_nickname"] == "before_name"

    # Act
    changed = client.put(NICKNAME_PATH, json={"nickname": "after_name"}, headers=headers)
    read = client.get(f"/conti-posts/{posted.json()['id']}", headers=headers)

    # Assert
    assert changed.status_code == 200, changed.text
    assert read.status_code == 200, read.text
    assert read.json()["author_nickname"] == "after_name"
    assert {key: value for key, value in read.json().items() if key != "author_nickname"} == {
        key: value for key, value in posted.json().items() if key != "author_nickname"
    }
