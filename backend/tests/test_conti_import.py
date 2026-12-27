"""Importing a board post into one of our team's Sundays (M9 9.3).

GET  /teams/{team_id}/conti-posts/{post_id}/import-plan/{week_of} — the preview
POST /teams/{team_id}/conti-posts/{post_id}/import                — the write

Each post song becomes one row on the Sunday: the library's song if the team
has that title, a blank (no sheet) song otherwise, and nothing at all if the
title is already on that Sunday or came earlier in the same post. The leader
may interleave the new songs between the Sunday's existing ones; the existing
ones keep their order. All of it is one transaction.

Accounts, teams and posts are written straight into the test database and
signed in with a minted token, the same way test_board_report.py does.
"""

import importlib
import itertools
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models import Church, ContiPost, ContiPostSong, Membership, Score, Song, Team, User
from app.services import song as song_service
from app.services.auth import issue_token_bundle
from app.services.song import normalize_title

POST_NOT_FOUND = {"detail": "게시글을 찾을 수 없습니다."}
ORDER_CHANGED = {"detail": "그 사이 날짜가 바뀌었습니다. 다시 열어 주세요."}
PAST_WEEK = "지난 날짜에는 악보를 등록할 수 없습니다."

_nicknames = (f"ci_{n}" for n in itertools.count())


def _ci():
    """The import service, read off its module so a missing one fails the tests
    that need it instead of the whole file's collection."""
    return importlib.import_module("app.services.conti_import")


def _slot(spec):
    """"x" is an existing score id, an int a post order_no, a tuple both, None neither."""
    if spec is None:
        return _ci().ImportSlot()
    if isinstance(spec, tuple):
        return _ci().ImportSlot(score_id=spec[0], post_order_no=spec[1])
    if isinstance(spec, int):
        return _ci().ImportSlot(post_order_no=spec)
    return _ci().ImportSlot(score_id=spec)


def _slots(*specs):
    return [_slot(spec) for spec in specs]


def _this_week_sunday() -> date:
    today = date.today()
    return today - timedelta(days=(today.weekday() + 1) % 7)


THIS_WEEK = _this_week_sunday()


def _week(n: int) -> date:
    return THIS_WEEK + timedelta(days=7 * n)


# ---------------------------------------------------------------- arrange helpers


class World:
    """Churches, teams and accounts made on demand; songs filed through the API."""

    def __init__(self, client, db_session):
        self.client = client
        self.db = db_session

    def church_team(self) -> str:
        church = Church(id=str(uuid4()), name=f"Import Church {uuid4().hex[:6]}")
        self.db.add(church)
        self.db.flush()
        team = Team(id=str(uuid4()), church_id=church.id, name="찬양팀", is_default=True)
        self.db.add(team)
        self.db.flush()
        return team.id

    def account(self, team_id: str | None, role: str = "leader") -> tuple[str, dict]:
        user = User(
            id=str(uuid4()),
            email=f"import-{uuid4().hex[:12]}@example.com",
            name="account",
            nickname=next(_nicknames),
        )
        self.db.add(user)
        self.db.flush()
        if team_id is not None:
            self.db.add(Membership(id=str(uuid4()), user_id=user.id, team_id=team_id, role=role))
            self.db.flush()
        bundle = issue_token_bundle(self.db, user=user, membership=None)
        self.db.commit()
        return user.id, {"Authorization": f"Bearer {bundle.access_token}"}

    def post(self, author_id: str | None, titles: list[str], *, hidden: bool = False) -> str:
        post = ContiPost(
            id=str(uuid4()),
            author_id=author_id,
            title="나눔 콘티",
            worship_date=date(2030, 3, 3),
            season=None,
            songs=[ContiPostSong(order_no=n, title=title) for n, title in enumerate(titles, start=1)],
        )
        if hidden:
            post.hidden_at = datetime.now(UTC).replace(tzinfo=None)
        self.db.add(post)
        self.db.commit()
        return post.id


class Leader:
    """A leader of one team, and the calls a test makes as them."""

    def __init__(self, world: World, team_id: str | None = None):
        self.world = world
        self.client = world.client
        self.db = world.db
        self.team_id = team_id or world.church_team()
        self.user_id, self.headers = world.account(self.team_id)

    @property
    def base(self) -> str:
        return f"/teams/{self.team_id}"

    def song(self, title: str) -> dict:
        response = self.client.post(
            f"{self.base}/songs",
            json={"title": title, "filename": "score.png", "content_type": "image/png", "size": 1000},
            headers=self.headers,
        )
        assert response.status_code == 201, response.text
        return {"song_id": response.json()["song_id"], "file_uri": response.json()["s3_key"]}

    def place(self, song_id: str, week: date) -> str:
        response = self.client.post(
            f"{self.base}/songs/{song_id}/usages", json={"week_of": week.isoformat()}, headers=self.headers
        )
        assert response.status_code == 200, response.text
        return response.json()["score_id"]

    def plan(self, post_id: str, week: date | str):
        week_text = week if isinstance(week, str) else week.isoformat()
        return self.client.get(f"{self.base}/conti-posts/{post_id}/import-plan/{week_text}", headers=self.headers)

    def import_(self, post_id: str, week: date | str, order=None):
        week_text = week if isinstance(week, str) else week.isoformat()
        return self.client.post(
            f"{self.base}/conti-posts/{post_id}/import",
            json={"week_of": week_text, "order": order},
            headers=self.headers,
        )

    def conti_items(self, week: date) -> list[dict]:
        response = self.client.get(f"{self.base}/weeks/{week.isoformat()}/conti", headers=self.headers)
        assert response.status_code == 200, response.text
        return [item for page in response.json()["pages"] for item in page]

    def rows(self, week: date) -> list[tuple]:
        """(title, song_id, file_url, file_uri) of the week's rows in conti order."""
        self.db.expire_all()
        ids = [item["score_id"] for item in self.conti_items(week)]
        rows = {s.id: s for s in self.db.query(Score).filter(Score.id.in_(ids)).all()} if ids else {}
        return [(rows[i].title, rows[i].song_id, rows[i].file_url, rows[i].file_uri) for i in ids]

    def counts(self) -> tuple[int, int]:
        self.db.expire_all()
        songs = self.db.query(Song).filter(Song.team_id == self.team_id).count()
        scores = self.db.query(Score).filter(Score.team_id == self.team_id).count()
        return songs, scores

    def library(self) -> list[dict]:
        response = self.client.get(f"{self.base}/songs", headers=self.headers)
        assert response.status_code == 200, response.text
        return response.json()


@pytest.fixture()
def world(client, db_session):
    return World(client, db_session)


@pytest.fixture()
def leader(world):
    return Leader(world)


@pytest.fixture()
def author(world):
    """Someone in another church who wrote the posts being imported."""
    team_id = world.church_team()
    user_id, _ = world.account(team_id)
    return user_id


# ---------------------------------------------------------------- pure: plan_import


def _lib(*pairs: tuple[str, str]) -> dict[str, str]:
    return {normalize_title(title): song_id for title, song_id in pairs}


# AC-15 · AC-16
def test_plan_import_should_mark_library_blank_and_skip_in_post_order():
    # Arrange
    post = [(1, "주 은혜임을"), (2, "새 노래"), (3, "평안"), (4, "주은혜임을")]
    library = _lib(("주 은혜임을", "s1"), ("평안", "s2"))

    # Act
    planned = _ci().plan_import(post, library, {"s2"})

    # Assert
    planned_song = _ci().PlannedSong
    assert planned == [
        planned_song(order_no=1, title="주 은혜임을", status="library", song_id="s1"),
        planned_song(order_no=2, title="새 노래", status="blank", song_id=None),
        planned_song(order_no=3, title="평안", status="skip", song_id="s2"),
        planned_song(order_no=4, title="주은혜임을", status="skip", song_id="s1"),
    ]


# AC-15: a repeated title that is not in the library is a blank once, then skipped.
def test_plan_import_should_skip_a_repeated_title_that_is_not_in_the_library():
    # Act
    planned = _ci().plan_import([(1, "새 노래"), (2, " 새  노래 ")], {}, set())

    # Assert
    assert [(p.order_no, p.status, p.song_id) for p in planned] == [(1, "blank", None), (2, "skip", None)]


# AC-16
def test_plan_import_of_an_empty_post_should_be_empty():
    assert _ci().plan_import([], _lib(("평안", "s2")), {"s2"}) == []


# ---------------------------------------------------------------- pure: merge_order


# AC-16
def test_merge_order_without_an_order_should_put_existing_first_then_post_order():
    # Act
    slots = _ci().merge_order(["x", "y"], [1, 3], None)

    # Assert
    assert slots == _slots("x", "y", 1, 3)


# AC-16
def test_merge_order_should_accept_new_songs_between_existing_ones():
    # Arrange
    order = _slots(3, "x", 1, "y")

    # Act
    slots = _ci().merge_order(["x", "y"], [1, 3], order)

    # Assert
    assert slots == _slots(3, "x", 1, "y")


# AC-16: an empty Sunday with no order is the post in its own order.
def test_merge_order_on_an_empty_week_should_be_the_post_order():
    assert _ci().merge_order([], [2, 1], None) == _slots(2, 1)


# AC-11 · AC-16: every way the order can disagree with the Sunday.
@pytest.mark.parametrize(
    "specs",
    [
        pytest.param(("y", 1, "x", 2), id="existing-reordered"),
        pytest.param(("x", 1, "y"), id="new-song-left-out"),
        pytest.param(("x", 1, 2), id="existing-song-left-out"),
        pytest.param(("x", "y", 1, 2, 3), id="not-importable-song"),
        pytest.param(("x", "y", "z", 1, 2), id="score-not-on-the-week"),
        pytest.param(("x", "y", 1, 1), id="new-song-twice"),
        pytest.param(("x", "x", "y", 1, 2), id="existing-song-twice"),
        pytest.param((("x", 1), "y", 2), id="slot-naming-both"),
        pytest.param(("x", "y", None, 1, 2), id="slot-naming-neither"),
    ],
)
def test_merge_order_should_refuse_an_order_that_does_not_match(specs):
    with pytest.raises(_ci().ImportOrderMismatch):
        _ci().merge_order(["x", "y"], [1, 2], _slots(*specs))


# ---------------------------------------------------------------- the preview


# AC-16: an empty Sunday is 200 with no existing songs (ContiEmpty does not escape).
def test_plan_for_an_empty_week_should_answer_200_with_no_existing_songs(leader, author):
    # Arrange
    leader.song("주 은혜임을")
    post_id = leader.world.post(author, ["주 은혜임을", "새 노래"])

    # Act
    response = leader.plan(post_id, _week(2))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {
        "week_of": _week(2).isoformat(),
        "existing": [],
        "songs": [
            {"order_no": 1, "title": "주 은혜임을", "status": "library"},
            {"order_no": 2, "title": "새 노래", "status": "blank"},
        ],
    }


# A weekday has a conti of its own; existing songs come in conti order.
def test_plan_for_a_weekday_should_answer_for_that_day_with_existing_songs_in_order(leader, author):
    # Arrange
    wednesday = _week(2) + timedelta(days=3)
    a = leader.song("평안")
    b = leader.song("은혜")
    first = leader.place(b["song_id"], wednesday)
    second = leader.place(a["song_id"], wednesday)
    leader.place(leader.song("새 노래")["song_id"], _week(2))
    post_id = leader.world.post(author, ["평안", "새 노래", "새노래"])

    # Act
    response = leader.plan(post_id, wednesday)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {
        "week_of": wednesday.isoformat(),
        "existing": [
            {"score_id": first, "title": "은혜", "is_blank": False},
            {"score_id": second, "title": "평안", "is_blank": False},
        ],
        "songs": [
            {"order_no": 1, "title": "평안", "status": "skip"},
            {"order_no": 2, "title": "새 노래", "status": "library"},
            {"order_no": 3, "title": "새노래", "status": "skip"},
        ],
    }


# AC-16: the preview is a read and does not refuse a past Sunday.
def test_plan_for_a_past_week_should_answer_200(leader, author):
    # Arrange
    post_id = leader.world.post(author, ["새 노래"])

    # Act
    response = leader.plan(post_id, _week(-2))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json()["week_of"] == _week(-2).isoformat()


# AC-16: build_import_plan itself turns an empty Sunday into [].
def test_build_import_plan_on_an_empty_week_should_return_no_entries(leader, author):
    # Arrange
    post_id = leader.world.post(author, ["새 노래"])
    post = leader.db.get(ContiPost, post_id)

    # Act
    entries, planned = _ci().build_import_plan(leader.db, team_id=leader.team_id, post=post, week_of=_week(2))

    # Assert
    assert entries == []
    assert [(p.order_no, p.title, p.status, p.song_id) for p in planned] == [(1, "새 노래", "blank", None)]


# ---------------------------------------------------------------- the import


# AC-8
def test_importing_a_mixed_post_into_an_empty_week_should_file_library_songs_and_one_blank(leader, author):
    # Arrange
    grace = leader.song("주 은혜임을")
    peace = leader.song("평안")
    post_id = leader.world.post(author, ["평안", "새 노래", "주 은혜임을"])

    # Act
    response = leader.import_(post_id, _week(2))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"week_of": _week(2).isoformat(), "imported": 3, "skipped": 0, "blank": 1}
    blanks = [song for song in leader.library() if song["title"] == "새 노래"]
    assert len(blanks) == 1
    assert (blanks[0]["file_url"], blanks[0]["file_uri"], blanks[0]["download_url"]) == (None, None, None)
    assert leader.rows(_week(2)) == [
        ("평안", peace["song_id"], leader.db.get(Song, peace["song_id"]).file_url, peace["file_uri"]),
        ("새 노래", blanks[0]["song_id"], None, None),
        ("주 은혜임을", grace["song_id"], leader.db.get(Song, grace["song_id"]).file_url, grace["file_uri"]),
    ]
    assert [item["is_blank"] for item in leader.conti_items(_week(2))] == [False, True, False]


# Regression (2026-12-17 dev check): production sessions do not autoflush
# (app/db.py), so the last song's conti_id was still pending when the week
# was re-read for ordering, and every import answered 500. The suite's
# session autoflushes, which hid it; this one turns that off like production.
def test_importing_should_succeed_on_a_session_that_does_not_autoflush(leader, author):
    # Arrange
    leader.song("평안")
    post_id = leader.world.post(author, ["평안", "새 노래", "또 새 노래"])
    leader.db.autoflush = False

    # Act
    response = leader.import_(post_id, _week(2))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"week_of": _week(2).isoformat(), "imported": 3, "skipped": 0, "blank": 2}
    assert [item["title"] for item in leader.conti_items(_week(2))] == ["평안", "새 노래", "또 새 노래"]


# AC-9
def test_importing_a_post_whose_song_is_already_on_the_week_should_skip_it(leader, author):
    # Arrange
    a = leader.song("에이")
    existing = leader.place(a["song_id"], _week(2))
    post_id = leader.world.post(author, ["에이", "비"])

    # Act
    response = leader.import_(post_id, _week(2))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"week_of": _week(2).isoformat(), "imported": 1, "skipped": 1, "blank": 1}
    rows = leader.rows(_week(2))
    assert [title for title, *_ in rows] == ["에이", "비"]
    assert [item["score_id"] for item in leader.conti_items(_week(2))][0] == existing


# AC-9: the same post into the same Sunday a second time changes nothing.
def test_importing_the_same_post_twice_should_skip_everything_the_second_time(leader, author):
    # Arrange
    leader.song("에이")
    post_id = leader.world.post(author, ["에이", "비"])
    first = leader.import_(post_id, _week(2))
    assert first.status_code == 200, first.text
    rows_before = leader.rows(_week(2))
    counts_before = leader.counts()

    # Act
    response = leader.import_(post_id, _week(2))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"week_of": _week(2).isoformat(), "imported": 0, "skipped": 2, "blank": 0}
    assert leader.rows(_week(2)) == rows_before
    assert leader.counts() == counts_before


# AC-10
def test_importing_with_an_order_should_interleave_and_keep_page_breaks(leader, author):
    # Arrange
    x = leader.place(leader.song("엑스")["song_id"], _week(2))
    y = leader.place(leader.song("와이")["song_id"], _week(2))
    ordered = leader.client.patch(
        f"{leader.base}/weeks/{_week(2).isoformat()}/conti/order",
        json={"items": [{"score_id": x, "starts_new_page": False}, {"score_id": y, "starts_new_page": True}]},
        headers=leader.headers,
    )
    assert ordered.status_code == 200, ordered.text
    post_id = leader.world.post(author, ["에이", "비"])

    # Act
    response = leader.import_(
        post_id,
        _week(2),
        order=[{"score_id": x}, {"post_order_no": 1}, {"score_id": y}, {"post_order_no": 2}],
    )

    # Assert
    assert response.status_code == 200, response.text
    items = leader.conti_items(_week(2))
    assert [item["title"] for item in items] == ["엑스", "에이", "와이", "비"]
    assert [item["starts_new_page"] for item in items] == [False, False, True, False]


# AC-10: without an order the new songs go after the existing ones.
def test_importing_without_an_order_should_append_in_post_order(leader, author):
    # Arrange
    leader.place(leader.song("엑스")["song_id"], _week(2))
    leader.place(leader.song("와이")["song_id"], _week(2))
    post_id = leader.world.post(author, ["에이", "비"])

    # Act
    response = leader.import_(post_id, _week(2))

    # Assert
    assert response.status_code == 200, response.text
    assert [item["title"] for item in leader.conti_items(_week(2))] == ["엑스", "와이", "에이", "비"]


# AC-16: an empty Sunday takes an order of new songs only (운영 2026-12-18 — the web now always sends one).
def test_importing_into_an_empty_week_with_an_order_should_file_in_that_order(leader, author):
    # Arrange
    post_id = leader.world.post(author, ["에이", "비", "씨"])

    # Act
    response = leader.import_(
        post_id,
        _week(2),
        order=[{"post_order_no": 3}, {"post_order_no": 1}, {"post_order_no": 2}],
    )

    # Assert
    assert response.status_code == 200, response.text
    assert [item["title"] for item in leader.conti_items(_week(2))] == ["씨", "에이", "비"]


# AC-11
@pytest.mark.parametrize(
    "shape",
    ["reordered", "missing_new", "skipped_song", "foreign_score"],
)
def test_importing_with_a_mismatched_order_should_answer_409_and_write_nothing(leader, author, world, shape):
    # Arrange
    x = leader.place(leader.song("엑스")["song_id"], _week(2))
    y = leader.place(leader.song("와이")["song_id"], _week(2))
    elsewhere = leader.place(leader.song("딴곳")["song_id"], _week(3))
    post_id = world.post(author, ["에이", "비", "엑스"])
    orders = {
        "reordered": [{"score_id": y}, {"post_order_no": 1}, {"score_id": x}, {"post_order_no": 2}],
        "missing_new": [{"score_id": x}, {"post_order_no": 1}, {"score_id": y}],
        "skipped_song": [
            {"score_id": x},
            {"post_order_no": 1},
            {"score_id": y},
            {"post_order_no": 2},
            {"post_order_no": 3},
        ],
        "foreign_score": [
            {"score_id": x},
            {"score_id": y},
            {"score_id": elsewhere},
            {"post_order_no": 1},
            {"post_order_no": 2},
        ],
    }
    counts_before = leader.counts()
    rows_before = leader.rows(_week(2))

    # Act
    response = leader.import_(post_id, _week(2), order=orders[shape])

    # Assert
    assert response.status_code == 409
    assert response.json() == ORDER_CHANGED
    assert leader.counts() == counts_before
    assert leader.rows(_week(2)) == rows_before


# AC-11
@pytest.mark.parametrize("slot", [{"score_id": "x", "post_order_no": 1}, {}])
def test_importing_with_a_slot_naming_both_or_neither_should_answer_422(leader, author, slot):
    # Arrange
    post_id = leader.world.post(author, ["에이"])
    counts_before = leader.counts()

    # Act
    response = leader.import_(post_id, _week(2), order=[slot])

    # Assert
    assert response.status_code == 422
    assert leader.counts() == counts_before


# AC-12
def test_a_failure_part_way_should_leave_no_new_song_or_week_row(leader, author, monkeypatch):
    # Arrange
    leader.song("에이")
    post_id = leader.world.post(author, ["새 노래", "에이", "또 새 노래"])
    counts_before = leader.counts()
    real_add_usage = song_service.add_usage
    calls = {"n": 0}

    def failing_add_usage(*args, **kwargs):
        calls["n"] += 1
        if calls["n"] == 2:
            raise RuntimeError("boom")
        return real_add_usage(*args, **kwargs)

    monkeypatch.setattr(song_service, "add_usage", failing_add_usage)
    monkeypatch.setattr(_ci(), "add_usage", failing_add_usage, raising=False)

    # Act
    with TestClient(app, raise_server_exceptions=False, client=("127.0.0.1", 51000)) as failing_client:
        response = failing_client.post(
            f"{leader.base}/conti-posts/{post_id}/import",
            json={"week_of": _week(2).isoformat(), "order": None},
            headers=leader.headers,
        )

    # Assert — the route must not have committed anything; closing the request's
    # session (what get_session does in production) is a rollback.
    assert response.status_code == 500
    assert calls["n"] == 2
    leader.db.rollback()
    assert leader.counts() == counts_before
    assert leader.conti_items(_week(2)) == []


# AC-13
def test_imported_rows_should_not_carry_the_post_id_anywhere(leader, author):
    # Arrange
    leader.song("에이")
    post_id = leader.world.post(author, ["에이", "새 노래"])

    # Act
    response = leader.import_(post_id, _week(2))

    # Assert
    assert response.status_code == 200, response.text
    leader.db.expire_all()
    rows = leader.db.query(Score).filter(Score.team_id == leader.team_id).all()
    songs = leader.db.query(Song).filter(Song.team_id == leader.team_id).all()
    assert len(rows) == 2
    assert len(songs) == 2
    for obj in [*rows, *songs]:
        for column in obj.__table__.columns:
            value = getattr(obj, column.key)
            if isinstance(value, str):
                assert post_id not in value, f"{obj.__tablename__}.{column.key}"


# AC-19
def test_a_filled_blank_song_should_be_planned_from_the_library_next_time(leader, author):
    # Arrange
    post_id = leader.world.post(author, ["새 노래"])
    assert leader.import_(post_id, _week(2)).json()["blank"] == 1
    blank_id = next(s["song_id"] for s in leader.library() if s["title"] == "새 노래")
    key = f"scores/{leader.team_id}/{uuid4()}.png"
    filled = leader.client.patch(f"{leader.base}/songs/{blank_id}", json={"file_uri": key}, headers=leader.headers)
    assert filled.status_code == 200, filled.text

    # Act
    plan = leader.plan(post_id, _week(3))
    response = leader.import_(post_id, _week(3))

    # Assert
    assert plan.json()["songs"] == [{"order_no": 1, "title": "새 노래", "status": "library"}]
    assert response.json() == {"week_of": _week(3).isoformat(), "imported": 1, "skipped": 0, "blank": 0}
    assert leader.rows(_week(3))[0][1:] == (blank_id, leader.db.get(Song, blank_id).file_url, key)


# AC-21
def test_importing_my_own_post_should_answer_200(leader):
    # Arrange
    post_id = leader.world.post(leader.user_id, ["새 노래"])

    # Act
    response = leader.import_(post_id, _week(2))

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"week_of": _week(2).isoformat(), "imported": 1, "skipped": 0, "blank": 1}


# ---------------------------------------------------------------- who may, and what is refused


# AC-14
def test_a_member_should_get_403_on_both_routes(world, leader, author):
    # Arrange
    _, member_headers = world.account(leader.team_id, role="member")
    post_id = world.post(author, ["새 노래"])
    counts_before = leader.counts()

    # Act
    plan = world.client.get(
        f"{leader.base}/conti-posts/{post_id}/import-plan/{_week(2).isoformat()}", headers=member_headers
    )
    imported = world.client.post(
        f"{leader.base}/conti-posts/{post_id}/import",
        json={"week_of": _week(2).isoformat(), "order": None},
        headers=member_headers,
    )

    # Assert
    assert plan.status_code == 403
    assert imported.status_code == 403
    assert leader.counts() == counts_before


# AC-14
def test_a_leader_of_another_team_should_get_404_on_our_team_path(world, leader, author):
    # Arrange
    outsider = Leader(world)
    post_id = world.post(author, ["새 노래"])
    counts_before = leader.counts()

    # Act
    plan = world.client.get(
        f"{leader.base}/conti-posts/{post_id}/import-plan/{_week(2).isoformat()}", headers=outsider.headers
    )
    imported = world.client.post(
        f"{leader.base}/conti-posts/{post_id}/import",
        json={"week_of": _week(2).isoformat(), "order": None},
        headers=outsider.headers,
    )

    # Assert
    assert plan.status_code == 404
    assert imported.status_code == 404
    assert leader.counts() == counts_before


# AC-14
@pytest.mark.parametrize("which", ["hidden", "missing"])
def test_a_hidden_or_missing_post_should_answer_404(leader, author, which):
    # Arrange
    post_id = leader.world.post(author, ["새 노래"], hidden=True) if which == "hidden" else str(uuid4())
    counts_before = leader.counts()

    # Act
    plan = leader.plan(post_id, _week(2))
    imported = leader.import_(post_id, _week(2))

    # Assert
    assert (plan.status_code, plan.json()) == (404, POST_NOT_FOUND)
    assert (imported.status_code, imported.json()) == (404, POST_NOT_FOUND)
    assert leader.counts() == counts_before


# AC-14
def test_importing_into_a_past_week_should_answer_422_with_the_past_week_message(leader, author):
    # Arrange
    post_id = leader.world.post(author, ["새 노래"])
    counts_before = leader.counts()

    # Act
    response = leader.import_(post_id, _week(-1))

    # Assert
    assert response.status_code == 422
    assert PAST_WEEK in response.text
    assert leader.counts() == counts_before


# AC-14: the new routes live only under a team.
def test_the_import_routes_should_not_exist_without_a_team_prefix(leader, author):
    # Arrange
    post_id = leader.world.post(author, ["새 노래"])

    # Act
    plan = leader.client.get(f"/conti-posts/{post_id}/import-plan/{_week(2).isoformat()}", headers=leader.headers)
    imported = leader.client.post(
        f"/conti-posts/{post_id}/import", json={"week_of": _week(2).isoformat()}, headers=leader.headers
    )

    # Assert
    assert plan.status_code in (404, 405)
    assert imported.status_code in (404, 405)
    with_team = leader.import_(post_id, _week(2))
    assert with_team.status_code == 200, with_team.text


def test_importing_into_a_weekday_should_fill_that_day_and_not_its_sunday(leader, author):
    # Arrange
    leader.place(leader.song("주일곡")["song_id"], _week(2))
    post_id = leader.world.post(author, ["평안", "은혜"])
    wednesday = _week(2) + timedelta(days=3)

    # Act
    response = leader.import_(post_id, wednesday)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json()["week_of"] == wednesday.isoformat()
    assert [item["title"] for item in leader.conti_items(wednesday)] == ["평안", "은혜"]
    assert [item["title"] for item in leader.conti_items(_week(2))] == ["주일곡"]
