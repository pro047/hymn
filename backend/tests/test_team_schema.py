"""People and data under two roots: an account belongs to a team, a team to a church (F-1).

Every case that checks a boundary runs on a church founded through the API, or
on a second team inside one church. A church that migration brought over has a
default team whose id is the church's own, and there code that still filters
on church_id passes by accident — only a team id that differs from its
church's can tell the two apart.
"""

from datetime import date, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError

from app.deps import SESSION_EXPIRED_MESSAGE
from app.models import Church, Conti, Membership, RefreshToken, Score, Song, Team, User
from app.services.auth import _encode_token, decode_token

PASSWORD = "Password1"
FOUNDER = {
    "name": "founder",
    "email": "team-founder@example.com",
    "password": PASSWORD,
    "church": "Team Schema Church",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}
OTHER_FOUNDER = {**FOUNDER, "email": "team-other@example.com", "church": "Other Team Church"}
EXPIRED_BODY = {"detail": SESSION_EXPIRED_MESSAGE}
FOREIGN_KEY_BODY = {"detail": "잘못된 파일 경로입니다."}
INVALID_JOIN_CODE_BODY = {"detail": "초대 코드가 올바르지 않습니다. 교회 리더에게 확인해 주세요."}
SCORE_KEYS = {"church_id", "created_at", "download_url", "file_uri", "file_url", "id", "song_id", "title", "week_of"}


def default_team_of(session, church_id: str):
    # Imported here: while app/services/team.py does not exist, ruff files a
    # top-level import of it as third-party, and the order would flip once it does.
    from app.services.team import default_team_of as find

    return find(session, church_id)


def _default_team_name() -> str:
    from app.services.team import DEFAULT_TEAM_NAME

    return DEFAULT_TEAM_NAME


def _sunday(weeks_ahead: int) -> date:
    today = date.today()
    this_sunday = today - timedelta(days=(today.weekday() + 1) % 7)
    return this_sunday + timedelta(weeks=weeks_ahead + 1)


WEEK = _sunday(0)
NEXT_WEEK = _sunday(1)


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _headers(body: dict) -> dict:
    return _bearer(body["tokens"]["access_token"])


def _signup(client, payload: dict = FOUNDER, **overrides) -> dict:
    response = client.post("/auth/signup", json={**payload, **overrides})
    assert response.status_code == 201, response.text
    return response.json()


def _join(client, founder: dict, email: str) -> dict:
    return _signup(
        client, FOUNDER, email=email, church=founder_church_name(founder), join_code=founder["church"]["code"]
    )


def founder_church_name(founder: dict) -> str:
    return founder["church"]["name"]


def _second_team_leader(client, db_session, founder: dict, email: str) -> tuple[dict, str]:
    """A leader of a team in the founder's church that is not its default team.

    Joins through the invite code (which lands in the default team as a
    member), then moves that account's one membership to a new team and makes
    it the leader there. No route does this yet (F4); the database does.
    """
    joined = _join(client, founder, email)
    team = Team(id=str(uuid4()), church_id=founder["user"]["church_id"], name="2부 찬양팀", is_default=False)
    db_session.add(team)
    db_session.flush()
    membership = db_session.scalars(select(Membership).where(Membership.user_id == joined["user"]["id"])).one()
    membership.team_id = team.id
    membership.role = "leader"
    db_session.commit()
    return joined, team.id


def _upload(client, headers: dict, title: str) -> dict:
    response = client.post(
        "/songs", json={"title": title, "filename": "score.png", "content_type": "image/png"}, headers=headers
    )
    assert response.status_code == 201, response.text
    return response.json()


def _place(client, headers: dict, song_id: str, week: date) -> str:
    response = client.post(f"/songs/{song_id}/usages", json={"week_of": week.isoformat()}, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()["score_id"]


def _upload_and_place(client, headers: dict, title: str, week: date = WEEK) -> tuple[str, str]:
    song_id = _upload(client, headers, title)["song_id"]
    return song_id, _place(client, headers, song_id, week)


def _order_of(db_session, score_ids: list[str]) -> list[int | None]:
    db_session.expire_all()
    return [db_session.get(Score, score_id).order_no for score_id in score_ids]


def _count(db_session, sql: str, **params) -> int:
    return db_session.execute(text(sql), params).scalar_one()


# --- constraints -----------------------------------------------------------


def _team(db_session, church_id: str, *, is_default: bool = False) -> Team:
    team = Team(id=str(uuid4()), church_id=church_id, name=f"team-{uuid4().hex[:6]}", is_default=is_default)
    db_session.add(team)
    db_session.flush()
    return team


# AC-1 — F-2 lets an account hold several teams; what stays refused is a second
# membership in the same team (uq_memberships_user_team).
def test_giving_an_account_a_second_membership_in_the_same_team_should_raise_integrity_error_AC_1(
    client, db_session
):
    # Arrange
    founder = _signup(client)

    # Act / Assert
    db_session.add(
        Membership(id=str(uuid4()), user_id=founder["user"]["id"], team_id=founder["user"]["team_id"], role="member")
    )
    with pytest.raises(IntegrityError, match="uq_memberships_user_team"):
        db_session.flush()


# AC-2
def test_a_second_conti_for_the_same_team_and_sunday_should_raise_integrity_error_AC_2(client, db_session):
    # Arrange
    founder = _signup(client)
    team_id = founder["user"]["team_id"]
    db_session.add(Conti(id=str(uuid4()), team_id=team_id, week_of=WEEK))
    db_session.flush()

    # Act / Assert
    db_session.add(Conti(id=str(uuid4()), team_id=team_id, week_of=WEEK))
    with pytest.raises(IntegrityError, match="uq_contis_team_week_of"):
        db_session.flush()


# AC-2 — the uniqueness is per team: another team's conti on the same Sunday is its own row.
def test_two_teams_should_each_have_a_conti_on_the_same_sunday_AC_2(client, db_session):
    # Arrange
    founder = _signup(client)
    other_team = _team(db_session, founder["user"]["church_id"])

    # Act
    db_session.add(Conti(id=str(uuid4()), team_id=founder["user"]["team_id"], week_of=WEEK))
    db_session.add(Conti(id=str(uuid4()), team_id=other_team.id, week_of=WEEK))
    db_session.flush()

    # Assert
    assert db_session.scalar(select(func.count()).select_from(Conti).where(Conti.week_of == WEEK)) == 2


def _score(team_id: str, conti_id: str | None) -> Score:
    return Score(
        id=str(uuid4()),
        team_id=team_id,
        conti_id=conti_id,
        title="은혜",
        file_url="https://bucket/x.png",
        file_uri=f"scores/{team_id}/x.png",
    )


# AC-3
def test_a_usage_on_another_teams_conti_should_raise_integrity_error_AC_3(client, db_session):
    # Arrange
    founder = _signup(client)
    other_team = _team(db_session, founder["user"]["church_id"])
    conti = Conti(id=str(uuid4()), team_id=founder["user"]["team_id"], week_of=WEEK)
    db_session.add(conti)
    db_session.flush()

    # Act / Assert
    db_session.add(_score(other_team.id, conti.id))
    with pytest.raises(IntegrityError, match="fk_scores_conti_team"):
        db_session.flush()


# AC-3 — a library-only usage (no Sunday) needs nothing but its team.
def test_a_usage_without_a_conti_should_insert_with_only_its_team_AC_3(client, db_session):
    # Arrange
    founder = _signup(client)
    score = _score(founder["user"]["team_id"], None)

    # Act
    db_session.add(score)
    db_session.flush()

    # Assert
    db_session.expire_all()
    stored = db_session.get(Score, score.id)
    assert (stored.team_id, stored.conti_id, stored.order_no, stored.starts_new_page, stored.week_of) == (
        founder["user"]["team_id"],
        None,
        None,
        False,
        None,
    )


def test_a_second_default_team_in_one_church_should_raise_integrity_error(client, db_session):
    # Arrange — signup already made the church's default team.
    founder = _signup(client)

    # Act / Assert
    db_session.add(Team(id=str(uuid4()), church_id=founder["user"]["church_id"], name="또", is_default=True))
    with pytest.raises(IntegrityError, match="uq_teams_one_default_per_church"):
        db_session.flush()


def test_a_church_should_take_any_number_of_non_default_teams(client, db_session):
    # Arrange
    founder = _signup(client)
    church_id = founder["user"]["church_id"]

    # Act
    _team(db_session, church_id)
    _team(db_session, church_id)

    # Assert
    assert db_session.scalar(select(func.count()).select_from(Team).where(Team.church_id == church_id)) == 3


# --- signup, /auth/me, tokens ------------------------------------------------


# AC-5
def test_founding_a_church_should_make_one_default_team_with_its_own_id_and_a_leader_membership_AC_5(
    client, db_session
):
    # Act
    body = _signup(client)

    # Assert
    church_id = body["user"]["church_id"]
    teams = db_session.scalars(select(Team).where(Team.church_id == church_id)).all()
    assert [(t.is_default, t.name) for t in teams] == [(True, "찬양팀")]
    assert _default_team_name() == "찬양팀"
    team = teams[0]
    assert team.id != church_id
    memberships = db_session.scalars(select(Membership).where(Membership.user_id == body["user"]["id"])).all()
    assert [(m.team_id, m.role) for m in memberships] == [(team.id, "leader")]
    assert (body["user"]["team_id"], body["user"]["role"], body["church"]["id"]) == (team.id, "leader", church_id)
    assert default_team_of(db_session, church_id).id == team.id


def test_two_founded_churches_should_each_get_a_different_default_team(client, db_session):
    # Act
    first = _signup(client)
    second = _signup(client, OTHER_FOUNDER)

    # Assert
    assert first["user"]["team_id"] != second["user"]["team_id"]
    assert default_team_of(db_session, first["user"]["church_id"]).id == first["user"]["team_id"]
    assert default_team_of(db_session, second["user"]["church_id"]).id == second["user"]["team_id"]


# AC-6
def test_joining_with_the_invite_code_should_add_a_member_to_the_default_team_and_no_team_AC_6(client, db_session):
    # Arrange
    founder = _signup(client)
    church_id = founder["user"]["church_id"]

    # Act
    joined = _join(client, founder, "team-member@example.com")

    # Assert
    assert db_session.scalar(select(func.count()).select_from(Team).where(Team.church_id == church_id)) == 1
    memberships = db_session.scalars(select(Membership).where(Membership.user_id == joined["user"]["id"])).all()
    assert [(m.team_id, m.role) for m in memberships] == [(founder["user"]["team_id"], "member")]
    assert (joined["user"]["team_id"], joined["user"]["role"], joined["user"]["church_id"]) == (
        founder["user"]["team_id"],
        "member",
        church_id,
    )


# AC-6
def test_joining_with_a_wrong_invite_code_should_return_403_and_add_no_membership_AC_6(client, db_session):
    # Arrange
    founder = _signup(client)

    # Act
    response = client.post(
        "/auth/signup",
        json={**FOUNDER, "email": "team-wrong@example.com", "join_code": "zzzzzzzz"},
    )

    # Assert
    assert response.status_code == 403, response.text
    assert response.json() == INVALID_JOIN_CODE_BODY
    assert db_session.scalar(select(func.count()).select_from(Membership)) == 1
    assert db_session.scalar(select(func.count()).select_from(User).where(User.email == "team-wrong@example.com")) == 0
    assert founder["user"]["team_id"]


# AC-7
@pytest.mark.parametrize("who", ["leader", "member"])
def test_auth_me_should_repeat_the_signup_answer_and_name_the_team_AC_7(client, db_session, who):
    # Arrange
    founder = _signup(client)
    body = founder if who == "leader" else _join(client, founder, "team-me@example.com")

    # Act
    response = client.get("/auth/me", headers=_headers(body))

    # Assert
    assert response.status_code == 200, response.text
    me = response.json()
    membership = db_session.scalars(select(Membership).where(Membership.user_id == body["user"]["id"])).one()
    assert me["user"]["team_id"] == membership.team_id == body["user"]["team_id"]
    assert (me["user"]["role"], me["user"]["church_id"]) == (body["user"]["role"], body["user"]["church_id"])
    assert me["church"] == body["church"]
    if who == "leader":
        assert me["church"]["code"] == founder["church"]["code"] is not None
    else:
        assert me["church"]["code"] is None


def _old_shape_access_token(body: dict) -> str:
    """The access token a pre-F-1 deploy issued: no team_id claim, still signed and unexpired."""
    claims = decode_token(body["tokens"]["access_token"])
    return _encode_token({key: claims[key] for key in ("sub", "church_id", "role", "type", "tv")}, expires_in=600)


# AC-8
@pytest.mark.parametrize("path", ["/songs", "/auth/me", "/scores"])
def test_an_access_token_without_team_id_should_return_401_AC_8(client, monkeypatch, path):
    # Arrange
    body = _signup(client)
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", body["user"]["church_id"])
    old = _old_shape_access_token(body)

    # Act
    response = client.get(path, headers=_bearer(old))

    # Assert
    assert response.status_code == 401, response.text
    assert response.json() == EXPIRED_BODY


# AC-8
def test_a_refresh_token_without_team_id_should_return_401_AC_8(client):
    # Arrange — the real token's own jti, so only the missing claim can be the reason.
    body = _signup(client)
    claims = decode_token(body["tokens"]["refresh_token"])
    old = _encode_token({key: claims[key] for key in ("sub", "church_id", "type", "jti")}, expires_in=600)

    # Act
    response = client.post("/auth/refresh", json={"refresh_token": old})

    # Assert
    assert response.status_code == 401, response.text


# AC-8
def test_tokens_should_carry_team_id_and_a_fresh_login_should_work_again_AC_8(client):
    # Arrange
    body = _signup(client)
    assert client.get("/songs", headers=_bearer(_old_shape_access_token(body))).status_code == 401

    # Act
    login = client.post("/auth/login", json={"email": FOUNDER["email"], "password": PASSWORD})

    # Assert
    assert login.status_code == 200, login.text
    fresh = login.json()
    assert decode_token(fresh["tokens"]["access_token"])["team_id"] == body["user"]["team_id"]
    assert decode_token(fresh["tokens"]["refresh_token"])["team_id"] == body["user"]["team_id"]
    assert fresh["user"]["team_id"] == body["user"]["team_id"]
    assert client.get("/songs", headers=_headers(fresh)).status_code == 200


def test_an_account_whose_membership_is_gone_should_get_401_on_a_data_route(client, db_session):
    # Arrange
    body = _signup(client)
    db_session.execute(text("DELETE FROM memberships WHERE user_id = :id"), {"id": body["user"]["id"]})
    db_session.commit()
    db_session.expire_all()

    # Act
    response = client.get("/songs", headers=_headers(body))

    # Assert
    assert response.status_code == 401, response.text
    assert response.json() == EXPIRED_BODY


# --- object keys -------------------------------------------------------------


# AC-10
def test_a_key_under_another_team_of_the_same_church_should_be_refused_and_change_nothing_AC_10(
    client, db_session
):
    # Arrange
    founder = _signup(client)
    owner = _headers(founder)
    song_id, score_id = _upload_and_place(client, owner, "은혜")
    _, other_team_id = _second_team_leader(client, db_session, founder, "team-second@example.com")
    foreign = f"scores/{other_team_id}/x.png"
    before_score = client.get(f"/scores/{score_id}", headers=owner).json()
    before_song = next(s for s in client.get("/songs", headers=owner).json() if s["song_id"] == song_id)

    # Act
    responses = [
        client.patch(f"/scores/{score_id}", json={"file_uri": foreign}, headers=owner),
        client.put(f"/scores/{score_id}/edit", json={"edited_file_uri": foreign, "edit_doc": {}}, headers=owner),
        client.patch(f"/songs/{song_id}", json={"file_uri": foreign}, headers=owner),
    ]

    # Assert
    assert [(r.status_code, r.json()) for r in responses] == [(400, FOREIGN_KEY_BODY)] * 3
    assert client.get(f"/scores/{score_id}", headers=owner).json() == before_score
    assert client.get(f"/scores/{score_id}/edit", headers=owner).json()["edited_file_uri"] is None
    after_song = next(s for s in client.get("/songs", headers=owner).json() if s["song_id"] == song_id)
    assert after_song == before_song


# AC-10 — the other side of the same check: a key under the caller's own team goes in.
def test_a_key_under_the_callers_own_team_should_be_accepted_AC_10(client):
    # Arrange
    founder = _signup(client)
    owner = _headers(founder)
    song_id, score_id = _upload_and_place(client, owner, "은혜")
    own = f"scores/{founder['user']['team_id']}/own.png"

    # Act
    patched_score = client.patch(f"/scores/{score_id}", json={"file_uri": own}, headers=owner)
    saved_edit = client.put(
        f"/scores/{score_id}/edit", json={"edited_file_uri": own, "edit_doc": {}}, headers=owner
    )
    patched_song = client.patch(f"/songs/{song_id}", json={"file_uri": own}, headers=owner)

    # Assert
    assert patched_score.status_code == 200, patched_score.text
    assert patched_score.json()["file_uri"] == own
    assert saved_edit.status_code == 200, saved_edit.text
    assert saved_edit.json()["edited_file_uri"] == own
    assert patched_song.status_code == 200, patched_song.text
    assert patched_song.json()["file_uri"] == own


# AC-10 — the church id is no longer a key's owner once it differs from the team's.
def test_a_key_under_the_church_id_should_be_refused_when_the_team_id_differs_AC_10(client):
    # Arrange
    founder = _signup(client)
    owner = _headers(founder)
    _, score_id = _upload_and_place(client, owner, "은혜")
    church_key = f"scores/{founder['user']['church_id']}/x.png"

    # Act
    response = client.patch(f"/scores/{score_id}", json={"file_uri": church_key}, headers=owner)

    # Assert
    assert (response.status_code, response.json()) == (400, FOREIGN_KEY_BODY)


# AC-11
def test_every_minted_key_should_sit_under_the_callers_team_AC_11(client):
    # Arrange
    founder = _signup(client)
    owner = _headers(founder)
    team_id, church_id = founder["user"]["team_id"], founder["user"]["church_id"]
    assert team_id != church_id
    uploaded = _upload(client, owner, "은혜")
    score_id = _place(client, owner, uploaded["song_id"], WEEK)
    upload_body = {"filename": "rescan.png", "content_type": "image/png"}

    # Act
    keys = [
        uploaded["s3_key"],
        client.post(f"/scores/{score_id}/file", json=upload_body, headers=owner).json()["s3_key"],
        client.post(f"/scores/{score_id}/edited-file", headers=owner).json()["s3_key"],
        client.post(f"/songs/{uploaded['song_id']}/file", json=upload_body, headers=owner).json()["s3_key"],
    ]

    # Assert
    assert [key.split("/")[:2] for key in keys] == [["scores", team_id]] * 4


# --- ordering ----------------------------------------------------------------


# AC-12
def test_two_teams_of_one_church_should_number_the_same_sunday_independently_AC_12(client, db_session):
    # Arrange
    founder = _signup(client)
    team_a = _headers(founder)
    second, _ = _second_team_leader(client, db_session, founder, "team-b@example.com")
    team_b = _headers(second)

    # Act
    a_first = _upload_and_place(client, team_a, "A 하나")[1]
    a_second = _upload_and_place(client, team_a, "A 둘")[1]
    b_first = _upload_and_place(client, team_b, "B 하나")[1]
    b_second = _upload_and_place(client, team_b, "B 둘")[1]
    a_third = _upload_and_place(client, team_a, "A 셋")[1]

    # Assert
    assert _order_of(db_session, [a_first, a_second, a_third]) == [1, 2, 3]
    assert _order_of(db_session, [b_first, b_second]) == [1, 2]
    a_conti = client.get(f"/weeks/{WEEK}/conti", headers=team_a).json()
    assert [item["score_id"] for page in a_conti["pages"] for item in page] == [a_first, a_second, a_third]
    b_conti = client.get(f"/weeks/{WEEK}/conti", headers=team_b).json()
    assert [item["score_id"] for page in b_conti["pages"] for item in page] == [b_first, b_second]


def test_moving_a_usage_to_another_sunday_should_put_it_at_the_end_of_that_conti(client, db_session):
    # Arrange
    founder = _signup(client)
    owner = _headers(founder)
    later = _upload_and_place(client, owner, "다음 주 하나", NEXT_WEEK)[1]
    moving = _upload_and_place(client, owner, "옮길 곡", WEEK)[1]
    staying = _upload_and_place(client, owner, "남는 곡", WEEK)[1]

    # Act
    response = client.patch(f"/scores/{moving}", json={"week_of": NEXT_WEEK.isoformat()}, headers=owner)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json()["week_of"] == NEXT_WEEK.isoformat()
    assert _order_of(db_session, [later, moving]) == [1, 2]
    db_session.expire_all()
    moved = db_session.get(Score, moving)
    assert (moved.conti.week_of, moved.conti.team_id) == (NEXT_WEEK, founder["user"]["team_id"])
    assert db_session.get(Score, staying).week_of == WEEK


# --- anonymous GET /scores -----------------------------------------------------


# AC-13
def test_the_anonymous_list_should_show_only_the_default_team_of_the_configured_church_AC_13(
    client, db_session, monkeypatch
):
    # Arrange
    founder = _signup(client)
    _, default_usage = _upload_and_place(client, _headers(founder), "기본 팀 곡")
    second, _ = _second_team_leader(client, db_session, founder, "team-anon@example.com")
    _upload_and_place(client, _headers(second), "둘째 팀 곡")
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", founder["user"]["church_id"])

    # Act
    response = client.get("/scores")

    # Assert
    assert response.status_code == 200, response.text
    items = response.json()
    assert [item["id"] for item in items] == [default_usage]
    assert [set(item) for item in items] == [SCORE_KEYS]
    assert [(item["week_of"], item["church_id"], item["title"]) for item in items] == [
        (WEEK.isoformat(), founder["user"]["church_id"], "기본 팀 곡")
    ]


# AC-13
def test_the_anonymous_list_should_return_503_when_no_church_is_configured_AC_13(client, monkeypatch):
    # Arrange
    _signup(client)
    monkeypatch.delenv("ANONYMOUS_SCORES_CHURCH_ID", raising=False)

    # Act
    response = client.get("/scores")

    # Assert
    assert response.status_code == 503, response.text


# AC-13
def test_the_anonymous_list_should_be_empty_for_a_church_without_a_default_team_AC_13(
    client, db_session, monkeypatch
):
    # Arrange — a church row with usages under a non-default team only.
    church = Church(id=str(uuid4()), name="팀 없는 교회", address="Seoul")
    db_session.add(church)
    db_session.flush()
    team = _team(db_session, church.id)
    conti = Conti(id=str(uuid4()), team_id=team.id, week_of=WEEK)
    db_session.add(conti)
    db_session.flush()
    db_session.add(_score(team.id, conti.id))
    db_session.commit()
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", church.id)

    # Act
    response = client.get("/scores")

    # Assert
    assert (response.status_code, response.json()) == (200, [])
    assert default_team_of(db_session, church.id) is None


# --- deletion ------------------------------------------------------------------


def _church_with_data(client) -> dict:
    """A founded church whose leader and member each own a session, with a song on a Sunday."""
    founder = _signup(client)
    member = _join(client, founder, "team-del-member@example.com")
    _upload_and_place(client, _headers(founder), "은혜")
    return {"founder": founder, "member": member}


def _team_rows(db_session, team_id: str) -> dict:
    return {
        table: _count(db_session, f"SELECT count(*) FROM {table} WHERE team_id = :t", t=team_id)
        for table in ("memberships", "songs", "contis", "scores")
    }


def _assert_church_gone_and_accounts_kept(db_session, world: dict) -> None:
    church_id = world["founder"]["user"]["church_id"]
    team_id = world["founder"]["user"]["team_id"]
    user_ids = [world["founder"]["user"]["id"], world["member"]["user"]["id"]]
    assert _count(db_session, "SELECT count(*) FROM teams WHERE church_id = :c", c=church_id) == 0
    assert _team_rows(db_session, team_id) == {"memberships": 0, "songs": 0, "contis": 0, "scores": 0}
    kept = db_session.execute(
        text("SELECT id, church_id FROM users WHERE id = ANY(:ids) ORDER BY email"), {"ids": user_ids}
    ).all()
    assert sorted(kept) == sorted((user_id, None) for user_id in user_ids)
    assert _count(db_session, "SELECT count(*) FROM refresh_tokens WHERE user_id = ANY(:ids)", ids=user_ids) == 2


# AC-14
def test_deleting_a_church_through_the_orm_should_take_its_teams_and_data_but_keep_the_accounts_AC_14(
    client, db_session
):
    # Arrange
    world = _church_with_data(client)
    assert _team_rows(db_session, world["founder"]["user"]["team_id"]) == {
        "memberships": 2,
        "songs": 1,
        "contis": 1,
        "scores": 1,
    }

    # Act
    db_session.expire_all()
    db_session.delete(db_session.get(Church, world["founder"]["user"]["church_id"]))
    db_session.commit()

    # Assert
    _assert_church_gone_and_accounts_kept(db_session, world)


# AC-15
def test_deleting_a_church_with_raw_sql_should_match_the_orm_delete_AC_15(client, db_session):
    # Arrange
    world = _church_with_data(client)

    # Act
    db_session.execute(text("DELETE FROM churches WHERE id = :c"), {"c": world["founder"]["user"]["church_id"]})
    db_session.commit()

    # Assert
    _assert_church_gone_and_accounts_kept(db_session, world)


# AC-16
@pytest.mark.parametrize("how", ["orm", "sql"])
def test_deleting_an_account_should_take_its_membership_and_tokens_and_keep_the_teams_data_AC_16(
    client, db_session, how
):
    # Arrange — the founder uploaded and placed the song; the member is the one who stays.
    world = _church_with_data(client)
    founder_id = world["founder"]["user"]["id"]
    team_id = world["founder"]["user"]["team_id"]

    # Act
    if how == "orm":
        db_session.expire_all()
        db_session.delete(db_session.get(User, founder_id))
    else:
        db_session.execute(text("DELETE FROM users WHERE id = :u"), {"u": founder_id})
    db_session.commit()

    # Assert
    db_session.expire_all()
    assert _count(db_session, "SELECT count(*) FROM memberships WHERE user_id = :u", u=founder_id) == 0
    tokens = select(func.count()).select_from(RefreshToken).where(RefreshToken.user_id == founder_id)
    assert db_session.scalar(tokens) == 0
    assert _team_rows(db_session, team_id) == {"memberships": 1, "songs": 1, "contis": 1, "scores": 1}
    assert [song.uploader_id for song in db_session.scalars(select(Song).where(Song.team_id == team_id))] == [None]
    assert [score.uploader_id for score in db_session.scalars(select(Score).where(Score.team_id == team_id))] == [None]
