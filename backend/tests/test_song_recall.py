"""When a song was sung: GET /songs/{id}/usages and the library's own counts.

A Sunday counts once it has come, by the calendar of the church and not of the
server. The clock is fixed here, and usages are filed through the service: the
placing route refuses a Sunday already gone by.
"""

import datetime as dt
from uuid import uuid4

import pytest

from app.models import Church, Conti, Score, Song, Team
from app.services import song as song_service
from test_song_split import OTHER_CHURCH, _register

LAST_YEAR = "2025-12-07"
TWO_WEEKS_AGO = "2026-12-06"
LAST_SUNDAY = "2026-12-13"
SUNDAY = "2026-12-20"
NEXT_SUNDAY = "2026-12-27"


@pytest.fixture()
def clock(monkeypatch):
    """Sets the instant the service reads, in UTC."""

    def set_to(instant: str) -> None:
        now = dt.datetime.fromisoformat(instant).replace(tzinfo=dt.UTC)
        monkeypatch.setattr(song_service, "utc_now", lambda: now)

    set_to("2026-12-16T03:00:00")  # a Wednesday, noon in Korea
    return set_to


def _upload(client, headers, title: str = "은혜") -> str:
    response = client.post(
        "/songs",
        json={"title": title, "filename": "score.png", "content_type": "image/png", "size": 1000},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    return response.json()["song_id"]


def _file(db_session, song_id: str, *weeks: str) -> None:
    song = db_session.get(Song, song_id)
    for week in weeks:
        song_service.add_usage(
            db_session,
            song,
            team_id=song.team_id,
            uploader_id=song.uploader_id,
            week_of=dt.date.fromisoformat(week),
        )
    db_session.commit()


def _set_timezone(db_session, song_id: str, timezone: str) -> None:
    team = db_session.get(Team, db_session.get(Song, song_id).team_id)
    db_session.get(Church, team.church_id).timezone = timezone
    db_session.commit()


def _weeks(client, headers, song_id: str) -> list[str]:
    response = client.get(f"/songs/{song_id}/usages", headers=headers)
    assert response.status_code == 200, response.text
    assert set(response.json()) == {"weeks"}
    return response.json()["weeks"]


def _counted(client, headers, song_id: str) -> tuple:
    response = client.get("/songs", headers=headers)
    assert response.status_code == 200, response.text
    [item] = [item for item in response.json() if item["song_id"] == song_id]
    return (item["use_count"], item["last_week_of"])


def test_a_coming_sunday_should_not_count_as_sung_AC_11(client, db_session, clock):
    # Arrange — two Sundays gone by and one still to come
    headers = _register(client)
    song_id = _upload(client, headers)
    _file(db_session, song_id, LAST_SUNDAY, SUNDAY, TWO_WEEKS_AGO)

    # Act & Assert — the later of the two that have passed
    assert _counted(client, headers, song_id) == (2, LAST_SUNDAY)
    assert _weeks(client, headers, song_id) == [LAST_SUNDAY, TWO_WEEKS_AGO]


def test_a_song_only_on_a_coming_sunday_should_have_no_record_AC_10(client, db_session, clock):
    # Arrange
    headers = _register(client)
    song_id = _upload(client, headers)
    _file(db_session, song_id, SUNDAY)

    # Act & Assert
    assert _counted(client, headers, song_id) == (0, None)
    assert _weeks(client, headers, song_id) == []


def test_every_sunday_should_be_listed_newest_first_across_years_AC_14(client, db_session, clock):
    # Arrange — filed out of order, beside another song's Sunday
    headers = _register(client)
    song_id = _upload(client, headers)
    _file(db_session, song_id, TWO_WEEKS_AGO, LAST_YEAR, LAST_SUNDAY)
    _file(db_session, _upload(client, headers, "다른 곡"), "2026-11-29")

    # Act
    weeks = _weeks(client, headers, song_id)

    # Assert — and as many as the library counts (AC-15)
    assert weeks == [LAST_SUNDAY, TWO_WEEKS_AGO, LAST_YEAR]
    assert _counted(client, headers, song_id)[0] == len(weeks)


def test_the_same_sunday_twice_should_count_once_AC_15(client, db_session, clock):
    # Arrange
    headers = _register(client)
    song_id = _upload(client, headers)
    _file(db_session, song_id, LAST_SUNDAY, LAST_SUNDAY)
    assert db_session.query(Score).filter(Score.song_id == song_id).count() == 2

    # Act & Assert
    assert _counted(client, headers, song_id) == (1, LAST_SUNDAY)
    assert _weeks(client, headers, song_id) == [LAST_SUNDAY]


def test_a_usage_without_a_sunday_should_not_be_listed(client, db_session, clock):
    # Arrange — a legacy library upload
    headers = _register(client)
    song_id = _upload(client, headers)
    _file(db_session, song_id, LAST_SUNDAY)
    legacy = db_session.query(Score).filter(Score.song_id == song_id).one()
    legacy.conti_id = None
    legacy.order_no = None
    db_session.commit()

    # Act & Assert
    assert _weeks(client, headers, song_id) == []
    assert _counted(client, headers, song_id) == (0, None)


@pytest.mark.parametrize(
    "timezone,instant,sung",
    [
        # Sunday 08:00 in Korea, while UTC still says Saturday
        ("Asia/Seoul", "2026-12-19T23:00:00", True),
        ("Asia/Seoul", "2026-12-19T15:00:00", True),
        ("Asia/Seoul", "2026-12-19T14:59:59", False),
        # Sunday by UTC, still Saturday evening in New York
        ("America/New_York", "2026-12-20T03:00:00", False),
        ("America/New_York", "2026-12-20T05:00:00", True),
        # Not zones: the default, Asia/Seoul, decides
        ("Nowhere/Land", "2026-12-19T23:00:00", True),
        ("", "2026-12-19T14:59:59", False),
        ("../etc/passwd", "2026-12-19T23:00:00", True),
    ],
)
def test_today_should_be_the_churchs_own_AC_12(client, db_session, clock, timezone, instant, sung):
    # Arrange
    headers = _register(client)
    song_id = _upload(client, headers)
    _file(db_session, song_id, SUNDAY)
    _set_timezone(db_session, song_id, timezone)

    # Act
    clock(instant)

    # Assert
    assert _counted(client, headers, song_id) == ((1, SUNDAY) if sung else (0, None))
    assert _weeks(client, headers, song_id) == ([SUNDAY] if sung else [])


def test_the_edit_answer_should_count_the_same_way(client, db_session, clock):
    # Arrange
    headers = _register(client)
    song_id = _upload(client, headers)
    _file(db_session, song_id, LAST_SUNDAY, SUNDAY, NEXT_SUNDAY)

    # Act
    body = client.patch(f"/songs/{song_id}", json={"title": "고친 제목"}, headers=headers).json()

    # Assert
    assert (body["use_count"], body["last_week_of"]) == (1, LAST_SUNDAY)


def test_another_teams_song_should_look_like_no_song_at_all_AC_17(client, db_session, clock):
    # Arrange
    owner = _register(client)
    song_id = _upload(client, owner)
    _file(db_session, song_id, LAST_SUNDAY)
    outsider = _register(client, OTHER_CHURCH)

    # Act
    real = client.get(f"/songs/{song_id}/usages", headers=outsider)
    missing = client.get(f"/songs/{uuid4()}/usages", headers=outsider)

    # Assert
    assert (real.status_code, real.json()) == (404, {"detail": "Song not found"})
    assert (missing.status_code, missing.json()) == (real.status_code, real.json())


def test_reading_the_sundays_without_a_token_should_return_401(client, clock):
    # Arrange
    song_id = _upload(client, _register(client))

    # Act & Assert
    assert client.get(f"/songs/{song_id}/usages").status_code == 401


def test_reading_the_sundays_should_write_nothing(client, db_session, clock):
    # Arrange
    headers = _register(client)
    song_id = _upload(client, headers)

    # Act
    _weeks(client, headers, song_id)

    # Assert
    assert db_session.query(Conti).count() == 0
    assert db_session.query(Score).count() == 0
