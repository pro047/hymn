"""POST /teams/{team_id}/conti-posts and GET /conti-posts/{post_id}.

A leader shares the week's conti to the community board: the post copies the
week's song titles in running order and carries no church, team or file. Any
signed-in account reads it, with or without a team.

The rate limit is read off its module (not imported by name), so a missing
constant fails the test that needs it instead of the whole file.
"""

import itertools
import json
from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

import pytest
from sqlalchemy import func, select

from account_helpers import legacy_signup
from app import rate_limit
from app.models import ContiPost, ContiPostSong, Membership, Team, User
from song_helpers import file_usage

THIS_WEEK = date.today() - timedelta(days=(date.today().weekday() + 1) % 7)
WEEK = THIS_WEEK.isoformat()
WEDNESDAY = (THIS_WEEK + timedelta(days=3)).isoformat()
SATURDAY = (THIS_WEEK + timedelta(days=6)).isoformat()
EMPTY_WEEK = (THIS_WEEK + timedelta(days=7)).isoformat()

PASSWORD = "Password1"
OWNER_NICKNAME = "owner_lead"
CHURCH_NAME = "Board Church A"
TEAM_NAME = "찬양팀"  # what legacy_signup names every team it creates

SONG_A = "Amazing Grace"
SONG_B = "Blessed Assurance"
SONG_C = "Come Thou Fount"

# AC-29 (m8-board-report) — the detail also says whether it is the viewer's own
# post and whether the viewer has reported it; nothing about church or team.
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
SONG_KEYS = {"order_no", "title"}
FORBIDDEN_KEYS = {"church_id", "team_id", "church", "church_name", "team_name", "file_url", "file_uri", "url", "s3_key"}

TEAM_NOT_FOUND = {"detail": "팀을 찾을 수 없습니다."}
LEADER_ONLY = {"detail": "인도자만 할 수 있는 작업입니다."}
CONTI_EMPTY = {"detail": "그 날짜에 등록된 곡이 없습니다."}
NICKNAME_REQUIRED = {"detail": "게시판에 글을 올리려면 먼저 닉네임을 정해 주세요."}
POST_NOT_FOUND = {"detail": "게시글을 찾을 수 없습니다."}

# Each signup gets its own address so the signup budget (5/minute) is never
# what a test runs into.
_signup_ips = (f"198.51.100.{n}" for n in itertools.cycle(range(1, 250)))


def _headers(account: dict) -> dict:
    return {"Authorization": f"Bearer {account['tokens']['access_token']}"}


def _signup(client, payload: dict) -> dict:
    response = legacy_signup(client, payload, headers={"X-Real-IP": next(_signup_ips)})
    assert response.status_code == 201, response.text
    return response.json()


def _teamless_account(client, email: str) -> dict:
    """An account that signed up and never made or joined a team."""
    response = client.post(
        "/auth/signup",
        json={
            "name": email.split("@")[0],
            "email": email,
            "password": PASSWORD,
            "nickname": "u_" + uuid4().hex[:10],
            "agreed_terms": True,
        },
        headers={"X-Real-IP": next(_signup_ips)},
    )
    assert response.status_code == 201, response.text
    assert response.json()["user"]["team_id"] is None
    return response.json()


def _payload(**overrides) -> dict:
    body = {"title": "부활절 콘티", "worship_date": SATURDAY, "season": "easter", "week_of": WEEK}
    body.update(overrides)
    return body


def _count(db_session, model) -> int:
    db_session.expire_all()
    return db_session.scalar(select(func.count()).select_from(model))


def _walk_keys(value) -> set[str]:
    """Every dict key at any depth of a decoded JSON value."""
    if isinstance(value, dict):
        return set(value) | {key for child in value.values() for key in _walk_keys(child)}
    if isinstance(value, list):
        return {key for child in value for key in _walk_keys(child)}
    return set()


class Board:
    """Church A's default team (a leader with a known nickname and three songs
    on this Sunday). Other accounts are made on demand."""

    def __init__(self, client, db_session):
        self.client = client
        self.db_session = db_session
        owner = _signup(
            client,
            {
                "name": "owner",
                "email": "board-owner@example.com",
                "password": PASSWORD,
                "nickname": OWNER_NICKNAME,
                "church": CHURCH_NAME,
                "church_address": "Seoul",
                "agreed_terms": True,
            },
        )
        self.owner_account = owner
        self.leader = _headers(owner)
        self.leader_id = owner["user"]["id"]
        self.church_id = owner["user"]["church_id"]
        self.team_id = owner["user"]["team_id"]
        self.join_code = owner["church"]["code"]
        self.placed = {}
        for title in (SONG_A, SONG_B, SONG_C):
            body = file_usage(client, self.leader, title=title, week=THIS_WEEK).json()
            self.placed[title] = {"song_id": body["song_id"], "score_id": body["score_id"]}

    def post(self, headers=None, team_id=None, **overrides):
        return self.client.post(
            f"/teams/{team_id or self.team_id}/conti-posts",
            json=_payload(**overrides),
            headers=headers or self.leader,
        )

    def read(self, post_id: str, headers=None):
        return self.client.get(f"/conti-posts/{post_id}", headers=headers or self.leader)

    def reorder(self, *titles: str):
        response = self.client.patch(
            f"/weeks/{WEEK}/conti/order",
            json={"items": [{"score_id": self.placed[title]["score_id"]} for title in titles]},
            headers=self.leader,
        )
        assert response.status_code == 200, response.text

    def conti_titles(self) -> list[str]:
        conti = self.client.get(f"/weeks/{WEEK}/conti", headers=self.leader).json()
        return [item["title"] for page in conti["pages"] for item in page]

    def member(self) -> dict:
        joined = _signup(
            self.client,
            {
                "name": "member",
                "email": "board-member@example.com",
                "password": PASSWORD,
                "agreed_terms": True,
                "join_code": self.join_code,
            },
        )
        assert joined["user"]["role"] == "member"
        return _headers(joined)

    def other_church_leader(self) -> tuple[dict, str]:
        outsider = _signup(
            self.client,
            {
                "name": "outsider",
                "email": "board-outsider@example.com",
                "password": PASSWORD,
                "church": "Board Church B",
                "church_address": "Busan",
                "agreed_terms": True,
            },
        )
        assert outsider["user"]["church_id"] != self.church_id
        return _headers(outsider), outsider["user"]["team_id"]

    def other_team_leader(self) -> tuple[dict, str]:
        """The leader of a second team of church A."""
        joined = _signup(
            self.client,
            {
                "name": "other team",
                "email": "board-other-team@example.com",
                "password": PASSWORD,
                "agreed_terms": True,
                "join_code": self.join_code,
            },
        )
        assert joined["user"]["church_id"] == self.church_id
        team = Team(id=str(uuid4()), church_id=self.church_id, name="두 번째 팀", is_default=False)
        self.db_session.add(team)
        self.db_session.flush()
        self.db_session.query(Membership).filter(Membership.user_id == joined["user"]["id"]).update(
            {"team_id": team.id, "role": "leader"}
        )
        self.db_session.commit()
        self.db_session.expire_all()
        return _headers(joined), team.id

    def clear_nickname(self, user_id: str) -> None:
        self.db_session.query(User).filter(User.id == user_id).update({"nickname": None})
        self.db_session.commit()
        self.db_session.expire_all()


@pytest.fixture()
def board(client, db_session):
    return Board(client, db_session)


# AC-821
def test_a_leader_posting_a_week_with_three_songs_should_copy_them_in_the_contis_order_AC_821(board, db_session):
    # Arrange — a running order that differs from the order they were added in.
    board.reorder(SONG_C, SONG_A, SONG_B)
    assert board.conti_titles() == [SONG_C, SONG_A, SONG_B]

    # Act
    response = board.post()

    # Assert
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["title"] == "부활절 콘티"
    # A Saturday stays a Saturday: the worship date is not moved to Sunday.
    assert body["worship_date"] == SATURDAY
    assert body["season"] == "easter"
    assert body["author_nickname"] == OWNER_NICKNAME
    assert body["songs"] == [
        {"order_no": 1, "title": SONG_C},
        {"order_no": 2, "title": SONG_A},
        {"order_no": 3, "title": SONG_B},
    ]
    assert [song["title"] for song in body["songs"]] == board.conti_titles()
    assert _count(db_session, ContiPost) == 1
    assert _count(db_session, ContiPostSong) == 3
    stored = db_session.get(ContiPost, body["id"])
    assert stored.author_id == board.leader_id
    assert stored.worship_date.isoformat() == SATURDAY


# AC-821
def test_the_posted_created_at_should_be_an_iso_datetime_AC_821(board):
    # Act
    response = board.post()

    # Assert
    assert response.status_code == 201, response.text
    created = response.json()["created_at"]
    assert isinstance(created, str)
    parsed = datetime.fromisoformat(created)
    now = datetime.now(UTC).replace(tzinfo=None)
    assert abs(parsed.replace(tzinfo=None) - now) < timedelta(minutes=5)


# AC-821 — surrounding spaces of the title are dropped before it is stored.
def test_a_title_with_surrounding_spaces_should_be_stored_trimmed_AC_821(board, db_session):
    # Act
    response = board.post(title="  부활절 콘티 ")

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["title"] == "부활절 콘티"
    assert db_session.get(ContiPost, response.json()["id"]).title == "부활절 콘티"


# AC-822
def test_a_wednesday_week_of_should_copy_the_songs_of_that_wednesday_only_AC_822(board):
    # Arrange — the fixture's three songs are on the Sunday before it
    file_usage(board.client, board.leader, title=SONG_B, week=WEDNESDAY)

    # Act
    response = board.post(week_of=WEDNESDAY, worship_date=WEDNESDAY)

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["worship_date"] == WEDNESDAY
    assert response.json()["songs"] == [{"order_no": 1, "title": SONG_B}]


def test_a_wednesday_with_no_songs_should_be_409_though_its_sunday_has_some(board, db_session):
    # Act
    response = board.post(week_of=WEDNESDAY)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == CONTI_EMPTY
    assert _count(db_session, ContiPost) == 0


# AC-823
def test_a_week_with_no_songs_should_be_409_and_add_no_post_AC_823(board, db_session):
    # Act
    response = board.post(week_of=EMPTY_WEEK)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == CONTI_EMPTY
    assert _count(db_session, ContiPost) == 0
    assert _count(db_session, ContiPostSong) == 0


# AC-824
def test_a_post_without_a_season_should_answer_season_null_AC_824(board, db_session):
    # Arrange
    body = _payload()
    del body["season"]

    # Act
    response = board.client.post(f"/teams/{board.team_id}/conti-posts", json=body, headers=board.leader)

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["season"] is None
    assert db_session.get(ContiPost, response.json()["id"]).season is None


# AC-824 — every season the board knows is accepted and answered back as sent.
@pytest.mark.parametrize("season", ["easter", "wheat_harvest", "thanksgiving", "christmas"])
def test_each_known_season_should_be_stored_as_sent_AC_824(board, season):
    # Act
    response = board.post(season=season)

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["season"] == season


# AC-824
@pytest.mark.parametrize(
    "overrides",
    [
        {"season": "Easter"},
        {"season": "advent"},
        {"songs": [{"order_no": 1, "title": "smuggled"}]},
        {"title": "   "},
        {"title": ""},
        {"title": "가" * 101},
        {"week_of": "not-a-date"},
        {"worship_date": None},
    ],
    ids=[
        "season-Easter",
        "season-unknown",
        "songs-field",
        "blank-title",
        "empty-title",
        "title-101",
        "bad-week",
        "no-date",
    ],
)
def test_an_invalid_body_should_be_422_and_add_no_post_AC_824(board, db_session, overrides):
    # Act
    response = board.post(**overrides)

    # Assert
    assert response.status_code == 422, response.text
    assert _count(db_session, ContiPost) == 0


# AC-824 — the boundary: exactly 100 characters is accepted whole.
def test_a_title_of_exactly_100_characters_should_be_accepted_AC_824(board):
    # Act
    response = board.post(title="가" * 100)

    # Assert
    assert response.status_code == 201, response.text
    assert response.json()["title"] == "가" * 100


# AC-825
def test_a_member_of_the_team_posting_should_be_403_and_add_no_post_AC_825(board, db_session):
    # Arrange
    member = board.member()

    # Act
    response = board.post(headers=member)

    # Assert
    assert response.status_code == 403, response.text
    assert response.json() == LEADER_ONLY
    assert _count(db_session, ContiPost) == 0


# AC-826
def test_posting_the_same_week_twice_should_make_two_readable_posts_AC_826(board, db_session):
    # Act
    first = board.post()
    second = board.post()

    # Assert
    assert (first.status_code, second.status_code) == (201, 201), (first.text, second.text)
    assert first.json()["id"] != second.json()["id"]
    assert board.read(first.json()["id"]).json() == first.json()
    assert board.read(second.json()["id"]).json() == second.json()
    assert _count(db_session, ContiPost) == 2
    assert _count(db_session, ContiPostSong) == 6


# AC-827
def test_a_leader_without_a_nickname_should_be_409_until_one_is_set_AC_827(board, db_session):
    # Arrange
    board.clear_nickname(board.leader_id)

    # Act
    refused = board.post()

    # Assert
    assert refused.status_code == 409, refused.text
    assert refused.json() == NICKNAME_REQUIRED
    assert _count(db_session, ContiPost) == 0

    # Act — the leader picks a nickname, then sends the very same request.
    named = board.client.put("/auth/nickname", json={"nickname": "새이름"}, headers=board.leader)
    assert named.status_code == 200, named.text
    accepted = board.post()

    # Assert
    assert accepted.status_code == 201, accepted.text
    assert accepted.json()["author_nickname"] == "새이름"
    assert _count(db_session, ContiPost) == 1


# AC-827 — the nickname check comes before the week's songs are looked at.
def test_a_leader_without_a_nickname_posting_an_empty_week_should_be_told_about_the_nickname_AC_827(
    board, db_session
):
    # Arrange
    board.clear_nickname(board.leader_id)

    # Act
    response = board.post(week_of=EMPTY_WEEK)

    # Assert
    assert response.status_code == 409, response.text
    assert response.json() == NICKNAME_REQUIRED
    assert _count(db_session, ContiPost) == 0


# AC-828
def test_the_detail_should_equal_the_posted_body_and_be_open_to_every_signed_in_account_AC_828(board):
    # Arrange
    posted = board.post()
    assert posted.status_code == 201, posted.text
    post_id = posted.json()["id"]
    other_church, _ = board.other_church_leader()
    member = board.member()
    teamless = _headers(_teamless_account(board.client, "board-teamless@example.com"))
    other_team, _ = board.other_team_leader()
    readers = {
        "author": board.leader,
        "other church leader": other_church,
        "member of the posting team": member,
        "account with no team": teamless,
        "leader of another team of the same church": other_team,
    }

    # Act
    answers = {name: board.read(post_id, headers=headers) for name, headers in readers.items()}

    # Assert — the same post for everyone; only the author sees it as their own (AC-40).
    for name, answer in answers.items():
        expected = posted.json() if name == "author" else {**posted.json(), "is_mine": False}
        assert answer.status_code == 200, (name, answer.text)
        assert answer.json() == expected, name


# AC-828
def test_reading_a_post_without_a_token_should_be_401_AC_828(board):
    # Arrange
    post_id = board.post().json()["id"]

    # Act
    response = board.client.get(f"/conti-posts/{post_id}")

    # Assert
    assert response.status_code == 401, response.text


# AC-829
@pytest.mark.parametrize("post_id", [str(uuid4()), "not-a-uuid"], ids=["unknown-uuid", "not-a-uuid"])
def test_reading_a_post_that_does_not_exist_should_be_404_AC_829(board, post_id):
    # Act
    response = board.read(post_id)

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == POST_NOT_FOUND


# AC-830
def test_a_post_whose_author_is_gone_should_answer_a_null_nickname_and_keep_the_rest_AC_830(board, db_session):
    # Arrange
    posted = board.post().json()
    db_session.query(ContiPost).filter(ContiPost.id == posted["id"]).update({"author_id": None})
    db_session.commit()
    db_session.expire_all()

    # Act
    response = board.read(posted["id"])

    # Assert
    assert response.status_code == 200, response.text
    # AC-40 — with the author gone the post is nobody's own, the former author included.
    assert response.json() == {**posted, "author_nickname": None, "is_mine": False}


# AC-831
def test_neither_answer_should_carry_anything_that_leads_back_to_the_church_AC_831(board):
    # Arrange
    posted = board.post()
    assert posted.status_code == 201, posted.text
    read = board.read(posted.json()["id"])
    assert read.status_code == 200, read.text
    file_uris = [
        board.client.get(f"/scores/{placed['score_id']}", headers=board.leader).json()["file_uri"]
        for placed in board.placed.values()
    ]
    revealing = [board.church_id, board.team_id, CHURCH_NAME, TEAM_NAME, *file_uris]
    for placed in board.placed.values():
        revealing += [placed["song_id"], placed["score_id"]]
    assert all(revealing)

    for answer in (posted, read):
        body = answer.json()
        # Assert — exactly these keys, at the top and on each song.
        assert set(body) == POST_KEYS
        assert body["songs"]
        assert all(set(song) == SONG_KEYS for song in body["songs"])
        # Assert — no church, team or file key at any depth.
        assert _walk_keys(body) & FORBIDDEN_KEYS == set()
        # Assert — and none of their values anywhere in the raw text.
        raw = answer.text + json.dumps(body, ensure_ascii=False)
        leaked = [value for value in revealing if value in raw]
        assert leaked == []


# AC-832
def test_changing_the_original_week_after_posting_should_not_change_the_post_AC_832(board):
    # Arrange
    posted = board.post()
    assert posted.status_code == 201, posted.text
    songs_at_posting = posted.json()["songs"]
    client, leader, placed = board.client, board.leader, board.placed

    # Act — rename, reverse, take one off the Sunday, delete another from the library.
    renamed = client.patch(f"/songs/{placed[SONG_A]['song_id']}", json={"title": "Renamed Song"}, headers=leader)
    assert renamed.status_code == 200, renamed.text
    board.reorder(SONG_C, SONG_B, SONG_A)
    removed = client.delete(f"/scores/{placed[SONG_B]['score_id']}", headers=leader)
    assert removed.status_code == 204, removed.text
    deleted = client.delete(f"/songs/{placed[SONG_C]['song_id']}", headers=leader)
    assert deleted.status_code == 204, deleted.text
    # The Sunday itself did change.
    assert board.conti_titles() != [song["title"] for song in songs_at_posting]

    response = board.read(posted.json()["id"])

    # Assert
    assert response.status_code == 200, response.text
    assert response.json()["songs"] == songs_at_posting
    assert songs_at_posting == [
        {"order_no": 1, "title": SONG_A},
        {"order_no": 2, "title": SONG_B},
        {"order_no": 3, "title": SONG_C},
    ]


# AC-833
@pytest.mark.parametrize("stranger", ["other church", "same church, other team"])
def test_another_teams_leader_should_not_post_the_teams_week_AC_833(board, db_session, stranger):
    # Arrange
    if stranger == "other church":
        headers, own_team_id = board.other_church_leader()
    else:
        headers, own_team_id = board.other_team_leader()

    # Act — naming the owner's team in the path.
    on_owners_team = board.post(headers=headers, team_id=board.team_id)
    # Act — on the stranger's own team, for the week the owner has songs on.
    on_own_team = board.post(headers=headers, team_id=own_team_id)

    # Assert
    assert on_owners_team.status_code == 404, on_owners_team.text
    assert on_owners_team.json() == TEAM_NOT_FOUND
    assert on_own_team.status_code == 409, on_own_team.text
    assert on_own_team.json() == CONTI_EMPTY
    assert _count(db_session, ContiPost) == 0
    assert _count(db_session, ContiPostSong) == 0


# AC-833 — an unknown team id answers exactly what another team's id does.
def test_posting_to_a_team_that_does_not_exist_should_be_404_AC_833(board, db_session):
    # Act
    response = board.post(team_id=str(uuid4()))

    # Assert
    assert response.status_code == 404, response.text
    assert response.json() == TEAM_NOT_FOUND
    assert _count(db_session, ContiPost) == 0


# AC-834
def test_posting_past_the_limit_should_return_429_AC_834(board):
    # Arrange
    limit = rate_limit.CONTI_POST_CREATE_LIMIT
    allowed = int(limit.split("/", 1)[0])
    headers = {**board.leader, "X-Real-IP": "203.0.113.34"}

    # Act
    statuses = [board.post(headers=headers).status_code for _ in range(allowed + 1)]

    # Assert
    assert limit == "10/minute"
    assert statuses == [201] * allowed + [429]
