"""POST /auth/withdraw: a signed-in account deletes itself.

Teams the account is alone in go with it (unless they belong to the church
whose tablets read GET /scores without a token); teams with other people lose
only the account's membership; a team where the account is the only leader of
other people refuses the whole withdrawal until the leadership is handed over.

The accounts are made by POST /auth/signup and the teams, memberships and
team data by hand in the database: the withdraw route reads memberships, not
the token's team, so nothing here needs a team-scoped token.

The service and the limit are read off their modules (not imported by name), so
a missing piece fails the test that needs it instead of the whole file.
"""

import datetime as dt
import importlib
import itertools
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from app import rate_limit
from app.models import Church, Conti, Membership, RefreshToken, Score, Song, Team, User
from app.routes import score as score_route

WITHDRAW_PATH = "/auth/withdraw"
CONFIRM_BODY = {"confirm": "탈퇴"}
PASSWORD = "Password1"
SESSION_EXPIRED_DETAIL = {"detail": "로그인이 만료되었습니다. 다시 로그인해 주세요."}
BLOCKED_MESSAGE = "탈퇴하기 전에 정리해야 할 팀이 있습니다."
ANON_ENV = score_route.ANONYMOUS_SCORES_CHURCH_ENV

# Each signup gets its own address so the signup budget (5/minute) is never
# what a test runs into; the withdraw calls themselves keep the client's own.
_signup_ips = (f"192.0.2.{n}" for n in itertools.cycle(range(1, 200)))


def _service():
    return importlib.import_module("app.services.withdraw")


def _signup(client, email: str) -> dict:
    """A fresh account with no team. Returns its id, tokens and auth header."""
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
    body = response.json()
    return {
        "id": body["user"]["id"],
        "access": body["tokens"]["access_token"],
        "refresh": body["tokens"]["refresh_token"],
        "auth": {"Authorization": f"Bearer {body['tokens']['access_token']}"},
    }


def _church(db_session, name: str = "Withdraw Church") -> Church:
    church = Church(name=name, address="Seoul")
    db_session.add(church)
    db_session.flush()
    return church


def _team(db_session, church: Church, name: str = "찬양팀", church_name: str | None = "○○교회") -> Team:
    team = Team(id=str(uuid4()), church_id=church.id, name=name, church_name=church_name)
    db_session.add(team)
    db_session.flush()
    return team


_membership_clock = itertools.count()


def _member(db_session, user_id: str, team: Team, role: str) -> None:
    # created_at is spelled out so "the order the account joined its teams" is
    # the order this helper was called in, not whatever the clock resolves.
    stamp = dt.datetime(2026, 1, 1) + dt.timedelta(seconds=next(_membership_clock))
    db_session.add(Membership(user_id=user_id, team_id=team.id, role=role, created_at=stamp))
    db_session.flush()


def _fill(db_session, team: Team, uploader_id: str | None) -> dict:
    """One song, one conti and one score of the team. Returns their ids."""
    song = Song(
        id=str(uuid4()),
        team_id=team.id,
        uploader_id=uploader_id,
        title="은혜",
        title_key="은혜",
        file_url="https://bucket/x.png",
        file_uri=f"songs/{team.id}/x.png",
    )
    conti = Conti(id=str(uuid4()), team_id=team.id, week_of=dt.date(2026, 12, 6))
    db_session.add_all([song, conti])
    db_session.flush()
    score = Score(
        id=str(uuid4()),
        team_id=team.id,
        conti_id=conti.id,
        song_id=song.id,
        order_no=0,
        uploader_id=uploader_id,
        title="은혜",
        file_url="https://bucket/x.png",
        file_uri=f"scores/{team.id}/x.png",
    )
    db_session.add(score)
    db_session.commit()
    return {"song": song.id, "conti": conti.id, "score": score.id}


def _count(db_session, model, *where) -> int:
    return db_session.scalar(select(func.count()).select_from(model).where(*where))


def _team_rows(db_session, team_id: str) -> dict[str, int]:
    """How many rows the team and each of its kinds of data have, read from the database."""
    return {
        "teams": _count(db_session, Team, Team.id == team_id),
        "memberships": _count(db_session, Membership, Membership.team_id == team_id),
        "songs": _count(db_session, Song, Song.team_id == team_id),
        "scores": _count(db_session, Score, Score.team_id == team_id),
        "contis": _count(db_session, Conti, Conti.team_id == team_id),
    }


def _snapshot(db_session) -> dict[str, int]:
    return {
        "users": _count(db_session, User),
        "memberships": _count(db_session, Membership),
        "teams": _count(db_session, Team),
        "songs": _count(db_session, Song),
        "scores": _count(db_session, Score),
        "contis": _count(db_session, Conti),
    }


def _roles(db_session, team_id: str) -> dict[str, str]:
    rows = db_session.execute(
        select(Membership.user_id, Membership.role).where(Membership.team_id == team_id)
    ).all()
    return {user_id: role for user_id, role in rows}


def _user_exists(db_session, user_id: str) -> bool:
    return _count(db_session, User, User.id == user_id) == 1


def _withdraw(client, account: dict | None, body=CONFIRM_BODY):
    headers = account["auth"] if account else {}
    if body is None:
        return client.post(WITHDRAW_PATH, headers=headers)
    return client.post(WITHDRAW_PATH, json=body, headers=headers)


@pytest.fixture()
def unprotected(monkeypatch):
    """The protected church is some church none of these tests create."""
    monkeypatch.setenv(ANON_ENV, str(uuid4()))


# ---------------------------------------------------------------------------
# AC-1 · AC-2 · AC-14 — the request itself
# ---------------------------------------------------------------------------


# AC-1
def test_an_account_with_no_team_withdrawing_should_be_204_and_leave_no_user_row_AC_1(
    client, db_session, unprotected
):
    # Arrange
    me = _signup(client, "withdraw-alone@example.com")

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 204, response.text
    assert response.content == b""
    assert not _user_exists(db_session, me["id"])
    assert _count(db_session, User, User.email == "withdraw-alone@example.com") == 0


# AC-2
@pytest.mark.parametrize(
    "body",
    [
        {},
        {"confirm": "탈퇴 "},
        {"confirm": " 탈퇴"},
        {"confirm": "탈퇴하기"},
        {"confirm": "withdraw"},
        {"confirm": ""},
        {"confirm": None},
        {"confirm": "탈퇴", "extra": 1},
        None,
    ],
    ids=["missing", "trailing space", "leading space", "탈퇴하기", "english", "empty", "null", "extra key", "no body"],
)
def test_a_body_without_the_exact_confirmation_should_be_422_and_change_nothing_AC_2(
    client, db_session, unprotected, body
):
    # Arrange — an account alone in a team with data, so a slip would show.
    me = _signup(client, "withdraw-422@example.com")
    team = _team(db_session, _church(db_session))
    _member(db_session, me["id"], team, "leader")
    _fill(db_session, team, me["id"])
    before = _snapshot(db_session)

    # Act
    response = _withdraw(client, me, body)

    # Assert
    assert response.status_code == 422, response.text
    assert isinstance(response.json()["detail"], list)
    assert _snapshot(db_session) == before
    assert _user_exists(db_session, me["id"])


# AC-14
@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer not-a-token"}], ids=["no token", "garbage token"])
def test_withdrawing_without_a_valid_token_should_be_401_AC_14(client, db_session, unprotected, headers):
    # Arrange
    me = _signup(client, "withdraw-401@example.com")
    before = _snapshot(db_session)

    # Act
    response = client.post(WITHDRAW_PATH, json=CONFIRM_BODY, headers=headers)

    # Assert
    assert response.status_code == 401, response.text
    assert response.json() == SESSION_EXPIRED_DETAIL
    assert _snapshot(db_session) == before
    assert _user_exists(db_session, me["id"])


# ---------------------------------------------------------------------------
# AC-3 … AC-10 — what happens to each team
# ---------------------------------------------------------------------------


# AC-3
def test_the_leader_of_a_team_of_one_withdrawing_should_delete_the_team_and_its_data_AC_3(
    client, db_session, unprotected
):
    # Arrange
    me = _signup(client, "withdraw-solo@example.com")
    church = _church(db_session)
    team = _team(db_session, church)
    _member(db_session, me["id"], team, "leader")
    _fill(db_session, team, me["id"])
    assert _team_rows(db_session, team.id) == {"teams": 1, "memberships": 1, "songs": 1, "scores": 1, "contis": 1}

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 204, response.text
    assert _team_rows(db_session, team.id) == {"teams": 0, "memberships": 0, "songs": 0, "scores": 0, "contis": 0}
    assert not _user_exists(db_session, me["id"])
    # The church row stays even with no team left under it.
    assert _count(db_session, Church, Church.id == church.id) == 1


# AC-4
def test_the_only_leader_of_a_team_with_members_withdrawing_should_be_409_and_change_nothing_AC_4(
    client, db_session, unprotected
):
    # Arrange
    me = _signup(client, "withdraw-leader@example.com")
    mate = _signup(client, "withdraw-mate@example.com")
    team = _team(db_session, _church(db_session), name="찬양팀", church_name="○○교회")
    _member(db_session, me["id"], team, "leader")
    _member(db_session, mate["id"], team, "member")
    _fill(db_session, team, me["id"])
    before = _snapshot(db_session)

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == {
        "detail": {
            "message": BLOCKED_MESSAGE,
            "blocking_teams": [
                {"id": team.id, "name": "찬양팀", "church_name": "○○교회", "reason": "leader_handover_required"}
            ],
        }
    }
    assert _snapshot(db_session) == before
    assert _roles(db_session, team.id) == {me["id"]: "leader", mate["id"]: "member"}
    assert _user_exists(db_session, me["id"])


# AC-4 — with no church name of its own, the team is labelled by the church row.
def test_a_blocking_team_without_its_own_church_name_should_carry_the_church_rows_name_AC_4(
    client, db_session, unprotected
):
    # Arrange
    me = _signup(client, "withdraw-label@example.com")
    mate = _signup(client, "withdraw-label-mate@example.com")
    team = _team(db_session, _church(db_session, name="교회 행 이름"), name="청년팀", church_name=None)
    _member(db_session, me["id"], team, "leader")
    _member(db_session, mate["id"], team, "member")

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["blocking_teams"] == [
        {"id": team.id, "name": "청년팀", "church_name": "교회 행 이름", "reason": "leader_handover_required"}
    ]


# AC-4 · AC-8 — every blocking team is listed, in the order the account joined them.
def test_every_blocking_team_should_be_listed_in_the_order_the_account_joined_them_AC_4(
    client, db_session, monkeypatch
):
    # Arrange — P (protected, alone) joined first, then H (only leader of others),
    # then F (alone, free to delete — not listed).
    me = _signup(client, "withdraw-order@example.com")
    mate = _signup(client, "withdraw-order-mate@example.com")
    protected_church = _church(db_session, name="우리 교회")
    protected = _team(db_session, protected_church, name="보호팀", church_name="우리교회")
    handover = _team(db_session, _church(db_session, name="다른 교회"), name="넘길팀", church_name="다른교회")
    free = _team(db_session, _church(db_session, name="세번째 교회"), name="지울팀", church_name="세번째교회")
    _member(db_session, me["id"], protected, "leader")
    _member(db_session, me["id"], handover, "leader")
    _member(db_session, mate["id"], handover, "member")
    _member(db_session, me["id"], free, "leader")
    db_session.commit()
    monkeypatch.setenv(ANON_ENV, protected_church.id)
    before = _snapshot(db_session)

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["blocking_teams"] == [
        {"id": protected.id, "name": "보호팀", "church_name": "우리교회", "reason": "protected_team"},
        {"id": handover.id, "name": "넘길팀", "church_name": "다른교회", "reason": "leader_handover_required"},
    ]
    assert _snapshot(db_session) == before
    assert _team_rows(db_session, free.id)["teams"] == 1


# AC-5
def test_a_member_withdrawing_should_leave_the_team_and_keep_their_uploads_unowned_AC_5(
    client, db_session, unprotected
):
    # Arrange — members cannot upload through the API, so the uploads are
    # attributed to the member by hand.
    leader = _signup(client, "withdraw-l@example.com")
    me = _signup(client, "withdraw-m@example.com")
    team = _team(db_session, _church(db_session))
    _member(db_session, leader["id"], team, "leader")
    _member(db_session, me["id"], team, "member")
    ids = _fill(db_session, team, me["id"])

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 204, response.text
    assert not _user_exists(db_session, me["id"])
    assert _roles(db_session, team.id) == {leader["id"]: "leader"}
    assert _team_rows(db_session, team.id) == {"teams": 1, "memberships": 1, "songs": 1, "scores": 1, "contis": 1}
    db_session.expire_all()
    assert db_session.scalar(select(Song.uploader_id).where(Song.id == ids["song"])) is None
    assert db_session.scalar(select(Score.uploader_id).where(Score.id == ids["score"])) is None
    assert db_session.scalar(select(Score.song_id).where(Score.id == ids["score"])) == ids["song"]


# AC-5 — the leader's own uploads in the same team keep their uploader.
def test_a_member_withdrawing_should_not_touch_the_leaders_uploads_AC_5(client, db_session, unprotected):
    # Arrange
    leader = _signup(client, "withdraw-l2@example.com")
    me = _signup(client, "withdraw-m2@example.com")
    team = _team(db_session, _church(db_session))
    _member(db_session, leader["id"], team, "leader")
    _member(db_session, me["id"], team, "member")
    ids = _fill(db_session, team, leader["id"])

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 204, response.text
    db_session.expire_all()
    assert db_session.scalar(select(Song.uploader_id).where(Song.id == ids["song"])) == leader["id"]
    assert db_session.scalar(select(Score.uploader_id).where(Score.id == ids["score"])) == leader["id"]


# AC-5 — one of two leaders may leave: the other still leads.
def test_one_of_two_leaders_withdrawing_should_leave_the_team_to_the_other_AC_5(client, db_session, unprotected):
    # Arrange
    other = _signup(client, "withdraw-co1@example.com")
    me = _signup(client, "withdraw-co2@example.com")
    mate = _signup(client, "withdraw-co3@example.com")
    team = _team(db_session, _church(db_session))
    _member(db_session, other["id"], team, "leader")
    _member(db_session, me["id"], team, "leader")
    _member(db_session, mate["id"], team, "member")
    db_session.commit()

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 204, response.text
    assert _roles(db_session, team.id) == {other["id"]: "leader", mate["id"]: "member"}


# AC-6
def test_an_account_alone_in_one_team_and_a_member_of_another_should_delete_only_the_first_AC_6(
    client, db_session, unprotected
):
    # Arrange
    me = _signup(client, "withdraw-two@example.com")
    leader = _signup(client, "withdraw-two-l@example.com")
    alone = _team(db_session, _church(db_session), name="혼자팀")
    shared = _team(db_session, _church(db_session, name="B Church"), name="함께팀")
    _member(db_session, me["id"], alone, "leader")
    _member(db_session, leader["id"], shared, "leader")
    _member(db_session, me["id"], shared, "member")
    _fill(db_session, alone, me["id"])
    _fill(db_session, shared, leader["id"])

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 204, response.text
    assert _team_rows(db_session, alone.id) == {"teams": 0, "memberships": 0, "songs": 0, "scores": 0, "contis": 0}
    assert _team_rows(db_session, shared.id) == {"teams": 1, "memberships": 1, "songs": 1, "scores": 1, "contis": 1}
    assert _roles(db_session, shared.id) == {leader["id"]: "leader"}
    assert not _user_exists(db_session, me["id"])


# AC-7
def test_one_blocking_team_should_stop_the_deletion_of_every_other_team_AC_7(client, db_session, unprotected):
    # Arrange — A: alone (would be deleted). B: only leader of a member (blocks).
    me = _signup(client, "withdraw-atomic@example.com")
    mate = _signup(client, "withdraw-atomic-m@example.com")
    alone = _team(db_session, _church(db_session), name="A팀", church_name="A교회")
    shared = _team(db_session, _church(db_session, name="B Church"), name="B팀", church_name="B교회")
    _member(db_session, me["id"], alone, "leader")
    _member(db_session, me["id"], shared, "leader")
    _member(db_session, mate["id"], shared, "member")
    _fill(db_session, alone, me["id"])
    before = _snapshot(db_session)

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["blocking_teams"] == [
        {"id": shared.id, "name": "B팀", "church_name": "B교회", "reason": "leader_handover_required"}
    ]
    assert _snapshot(db_session) == before
    assert _team_rows(db_session, alone.id) == {"teams": 1, "memberships": 1, "songs": 1, "scores": 1, "contis": 1}
    assert _user_exists(db_session, me["id"])


# AC-8
def test_the_leader_of_a_protected_team_of_one_withdrawing_should_be_409_protected_AC_8(
    client, db_session, monkeypatch
):
    # Arrange
    me = _signup(client, "withdraw-ours@example.com")
    church = _church(db_session, name="우리 교회")
    team = _team(db_session, church, name="찬양팀", church_name="우리교회")
    _member(db_session, me["id"], team, "leader")
    _fill(db_session, team, me["id"])
    monkeypatch.setenv(ANON_ENV, church.id)
    before = _snapshot(db_session)

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == {
        "detail": {
            "message": BLOCKED_MESSAGE,
            "blocking_teams": [
                {"id": team.id, "name": "찬양팀", "church_name": "우리교회", "reason": "protected_team"}
            ],
        }
    }
    assert _snapshot(db_session) == before
    assert _team_rows(db_session, team.id) == {"teams": 1, "memberships": 1, "songs": 1, "scores": 1, "contis": 1}


# AC-8 — the variable is read the way GET /scores reads it: trimmed.
def test_a_protected_church_id_with_surrounding_spaces_should_still_protect_AC_8(client, db_session, monkeypatch):
    # Arrange
    me = _signup(client, "withdraw-ours-sp@example.com")
    church = _church(db_session, name="우리 교회")
    team = _team(db_session, church)
    _member(db_session, me["id"], team, "leader")
    db_session.commit()
    monkeypatch.setenv(ANON_ENV, f"  {church.id}  ")

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 409, response.text
    assert [row["reason"] for row in response.json()["detail"]["blocking_teams"]] == ["protected_team"]
    assert _team_rows(db_session, team.id)["teams"] == 1


# AC-8 — protection is on the church: another team of a protected church is protected too.
def test_a_second_team_of_the_protected_church_should_be_protected_too_AC_8(client, db_session, monkeypatch):
    # Arrange
    me = _signup(client, "withdraw-ours-2@example.com")
    church = _church(db_session, name="우리 교회")
    team = _team(db_session, church, name="청년부")
    _member(db_session, me["id"], team, "leader")
    db_session.commit()
    monkeypatch.setenv(ANON_ENV, church.id)

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json()["detail"]["blocking_teams"][0]["id"] == team.id
    assert response.json()["detail"]["blocking_teams"][0]["reason"] == "protected_team"


# AC-9
def test_a_member_of_a_protected_team_withdrawing_should_be_204_and_leave_the_team_AC_9(
    client, db_session, monkeypatch
):
    # Arrange
    leader = _signup(client, "withdraw-ours-l@example.com")
    me = _signup(client, "withdraw-ours-m@example.com")
    church = _church(db_session, name="우리 교회")
    team = _team(db_session, church)
    _member(db_session, leader["id"], team, "leader")
    _member(db_session, me["id"], team, "member")
    _fill(db_session, team, leader["id"])
    monkeypatch.setenv(ANON_ENV, church.id)

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 204, response.text
    assert _roles(db_session, team.id) == {leader["id"]: "leader"}
    assert _team_rows(db_session, team.id) == {"teams": 1, "memberships": 1, "songs": 1, "scores": 1, "contis": 1}
    assert not _user_exists(db_session, me["id"])


# AC-9 — the only leader of a protected team with members is refused for the
# handover, not for the protection (the protection is about teams of one).
def test_the_only_leader_of_a_protected_team_with_members_should_be_told_to_hand_over_AC_9(
    client, db_session, monkeypatch
):
    # Arrange
    me = _signup(client, "withdraw-ours-ol@example.com")
    mate = _signup(client, "withdraw-ours-om@example.com")
    church = _church(db_session, name="우리 교회")
    team = _team(db_session, church)
    _member(db_session, me["id"], team, "leader")
    _member(db_session, mate["id"], team, "member")
    db_session.commit()
    monkeypatch.setenv(ANON_ENV, church.id)

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 409, response.text
    assert [row["reason"] for row in response.json()["detail"]["blocking_teams"]] == ["leader_handover_required"]


# AC-10
@pytest.mark.parametrize("value", [None, "", "   "], ids=["unset", "empty", "blank"])
def test_with_no_protected_church_configured_a_team_of_one_should_be_deleted_AC_10(
    client, db_session, monkeypatch, value
):
    # Arrange
    if value is None:
        monkeypatch.delenv(ANON_ENV, raising=False)
    else:
        monkeypatch.setenv(ANON_ENV, value)
    me = _signup(client, "withdraw-noenv@example.com")
    team = _team(db_session, _church(db_session))
    _member(db_session, me["id"], team, "leader")
    _fill(db_session, team, me["id"])

    # Act
    response = _withdraw(client, me)

    # Assert
    assert response.status_code == 204, response.text
    assert _team_rows(db_session, team.id) == {"teams": 0, "memberships": 0, "songs": 0, "scores": 0, "contis": 0}


# ---------------------------------------------------------------------------
# AC-11 — after the withdrawal
# ---------------------------------------------------------------------------


# AC-11
def test_after_withdrawing_the_old_tokens_should_be_refused_and_the_email_free_again_AC_11(
    client, db_session, unprotected
):
    # Arrange
    email = "withdraw-after@example.com"
    me = _signup(client, email)
    assert _count(db_session, RefreshToken, RefreshToken.user_id == me["id"]) >= 1
    assert _withdraw(client, me).status_code == 204

    # Act
    teams = client.get("/teams", headers=me["auth"])
    password = client.post(
        "/auth/password",
        json={"current_password": PASSWORD, "new_password": "Password2"},
        headers=me["auth"],
    )
    refreshed = client.post("/auth/refresh", json={"refresh_token": me["refresh"]})
    again = _withdraw(client, me)
    signup_again = client.post(
        "/auth/signup",
        json={
            "name": "again",
            "email": email,
            "password": PASSWORD,
            "nickname": "u_" + uuid4().hex[:10],
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )

    # Assert
    assert teams.status_code == 401, teams.text
    assert password.status_code == 401, password.text
    assert refreshed.status_code == 401, refreshed.text
    assert again.status_code == 401, again.text
    assert again.json() == SESSION_EXPIRED_DETAIL
    assert _count(db_session, RefreshToken, RefreshToken.user_id == me["id"]) == 0
    assert signup_again.status_code == 201, signup_again.text
    assert signup_again.json()["user"]["id"] != me["id"]


# AC-11 — a refused withdrawal leaves the session working.
def test_a_refused_withdrawal_should_leave_the_tokens_working_AC_11(client, db_session, unprotected):
    # Arrange
    me = _signup(client, "withdraw-kept@example.com")
    mate = _signup(client, "withdraw-kept-m@example.com")
    team = _team(db_session, _church(db_session))
    _member(db_session, me["id"], team, "leader")
    _member(db_session, mate["id"], team, "member")
    db_session.commit()
    assert _withdraw(client, me).status_code == 409

    # Act
    teams = client.get("/teams", headers=me["auth"])

    # Assert
    assert teams.status_code == 200, teams.text
    assert [row["id"] for row in teams.json()] == [team.id]


# ---------------------------------------------------------------------------
# AC-12 · AC-15 — the service on its own
# ---------------------------------------------------------------------------


def _standing(member_count: int, my_role: str, leader_count: int, church_id: str = "church-1", team_id: str = "t"):
    return _service().TeamStanding(
        team_id=team_id,
        team_name="찬양팀",
        church_id=church_id,
        church_label="○○교회",
        my_role=my_role,
        member_count=member_count,
        leader_count=leader_count,
    )


# AC-12
@pytest.mark.parametrize(
    ("member_count", "my_role", "leader_count", "protected", "expected"),
    [
        (1, "leader", 1, "church-2", "DELETE_TEAM"),
        (1, "leader", 1, "church-1", "PROTECTED"),
        (1, "leader", 1, None, "DELETE_TEAM"),
        (2, "leader", 1, "church-2", "HANDOVER_REQUIRED"),
        (2, "member", 1, "church-2", "LEAVE"),
        (3, "leader", 2, "church-2", "LEAVE"),
        (2, "member", 0, "church-2", "LEAVE"),
        # Boundaries the table above implies: protection only decides a team
        # of one; a handover is needed in a protected church as anywhere.
        (2, "leader", 1, "church-1", "HANDOVER_REQUIRED"),
        (2, "member", 1, "church-1", "LEAVE"),
        (1, "member", 0, "church-2", "DELETE_TEAM"),
        (1, "member", 0, "church-1", "PROTECTED"),
        (2, "leader", 1, None, "HANDOVER_REQUIRED"),
    ],
)
def test_team_outcome_should_pick_the_outcome_from_the_table_AC_12(
    member_count, my_role, leader_count, protected, expected
):
    # Arrange
    service = _service()
    standing = _standing(member_count, my_role, leader_count)

    # Act
    outcome = service.team_outcome(standing, protected)

    # Assert
    assert outcome is getattr(service.TeamOutcome, expected)


# AC-12
def test_the_outcome_values_should_be_the_reasons_the_api_sends_AC_12():
    # Assert
    outcome = _service().TeamOutcome
    assert outcome.HANDOVER_REQUIRED.value == "leader_handover_required"
    assert outcome.PROTECTED.value == "protected_team"
    assert outcome.DELETE_TEAM.value == "delete_team"
    assert outcome.LEAVE.value == "leave"


# AC-12
def test_plan_withdrawal_should_list_the_blocking_teams_in_the_order_given_AC_12():
    # Arrange
    service = _service()
    protected = _standing(1, "leader", 1, church_id="ours", team_id="p")
    handover = _standing(2, "leader", 1, team_id="h")
    delete = _standing(1, "leader", 1, team_id="d")
    leave = _standing(2, "member", 1, team_id="l")

    # Act
    forward = service.plan_withdrawal([delete, handover, leave, protected], "ours")
    backward = service.plan_withdrawal([protected, leave, handover, delete], "ours")

    # Assert
    assert forward.blocking == (
        (handover, service.TeamOutcome.HANDOVER_REQUIRED),
        (protected, service.TeamOutcome.PROTECTED),
    )
    assert backward.blocking == (
        (protected, service.TeamOutcome.PROTECTED),
        (handover, service.TeamOutcome.HANDOVER_REQUIRED),
    )


# AC-12
def test_plan_withdrawal_with_nothing_blocking_should_split_deletes_and_leaves_in_order_AC_12():
    # Arrange
    service = _service()
    standings = [
        _standing(1, "leader", 1, team_id="d1"),
        _standing(2, "member", 1, team_id="l1"),
        _standing(1, "leader", 1, team_id="d2"),
        _standing(3, "leader", 2, team_id="l2"),
    ]

    # Act
    plan = service.plan_withdrawal(standings, None)

    # Assert
    assert plan.delete_team_ids == ("d1", "d2")
    assert plan.leave_team_ids == ("l1", "l2")
    assert plan.blocking == ()


# AC-12
def test_plan_withdrawal_for_an_account_with_no_team_should_be_empty_AC_12():
    # Act
    plan = _service().plan_withdrawal([], "ours")

    # Assert
    assert (plan.delete_team_ids, plan.leave_team_ids, plan.blocking) == ((), (), ())


# AC-12 — the service reads the very variable GET /scores reads, trimmed, per call.
@pytest.mark.parametrize(
    ("value", "expected"),
    [(None, None), ("", None), ("   ", None), ("abc", "abc"), ("  abc  ", "abc")],
    ids=["unset", "empty", "blank", "set", "padded"],
)
def test_protected_church_id_from_env_should_read_the_anonymous_scores_variable_AC_12(
    monkeypatch, value, expected
):
    # Arrange
    if value is None:
        monkeypatch.delenv(score_route.ANONYMOUS_SCORES_CHURCH_ENV, raising=False)
    else:
        monkeypatch.setenv(score_route.ANONYMOUS_SCORES_CHURCH_ENV, value)

    # Act
    result = _service().protected_church_id_from_env()

    # Assert
    assert result == expected


# AC-12
def test_the_anonymous_scores_variable_should_keep_its_name_AC_12():
    # Assert — the deployed compose file names this variable; renaming it on
    # one side would switch the protection off without an error.
    assert score_route.ANONYMOUS_SCORES_CHURCH_ENV == "ANONYMOUS_SCORES_CHURCH_ID"


# AC-15
def test_the_service_should_not_commit_AC_15(client, db_session):
    # Arrange
    me = _signup(client, "withdraw-nocommit@example.com")
    team = _team(db_session, _church(db_session))
    _member(db_session, me["id"], team, "leader")
    db_session.commit()

    # Act
    plan = _service().withdraw_account(db_session, user_id=me["id"], protected_church_id=None)
    flushed_user = _user_exists(db_session, me["id"])
    flushed_team = _team_rows(db_session, team.id)["teams"]
    db_session.rollback()

    # Assert — gone inside the transaction, back with its rollback.
    assert plan.delete_team_ids == (team.id,)
    assert plan.leave_team_ids == ()
    assert plan.blocking == ()
    assert (flushed_user, flushed_team) == (False, 0)
    assert _user_exists(db_session, me["id"])
    assert _team_rows(db_session, team.id)["teams"] == 1


# AC-15 — a refusal raises with the blocking teams and writes nothing.
def test_the_service_refusing_should_raise_with_the_blocking_standings_AC_15(client, db_session):
    # Arrange
    me = _signup(client, "withdraw-raise@example.com")
    mate = _signup(client, "withdraw-raise-m@example.com")
    team = _team(db_session, _church(db_session), name="찬양팀", church_name="○○교회")
    _member(db_session, me["id"], team, "leader")
    _member(db_session, mate["id"], team, "member")
    db_session.commit()
    service = _service()

    # Act
    with pytest.raises(service.WithdrawalBlockedError) as raised:
        service.withdraw_account(db_session, user_id=me["id"], protected_church_id=None)

    # Assert
    [(standing, outcome)] = raised.value.blocking
    assert outcome is service.TeamOutcome.HANDOVER_REQUIRED
    assert (standing.team_id, standing.team_name, standing.church_label) == (team.id, "찬양팀", "○○교회")
    assert (standing.my_role, standing.member_count, standing.leader_count) == ("leader", 2, 1)
    assert _user_exists(db_session, me["id"])
    assert _roles(db_session, team.id) == {me["id"]: "leader", mate["id"]: "member"}


# AC-15 — an account that is already gone is its own error, not a silent success.
def test_the_service_for_a_missing_account_should_raise_account_gone_AC_15(db_session):
    # Arrange
    service = _service()

    # Act & Assert
    with pytest.raises(service.AccountGoneError):
        service.withdraw_account(db_session, user_id=str(uuid4()), protected_church_id=None)


# ---------------------------------------------------------------------------
# AC-13 — the rate limit
# ---------------------------------------------------------------------------


def _limit_count() -> int:
    return int(rate_limit.WITHDRAW_LIMIT.split("/")[0])


# AC-13
def test_the_withdraw_limit_should_be_ten_a_minute_AC_13():
    # Assert
    assert rate_limit.WITHDRAW_LIMIT == "10/minute"


# AC-13 — spent with refusals the route itself raises (409), so the account
# survives. A body that fails validation does not reach the limiter: the
# decorator wraps the endpoint, which FastAPI calls only after the body
# validated (measured on POST /auth/password: twelve 422s, no 429).
def test_withdrawals_past_the_limit_should_be_429_AC_13(client, db_session, unprotected):
    # Arrange
    me = _signup(client, "withdraw-limit@example.com")
    mate = _signup(client, "withdraw-limit-m@example.com")
    team = _team(db_session, _church(db_session))
    _member(db_session, me["id"], team, "leader")
    _member(db_session, mate["id"], team, "member")
    db_session.commit()
    before = _snapshot(db_session)

    # Act
    within = [_withdraw(client, me).status_code for _ in range(_limit_count())]
    past = _withdraw(client, me)

    # Assert
    assert within == [409] * _limit_count()
    assert past.status_code == 429, past.text
    assert past.json() == {"detail": rate_limit.RATE_LIMIT_MESSAGE}
    assert _snapshot(db_session) == before
