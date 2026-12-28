"""Which files the three sheet-upload routes accept (score-image-safety US-2)."""

import datetime as dt

import pytest
from sqlalchemy import text

from account_helpers import legacy_signup
from app.utils.files import extension_from_input
from song_helpers import file_usage

MESSAGE = "JPG, PNG, GIF, WebP만 올릴 수 있습니다."
WEEK = dt.date.today() + dt.timedelta(days=7)
LEADER = {
    "name": "leader",
    "email": "upload-type-leader@example.com",
    "password": "Password1",
    "church": "Upload Type Church",
    "church_address": "Seoul",
    "agreed_terms": True,
}


@pytest.fixture()
def world(client):
    founded = legacy_signup(client, LEADER)
    assert founded.status_code == 201, founded.text
    auth = {"Authorization": f"Bearer {founded.json()['tokens']['access_token']}"}
    placed = file_usage(client, auth, title="기존 곡", week=WEEK).json()
    paths = {
        "song": "/songs",
        "song-file": f"/songs/{placed['song_id']}/file",
        "score-file": f"/scores/{placed['score_id']}/file",
    }
    return auth, paths


def _rows(db_session):
    db_session.expire_all()
    return (
        db_session.execute(text("SELECT id, title, file_uri FROM songs ORDER BY id")).all(),
        db_session.execute(text("SELECT id, title, file_uri, edited_file_uri FROM scores ORDER BY id")).all(),
    )


EACH_ROUTE = pytest.mark.parametrize("route", ["song", "song-file", "score-file"])


# AC-7
@EACH_ROUTE
@pytest.mark.parametrize(
    "file",
    [
        {"filename": "IMG_1.HEIC", "content_type": "image/heic"},
        {"filename": "logo.svg", "content_type": "image/svg+xml"},
        {"filename": "score.pdf", "content_type": "application/pdf"},
        {"filename": "score"},
    ],
    ids=["heic", "svg", "pdf", "unknown"],
)
def test_an_unsupported_file_should_be_refused_with_422_and_change_nothing(client, db_session, world, route, file):
    # Arrange
    auth, paths = world
    before = _rows(db_session)

    # Act
    response = client.post(paths[route], json={"title": "새 곡", **file, "size": 1000}, headers=auth)

    # Assert — no field in loc, so the web shows the sentence without a label
    assert response.status_code == 422, response.text
    (error,) = response.json()["detail"]
    assert (error["loc"], error["msg"]) == (["body"], f"Value error, {MESSAGE}")
    assert _rows(db_session) == before


# AC-7
@EACH_ROUTE
def test_a_supported_file_should_be_signed_under_its_own_extension(client, world, route):
    # Arrange
    auth, paths = world

    # Act
    response = client.post(
        paths[route],
        json={"title": "새 곡", "filename": "악보.JFIF", "content_type": "image/jpeg", "size": 1000},
        headers=auth,
    )

    # Assert
    assert response.status_code in (200, 201), response.text
    assert response.json()["s3_key"].endswith(".jfif")


# AC-8 AC-9
@pytest.mark.parametrize(
    ("filename", "content_type", "expected"),
    [
        ("a.jpg", "image/jpeg", "jpg"),
        ("a.JPEG", "image/jpeg", "jpeg"),
        ("a.jfif", "image/pjpeg", "jfif"),
        ("a.PNG", "IMAGE/PNG", "png"),
        ("a.gif", "image/gif", "gif"),
        ("a.webp", "image/webp", "webp"),
        ("a.b.png", None, "png"),
        ("a.png", "", "png"),
        ("a.png", "application/octet-stream", "png"),
        ("a.png", "image/jpeg", "png"),
        ("악보", "image/jpeg", "jpg"),
        ("악보.", "image/webp", "webp"),
        (".png", "image/gif", "gif"),
        ("", "image/png; charset=binary", "png"),
        (None, "image/png", "png"),
    ],
)
def test_a_supported_name_or_type_should_give_the_extension(filename, content_type, expected):
    assert extension_from_input(filename, content_type) == expected


# AC-8 AC-9
@pytest.mark.parametrize(
    ("filename", "content_type"),
    [
        ("a.heic", "image/jpeg"),
        ("a.svg", None),
        ("a.png.exe", "image/png"),
        ("a.png", "image/svg+xml"),
        ("a.jpg", "application/pdf"),
        ("a.jpg", "text/plain"),
        ("악보", "image/heic"),
        ("악보", "application/octet-stream"),
        ("악보", ""),
        ("", None),
        (None, None),
    ],
)
def test_an_unsupported_name_or_type_should_raise_the_message(filename, content_type):
    with pytest.raises(ValueError) as raised:
        extension_from_input(filename, content_type)

    assert str(raised.value) == MESSAGE
