"""Blank slots — a song in the library, or on a Sunday, with no sheet yet.

A blank is file_url and file_uri both NULL (M9 9.1). What is pinned here is
everything a blank touches outside the import route itself: the read routes
answer with nulls instead of a 500, the tablets' tokenless GET /scores leaves
blanks out, the conti screen and its PDF carry a blank as a slot, a blank
cannot be edited, and a sheet arriving for the song fills its blank rows.

Blanks are written straight through the service layer (add_usage on a song
row with no file), so these tests do not depend on the import route.
"""

import itertools
import re
from datetime import date, timedelta
from io import BytesIO
from uuid import uuid4

import pytest
from PIL import Image, ImageOps

from app.deps import get_object_reader
from app.main import app
from app.models import Church, Membership, Score, Song, Team, User
from app.services import conti as conti_service
from app.services import conti_pdf
from app.services import song as song_service
from app.services.auth import issue_token_bundle
from app.services.song import add_usage, normalize_title
from app.utils.s3 import object_url

PNG_RED = (220, 30, 30)
PNG_BLUE = (40, 60, 220)
EDIT_DOC = {"version": "1", "objects": [{"type": "i-text", "text": "3부", "left": 10, "top": 20}]}
SCORE_KEYS = {"church_id", "created_at", "download_url", "file_uri", "file_url", "id", "song_id", "title", "week_of"}

_nicknames = (f"bs_{n}" for n in itertools.count())


def _this_week_sunday() -> date:
    today = date.today()
    return today - timedelta(days=(today.weekday() + 1) % 7)


THIS_WEEK = _this_week_sunday()


def _week(n: int) -> date:
    return THIS_WEEK + timedelta(days=7 * n)


def _png(color: tuple[int, int, int]) -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (400, 560), color).save(buffer, "PNG")
    return buffer.getvalue()


class RecordingReader:
    def __init__(self) -> None:
        self.payloads: dict[str, bytes] = {}
        self.keys: list[str] = []

    def __call__(self, key: str) -> bytes:
        self.keys.append(key)
        return self.payloads[key]


@pytest.fixture()
def reader():
    stub = RecordingReader()
    app.dependency_overrides[get_object_reader] = lambda: stub
    yield stub
    app.dependency_overrides.pop(get_object_reader, None)


class Team1:
    """One church, its default team and a leader signed in with a minted token."""

    def __init__(self, client, db_session):
        self.client = client
        self.db = db_session
        self.church = Church(id=str(uuid4()), name=f"Blank Church {uuid4().hex[:6]}")
        db_session.add(self.church)
        db_session.flush()
        self.team_id = str(uuid4())
        db_session.add(Team(id=self.team_id, church_id=self.church.id, name="찬양팀", is_default=True))
        db_session.flush()
        self.user = User(
            id=str(uuid4()),
            email=f"blank-{uuid4().hex[:12]}@example.com",
            name="leader",
            nickname=next(_nicknames),
        )
        db_session.add(self.user)
        db_session.flush()
        db_session.add(Membership(id=str(uuid4()), user_id=self.user.id, team_id=self.team_id, role="leader"))
        db_session.flush()
        bundle = issue_token_bundle(db_session, user=self.user, membership=None)
        db_session.commit()
        self.headers = {"Authorization": f"Bearer {bundle.access_token}"}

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

    def blank_song(self, title: str) -> str:
        song = Song(
            id=str(uuid4()),
            team_id=self.team_id,
            uploader_id=self.user.id,
            title=title,
            title_key=normalize_title(title),
            file_url=None,
            file_uri=None,
        )
        self.db.add(song)
        self.db.flush()
        self.db.commit()
        return song.id

    def place_blank(self, song_id: str, week: date) -> str:
        song = self.db.get(Song, song_id)
        score = add_usage(self.db, song, team_id=self.team_id, uploader_id=self.user.id, week_of=week)
        self.db.commit()
        return score.id

    def score_row(self, score_id: str) -> tuple:
        self.db.expire_all()
        score = self.db.get(Score, score_id)
        return (score.song_id, score.file_url, score.file_uri, score.edited_file_uri, score.edit_doc)

    def song_row(self, song_id: str) -> tuple:
        self.db.expire_all()
        song = self.db.get(Song, song_id)
        return (song.file_url, song.file_uri)

    def conti(self, week: date) -> dict:
        response = self.client.get(f"{self.base}/weeks/{week.isoformat()}/conti", headers=self.headers)
        assert response.status_code == 200, response.text
        return response.json()


@pytest.fixture()
def team(client, db_session):
    return Team1(client, db_session)


def _items(conti: dict) -> list[dict]:
    return [item for page in conti["pages"] for item in page]


def _declared_page_count(pdf: bytes) -> int:
    match = re.search(rb"/Count (\d+)\n", pdf)
    assert match is not None, "no page tree /Count in the PDF"
    return int(match.group(1))


# ---------------------------------------------------------------- read routes


# AC-2
def test_song_list_with_a_blank_song_should_answer_200_with_null_file_fields(team):
    # Arrange
    filed = team.song("은혜")
    blank_id = team.blank_song("빈 자리 곡")

    # Act
    response = team.client.get(f"{team.base}/songs", headers=team.headers)

    # Assert
    assert response.status_code == 200, response.text
    by_id = {song["song_id"]: song for song in response.json()}
    assert set(by_id) == {filed["song_id"], blank_id}
    blank = by_id[blank_id]
    assert (blank["title"], blank["file_url"], blank["file_uri"], blank["download_url"]) == (
        "빈 자리 곡",
        None,
        None,
        None,
    )
    assert by_id[filed["song_id"]]["file_uri"] == filed["file_uri"]


# AC-3
def test_signed_in_score_lists_should_include_a_blank_row_with_null_file_url(team):
    # Arrange
    filed = team.song("은혜")
    filed_row = team.place(filed["song_id"], _week(1))
    blank_row = team.place_blank(team.blank_song("빈 곡"), _week(1))

    # Act
    unprefixed = team.client.get("/scores", headers=team.headers)
    prefixed = team.client.get(f"{team.base}/scores", headers=team.headers)
    single = team.client.get(f"{team.base}/scores/{blank_row}", headers=team.headers)

    # Assert
    for response in (unprefixed, prefixed):
        assert response.status_code == 200, response.text
        rows = response.json()
        assert [row["id"] for row in rows] == [filed_row, blank_row]
        blank = rows[1]
        assert set(blank) == SCORE_KEYS
        assert (blank["title"], blank["file_url"], blank["file_uri"], blank["download_url"]) == (
            "빈 곡",
            None,
            None,
            None,
        )
    assert single.status_code == 200, single.text
    assert single.json()["file_url"] is None
    assert single.json()["id"] == blank_row


# AC-4
def test_tokenless_score_list_should_leave_blank_rows_out_and_keep_the_rest(team, monkeypatch):
    # Arrange
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", team.church.id)
    first = team.place(team.song("은혜")["song_id"], _week(1))
    second = team.place(team.song("평안")["song_id"], _week(2))
    before = team.client.get("/scores")
    assert before.status_code == 200, before.text
    team.place_blank(team.blank_song("빈 곡"), _week(1))

    # Act
    after = team.client.get("/scores")

    # Assert
    assert after.status_code == 200, after.text
    assert [row["id"] for row in after.json()] == [first, second]
    assert [row["id"] for row in before.json()] == [first, second]
    for old, new in zip(before.json(), after.json(), strict=True):
        assert set(new) == SCORE_KEYS
        assert {k: v for k, v in new.items() if k != "download_url"} == {
            k: v for k, v in old.items() if k != "download_url"
        }


# AC-4: the filter is the service's include_blank flag; the order is unchanged.
def test_list_filed_scores_without_blanks_should_keep_the_order_and_drop_only_blanks(team):
    # Arrange
    a = team.place(team.song("가")["song_id"], _week(1))
    blank = team.place_blank(team.blank_song("나"), _week(1))
    c = team.place(team.song("다")["song_id"], _week(2))

    # Act
    everything = conti_service.list_filed_scores(team.db, team_id=team.team_id)
    filed_only = conti_service.list_filed_scores(team.db, team_id=team.team_id, include_blank=False)

    # Assert
    assert [s.id for s in everything] == [a, blank, c]
    assert [s.id for s in filed_only] == [a, c]


# AC-4: a row with only file_uri NULL (a legacy key-less row) is not a blank.
def test_tokenless_score_list_should_keep_a_row_that_has_file_url_but_no_file_uri(team, monkeypatch):
    # Arrange
    monkeypatch.setenv("ANONYMOUS_SCORES_CHURCH_ID", team.church.id)
    row = team.place(team.song("옛 곡")["song_id"], _week(1))
    team.db.get(Score, row).file_uri = None
    team.db.commit()
    team.place_blank(team.blank_song("빈 곡"), _week(1))

    # Act
    response = team.client.get("/scores")

    # Assert
    assert response.status_code == 200, response.text
    assert [r["id"] for r in response.json()] == [row]
    assert response.json()[0]["file_uri"] is None


# AC-5
def test_week_conti_with_a_blank_should_mark_it_and_carry_song_ids(team):
    # Arrange
    filed = team.song("은혜")
    filed_row = team.place(filed["song_id"], _week(1))
    blank_song = team.blank_song("빈 곡")
    blank_row = team.place_blank(blank_song, _week(1))

    # Act
    items = _items(team.conti(_week(1)))

    # Assert
    assert [item["score_id"] for item in items] == [filed_row, blank_row]
    assert (items[0]["is_blank"], items[0]["song_id"]) == (False, filed["song_id"])
    assert items[0]["image_url"] is not None
    assert (items[1]["is_blank"], items[1]["song_id"], items[1]["image_url"], items[1]["title"]) == (
        True,
        blank_song,
        None,
        "빈 곡",
    )


# ---------------------------------------------------------------- PDF


# AC-6
def test_pdf_of_a_week_with_a_blank_in_the_middle_should_have_as_many_pages_as_the_conti(team, reader):
    # Arrange
    first = team.song("첫 곡")
    reader.payloads[first["file_uri"]] = _png(PNG_RED)
    team.place(first["song_id"], _week(1))
    team.place_blank(team.blank_song("빈 곡"), _week(1))
    third = team.song("셋째 곡")
    reader.payloads[third["file_uri"]] = _png(PNG_BLUE)
    team.place(third["song_id"], _week(1))
    conti_pages = team.conti(_week(1))["pages"]

    # Act
    response = team.client.get(f"{team.base}/weeks/{_week(1).isoformat()}/pdf", headers=team.headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert len(conti_pages) == 2
    assert _declared_page_count(response.content) == len(conti_pages)
    assert reader.keys == [first["file_uri"], third["file_uri"]]


# AC-6
def test_pdf_of_a_week_with_only_a_blank_should_answer_200_without_reading_s3(team, reader):
    # Arrange
    team.place_blank(team.blank_song("빈 곡"), _week(1))

    # Act
    response = team.client.get(f"{team.base}/weeks/{_week(1).isoformat()}/pdf", headers=team.headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "application/pdf"
    assert _declared_page_count(response.content) == 1
    assert reader.keys == []


# AC-7
def test_pdf_of_a_week_without_blanks_should_equal_render_conti_pdf_of_the_same_images(team, reader):
    # Arrange
    payloads = []
    for title, color in (("가", PNG_RED), ("나", PNG_BLUE)):
        song = team.song(title)
        reader.payloads[song["file_uri"]] = _png(color)
        payloads.append(reader.payloads[song["file_uri"]])
        team.place(song["song_id"], _week(1))
    images = [
        conti_service._flatten_onto_white(ImageOps.exif_transpose(Image.open(BytesIO(raw)))) for raw in payloads
    ]
    expected = conti_pdf.render_conti_pdf(images, [False, False])

    # Act
    response = team.client.get(f"{team.base}/weeks/{_week(1).isoformat()}/pdf", headers=team.headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.content == expected


# AC-7: a non-blank row with an off-bucket key still 502s with its own title, blank or no blank.
def test_pdf_with_a_blank_and_a_broken_non_blank_row_should_answer_502_naming_the_broken_song(team, reader):
    # Arrange
    team.place_blank(team.blank_song("빈 곡"), _week(1))
    broken = team.place(team.song("깨진 곡")["song_id"], _week(1))
    team.db.get(Score, broken).file_uri = "legacy/a.png"
    team.db.commit()

    # Act
    response = team.client.get(f"{team.base}/weeks/{_week(1).isoformat()}/pdf", headers=team.headers)

    # Assert
    assert response.status_code == 502
    assert response.json() == {"detail": "악보 파일을 불러오지 못했습니다: 깨진 곡"}
    assert reader.keys == []


# AC-7
def test_blank_slot_image_should_be_deterministic_and_the_size_of_a_slot():
    # Arrange
    _, _, slot_w, slot_h = conti_pdf.slot_boxes()[0]

    # Act
    first = conti_pdf.blank_slot_image()
    second = conti_pdf.blank_slot_image()

    # Assert
    assert first.size == (slot_w, slot_h)
    assert first.mode == "RGB"
    assert first.tobytes() == second.tobytes()
    assert conti_pdf.BLANK_SLOT_BORDER_PX == 2
    # White inside, a non-white border.
    assert first.getpixel((slot_w // 2, slot_h // 2)) == (255, 255, 255)
    assert first.getpixel((0, slot_h // 2)) != (255, 255, 255)
    assert first.getpixel((slot_w // 2, 0)) != (255, 255, 255)


# ---------------------------------------------------------------- edit


# AC-20
def test_saving_an_edit_on_a_blank_row_should_answer_409_and_write_nothing(team):
    # Arrange
    blank_row = team.place_blank(team.blank_song("빈 곡"), _week(1))

    # Act
    response = team.client.put(
        f"{team.base}/scores/{blank_row}/edit",
        json={"edited_file_uri": f"scores/{team.team_id}/edited.png", "edit_doc": EDIT_DOC},
        headers=team.headers,
    )

    # Assert
    assert response.status_code == 409
    assert response.json() == {"detail": "악보가 없는 곡은 편집할 수 없습니다."}
    assert team.score_row(blank_row)[3:] == (None, None)


# ---------------------------------------------------------------- filling


# AC-17
def test_patching_a_blank_songs_file_should_fill_its_blank_rows_only(team):
    # Arrange
    song_id = team.blank_song("빈 곡")
    w1 = team.place_blank(song_id, _week(1))
    w2 = team.place_blank(song_id, _week(2))
    w3 = team.place_blank(song_id, _week(3))
    own_key = f"scores/{team.team_id}/{uuid4()}.png"
    replaced = team.client.patch(f"{team.base}/scores/{w3}", json={"file_uri": own_key}, headers=team.headers)
    assert replaced.status_code == 200, replaced.text
    new_key = f"scores/{team.team_id}/{uuid4()}.png"

    # Act
    response = team.client.patch(f"{team.base}/songs/{song_id}", json={"file_uri": new_key}, headers=team.headers)

    # Assert
    assert response.status_code == 200, response.text
    assert team.song_row(song_id) == (object_url(new_key), new_key)
    assert team.score_row(w1)[:3] == (song_id, object_url(new_key), new_key)
    assert team.score_row(w2)[:3] == (song_id, object_url(new_key), new_key)
    assert team.score_row(w3)[:3] == (song_id, object_url(own_key), own_key)


# AC-17: a song with no blank rows still leaves its Sundays alone.
def test_patching_a_filed_songs_file_should_leave_its_week_rows_alone(team):
    # Arrange
    song = team.song("은혜")
    row = team.place(song["song_id"], _week(1))
    new_key = f"scores/{team.team_id}/{uuid4()}.png"

    # Act
    response = team.client.patch(
        f"{team.base}/songs/{song['song_id']}", json={"file_uri": new_key}, headers=team.headers
    )

    # Assert
    assert response.status_code == 200, response.text
    assert team.song_row(song["song_id"]) == (object_url(new_key), new_key)
    assert team.score_row(row)[:3] == (song["song_id"], object_url(song["file_uri"]), song["file_uri"])


# AC-17: fill_blank_song counts what it changed and skips rows of other songs.
def test_fill_blank_song_should_return_the_number_of_rows_it_filled(team):
    # Arrange
    song_id = team.blank_song("빈 곡")
    other_id = team.blank_song("다른 빈 곡")
    team.place_blank(song_id, _week(1))
    team.place_blank(song_id, _week(2))
    other_row = team.place_blank(other_id, _week(1))
    key = f"scores/{team.team_id}/{uuid4()}.png"

    # Act
    filled = song_service.fill_blank_song(
        team.db, team.db.get(Song, song_id), file_url=object_url(key), file_uri=key
    )
    team.db.commit()

    # Assert
    assert filled == 2
    assert team.score_row(other_row)[1:3] == (None, None)
    assert team.song_row(other_id) == (None, None)


# AC-18
def test_uploading_the_title_of_a_blank_song_should_answer_201_and_fill_it(team):
    # Arrange
    song_id = team.blank_song("빈 곡")
    row = team.place_blank(song_id, _week(1))

    # Act
    response = team.client.post(
        f"{team.base}/songs",
        json={"title": "빈 곡", "filename": "score.png", "content_type": "image/png", "size": 1000},
        headers=team.headers,
    )

    # Assert
    assert response.status_code == 201, response.text
    key = response.json()["s3_key"]
    assert response.json()["song_id"] == song_id
    assert key.startswith(f"scores/{team.team_id}/")
    assert team.song_row(song_id) == (object_url(key), key)
    assert team.score_row(row)[:3] == (song_id, object_url(key), key)


# AC-18
def test_uploading_the_title_of_a_filed_song_should_still_answer_409(team):
    # Arrange
    team.song("은혜")

    # Act
    response = team.client.post(
        f"{team.base}/songs",
        json={"title": "은혜", "filename": "score.png", "content_type": "image/png", "size": 1000},
        headers=team.headers,
    )

    # Assert
    assert response.status_code == 409


# ---------------------------------------------------------------- service helpers


# AC-8: the blank predicate and constructor the import route builds on.
def test_create_blank_song_should_store_a_song_without_a_file(team):
    # Act
    song = song_service.create_blank_song(team.db, team_id=team.team_id, title=" 새 곡 ", uploader_id=team.user.id)
    team.db.commit()

    # Assert
    assert team.song_row(song.id) == (None, None)
    assert song_service.is_blank_song(song) is True
    assert song.title_key == normalize_title("새 곡")


# AC-8: a title that is already in the library is not inserted twice.
def test_create_blank_song_with_a_taken_title_should_return_the_existing_song(team):
    # Arrange
    existing = team.blank_song("빈 곡")
    before = team.db.query(Song).filter(Song.team_id == team.team_id).count()

    # Act
    song = song_service.create_blank_song(team.db, team_id=team.team_id, title="빈 곡", uploader_id=team.user.id)

    # Assert
    assert song.id == existing
    assert team.db.query(Song).filter(Song.team_id == team.team_id).count() == before


# AC-8
def test_is_blank_song_should_be_false_for_a_song_with_a_file(team):
    # Arrange
    song_id = team.song("은혜")["song_id"]

    # Act / Assert
    assert song_service.is_blank_song(team.db.get(Song, song_id)) is False


# ---------------------------------------------------------------- a blank whose song is gone


# AC-35
def test_patching_a_blank_row_whose_song_was_deleted_should_fill_that_row_only(team):
    # Arrange
    song_id = team.blank_song("빈 곡")
    target = team.place_blank(song_id, _week(1))
    other = team.place_blank(song_id, _week(2))
    deleted = team.client.delete(f"{team.base}/songs/{song_id}", headers=team.headers)
    assert deleted.status_code == 204, deleted.text
    key = f"scores/{team.team_id}/x.png"

    # Act
    response = team.client.patch(f"{team.base}/scores/{target}", json={"file_uri": key}, headers=team.headers)

    # Assert
    assert response.status_code == 200, response.text
    assert team.score_row(target)[:3] == (None, object_url(key), key)
    assert team.score_row(other)[:3] == (None, None, None)
    item = next(i for i in _items(team.conti(_week(1))) if i["score_id"] == target)
    assert (item["is_blank"], item["song_id"]) == (False, None)
    other_item = next(i for i in _items(team.conti(_week(2))) if i["score_id"] == other)
    assert (other_item["is_blank"], other_item["song_id"]) == (True, None)
