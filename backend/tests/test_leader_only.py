"""Pins what a member may do inside their own church: read the scores, nothing else.

Only the leader uploads, places, edits and arranges; a member account exists so
that a person belongs to a church and can open its scores on the tablet. Every
data route is therefore either leader-only or explicitly open to members, and
the first test fails for a route that was added without choosing.

Cross-church access is test_church_isolation's subject. This file stays inside
one church.
"""

import io
from datetime import timedelta

import pytest
from PIL import Image

import test_church_isolation as isolation
from account_helpers import legacy_signup
from app.deps import get_object_reader
from app.main import app
from song_helpers import file_usage

THIS_WEEK = isolation.THIS_WEEK
WEEK = isolation.WEEK
NEXT_WEEK = (THIS_WEEK + timedelta(days=7)).isoformat()

LEADER_ONLY_DETAIL = {"detail": "인도자만 할 수 있는 작업입니다."}

LEADER_PAYLOAD = {
    "name": "leader",
    "email": "leader@example.com",
    "password": "Password1",
    "church": "Leader Only Church",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}

SONG_TITLE = "Amazing Grace"

# Open to a member: the two reads the tablet app shows a congregation its
# scores with. Everything else under LEADER_ONLY is refused with 403.
MEMBER_ALLOWED = {
    ("GET", "/scores"),
    ("GET", "/scores/{score_id}"),
    # AC-17: the same two reads under a team's address, and nothing more.
    ("GET", "/teams/{team_id}/scores"),
    ("GET", "/teams/{team_id}/scores/{score_id}"),
}


class Church:
    """One church: its leader, one member, and one song on this week."""

    def __init__(self, client):
        founded = legacy_signup(client, LEADER_PAYLOAD)
        assert founded.status_code == 201, founded.text
        joined = legacy_signup(
            client,
            {**LEADER_PAYLOAD, "email": "member@example.com", "join_code": founded.json()["church"]["code"]},
        )
        assert joined.status_code == 201, joined.text
        assert joined.json()["user"]["role"] == "member"

        self.client = client
        self.team_id = founded.json()["user"]["team_id"]
        self.leader = self._headers(founded.json())
        self.member = self._headers(joined.json())
        self.member_user_id = joined.json()["user"]["id"]
        placed = file_usage(client, self.leader, title=SONG_TITLE, week=THIS_WEEK).json()
        self.song_id = placed["song_id"]
        self.score_id = placed["score_id"]

    @staticmethod
    def _headers(account: dict) -> dict:
        return {"Authorization": f"Bearer {account['tokens']['access_token']}"}

    def snapshot(self) -> dict:
        """Everything a refused write could have changed, read as the leader."""
        client, leader = self.client, self.leader
        score = client.get(f"/scores/{self.score_id}", headers=leader).json()
        edit = client.get(f"/scores/{self.score_id}/edit", headers=leader).json()
        return {
            # Stored fields only. The presigned URLs beside them are signed
            # with the second they were issued in, so two reads a moment apart
            # differ without anything having changed.
            "score": {key: score[key] for key in ("id", "title", "week_of", "file_uri", "song_id")},
            "edit": {key: edit[key] for key in ("edited_file_uri", "edit_doc")},
            "songs": [
                (song["song_id"], song["title"], song["use_count"])
                for song in client.get("/songs", headers=leader).json()
            ],
            "this_week": self._placed(WEEK),
            "next_week": self._placed(NEXT_WEEK),
        }

    def _placed(self, week: str) -> list[str]:
        conti = self.client.get(f"/weeks/{week}/conti", headers=self.leader).json()
        return [item["score_id"] for page in conti["pages"] for item in page]


# Each request is one the leader may make, so that a 403 can only be about the
# caller's role and never about the body or the id.
LEADER_ONLY = {
    ("POST", "/scores/{score_id}/file"): lambda c: (
        f"/scores/{c.score_id}/file",
        {"json": {"filename": "rescan.png", "content_type": "image/png", "size": 1000}},
    ),
    ("GET", "/scores/{score_id}/edit"): lambda c: (f"/scores/{c.score_id}/edit", {}),
    ("POST", "/scores/{score_id}/edited-file"): lambda c: (
        f"/scores/{c.score_id}/edited-file",
        {"json": {"size": 1000}},
    ),
    ("PUT", "/scores/{score_id}/edit"): lambda c: (
        f"/scores/{c.score_id}/edit",
        {"json": {"edited_file_uri": f"scores/{c.team_id}/edited.png", "edit_doc": {}}},
    ),
    ("DELETE", "/scores/{score_id}/edit"): lambda c: (f"/scores/{c.score_id}/edit", {}),
    ("PATCH", "/scores/{score_id}"): lambda c: (f"/scores/{c.score_id}", {"json": {"title": "renamed"}}),
    ("DELETE", "/scores/{score_id}"): lambda c: (f"/scores/{c.score_id}", {}),
    ("GET", "/songs"): lambda c: ("/songs", {}),
    ("POST", "/songs"): lambda c: (
        "/songs",
        {"json": {"title": "A New Song", "filename": "score.png", "content_type": "image/png", "size": 1000}},
    ),
    ("POST", "/songs/{song_id}/usages"): lambda c: (f"/songs/{c.song_id}/usages", {"json": {"week_of": NEXT_WEEK}}),
    # library-song-recall AC-18: so is reading the Sundays a song was sung on.
    ("GET", "/songs/{song_id}/usages"): lambda c: (f"/songs/{c.song_id}/usages", {}),
    # AC-12: editing a song from the library is the leader's.
    ("PATCH", "/songs/{song_id}"): lambda c: (f"/songs/{c.song_id}", {"json": {"title": "renamed"}}),
    # AC-12: so is signing a replacement file for it.
    ("POST", "/songs/{song_id}/file"): lambda c: (
        f"/songs/{c.song_id}/file",
        {"json": {"filename": "rescan.png", "content_type": "image/png", "size": 1000}},
    ),
    # AC-14: deleting a song from the library is the leader's too.
    ("DELETE", "/songs/{song_id}"): lambda c: (f"/songs/{c.song_id}", {}),
    ("GET", "/weeks/{week_of}/pdf"): lambda c: (f"/weeks/{WEEK}/pdf", {}),
    ("GET", "/weeks/{week_of}/conti"): lambda c: (f"/weeks/{WEEK}/conti", {}),
    ("PATCH", "/weeks/{week_of}/conti/order"): lambda c: (
        f"/weeks/{WEEK}/conti/order",
        {"json": {"items": [{"score_id": c.score_id}]}},
    ),
}

TEAM_PREFIX = "/teams/{team_id}"


def _on_team_path(build):
    """The same request, sent to the church's team by its address."""

    def team_request(c):
        path, kwargs = build(c)
        return f"/teams/{c.team_id}{path}", kwargs

    return team_request


# AC-17: every leader-only route above is leader-only under /teams/{team_id} too
# (17), and so are the two invite-code routes that exist only there (2) — 19.
TEAM_LEADER_ONLY = {(method, TEAM_PREFIX + path): _on_team_path(build) for (method, path), build in LEADER_ONLY.items()}
TEAM_LEADER_ONLY[("GET", "/teams/{team_id}/join-code")] = lambda c: (f"/teams/{c.team_id}/join-code", {})
TEAM_LEADER_ONLY[("POST", "/teams/{team_id}/join-code")] = lambda c: (f"/teams/{c.team_id}/join-code", {})
# AC-405: the team's member list is the leader's as well — 20.
TEAM_LEADER_ONLY[("GET", "/teams/{team_id}/members")] = lambda c: (f"/teams/{c.team_id}/members", {})
# AC-13: handing the team over is the leader's — 21. The body names the
# church's member, so the leader's own request succeeds (a self-handover is 422).
TEAM_LEADER_ONLY[("POST", "/teams/{team_id}/leader-handover")] = lambda c: (
    f"/teams/{c.team_id}/leader-handover",
    {"json": {"user_id": c.member_user_id}},
)
LEADER_ONLY.update(TEAM_LEADER_ONLY)
# AC-851: sharing a week's conti to the board is the leader's. It exists only
# under a team's address, so it goes into LEADER_ONLY directly rather than into
# TEAM_LEADER_ONLY (which mirrors the unprefixed routes). The Church's leader
# has a nickname and a song on THIS_WEEK, so the leader's own request is 201.
LEADER_ONLY[("POST", "/teams/{team_id}/conti-posts")] = lambda c: (
    f"/teams/{c.team_id}/conti-posts",
    {"json": {"title": "분류 확인", "worship_date": WEEK, "week_of": WEEK}},
)


def _own_post(c) -> str:
    """A post the Church's leader shares from THIS_WEEK. Importing one's own
    post is allowed (M9 확정 B), so it is all the import routes need."""
    shared = c.client.post(
        f"/teams/{c.team_id}/conti-posts",
        json={"title": "가져오기 분류", "worship_date": WEEK, "week_of": WEEK},
        headers=c.leader,
    )
    assert shared.status_code == 201, shared.text
    return shared.json()["id"]


# AC-14: previewing and importing a board post into a Sunday are the leader's.
# Both exist only under a team's address. The leader's own request imports the
# post's song (in the library, not yet on NEXT_WEEK) into NEXT_WEEK — 200.
LEADER_ONLY[("GET", "/teams/{team_id}/conti-posts/{post_id}/import-plan/{week_of}")] = lambda c: (
    f"/teams/{c.team_id}/conti-posts/{_own_post(c)}/import-plan/{NEXT_WEEK}",
    {},
)
LEADER_ONLY[("POST", "/teams/{team_id}/conti-posts/{post_id}/import")] = lambda c: (
    f"/teams/{c.team_id}/conti-posts/{_own_post(c)}/import",
    {"json": {"week_of": NEXT_WEEK, "order": None}},
)
IMPORT_ROUTES = (
    ("GET", "/teams/{team_id}/conti-posts/{post_id}/import-plan/{week_of}"),
    ("POST", "/teams/{team_id}/conti-posts/{post_id}/import"),
)

# AC-851: reading a board post and setting one's own nickname need a signed-in
# account, not a team — served, but classified as non-data.
# AC-7: reading one's own nickname is the same kind of route as setting it.
SIGNED_IN_ONLY_BOARD_ROUTES = (
    ("GET", "/conti-posts/{post_id}"),
    ("PUT", "/auth/nickname"),
    ("GET", "/auth/nickname"),
    # AC-12: the board's month list is open to every signed-in account, like the detail.
    ("GET", "/conti-posts"),
    # AC-28: reporting a post needs a signed-in account, not a team.
    ("POST", "/conti-posts/{post_id}/reports"),
    # AC-13: the caller's own posts need a signed-in account, not a team.
    ("GET", "/conti-posts/mine"),
    # AC-11 (m10-post-remove): taking down one's own post needs a signed-in account, not a team.
    ("DELETE", "/conti-posts/{post_id}"),
)


@pytest.fixture()
def sheet_reader():
    """The PDF route reads the song's file; give it one instead of S3."""
    buffer = io.BytesIO()
    Image.new("RGB", (40, 40), "white").save(buffer, "PNG")
    app.dependency_overrides[get_object_reader] = lambda: lambda key: buffer.getvalue()
    yield
    app.dependency_overrides.pop(get_object_reader, None)


def test_every_data_route_should_be_leader_only_or_explicitly_open_to_members():
    # Arrange
    data_routes = isolation._served_routes() - isolation.NON_DATA_ROUTES
    classified = set(LEADER_ONLY) | MEMBER_ALLOWED

    # Assert
    assert data_routes == classified, (
        f"data routes with no decision about members: {sorted(data_routes - classified)}; "
        f"decisions for routes the app does not serve: {sorted(classified - data_routes)}"
    )


# AC-20 — withdrawing is "signed in only": served, but not a team data route,
# so neither the leader-only list nor the member-allowed list may name it.
def test_withdraw_should_be_served_and_classified_as_signed_in_only_AC_20():
    # Arrange
    route = ("POST", "/auth/withdraw")
    data_routes = isolation._served_routes() - isolation.NON_DATA_ROUTES

    # Assert
    assert route in isolation._served_routes()
    assert route in isolation.NON_DATA_ROUTES
    assert route not in data_routes
    assert route not in LEADER_ONLY
    assert route not in MEMBER_ALLOWED


# AC-851 — the board's detail and the nickname route are "signed in only":
# served, but neither leader-only nor member-allowed team data.
@pytest.mark.parametrize("route", SIGNED_IN_ONLY_BOARD_ROUTES, ids=lambda route: f"{route[0]} {route[1]}")
def test_board_detail_and_nickname_should_be_served_and_classified_as_signed_in_only_AC_851(route):
    # Arrange
    data_routes = isolation._served_routes() - isolation.NON_DATA_ROUTES

    # Assert
    assert route in isolation._served_routes()
    assert route in isolation.NON_DATA_ROUTES
    assert route not in data_routes
    assert route not in LEADER_ONLY
    assert route not in MEMBER_ALLOWED


# AC-14 — the two import routes are served, leader-only team routes.
@pytest.mark.parametrize("route", IMPORT_ROUTES, ids=lambda route: f"{route[0]} {route[1]}")
def test_the_import_routes_should_be_served_and_leader_only_AC_14(route):
    # Assert
    assert route in isolation._served_routes()
    assert route in LEADER_ONLY
    assert route not in TEAM_LEADER_ONLY
    assert route not in MEMBER_ALLOWED
    assert route not in isolation.NON_DATA_ROUTES


# AC-851 — posting is a served, leader-only team route.
def test_posting_to_the_board_should_be_served_and_leader_only_AC_851():
    # Arrange
    route = ("POST", "/teams/{team_id}/conti-posts")

    # Assert
    assert route in isolation._served_routes()
    assert route in LEADER_ONLY
    assert route not in TEAM_LEADER_ONLY
    assert route not in MEMBER_ALLOWED
    assert route not in isolation.NON_DATA_ROUTES


@pytest.mark.parametrize("route", sorted(LEADER_ONLY), ids=lambda route: f"{route[0]} {route[1]}")
def test_a_member_should_be_refused_on_a_leader_only_route(client, sheet_reader, route):
    # Arrange
    church = Church(client)
    method = route[0]
    path, kwargs = LEADER_ONLY[route](church)
    before = church.snapshot()

    # Act
    refused = client.request(method, path, headers=church.member, **kwargs)

    # Assert — refused for the role, and nothing moved.
    assert refused.status_code == 403, refused.text
    assert refused.json() == LEADER_ONLY_DETAIL
    assert church.snapshot() == before

    # Assert — the same request is the leader's to make, so the 403 above was
    # about who asked and not about what was asked.
    allowed = client.request(method, path, headers=church.leader, **kwargs)
    assert allowed.status_code < 400, allowed.text


def test_a_member_should_still_list_the_churchs_scores(client):
    # Arrange
    church = Church(client)

    # Act
    response = client.get("/scores", headers=church.member)

    # Assert
    assert response.status_code == 200, response.text
    assert [item["id"] for item in response.json()] == [church.score_id]


# AC-17
def test_the_team_routes_should_add_exactly_eighteen_leader_only_and_two_member_routes_AC_17():
    # Assert
    team_routes = {route for route in set(LEADER_ONLY) | MEMBER_ALLOWED if route[1].startswith("/teams/")}
    # AC-13: the leader handover route makes it 20 leader-only, 22 in all.
    # library-song-recall AC-18: a song's sung Sundays make it 21, 23 in all.
    assert len(TEAM_LEADER_ONLY) == 21
    # AC-851: posting a conti to the board is one more team route — 24.
    # AC-14: previewing and importing a board post are two more — 26.
    assert len(team_routes) == 26
    assert {route for route in MEMBER_ALLOWED if route[1].startswith("/teams/")} == {
        ("GET", "/teams/{team_id}/scores"),
        ("GET", "/teams/{team_id}/scores/{score_id}"),
    }


# AC-17
def test_a_member_should_still_list_and_open_the_teams_scores_on_the_team_path_AC_17(client):
    # Arrange
    church = Church(client)

    # Act
    listed = client.get(f"/teams/{church.team_id}/scores", headers=church.member)
    opened = client.get(f"/teams/{church.team_id}/scores/{church.score_id}", headers=church.member)

    # Assert
    assert listed.status_code == 200, listed.text
    assert [item["id"] for item in listed.json()] == [church.score_id]
    assert opened.status_code == 200, opened.text
    assert opened.json()["title"] == SONG_TITLE


def test_a_member_should_still_open_one_of_the_churchs_scores(client):
    # Arrange
    church = Church(client)

    # Act
    response = client.get(f"/scores/{church.score_id}", headers=church.member)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json()["title"] == SONG_TITLE
