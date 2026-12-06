"""A team's member list: GET /teams/{team_id}/members (F-2b).

The leader of a team reads who is in it — name, role and when they joined —
and nothing else about them: no email, no phone. The list puts leaders first,
then everyone by the time they joined. A member of the team is refused with
403; anyone outside it gets the same 404 a team id naming nothing gets.
"""

import datetime as dt
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import text

from account_helpers import legacy_signup
from app.models import Membership

PASSWORD = "Password1"
FOUNDER_A = {
    "name": "인도자 가",
    "email": "members-a@example.com",
    "password": PASSWORD,
    "church": "Members Church A",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}
FOUNDER_B = {**FOUNDER_A, "name": "인도자 나", "email": "members-b@example.com", "church": "Members Church B"}

MEMBER_KEYS = {"user_id", "name", "role", "joined_at"}
EXPIRED_BODY = {"detail": "로그인이 만료되었습니다. 다시 로그인해 주세요."}
LEADER_ONLY_BODY = {"detail": "인도자만 할 수 있는 작업입니다."}
TEAM_NOT_FOUND_BODY = {"detail": "팀을 찾을 수 없습니다."}


def _headers(body: dict) -> dict:
    return {"Authorization": f"Bearer {body['tokens']['access_token']}"}


def _signup(client, payload: dict, **overrides) -> dict:
    response = legacy_signup(client, {**payload, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


def _join(client, founder: dict, *, name: str, email: str) -> dict:
    """A new account joining the founder's team with its invite code — as a member."""
    return _signup(
        client,
        FOUNDER_A,
        name=name,
        email=email,
        church=founder["church"]["name"],
        join_code=founder["church"]["code"],
    )


def _membership_created_at(db_session, user_id: str, team_id: str) -> dt.datetime:
    db_session.expire_all()
    return db_session.execute(
        text("SELECT created_at FROM memberships WHERE user_id = :u AND team_id = :t"),
        {"u": user_id, "t": team_id},
    ).scalar_one()


def _set_membership_created_at(db_session, user_id: str, team_id: str, created_at: dt.datetime) -> None:
    db_session.execute(
        text("UPDATE memberships SET created_at = :c WHERE user_id = :u AND team_id = :t"),
        {"c": created_at, "u": user_id, "t": team_id},
    )
    db_session.commit()
    db_session.expire_all()


def _members(client, team_id: str, headers: dict):
    return client.get(f"/teams/{team_id}/members", headers=headers)


# AC-401
def test_the_leader_should_read_each_members_name_role_and_joined_time_and_nothing_else_AC_401(client, db_session):
    # Arrange
    leader = _signup(client, FOUNDER_A)
    member = _join(client, leader, name="김팀원", email="members-m1@example.com")
    team_id = leader["user"]["team_id"]

    # Act
    response = _members(client, team_id, _headers(leader))

    # Assert
    assert response.status_code == 200, response.text
    body = response.json()
    assert all(set(row) == MEMBER_KEYS for row in body), body
    assert [(row["user_id"], row["name"], row["role"]) for row in body] == [
        (leader["user"]["id"], "인도자 가", "leader"),
        (member["user"]["id"], "김팀원", "member"),
    ]
    assert [row["joined_at"] for row in body] == [
        _membership_created_at(db_session, leader["user"]["id"], team_id).isoformat(),
        _membership_created_at(db_session, member["user"]["id"], team_id).isoformat(),
    ]
    assert "members-a@example.com" not in response.text
    assert "01012345678" not in response.text


# AC-401
def test_a_team_with_only_its_leader_should_list_exactly_that_leader_AC_401(client):
    # Arrange
    leader = _signup(client, FOUNDER_A)

    # Act
    response = _members(client, leader["user"]["team_id"], _headers(leader))

    # Assert
    assert response.status_code == 200, response.text
    assert [(row["user_id"], row["role"]) for row in response.json()] == [(leader["user"]["id"], "leader")]


# AC-402
def test_the_leader_should_come_first_even_when_a_member_joined_earlier_AC_402(client, db_session):
    # Arrange — two members join one after the other; the second is then made
    # to look as if they had joined before the leader.
    leader = _signup(client, FOUNDER_A)
    first = _join(client, leader, name="첫째", email="members-m1@example.com")
    second = _join(client, leader, name="둘째", email="members-m2@example.com")
    team_id = leader["user"]["team_id"]
    leader_joined = _membership_created_at(db_session, leader["user"]["id"], team_id)
    _set_membership_created_at(db_session, first["user"]["id"], team_id, leader_joined + timedelta(minutes=5))
    _set_membership_created_at(db_session, second["user"]["id"], team_id, leader_joined - timedelta(days=1))

    # Act
    response = _members(client, team_id, _headers(leader))

    # Assert — the leader first; the members by the time they joined.
    assert response.status_code == 200, response.text
    body = response.json()
    assert [row["user_id"] for row in body] == [
        leader["user"]["id"],
        second["user"]["id"],
        first["user"]["id"],
    ]
    assert body[1]["joined_at"] < body[2]["joined_at"]


# AC-402
def test_members_who_joined_at_the_same_moment_should_be_ordered_by_membership_id_AC_402(client, db_session):
    # Arrange — both members stamped with the very same time.
    leader = _signup(client, FOUNDER_A)
    first = _join(client, leader, name="첫째", email="members-m1@example.com")
    second = _join(client, leader, name="둘째", email="members-m2@example.com")
    team_id = leader["user"]["team_id"]
    same = _membership_created_at(db_session, leader["user"]["id"], team_id) + timedelta(minutes=1)
    for account in (first, second):
        _set_membership_created_at(db_session, account["user"]["id"], team_id, same)
    by_membership_id = [
        user_id
        for (user_id,) in db_session.execute(
            text("SELECT user_id FROM memberships WHERE team_id = :t AND role = 'member' ORDER BY id"),
            {"t": team_id},
        )
    ]

    # Act
    response = _members(client, team_id, _headers(leader))

    # Assert
    assert response.status_code == 200, response.text
    assert [row["user_id"] for row in response.json()] == [leader["user"]["id"], *by_membership_id]


# AC-403
def test_a_request_without_a_token_should_be_401_AC_403(client):
    # Arrange
    leader = _signup(client, FOUNDER_A)

    # Act
    response = client.get(f"/teams/{leader['user']['team_id']}/members")

    # Assert
    assert (response.status_code, response.json()) == (401, EXPIRED_BODY)


# AC-403
def test_a_member_of_the_team_should_be_refused_with_403_AC_403(client):
    # Arrange
    leader = _signup(client, FOUNDER_A)
    member = _join(client, leader, name="김팀원", email="members-m1@example.com")

    # Act
    response = _members(client, leader["user"]["team_id"], _headers(member))

    # Assert
    assert (response.status_code, response.json()) == (403, LEADER_ONLY_BODY)


# AC-403
def test_another_churchs_leader_should_get_the_same_404_as_a_team_that_does_not_exist_AC_403(client):
    # Arrange
    leader = _signup(client, FOUNDER_A)
    stranger = _signup(client, FOUNDER_B)

    # Act
    real = _members(client, leader["user"]["team_id"], _headers(stranger))
    missing = _members(client, str(uuid4()), _headers(stranger))

    # Assert
    assert (real.status_code, real.json()) == (404, TEAM_NOT_FOUND_BODY)
    assert (missing.status_code, missing.json()) == (404, TEAM_NOT_FOUND_BODY)


# AC-404
def test_an_account_in_two_teams_should_appear_in_each_list_with_that_teams_role_only_AC_404(client, db_session):
    # Arrange — X leads team A (which also has a member M), and is a member of
    # team B, led by another church's founder.
    x = _signup(client, FOUNDER_A)
    m = _join(client, x, name="A팀만", email="members-m1@example.com")
    b_leader = _signup(client, FOUNDER_B)
    team_a = x["user"]["team_id"]
    team_b = b_leader["user"]["team_id"]
    b_joined = _membership_created_at(db_session, b_leader["user"]["id"], team_b)
    db_session.add(
        Membership(
            id=str(uuid4()),
            user_id=x["user"]["id"],
            team_id=team_b,
            role="member",
            created_at=b_joined + timedelta(minutes=1),
        )
    )
    db_session.commit()
    db_session.expire_all()

    # Act
    list_a = _members(client, team_a, _headers(x))
    list_b = _members(client, team_b, _headers(b_leader))

    # Assert
    assert list_a.status_code == 200, list_a.text
    assert list_b.status_code == 200, list_b.text
    assert [(row["user_id"], row["role"]) for row in list_a.json()] == [
        (x["user"]["id"], "leader"),
        (m["user"]["id"], "member"),
    ]
    assert [(row["user_id"], row["role"]) for row in list_b.json()] == [
        (b_leader["user"]["id"], "leader"),
        (x["user"]["id"], "member"),
    ]
    assert m["user"]["id"] not in {row["user_id"] for row in list_b.json()}


# AC-404
def test_an_account_that_is_only_a_member_of_team_b_should_be_refused_there_but_lead_team_a_AC_404(client, db_session):
    # Arrange
    x = _signup(client, FOUNDER_A)
    b_leader = _signup(client, FOUNDER_B)
    team_b = b_leader["user"]["team_id"]
    db_session.add(
        Membership(
            id=str(uuid4()),
            user_id=x["user"]["id"],
            team_id=team_b,
            role="member",
            created_at=_membership_created_at(db_session, b_leader["user"]["id"], team_b) + timedelta(minutes=1),
        )
    )
    db_session.commit()
    db_session.expire_all()

    # Act
    own = _members(client, x["user"]["team_id"], _headers(x))
    other = _members(client, team_b, _headers(x))

    # Assert — the role is read per team, not per account.
    assert own.status_code == 200, own.text
    assert (other.status_code, other.json()) == (403, LEADER_ONLY_BODY)
