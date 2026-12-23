"""Every data route, called by a leader of another team.

One team files a song on this week's Sunday; a stranger then calls each route
in the score, song and conti routers with a valid token of their own. None of
them may show, change or confirm the first team's data. The stranger comes in
two kinds: the leader of another church, and the leader of another team in the
same church — the boundary is the team (D4), so sharing a church buys nothing.

The table below is keyed by (method, path template) and checked against the
routes the app actually serves. A route added without a row here fails that
check, so a new surface cannot ship without saying what it does for a
stranger.
"""

from datetime import date, timedelta
from uuid import uuid4

import pytest

from account_helpers import legacy_signup
from app.main import app
from app.models import Membership, Team
from song_helpers import file_usage


def _this_week_sunday() -> date:
    today = date.today()
    return today - timedelta(days=(today.weekday() + 1) % 7)


THIS_WEEK = _this_week_sunday()
WEEK = THIS_WEEK.isoformat()

# Everything the app serves that is not listed here is a data route and needs
# a row in CASES. Naming each exempt route, rather than a prefix or the modules
# that are covered, is what makes the check below fail for a route added under
# a brand-new path and for one added under /auth/ alike: a member list would
# be church data wherever it is mounted.
NON_DATA_ROUTES = {
    ("GET", "/"),
    ("GET", "/health"),
    ("GET", "/health/ready"),
    ("GET", "/auth/check-email"),
    ("POST", "/auth/church/join-code"),
    ("POST", "/auth/login"),
    ("POST", "/auth/logout"),
    ("GET", "/auth/me"),
    ("POST", "/auth/password"),
    ("POST", "/auth/password-reset/confirm"),
    ("POST", "/auth/password-reset/request"),
    ("POST", "/auth/refresh"),
    ("POST", "/auth/signup"),
    # AC-16: about the caller, not a team's data — the caller's own memberships,
    # and joining by a code that is itself the credential.
    ("GET", "/teams"),
    ("POST", "/teams/join"),
    # F-3a: making a team is about the caller too — it creates the caller's own
    # team (and church, at most one) and reads no other team's data. Church
    # search reads Kakao, not the database.
    ("POST", "/teams"),
    ("GET", "/churches/search"),
    # AC-20: withdrawing removes the caller's own account. It reads the
    # caller's teams only to refuse or to delete teams the caller is alone in,
    # and needs a signed-in account, not a team — so it is classified here,
    # not as leader-only or member-allowed team data.
    ("POST", "/auth/withdraw"),
    # AC-852: the board is a space open beyond the church — any signed-in
    # account, team or not, reads a post — and a post carries no team data
    # (test_board_post AC-831 holds it to that).
    ("GET", "/conti-posts/{post_id}"),
    # AC-852: setting one's own nickname is about the caller's account.
    ("PUT", "/auth/nickname"),
    # AC-7: reading one's own nickname is about the caller's account, too.
    ("GET", "/auth/nickname"),
    # AC-12: the board's month list is the detail's sibling — open to any
    # signed-in account, and each row carries no team data
    # (test_board_list AC-10 holds it to that).
    ("GET", "/conti-posts"),
    # AC-28: reporting a post is open to any signed-in account, team or not,
    # and answers 204 with no body — no team data either way.
    ("POST", "/conti-posts/{post_id}/reports"),
    # AC-13: the caller's own posts are board rows — any signed-in account,
    # team or not, and each row carries no team data
    # (test_board_mine AC-9 holds it to that).
    ("GET", "/conti-posts/mine"),
    # AC-11 (m10-post-remove): taking down one's own post is about the caller's
    # own row — any signed-in account, team or not — and answers 204 with no
    # body, so no team data either way.
    ("DELETE", "/conti-posts/{post_id}"),
}
HTTP_METHODS = {"get", "post", "put", "patch", "delete"}

OWNER_PAYLOAD = {
    "name": "owner",
    "email": "owner@example.com",
    "password": "Password1",
    "church": "Isolation Church A",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}

OUTSIDER_PAYLOAD = {
    **OWNER_PAYLOAD,
    "name": "outsider",
    "email": "outsider@example.com",
    "church": "Isolation Church B",
}

# Joins church A with its invite code; the test then moves this account to a
# second team of church A and makes it that team's leader.
TEAMMATE_PAYLOAD = {
    **OWNER_PAYLOAD,
    "name": "other team",
    "email": "other-team@example.com",
}

OTHER_CHURCH = "other church"
SAME_CHURCH_OTHER_TEAM = "same church, other team"
STRANGERS = (OTHER_CHURCH, SAME_CHURCH_OTHER_TEAM)

SONG_TITLE = "Amazing Grace"

SCORE_NOT_FOUND = {"detail": "악보를 찾을 수 없습니다."}


class World:
    """Church A's default team with one song on this week, and a stranger: the
    leader of church B, or the leader of a second team of church A."""

    def __init__(self, client, db_session=None, stranger: str = OTHER_CHURCH):
        owner = self._signup(client, OWNER_PAYLOAD)
        self.client = client
        self.owner = self._headers(owner)
        self.owner_church_id = owner["user"]["church_id"]
        self.owner_team_id = owner["user"]["team_id"]
        if stranger == OTHER_CHURCH:
            outsider = self._signup(client, OUTSIDER_PAYLOAD)
            self.outsider_team_id = outsider["user"]["team_id"]
        else:
            outsider = self._signup(client, {**TEAMMATE_PAYLOAD, "join_code": owner["church"]["code"]})
            assert outsider["user"]["church_id"] == self.owner_church_id
            self.outsider_team_id = self._move_to_a_second_team(db_session, outsider["user"]["id"])
        self.outsider = self._headers(outsider)
        placed = file_usage(client, self.owner, title=SONG_TITLE, week=THIS_WEEK).json()
        self.song_id = placed["song_id"]
        self.score_id = placed["score_id"]
        self.file_uri = client.get(f"/scores/{self.score_id}", headers=self.owner).json()["file_uri"]

    def _move_to_a_second_team(self, db_session, user_id: str) -> str:
        """Gives church A a second team and makes this account its leader."""
        team = Team(id=str(uuid4()), church_id=self.owner_church_id, name="두 번째 팀", is_default=False)
        db_session.add(team)
        db_session.flush()
        db_session.query(Membership).filter(Membership.user_id == user_id).update(
            {"team_id": team.id, "role": "leader"}
        )
        db_session.commit()
        db_session.expire_all()
        return team.id

    @staticmethod
    def _signup(client, payload: dict) -> dict:
        response = legacy_signup(client, payload)
        assert response.status_code == 201, response.text
        return response.json()

    @staticmethod
    def _headers(account: dict) -> dict:
        return {"Authorization": f"Bearer {account['tokens']['access_token']}"}

    def as_outsider(self, method: str, path: str, **kwargs):
        return self.client.request(method, path, headers=self.outsider, **kwargs)


def _assert_indistinguishable_from_a_missing_score(world: World, method: str, suffix: str = "", **kwargs):
    """404 for A's score, and the very same answer for an id that names nothing.

    A status or wording that differed between the two would tell the caller
    which ids are real.
    """
    real = world.as_outsider(method, f"/scores/{world.score_id}{suffix}", **kwargs)
    missing = world.as_outsider(method, f"/scores/{uuid4()}{suffix}", **kwargs)

    assert real.status_code == 404, real.text
    assert real.json() == SCORE_NOT_FOUND
    assert (missing.status_code, missing.json()) == (real.status_code, real.json())


def _list_scores(world: World):
    response = world.as_outsider("GET", "/scores")

    assert response.status_code == 200, response.text
    assert world.score_id not in [item["id"] for item in response.json()]
    assert [item for item in response.json() if item["church_id"] == world.owner_church_id] == []


def _read_score(world: World):
    _assert_indistinguishable_from_a_missing_score(world, "GET")


def _sign_file_upload(world: World):
    _assert_indistinguishable_from_a_missing_score(
        world, "POST", "/file", json={"filename": "x.png", "content_type": "image/png", "size": 1000}
    )


def _open_edit(world: World):
    _assert_indistinguishable_from_a_missing_score(world, "GET", "/edit")


def _sign_edit_upload(world: World):
    _assert_indistinguishable_from_a_missing_score(world, "POST", "/edited-file", json={"size": 1000})


def _save_edit(world: World):
    # A key the outsider is entitled to name, so the refusal is about the
    # score and not about the key.
    _assert_indistinguishable_from_a_missing_score(
        world,
        "PUT",
        "/edit",
        json={"edited_file_uri": f"scores/{world.outsider_team_id}/x.png", "edit_doc": {}},
    )


def _clear_edit(world: World):
    _assert_indistinguishable_from_a_missing_score(world, "DELETE", "/edit")


def _update_score(world: World):
    _assert_indistinguishable_from_a_missing_score(world, "PATCH", json={"title": "hijacked"})


def _delete_score(world: World):
    _assert_indistinguishable_from_a_missing_score(world, "DELETE")


def _list_songs(world: World):
    response = world.as_outsider("GET", "/songs")

    assert response.status_code == 200, response.text
    assert response.json() == []


def _upload_song(world: World):
    # The same title A already has: it must become B's own song, not A's.
    response = world.as_outsider(
        "POST", "/songs", json={"title": SONG_TITLE, "filename": "score.png", "content_type": "image/png", "size": 1000}
    )

    assert response.status_code == 201, response.text
    assert response.json()["song_id"] != world.song_id
    assert response.json()["s3_key"].startswith(f"scores/{world.outsider_team_id}/")
    listed = world.as_outsider("GET", "/songs").json()
    assert [song["song_id"] for song in listed] == [response.json()["song_id"]]


def _place_song(world: World):
    real = world.as_outsider("POST", f"/songs/{world.song_id}/usages", json={"week_of": WEEK})
    missing = world.as_outsider("POST", f"/songs/{uuid4()}/usages", json={"week_of": WEEK})

    assert real.status_code == 404, real.text
    assert (missing.status_code, missing.json()) == (real.status_code, real.json())
    # Nothing was filed under either church by the attempt.
    owners = world.client.get("/scores", headers=world.owner).json()
    assert [item["id"] for item in owners] == [world.score_id]
    assert world.as_outsider("GET", "/scores").json() == []


def _assert_indistinguishable_from_a_missing_song(world: World, method: str, suffix: str = "", **kwargs):
    """404 for A's song, and the very same answer for an id that names nothing."""
    real = world.as_outsider(method, f"/songs/{world.song_id}{suffix}", **kwargs)
    missing = world.as_outsider(method, f"/songs/{uuid4()}{suffix}", **kwargs)

    assert real.status_code == 404, real.text
    assert real.json() == {"detail": "Song not found"}
    assert (missing.status_code, missing.json()) == (real.status_code, real.json())


# library-song-recall AC-17: the Sundays A sang a song on are A's.
def _list_song_weeks(world: World):
    _assert_indistinguishable_from_a_missing_song(world, "GET", "/usages")


# AC-12: a stranger's rename is a 404, and _assert_owner_data_is_untouched
# then checks the owner's title did not change.
def _update_song(world: World):
    _assert_indistinguishable_from_a_missing_song(world, "PATCH", json={"title": "hijacked"})


# AC-12: a stranger cannot sign a file for A's song either.
def _sign_song_file_upload(world: World):
    _assert_indistinguishable_from_a_missing_song(
        world, "POST", "/file", json={"filename": "x.png", "content_type": "image/png", "size": 1000}
    )


# AC-15: a stranger cannot delete A's song, and _assert_owner_data_is_untouched
# then checks it is still in A's library with its Sunday.
def _delete_song(world: World):
    _assert_indistinguishable_from_a_missing_song(world, "DELETE")


def _week_pdf(world: World):
    response = world.as_outsider("GET", f"/weeks/{WEEK}/pdf")

    # The answer an empty week gives: A's song is not on B's Sunday.
    assert response.status_code == 404, response.text
    assert response.json() == {"detail": "그 주차에 등록된 곡이 없습니다."}


def _week_conti(world: World):
    response = world.as_outsider("GET", f"/weeks/{WEEK}/conti")

    assert response.status_code == 200, response.text
    assert [item for page in response.json()["pages"] for item in page] == []


def _reorder_week(world: World):
    path = f"/weeks/{WEEK}/conti/order"
    real = world.as_outsider("PATCH", path, json={"items": [{"score_id": world.score_id}]})
    missing = world.as_outsider("PATCH", path, json={"items": [{"score_id": str(uuid4())}]})

    assert real.status_code == 400, real.text
    assert (missing.status_code, missing.json()) == (real.status_code, real.json())


CASES = {
    ("GET", "/scores"): _list_scores,
    ("GET", "/scores/{score_id}"): _read_score,
    ("POST", "/scores/{score_id}/file"): _sign_file_upload,
    ("GET", "/scores/{score_id}/edit"): _open_edit,
    ("POST", "/scores/{score_id}/edited-file"): _sign_edit_upload,
    ("PUT", "/scores/{score_id}/edit"): _save_edit,
    ("DELETE", "/scores/{score_id}/edit"): _clear_edit,
    ("PATCH", "/scores/{score_id}"): _update_score,
    ("DELETE", "/scores/{score_id}"): _delete_score,
    ("GET", "/songs"): _list_songs,
    ("POST", "/songs"): _upload_song,
    ("POST", "/songs/{song_id}/usages"): _place_song,
    ("GET", "/songs/{song_id}/usages"): _list_song_weeks,  # library-song-recall AC-17
    ("PATCH", "/songs/{song_id}"): _update_song,  # AC-12
    ("POST", "/songs/{song_id}/file"): _sign_song_file_upload,  # AC-12
    ("DELETE", "/songs/{song_id}"): _delete_song,  # AC-15
    ("GET", "/weeks/{week_of}/pdf"): _week_pdf,
    ("GET", "/weeks/{week_of}/conti"): _week_conti,
    ("PATCH", "/weeks/{week_of}/conti/order"): _reorder_week,
}

TEAM_NOT_FOUND = {"detail": "팀을 찾을 수 없습니다."}
TEAM_PREFIX = "/teams/{team_id}"

# AC-16: the team routes, each as one request the owner's leader could make —
# the stranger sends it with the owner's team id in the path. The suffix is
# what follows /teams/{team_id}.
TEAM_ROUTE_REQUESTS = {
    ("GET", "/scores"): lambda w: ("/scores", {}),
    ("GET", "/scores/{score_id}"): lambda w: (f"/scores/{w.score_id}", {}),
    ("POST", "/scores/{score_id}/file"): lambda w: (
        f"/scores/{w.score_id}/file",
        {"json": {"filename": "x.png", "content_type": "image/png", "size": 1000}},
    ),
    ("GET", "/scores/{score_id}/edit"): lambda w: (f"/scores/{w.score_id}/edit", {}),
    ("POST", "/scores/{score_id}/edited-file"): lambda w: (
        f"/scores/{w.score_id}/edited-file",
        {"json": {"size": 1000}},
    ),
    ("PUT", "/scores/{score_id}/edit"): lambda w: (
        f"/scores/{w.score_id}/edit",
        {"json": {"edited_file_uri": f"scores/{w.owner_team_id}/x.png", "edit_doc": {}}},
    ),
    ("DELETE", "/scores/{score_id}/edit"): lambda w: (f"/scores/{w.score_id}/edit", {}),
    ("PATCH", "/scores/{score_id}"): lambda w: (f"/scores/{w.score_id}", {"json": {"title": "hijacked"}}),
    ("DELETE", "/scores/{score_id}"): lambda w: (f"/scores/{w.score_id}", {}),
    ("GET", "/songs"): lambda w: ("/songs", {}),
    ("POST", "/songs"): lambda w: (
        "/songs",
        {"json": {"title": "hijacked", "filename": "score.png", "content_type": "image/png", "size": 1000}},
    ),
    ("POST", "/songs/{song_id}/usages"): lambda w: (f"/songs/{w.song_id}/usages", {"json": {"week_of": WEEK}}),
    ("GET", "/songs/{song_id}/usages"): lambda w: (f"/songs/{w.song_id}/usages", {}),
    ("PATCH", "/songs/{song_id}"): lambda w: (f"/songs/{w.song_id}", {"json": {"title": "hijacked"}}),
    ("POST", "/songs/{song_id}/file"): lambda w: (
        f"/songs/{w.song_id}/file",
        {"json": {"filename": "x.png", "content_type": "image/png", "size": 1000}},
    ),
    ("DELETE", "/songs/{song_id}"): lambda w: (f"/songs/{w.song_id}", {}),
    ("GET", "/weeks/{week_of}/pdf"): lambda w: (f"/weeks/{WEEK}/pdf", {}),
    ("GET", "/weeks/{week_of}/conti"): lambda w: (f"/weeks/{WEEK}/conti", {}),
    ("PATCH", "/weeks/{week_of}/conti/order"): lambda w: (
        f"/weeks/{WEEK}/conti/order",
        {"json": {"items": [{"score_id": w.score_id}]}},
    ),
    ("GET", "/join-code"): lambda w: ("/join-code", {}),
    ("POST", "/join-code"): lambda w: ("/join-code", {}),
}


def _owner_join_code(world: World) -> str | None:
    return world.client.get("/auth/me", headers=world.owner).json()["church"]["code"]


def _on_the_owners_team(method: str, build):
    """The stranger names the owner's team in the path: 404, word for word what a team id naming nothing gets."""

    def case(world: World):
        suffix, kwargs = build(world)
        code_before = _owner_join_code(world)

        real = world.as_outsider(method, f"/teams/{world.owner_team_id}{suffix}", **kwargs)
        missing = world.as_outsider(method, f"/teams/{uuid4()}{suffix}", **kwargs)

        assert (real.status_code, real.json()) == (404, TEAM_NOT_FOUND), real.text
        assert (missing.status_code, missing.json()) == (real.status_code, real.json())
        assert _owner_join_code(world) == code_before

    return case


# AC-16: 19 data routes + 2 invite-code routes = 21 team routes.
TEAM_CASES = {
    (method, TEAM_PREFIX + suffix): _on_the_owners_team(method, build)
    for (method, suffix), build in TEAM_ROUTE_REQUESTS.items()
}
CASES.update(TEAM_CASES)
# AC-406: the team's member list exists only under a team's address, so it is
# registered on its own rather than in TEAM_ROUTE_REQUESTS (which mirrors the
# old routes one for one).
CASES[("GET", "/teams/{team_id}/members")] = _on_the_owners_team("GET", lambda w: ("/members", {}))
# AC-14: handing a team over exists only under a team's address as well.
CASES[("POST", "/teams/{team_id}/leader-handover")] = _on_the_owners_team(
    "POST", lambda w: ("/leader-handover", {"json": {"user_id": str(uuid4())}})
)
# AC-852: posting the week's conti to the board exists only under a team's
# address too — kept out of TEAM_ROUTE_REQUESTS so AC-16's mirror stays exact.
CASES[("POST", "/teams/{team_id}/conti-posts")] = _on_the_owners_team(
    "POST", lambda w: ("/conti-posts", {"json": {"title": "hijacked", "worship_date": WEEK, "week_of": WEEK}})
)
# AC-14: previewing and importing a board post into the team's Sunday exist only
# under a team's address as well. The team dependency answers 404 before the post
# is looked up, so any post id will do.
CASES[("GET", "/teams/{team_id}/conti-posts/{post_id}/import-plan/{week_of}")] = _on_the_owners_team(
    "GET", lambda w: (f"/conti-posts/{uuid4()}/import-plan/{WEEK}", {})
)
CASES[("POST", "/teams/{team_id}/conti-posts/{post_id}/import")] = _on_the_owners_team(
    "POST", lambda w: (f"/conti-posts/{uuid4()}/import", {"json": {"week_of": WEEK, "order": None}})
)
IMPORT_ROUTES = (
    ("GET", "/teams/{team_id}/conti-posts/{post_id}/import-plan/{week_of}"),
    ("POST", "/teams/{team_id}/conti-posts/{post_id}/import"),
)


# AC-14
@pytest.mark.parametrize("route", IMPORT_ROUTES, ids=lambda route: f"{route[0]} {route[1]}")
def test_the_import_routes_should_be_served_and_have_an_isolation_case_AC_14(route):
    # Assert
    assert route in _served_routes()
    assert route in CASES
    assert route not in TEAM_CASES
    assert route not in NON_DATA_ROUTES


# AC-16
def test_the_team_routes_should_be_twenty_and_mirror_every_old_data_route_AC_16():
    # Assert
    old_data_routes = {route for route in CASES if not route[1].startswith("/teams/")}
    # library-song-recall AC-17: a song's sung Sundays are the 21st.
    assert len(TEAM_CASES) == 21
    assert {(method, path.removeprefix(TEAM_PREFIX)) for method, path in TEAM_CASES} == old_data_routes | {
        ("GET", "/join-code"),
        ("POST", "/join-code"),
    }


def _served_routes() -> set[tuple[str, str]]:
    # Read off the OpenAPI document rather than app.routes: this FastAPI keeps
    # each include_router() as one opaque entry there, so walking the list one
    # level deep finds no data route at all and the check passes on nothing.
    return {
        (method.upper(), path)
        for path, operations in app.openapi()["paths"].items()
        for method in operations
        if method in HTTP_METHODS
    }


def _assert_owner_data_is_untouched(world: World):
    client, owner = world.client, world.owner

    score = client.get(f"/scores/{world.score_id}", headers=owner)
    assert score.status_code == 200, score.text
    assert score.json()["title"] == SONG_TITLE
    assert score.json()["file_uri"] == world.file_uri
    assert score.json()["week_of"] == WEEK

    edit = client.get(f"/scores/{world.score_id}/edit", headers=owner)
    assert edit.json()["edited_file_uri"] is None
    assert edit.json()["edit_doc"] is None

    conti = client.get(f"/weeks/{WEEK}/conti", headers=owner)
    assert [item["score_id"] for page in conti.json()["pages"] for item in page] == [world.score_id]

    songs = client.get("/songs", headers=owner).json()
    assert [(song["song_id"], song["title"], song["use_count"]) for song in songs] == [
        (world.song_id, SONG_TITLE, 1)
    ]


def test_every_mounted_data_route_should_have_an_isolation_case():
    # Arrange
    served = _served_routes()
    accounted_for = set(CASES) | NON_DATA_ROUTES

    # Assert
    assert served == accounted_for, (
        f"routes with neither an isolation case nor an exemption: {sorted(served - accounted_for)}; "
        f"cases or exemptions for routes the app does not serve: {sorted(accounted_for - served)}"
    )


# AC-9: every route, once per kind of stranger — a leader of another church,
# and a leader of another team in the same church.
@pytest.mark.parametrize("stranger", STRANGERS)
@pytest.mark.parametrize("route", sorted(CASES), ids=lambda route: f"{route[0]} {route[1]}")
def test_another_teams_leader_should_not_reach_this_teams_data_AC_9(client, db_session, route, stranger):
    # Arrange
    world = World(client, db_session, stranger)

    # Act & Assert — each case calls its route as the outsider and judges the answer.
    CASES[route](world)

    # Assert — and whatever was answered, the owner's data is as it was.
    _assert_owner_data_is_untouched(world)
