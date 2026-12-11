"""POST /teams: an account that signed up with nothing but itself makes a team (F-3a).

The church under the new team comes one of three ways — a Kakao place (one row
per place id, no name stored), typed in by hand (a new row every time, even for
a name that already exists), or a church the caller already belongs to. The
team carries the church name the person typed, and every answer that used to
read churches.name now reads that label.

Symbols the change adds (resolve_church, the choice models, Church columns) are
imported inside the tests that use them, so this module still collects before
they exist.
"""

from datetime import date, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import func, select, text

from account_helpers import legacy_signup
from app.models import Church, Membership, Team
from app.services.song import normalize_title

PASSWORD = "Password1"
CHURCH_MISSING_FOR_TEAM = "교회를 찾을 수 없습니다."
PLACE_NAME = "가짜장소명사랑의교회본당"
PLACE_ADDRESS = "서울 서초구 가짜주소대로 9876"
SCORE_KEYS = {"church_id", "created_at", "download_url", "file_uri", "file_url", "id", "song_id", "title", "week_of"}
OLD_FOUNDER = {
    "name": "founder",
    "email": "team-create-founder@example.com",
    "password": PASSWORD,
    "church": "팀만들기 기존 교회",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}


def _this_week_sunday() -> date:
    today = date.today()
    return today - timedelta(days=(today.weekday() + 1) % 7)


WEEK = _this_week_sunday().isoformat()


# --- helpers -----------------------------------------------------------------


def _signup(client, email: str, *, ip: str | None = None) -> dict:
    """A brand-new account with no team, through the new signup body."""
    headers = {"X-Real-IP": ip} if ip else None
    response = client.post(
        "/auth/signup",
        json={
            "name": "인도자",
            "email": email,
            "password": PASSWORD,
            "nickname": "n_" + uuid4().hex[:8],
            "agreed_terms": True,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def _headers(body: dict) -> dict:
    return {"Authorization": f"Bearer {body['tokens']['access_token']}"}


def _manual(address: str = "서울시 강남구 1") -> dict:
    return {"kind": "manual", "address": address}


def _kakao(place_id: str, *, scheme: str = "http") -> dict:
    return {"kind": "kakao", "place_id": place_id, "place_url": f"{scheme}://place.map.kakao.com/{place_id}"}


def _create(client, headers: dict, church: dict, church_name: str = "사랑 교회", team_name: str = "찬양팀"):
    return client.post(
        "/teams",
        json={"church": church, "church_name": church_name, "team_name": team_name},
        headers=headers,
    )


def _counts(db_session) -> tuple[int, int, int]:
    db_session.expire_all()
    return (
        db_session.scalar(select(func.count()).select_from(Church)),
        db_session.scalar(select(func.count()).select_from(Team)),
        db_session.scalar(select(func.count()).select_from(Membership)),
    )


def _row(db_session, table: str, row_id: str) -> dict:
    db_session.expire_all()
    return dict(db_session.execute(text(f"SELECT * FROM {table} WHERE id = :id"), {"id": row_id}).mappings().one())


def _limit_count(limit: str) -> int:
    return int(limit.split("/", 1)[0])


# --- AC-12 manual ------------------------------------------------------------


# AC-12
def test_a_teamless_account_creating_a_team_by_hand_should_lead_it_under_a_new_church_AC_12(client, db_session):
    # Arrange
    account = _signup(client, "create-manual@example.com")
    before = _counts(db_session)

    # Act
    response = _create(
        client,
        _headers(account),
        _manual("  서울시 마포구 2  "),
        church_name="  새 사랑  교회 ",
        team_name=" 1부 찬양팀 ",
    )

    # Assert
    assert response.status_code == 201, response.text
    team = response.json()
    assert set(team) == {"id", "name", "church_id", "church_name", "role"}
    assert team["role"] == "leader"
    assert team["name"] == "1부 찬양팀"
    assert team["church_name"] == "새 사랑  교회"
    assert _counts(db_session) == (before[0] + 1, before[1] + 1, before[2] + 1)
    church = _row(db_session, "churches", team["church_id"])
    assert church["kakao_place_id"] is None
    assert church["kakao_place_url"] is None
    assert church["name"] == "새 사랑  교회"
    assert church["address"] == "서울시 마포구 2"
    assert church["name_key"] == normalize_title("새 사랑  교회") == "새사랑교회"
    team_row = _row(db_session, "teams", team["id"])
    assert team_row["church_name"] == "새 사랑  교회"
    assert team_row["is_default"] is False
    assert team_row["church_id"] == team["church_id"]
    memberships = db_session.execute(
        select(Membership.user_id, Membership.role).where(Membership.team_id == team["id"])
    ).all()
    assert [tuple(m) for m in memberships] == [(account["user"]["id"], "leader")]


# AC-12 — no second login: the signup token already reaches the new team's routes.
def test_the_signup_token_should_open_the_new_teams_songs_and_conti_without_signing_in_again_AC_12(client):
    # Arrange
    account = _signup(client, "create-same-token@example.com")
    headers = _headers(account)
    team_id = _create(client, headers, _manual()).json()["id"]

    # Act
    songs = client.get(f"/teams/{team_id}/songs", headers=headers)
    conti = client.get(f"/teams/{team_id}/weeks/{WEEK}/conti", headers=headers)

    # Assert
    assert songs.status_code == 200, songs.text
    assert songs.json() == []
    assert conti.status_code == 200, conti.text
    assert [item for page in conti.json()["pages"] for item in page] == []


def test_creating_a_team_without_a_token_should_return_401_and_create_nothing(client, db_session):
    # Arrange
    before = _counts(db_session)

    # Act
    response = _create(client, {}, _manual())

    # Assert
    assert response.status_code == 401, response.text
    assert _counts(db_session) == before


# --- AC-13 / AC-14 kakao ------------------------------------------------------


# AC-13
def test_a_kakao_church_should_store_the_place_only_and_the_team_the_name_the_person_typed_AC_13(client, db_session):
    from app.deps import get_church_searcher
    from app.main import app
    from app.services import kakao_local

    # Arrange — the search the screen would have run, answering with a place name.
    place_id = "1100000013"
    candidate = kakao_local.ChurchCandidate(
        place_id=place_id,
        place_url=f"http://place.map.kakao.com/{place_id}",
        name=PLACE_NAME,
        address=PLACE_ADDRESS,
    )
    app.dependency_overrides[get_church_searcher] = lambda: (
        lambda query: kakao_local.ChurchSearchResult(available=True, candidates=(candidate,))
    )
    try:
        account = _signup(client, "create-kakao@example.com")
        headers = _headers(account)
        searched = client.get("/churches/search", params={"query": "사랑"}, headers=headers)
        assert searched.status_code == 200, searched.text
        assert searched.json()["results"][0]["name"] == PLACE_NAME

        # Act
        response = _create(client, headers, _kakao(place_id), church_name="우리가 부르는 이름")
    finally:
        app.dependency_overrides.pop(get_church_searcher, None)

    # Assert
    assert response.status_code == 201, response.text
    team = response.json()
    assert team["church_name"] == "우리가 부르는 이름"
    church = _row(db_session, "churches", team["church_id"])
    assert church["kakao_place_id"] == place_id
    assert church["kakao_place_url"] == f"http://place.map.kakao.com/{place_id}"
    # NOT NULL is kept: a kakao church's name is the empty string, never NULL and never the place name.
    assert (church["name"], church["address"], church["name_key"]) == ("", None, None)
    team_row = _row(db_session, "teams", team["id"])
    assert team_row["church_name"] == "우리가 부르는 이름"
    for row in (church, team_row):
        for column, value in row.items():
            assert PLACE_NAME not in str(value), column
            assert PLACE_ADDRESS not in str(value), column


# AC-14
def test_two_accounts_choosing_the_same_place_should_share_one_church_row_AC_14(client, db_session):
    # Arrange
    place_id = "1100000014"
    first = _signup(client, "create-place-1@example.com")
    second = _signup(client, "create-place-2@example.com")

    # Act
    a = _create(client, _headers(first), _kakao(place_id, scheme="https"), church_name="가 교회")
    b = _create(client, _headers(second), _kakao(place_id), church_name="나 교회")

    # Assert
    assert (a.status_code, b.status_code) == (201, 201), (a.text, b.text)
    assert a.json()["church_id"] == b.json()["church_id"]
    assert (a.json()["church_name"], b.json()["church_name"]) == ("가 교회", "나 교회")
    db_session.expire_all()
    rows = db_session.execute(
        text("SELECT id, kakao_place_url FROM churches WHERE kakao_place_id = :p"), {"p": place_id}
    )
    # The first writer's URL stays: a later choice of the same place does not overwrite it.
    assert [tuple(r) for r in rows] == [(a.json()["church_id"], f"https://place.map.kakao.com/{place_id}")]


# AC-14
def test_different_places_with_the_same_typed_name_should_be_two_churches_AC_14(client, db_session):
    # Arrange
    first = _signup(client, "create-place-3@example.com")
    second = _signup(client, "create-place-4@example.com")
    before = _counts(db_session)[0]

    # Act
    a = _create(client, _headers(first), _kakao("1100000015"), church_name="같은 이름 교회")
    b = _create(client, _headers(second), _kakao("1100000016"), church_name="같은 이름 교회")

    # Assert
    assert (a.status_code, b.status_code) == (201, 201), (a.text, b.text)
    assert a.json()["church_id"] != b.json()["church_id"]
    assert _counts(db_session)[0] == before + 2


RACE_PLACE_ID = "1199999999"


@pytest.fixture()
def race_place(engine):
    """The race test commits for real; this removes what it committed, by place id."""
    yield RACE_PLACE_ID
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM churches WHERE kakao_place_id = :p"), {"p": RACE_PLACE_ID})


# AC-14 — a competitor commits the same place between our decision and our INSERT.
def test_resolve_church_losing_the_race_on_a_place_should_return_the_winners_row_AC_14(engine, race_place):
    import datetime as dt

    from sqlalchemy import event
    from sqlalchemy.orm import Session

    from app.models import User, generate_join_code
    from app.schemas.team import KakaoChurchChoice
    from app.services.team import resolve_church

    # Arrange
    competitor_id = str(uuid4())
    hook_calls: list[str] = []
    connection = engine.connect()
    session = Session(bind=connection)

    @event.listens_for(connection, "before_cursor_execute")
    def _competitor_commits_first(conn, cursor, statement, parameters, context, executemany):
        upper = statement.lstrip().upper()
        if upper.startswith("INSERT INTO CHURCHES") and "ON CONFLICT" in upper and not hook_calls:
            hook_calls.append(statement)
            with engine.begin() as other:
                other.execute(
                    Church.__table__.insert().values(
                        id=competitor_id,
                        name="",
                        kakao_place_id=race_place,
                        kakao_place_url=f"http://place.map.kakao.com/{race_place}",
                        join_code=generate_join_code(),
                        timezone="Asia/Seoul",
                        created_at=dt.datetime.utcnow(),
                    )
                )

    caller = User(id=str(uuid4()), email="race@example.com", name="race")
    choice = KakaoChurchChoice(kind="kakao", place_id=race_place, place_url=f"http://place.map.kakao.com/{race_place}")

    # Act
    try:
        church = resolve_church(session, user=caller, choice=choice, church_name="경쟁 교회")
        resolved_id = church.id
    finally:
        session.rollback()
        session.close()
        connection.close()

    # Assert
    assert len(hook_calls) == 1
    assert resolved_id == competitor_id
    with engine.connect() as check:
        count = check.execute(
            text("SELECT count(*) FROM churches WHERE kakao_place_id = :p"), {"p": race_place}
        ).scalar_one()
    assert count == 1


# --- AC-15 manual duplicates ---------------------------------------------------


# AC-15
def test_the_same_name_typed_by_hand_twice_should_make_two_churches_with_one_name_key_AC_15(client, db_session):
    # Arrange
    first = _signup(client, "create-dup-1@example.com")
    second = _signup(client, "create-dup-2@example.com")

    # Act
    a = _create(client, _headers(first), _manual(), church_name="중복 교회")
    b = _create(client, _headers(second), _manual(), church_name="중복  교회")

    # Assert
    assert (a.status_code, b.status_code) == (201, 201), (a.text, b.text)
    assert a.json()["church_id"] != b.json()["church_id"]
    keys = [_row(db_session, "churches", body.json()["church_id"])["name_key"] for body in (a, b)]
    assert keys == ["중복교회", "중복교회"]


# --- AC-16 validation ------------------------------------------------------------

INVALID_BODIES = {
    "url_digits_differ": {
        "church": {"kind": "kakao", "place_id": "123", "place_url": "http://place.map.kakao.com/456"},
        "church_name": "교회",
        "team_name": "팀",
    },
    "url_host_differs": {
        "church": {"kind": "kakao", "place_id": "123", "place_url": "http://map.kakao.com/123"},
        "church_name": "교회",
        "team_name": "팀",
    },
    "url_lookalike_host": {
        "church": {"kind": "kakao", "place_id": "123", "place_url": "http://place.map.kakao.com.evil.example/123"},
        "church_name": "교회",
        "team_name": "팀",
    },
    "place_id_not_digits": {
        "church": {"kind": "kakao", "place_id": "12a", "place_url": "http://place.map.kakao.com/12a"},
        "church_name": "교회",
        "team_name": "팀",
    },
    "place_id_21_digits": {
        "church": {"kind": "kakao", "place_id": "1" * 21, "place_url": "http://place.map.kakao.com/" + "1" * 21},
        "church_name": "교회",
        "team_name": "팀",
    },
    "unknown_kind": {"church": {"kind": "naver", "address": "x"}, "church_name": "교회", "team_name": "팀"},
    "missing_kind": {"church": {"address": "서울"}, "church_name": "교회", "team_name": "팀"},
    "place_name_on_kakao": {
        "church": {
            "kind": "kakao",
            "place_id": "123",
            "place_url": "http://place.map.kakao.com/123",
            "place_name": PLACE_NAME,
        },
        "church_name": "교회",
        "team_name": "팀",
    },
    "extra_top_level": {"church": _manual(), "church_name": "교회", "team_name": "팀", "is_default": True},
    "blank_church_name": {"church": _manual(), "church_name": "   ", "team_name": "팀"},
    "blank_team_name": {"church": _manual(), "church_name": "교회", "team_name": "   "},
    "blank_address": {"church": _manual("   "), "church_name": "교회", "team_name": "팀"},
    "empty_existing_id": {"church": {"kind": "existing", "church_id": ""}, "church_name": "교회", "team_name": "팀"},
    "long_existing_id": {
        "church": {"kind": "existing", "church_id": "x" * 37},
        "church_name": "교회",
        "team_name": "팀",
    },
    "church_name_256": {"church": _manual(), "church_name": "가" * 256, "team_name": "팀"},
}


# AC-16
@pytest.mark.parametrize("case", sorted(INVALID_BODIES))
def test_a_malformed_create_team_body_should_return_422_and_create_nothing_AC_16(client, db_session, case):
    # Arrange
    account = _signup(client, f"create-422-{case.replace('_', '-')}@example.com")
    before = _counts(db_session)

    # Act
    response = client.post("/teams", json=INVALID_BODIES[case], headers=_headers(account))

    # Assert
    assert response.status_code == 422, response.text
    assert _counts(db_session) == before


# --- AC-17 existing --------------------------------------------------------------


# AC-17
def test_a_leader_choosing_their_own_church_should_get_a_second_team_under_it_AC_17(client, db_session):
    # Arrange
    founder = legacy_signup(client, OLD_FOUNDER).json()
    headers = _headers(founder)
    church_id = founder["user"]["church_id"]
    churches_before = _counts(db_session)[0]

    # Act
    response = _create(client, headers, {"kind": "existing", "church_id": church_id}, team_name="2부 찬양팀")

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["church_id"] == church_id
    assert response.json()["role"] == "leader"
    assert _counts(db_session)[0] == churches_before
    rows = db_session.execute(
        select(Team.id, Membership.role)
        .join(Membership, Membership.team_id == Team.id)
        .where(Team.church_id == church_id, Membership.user_id == founder["user"]["id"])
        .order_by(Membership.created_at, Membership.id)
    ).all()
    assert [tuple(r) for r in rows] == [(founder["user"]["team_id"], "leader"), (response.json()["id"], "leader")]


# AC-17 — membership in any team of the church is enough, member role included.
def test_a_member_choosing_their_own_church_should_also_get_a_team_AC_17(client, db_session):
    # Arrange
    founder = legacy_signup(client, OLD_FOUNDER).json()
    member = legacy_signup(
        client, {**OLD_FOUNDER, "email": "create-member@example.com", "join_code": founder["church"]["code"]}
    ).json()
    assert member["user"]["role"] == "member"

    # Act
    response = _create(
        client, _headers(member), {"kind": "existing", "church_id": founder["user"]["church_id"]}, team_name="청년부"
    )

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["church_id"] == founder["user"]["church_id"]
    assert response.json()["role"] == "leader"


# AC-17
@pytest.mark.parametrize("whose", ["another_accounts_church", "no_such_church"])
def test_choosing_a_church_the_caller_does_not_belong_to_should_return_404_and_create_nothing_AC_17(
    client, db_session, whose
):
    # Arrange
    founder = legacy_signup(client, OLD_FOUNDER).json()
    outsider = _signup(client, "create-outsider@example.com")
    church_id = founder["user"]["church_id"] if whose == "another_accounts_church" else str(uuid4())
    before = _counts(db_session)

    # Act
    response = _create(client, _headers(outsider), {"kind": "existing", "church_id": church_id})

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == {"detail": CHURCH_MISSING_FOR_TEAM}
    assert _counts(db_session) == before


# --- AC-18 anonymous list --------------------------------------------------------


# AC-18
def test_creating_teams_should_not_change_the_anonymous_scores_list_AC_18(client, db_session, monkeypatch):
    # Arrange — the helper's founding team is the church's default team, with one filed song.
    founder = legacy_signup(client, OLD_FOUNDER).json()
    headers = _headers(founder)
    team_id = founder["user"]["team_id"]
    church_id = founder["user"]["church_id"]
    uploaded = client.post(
        f"/teams/{team_id}/songs",
        json={"title": "익명 목록 곡", "filename": "score.png", "content_type": "image/png", "size": 1000},
        headers=headers,
    )
    assert uploaded.status_code == 201, uploaded.text
    placed = client.post(
        f"/teams/{team_id}/songs/{uploaded.json()['song_id']}/usages", json={"week_of": WEEK}, headers=headers
    )
    assert placed.status_code == 200, placed.text
    score_id = placed.json()["score_id"]
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", church_id)
    before = client.get("/scores")
    assert before.status_code == 200, before.text

    # Act
    same_church = _create(client, headers, {"kind": "existing", "church_id": church_id}, team_name="새 팀")
    other_church = _create(client, headers, _manual(), church_name="다른 교회", team_name="다른 팀")
    kakao_church = _create(client, headers, _kakao("1100000018"), church_name="카카오 교회", team_name="카카오 팀")
    after = client.get("/scores")

    # Assert
    assert (same_church.status_code, other_church.status_code, kakao_church.status_code) == (201, 201, 201)
    assert after.status_code == 200, after.text
    for listed in (before.json(), after.json()):
        assert [item["id"] for item in listed] == [score_id]
        assert [set(item) for item in listed] == [SCORE_KEYS]
        assert [(item["title"], item["week_of"], item["church_id"]) for item in listed] == [
            ("익명 목록 곡", WEEK, church_id)
        ]
    db_session.expire_all()
    new_ids = [same_church.json()["id"], other_church.json()["id"], kakao_church.json()["id"]]
    defaults = dict(db_session.execute(select(Team.id, Team.is_default).where(Team.id.in_(new_ids))).all())
    assert defaults == {team_id: False for team_id in new_ids}


# --- AC-19 route classification --------------------------------------------------


# AC-19
def test_the_new_routes_should_be_classified_as_non_data_and_check_church_gone_AC_19():
    from test_church_isolation import NON_DATA_ROUTES, _served_routes

    assert ("POST", "/teams") in NON_DATA_ROUTES
    assert ("GET", "/churches/search") in NON_DATA_ROUTES
    assert ("GET", "/auth/check-church") not in NON_DATA_ROUTES
    # The classification must describe routes the app actually serves.
    served = _served_routes()
    assert ("POST", "/teams") in served
    assert ("GET", "/churches/search") in served
    assert ("GET", "/auth/check-church") not in served


# --- AC-21 rate limit ------------------------------------------------------------


# AC-21
def test_creating_teams_past_the_limit_should_return_429_AC_21(client):
    from app.rate_limit import CREATE_TEAM_LIMIT

    # Arrange
    account = _signup(client, "create-burst@example.com")
    headers = {**_headers(account), "X-Real-IP": "203.0.113.21"}
    allowed = _limit_count(CREATE_TEAM_LIMIT)

    # Act
    statuses = [
        _create(client, headers, _manual(), church_name=f"버스트 교회 {i}").status_code for i in range(allowed + 1)
    ]

    # Assert
    assert statuses == [201] * allowed + [429]


# --- AC-22 / AC-23 church label -------------------------------------------------


# AC-22
def test_two_teams_of_one_church_should_each_keep_the_church_name_their_creator_typed_AC_22(client):
    # Arrange
    account = _signup(client, "create-label@example.com")
    headers = _headers(account)
    first = _create(client, headers, _manual(), church_name="사랑교회")
    assert first.status_code == 201, first.text

    # Act
    second = _create(
        client, headers, {"kind": "existing", "church_id": first.json()["church_id"]}, church_name="사랑의 교회 청년부"
    )
    listed = client.get("/teams", headers=headers)

    # Assert
    assert second.status_code == 201, second.text
    assert second.json()["church_name"] == "사랑의 교회 청년부"
    assert listed.status_code == 200, listed.text
    assert {team["id"]: team["church_name"] for team in listed.json()} == {
        first.json()["id"]: "사랑교회",
        second.json()["id"]: "사랑의 교회 청년부",
    }
    assert {team["church_id"] for team in listed.json()} == {first.json()["church_id"]}


# AC-23
def test_login_and_me_should_name_the_church_by_the_teams_label_AC_23(client):
    # Arrange
    email = "create-login-label@example.com"
    account = _signup(client, email)
    created = _create(client, _headers(account), _kakao("1100000023"), church_name="라벨 교회")
    assert created.status_code == 201, created.text

    # Act
    login = client.post("/auth/login", json={"email": email, "password": PASSWORD})
    me = client.get("/auth/me", headers=_headers(login.json()))

    # Assert
    assert login.status_code == 200, login.text
    assert login.json()["church"]["name"] == "라벨 교회"
    assert login.json()["user"]["team_id"] == created.json()["id"]
    assert login.json()["user"]["role"] == "leader"
    assert me.status_code == 200, me.text
    assert me.json()["church"]["name"] == "라벨 교회"


# AC-23 — rows from before the label existed fall back to the church's name; a kakao church's name is "".
def test_a_team_without_a_label_should_fall_back_to_the_church_name_then_to_empty_AC_23(client, db_session):
    # Arrange
    account = _signup(client, "create-fallback@example.com")
    user_id = account["user"]["id"]
    named = Church(name="이름만 있는 교회")
    nameless = Church(name="", kakao_place_id="1100000024", kakao_place_url="http://place.map.kakao.com/1100000024")
    db_session.add_all([named, nameless])
    db_session.flush()
    named_team = Team(church_id=named.id, name="옛 팀", church_name=None)
    nameless_team = Team(church_id=nameless.id, name="이름 없는 팀", church_name=None)
    db_session.add_all([named_team, nameless_team])
    db_session.flush()
    db_session.add_all(
        [
            Membership(user_id=user_id, team_id=named_team.id, team=named_team, role="leader"),
            Membership(user_id=user_id, team_id=nameless_team.id, team=nameless_team, role="member"),
        ]
    )
    db_session.commit()

    # Act
    listed = client.get("/teams", headers=_headers(account))

    # Assert
    assert listed.status_code == 200, listed.text
    assert {team["id"]: team["church_name"] for team in listed.json()} == {
        named_team.id: "이름만 있는 교회",
        nameless_team.id: "",
    }


# --- AC-38 rollback-safe invariant ----------------------------------------------


# AC-38 — no Kakao key, no searcher override: the kakao branch still creates, and no church name is ever NULL.
def test_without_a_kakao_key_every_branch_should_create_and_no_church_name_should_be_null_AC_38(
    client, db_session, monkeypatch
):
    from sqlalchemy.exc import IntegrityError

    # Arrange
    monkeypatch.delenv("KAKAO_REST_API_KEY", raising=False)
    account = _signup(client, "create-no-key@example.com")
    headers = _headers(account)

    # Act
    kakao = _create(client, headers, _kakao("1100000038"), church_name="키 없는 카카오 교회", team_name="가 팀")
    manual = _create(client, headers, _manual(), church_name="키 없는 직접 교회", team_name="나 팀")
    existing = _create(
        client,
        headers,
        {"kind": "existing", "church_id": kakao.json().get("church_id", "")},
        church_name="키 없는 기존 교회",
        team_name="다 팀",
    )
    listed = client.get("/teams", headers=headers)

    # Assert
    assert (kakao.status_code, manual.status_code, existing.status_code) == (201, 201, 201), (
        kakao.text,
        manual.text,
        existing.text,
    )
    db_session.expire_all()
    assert db_session.execute(text("SELECT count(*) FROM churches WHERE name IS NULL")).scalar_one() == 0
    assert _row(db_session, "churches", kakao.json()["church_id"])["name"] == ""
    with pytest.raises(IntegrityError):
        with db_session.begin_nested():
            db_session.execute(
                text("UPDATE churches SET name = NULL WHERE id = :id"), {"id": kakao.json()["church_id"]}
            )
    assert listed.status_code == 200, listed.text
    assert {team["id"]: team["church_name"] for team in listed.json()} == {
        kakao.json()["id"]: "키 없는 카카오 교회",
        manual.json()["id"]: "키 없는 직접 교회",
        existing.json()["id"]: "키 없는 기존 교회",
    }
    assert all(isinstance(team["church_name"], str) for team in listed.json())
