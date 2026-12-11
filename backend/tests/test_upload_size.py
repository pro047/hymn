"""Pins the size cap on the four presigned-upload routes (M5 5.7b).

Each route now takes a required integer `size` (bytes) in its body, refuses it
with 422 unless 0 < size <= MAX_OBJECT_BYTES, and signs it into the PUT as
Content-Length — so S3 refuses a PUT of any other size. "Eight ways" below is
the four routes on the bare and the /teams/{team_id} mount.

Signing is a local SigV4 computation (utils/s3.py), so nothing here reaches S3.
"""

from __future__ import annotations

import datetime as dt
from collections.abc import Callable
from dataclasses import dataclass
from itertools import count
from urllib.parse import parse_qs, urlparse

import pytest
from sqlalchemy import text

from account_helpers import legacy_signup
from app.utils import s3
from app.utils.s3 import MAX_OBJECT_BYTES
from song_helpers import file_usage

SET_UP_WEEK = dt.date.today() + dt.timedelta(days=7)

LEADER_PAYLOAD = {
    "name": "leader",
    "email": "upload-size-leader@example.com",
    "password": "Password1",
    "church": "Upload Size Church",
    "church_address": "Seoul",
    "agreed_terms": True,
}

INVALID_MESSAGE = "파일 크기가 올바르지 않습니다."
TOO_LARGE_MESSAGE = "파일은 20MB 이하만 올릴 수 있습니다."

_titles = count()


@dataclass
class Church:
    team_id: str
    auth: dict
    song_id: str
    score_id: str


@pytest.fixture()
def church(client) -> Church:
    founded = legacy_signup(client, LEADER_PAYLOAD)
    assert founded.status_code == 201, founded.text
    auth = {"Authorization": f"Bearer {founded.json()['tokens']['access_token']}"}
    placed = file_usage(client, auth, title="Upload Size Song", week=SET_UP_WEEK).json()
    return Church(
        team_id=founded.json()["user"]["team_id"],
        auth=auth,
        song_id=placed["song_id"],
        score_id=placed["score_id"],
    )


@dataclass(frozen=True)
class Route:
    name: str
    ok_status: int
    path: Callable[[Church], str]
    # The route's own fields without `size`; a fresh title each call so POST /songs
    # never answers 409 for a title the church already has.
    fields: Callable[[], dict]


ROUTES = [
    Route(
        "POST /songs",
        201,
        lambda c: "/songs",
        lambda: {"title": f"Size Song {next(_titles)}", "filename": "score.png", "content_type": "image/png"},
    ),
    Route(
        "POST /songs/{id}/file",
        200,
        lambda c: f"/songs/{c.song_id}/file",
        lambda: {"filename": "rescan.png", "content_type": "image/png"},
    ),
    Route(
        "POST /scores/{id}/file",
        200,
        lambda c: f"/scores/{c.score_id}/file",
        lambda: {"filename": "rescan.png", "content_type": "image/png"},
    ),
    Route(
        "POST /scores/{id}/edited-file",
        200,
        lambda c: f"/scores/{c.score_id}/edited-file",
        lambda: {},
    ),
]
EIGHT_WAYS = pytest.mark.parametrize(
    "route,on_team",
    [(route, on_team) for route in ROUTES for on_team in (False, True)],
    ids=[f"{route.name}{' (team)' if on_team else ''}" for route in ROUTES for on_team in (False, True)],
)


def _path(c: Church, route: Route, on_team: bool) -> str:
    return f"/teams/{c.team_id}{route.path(c)}" if on_team else route.path(c)


def _post(client, c: Church, route: Route, on_team: bool, body: dict):
    return client.post(_path(c, route, on_team), json=body, headers=c.auth)


def _size_errors(response) -> list[dict]:
    assert response.status_code == 422, f"expected 422, got {response.status_code}: {response.text}"
    return [item for item in response.json()["detail"] if item["loc"] == ["body", "size"]]


def _signed_headers(url: str) -> list[str]:
    query = parse_qs(urlparse(url).query)
    return query["X-Amz-SignedHeaders"][0].split(";")


def _song_count(db_session) -> int:
    return db_session.execute(text("SELECT count(*) FROM songs")).scalar_one()


# --- AC-1 / AC-5: a valid size is signed ------------------------------------


# AC-1
@EIGHT_WAYS
def test_a_leader_sending_size_1000_should_get_a_signed_upload_AC_1(client, church, route, on_team):
    # Act
    response = _post(client, church, route, on_team, {**route.fields(), "size": 1000})

    # Assert
    assert response.status_code == route.ok_status, response.text
    assert response.json()["s3_key"]
    assert response.json()["upload_url"].startswith("http")


# AC-5
@EIGHT_WAYS
def test_the_signed_upload_url_should_sign_content_length_AC_5(client, church, route, on_team):
    # Act
    response = _post(client, church, route, on_team, {**route.fields(), "size": 1000})

    # Assert
    assert response.status_code == route.ok_status, response.text
    assert "content-length" in _signed_headers(response.json()["upload_url"])


# --- AC-2 / AC-3 / AC-4: refusals --------------------------------------------


# AC-2
@EIGHT_WAYS
def test_a_body_without_size_should_return_422_missing_AC_2(client, church, route, on_team):
    # Act
    response = _post(client, church, route, on_team, route.fields())

    # Assert
    assert [item["type"] for item in _size_errors(response)] == ["missing"]


# AC-3
@EIGHT_WAYS
@pytest.mark.parametrize("size", [0, -1])
def test_a_size_of_zero_or_less_should_return_422_invalid_AC_3(client, church, route, on_team, size):
    # Act
    response = _post(client, church, route, on_team, {**route.fields(), "size": size})

    # Assert
    errors = _size_errors(response)
    assert len(errors) == 1, response.text
    assert errors[0]["type"] == "value_error"
    assert INVALID_MESSAGE in errors[0]["msg"]


# AC-4
@EIGHT_WAYS
def test_a_size_one_byte_over_the_cap_should_return_422_too_large_AC_4(client, church, route, on_team):
    # Act
    response = _post(client, church, route, on_team, {**route.fields(), "size": MAX_OBJECT_BYTES + 1})

    # Assert
    errors = _size_errors(response)
    assert len(errors) == 1, response.text
    assert errors[0]["type"] == "value_error"
    assert TOO_LARGE_MESSAGE in errors[0]["msg"]


# AC-4: the cap itself is allowed.
@EIGHT_WAYS
def test_a_size_exactly_at_the_cap_should_be_signed_AC_4(client, church, route, on_team):
    # Act
    response = _post(client, church, route, on_team, {**route.fields(), "size": MAX_OBJECT_BYTES})

    # Assert
    assert response.status_code == route.ok_status, response.text
    assert "content-length" in _signed_headers(response.json()["upload_url"])


# Boundary beyond the ACs: size is a strict integer, so no coercion of these.
@EIGHT_WAYS
@pytest.mark.parametrize("size", [True, "1000", 1000.0, None], ids=["bool", "string", "float", "null"])
def test_a_size_that_is_not_an_integer_should_return_422_int_type(client, church, route, on_team, size):
    # Act
    response = _post(client, church, route, on_team, {**route.fields(), "size": size})

    # Assert
    assert [item["type"] for item in _size_errors(response)] == ["int_type"]


# AC-14: what an old bundle's editor save sends — no body at all.
@pytest.mark.parametrize("on_team", [False, True], ids=["bare", "team"])
def test_an_edited_file_request_with_no_body_should_return_422_missing_body_AC_14(client, church, on_team):
    # Arrange
    path = f"/scores/{church.score_id}/edited-file"
    if on_team:
        path = f"/teams/{church.team_id}{path}"

    # Act
    response = client.post(path, headers=church.auth)

    # Assert
    assert response.status_code == 422, response.text
    body_errors = [item for item in response.json()["detail"] if item["loc"] == ["body"]]
    assert [item["type"] for item in body_errors] == ["missing"]


# --- AC-6: a refused POST /songs leaves no row behind ------------------------


# AC-6
@pytest.mark.parametrize("on_team", [False, True], ids=["bare", "team"])
@pytest.mark.parametrize(
    "size",
    ["omitted", 0, -1, MAX_OBJECT_BYTES + 1],
    ids=["omitted", "zero", "negative", "over-cap"],
)
def test_a_refused_song_upload_should_not_create_a_song_row_AC_6(client, db_session, church, on_team, size):
    # Arrange
    route = ROUTES[0]
    body = route.fields()
    if size != "omitted":
        body["size"] = size
    before = _song_count(db_session)

    # Act
    response = _post(client, church, route, on_team, body)

    # Assert
    assert response.status_code == 422, response.text
    assert _song_count(db_session) == before


# --- AC-7: the pure functions -------------------------------------------------


# AC-7
@pytest.mark.parametrize("size", [1, MAX_OBJECT_BYTES], ids=["one-byte", "at-cap"])
def test_presign_put_with_a_valid_size_should_sign_content_length_AC_7(size):
    # Act
    url = s3.presign_put("scores/x/y.png", size)

    # Assert
    assert "content-length" in _signed_headers(url)


# AC-7
@pytest.mark.parametrize("size", [0, MAX_OBJECT_BYTES + 1], ids=["zero", "over-cap"])
def test_presign_put_with_an_invalid_size_should_raise_value_error_AC_7(size):
    with pytest.raises(ValueError):
        s3.presign_put("scores/x/y.png", size)


# AC-7
def test_validate_upload_size_should_return_valid_sizes_unchanged_AC_7():
    assert [s3.validate_upload_size(n) for n in (1, 1000, MAX_OBJECT_BYTES)] == [1, 1000, MAX_OBJECT_BYTES]


# AC-7
@pytest.mark.parametrize(
    "size,message",
    [(0, INVALID_MESSAGE), (-1, INVALID_MESSAGE), (MAX_OBJECT_BYTES + 1, TOO_LARGE_MESSAGE)],
    ids=["zero", "negative", "over-cap"],
)
def test_validate_upload_size_should_refuse_out_of_range_sizes_with_the_message_AC_7(size, message):
    with pytest.raises(ValueError) as raised:
        s3.validate_upload_size(size)

    assert str(raised.value) == message


# AC-7: the messages and the cap are the values the design fixes.
def test_the_message_constants_and_the_cap_should_keep_their_values_AC_7():
    assert (s3.UPLOAD_SIZE_INVALID_MESSAGE, s3.UPLOAD_TOO_LARGE_MESSAGE, s3.MAX_OBJECT_BYTES) == (
        INVALID_MESSAGE,
        TOO_LARGE_MESSAGE,
        20 * 1024 * 1024,
    )
