"""Signup makes the account and nothing else (F-3a).

Before this, one POST /auth/signup founded or joined a church in the same
request. Now it creates the user row only — the church and team come later,
through POST /teams or POST /teams/join — and asks for a nickname. What is
pinned here: the new body, the nickname rule and its uniqueness, that an
account with no team can still sign in and refresh, and the contract of the
legacy_signup helper the rest of the suite leans on.
"""

import unicodedata
from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from account_helpers import legacy_signup
from app.models import Church, Membership, Team, User
from app.routes.auth import INVALID_JOIN_CODE_MESSAGE
from app.services.auth import decode_token, hash_password
from test_church_isolation import _served_routes

PASSWORD = "Password1"
SIGNUP_BODY = {
    "name": "새 계정",
    "email": "account-only@example.com",
    "password": PASSWORD,
    "nickname": "홍길동",
    "agreed_terms": True,
}
EMAIL_TAKEN_BODY = {"detail": "이미 사용 중인 이메일입니다."}
NICKNAME_TAKEN_ITEM = {"type": "nickname_taken", "loc": ["body", "nickname"], "msg": "이미 사용 중인 닉네임입니다."}
CHURCH_MISSING_BODY = {"detail": "계정에 연결된 교회를 찾을 수 없습니다. 관리자에게 문의해 주세요."}

# probe/nickname-parity.out — the same 20 raw inputs the frontend test uses.
NICKNAMES_ACCEPTED = [
    "홍길동",
    "ab",
    "abcdefghijkl",
    "hong_1",
    unicodedata.normalize("NFD", "한글"),
    "Hong_1",
]
NICKNAMES_REJECTED = [
    "a",
    "abcdefghijklm",
    "홍 길동",
    "ㄱㄴ",
    "ㅏㅏ",
    "홍길동!",
    "Ａｂ",
    "가̀",
    "１２",
    "홍길동\n",
    "ée",
    " 홍길동",
    "홍길동 ",
    "\t홍길동",
]


def _body(**overrides) -> dict:
    return {**SIGNUP_BODY, **overrides}


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _counts(db_session) -> tuple[int, int, int, int]:
    return tuple(
        db_session.scalar(select(func.count()).select_from(model)) for model in (User, Church, Team, Membership)
    )


def _signup(client, **overrides):
    return client.post("/auth/signup", json=_body(**overrides))


# --- AC-1 --------------------------------------------------------------------


# AC-1
def test_signup_with_the_new_body_should_create_only_the_account_AC_1(client, db_session):
    # Arrange
    users, churches, teams, memberships = _counts(db_session)

    # Act
    response = _signup(client)

    # Assert
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["church"] is None
    user = body["user"]
    assert (user["team_id"], user["church_id"], user["role"]) == (None, None, None)
    assert user["nickname"] == "홍길동"
    assert user["email"] == SIGNUP_BODY["email"]
    assert user["name"] == SIGNUP_BODY["name"]
    assert body["tokens"]["access_token"] and body["tokens"]["refresh_token"]
    assert _counts(db_session) == (users + 1, churches, teams, memberships)
    row = db_session.scalars(select(User).where(User.email == SIGNUP_BODY["email"])).one()
    assert row.nickname == "홍길동"
    assert row.memberships == []


# AC-1
def test_signup_should_trim_the_name_but_store_it_without_a_church_AC_1(client, db_session):
    # Act
    response = _signup(client, name="  공백 이름  ")

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["user"]["name"] == "공백 이름"
    assert db_session.scalars(select(User).where(User.email == SIGNUP_BODY["email"])).one().name == "공백 이름"


# AC-1 — the access token of an account with no team carries the team keys with null values.
def test_signup_tokens_should_carry_the_team_keys_with_null_values_AC_1(client):
    # Act
    response = _signup(client)

    # Assert
    assert response.status_code == 201, response.text
    access = decode_token(response.json()["tokens"]["access_token"])
    assert access["type"] == "access"
    assert {key: access[key] for key in ("team_id", "church_id", "role")} == {
        "team_id": None,
        "church_id": None,
        "role": None,
    }
    assert access["sub"] == response.json()["user"]["id"]


# --- AC-2 --------------------------------------------------------------------


# AC-2
@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("church", "Old Church"),
        ("join_code", "abcd2345"),
        ("church_address", "Seoul"),
        ("phone", "01012345678"),
    ],
)
def test_signup_with_an_old_field_should_return_422_extra_forbidden_AC_2(client, db_session, field, value):
    # Arrange
    users = _counts(db_session)[0]

    # Act
    response = _signup(client, **{field: value})

    # Assert
    assert response.status_code == 422, response.text
    detail = response.json()["detail"]
    assert any(item["type"] == "extra_forbidden" and item["loc"] == ["body", field] for item in detail), detail
    assert _counts(db_session)[0] == users
    assert db_session.scalars(select(User).where(User.email == SIGNUP_BODY["email"])).first() is None


# AC-2 — the nickname is required now, not optional.
def test_signup_without_a_nickname_should_return_422_AC_2(client, db_session):
    # Arrange
    body = {key: value for key, value in SIGNUP_BODY.items() if key != "nickname"}

    # Act
    response = client.post("/auth/signup", json=body)

    # Assert
    assert response.status_code == 422, response.text
    assert any(item["loc"] == ["body", "nickname"] for item in response.json()["detail"])
    assert db_session.scalars(select(User).where(User.email == SIGNUP_BODY["email"])).first() is None


# --- AC-3 --------------------------------------------------------------------


# AC-3
@pytest.mark.parametrize("nickname", NICKNAMES_ACCEPTED, ids=[repr(n) for n in NICKNAMES_ACCEPTED])
def test_signup_with_an_accepted_nickname_should_return_201_and_store_it_nfc_AC_3(client, db_session, nickname):
    # Arrange
    email = f"nick-{uuid4().hex[:8]}@example.com"

    # Act
    response = _signup(client, email=email, nickname=nickname)

    # Assert
    assert response.status_code == 201, response.text
    expected = unicodedata.normalize("NFC", nickname)
    assert response.json()["user"]["nickname"] == expected
    assert db_session.scalars(select(User).where(User.email == email)).one().nickname == expected


# AC-3
@pytest.mark.parametrize("nickname", NICKNAMES_REJECTED, ids=[repr(n) for n in NICKNAMES_REJECTED])
def test_signup_with_a_rejected_nickname_should_return_422_on_the_nickname_AC_3(client, db_session, nickname):
    # Act
    response = _signup(client, nickname=nickname)

    # Assert
    assert response.status_code == 422, response.text
    detail = response.json()["detail"]
    assert detail, response.text
    assert all(item["loc"][-1] == "nickname" for item in detail), detail
    assert db_session.scalars(select(User).where(User.email == SIGNUP_BODY["email"])).first() is None


# AC-3 — NFD 한글 is stored as the NFC spelling, byte for byte.
def test_signup_with_an_nfd_nickname_should_store_the_nfc_code_points_AC_3(client, db_session):
    # Arrange
    nfd = unicodedata.normalize("NFD", "한글")
    assert nfd != "한글"

    # Act
    response = _signup(client, nickname=nfd)

    # Assert
    assert response.status_code == 201, response.text
    stored = db_session.scalars(select(User).where(User.email == SIGNUP_BODY["email"])).one().nickname
    assert stored == "한글"
    assert len(stored) == 2


# --- AC-4 --------------------------------------------------------------------


# AC-4
def test_signup_with_a_nickname_differing_only_in_case_should_return_409_AC_4(client, db_session):
    # Arrange
    first = _signup(client, email="first-nick@example.com", nickname="Hong_1")
    assert first.status_code == 201, first.text

    # Act
    response = _signup(client, email="second-nick@example.com", nickname="hong_1")

    # Assert
    assert response.status_code == 409, response.text
    assert response.json()["detail"][0] == NICKNAME_TAKEN_ITEM
    assert db_session.scalars(select(User).where(User.email == "second-nick@example.com")).first() is None
    assert db_session.scalar(select(func.count()).select_from(User).where(func.lower(User.nickname) == "hong_1")) == 1


# AC-4 — the same nickname exactly is taken too.
def test_signup_with_an_identical_nickname_should_return_409_AC_4(client):
    # Arrange
    assert _signup(client, email="a-nick@example.com").status_code == 201

    # Act
    response = _signup(client, email="b-nick@example.com")

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == {"detail": [NICKNAME_TAKEN_ITEM]}


# AC-4 — the email check runs first: the same body twice is an email conflict.
def test_signup_with_the_same_body_twice_should_return_the_email_409_AC_4(client, db_session):
    # Arrange
    assert _signup(client).status_code == 201

    # Act
    response = _signup(client)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == EMAIL_TAKEN_BODY
    assert db_session.scalar(select(func.count()).select_from(User).where(User.email == SIGNUP_BODY["email"])) == 1


# AC-4 — the database is the guarantee, not the pre-check.
def test_a_direct_insert_of_a_case_only_duplicate_nickname_should_violate_the_index_AC_4(db_session):
    # Arrange
    db_session.add(User(email="db-nick-1@example.com", name="one", password_hash="x", nickname="DbNick"))
    db_session.flush()

    # Act
    with pytest.raises(IntegrityError) as caught:
        with db_session.begin_nested():
            db_session.add(User(email="db-nick-2@example.com", name="two", password_hash="x", nickname="dbnick"))

    # Assert
    assert caught.value.orig.diag.constraint_name == "uq_users_nickname_lower"


# AC-4 — two rows without a nickname are not a clash.
def test_two_accounts_without_a_nickname_should_both_insert_AC_4(db_session):
    # Act
    db_session.add_all(
        [
            User(email="no-nick-1@example.com", name="one", password_hash="x"),
            User(email="no-nick-2@example.com", name="two", password_hash="x"),
        ]
    )
    db_session.flush()

    # Assert
    rows = db_session.scalars(select(User).where(User.email.in_(["no-nick-1@example.com", "no-nick-2@example.com"])))
    assert [row.nickname for row in rows] == [None, None]


# AC-4
def test_insert_new_user_should_raise_nickname_taken_on_the_nickname_index_AC_4(db_session):
    # Arrange — the clashing row is already in, so only the index can catch the second.
    from app.services.auth import NICKNAME_UNIQUE_INDEX, NicknameTakenError, insert_new_user

    assert NICKNAME_UNIQUE_INDEX == "uq_users_nickname_lower"
    db_session.add(User(email="race-nick-1@example.com", name="one", password_hash="x", nickname="RaceNick"))
    db_session.flush()

    # Act / Assert
    with pytest.raises(NicknameTakenError):
        insert_new_user(
            db_session, User(email="race-nick-2@example.com", name="two", password_hash="x", nickname="racenick")
        )
    assert db_session.scalars(select(User).where(User.email == "race-nick-2@example.com")).first() is None


# --- AC-5 --------------------------------------------------------------------


def _account_with_a_team(db_session, *, email: str, nickname: str | None = None) -> Team:
    church = Church(name=f"Direct Church {uuid4().hex[:6]}", address="Seoul")
    team = Team(id=str(uuid4()), church=church, name="찬양팀", is_default=True)
    user = User(email=email, name="direct", password_hash=hash_password(PASSWORD))
    if nickname is not None:
        user.nickname = nickname
    db_session.add_all([church, team, user, Membership(id=str(uuid4()), user=user, team=team, role="leader")])
    db_session.flush()
    return team


# AC-5
def test_an_account_without_a_nickname_should_still_log_in_and_reach_its_team_AC_5(client, db_session):
    # Arrange
    team = _account_with_a_team(db_session, email="old-account@example.com")

    # Act
    login = client.post("/auth/login", json={"email": "old-account@example.com", "password": PASSWORD})

    # Assert
    assert login.status_code == 200, login.text
    body = login.json()
    assert body["user"]["nickname"] is None
    assert body["user"]["team_id"] == team.id
    songs = client.get(f"/teams/{team.id}/songs", headers=_bearer(body["tokens"]["access_token"]))
    assert songs.status_code == 200, songs.text


# --- AC-6 --------------------------------------------------------------------


# AC-6
def test_check_church_should_be_gone_AC_6(client):
    # Act
    response = client.get("/auth/check-church", params={"name": "x"})

    # Assert
    assert response.status_code == 404, response.text
    served = {path for _, path in _served_routes()}
    assert "/auth/check-church" not in served
    assert "/auth/check-church" not in client.get("/openapi.json").json()["paths"]


# --- AC-7 --------------------------------------------------------------------


# AC-7
def test_an_account_with_no_team_should_log_in_with_null_team_fields_AC_7(client):
    # Arrange
    assert _signup(client).status_code == 201

    # Act
    response = client.post("/auth/login", json={"email": SIGNUP_BODY["email"], "password": PASSWORD})

    # Assert
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["church"] is None
    assert (body["user"]["team_id"], body["user"]["church_id"], body["user"]["role"]) == (None, None, None)
    assert body["user"]["nickname"] == "홍길동"


# AC-7
def test_an_account_with_no_team_should_list_no_teams_AC_7(client):
    # Arrange
    access = _signup(client).json()["tokens"]["access_token"]

    # Act
    response = client.get("/teams", headers=_bearer(access))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == []


# AC-7
def test_me_for_an_account_with_no_team_should_return_404_church_missing_AC_7(client):
    # Arrange
    access = _signup(client).json()["tokens"]["access_token"]

    # Act
    response = client.get("/auth/me", headers=_bearer(access))

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == CHURCH_MISSING_BODY


# AC-7
def test_refresh_for_an_account_with_no_team_should_issue_a_new_pair_AC_7(client):
    # Arrange
    refresh_token = _signup(client).json()["tokens"]["refresh_token"]

    # Act
    response = client.post("/auth/refresh", json={"refresh_token": refresh_token})

    # Assert
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["refresh_token"] != refresh_token
    access = decode_token(body["access_token"])
    refresh = decode_token(body["refresh_token"])
    assert {key: access[key] for key in ("team_id", "church_id", "role")} == {
        "team_id": None,
        "church_id": None,
        "role": None,
    }
    assert "team_id" in refresh and "church_id" in refresh
    assert (refresh["team_id"], refresh["church_id"]) == (None, None)
    assert refresh["type"] == "refresh"


# AC-7 — the refreshed access token still opens /teams for the teamless account.
def test_the_refreshed_access_token_should_still_list_no_teams_AC_7(client):
    # Arrange
    refresh_token = _signup(client).json()["tokens"]["refresh_token"]
    access = client.post("/auth/refresh", json={"refresh_token": refresh_token}).json()["access_token"]

    # Act
    response = client.get("/teams", headers=_bearer(access))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == []


# --- AC-37 -------------------------------------------------------------------

LEGACY_FOUNDER = {
    "name": "legacy founder",
    "email": "legacy-founder@example.com",
    "password": PASSWORD,
    "church": "Legacy Helper Church",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}


# AC-37 (1)
def test_legacy_signup_without_a_code_should_found_a_default_team_in_the_old_shape_AC_37(client, db_session):
    # Act
    response = legacy_signup(client, LEGACY_FOUNDER)

    # Assert
    assert response.status_code == 201, response.text
    body = response.json()
    assert set(body) == {"tokens", "user", "church"}
    assert body["user"]["role"] == "leader"
    assert body["user"]["email"] == LEGACY_FOUNDER["email"]
    team = db_session.get(Team, body["user"]["team_id"])
    assert team is not None
    assert team.is_default is True
    assert body["user"]["church_id"] == team.church_id
    assert body["church"] == {"id": team.church_id, "name": "Legacy Helper Church", "code": team.join_code}
    assert body["tokens"]["access_token"]


# AC-37 (2)
def test_legacy_signup_with_a_wrong_code_should_return_the_join_403_AC_37(client):
    # Arrange
    assert legacy_signup(client, LEGACY_FOUNDER).status_code == 201

    # Act
    response = legacy_signup(client, {**LEGACY_FOUNDER, "email": "legacy-joiner@example.com", "join_code": "wrong234"})

    # Assert
    assert response.status_code == 403, response.text
    assert response.json() == {"detail": INVALID_JOIN_CODE_MESSAGE}


# AC-37 (3)
def test_legacy_signup_after_a_refused_join_should_need_a_different_email_AC_37(client):
    # Arrange
    code = legacy_signup(client, LEGACY_FOUNDER).json()["church"]["code"]
    joiner = {**LEGACY_FOUNDER, "email": "legacy-joiner@example.com"}
    refused = legacy_signup(client, {**joiner, "join_code": "wrong234"})
    assert refused.status_code == 403, refused.text

    # Act
    same_email = legacy_signup(client, {**joiner, "join_code": code})
    other_email = legacy_signup(client, {**joiner, "email": "legacy-rejoiner@example.com", "join_code": code})

    # Assert
    assert same_email.status_code == 409, same_email.text
    assert other_email.status_code == 201, other_email.text
    assert other_email.json()["user"]["role"] == "member"
    assert other_email.json()["church"]["code"] is None
