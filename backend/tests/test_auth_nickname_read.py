"""GET /auth/nickname: a signed-in account reads its own nickname.

The answer is the person's, not a team's: no team lookup, so it works for an
account with no team and for one in two teams alike, where /auth/me does not.
"""

import itertools
import unicodedata
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import text

from account_helpers import legacy_signup
from app.models import Membership, Team, User

NICKNAME_PATH = "/auth/nickname"
PASSWORD = "Password1"
NEW_PASSWORD = "Password2"
TEAM_CHOICE_BODY = {"detail": "팀을 골라야 합니다."}

# Each signup gets its own address so the signup budget (5/minute) is never
# what a test runs into.
_signup_ips = (f"198.51.100.{n}" for n in itertools.cycle(range(1, 250)))


def _account(client, email: str, nickname: str | None = None) -> dict:
    """A fresh account with no team: its id, nickname and auth header."""
    chosen = nickname or "u_" + uuid4().hex[:10]
    response = client.post(
        "/auth/signup",
        json={
            "name": email.split("@")[0],
            "email": email,
            "password": PASSWORD,
            "nickname": chosen,
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["user"]["team_id"] is None
    return {
        "id": body["user"]["id"],
        "nickname": chosen,
        "auth": {"Authorization": f"Bearer {body['tokens']['access_token']}"},
    }


def _leader(client, email: str, nickname: str) -> dict:
    """A leader of a fresh church's default team."""
    response = legacy_signup(
        client,
        {
            "name": "leader",
            "email": email,
            "password": PASSWORD,
            "nickname": nickname,
            "church": f"Nickname Read Church {uuid4().hex[:6]}",
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    return {
        "id": body["user"]["id"],
        "church_id": body["user"]["church_id"],
        "auth": {"Authorization": f"Bearer {body['tokens']['access_token']}"},
    }


def _clear_nickname(db_session, user_id: str) -> None:
    db_session.query(User).filter(User.id == user_id).update({"nickname": None})
    db_session.commit()
    db_session.expire_all()


def _add_second_team_membership(db_session, user_id: str, church_id: str) -> None:
    """A second team in the same church, and a member's seat in it a minute after the first."""
    team = Team(id=str(uuid4()), church_id=church_id, name="2부 찬양팀", is_default=False)
    db_session.add(team)
    db_session.commit()
    first = db_session.execute(
        text("SELECT min(created_at) FROM memberships WHERE user_id = :u"), {"u": user_id}
    ).scalar_one()
    db_session.add(
        Membership(
            id=str(uuid4()),
            user_id=user_id,
            team_id=team.id,
            role="member",
            created_at=first + timedelta(minutes=1),
        )
    )
    db_session.commit()
    db_session.expire_all()


def _get(client, headers: dict | None = None):
    return client.get(NICKNAME_PATH, headers=headers or {})


# AC-1
def test_an_account_with_a_null_nickname_reading_it_should_get_200_and_null_AC_1(client, db_session):
    # Arrange
    account = _account(client, "read-null@example.com")
    _clear_nickname(db_session, account["id"])

    # Act
    response = _get(client, account["auth"])

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": None}


# AC-2
def test_an_account_with_no_team_reading_its_nickname_should_get_only_that_value_AC_2(client):
    # Arrange
    account = _account(client, "read-teamless@example.com", nickname="새벽찬양")

    # Act
    response = _get(client, account["auth"])

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": "새벽찬양"}
    assert set(response.json().keys()) == {"nickname"}


# AC-2 — another account's nickname is not what comes back.
def test_two_accounts_reading_should_each_get_their_own_nickname_AC_2(client):
    # Arrange
    first = _account(client, "read-first@example.com", nickname="first_one")
    second = _account(client, "read-second@example.com", nickname="second_one")

    # Act
    first_read = _get(client, first["auth"])
    second_read = _get(client, second["auth"])

    # Assert
    assert first_read.json() == {"nickname": "first_one"}
    assert second_read.json() == {"nickname": "second_one"}


# AC-3
def test_a_one_team_leader_reading_its_nickname_should_get_200_and_its_value_AC_3(client):
    # Arrange
    leader = _leader(client, "read-leader@example.com", nickname="인도자_1")

    # Act
    response = _get(client, leader["auth"])

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": "인도자_1"}


# AC-3 — a leader whose nickname is NULL reads null, not an error.
def test_a_one_team_leader_with_a_null_nickname_should_get_200_and_null_AC_3(client, db_session):
    # Arrange
    leader = _leader(client, "read-leader-null@example.com", nickname="to_clear")
    _clear_nickname(db_session, leader["id"])

    # Act
    response = _get(client, leader["auth"])

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": None}


# AC-4
def test_an_account_in_two_teams_should_read_its_nickname_while_me_stays_409_AC_4(client, db_session):
    # Arrange
    leader = _leader(client, "read-two-teams@example.com", nickname="두팀사람")
    _add_second_team_membership(db_session, leader["id"], leader["church_id"])

    # Act
    nickname = _get(client, leader["auth"])
    me = client.get("/auth/me", headers=leader["auth"])

    # Assert
    assert nickname.status_code == 200, nickname.text
    assert nickname.json() == {"nickname": "두팀사람"}
    assert (me.status_code, me.json()) == (409, TEAM_CHOICE_BODY)


# AC-4 — a token naming a team whose membership is gone still reads the nickname;
# the read never looks a team up.
def test_a_leader_whose_membership_is_gone_should_still_read_its_nickname_AC_4(client, db_session):
    # Arrange
    leader = _leader(client, "read-no-membership@example.com", nickname="떠난사람")
    db_session.execute(text("DELETE FROM memberships WHERE user_id = :u"), {"u": leader["id"]})
    db_session.commit()
    db_session.expire_all()

    # Act
    response = _get(client, leader["auth"])

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": "떠난사람"}


# AC-5
def test_reading_a_nickname_without_a_token_should_be_401_AC_5(client):
    # Act
    response = _get(client)

    # Assert
    assert response.status_code == 401, response.text


# AC-5
def test_reading_a_nickname_with_a_malformed_token_should_be_401_AC_5(client):
    # Act
    response = _get(client, {"Authorization": "Bearer not-a-jwt"})

    # Assert
    assert response.status_code == 401, response.text


# AC-5
def test_reading_a_nickname_with_a_token_from_before_a_password_change_should_be_401_AC_5(client):
    # Arrange
    account = _account(client, "read-old-token@example.com", nickname="old_token")
    changed = client.post(
        "/auth/password",
        json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
        headers=account["auth"],
    )
    assert changed.status_code == 204, changed.text

    # Act
    response = _get(client, account["auth"])

    # Assert
    assert response.status_code == 401, response.text


# AC-6
def test_reading_after_saving_a_decomposed_korean_nickname_should_get_it_composed_AC_6(client):
    # Arrange
    account = _account(client, "read-nfd@example.com")
    composed = "찬양팀장"
    decomposed = unicodedata.normalize("NFD", composed)
    assert decomposed != composed
    saved = client.put(NICKNAME_PATH, json={"nickname": decomposed}, headers=account["auth"])
    assert saved.status_code == 200, saved.text

    # Act
    response = _get(client, account["auth"])

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"nickname": composed}


# AC-6 — the letter case written is the letter case read.
def test_reading_after_a_case_only_change_should_get_the_new_case_AC_6(client):
    # Arrange
    account = _account(client, "read-case@example.com", nickname="alpha")
    saved = client.put(NICKNAME_PATH, json={"nickname": "Alpha"}, headers=account["auth"])
    assert saved.status_code == 200, saved.text

    # Act
    response = _get(client, account["auth"])

    # Assert
    assert response.json() == {"nickname": "Alpha"}


# AC-6 — a refused write leaves the read where it was.
def test_reading_after_a_409_write_should_get_the_old_nickname_AC_6(client):
    # Arrange
    _account(client, "read-holder@example.com", nickname="taken_one")
    account = _account(client, "read-taker@example.com", nickname="mine_still")
    refused = client.put(NICKNAME_PATH, json={"nickname": "taken_one"}, headers=account["auth"])
    assert refused.status_code == 409, refused.text

    # Act
    response = _get(client, account["auth"])

    # Assert
    assert response.json() == {"nickname": "mine_still"}


# AC-7 (design: no rate limit, the way GET /teams has none) — more reads than
# the PUT budget (10/minute) all answer 200.
def test_reading_a_nickname_more_often_than_the_write_budget_should_stay_200_AC_7(client):
    # Arrange
    account = _account(client, "read-burst@example.com", nickname="burst_read")
    headers = {**account["auth"], "X-Real-IP": "203.0.113.77"}

    # Act
    statuses = [_get(client, headers).status_code for _ in range(12)]

    # Assert
    assert statuses == [200] * 12
