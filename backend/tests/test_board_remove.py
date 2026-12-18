"""DELETE /conti-posts/{post_id} — the author takes their own post down (M10 10.2).

204 for the caller's own shown post: the row stays, with removed_at set, and so
do its songs and its reports. Anything else — not an id, a missing id, someone
else's post, a post whose author is gone, a hidden post, a post already taken
down — is one 404. A taken-down post is gone from the list and every count
beside it, the detail, the caller's own list, reporting and importing; what a
team already imported stays theirs.

Accounts, teams and posts are written straight into the test database and
signed in with a minted token, the way test_board_report.py does. removed_at is
read and written with plain SQL, and the service's new names are read off its
module, so a missing one fails the test that needs it instead of the whole file.
"""

import itertools
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import text

import test_church_isolation as isolation
from app.models import Church, ContiPost, ContiPostSong, Membership, Team, User
from app.services import board as board_service
from app.services.auth import issue_token_bundle
from test_conti_import import Leader
from test_conti_import import World as ImportWorld
from test_leader_only import LEADER_ONLY, MEMBER_ALLOWED, SIGNED_IN_ONLY_BOARD_ROUTES

POST_NOT_FOUND = {"detail": "게시글을 찾을 수 없습니다."}
ROUTE = ("DELETE", "/conti-posts/{post_id}")

# A month and a year no other post of a test is in, so the list answers are exact.
APRIL = date(2032, 4, 4)
OTHER_YEAR = date(2031, 7, 6)
FIXED_REMOVED_AT = datetime(2026, 12, 1, 9, 30, 0)

_nicknames = (f"rm_{n}" for n in itertools.count())


def _now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def _future_sunday(weeks: int) -> date:
    today = date.today()
    return today - timedelta(days=(today.weekday() + 1) % 7) + timedelta(days=7 * weeks)


# ---------------------------------------------------------------- arrange helpers


class Board:
    """One church with teams made on demand, accounts placed in them, and posts."""

    def __init__(self, client, db_session):
        self.client = client
        self.db = db_session
        self.church = Church(id=str(uuid4()), name="Remove Church")
        db_session.add(self.church)
        db_session.flush()

    def team(self, name: str = "찬양팀") -> str:
        team = Team(id=str(uuid4()), church_id=self.church.id, name=name, is_default=False)
        self.db.add(team)
        self.db.flush()
        return team.id

    def account(self, *team_ids: str, role: str = "leader") -> tuple[str, dict]:
        """(user id, auth headers) of an account in exactly these teams."""
        user = User(
            id=str(uuid4()),
            email=f"remove-{uuid4().hex[:12]}@example.com",
            name="account",
            nickname=next(_nicknames),
        )
        self.db.add(user)
        self.db.flush()
        for team_id in team_ids:
            self.db.add(Membership(id=str(uuid4()), user_id=user.id, team_id=team_id, role=role))
        self.db.flush()
        bundle = issue_token_bundle(self.db, user=user, membership=None)
        self.db.commit()
        return user.id, {"Authorization": f"Bearer {bundle.access_token}"}

    def post(
        self,
        author_id: str | None,
        *,
        worship_date: date = APRIL,
        season: str | None = "easter",
        title: str = "내릴 콘티",
        songs: tuple[str, ...] = ("주 은혜임을", "은혜"),
    ) -> str:
        post = ContiPost(
            id=str(uuid4()),
            author_id=author_id,
            title=title,
            worship_date=worship_date,
            season=season,
            songs=[ContiPostSong(order_no=n, title=song) for n, song in enumerate(songs, start=1)],
        )
        self.db.add(post)
        self.db.commit()
        return post.id

    def remove(self, post_id: str, headers: dict | None):
        return self.client.delete(f"/conti-posts/{post_id}", headers=headers or {})

    def read(self, post_id: str, headers: dict):
        return self.client.get(f"/conti-posts/{post_id}", headers=headers)

    def month(self, headers: dict, day: date) -> dict:
        response = self.client.get("/conti-posts", params={"year": day.year, "month": day.month}, headers=headers)
        assert response.status_code == 200, response.text
        return response.json()

    def mine(self, headers: dict) -> list[str]:
        response = self.client.get("/conti-posts/mine", headers=headers)
        assert response.status_code == 200, response.text
        return [row["id"] for row in response.json()["posts"]]

    def report(self, post_id: str, headers: dict, reason: str = "ad"):
        return self.client.post(f"/conti-posts/{post_id}/reports", json={"reason": reason}, headers=headers)

    def _scalar(self, sql: str, **params):
        self.db.expire_all()
        return self.db.execute(text(sql), params).scalar_one()

    def removed_at(self, post_id: str):
        return self._scalar("SELECT removed_at FROM conti_posts WHERE id = :id", id=post_id)

    def hidden_at(self, post_id: str):
        return self._scalar("SELECT hidden_at FROM conti_posts WHERE id = :id", id=post_id)

    def row(self, post_id: str) -> tuple:
        self.db.expire_all()
        return tuple(
            self.db.execute(
                text("SELECT id, author_id, title, worship_date, season FROM conti_posts WHERE id = :id"),
                {"id": post_id},
            ).one()
        )

    def removed_count(self) -> int:
        return self._scalar("SELECT count(*) FROM conti_posts WHERE removed_at IS NOT NULL")

    def song_rows(self, post_id: str) -> list[tuple]:
        self.db.expire_all()
        rows = self.db.execute(
            text("SELECT order_no, title FROM conti_post_songs WHERE post_id = :id ORDER BY order_no"),
            {"id": post_id},
        ).all()
        return [tuple(row) for row in rows]

    def reports(self, post_id: str) -> list[tuple]:
        self.db.expire_all()
        rows = self.db.execute(
            text("SELECT reporter_id, reason FROM conti_post_reports WHERE post_id = :id ORDER BY created_at, id"),
            {"id": post_id},
        ).all()
        return [tuple(row) for row in rows]

    def report_count(self) -> int:
        return self._scalar("SELECT count(*) FROM conti_post_reports")

    def hide(self, post_id: str) -> None:
        self.db.execute(text("UPDATE conti_posts SET hidden_at = now() WHERE id = :id"), {"id": post_id})
        self.db.commit()
        self.db.expire_all()

    def set_removed(self, post_id: str, at: datetime = FIXED_REMOVED_AT) -> None:
        self.db.execute(text("UPDATE conti_posts SET removed_at = :at WHERE id = :id"), {"id": post_id, "at": at})
        self.db.commit()
        self.db.expire_all()


@pytest.fixture()
def board(client, db_session):
    return Board(client, db_session)


@pytest.fixture()
def me(board):
    """A team leader: the author whose posts get taken down."""
    return board.account(board.team("A"))


@pytest.fixture()
def other(board):
    """A leader in another team: someone else on the board."""
    return board.account(board.team("B"))


# ---------------------------------------------------------------- the 204


# AC-1
def test_removing_my_own_post_should_be_204_and_keep_the_row_and_its_songs_with_removed_at_set_AC_1(board, me):
    # Arrange
    my_id, my_headers = me
    post_id = board.post(my_id, songs=("주 은혜임을", "은혜"))
    sibling_id = board.post(my_id, title="남겨 둘 콘티", worship_date=date(2032, 4, 11))
    row_before = board.row(post_id)
    started = _now()

    # Act
    response = board.remove(post_id, my_headers)

    # Assert
    assert response.status_code == 204, response.text
    assert response.content == b""
    assert board.row(post_id) == row_before
    assert row_before[1] == my_id
    removed_at = board.removed_at(post_id)
    assert isinstance(removed_at, datetime)
    assert removed_at.tzinfo is None
    assert abs(removed_at - started) < timedelta(minutes=5)
    assert board.hidden_at(post_id) is None
    assert board.song_rows(post_id) == [(1, "주 은혜임을"), (2, "은혜")]
    # Only the named post: the author's other post stays up.
    assert board.removed_at(sibling_id) is None
    assert board.removed_count() == 1


# ---------------------------------------------------------------- gone everywhere


# AC-2 — the month list and every count beside it, the detail, my list, reporting, importing.
def test_a_removed_post_should_be_in_no_list_count_detail_report_or_import_AC_2(board, me, other):
    # Arrange
    my_id, my_headers = me
    other_id, other_headers = other
    other_team = board.db.execute(
        text("SELECT team_id FROM memberships WHERE user_id = :id"), {"id": other_id}
    ).scalar_one()
    removed = board.post(my_id, worship_date=APRIL, season="easter", title="내린 글")
    removed_other_year = board.post(my_id, worship_date=OTHER_YEAR, season="thanksgiving", title="다른 해")
    kept_mine = board.post(my_id, worship_date=date(2032, 4, 18), season="christmas", title="내 남은 글")
    kept_other = board.post(other_id, worship_date=date(2032, 4, 11), season=None, title="남의 글")

    before = board.month(other_headers, APRIL)
    assert [row["id"] for row in before["posts"]] == [kept_mine, kept_other, removed]
    assert before["total"] == 4
    assert before["years_with_posts"] == [2031, 2032]
    assert board.mine(my_headers) == [kept_mine, removed, removed_other_year]

    # Act
    assert board.remove(removed, my_headers).status_code == 204
    assert board.remove(removed_other_year, my_headers).status_code == 204

    # Assert — the list and its counts are the remaining posts only.
    for viewer in (my_headers, other_headers):
        after = board.month(viewer, APRIL)
        assert [row["id"] for row in after["posts"]] == [kept_mine, kept_other]
        assert after["season_counts"] == {
            "all": 2,
            "easter": 0,
            "wheat_harvest": 0,
            "thanksgiving": 0,
            "christmas": 1,
        }
        assert after["months_with_posts"] == [4]
        assert after["total"] == 2
        assert after["years_with_posts"] == [2032]
        other_year = board.month(viewer, OTHER_YEAR)
        assert other_year["posts"] == []
        assert other_year["months_with_posts"] == []
        assert other_year["season_counts"]["all"] == 0

    # The detail: 404 to the author and to anyone else.
    for viewer in (my_headers, other_headers):
        response = board.read(removed, viewer)
        assert response.status_code == 404, response.text
        assert response.json() == POST_NOT_FOUND

    # My own list.
    assert board.mine(my_headers) == [kept_mine]

    # Reporting: 404, no row, and the take-down does not turn into a hide.
    reports_before = board.report_count()
    response = board.report(removed, other_headers)
    assert response.status_code == 404, response.text
    assert response.json() == POST_NOT_FOUND
    assert board.report_count() == reports_before
    assert board.hidden_at(removed) is None

    # Importing, by another team's leader: the preview and the write.
    week = _future_sunday(3).isoformat()
    plan = board.client.get(f"/teams/{other_team}/conti-posts/{removed}/import-plan/{week}", headers=other_headers)
    assert plan.status_code == 404, plan.text
    assert plan.json() == POST_NOT_FOUND
    imported = board.client.post(
        f"/teams/{other_team}/conti-posts/{removed}/import",
        json={"week_of": week, "order": None},
        headers=other_headers,
    )
    assert imported.status_code == 404, imported.text
    assert imported.json() == POST_NOT_FOUND

    # The posts left up still answer.
    assert board.read(kept_other, my_headers).status_code == 200
    assert board.read(kept_mine, other_headers).status_code == 200


# ---------------------------------------------------------------- the 404s


# AC-3 — someone else's post, and a post whose author is gone.
@pytest.mark.parametrize("whose", ["someone_else", "nobody"])
def test_removing_a_post_that_is_not_mine_should_be_404_and_change_nothing_AC_3(board, me, other, whose):
    # Arrange
    _, my_headers = me
    other_id, _ = other
    post_id = board.post(other_id if whose == "someone_else" else None)

    # Act
    response = board.remove(post_id, my_headers)

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == POST_NOT_FOUND
    assert board.removed_at(post_id) is None
    assert board.read(post_id, my_headers).status_code == 200


# AC-4 — a missing id and strings that are not ids, "mine" included.
@pytest.mark.parametrize("post_id", ["0b6f3c1e-2d4a-4e8b-9c7d-1a2b3c4d5e6f", "not-a-uuid", "123", "mine"])
def test_removing_an_id_that_names_no_post_should_be_404_AC_4(board, me, post_id):
    # Arrange
    my_id, my_headers = me
    mine = board.post(my_id)

    # Act
    response = board.remove(post_id, my_headers)

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == POST_NOT_FOUND
    assert board.removed_count() == 0
    assert board.removed_at(mine) is None


# AC-5 — my own hidden post answers exactly as a missing one, and nothing moves.
def test_removing_my_own_hidden_post_should_answer_exactly_as_a_missing_id_AC_5(board, me, other):
    # Arrange
    my_id, my_headers = me
    other_id, other_headers = other
    post_id = board.post(my_id)
    assert board.report(post_id, other_headers).status_code == 204
    board.hide(post_id)
    hidden_at = board.hidden_at(post_id)
    reports_before = board.reports(post_id)
    missing = board.remove(str(uuid4()), my_headers)

    # Act
    response = board.remove(post_id, my_headers)

    # Assert
    assert response.status_code == 404, response.text
    assert response.status_code == missing.status_code
    assert response.json() == missing.json() == POST_NOT_FOUND
    assert response.content == missing.content
    assert board.removed_at(post_id) is None
    assert hidden_at is not None
    assert board.hidden_at(post_id) == hidden_at
    assert board.reports(post_id) == reports_before == [(other_id, "ad")]


# AC-6 — a second take-down is 404 and keeps the first moment.
def test_removing_the_same_post_twice_should_be_204_then_404_and_keep_the_first_time_AC_6(board, me):
    # Arrange
    my_id, my_headers = me
    post_id = board.post(my_id)

    # Act
    first = board.remove(post_id, my_headers)
    first_removed_at = board.removed_at(post_id)
    second = board.remove(post_id, my_headers)

    # Assert
    assert first.status_code == 204, first.text
    assert first_removed_at is not None
    assert second.status_code == 404, second.text
    assert second.json() == POST_NOT_FOUND
    assert board.removed_at(post_id) == first_removed_at


# AC-6 — a post taken down earlier (at a known moment) is not taken down again.
def test_removing_a_post_already_down_should_be_404_and_keep_its_removed_at_AC_6(board, me):
    # Arrange
    my_id, my_headers = me
    post_id = board.post(my_id)
    board.set_removed(post_id)

    # Act
    response = board.remove(post_id, my_headers)

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == POST_NOT_FOUND
    assert board.removed_at(post_id) == FIXED_REMOVED_AT


# AC-7
@pytest.mark.parametrize(
    "headers",
    [None, {"Authorization": "Bearer not-a-token"}],
    ids=["no-token", "bad-token"],
)
def test_removing_without_a_valid_token_should_be_401_and_change_nothing_AC_7(board, me, headers):
    # Arrange
    my_id, _ = me
    post_id = board.post(my_id)

    # Act
    response = board.remove(post_id, headers)

    # Assert
    assert response.status_code == 401, response.text
    assert board.removed_at(post_id) is None


# ---------------------------------------------------------------- who may


# AC-8 — no team, two teams, or a member (not a leader): each takes down their own.
@pytest.mark.parametrize("kind", ["teamless", "two_teams", "member"])
def test_any_signed_in_account_should_take_down_its_own_post_AC_8(board, kind):
    # Arrange
    if kind == "teamless":
        author_id, headers = board.account()
    elif kind == "two_teams":
        author_id, headers = board.account(board.team("X"), board.team("Y"))
    else:
        author_id, headers = board.account(board.team("Z"), role="member")
    post_id = board.post(author_id)

    # Act
    response = board.remove(post_id, headers)

    # Assert
    assert response.status_code == 204, response.text
    assert board.removed_at(post_id) is not None


# ---------------------------------------------------------------- what stays


# AC-9 — a team that already imported the post keeps its songs, sheets and Sunday.
def test_a_conti_already_imported_should_stay_after_the_post_is_taken_down_AC_9(client, db_session):
    # Arrange
    world = ImportWorld(client, db_session)
    importer = Leader(world)
    importer.song("주 은혜임을")
    author_id, author_headers = world.account(world.church_team())
    post_id = world.post(author_id, ["주 은혜임을", "새 노래", "평안"])
    week = _future_sunday(2)
    imported = importer.import_(post_id, week)
    assert imported.status_code == 200, imported.text
    counts_before = importer.counts()
    rows_before = importer.rows(week)
    assert [row[0] for row in rows_before] == ["주 은혜임을", "새 노래", "평안"]

    # Act
    response = client.delete(f"/conti-posts/{post_id}", headers=author_headers)

    # Assert
    assert response.status_code == 204, response.text
    assert importer.counts() == counts_before
    assert importer.rows(week) == rows_before


# AC-10 — the report and the songs of a taken-down post stay; other posts' rows too.
def test_taking_down_a_reported_post_should_keep_its_report_and_songs_AC_10(board, me, other):
    # Arrange
    my_id, my_headers = me
    other_id, other_headers = other
    post_id = board.post(my_id, songs=("주 은혜임을", "은혜", "평안"))
    neighbour = board.post(other_id, songs=("찬양",))
    assert board.report(post_id, other_headers, "abuse").status_code == 204
    assert board.report(neighbour, my_headers, "ad").status_code == 204
    assert board.hidden_at(post_id) is None
    total_reports = board.report_count()

    # Act
    response = board.remove(post_id, my_headers)

    # Assert
    assert response.status_code == 204, response.text
    assert board.reports(post_id) == [(other_id, "abuse")]
    assert board.song_rows(post_id) == [(1, "주 은혜임을"), (2, "은혜"), (3, "평안")]
    assert board.reports(neighbour) == [(my_id, "ad")]
    assert board.song_rows(neighbour) == [(1, "찬양")]
    assert board.report_count() == total_reports == 2
    assert board.removed_at(neighbour) is None


# ---------------------------------------------------------------- classification


# AC-11 — served, signed-in only: neither leader-only nor member-allowed team data.
def test_the_remove_route_should_be_served_and_classified_as_signed_in_only_AC_11():
    # Arrange
    served = isolation._served_routes()
    data_routes = served - isolation.NON_DATA_ROUTES

    # Assert
    assert ROUTE in served
    assert ROUTE in isolation.NON_DATA_ROUTES
    assert ROUTE in SIGNED_IN_ONLY_BOARD_ROUTES
    assert ROUTE not in data_routes
    assert ROUTE not in LEADER_ONLY
    assert ROUTE not in MEMBER_ALLOWED


# ---------------------------------------------------------------- the service


# AC-12
@pytest.mark.parametrize(
    "case", ["someone_else", "nobody", "hidden", "already_removed", "missing", "not_an_id"]
)
def test_remove_conti_post_should_raise_post_not_found_and_leave_removed_at_alone_AC_12(
    board, me, other, case
):
    # Arrange
    my_id, _ = me
    other_id, _ = other
    author = board.db.get(User, my_id)
    post_id = {
        "someone_else": lambda: board.post(other_id),
        "nobody": lambda: board.post(None),
        "hidden": lambda: board.post(my_id),
        "already_removed": lambda: board.post(my_id),
        "missing": lambda: str(uuid4()),
        "not_an_id": lambda: "not-a-uuid",
    }[case]()
    if case == "hidden":
        board.hide(post_id)
    if case == "already_removed":
        board.set_removed(post_id)
    expected_removed_at = FIXED_REMOVED_AT if case == "already_removed" else None

    # Act / Assert
    with pytest.raises(board_service.PostNotFoundError):
        board_service.remove_conti_post(board.db, author=author, post_id=post_id)
    board.db.rollback()
    if case not in ("missing", "not_an_id"):
        assert board.removed_at(post_id) == expected_removed_at
    assert board.removed_count() == (1 if case == "already_removed" else 0)


# AC-12
def test_remove_conti_post_on_my_own_post_should_set_removed_at_after_commit_AC_12(board, me):
    # Arrange
    my_id, _ = me
    post_id = board.post(my_id)
    author = board.db.get(User, my_id)

    # Act
    result = board_service.remove_conti_post(board.db, author=author, post_id=post_id)
    board.db.commit()

    # Assert
    assert result is None
    removed_at = board.removed_at(post_id)
    assert removed_at is not None
    assert abs(removed_at - _now()) < timedelta(minutes=5)
    assert board.hidden_at(post_id) is None


# ---------------------------------------------------------------- the one judgment


# AC-13
@pytest.mark.parametrize(
    ("hidden_at", "removed_at", "shown"),
    [
        (None, None, True),
        (FIXED_REMOVED_AT, None, False),
        (None, FIXED_REMOVED_AT, False),
        (FIXED_REMOVED_AT, FIXED_REMOVED_AT, False),
    ],
    ids=["up", "hidden", "removed", "both"],
)
def test_is_shown_should_be_true_only_when_neither_hidden_nor_removed_AC_13(hidden_at, removed_at, shown):
    # Arrange
    post = ContiPost(title="t", worship_date=APRIL)
    post.hidden_at = hidden_at
    post.removed_at = removed_at

    # Act / Assert
    assert board_service.is_shown(post) is shown


# AC-13 — get_conti_post: the shown post, then None once it is taken down.
def test_get_conti_post_should_return_none_for_a_removed_post_AC_13(board, me):
    # Arrange
    my_id, _ = me
    post_id = board.post(my_id)
    assert board_service.get_conti_post(board.db, post_id).id == post_id

    # Act
    board.set_removed(post_id)

    # Assert
    assert board_service.get_conti_post(board.db, post_id) is None
