"""One account, several teams; a team chosen by its address (F-2, backend).

A team route (/teams/{team_id}/...) answers for the team in the path, with the
role the caller holds in that team, read off the membership row on every
request. The old unprefixed routes keep working for an account with exactly one
membership and answer 409 for one with two or more: there is no team to pick
silently, and picking one would hand out the wrong team's data with a 200.

Memberships beyond the first are put in through the database: no route makes
them except POST /teams/join (F-3 and F4 add the rest).
"""

import datetime as dt
from datetime import date, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError

from account_helpers import legacy_signup
from app.models import Membership, Score, Song, Team, User

PASSWORD = "Password1"
FOUNDER_A = {
    "name": "founder a",
    "email": "multi-a@example.com",
    "password": PASSWORD,
    "church": "Multi Team Church A",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}
FOUNDER_B = {**FOUNDER_A, "name": "founder b", "email": "multi-b@example.com", "church": "Multi Team Church B"}

SECOND_TEAM_NAME = "2부 찬양팀"

EXPIRED_BODY = {"detail": "로그인이 만료되었습니다. 다시 로그인해 주세요."}
TEAM_NOT_FOUND_BODY = {"detail": "팀을 찾을 수 없습니다."}
TEAM_CHOICE_BODY = {"detail": "팀을 골라야 합니다."}
LEADER_ONLY_BODY = {"detail": "인도자만 할 수 있는 작업입니다."}
ALREADY_MEMBER_MESSAGE = "이미 속한 팀입니다."
INVALID_JOIN_CODE_BODY = {"detail": "초대 코드가 올바르지 않습니다. 교회 리더에게 확인해 주세요."}
CHURCH_MISSING_BODY = {"detail": "계정에 연결된 교회를 찾을 수 없습니다. 관리자에게 문의해 주세요."}
SCORE_NOT_FOUND_BODY = {"detail": "악보를 찾을 수 없습니다."}
SCORE_KEYS = {"church_id", "created_at", "download_url", "file_uri", "file_url", "id", "song_id", "title", "week_of"}


def _sunday(weeks_ahead: int) -> date:
    today = date.today()
    this_sunday = today - timedelta(days=(today.weekday() + 1) % 7)
    return this_sunday + timedelta(weeks=weeks_ahead + 1)


WEEK = _sunday(0)
NEXT_WEEK = _sunday(1)


# --- helpers -----------------------------------------------------------------


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _headers(body: dict) -> dict:
    return _bearer(body["tokens"]["access_token"])


def _signup(client, payload: dict = FOUNDER_A, **overrides) -> dict:
    response = legacy_signup(client, {**payload, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


def _join_by_signup(client, founder: dict, email: str, code: str | None = None) -> dict:
    """A new account joining the founder's church with an invite code (the founder's team's by default)."""
    return _signup(
        client,
        FOUNDER_A,
        email=email,
        church=founder["church"]["name"],
        join_code=code if code is not None else founder["church"]["code"],
    )


def _second_team(db_session, church_id: str, name: str = SECOND_TEAM_NAME) -> str:
    team = Team(id=str(uuid4()), church_id=church_id, name=name, is_default=False)
    db_session.add(team)
    db_session.commit()
    return team.id


def _first_membership_created_at(db_session, user_id: str) -> dt.datetime:
    return db_session.execute(
        text("SELECT min(created_at) FROM memberships WHERE user_id = :u"), {"u": user_id}
    ).scalar_one()


def _add_membership(
    db_session, user_id: str, team_id: str, role: str, *, created_at: dt.datetime | None = None
) -> None:
    """A further membership, stamped a minute after the account's first unless told otherwise."""
    if created_at is None:
        created_at = _first_membership_created_at(db_session, user_id) + timedelta(minutes=1)
    db_session.add(Membership(id=str(uuid4()), user_id=user_id, team_id=team_id, role=role, created_at=created_at))
    db_session.commit()
    db_session.expire_all()


def _move_to_team(db_session, user_id: str, team_id: str, role: str) -> None:
    """Moves an account's only membership, the way the F-1 tests make a second team's leader."""
    db_session.query(Membership).filter(Membership.user_id == user_id).update({"team_id": team_id, "role": role})
    db_session.commit()
    db_session.expire_all()


def _team_code(db_session, team_id: str) -> str:
    db_session.expire_all()
    return db_session.execute(text("SELECT join_code FROM teams WHERE id = :t"), {"t": team_id}).scalar_one()


def _membership_count(db_session, user_id: str | None = None) -> int:
    query = select(func.count()).select_from(Membership)
    if user_id is not None:
        query = query.where(Membership.user_id == user_id)
    return db_session.scalar(query)


def _song_titles(db_session, team_id: str) -> list[str]:
    db_session.expire_all()
    return sorted(db_session.scalars(select(Song.title).where(Song.team_id == team_id)))


def _upload(client, headers: dict, title: str, prefix: str = "") -> dict:
    response = client.post(
        f"{prefix}/songs",
        json={"title": title, "filename": "score.png", "content_type": "image/png", "size": 1000},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _place(client, headers: dict, song_id: str, week: date, prefix: str = "") -> str:
    response = client.post(f"{prefix}/songs/{song_id}/usages", json={"week_of": week.isoformat()}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["score_id"]


def _upload_and_place(client, headers: dict, title: str, week: date = WEEK, prefix: str = "") -> tuple[str, str]:
    song_id = _upload(client, headers, title, prefix)["song_id"]
    return song_id, _place(client, headers, song_id, week, prefix)


def _new_song_body(title: str) -> dict:
    return {"title": title, "filename": "score.png", "content_type": "image/png", "size": 1000}


class TwoTeams:
    """Church A founded through the API (leader of its default team T_A), a second team T_A2 in it,
    and church B founded the same way (leader of T_B)."""

    def __init__(self, client, db_session):
        self.a = _signup(client, FOUNDER_A)
        self.b = _signup(client, FOUNDER_B)
        self.church_a = self.a["user"]["church_id"]
        self.church_a_name = self.a["church"]["name"]
        self.t_a = self.a["user"]["team_id"]
        self.t_b = self.b["user"]["team_id"]
        self.t_a2 = _second_team(db_session, self.church_a)
        self.a_id = self.a["user"]["id"]
        self.b_id = self.b["user"]["id"]
        self.a_headers = _headers(self.a)
        self.b_headers = _headers(self.b)


# --- AC-1: the schema ----------------------------------------------------------


# AC-1
def test_an_account_should_hold_memberships_in_two_different_teams_AC_1(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)

    # Act
    _add_membership(db_session, world.a_id, world.t_a2, "member")

    # Assert
    rows = db_session.execute(
        select(Membership.team_id, Membership.role).where(Membership.user_id == world.a_id)
    ).all()
    assert sorted(tuple(row) for row in rows) == sorted([(world.t_a, "leader"), (world.t_a2, "member")])


# AC-1
def test_a_second_membership_in_the_same_team_should_raise_integrity_error_AC_1(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)

    # Act / Assert
    db_session.add(Membership(id=str(uuid4()), user_id=world.a_id, team_id=world.t_a, role="member"))
    with pytest.raises(IntegrityError, match="uq_memberships_user_team"):
        db_session.flush()


# --- AC-2: GET /teams ------------------------------------------------------------


# AC-2
def test_listing_my_teams_should_name_every_membership_oldest_first_without_any_code_AC_2(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "member")
    codes = [_team_code(db_session, world.t_a), _team_code(db_session, world.t_a2)]

    # Act
    response = client.get("/teams", headers=world.a_headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == [
        {
            "id": world.t_a,
            "name": "찬양팀",
            "church_id": world.church_a,
            "church_name": world.church_a_name,
            "role": "leader",
            "next_conti_date": None,
        },
        {
            "id": world.t_a2,
            "name": SECOND_TEAM_NAME,
            "church_id": world.church_a,
            "church_name": world.church_a_name,
            "role": "member",
            "next_conti_date": None,
        },
    ]
    assert all(code not in response.text for code in codes)


# AC-2 — the order is the membership's age, not the team's or the insertion's.
def test_listing_my_teams_should_put_an_older_membership_first_even_when_it_was_added_later_AC_2(
    client, db_session
):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "member", created_at=dt.datetime(2020, 1, 1))

    # Act
    response = client.get("/teams", headers=world.a_headers)

    # Assert
    assert response.status_code == 200, response.text
    assert [(team["id"], team["role"]) for team in response.json()] == [(world.t_a2, "member"), (world.t_a, "leader")]


def test_listing_my_teams_should_be_empty_for_an_account_without_a_membership(client, db_session):
    # Arrange — a signed-in account whose only membership is gone.
    world = TwoTeams(client, db_session)
    db_session.execute(text("DELETE FROM memberships WHERE user_id = :u"), {"u": world.a_id})
    db_session.commit()
    db_session.expire_all()

    # Act
    response = client.get("/teams", headers=world.a_headers)

    # Assert
    assert (response.status_code, response.json()) == (200, [])


def test_listing_my_teams_without_a_token_should_return_401(client):
    # Act
    response = client.get("/teams")

    # Assert
    assert (response.status_code, response.json()) == (401, EXPIRED_BODY)


# --- AC-3 .. AC-7: team routes -----------------------------------------------------


# AC-3
def test_a_team_route_should_show_only_that_teams_songs_to_an_account_in_two_teams_AC_3(client, db_session):
    # Arrange — T_A2 gets a song from its own leader before A joins it.
    world = TwoTeams(client, db_session)
    _upload(client, world.a_headers, "A 팀 곡")
    second = _join_by_signup(client, world.a, "multi-a2-leader@example.com")
    _move_to_team(db_session, second["user"]["id"], world.t_a2, "leader")
    _upload(client, _headers(second), "A2 팀 곡")
    _add_membership(db_session, world.a_id, world.t_a2, "member")

    # Act
    response = client.get(f"/teams/{world.t_a}/songs", headers=world.a_headers)
    other = client.get(f"/teams/{world.t_a2}/songs", headers=world.a_headers)

    # Assert
    assert response.status_code == 200, response.text
    assert [song["title"] for song in response.json()] == ["A 팀 곡"]
    # A member of T_A2 may not list its library (leader only), which is a 403, not T_A's songs.
    assert (other.status_code, other.json()) == (403, LEADER_ONLY_BODY)


# AC-3 — the scores list in the path's team, for a member, holds only that team's usages.
def test_a_team_scores_list_should_hold_only_that_teams_usages_AC_3(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    _, a_score = _upload_and_place(client, world.a_headers, "A 팀 곡")
    second = _join_by_signup(client, world.a, "multi-a2-scores@example.com")
    _move_to_team(db_session, second["user"]["id"], world.t_a2, "leader")
    _, a2_score = _upload_and_place(client, _headers(second), "A2 팀 곡")
    _add_membership(db_session, world.a_id, world.t_a2, "member")

    # Act
    in_a = client.get(f"/teams/{world.t_a}/scores", headers=world.a_headers)
    in_a2 = client.get(f"/teams/{world.t_a2}/scores", headers=world.a_headers)

    # Assert
    assert in_a.status_code == 200, in_a.text
    assert [item["id"] for item in in_a.json()] == [a_score]
    assert in_a2.status_code == 200, in_a2.text
    assert [item["id"] for item in in_a2.json()] == [a2_score]
    assert [set(item) for item in in_a2.json()] == [SCORE_KEYS]


# AC-3 — a team path pairs with that team's resources only.
def test_a_team_route_should_404_a_score_of_the_callers_other_team_AC_3(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    second = _join_by_signup(client, world.a, "multi-a2-pair@example.com")
    _move_to_team(db_session, second["user"]["id"], world.t_a2, "leader")
    _, a2_score = _upload_and_place(client, _headers(second), "A2 팀 곡")
    _add_membership(db_session, world.a_id, world.t_a2, "leader")

    # Act
    crossed = client.get(f"/teams/{world.t_a}/scores/{a2_score}", headers=world.a_headers)
    matched = client.get(f"/teams/{world.t_a2}/scores/{a2_score}", headers=world.a_headers)

    # Assert
    assert (crossed.status_code, crossed.json()) == (404, SCORE_NOT_FOUND_BODY)
    assert matched.status_code == 200, matched.text
    assert matched.json()["id"] == a2_score


# AC-4
@pytest.mark.parametrize("resource", ["songs", "scores"])
def test_a_team_the_caller_does_not_belong_to_should_404_the_same_way_as_no_team_at_all_AC_4(
    client, db_session, resource
):
    # Arrange — A belongs to T_A only; T_A2 is in the same church, T_B in another.
    world = TwoTeams(client, db_session)
    _upload_and_place(client, world.b_headers, "B 팀 곡")

    # Act
    responses = [
        client.get(f"/teams/{team_id}/{resource}", headers=world.a_headers)
        for team_id in (world.t_b, world.t_a2, str(uuid4()))
    ]

    # Assert
    assert [(r.status_code, r.json()) for r in responses] == [(404, TEAM_NOT_FOUND_BODY)] * 3


# AC-4 — an account with no membership at all has no team to name.
def test_a_team_route_should_404_for_an_account_without_any_membership_AC_4(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    db_session.execute(text("DELETE FROM memberships WHERE user_id = :u"), {"u": world.a_id})
    db_session.commit()
    db_session.expire_all()

    # Act
    response = client.get(f"/teams/{world.t_a}/songs", headers=world.a_headers)

    # Assert
    assert (response.status_code, response.json()) == (404, TEAM_NOT_FOUND_BODY)


# AC-5
def test_the_role_should_be_the_one_held_in_the_paths_team_AC_5(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "member")

    # Act
    as_leader = client.post(f"/teams/{world.t_a}/songs", json=_new_song_body("인도자 팀 곡"), headers=world.a_headers)
    as_member = client.post(f"/teams/{world.t_a2}/songs", json=_new_song_body("팀원 팀 곡"), headers=world.a_headers)

    # Assert
    assert as_leader.status_code == 201, as_leader.text
    assert as_leader.json()["s3_key"].startswith(f"scores/{world.t_a}/")
    assert (as_member.status_code, as_member.json()) == (403, LEADER_ONLY_BODY)
    assert _song_titles(db_session, world.t_a) == ["인도자 팀 곡"]
    assert _song_titles(db_session, world.t_a2) == []


# AC-6
def test_a_role_change_should_apply_on_the_next_request_without_a_new_token_AC_6(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "member")
    refused = client.post(f"/teams/{world.t_a2}/songs", json=_new_song_body("승격 전"), headers=world.a_headers)
    assert refused.status_code == 403, refused.text
    version_before = db_session.get(User, world.a_id).token_version

    # Act
    db_session.query(Membership).filter(Membership.user_id == world.a_id, Membership.team_id == world.t_a2).update(
        {"role": "leader"}
    )
    db_session.commit()
    db_session.expire_all()
    response = client.post(f"/teams/{world.t_a2}/songs", json=_new_song_body("승격 뒤"), headers=world.a_headers)

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["s3_key"].startswith(f"scores/{world.t_a2}/")
    assert _song_titles(db_session, world.t_a2) == ["승격 뒤"]
    db_session.expire_all()
    assert db_session.get(User, world.a_id).token_version == version_before


# AC-7
def test_a_team_route_without_a_token_should_return_401_even_with_the_anonymous_church_set_AC_7(
    client, db_session, monkeypatch
):
    # Arrange
    world = TwoTeams(client, db_session)
    _upload_and_place(client, world.a_headers, "기본 팀 곡")
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", world.church_a)

    # Act
    responses = [
        client.get(f"/teams/{world.t_a}/scores"),
        client.get(f"/teams/{uuid4()}/scores"),
        client.get(f"/teams/{world.t_a}/songs"),
    ]

    # Assert
    assert [(r.status_code, r.json()) for r in responses] == [(401, EXPIRED_BODY)] * 3


# AC-7 — a bad token is refused before the team is looked at, so it says nothing about which teams exist.
def test_a_team_route_with_a_broken_token_should_return_401_before_the_team_check_AC_7(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)

    # Act
    real = client.get(f"/teams/{world.t_a}/songs", headers=_bearer("not-a-token"))
    missing = client.get(f"/teams/{uuid4()}/songs", headers=_bearer("not-a-token"))

    # Assert
    assert [(r.status_code, r.json()) for r in (real, missing)] == [(401, EXPIRED_BODY)] * 2


# --- AC-8 .. AC-10: POST /teams/join ------------------------------------------------


# AC-8
def test_joining_with_a_teams_code_should_add_a_member_and_list_the_team_AC_8(client, db_session):
    # Arrange — B, of another church, joins A's second team by its code alone.
    world = TwoTeams(client, db_session)
    code = _team_code(db_session, world.t_a2)

    # Act
    response = client.post("/teams/join", json={"join_code": f"  {code.upper()} "}, headers=world.b_headers)

    # Assert
    assert response.status_code == 201, response.text
    assert response.json() == {
        "id": world.t_a2,
        "name": SECOND_TEAM_NAME,
        "church_id": world.church_a,
        "church_name": world.church_a_name,
        "role": "member",
    }
    db_session.expire_all()
    rows = db_session.execute(
        select(Membership.team_id, Membership.role).where(Membership.user_id == world.b_id)
    ).all()
    assert sorted(tuple(row) for row in rows) == sorted([(world.t_b, "leader"), (world.t_a2, "member")])
    listed = client.get("/teams", headers=world.b_headers).json()
    assert [(team["id"], team["role"]) for team in listed] == [(world.t_b, "leader"), (world.t_a2, "member")]


# AC-8 — from that moment the new team's routes answer, as a member.
def test_after_joining_the_new_teams_scores_should_open_and_its_library_should_not_AC_8(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    code = _team_code(db_session, world.t_a2)
    assert client.post("/teams/join", json={"join_code": code}, headers=world.b_headers).status_code == 201

    # Act
    scores = client.get(f"/teams/{world.t_a2}/scores", headers=world.b_headers)
    songs = client.get(f"/teams/{world.t_a2}/songs", headers=world.b_headers)

    # Assert
    assert (scores.status_code, scores.json()) == (200, [])
    assert (songs.status_code, songs.json()) == (403, LEADER_ONLY_BODY)


# AC-9
def test_joining_a_team_already_belonged_to_should_return_409_and_add_nothing_AC_9(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    code = _team_code(db_session, world.t_a)
    before = _membership_count(db_session)

    # Act
    response = client.post("/teams/join", json={"join_code": code}, headers=world.a_headers)

    # Assert
    assert (response.status_code, response.json()) == (
        409,
        {"detail": ALREADY_MEMBER_MESSAGE, "team_id": str(world.t_a)},
    )
    assert _membership_count(db_session) == before
    assert _membership_count(db_session, world.a_id) == 1


# AC-9 — joining twice: the second call is the 409, and the first one's membership stays a member's.
def test_joining_the_same_team_twice_should_leave_one_membership_AC_9(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    code = _team_code(db_session, world.t_a2)

    # Act
    first = client.post("/teams/join", json={"join_code": code}, headers=world.b_headers)
    second = client.post("/teams/join", json={"join_code": code}, headers=world.b_headers)

    # Assert
    assert first.status_code == 201, first.text
    assert (second.status_code, second.json()) == (
        409,
        {"detail": ALREADY_MEMBER_MESSAGE, "team_id": str(world.t_a2)},
    )
    assert _membership_count(db_session, world.b_id) == 2


# AC-9 — two joins at once: the loser passes the membership check and is stopped by the
# unique constraint instead, and that 409 has to name the team as well.
def test_losing_a_concurrent_join_should_return_the_same_409_with_the_team_id_AC_9(
    client, db_session, monkeypatch
):
    # Arrange
    world = TwoTeams(client, db_session)
    code = _team_code(db_session, world.t_a)
    before = _membership_count(db_session)
    monkeypatch.setattr("app.services.team.membership_in", lambda *_args, **_kwargs: None)

    # Act
    response = client.post("/teams/join", json={"join_code": code}, headers=world.a_headers)

    # Assert
    assert (response.status_code, response.json()) == (
        409,
        {"detail": ALREADY_MEMBER_MESSAGE, "team_id": str(world.t_a)},
    )
    assert _membership_count(db_session) == before


# AC-11 (F-3c) — the invite link's landing page re-sends the code of a team the caller
# already belongs to (as a member, in another church). The 409 body is pinned whole:
# the message and which team it is, so the page can open it, and never the code itself.
def test_rejoining_a_team_held_as_member_by_its_code_should_return_409_with_the_team_id_AC_11(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    code = _team_code(db_session, world.t_a2)
    assert client.post("/teams/join", json={"join_code": code}, headers=world.b_headers).status_code == 201
    before_all = _membership_count(db_session)
    before_b = _membership_count(db_session, world.b_id)

    # Act
    response = client.post("/teams/join", json={"join_code": f" {code.upper()} "}, headers=world.b_headers)

    # Assert
    assert (response.status_code, response.json()) == (
        409,
        {"detail": ALREADY_MEMBER_MESSAGE, "team_id": str(world.t_a2)},
    )
    assert code not in response.text
    assert _membership_count(db_session) == before_all
    assert _membership_count(db_session, world.b_id) == before_b == 2
    db_session.expire_all()
    role = db_session.scalar(
        select(Membership.role).where(Membership.user_id == world.b_id, Membership.team_id == world.t_a2)
    )
    assert role == "member"


# AC-10
def test_joining_with_a_wrong_code_should_return_403_and_add_nothing_AC_10(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    before = _membership_count(db_session)

    # Act
    response = client.post("/teams/join", json={"join_code": "zzzzzzzz"}, headers=world.b_headers)

    # Assert
    assert (response.status_code, response.json()) == (403, INVALID_JOIN_CODE_BODY)
    assert _membership_count(db_session) == before


# AC-10
def test_joining_without_a_token_should_return_401_and_add_nothing_AC_10(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    code = _team_code(db_session, world.t_a2)
    before = _membership_count(db_session)

    # Act
    response = client.post("/teams/join", json={"join_code": code})

    # Assert
    assert (response.status_code, response.json()) == (401, EXPIRED_BODY)
    assert _membership_count(db_session) == before


# AC-10 — the church's own column is no longer a code anything accepts.
def test_joining_with_the_churchs_retired_code_column_should_return_403_once_it_differs_AC_10(client, db_session):
    # Arrange — a second team's code differs from churches.join_code; the church column must not open T_A2.
    world = TwoTeams(client, db_session)
    db_session.execute(
        text("UPDATE churches SET join_code = 'qqqq7777' WHERE id = :c"), {"c": world.church_a}
    )
    db_session.commit()

    # Act
    response = client.post("/teams/join", json={"join_code": "qqqq7777"}, headers=world.b_headers)

    # Assert
    assert (response.status_code, response.json()) == (403, INVALID_JOIN_CODE_BODY)


@pytest.mark.parametrize("body", [{}, {"join_code": ""}, {"join_code": "   "}, {"join_code": "x" * 17}])
def test_joining_with_a_malformed_body_should_return_422(client, db_session, body):
    # Arrange
    world = TwoTeams(client, db_session)
    before = _membership_count(db_session)

    # Act
    response = client.post("/teams/join", json=body, headers=world.b_headers)

    # Assert
    assert response.status_code == 422, response.text
    assert _membership_count(db_session) == before


# --- AC-11: team codes ---------------------------------------------------------------


# AC-11
def test_two_teams_of_one_church_should_have_different_codes_AC_11(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)

    # Act
    codes = {_team_code(db_session, world.t_a), _team_code(db_session, world.t_a2), _team_code(db_session, world.t_b)}

    # Assert
    assert len(codes) == 3


# AC-11
def test_reading_a_teams_code_should_be_for_its_leader_only_AC_11(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    member = _join_by_signup(client, world.a, "multi-code-member@example.com")
    code = _team_code(db_session, world.t_a)

    # Act
    as_leader = client.get(f"/teams/{world.t_a}/join-code", headers=world.a_headers)
    as_member = client.get(f"/teams/{world.t_a}/join-code", headers=_headers(member))
    as_stranger = client.get(f"/teams/{world.t_a}/join-code", headers=world.b_headers)

    # Assert
    assert (as_leader.status_code, as_leader.json()) == (200, {"code": code})
    assert (as_member.status_code, as_member.json()) == (403, LEADER_ONLY_BODY)
    assert (as_stranger.status_code, as_stranger.json()) == (404, TEAM_NOT_FOUND_BODY)


# AC-11
def test_rotating_a_teams_code_should_retire_the_old_one_everywhere_AC_11(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    old = _team_code(db_session, world.t_a)
    other_team_code = _team_code(db_session, world.t_a2)

    # Act
    rotated = client.post(f"/teams/{world.t_a}/join-code", headers=world.a_headers)

    # Assert — the new code is what the route says and what the team holds.
    assert rotated.status_code == 200, rotated.text
    new = rotated.json()["code"]
    assert new != old
    assert client.get(f"/teams/{world.t_a}/join-code", headers=world.a_headers).json() == {"code": new}
    assert _team_code(db_session, world.t_a) == new
    assert _team_code(db_session, world.t_a2) == other_team_code

    # Assert — the old code opens nothing.
    stale_join = client.post("/teams/join", json={"join_code": old}, headers=world.b_headers)
    assert (stale_join.status_code, stale_join.json()) == (403, INVALID_JOIN_CODE_BODY)
    stale_signup = legacy_signup(
        client,
        {**FOUNDER_A, "email": "multi-stale@example.com", "church": world.church_a_name, "join_code": old},
    )
    assert (stale_signup.status_code, stale_signup.json()) == (403, INVALID_JOIN_CODE_BODY)

    # Assert — the new one does, both ways.
    joined = client.post("/teams/join", json={"join_code": new}, headers=world.b_headers)
    assert joined.status_code == 201, joined.text
    assert joined.json()["id"] == world.t_a
    signed_up = _join_by_signup(client, world.a, "multi-fresh@example.com", new)
    assert (signed_up["user"]["team_id"], signed_up["user"]["role"]) == (world.t_a, "member")


# AC-11
def test_rotating_a_teams_code_should_be_for_its_leader_only_AC_11(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    member = _join_by_signup(client, world.a, "multi-rotate-member@example.com")
    code = _team_code(db_session, world.t_a)

    # Act
    as_member = client.post(f"/teams/{world.t_a}/join-code", headers=_headers(member))
    as_stranger = client.post(f"/teams/{world.t_a}/join-code", headers=world.b_headers)

    # Assert
    assert (as_member.status_code, as_member.json()) == (403, LEADER_ONLY_BODY)
    assert (as_stranger.status_code, as_stranger.json()) == (404, TEAM_NOT_FOUND_BODY)
    assert _team_code(db_session, world.t_a) == code


# --- AC-12: the tablets' anonymous GET /scores ------------------------------------------


# AC-12
def test_the_anonymous_list_should_keep_its_shape_order_and_default_team_scope_AC_12(
    client, db_session, monkeypatch
):
    # Arrange — X next week first, then Y and Z this week, reordered to Z, Y:
    # created order [X, Y, Z], list_filed_scores order [Z, Y, X].
    world = TwoTeams(client, db_session)
    _, x = _upload_and_place(client, world.a_headers, "다음 주 X", NEXT_WEEK)
    _, y = _upload_and_place(client, world.a_headers, "이번 주 Y", WEEK)
    _, z = _upload_and_place(client, world.a_headers, "이번 주 Z", WEEK)
    reordered = client.patch(
        f"/weeks/{WEEK.isoformat()}/conti/order",
        json={"items": [{"score_id": z}, {"score_id": y}]},
        headers=world.a_headers,
    )
    assert reordered.status_code == 200, reordered.text
    # The church's second team has a song of its own, and A now belongs to both teams.
    second = _join_by_signup(client, world.a, "multi-anon-second@example.com")
    _move_to_team(db_session, second["user"]["id"], world.t_a2, "leader")
    _upload_and_place(client, _headers(second), "둘째 팀 곡", WEEK)
    _add_membership(db_session, world.a_id, world.t_a2, "leader")
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", world.church_a)
    db_session.expire_all()
    created_order = [
        row[0]
        for row in db_session.execute(
            select(Score.id).where(Score.id.in_([x, y, z])).order_by(Score.created_at, Score.id)
        )
    ]

    # Act
    response = client.get("/scores")

    # Assert
    assert response.status_code == 200, response.text
    items = response.json()
    assert [item["id"] for item in items] == [z, y, x]
    assert created_order == [x, y, z]
    assert [set(item) for item in items] == [SCORE_KEYS] * 3
    assert [(item["title"], item["week_of"], item["church_id"]) for item in items] == [
        ("이번 주 Z", WEEK.isoformat(), world.church_a),
        ("이번 주 Y", WEEK.isoformat(), world.church_a),
        ("다음 주 X", NEXT_WEEK.isoformat(), world.church_a),
    ]


# AC-12 — the team-path list answers in the same order and shape as the old one.
def test_a_team_scores_list_should_answer_in_the_same_order_as_the_anonymous_list_AC_12(
    client, db_session, monkeypatch
):
    # Arrange
    world = TwoTeams(client, db_session)
    _, x = _upload_and_place(client, world.a_headers, "다음 주 X", NEXT_WEEK)
    _, y = _upload_and_place(client, world.a_headers, "이번 주 Y", WEEK)
    _, z = _upload_and_place(client, world.a_headers, "이번 주 Z", WEEK)
    reordered = client.patch(
        f"/teams/{world.t_a}/weeks/{WEEK.isoformat()}/conti/order",
        json={"items": [{"score_id": z}, {"score_id": y}]},
        headers=world.a_headers,
    )
    assert reordered.status_code == 200, reordered.text
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", world.church_a)

    # Act
    team_list = client.get(f"/teams/{world.t_a}/scores", headers=world.a_headers)
    anonymous = client.get("/scores")

    # Assert
    assert team_list.status_code == 200, team_list.text
    assert [item["id"] for item in team_list.json()] == [z, y, x] == [item["id"] for item in anonymous.json()]
    assert [set(item) for item in team_list.json()] == [SCORE_KEYS] * 3


# --- AC-13: the old routes for an account in two teams -----------------------------------


def _legacy_calls(client, headers: dict, song_id: str) -> dict:
    return {
        "GET /songs": client.get("/songs", headers=headers),
        "GET /scores": client.get("/scores", headers=headers),
        "GET /weeks/conti": client.get(f"/weeks/{WEEK.isoformat()}/conti", headers=headers),
        "PATCH /songs": client.patch(f"/songs/{song_id}", json={"title": "바뀐 제목"}, headers=headers),
        "POST /auth/church/join-code": client.post("/auth/church/join-code", headers=headers),
        "GET /auth/me": client.get("/auth/me", headers=headers),
    }


# AC-13
def test_the_old_routes_should_return_409_and_change_nothing_for_an_account_in_two_teams_AC_13(
    client, db_session
):
    # Arrange
    world = TwoTeams(client, db_session)
    song_id, _ = _upload_and_place(client, world.a_headers, "원래 제목")
    _add_membership(db_session, world.a_id, world.t_a2, "leader")
    code_before = _team_code(db_session, world.t_a)

    # Act
    responses = _legacy_calls(client, world.a_headers, song_id)

    # Assert
    assert {name: (r.status_code, r.json()) for name, r in responses.items()} == {
        name: (409, TEAM_CHOICE_BODY) for name in responses
    }
    assert _song_titles(db_session, world.t_a) == ["원래 제목"]
    assert _team_code(db_session, world.t_a) == code_before
    on_team_path = client.get(f"/teams/{world.t_a}/songs", headers=world.a_headers)
    assert on_team_path.status_code == 200, on_team_path.text
    assert [song["title"] for song in on_team_path.json()] == ["원래 제목"]


# AC-13
def test_the_old_routes_should_answer_as_before_for_an_account_in_one_team_AC_13(client, db_session):
    # Arrange — B, one membership, with T_A2 present in A's church to tempt a wrong pick.
    world = TwoTeams(client, db_session)
    song_id, score_id = _upload_and_place(client, world.b_headers, "원래 제목")

    # Act
    responses = _legacy_calls(client, world.b_headers, song_id)

    # Assert
    assert {name: r.status_code for name, r in responses.items()} == {name: 200 for name in responses}
    assert [item["id"] for item in responses["GET /scores"].json()] == [score_id]
    assert responses["PATCH /songs"].json()["title"] == "바뀐 제목"
    me = responses["GET /auth/me"].json()
    assert (me["user"]["team_id"], me["user"]["role"]) == (world.t_b, "leader")
    assert me["church"]["code"] == responses["POST /auth/church/join-code"].json()["code"]


# AC-13 — which team's role would decide a 403 cannot be told, so the 409 comes first.
def test_an_old_leader_only_route_should_return_409_not_403_for_a_member_of_two_teams_AC_13(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    member = _join_by_signup(client, world.a, "multi-two-member@example.com")
    _add_membership(db_session, member["user"]["id"], world.t_a2, "member")

    # Act
    upload = client.post("/songs", json=_new_song_body("팀원 곡"), headers=_headers(member))
    scores = client.get("/scores", headers=_headers(member))

    # Assert
    assert (upload.status_code, upload.json()) == (409, TEAM_CHOICE_BODY)
    assert (scores.status_code, scores.json()) == (409, TEAM_CHOICE_BODY)
    assert _song_titles(db_session, world.t_a) == []


# AC-13 — the 409 is about the account, so the same answer comes back whichever team was joined first.
def test_the_old_routes_should_409_whatever_the_membership_order_AC_13(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "leader", created_at=dt.datetime(2020, 1, 1))

    # Act
    response = client.get("/songs", headers=world.a_headers)

    # Assert
    assert (response.status_code, response.json()) == (409, TEAM_CHOICE_BODY)


def test_auth_me_should_still_return_404_for_an_account_without_a_membership(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    db_session.execute(text("DELETE FROM memberships WHERE user_id = :u"), {"u": world.a_id})
    db_session.commit()
    db_session.expire_all()

    # Act
    response = client.get("/auth/me", headers=world.a_headers)

    # Assert
    assert (response.status_code, response.json()) == (404, CHURCH_MISSING_BODY)


# A password belongs to the person, not to a team: two memberships do not block changing it.
def test_changing_the_password_should_work_for_an_account_in_two_teams(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "member")

    # Act
    response = client.post(
        "/auth/password",
        json={"current_password": PASSWORD, "new_password": "Password2"},
        headers=world.a_headers,
    )

    # Assert
    assert response.status_code == 204, response.text
    login = client.post("/auth/login", json={"email": FOUNDER_A["email"], "password": "Password2"})
    assert login.status_code == 200, login.text


# --- AC-14 / AC-15: the old signup and rotation now speak team codes -----------------------


# AC-15
def test_the_old_rotation_should_change_the_single_teams_code_everywhere_it_is_read_AC_15(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    old = _team_code(db_session, world.t_a)
    other = _team_code(db_session, world.t_a2)

    # Act
    rotated = client.post("/auth/church/join-code", headers=world.a_headers)

    # Assert
    assert rotated.status_code == 200, rotated.text
    new = rotated.json()["code"]
    assert new != old
    assert client.get("/auth/me", headers=world.a_headers).json()["church"]["code"] == new
    assert client.get(f"/teams/{world.t_a}/join-code", headers=world.a_headers).json() == {"code": new}
    assert _team_code(db_session, world.t_a) == new
    assert _team_code(db_session, world.t_a2) == other


# AC-15 — a member of one team still may not rotate, with the old wording.
def test_the_old_rotation_should_still_refuse_a_member_AC_15(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    member = _join_by_signup(client, world.a, "multi-old-rotate@example.com")
    code = _team_code(db_session, world.t_a)

    # Act
    response = client.post("/auth/church/join-code", headers=_headers(member))

    # Assert
    assert (response.status_code, response.json()) == (403, {"detail": "교회 리더만 초대 코드를 관리할 수 있습니다."})
    assert _team_code(db_session, world.t_a) == code


# --- AC-22: login and refresh for an account in two teams -----------------------------------


# AC-22
def test_refreshing_should_work_for_an_account_in_two_teams_and_reach_either_team_AC_22(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "leader")

    # Act
    refreshed = client.post("/auth/refresh", json={"refresh_token": world.a["tokens"]["refresh_token"]})

    # Assert
    assert refreshed.status_code == 200, refreshed.text
    fresh = _bearer(refreshed.json()["access_token"])
    second = client.get(f"/teams/{world.t_a2}/songs", headers=fresh)
    assert (second.status_code, second.json()) == (200, [])
    assert client.get(f"/teams/{world.t_a}/songs", headers=fresh).status_code == 200


# AC-22
def test_logging_in_should_work_for_an_account_in_two_teams_and_name_the_oldest_membership_AC_22(
    client, db_session
):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "leader")

    # Act
    login = client.post("/auth/login", json={"email": FOUNDER_A["email"], "password": PASSWORD})

    # Assert
    assert login.status_code == 200, login.text
    body = login.json()
    assert (body["user"]["team_id"], body["user"]["role"], body["church"]["id"]) == (
        world.t_a,
        "leader",
        world.church_a,
    )
    # Login never carries the join code, even for a leader (only signup reveals it).
    assert body["church"]["code"] is None
    second = client.get(f"/teams/{world.t_a2}/songs", headers=_headers(body))
    assert (second.status_code, second.json()) == (200, [])


# AC-22 — "oldest" is the membership's created_at, not which row the account got first.
def test_logging_in_should_name_a_backdated_membership_as_the_oldest_AC_22(client, db_session):
    # Arrange
    world = TwoTeams(client, db_session)
    _add_membership(db_session, world.a_id, world.t_a2, "member", created_at=dt.datetime(2020, 1, 1))

    # Act
    login = client.post("/auth/login", json={"email": FOUNDER_A["email"], "password": PASSWORD})

    # Assert
    assert login.status_code == 200, login.text
    body = login.json()
    assert (body["user"]["team_id"], body["user"]["role"]) == (world.t_a2, "member")
    assert body["church"]["code"] is None
    # The login body names a team, but the data scope still comes from the path.
    assert client.get(f"/teams/{world.t_a}/songs", headers=_headers(body)).status_code == 200
