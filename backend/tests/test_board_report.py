"""POST /conti-posts/{post_id}/reports — reporting a board post, and hiding it.

Any signed-in account may report someone else's post once, picking one of four
reasons. A post is hidden the moment its reports come from at least two people
in at least two places: the union of the reporters' teams, where a living
account with no team is the one place "no team" and a withdrawn reporter is a
person but no place. A hidden post is gone from the detail (404), the list and
every count beside the list.

Accounts, teams and posts are written straight into the test database and
signed in with a minted token: what matters here is who is in which team, and
signups through the API would spend the signup rate limit on that.

The model, the service and the rate limit are read off their modules (not
imported by name), so a missing one fails the test that needs it instead of
the whole file.
"""

import itertools
import json
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import CheckConstraint, UniqueConstraint, delete, text
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from account_helpers import legacy_signup
from app import models, rate_limit
from app.models import Church, ContiPost, ContiPostSong, Membership, Team, User
from app.services import board as board_service
from app.services.auth import issue_token_bundle
from song_helpers import file_usage

POST_NOT_FOUND = {"detail": "게시글을 찾을 수 없습니다."}
OWN_POST = {"detail": "내 글은 신고할 수 없습니다."}
ALREADY_REPORTED = {"detail": "이미 신고한 글입니다."}

REASONS = ("ad", "abuse", "personal_info", "other")
POST_KEYS = {
    "id",
    "title",
    "worship_date",
    "season",
    "author_nickname",
    "songs",
    "created_at",
    "is_mine",
    "reported_by_me",
}
FORBIDDEN_KEYS = {"church_id", "team_id", "church", "church_name", "team_name", "file_url", "file_uri", "url", "s3_key"}

# A month no other post of a test is in, so the list answers are exact.
HIDDEN_DATE = date(2030, 5, 12)
OTHER_DATE = date(2031, 12, 21)

_nicknames = (f"rp_{n}" for n in itertools.count())
_signup_ips = (f"198.51.100.{n}" for n in itertools.cycle(range(1, 250)))


# ---------------------------------------------------------------- arrange helpers


class World:
    """One church with teams made on demand, and accounts placed in them."""

    def __init__(self, client, db_session):
        self.client = client
        self.db_session = db_session
        self.church = Church(id=str(uuid4()), name="Report Church")
        db_session.add(self.church)
        db_session.flush()

    def team(self, name: str) -> str:
        team = Team(id=str(uuid4()), church_id=self.church.id, name=name, is_default=False)
        self.db_session.add(team)
        self.db_session.flush()
        return team.id

    def account(self, *team_ids: str, role: str = "member", nickname: str | None = "") -> tuple[str, dict]:
        """(user id, auth headers) of an account in exactly these teams.
        nickname "" picks a fresh one; None leaves the account without one."""
        user = User(
            id=str(uuid4()),
            email=f"report-{uuid4().hex[:12]}@example.com",
            name="reporter",
            nickname=next(_nicknames) if nickname == "" else nickname,
        )
        self.db_session.add(user)
        self.db_session.flush()
        for team_id in team_ids:
            self.db_session.add(Membership(id=str(uuid4()), user_id=user.id, team_id=team_id, role=role))
        self.db_session.flush()
        bundle = issue_token_bundle(self.db_session, user=user, membership=None)
        self.db_session.commit()
        return user.id, {"Authorization": f"Bearer {bundle.access_token}"}

    def post(self, author_id: str | None, *, worship_date: date = HIDDEN_DATE, season: str | None = "easter") -> str:
        post = ContiPost(
            id=str(uuid4()),
            author_id=author_id,
            title="신고 대상 콘티",
            worship_date=worship_date,
            season=season,
            songs=[ContiPostSong(order_no=1, title="주 은혜임을"), ContiPostSong(order_no=2, title="은혜")],
        )
        self.db_session.add(post)
        self.db_session.commit()
        return post.id

    def report(self, post_id: str, headers: dict | None, body=None, ip: str | None = None):
        sent = dict(headers or {})
        if ip is not None:
            sent["X-Real-IP"] = ip
        return self.client.post(
            f"/conti-posts/{post_id}/reports",
            json={"reason": "ad"} if body is None else body,
            headers=sent,
        )

    def read(self, post_id: str, headers: dict):
        return self.client.get(f"/conti-posts/{post_id}", headers=headers)

    def month(self, headers: dict, day: date = HIDDEN_DATE):
        response = self.client.get("/conti-posts", params={"year": day.year, "month": day.month}, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    def hidden_at(self, post_id: str):
        self.db_session.expire_all()
        return self.db_session.execute(
            text("SELECT hidden_at FROM conti_posts WHERE id = :id"), {"id": post_id}
        ).scalar_one()

    def reports(self, post_id: str) -> list[tuple]:
        self.db_session.expire_all()
        rows = self.db_session.execute(
            text("SELECT reporter_id, reason FROM conti_post_reports WHERE post_id = :id ORDER BY created_at, id"),
            {"id": post_id},
        ).all()
        return [tuple(row) for row in rows]

    def report_count(self) -> int:
        self.db_session.expire_all()
        return self.db_session.execute(text("SELECT count(*) FROM conti_post_reports")).scalar_one()

    def hide(self, post_id: str) -> None:
        self.db_session.execute(
            text("UPDATE conti_posts SET hidden_at = now() WHERE id = :id"), {"id": post_id}
        )
        self.db_session.commit()
        self.db_session.expire_all()


@pytest.fixture()
def world(client, db_session):
    return World(client, db_session)


def _ids(posts: list[dict]) -> list[str]:
    return [post["id"] for post in posts]


# ---------------------------------------------------------------- reporting


# AC-1
def test_a_teamless_account_reporting_someone_elses_post_should_be_204_and_store_exactly_one_row_AC_1(world):
    # Arrange
    author_id, _ = world.account(world.team("X"), role="leader")
    post_id = world.post(author_id)
    reporter_id, reporter = world.account()
    started = datetime.now(UTC).replace(tzinfo=None)

    # Act
    response = world.report(post_id, reporter, {"reason": "ad"})

    # Assert
    assert response.status_code == 204, response.text
    assert response.content == b""
    rows = world.db_session.execute(
        text("SELECT post_id, reporter_id, reason, created_at FROM conti_post_reports")
    ).all()
    assert [tuple(row)[:3] for row in rows] == [(post_id, reporter_id, "ad")]
    created_at = rows[0][3]
    assert isinstance(created_at, datetime)
    assert abs(created_at - started) < timedelta(minutes=5)


# AC-2
@pytest.mark.parametrize("role", ["member", "leader"])
def test_a_team_member_or_leader_reporting_someone_elses_post_should_be_204_AC_2(world, role):
    # Arrange
    author_id, _ = world.account(world.team("X"), role="leader")
    post_id = world.post(author_id)
    reporter_id, reporter = world.account(world.team("Y"), role=role)

    # Act
    response = world.report(post_id, reporter, {"reason": "abuse"})

    # Assert
    assert response.status_code == 204, response.text
    assert world.reports(post_id) == [(reporter_id, "abuse")]


# AC-3
@pytest.mark.parametrize(
    "body",
    [{"reason": "spam"}, {}, {"reason": "ad", "detail": "광고입니다"}, {"reason": None}, {"reason": "AD"}],
    ids=["unknown-reason", "no-reason", "extra-field", "null-reason", "upper-case"],
)
def test_an_invalid_report_body_should_be_422_and_store_nothing_AC_3(world, body):
    # Arrange
    author_id, _ = world.account(world.team("X"))
    post_id = world.post(author_id)
    _, reporter = world.account()

    # Act
    response = world.report(post_id, reporter, body)

    # Assert
    assert response.status_code == 422, response.text
    assert world.report_count() == 0


# AC-3 — each of the four reasons is accepted and stored as sent.
def test_each_of_the_four_reasons_should_be_204_and_stored_as_sent_AC_3(world):
    # Arrange — four reporters in one team, so the post is never hidden on the way.
    author_id, _ = world.account(world.team("X"))
    post_id = world.post(author_id)
    team_y = world.team("Y")
    reporters = [world.account(team_y) for _ in REASONS]

    # Act
    statuses = [world.report(post_id, headers, {"reason": reason}).status_code for (_, headers), reason in
                zip(reporters, REASONS, strict=True)]

    # Assert
    assert statuses == [204, 204, 204, 204]
    stored = dict(world.reports(post_id))
    assert stored == {user_id: reason for (user_id, _), reason in zip(reporters, REASONS, strict=True)}
    assert world.hidden_at(post_id) is None


# AC-4
def test_the_author_reporting_their_own_post_should_be_409_and_store_nothing_AC_4(world):
    # Arrange
    author_id, author = world.account(world.team("X"), role="leader")
    post_id = world.post(author_id)

    # Act
    first = world.report(post_id, author)
    second = world.report(post_id, author)

    # Assert — the own-post answer, every time, never the duplicate one.
    assert (first.status_code, second.status_code) == (409, 409), (first.text, second.text)
    assert first.json() == OWN_POST
    assert second.json() == OWN_POST
    assert world.reports(post_id) == []


# AC-5
def test_reporting_the_same_post_twice_should_be_409_and_keep_one_row_AC_5(world):
    # Arrange
    author_id, _ = world.account(world.team("X"))
    post_id = world.post(author_id)
    reporter_id, reporter = world.account()
    assert world.report(post_id, reporter, {"reason": "ad"}).status_code == 204

    # Act — a different reason does not make it a different report.
    response = world.report(post_id, reporter, {"reason": "other"})

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == ALREADY_REPORTED
    assert world.reports(post_id) == [(reporter_id, "ad")]


# AC-6
@pytest.mark.parametrize(
    "headers",
    [None, {"Authorization": "Bearer not-a-token"}],
    ids=["no-authorization", "bad-token"],
)
def test_reporting_without_a_valid_token_should_be_401_and_store_nothing_AC_6(world, headers):
    # Arrange
    author_id, _ = world.account(world.team("X"))
    post_id = world.post(author_id)

    # Act
    response = world.report(post_id, headers)

    # Assert
    assert response.status_code == 401, response.text
    assert world.report_count() == 0


# AC-7
@pytest.mark.parametrize("post_id", [str(uuid4()), "not-a-uuid"], ids=["unknown-uuid", "not-a-uuid"])
def test_reporting_a_post_that_does_not_exist_should_be_404_AC_7(world, post_id):
    # Arrange
    _, reporter = world.account()

    # Act
    response = world.report(post_id, reporter)

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == POST_NOT_FOUND
    assert world.report_count() == 0


# ---------------------------------------------------------------- the threshold, as a pure function

X = "team-x"
Y = "team-y"
NO_TEAM = frozenset()


# AC-8
@pytest.mark.parametrize(
    ("reporter_teams", "expected"),
    [
        ([], False),
        ([frozenset({X})], False),
        ([frozenset({X, Y})], False),
        ([frozenset({X}), frozenset({X})], False),
        ([NO_TEAM, NO_TEAM], False),
        ([frozenset({X}), NO_TEAM], True),
        ([frozenset({X}), frozenset({Y})], True),
        ([frozenset({X, Y}), frozenset({X})], True),
        ([None, frozenset({X})], False),
        ([None, None], False),
        ([None, frozenset({X}), frozenset({Y})], True),
    ],
    ids=[
        "nobody",
        "one-person-one-team",
        "one-person-two-teams",
        "two-people-same-team",
        "two-people-no-team",
        "team-and-no-team",
        "two-teams",
        "union-of-teams",
        "withdrawn-and-one-team",
        "two-withdrawn",
        "withdrawn-and-two-teams",
    ],
)
def test_the_hide_threshold_should_need_two_people_and_two_places_AC_8(reporter_teams, expected):
    # Act
    verdict = board_service.meets_hide_threshold(reporter_teams)

    # Assert
    assert verdict is expected


# AC-8 — the two numbers the verdict is made of.
def test_the_hide_threshold_constants_should_be_two_people_and_two_teams_AC_8():
    # Assert
    assert (board_service.HIDE_MIN_REPORTERS, board_service.HIDE_MIN_TEAMS) == (2, 2)


# ---------------------------------------------------------------- hiding through the API


# AC-9
def test_two_reporters_of_the_same_team_should_not_hide_the_post_AC_9(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    team_x = world.team("X")
    _, first = world.account(team_x)
    _, second = world.account(team_x)
    _, third_party = world.account(world.team("Z"))

    # Act
    statuses = [world.report(post_id, first).status_code, world.report(post_id, second).status_code]

    # Assert
    assert statuses == [204, 204]
    assert world.hidden_at(post_id) is None
    assert world.read(post_id, third_party).status_code == 200
    assert _ids(world.month(third_party)["posts"]) == [post_id]


# AC-10
def test_two_teamless_reporters_should_not_hide_the_post_AC_10(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    _, first = world.account()
    _, second = world.account()
    _, third_party = world.account()

    # Act
    statuses = [world.report(post_id, first).status_code, world.report(post_id, second).status_code]

    # Assert
    assert statuses == [204, 204]
    assert world.hidden_at(post_id) is None
    assert world.read(post_id, third_party).status_code == 200
    assert _ids(world.month(third_party)["posts"]) == [post_id]


# AC-11
def test_reporters_of_two_different_teams_should_hide_the_post_from_everyone_AC_11(world):
    # Arrange
    author_id, author = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    _, first = world.account(world.team("X"))
    _, second = world.account(world.team("Y"))
    _, third_party = world.account()
    assert _ids(world.month(third_party)["posts"]) == [post_id]

    # Act
    first_status = world.report(post_id, first).status_code
    hidden_after_first = world.hidden_at(post_id)
    second_status = world.report(post_id, second).status_code

    # Assert — hidden by the second report, not before it.
    assert (first_status, second_status) == (204, 204)
    assert hidden_after_first is None
    hidden_at = world.hidden_at(post_id)
    assert isinstance(hidden_at, datetime)
    assert abs(hidden_at - datetime.now(UTC).replace(tzinfo=None)) < timedelta(minutes=5)
    for name, headers in {"author": author, "first": first, "second": second, "third party": third_party}.items():
        detail = world.read(post_id, headers)
        assert detail.status_code == 404, (name, detail.text)
        assert detail.json() == POST_NOT_FOUND, name
        assert world.month(headers)["posts"] == [], name


# AC-12
def test_a_reporter_in_two_teams_and_one_in_one_of_them_should_hide_the_post_AC_12(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    team_x, team_y = world.team("X"), world.team("Y")
    _, both = world.account(team_x, team_y)
    _, only_x = world.account(team_x)

    # Act
    statuses = [world.report(post_id, both).status_code, world.report(post_id, only_x).status_code]

    # Assert
    assert statuses == [204, 204]
    assert world.hidden_at(post_id) is not None


# AC-13
def test_a_teamless_reporter_and_a_team_reporter_should_hide_the_post_AC_13(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    _, teamless = world.account()
    _, in_x = world.account(world.team("X"))

    # Act
    statuses = [world.report(post_id, teamless).status_code, world.report(post_id, in_x).status_code]

    # Assert
    assert statuses == [204, 204]
    assert world.hidden_at(post_id) is not None


# AC-12 / AC-13 — the author's own team is not a place the author can add: the
# author cannot report, so one outside reporter alone never hides it.
def test_one_reporter_alone_should_never_hide_the_post_even_in_two_teams_AC_12(world):
    # Arrange
    author_id, author = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    _, both = world.account(world.team("X"), world.team("Y"))

    # Act
    statuses = [world.report(post_id, both).status_code, world.report(post_id, author).status_code]

    # Assert
    assert statuses == [204, 409]
    assert world.hidden_at(post_id) is None


# AC-14
def test_a_hidden_post_should_drop_out_of_every_count_beside_the_list_AC_14(world):
    # Arrange — the hidden post is the only one of its year, month and season.
    author_id, _ = world.account(world.team("A"), role="leader")
    hidden_id = world.post(author_id, worship_date=HIDDEN_DATE, season="easter")
    visible_id = world.post(author_id, worship_date=OTHER_DATE, season="christmas")
    _, viewer = world.account()
    before = world.month(viewer, HIDDEN_DATE)
    assert _ids(before["posts"]) == [hidden_id]
    assert before["season_counts"] == {"all": 1, "easter": 1, "wheat_harvest": 0, "thanksgiving": 0, "christmas": 0}
    assert before["months_with_posts"] == [HIDDEN_DATE.month]
    assert before["total"] == 2
    assert before["years_with_posts"] == [HIDDEN_DATE.year, OTHER_DATE.year]

    # Act
    world.hide(hidden_id)
    after = world.month(viewer, HIDDEN_DATE)
    other_month = world.month(viewer, OTHER_DATE)

    # Assert — exactly that one post less, in each of the five.
    assert after["posts"] == []
    assert after["season_counts"] == {"all": 0, "easter": 0, "wheat_harvest": 0, "thanksgiving": 0, "christmas": 0}
    assert after["months_with_posts"] == []
    assert after["total"] == 1
    assert after["years_with_posts"] == [OTHER_DATE.year]
    assert _ids(other_month["posts"]) == [visible_id]
    assert other_month["total"] == 1
    assert other_month["months_with_posts"] == [OTHER_DATE.month]
    assert other_month["season_counts"]["christmas"] == 1


# AC-14 — the season filter of the list leaves a hidden post out too.
def test_a_hidden_post_should_not_come_back_under_its_season_filter_AC_14(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    hidden_id = world.post(author_id, season="easter")
    shown_id = world.post(author_id, season="easter")
    _, viewer = world.account()
    world.hide(hidden_id)

    # Act
    response = world.client.get(
        "/conti-posts",
        params={"year": HIDDEN_DATE.year, "month": HIDDEN_DATE.month, "season": "easter"},
        headers=viewer,
    )

    # Assert
    assert response.status_code == 200, response.text
    assert _ids(response.json()["posts"]) == [shown_id]
    assert response.json()["season_counts"]["easter"] == 1


# AC-15
def test_reporting_a_hidden_post_should_be_404_and_store_nothing_AC_15(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    world.hide(post_id)
    _, reporter = world.account()

    # Act
    response = world.report(post_id, reporter)

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == POST_NOT_FOUND
    assert world.reports(post_id) == []


# AC-15 — "not found" comes before "your own post" and "already reported":
# a hidden post does not even admit it exists to its author or past reporters.
def test_a_hidden_post_should_be_404_for_its_author_and_for_someone_who_already_reported_it_AC_15(world):
    # Arrange
    author_id, author = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    _, first = world.account(world.team("X"))
    _, second = world.account(world.team("Y"))
    assert world.report(post_id, first).status_code == 204
    assert world.report(post_id, second).status_code == 204
    assert world.hidden_at(post_id) is not None

    # Act
    by_author = world.report(post_id, author)
    again = world.report(post_id, first)

    # Assert
    assert (by_author.status_code, again.status_code) == (404, 404), (by_author.text, again.text)
    assert by_author.json() == POST_NOT_FOUND
    assert again.json() == POST_NOT_FOUND
    assert len(world.reports(post_id)) == 2


# ---------------------------------------------------------------- the detail's two new fields


# AC-16
def test_the_detail_should_tell_each_viewer_whether_it_is_theirs_and_whether_they_reported_it_AC_16(world):
    # Arrange
    author_id, author = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    _, reporter = world.account()
    _, bystander = world.account()

    def flags(headers):
        body = world.read(post_id, headers).json()
        return body["is_mine"], body["reported_by_me"]

    # Act
    author_view = flags(author)
    before = flags(reporter)
    assert world.report(post_id, reporter, {"reason": "personal_info"}).status_code == 204
    after = flags(reporter)
    bystander_view = flags(bystander)

    # Assert
    assert author_view == (True, False)
    assert before == (False, False)
    assert after == (False, True)
    assert bystander_view == (False, False)


# AC-16 — the post answer is its author's view: theirs, not reported.
def test_the_posting_answer_should_be_mine_and_not_reported_AC_16(client):
    # Arrange
    leader = legacy_signup(
        client,
        {
            "name": "poster",
            "email": "report-poster@example.com",
            "password": "Password1",
            "nickname": "report_lead",
            "church": "Report Post Church",
            "church_address": "Seoul",
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert leader.status_code == 201, leader.text
    account = leader.json()
    headers = {"Authorization": f"Bearer {account['tokens']['access_token']}"}
    week = date.today() - timedelta(days=(date.today().weekday() + 1) % 7)
    file_usage(client, headers, title="Amazing Grace", week=week)

    # Act
    response = client.post(
        f"/teams/{account['user']['team_id']}/conti-posts",
        json={"title": "신고 확인", "worship_date": week.isoformat(), "week_of": week.isoformat()},
        headers=headers,
    )

    # Assert
    assert response.status_code == 201, response.text
    assert (response.json()["is_mine"], response.json()["reported_by_me"]) == (True, False)


# AC-17
def test_reporting_a_post_whose_author_withdrew_should_be_204_AC_17(world):
    # Arrange
    post_id = world.post(None)
    reporter_id, reporter = world.account()

    # Act
    response = world.report(post_id, reporter)
    detail = world.read(post_id, reporter)

    # Assert
    assert response.status_code == 204, response.text
    assert world.reports(post_id) == [(reporter_id, "ad")]
    assert (detail.json()["is_mine"], detail.json()["reported_by_me"]) == (False, True)


# ---------------------------------------------------------------- concurrency


CONCURRENCY_CHURCH = "Report Concurrency Church"


@pytest.fixture()
def committed_report_world(engine):
    """A church with teams X and Y, a reporter in each and a post, committed for
    real: two sessions have to see them. Removed again afterwards."""
    ids = {"church": str(uuid4()), "x": str(uuid4()), "y": str(uuid4()), "post": str(uuid4())}
    ids["a"], ids["b"], ids["author"] = str(uuid4()), str(uuid4()), str(uuid4())
    with Session(bind=engine) as setup:
        setup.add(Church(id=ids["church"], name=CONCURRENCY_CHURCH))
        setup.flush()
        setup.add_all(
            [
                Team(id=ids["x"], church_id=ids["church"], name="X", is_default=False),
                Team(id=ids["y"], church_id=ids["church"], name="Y", is_default=False),
            ]
        )
        for key in ("a", "b", "author"):
            setup.add(User(id=ids[key], email=f"race-{ids[key]}@example.com", name=key, nickname=next(_nicknames)))
        setup.flush()
        setup.add_all(
            [
                Membership(id=str(uuid4()), user_id=ids["a"], team_id=ids["x"], role="member"),
                Membership(id=str(uuid4()), user_id=ids["b"], team_id=ids["y"], role="member"),
            ]
        )
        setup.add(ContiPost(id=ids["post"], author_id=ids["author"], title="동시 신고", worship_date=HIDDEN_DATE))
        setup.commit()
    yield ids
    with Session(bind=engine) as cleanup:
        cleanup.execute(delete(ContiPost).where(ContiPost.id == ids["post"]))
        cleanup.execute(delete(User).where(User.id.in_([ids["a"], ids["b"], ids["author"]])))
        cleanup.execute(delete(Church).where(Church.id == ids["church"]))
        cleanup.commit()


# AC-18
def test_a_second_report_should_wait_on_the_first_and_then_see_it_AC_18(engine, committed_report_world):
    ids = committed_report_world
    with Session(bind=engine) as first, Session(bind=engine) as second:
        # Arrange — the first report is made and not yet committed.
        board_service.report_conti_post(first, reporter=first.get(User, ids["a"]), post_id=ids["post"], reason="ad")
        reporter_b = second.get(User, ids["b"])
        second.execute(text("SET LOCAL lock_timeout = '200ms'"))

        # Act / Assert — the second report on the same post waits for the first's lock.
        with pytest.raises(OperationalError) as waited:
            board_service.report_conti_post(second, reporter=reporter_b, post_id=ids["post"], reason="abuse")
        assert waited.value.orig.pgcode == "55P03"  # lock_not_available
        second.rollback()

        first.commit()
        with Session(bind=engine) as check:
            assert check.execute(
                text("SELECT hidden_at FROM conti_posts WHERE id = :id"), {"id": ids["post"]}
            ).scalar_one() is None

        # Act — once the first is committed, the second goes through and sees both.
        board_service.report_conti_post(
            second, reporter=second.get(User, ids["b"]), post_id=ids["post"], reason="abuse"
        )
        second.commit()

    # Assert — two people in two teams: hidden.
    with Session(bind=engine) as check:
        rows = check.execute(
            text("SELECT reporter_id, reason FROM conti_post_reports WHERE post_id = :id"),
            {"id": ids["post"]},
        ).all()
        hidden_at = check.execute(
            text("SELECT hidden_at FROM conti_posts WHERE id = :id"), {"id": ids["post"]}
        ).scalar_one()
    # Compared as a set: the order rows come back in is not part of the contract.
    assert len(rows) == 2
    assert {tuple(row) for row in rows} == {(ids["a"], "ad"), (ids["b"], "abuse")}
    assert hidden_at is not None


# AC-18 — the service raises its own errors, so the route can map them.
def test_the_service_should_raise_its_errors_for_own_duplicate_and_missing_posts_AC_18(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    reporter_id, _ = world.account()
    session = world.db_session
    author = session.get(User, author_id)
    reporter = session.get(User, reporter_id)
    board_service.report_conti_post(session, reporter=reporter, post_id=post_id, reason="ad")
    session.flush()

    # Act / Assert
    with pytest.raises(board_service.OwnPostReportError):
        board_service.report_conti_post(session, reporter=author, post_id=post_id, reason="ad")
    with pytest.raises(board_service.AlreadyReportedError):
        board_service.report_conti_post(session, reporter=reporter, post_id=post_id, reason="other")
    with pytest.raises(board_service.PostNotFoundError):
        board_service.report_conti_post(session, reporter=reporter, post_id=str(uuid4()), reason="ad")
    with pytest.raises(board_service.PostNotFoundError):
        board_service.report_conti_post(session, reporter=reporter, post_id="not-a-uuid", reason="ad")
    assert board_service.has_reported(session, post_id=post_id, user_id=reporter_id) is True
    assert board_service.has_reported(session, post_id=post_id, user_id=author_id) is False


# ---------------------------------------------------------------- the rate limit


# AC-19
def test_reporting_past_the_limit_from_one_address_should_be_429_AC_19(world):
    # Arrange — a different post each time, so no answer is the duplicate 409.
    limit = rate_limit.CONTI_POST_REPORT_LIMIT
    allowed = int(limit.split("/", 1)[0])
    author_id, _ = world.account(world.team("A"), role="leader")
    post_ids = [world.post(author_id) for _ in range(allowed + 1)]
    _, reporter = world.account()

    # Act
    responses = [world.report(post_id, reporter, ip="203.0.113.85") for post_id in post_ids]

    # Assert
    assert limit == "10/minute"
    assert [response.status_code for response in responses] == [204] * allowed + [429]
    assert responses[-1].json() == {"detail": rate_limit.RATE_LIMIT_MESSAGE}


# ---------------------------------------------------------------- the three decisions


# AC-20
def test_teams_should_be_counted_as_they_are_when_the_post_is_judged_AC_20(world):
    # Arrange — A reports from X, then moves from X to Y.
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    team_x, team_y = world.team("X"), world.team("Y")
    a_id, a = world.account(team_x)
    _, b = world.account(team_x)
    assert world.report(post_id, a).status_code == 204
    world.db_session.execute(delete(Membership).where(Membership.user_id == a_id))
    world.db_session.add(Membership(id=str(uuid4()), user_id=a_id, team_id=team_y, role="member"))
    world.db_session.commit()

    # Act — B reports from X: A is in Y by now.
    response = world.report(post_id, b)

    # Assert
    assert response.status_code == 204, response.text
    assert world.hidden_at(post_id) is not None


# AC-21
def test_a_withdrawn_reporter_should_still_count_as_a_person_but_add_no_team_AC_21(world):
    # Arrange — A reports from X and then withdraws (the account row is deleted).
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    team_x = world.team("X")
    a_id, a = world.account(team_x)
    _, b = world.account(team_x)
    _, c = world.account(world.team("Y"))
    assert world.report(post_id, a, {"reason": "abuse"}).status_code == 204
    world.db_session.execute(delete(User).where(User.id == a_id))
    world.db_session.commit()

    # Assert — the report stays, with no reporter.
    assert world.reports(post_id) == [(None, "abuse")]

    # Act — B from X: two people, one place.
    by_b = world.report(post_id, b)

    # Assert
    assert by_b.status_code == 204, by_b.text
    assert world.hidden_at(post_id) is None

    # Act — C from Y: three people, two places.
    by_c = world.report(post_id, c)

    # Assert
    assert by_c.status_code == 204, by_c.text
    assert world.hidden_at(post_id) is not None
    assert len(world.reports(post_id)) == 3


# AC-21 — withdrawal alone never opens a "no team" place: one withdrawn and one
# teamless reporter are two people but only one place.
def test_a_withdrawn_reporter_and_a_teamless_one_should_not_hide_the_post_AC_21(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    a_id, a = world.account(world.team("X"))
    _, teamless = world.account()
    assert world.report(post_id, a).status_code == 204
    world.db_session.execute(delete(User).where(User.id == a_id))
    world.db_session.commit()

    # Act
    response = world.report(post_id, teamless)

    # Assert
    assert response.status_code == 204, response.text
    assert world.hidden_at(post_id) is None


# AC-22
def test_an_account_without_a_nickname_should_be_able_to_report_AC_22(world):
    # Arrange
    author_id, _ = world.account(world.team("A"), role="leader")
    post_id = world.post(author_id)
    reporter_id, reporter = world.account(nickname=None)

    # Act
    response = world.report(post_id, reporter)

    # Assert
    assert response.status_code == 204, response.text
    assert world.reports(post_id) == [(reporter_id, "ad")]


# ---------------------------------------------------------------- the model against the database


# AC-23
def test_orm_report_constraint_fk_and_index_names_should_match_the_database_AC_23(db_session):
    # Arrange
    table = models.ContiPostReport.__table__
    expected = {
        "uq_conti_post_reports_post_reporter",
        "ck_conti_post_reports_reason",
        "fk_conti_post_reports_post_id_conti_posts",
        "fk_conti_post_reports_reporter_id_users",
    }

    # Act
    db_constraints = {
        row[0]
        for row in db_session.execute(
            text(
                "SELECT c.conname FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid "
                "WHERE t.relname = 'conti_post_reports' AND c.contype IN ('c', 'f', 'u')"
            )
        )
    }
    db_indexes = {
        row[0]
        for row in db_session.execute(
            text(
                "SELECT ci.relname FROM pg_index i JOIN pg_class ci ON ci.oid = i.indexrelid "
                "JOIN pg_class t ON t.oid = i.indrelid WHERE t.relname = 'conti_post_reports' "
                "AND NOT i.indisprimary AND NOT i.indisunique"
            )
        )
    }

    # Assert
    orm_constraints = {
        constraint.name
        for constraint in table.constraints
        if isinstance(constraint, CheckConstraint | UniqueConstraint)
    } | {fk.constraint.name for fk in table.foreign_keys}
    assert table.name == "conti_post_reports"
    assert orm_constraints == expected
    assert db_constraints == expected
    assert {index.name for index in table.indexes} == db_indexes == {"ix_conti_post_reports_reporter_id"}
    assert {
        fk.parent.name: (fk.target_fullname, fk.ondelete) for fk in table.foreign_keys
    } == {"post_id": ("conti_posts.id", "CASCADE"), "reporter_id": ("users.id", "SET NULL")}


# AC-23
def test_every_reason_constant_should_pass_the_database_check_and_spam_should_not_AC_23(db_session):
    # Arrange
    post = ContiPost(id=str(uuid4()), title="사유 확인", worship_date=HIDDEN_DATE)
    db_session.add(post)
    db_session.flush()
    reporters = [User(id=str(uuid4()), email=f"reason-{n}@example.com", name="r") for n in range(5)]
    db_session.add_all(reporters)
    db_session.flush()

    # Act
    for reporter, reason in zip(reporters, models.CONTI_POST_REPORT_REASONS, strict=False):
        db_session.add(models.ContiPostReport(post_id=post.id, reporter_id=reporter.id, reason=reason))
    db_session.flush()

    # Assert
    assert models.CONTI_POST_REPORT_REASONS == REASONS
    stored = db_session.execute(
        text("SELECT reason FROM conti_post_reports WHERE post_id = :id ORDER BY reason"), {"id": post.id}
    ).all()
    assert [row[0] for row in stored] == sorted(REASONS)
    created = db_session.execute(
        text("SELECT count(*) FROM conti_post_reports WHERE post_id = :id AND created_at IS NOT NULL"),
        {"id": post.id},
    ).scalar_one()
    assert created == 4
    with pytest.raises(IntegrityError, match="ck_conti_post_reports_reason"), db_session.begin_nested():
        db_session.add(models.ContiPostReport(post_id=post.id, reporter_id=reporters[4].id, reason="spam"))
        db_session.flush()


# AC-23 — a new post starts out shown.
def test_a_new_post_should_start_with_no_hidden_at_AC_23(db_session):
    # Act
    post = ContiPost(id=str(uuid4()), title="새 글", worship_date=HIDDEN_DATE)
    db_session.add(post)
    db_session.flush()
    db_session.expire_all()

    # Assert
    assert db_session.get(ContiPost, post.id).hidden_at is None


# ---------------------------------------------------------------- what the answers carry


# AC-29
def test_neither_the_report_nor_the_detail_answer_should_carry_church_or_team_AC_29(world):
    # Arrange
    team_a = world.team("A")
    author_id, _ = world.account(team_a, role="leader")
    post_id = world.post(author_id)
    _, reporter = world.account(world.team("X"))

    # Act
    reported = world.report(post_id, reporter)
    detail = world.read(post_id, reporter)

    # Assert
    assert reported.status_code == 204, reported.text
    assert reported.content == b""
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert set(body) == POST_KEYS
    raw = detail.text + json.dumps(body, ensure_ascii=False)
    assert all(key not in raw for key in FORBIDDEN_KEYS)
    assert world.church.id not in raw
    assert team_a not in raw
