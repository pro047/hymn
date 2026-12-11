"""POST /teams/{team_id}/leader-handover: a leader makes one of the team's
members its leader and becomes a member.

The route and its refusals are tested through the client. The two races are
reproduced without threads, the way test_auth_concurrency does it: two Sessions
that commit for real, arranged into one exact interleaving, with a fixture that
removes what they committed.

The service and the limit are read off their modules (not imported by name), so
a missing piece fails the test that needs it instead of the whole file.
"""

from uuid import uuid4

import psycopg2.errors
import pytest
from sqlalchemy import text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from account_helpers import legacy_signup
from app import rate_limit
from app.models import Church, Membership, Team, User
from app.services import team as team_service

LEADER_ONLY_DETAIL = {"detail": "인도자만 할 수 있는 작업입니다."}
SESSION_EXPIRED_DETAIL = {"detail": "로그인이 만료되었습니다. 다시 로그인해 주세요."}
TARGET_MISSING_DETAIL = {"detail": "팀원을 찾을 수 없습니다."}
SELF_HANDOVER_DETAIL = {"detail": "자기 자신에게는 인도자를 넘길 수 없습니다."}
ALREADY_LEADER_DETAIL = {"detail": "이미 인도자인 팀원입니다."}

LEADER_PAYLOAD = {
    "name": "leader",
    "email": "handover-leader@example.com",
    "password": "Password1",
    "church": "Handover Church",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}

OTHER_LEADER_PAYLOAD = {
    **LEADER_PAYLOAD,
    "name": "other leader",
    "email": "handover-other@example.com",
    "church": "Handover Other Church",
}


def _signup(client, payload: dict) -> dict:
    response = legacy_signup(client, payload)
    assert response.status_code == 201, response.text
    return response.json()


def _bearer(account: dict) -> dict:
    return {"Authorization": f"Bearer {account['tokens']['access_token']}"}


class Team3:
    """Leader A's team T, with B and C joined by its invite code as members."""

    def __init__(self, client):
        a = _signup(client, LEADER_PAYLOAD)
        code = a["church"]["code"]
        b = _signup(client, {**LEADER_PAYLOAD, "name": "B", "email": "handover-b@example.com", "join_code": code})
        c = _signup(client, {**LEADER_PAYLOAD, "name": "C", "email": "handover-c@example.com", "join_code": code})
        assert b["user"]["role"] == c["user"]["role"] == "member"

        self.client = client
        self.team_id = a["user"]["team_id"]
        self.a_id, self.b_id, self.c_id = a["user"]["id"], b["user"]["id"], c["user"]["id"]
        self.a, self.b, self.c = _bearer(a), _bearer(b), _bearer(c)

    def hand_over(self, headers: dict | None, body, team_id: str | None = None):
        path = f"/teams/{team_id or self.team_id}/leader-handover"
        return self.client.post(path, json=body, headers=headers or {})


def _roles(db_session, team_id: str) -> dict[str, str]:
    """user_id -> role of every membership of the team, read from the database."""
    rows = db_session.query(Membership.user_id, Membership.role).filter(Membership.team_id == team_id).all()
    return {user_id: role for user_id, role in rows}


# ---------------------------------------------------------------------------
# AC-1 · AC-2 — the handover itself
# ---------------------------------------------------------------------------


# AC-1
def test_a_leader_naming_a_member_should_make_them_the_only_leader_AC_1(client, db_session):
    # Arrange
    team = Team3(client)

    # Act
    response = team.hand_over(team.a, {"user_id": team.b_id})

    # Assert
    assert response.status_code == 204, response.text
    assert response.content == b""
    assert _roles(db_session, team.team_id) == {team.a_id: "member", team.b_id: "leader", team.c_id: "member"}
    assert list(_roles(db_session, team.team_id).values()).count("leader") == 1


# AC-1 — the new leader can hand it back with the token they had as a member.
def test_the_new_leader_handing_it_back_should_restore_the_first_leader_AC_1(client, db_session):
    # Arrange
    team = Team3(client)
    assert team.hand_over(team.a, {"user_id": team.b_id}).status_code == 204

    # Act
    back = team.hand_over(team.b, {"user_id": team.a_id})

    # Assert
    assert back.status_code == 204, back.text
    assert _roles(db_session, team.team_id) == {team.a_id: "leader", team.b_id: "member", team.c_id: "member"}


# AC-2
def test_handing_over_one_team_should_leave_the_leaders_other_team_alone_AC_2(client, db_session):
    # Arrange — A also leads a second team U of the same church, where B is a member.
    team = Team3(client)
    church_id = db_session.get(Team, team.team_id).church_id
    other = Team(id=str(uuid4()), church_id=church_id, name="두 번째 팀", is_default=False)
    db_session.add(other)
    db_session.flush()
    db_session.add_all(
        [
            Membership(user_id=team.a_id, team_id=other.id, role="leader"),
            Membership(user_id=team.b_id, team_id=other.id, role="member"),
        ]
    )
    db_session.commit()

    # Act
    response = team.hand_over(team.a, {"user_id": team.b_id})

    # Assert
    assert response.status_code == 204, response.text
    assert _roles(db_session, other.id) == {team.a_id: "leader", team.b_id: "member"}
    listed = {row["id"]: row["role"] for row in client.get("/teams", headers=team.a).json()}
    assert listed == {team.team_id: "member", other.id: "leader"}


# ---------------------------------------------------------------------------
# AC-3 … AC-7 — refusals, each leaving every role as it was
# ---------------------------------------------------------------------------


# AC-3
def test_a_member_asking_should_be_refused_and_change_nothing_AC_3(client, db_session):
    # Arrange
    team = Team3(client)
    before = _roles(db_session, team.team_id)

    # Act
    response = team.hand_over(team.b, {"user_id": team.c_id})

    # Assert
    assert response.status_code == 403, response.text
    assert response.json() == LEADER_ONLY_DETAIL
    assert _roles(db_session, team.team_id) == before


# AC-3
def test_a_member_naming_themselves_should_be_refused_as_a_member_AC_3(client, db_session):
    # Arrange
    team = Team3(client)
    before = _roles(db_session, team.team_id)

    # Act
    response = team.hand_over(team.b, {"user_id": team.b_id})

    # Assert — the role check comes before anything about the body.
    assert response.status_code == 403, response.text
    assert response.json() == LEADER_ONLY_DETAIL
    assert _roles(db_session, team.team_id) == before


# AC-3
def test_asking_without_a_token_should_be_401_AC_3(client, db_session):
    # Arrange
    team = Team3(client)
    before = _roles(db_session, team.team_id)

    # Act
    response = team.hand_over(None, {"user_id": team.b_id})

    # Assert
    assert response.status_code == 401, response.text
    assert response.json() == SESSION_EXPIRED_DETAIL
    assert _roles(db_session, team.team_id) == before


# AC-4
def test_naming_someone_outside_the_team_should_be_the_same_404_as_naming_nobody_AC_4(client, db_session):
    # Arrange
    team = Team3(client)
    outsider = _signup(client, OTHER_LEADER_PAYLOAD)
    outsider_team = outsider["user"]["team_id"]
    before = _roles(db_session, team.team_id)
    outsider_before = _roles(db_session, outsider_team)

    # Act
    stranger = team.hand_over(team.a, {"user_id": outsider["user"]["id"]})
    nobody = team.hand_over(team.a, {"user_id": str(uuid4())})

    # Assert
    assert stranger.status_code == 404, stranger.text
    assert stranger.json() == TARGET_MISSING_DETAIL
    assert (nobody.status_code, nobody.json()) == (stranger.status_code, stranger.json())
    assert _roles(db_session, team.team_id) == before
    assert _roles(db_session, outsider_team) == outsider_before


# AC-4 — a member of another team of the same church is not this team's member.
def test_naming_a_member_of_a_sibling_team_should_be_404_AC_4(client, db_session):
    # Arrange
    team = Team3(client)
    church_id = db_session.get(Team, team.team_id).church_id
    sibling = Team(id=str(uuid4()), church_id=church_id, name="옆 팀", is_default=False)
    db_session.add(sibling)
    db_session.flush()
    db_session.query(Membership).filter(Membership.user_id == team.c_id).update({"team_id": sibling.id})
    db_session.commit()
    before = _roles(db_session, team.team_id)

    # Act
    response = team.hand_over(team.a, {"user_id": team.c_id})

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == TARGET_MISSING_DETAIL
    assert _roles(db_session, team.team_id) == before
    assert _roles(db_session, sibling.id) == {team.c_id: "member"}


# AC-5
def test_naming_yourself_should_be_422_and_change_nothing_AC_5(client, db_session):
    # Arrange
    team = Team3(client)
    before = _roles(db_session, team.team_id)

    # Act
    response = team.hand_over(team.a, {"user_id": team.a_id})

    # Assert
    assert response.status_code == 422, response.text
    assert response.json() == SELF_HANDOVER_DETAIL
    assert _roles(db_session, team.team_id) == before


# AC-6
def test_naming_someone_who_already_leads_should_be_409_and_keep_both_leaders_AC_6(client, db_session):
    # Arrange — a two-leader team no route can make: set up by hand.
    team = Team3(client)
    db_session.query(Membership).filter(
        Membership.team_id == team.team_id, Membership.user_id == team.b_id
    ).update({"role": "leader"})
    db_session.commit()

    # Act
    response = team.hand_over(team.a, {"user_id": team.b_id})

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == ALREADY_LEADER_DETAIL
    assert _roles(db_session, team.team_id) == {team.a_id: "leader", team.b_id: "leader", team.c_id: "member"}


# AC-7
@pytest.mark.parametrize(
    "body",
    [
        {},
        {"user_id": ""},
        {"user_id": "x" * 37},
        "EXTRA_FIELD",
    ],
    ids=["missing", "empty", "37 chars", "extra field"],
)
def test_a_malformed_body_should_be_422_and_change_nothing_AC_7(client, db_session, body):
    # Arrange
    team = Team3(client)
    if body == "EXTRA_FIELD":
        body = {"user_id": team.b_id, "role": "leader"}
    before = _roles(db_session, team.team_id)

    # Act
    response = team.hand_over(team.a, body)

    # Assert
    assert response.status_code == 422, response.text
    assert response.json() != SELF_HANDOVER_DETAIL
    assert _roles(db_session, team.team_id) == before


# ---------------------------------------------------------------------------
# AC-10 — the next request already sees the new roles, on the old tokens
# ---------------------------------------------------------------------------


# AC-10
def test_tokens_issued_before_the_handover_should_carry_the_new_roles_AC_10(client):
    # Arrange — a and b are the tokens from before; nothing below refreshes them.
    team = Team3(client)
    assert team.hand_over(team.a, {"user_id": team.b_id}).status_code == 204

    # Act
    a_rotate = client.post(f"/teams/{team.team_id}/join-code", headers=team.a)
    a_scores = client.get(f"/teams/{team.team_id}/scores", headers=team.a)
    a_teams = client.get("/teams", headers=team.a)
    b_rotate = client.post(f"/teams/{team.team_id}/join-code", headers=team.b)
    b_teams = client.get("/teams", headers=team.b)

    # Assert
    assert a_rotate.status_code == 403, a_rotate.text
    assert a_rotate.json() == LEADER_ONLY_DETAIL
    assert a_scores.status_code == 200, a_scores.text
    assert {row["id"]: row["role"] for row in a_teams.json()} == {team.team_id: "member"}
    assert b_rotate.status_code == 200, b_rotate.text
    assert {row["id"]: row["role"] for row in b_teams.json()} == {team.team_id: "leader"}


# AC-10 — the old leader cannot hand it over a second time.
def test_the_old_leader_handing_over_again_should_be_403_AC_10(client, db_session):
    # Arrange
    team = Team3(client)
    assert team.hand_over(team.a, {"user_id": team.b_id}).status_code == 204

    # Act
    again = team.hand_over(team.a, {"user_id": team.c_id})

    # Assert
    assert again.status_code == 403, again.text
    assert again.json() == LEADER_ONLY_DETAIL
    assert _roles(db_session, team.team_id) == {team.a_id: "member", team.b_id: "leader", team.c_id: "member"}


# ---------------------------------------------------------------------------
# AC-11 — the rate limit
# ---------------------------------------------------------------------------


def _limit_count() -> int:
    return int(rate_limit.LEADER_HANDOVER_LIMIT.split("/")[0])


# AC-11
def test_the_handover_limit_should_be_ten_a_minute_AC_11():
    # Assert
    assert rate_limit.LEADER_HANDOVER_LIMIT == "10/minute"


# AC-11
def test_handovers_past_the_limit_should_be_429_AC_11(client, db_session):
    # Arrange — refusals raised inside the route count; self-handovers are those.
    team = Team3(client)
    before = _roles(db_session, team.team_id)

    # Act
    within = [team.hand_over(team.a, {"user_id": team.a_id}).status_code for _ in range(_limit_count())]
    past = team.hand_over(team.a, {"user_id": team.a_id})

    # Assert
    assert within == [422] * _limit_count()
    assert past.status_code == 429, past.text
    assert past.json() == {"detail": rate_limit.RATE_LIMIT_MESSAGE}
    assert _roles(db_session, team.team_id) == before


# AC-11 — the budget is per team address: spending T's leaves U's.
def test_spending_one_teams_limit_should_leave_another_teams_AC_11(client, db_session):
    # Arrange
    team = Team3(client)
    church_id = db_session.get(Team, team.team_id).church_id
    other = Team(id=str(uuid4()), church_id=church_id, name="두 번째 팀", is_default=False)
    db_session.add(other)
    db_session.flush()
    db_session.add(Membership(user_id=team.a_id, team_id=other.id, role="leader"))
    db_session.commit()
    for _ in range(_limit_count()):
        team.hand_over(team.a, {"user_id": team.a_id})
    assert team.hand_over(team.a, {"user_id": team.a_id}).status_code == 429

    # Act
    response = team.hand_over(team.a, {"user_id": team.a_id}, team_id=other.id)

    # Assert
    assert response.status_code == 422, response.text
    assert response.json() == SELF_HANDOVER_DETAIL


# ---------------------------------------------------------------------------
# AC-12 — the service on its own
# ---------------------------------------------------------------------------


# AC-12
@pytest.mark.parametrize(
    ("caller_role", "target_role", "expected"),
    [
        ("leader", "member", None),
        ("member", "member", "NotTeamLeaderError"),
        (None, "member", "NotTeamLeaderError"),
        ("leader", None, "HandoverTargetNotFoundError"),
        ("leader", "leader", "HandoverTargetAlreadyLeaderError"),
        ("member", None, "NotTeamLeaderError"),
        (None, None, "NotTeamLeaderError"),
        ("member", "leader", "NotTeamLeaderError"),
    ],
)
def test_handover_refusal_should_pick_the_refusal_in_order_AC_12(caller_role, target_role, expected):
    # Act
    refusal = team_service.handover_refusal(caller_role, target_role)

    # Assert
    assert refusal is (None if expected is None else getattr(team_service, expected))


# AC-12
def test_handing_over_a_team_that_is_gone_should_raise_team_gone_AC_12(client, db_session):
    # Arrange
    team = Team3(client)

    # Act & Assert
    with pytest.raises(team_service.HandoverTeamGoneError):
        team_service.hand_over_leadership(
            db_session, team_id=str(uuid4()), from_user_id=team.a_id, to_user_id=team.b_id
        )


# AC-12
def test_handing_over_to_yourself_should_raise_before_reading_anything_AC_12(client, db_session):
    # Arrange
    team = Team3(client)

    # Act & Assert — even for a team id that names nothing: self comes first.
    with pytest.raises(team_service.CannotHandOverToSelfError):
        team_service.hand_over_leadership(
            db_session, team_id=str(uuid4()), from_user_id=team.a_id, to_user_id=team.a_id
        )
    assert _roles(db_session, team.team_id) == {team.a_id: "leader", team.b_id: "member", team.c_id: "member"}


# AC-12
def test_the_service_should_not_commit_AC_12(client, db_session):
    # Arrange
    team = Team3(client)

    # Act
    team_service.hand_over_leadership(
        db_session, team_id=team.team_id, from_user_id=team.a_id, to_user_id=team.b_id
    )
    flushed = _roles(db_session, team.team_id)
    db_session.rollback()

    # Assert — visible in the transaction, gone with it.
    assert flushed == {team.a_id: "member", team.b_id: "leader", team.c_id: "member"}
    assert _roles(db_session, team.team_id) == {team.a_id: "leader", team.b_id: "member", team.c_id: "member"}


# ---------------------------------------------------------------------------
# AC-8 · AC-9 — two transactions, committed for real
# ---------------------------------------------------------------------------

RACE_CHURCH = "Handover Race Church"
RACE_EMAILS = ("race-a@example.com", "race-b@example.com", "race-c@example.com")


@pytest.fixture()
def committed_team(engine):
    """Church, team T with leader A and members B, C — committed, then removed.

    Deleting the church takes its teams and their memberships; the accounts
    are removed by address.
    """
    with Session(bind=engine) as setup:
        church = Church(name=RACE_CHURCH, address="Seoul")
        setup.add(church)
        setup.flush()
        team = Team(church_id=church.id, name="찬양팀", is_default=True)
        users = [User(email=email, name=email.split("@")[0], password_hash="x") for email in RACE_EMAILS]
        setup.add(team)
        setup.add_all(users)
        setup.flush()
        setup.add_all(
            [
                Membership(user_id=users[0].id, team_id=team.id, role="leader"),
                Membership(user_id=users[1].id, team_id=team.id, role="member"),
                Membership(user_id=users[2].id, team_id=team.id, role="member"),
            ]
        )
        setup.commit()
        ids = {"team": team.id, "a": users[0].id, "b": users[1].id, "c": users[2].id}
    yield ids
    with Session(bind=engine) as cleanup:
        cleanup.query(Church).filter(Church.name == RACE_CHURCH).delete()
        cleanup.query(User).filter(User.email.in_(RACE_EMAILS)).delete()
        cleanup.commit()


def _committed_roles(engine, team_id: str) -> dict[str, str]:
    with Session(bind=engine) as check:
        return _roles(check, team_id)


# AC-8
def test_a_handover_should_wait_for_the_team_row_lock_AC_8(engine, committed_team):
    ids = committed_team
    with Session(bind=engine) as holder, Session(bind=engine) as worker:
        # Arrange — another role change holds the team row.
        holder.execute(text("SELECT id FROM teams WHERE id = :t FOR UPDATE"), {"t": ids["team"]})
        worker.execute(text("SET LOCAL lock_timeout = '200ms'"))

        # Act & Assert — the handover queues on that row instead of going ahead.
        with pytest.raises(OperationalError) as raised:
            team_service.hand_over_leadership(
                worker, team_id=ids["team"], from_user_id=ids["a"], to_user_id=ids["b"]
            )
        assert isinstance(raised.value.orig, psycopg2.errors.LockNotAvailable)
        worker.rollback()
        holder.rollback()

    assert _committed_roles(engine, ids["team"]) == {ids["a"]: "leader", ids["b"]: "member", ids["c"]: "member"}


# AC-9
def test_the_handover_that_loses_the_race_should_refuse_rather_than_make_two_leaders_AC_9(
    engine, committed_team
):
    ids = committed_team
    with Session(bind=engine) as winner, Session(bind=engine) as loser:
        # Arrange — the loser holds A's membership as a leader before the winner
        # commits. `primed` must stay bound: the identity map keeps weak
        # references, and a collected row would be read again from the database,
        # hiding whether the service re-reads it.
        primed = team_service.membership_in(loser, user_id=ids["a"], team_id=ids["team"])
        assert primed is not None
        assert primed.role == "leader"

        team_service.hand_over_leadership(winner, team_id=ids["team"], from_user_id=ids["a"], to_user_id=ids["b"])
        winner.commit()

        # Act & Assert
        with pytest.raises(team_service.NotTeamLeaderError):
            team_service.hand_over_leadership(
                loser, team_id=ids["team"], from_user_id=ids["a"], to_user_id=ids["c"]
            )
        assert primed in loser  # the reference has to survive the call
        loser.rollback()

    assert _committed_roles(engine, ids["team"]) == {ids["a"]: "member", ids["b"]: "leader", ids["c"]: "member"}
