"""A conti belongs to one day: a weekday service has its own, beside the Sunday's
(docs/prd/weekday-conti.md).

Days are counted from this week's Sunday, since the placing route refuses
anything before it. What depends on "today" fixes the service's clock instead.
"""

import datetime as dt

import pytest

from app.models import Church, Conti, Score, Song, Team
from app.services import song as song_service
from song_helpers import file_usage, library_song_id, serve_anonymous_scores
from test_song_split import OTHER_CHURCH, _register

THIS_SUNDAY = dt.date.today() - dt.timedelta(days=(dt.date.today().weekday() + 1) % 7)
SUNDAY = (THIS_SUNDAY + dt.timedelta(days=7)).isoformat()
WEDNESDAY = (THIS_SUNDAY + dt.timedelta(days=10)).isoformat()
NEXT_SUNDAY = (THIS_SUNDAY + dt.timedelta(days=14)).isoformat()

SCORE_KEYS = {
    "id",
    "church_id",
    "week_of",
    "title",
    "file_url",
    "file_uri",
    "download_url",
    "created_at",
    "song_id",
}


def _place(client, headers, title: str, day: str) -> str:
    return file_usage(client, headers, title=title, week=day).json()["score_id"]


def _conti(client, headers, day: str) -> list[tuple]:
    response = client.get(f"/weeks/{day}/conti", headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["week_of"] == day
    return [
        (item["score_id"], item["title"], item["starts_new_page"])
        for page in response.json()["pages"]
        for item in page
    ]


def _titles(client, headers, day: str) -> list[str]:
    return [title for _, title, _ in _conti(client, headers, day)]


def _listed(client, headers, path: str = "/scores") -> list[tuple]:
    response = client.get(path, headers=headers)
    assert response.status_code == 200, response.text
    return [(row["week_of"], row["title"]) for row in response.json()]


def _team_id(client, headers) -> str:
    [team] = client.get("/teams", headers=headers).json()
    return team["id"]


# AC-1, AC-2 — from the library (uploading and placing at once is the same call)
def test_a_song_placed_on_a_wednesday_should_be_on_that_day_only(client):
    headers = _register(client)

    _place(client, headers, "수요곡", WEDNESDAY)

    assert _titles(client, headers, WEDNESDAY) == ["수요곡"]
    assert _titles(client, headers, SUNDAY) == []
    assert _titles(client, headers, NEXT_SUNDAY) == []
    assert _listed(client, headers) == [(WEDNESDAY, "수요곡")]
    team_path = f"/teams/{_team_id(client, headers)}/scores"
    assert _listed(client, headers, team_path) == [(WEDNESDAY, "수요곡")]


# AC-1, AC-2 — by changing the score's date
def test_moving_a_score_to_the_wednesday_of_its_own_week_should_take_it_off_the_sunday(client):
    headers = _register(client)
    score_id = _place(client, headers, "은혜", SUNDAY)

    moved = client.patch(f"/scores/{score_id}", json={"week_of": WEDNESDAY}, headers=headers)

    assert moved.status_code == 200, moved.text
    assert moved.json()["week_of"] == WEDNESDAY
    assert _titles(client, headers, SUNDAY) == []
    assert _titles(client, headers, WEDNESDAY) == ["은혜"]
    assert _titles(client, headers, NEXT_SUNDAY) == []
    assert _listed(client, headers) == [(WEDNESDAY, "은혜")]


# AC-3, AC-19
def test_working_on_a_wednesday_should_leave_the_sunday_as_it_was(client, db_session):
    # Arrange — an arranged Sunday: reordered, split into pages, one sheet edited
    headers = _register(client)
    first, second = (_place(client, headers, title, SUNDAY) for title in ("하나", "둘"))
    arranged = client.patch(
        f"/weeks/{SUNDAY}/conti/order",
        json={
            "items": [
                {"score_id": second, "starts_new_page": False},
                {"score_id": first, "starts_new_page": True},
            ]
        },
        headers=headers,
    )
    assert arranged.status_code == 200, arranged.text

    def edit(score_id: str) -> str:
        key = client.post(
            f"/scores/{score_id}/edited-file", json={"size": 10}, headers=headers
        ).json()["s3_key"]
        saved = client.put(
            f"/scores/{score_id}/edit",
            json={"edited_file_uri": key, "edit_doc": {"objects": []}},
            headers=headers,
        )
        assert saved.status_code == 200, saved.text
        return key

    sunday_edit = edit(first)
    before = _conti(client, headers, SUNDAY)
    assert before == [(second, "둘", False), (first, "하나", True)]

    # Act — place, reorder, split, edit and delete on the Wednesday
    kept, dropped = (_place(client, headers, title, WEDNESDAY) for title in ("하나", "둘"))
    reordered = client.patch(
        f"/weeks/{WEDNESDAY}/conti/order",
        json={
            "items": [
                {"score_id": dropped, "starts_new_page": False},
                {"score_id": kept, "starts_new_page": True},
            ]
        },
        headers=headers,
    )
    assert reordered.status_code == 200, reordered.text
    assert _conti(client, headers, WEDNESDAY) == [(dropped, "둘", False), (kept, "하나", True)]
    wednesday_edit = edit(kept)
    assert client.delete(f"/scores/{dropped}", headers=headers).status_code == 204

    # Assert
    assert _titles(client, headers, WEDNESDAY) == ["하나"]
    assert _conti(client, headers, SUNDAY) == before
    db_session.expire_all()
    assert db_session.get(Score, first).edited_file_uri == sunday_edit
    assert db_session.get(Score, kept).edited_file_uri == wednesday_edit


# AC-4
def test_a_song_should_go_on_two_days_but_not_twice_on_one(client):
    headers = _register(client)
    _place(client, headers, "은혜", WEDNESDAY)
    _place(client, headers, "은혜", NEXT_SUNDAY)

    again = file_usage(client, headers, title="은혜", week=WEDNESDAY, expect=409)

    assert again.json() == {"detail": "이 곡은 이미 그 날짜에 등록되어 있습니다."}
    assert _listed(client, headers) == [(WEDNESDAY, "은혜"), (NEXT_SUNDAY, "은혜")]


# US-1 failure
def test_a_day_before_this_weeks_sunday_should_be_refused(client):
    headers = _register(client)
    song_id = library_song_id(client, headers, title="은혜")

    def place(day: dt.date):
        return client.post(
            f"/songs/{song_id}/usages", json={"week_of": day.isoformat()}, headers=headers
        )

    refused = place(THIS_SUNDAY - dt.timedelta(days=1))

    assert refused.status_code == 422, refused.text
    assert "지난 날짜에는 악보를 등록할 수 없습니다." in refused.text
    assert place(THIS_SUNDAY).status_code == 200


# AC-20 — what the tablets already in the field read
def test_the_anonymous_list_should_keep_its_keys_and_order_with_a_weekday_in_it(
    client, monkeypatch
):
    headers = _register(client)
    _place(client, headers, "다음주일", NEXT_SUNDAY)
    second = _place(client, headers, "수요둘", WEDNESDAY)
    first = _place(client, headers, "수요하나", WEDNESDAY)
    _place(client, headers, "주일", SUNDAY)
    client.patch(
        f"/weeks/{WEDNESDAY}/conti/order",
        json={"items": [{"score_id": first}, {"score_id": second}]},
        headers=headers,
    )
    serve_anonymous_scores(monkeypatch, client, headers)

    response = client.get("/scores")

    assert response.status_code == 200, response.text
    assert all(set(row) == SCORE_KEYS for row in response.json())
    assert [(row["week_of"], row["title"]) for row in response.json()] == [
        (SUNDAY, "주일"),
        (WEDNESDAY, "수요하나"),
        (WEDNESDAY, "수요둘"),
        (NEXT_SUNDAY, "다음주일"),
    ]


# --- "today" ------------------------------------------------------------------


@pytest.fixture()
def clock(monkeypatch):
    """Sets the instant the service reads, in UTC."""

    def set_to(instant: str) -> None:
        now = dt.datetime.fromisoformat(instant).replace(tzinfo=dt.UTC)
        monkeypatch.setattr(song_service, "utc_now", lambda: now)

    set_to("2026-12-30T03:00:00")  # Wednesday noon in Korea
    return set_to


def _file(db_session, song_id: str, *days: str) -> list[str]:
    """Through the service: the route refuses days gone by."""
    song = db_session.get(Song, song_id)
    scores = [
        song_service.add_usage(
            db_session,
            song,
            team_id=song.team_id,
            uploader_id=song.uploader_id,
            week_of=dt.date.fromisoformat(day),
        )
        for day in days
    ]
    db_session.commit()
    return [score.id for score in scores]


def _next_dates(client, headers) -> list:
    response = client.get("/teams", headers=headers)
    assert response.status_code == 200, response.text
    return [team["next_conti_date"] for team in response.json()]


# AC-9
@pytest.mark.parametrize(
    ("days", "expected"),
    [
        (["2027-01-03", "2026-12-30"], "2026-12-30"),
        (["2026-12-29", "2027-01-03"], "2027-01-03"),
        (["2026-12-27", "2026-12-29"], None),
        ([], None),
    ],
)
def test_my_teams_should_name_the_earliest_day_from_today_with_a_song(
    client, db_session, clock, days, expected
):
    headers = _register(client)
    _file(db_session, library_song_id(client, headers, title="은혜"), *days)

    assert _next_dates(client, headers) == [expected]


# AC-9 — "a day with a song" (PRD 3)
def test_a_blank_slot_should_count_and_an_emptied_day_should_not(client, db_session, clock):
    headers = _register(client)
    song_id = library_song_id(client, headers, title="은혜")
    [emptied, _] = _file(db_session, song_id, "2026-12-30", "2027-01-06")
    assert client.delete(f"/scores/{emptied}", headers=headers).status_code == 204
    assert db_session.query(Conti).filter(Conti.week_of == dt.date(2026, 12, 30)).count() == 1
    assert _next_dates(client, headers) == ["2027-01-06"]

    team_id = db_session.get(Song, song_id).team_id
    blank = song_service.create_blank_song(
        db_session, team_id=team_id, title="빈 자리", uploader_id=None
    )
    db_session.flush()
    _file(db_session, blank.id, "2027-01-01")

    assert _next_dates(client, headers) == ["2027-01-01"]


# AC-9 — the church's calendar, not the server's
def test_today_should_be_the_churchs_own(client, db_session, clock):
    clock("2026-12-29T16:00:00")  # already the 30th in Korea, the 29th in New York
    headers = _register(client)
    song_id = library_song_id(client, headers, title="은혜")
    _file(db_session, song_id, "2026-12-29", "2027-01-03")
    assert _next_dates(client, headers) == ["2027-01-03"]

    team = db_session.get(Team, db_session.get(Song, song_id).team_id)
    db_session.get(Church, team.church_id).timezone = "America/New_York"
    db_session.commit()

    assert _next_dates(client, headers) == ["2026-12-29"]


# AC-9
def test_each_team_should_get_its_own_day(client, db_session, clock):
    headers = _register(client)
    other = _register(client, OTHER_CHURCH)
    _file(db_session, library_song_id(client, headers, title="은혜"), "2026-12-30")
    _file(db_session, library_song_id(client, other, title="평안"), "2027-01-01")
    code = client.get(f"/teams/{_team_id(client, other)}/join-code", headers=other).json()["code"]

    joined = client.post("/teams/join", json={"join_code": code}, headers=headers)

    assert joined.status_code == 201, joined.text
    assert _next_dates(client, headers) == ["2026-12-30", "2027-01-01"]


# FR-6
def test_a_wednesday_and_the_sunday_of_one_week_should_count_as_two(client, db_session, clock):
    headers = _register(client)
    song_id = library_song_id(client, headers, title="은혜")
    _file(db_session, song_id, "2026-12-27", "2026-12-30", "2027-01-03")

    [item] = client.get("/songs", headers=headers).json()
    assert (item["use_count"], item["last_week_of"]) == (2, "2026-12-30")
    listed = client.get(f"/songs/{song_id}/usages", headers=headers).json()
    assert listed == {"weeks": ["2026-12-30", "2026-12-27"]}
