"""Pins the per-IP caps on the song and score write routes (M5 5.7a).

An upload route hands out a presigned PUT with no size cap on the object, so the
number of requests is the only thing bounding what a caller can store. The other
writes are capped at the same ceiling as reordering a conti.

The bucket is (client IP, route): one route shares it across the bare and the
/teams/{team_id} mount and across every id in the path, and no two routes share
one. slowapi's default keys a plain @limiter.limit on the concrete URL, which
would hand out a fresh budget per score id — these tests fail if that happens.

Set-up requests go out without X-Real-IP (key 127.0.0.1) and the measured ones
with a TEST-NET-3 address, because set-up calls POST /songs and POST usages and
would otherwise spend the budget being measured. The limits are read from
app/rate_limit.py rather than repeated, except in the one test that pins them.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Callable
from dataclasses import dataclass

import pytest
from limits import parse

from account_helpers import legacy_signup
from app.rate_limit import RATE_LIMIT_MESSAGE, SONG_SCORE_UPLOAD_LIMIT, SONG_SCORE_WRITE_LIMIT, limiter
from song_helpers import file_usage

UPLOAD_PER_MINUTE = int(SONG_SCORE_UPLOAD_LIMIT.split("/")[0])
WRITE_PER_MINUTE = int(SONG_SCORE_WRITE_LIMIT.split("/")[0])

CALLER_IP = "203.0.113.20"
OTHER_CALLER_IP = "203.0.113.21"

# Relative to today: a past week is refused with 422, which the limiter never
# sees. The set-up places both songs on SET_UP_WEEK; the measured placement goes
# to PLACE_WEEK so its first answer is a 200 and every one after it a 409.
SET_UP_WEEK = dt.date.today() + dt.timedelta(days=7)
PLACE_WEEK = dt.date.today() + dt.timedelta(days=14)

LEADER_PAYLOAD = {
    "name": "leader",
    "email": "rate-leader@example.com",
    "password": "Password1",
    "church": "Rate Limit Church",
    "church_address": "Seoul",
    "agreed_terms": True,
}

PNG_FILE = {"filename": "rescan.png", "content_type": "image/png", "size": 1000}


@dataclass
class Church:
    team_id: str
    auth: dict
    song_ids: tuple[str, str]
    score_ids: tuple[str, str]


@pytest.fixture()
def church(client) -> Church:
    """A leader with two songs, each placed on SET_UP_WEEK — all from 127.0.0.1."""
    founded = legacy_signup(client, LEADER_PAYLOAD)
    assert founded.status_code == 201, founded.text
    auth = {"Authorization": f"Bearer {founded.json()['tokens']['access_token']}"}
    first = file_usage(client, auth, title="Rate Song A", week=SET_UP_WEEK).json()
    second = file_usage(client, auth, title="Rate Song B", week=SET_UP_WEEK).json()
    return Church(
        team_id=founded.json()["user"]["team_id"],
        auth=auth,
        song_ids=(first["song_id"], second["song_id"]),
        score_ids=(first["score_id"], second["score_id"]),
    )


@dataclass(frozen=True)
class Route:
    ac: str
    method: str
    module: str
    function: str
    limit: str
    # The status of the first request with the default ids; every later one may
    # differ (a 404 after a delete, a 409 after a placement) and still counts.
    first_status: int
    path: Callable[[Church, int], str]
    body: Callable[[Church, int], dict | None]


def _song(c: Church, which: int) -> str:
    return c.song_ids[which]


def _score(c: Church, which: int) -> str:
    return c.score_ids[which]


ROUTES = [
    Route(
        "AC-1", "POST", "song", "upload_song", SONG_SCORE_UPLOAD_LIMIT, 201,
        lambda c, w: "/songs",
        lambda c, n: {"title": f"Fresh Song {n}", "filename": "score.png", "content_type": "image/png", "size": 1000},
    ),
    Route(
        "AC-2", "POST", "song", "sign_song_file_upload", SONG_SCORE_UPLOAD_LIMIT, 200,
        lambda c, w: f"/songs/{_song(c, w)}/file",
        lambda c, n: PNG_FILE,
    ),
    Route(
        "AC-3", "POST", "score", "create_score_file_upload", SONG_SCORE_UPLOAD_LIMIT, 200,
        lambda c, w: f"/scores/{_score(c, w)}/file",
        lambda c, n: PNG_FILE,
    ),
    Route(
        "AC-4", "POST", "score", "create_score_edit_upload", SONG_SCORE_UPLOAD_LIMIT, 200,
        lambda c, w: f"/scores/{_score(c, w)}/edited-file",
        lambda c, n: {"size": 1000},
    ),
    Route(
        "AC-5", "PATCH", "song", "update_song", SONG_SCORE_WRITE_LIMIT, 200,
        lambda c, w: f"/songs/{_song(c, w)}",
        lambda c, n: {"title": f"Renamed Song {n}"},
    ),
    Route(
        "AC-6", "DELETE", "song", "delete_song", SONG_SCORE_WRITE_LIMIT, 204,
        lambda c, w: f"/songs/{_song(c, w)}",
        lambda c, n: None,
    ),
    Route(
        "AC-7", "POST", "song", "place_song", SONG_SCORE_WRITE_LIMIT, 200,
        lambda c, w: f"/songs/{_song(c, w)}/usages",
        lambda c, n: {"week_of": PLACE_WEEK.isoformat()},
    ),
    Route(
        "AC-8", "PUT", "score", "save_score_edit", SONG_SCORE_WRITE_LIMIT, 200,
        lambda c, w: f"/scores/{_score(c, w)}/edit",
        lambda c, n: {"edited_file_uri": f"scores/{c.team_id}/edited.png", "edit_doc": {}},
    ),
    Route(
        "AC-9", "DELETE", "score", "delete_score_edit", SONG_SCORE_WRITE_LIMIT, 200,
        lambda c, w: f"/scores/{_score(c, w)}/edit",
        lambda c, n: None,
    ),
    Route(
        "AC-10", "PATCH", "score", "update_score", SONG_SCORE_WRITE_LIMIT, 200,
        lambda c, w: f"/scores/{_score(c, w)}",
        lambda c, n: {"title": f"Renamed Week {n}"},
    ),
    Route(
        "AC-11", "DELETE", "score", "delete_score", SONG_SCORE_WRITE_LIMIT, 204,
        lambda c, w: f"/scores/{_score(c, w)}",
        lambda c, n: None,
    ),
]
ROUTE_BY_FUNCTION = {route.function: route for route in ROUTES}
EACH_ROUTE = pytest.mark.parametrize("route", ROUTES, ids=[f"{r.ac} {r.method} {r.function}" for r in ROUTES])

READ_ROUTES = [
    ("score", "list_scores"),
    ("score", "get_score"),
    ("score", "get_score_edit"),
    ("song", "list_songs"),
]


def _per_minute(route: Route) -> int:
    return int(route.limit.split("/")[0])


def _send(client, c: Church, route: Route, attempt: int, *, ip: str, on_team: bool = False, which: int = 0):
    path = route.path(c, which)
    if on_team:
        path = f"/teams/{c.team_id}{path}"
    return client.request(route.method, path, json=route.body(c, attempt), headers={**c.auth, "X-Real-IP": ip})


def _assert_rate_limited(response) -> None:
    assert response.status_code == 429, f"expected 429, got {response.status_code}: {response.text}"
    assert response.json() == {"detail": RATE_LIMIT_MESSAGE}


# AC-1 AC-2 AC-3 AC-4 AC-5 AC-6 AC-7 AC-8 AC-9 AC-10 AC-11
@EACH_ROUTE
def test_a_burst_past_the_limit_should_return_429(client, church, route):
    # Arrange
    allowed = [_send(client, church, route, attempt, ip=CALLER_IP) for attempt in range(_per_minute(route))]

    # Act
    blocked = _send(client, church, route, _per_minute(route), ip=CALLER_IP)

    # Assert
    assert allowed[0].status_code == route.first_status, allowed[0].text
    rejected = [(n + 1, r.status_code) for n, r in enumerate(allowed) if r.status_code == 429]
    assert rejected == [], f"requests inside the limit were refused: {rejected}"
    _assert_rate_limited(blocked)


# AC-12: the bare path and /teams/{team_id} spend one bucket.
@EACH_ROUTE
def test_the_bare_and_the_team_path_should_share_one_bucket_AC_12(client, church, route):
    # Arrange: alternate the two mounts until together they reach the limit.
    allowed = [
        _send(client, church, route, attempt, ip=CALLER_IP, on_team=attempt % 2 == 1)
        for attempt in range(_per_minute(route))
    ]
    last_was_team = (_per_minute(route) - 1) % 2 == 1

    # Act: one more on the mount that was not used last.
    blocked = _send(client, church, route, _per_minute(route), ip=CALLER_IP, on_team=not last_was_team)

    # Assert
    assert allowed[0].status_code == route.first_status, allowed[0].text
    assert allowed[1].text != '{"detail":"Not Found"}', "the team path matched no route"
    assert [r.status_code for r in allowed if r.status_code == 429] == []
    _assert_rate_limited(blocked)


def test_filling_the_bare_path_should_block_the_team_path_AC_12(client, church):
    route = ROUTE_BY_FUNCTION["create_score_file_upload"]
    for attempt in range(_per_minute(route)):
        assert _send(client, church, route, attempt, ip=CALLER_IP).status_code == 200

    blocked = _send(client, church, route, _per_minute(route), ip=CALLER_IP, on_team=True)

    _assert_rate_limited(blocked)


# AC-13: a different id in the path is not a fresh budget — one upload, one write.
@pytest.mark.parametrize(
    "function",
    ["create_score_file_upload", "update_song"],
    ids=["AC-13 upload POST /scores/{id}/file", "AC-13 write PATCH /songs/{id}"],
)
def test_two_ids_of_one_route_should_share_one_bucket_AC_13(client, church, function):
    # Arrange
    route = ROUTE_BY_FUNCTION[function]
    allowed = [
        _send(client, church, route, attempt, ip=CALLER_IP, which=attempt % 2) for attempt in range(_per_minute(route))
    ]

    # Act: the id that has been used fewer times so far.
    blocked = _send(client, church, route, _per_minute(route), ip=CALLER_IP, which=_per_minute(route) % 2)

    # Assert
    assert [r.status_code for r in allowed] == [200] * _per_minute(route)
    _assert_rate_limited(blocked)


# AC-14: exhausting one route leaves every other route's bucket untouched.
def test_an_exhausted_upload_route_should_not_block_the_other_routes_AC_14(client, church):
    # Arrange
    upload = ROUTE_BY_FUNCTION["upload_song"]
    for attempt in range(_per_minute(upload)):
        _send(client, church, upload, attempt, ip=CALLER_IP)
    _assert_rate_limited(_send(client, church, upload, _per_minute(upload), ip=CALLER_IP))

    # Act: the three the design names first, with the status they must keep.
    named = {
        function: _send(client, church, ROUTE_BY_FUNCTION[function], 0, ip=CALLER_IP).status_code
        for function in ("sign_song_file_upload", "create_score_file_upload", "update_song")
    }

    # Assert
    assert named == {"sign_song_file_upload": 200, "create_score_file_upload": 200, "update_song": 200}


def test_an_exhausted_write_route_should_not_block_any_other_route_AC_14(client, church):
    """Two routes naming the same scope would share a bucket; this catches it."""
    # Arrange: exhaust PATCH /scores/{id} on the second score, so the deletes
    # below can use the first one.
    exhausted = ROUTE_BY_FUNCTION["update_score"]
    for attempt in range(_per_minute(exhausted)):
        _send(client, church, exhausted, attempt, ip=CALLER_IP, which=1)
    _assert_rate_limited(_send(client, church, exhausted, _per_minute(exhausted), ip=CALLER_IP, which=1))

    # Act: every other route once, deletes last so nothing they need is gone.
    others = [r for r in ROUTES if r is not exhausted]
    others.sort(key=lambda r: r.method == "DELETE")
    statuses = {r.function: _send(client, church, r, 0, ip=CALLER_IP).status_code for r in others}

    # Assert
    assert {f: s for f, s in statuses.items() if s == 429} == {}


# AC-15: the key is the client address, so another caller has its own budget.
def test_another_client_ip_should_not_share_the_bucket_AC_15(client, church):
    # Arrange
    route = ROUTE_BY_FUNCTION["create_score_file_upload"]
    for attempt in range(_per_minute(route)):
        _send(client, church, route, attempt, ip=CALLER_IP)
    _assert_rate_limited(_send(client, church, route, _per_minute(route), ip=CALLER_IP))

    # Act
    response = _send(client, church, route, 0, ip=OTHER_CALLER_IP)

    # Assert
    assert response.status_code == 200, response.text


def test_requests_refused_before_the_route_runs_should_not_spend_the_budget(client, church):
    """A 401 is decided in the dependency, before the limiter is reached.

    Counting them would let anyone behind the leader's address — the church's
    NAT — use up the leader's uploads without an account.
    """
    # Arrange
    route = ROUTE_BY_FUNCTION["upload_song"]
    anonymous = {"X-Real-IP": CALLER_IP}
    for attempt in range(_per_minute(route) + 1):
        refused = client.post("/songs", json=route.body(church, attempt), headers=anonymous)
        assert refused.status_code == 401, refused.text

    # Act
    response = _send(client, church, route, 0, ip=CALLER_IP)

    # Assert
    assert response.status_code == 201, response.text


# AC-16: which functions carry a limit, which limit, and that no two share a scope.
def test_only_the_eleven_write_routes_should_be_registered_with_the_limiter_AC_16():
    # Arrange
    registered = {}
    for route in ROUTES:
        name = f"app.routes.{route.module}.{route.function}"
        registered[route.function] = [(str(lim.limit), lim.scope) for lim in limiter._route_limits.get(name, [])]

    # Act
    expected_limits = {r.function: str(parse(r.limit)) for r in ROUTES}
    actual_limits = {f: [limit for limit, _ in limits] for f, limits in registered.items()}
    scopes = [scope for limits in registered.values() for _, scope in limits]

    # Assert
    assert actual_limits == {f: [limit] for f, limit in expected_limits.items()}
    assert len(scopes) == len(ROUTES)
    assert all(scopes), f"a route has no shared scope (would key on the URL): {registered}"
    assert len(set(scopes)) == len(ROUTES), f"two routes share a scope, hence a bucket: {registered}"


def test_the_four_read_routes_should_not_be_rate_limited_AC_16():
    names = [f"app.routes.{module}.{function}" for module, function in READ_ROUTES]

    limited = [
        name for name in names if name in limiter._route_limits or name in limiter._dynamic_route_limits
    ]

    assert limited == []


# AC-17: the values themselves. Changing one means changing this with its reason.
def test_the_limit_values_should_be_twenty_uploads_and_thirty_writes_per_minute_AC_17():
    assert (SONG_SCORE_UPLOAD_LIMIT, SONG_SCORE_WRITE_LIMIT) == ("20/minute", "30/minute")
