"""Pins the song/usage split (DESIGN.md §7, cases 1-9a).

A `Song` is now the canonical title+file a church sings; a `Score` row is one
week's use of it. The properties fixed here are the ones the design bought:

- A title the church already has is never uploaded again (409), so a
  same-titled upload cannot touch the song's file (D5). The failure this guards
  is not cosmetic: with 44% of weekly uploads hitting an existing title, a
  same-titled upload that updated the file would rewrite every past week about
  twice a week.
- PATCH /scores/{id} changes that one week's copy of the title/file and
  nothing else; the library song and the other weeks keep theirs (week-copy).
- GET /scores keeps its Flutter contract: row-per-usage, created_at ascending,
  the original 8 keys, plus song_id and nothing else removed (D7).
"""

from datetime import date, timedelta

from account_helpers import legacy_signup
from app.models import Score, Song
from song_helpers import file_usage, serve_anonymous_scores


def _this_week_sunday() -> date:
    today = date.today()
    return today - timedelta(days=(today.weekday() + 1) % 7)


THIS_WEEK = _this_week_sunday()


def _week(n: int) -> str:
    """The n-th Sunday from this week. Future weeks, because reject_past_week
    refuses anything before this week's Sunday."""
    return (THIS_WEEK + timedelta(days=7 * n)).isoformat()


SIGNUP = {
    "name": "leader",
    "email": "leader@example.com",
    "password": "Password1",
    "church": "Split Church",
    "church_address": "Seoul",
    "phone": "01012345678",
    "agreed_terms": True,
}

OTHER_CHURCH = {**SIGNUP, "email": "other@example.com", "church": "Other Split Church"}


def _register(client, payload: dict = SIGNUP) -> dict:
    response = legacy_signup(client, payload)
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['tokens']['access_token']}"}


def _post_score(client, headers, *, title, week, filename="score.png", expect=200):
    """Files `title` on `week` through the library; the placement response."""
    response = file_usage(client, headers, title=title, week=week, filename=filename, expect=expect)
    return response


def _upload_saved(client, headers, *, title, filename="library.png", expect=201):
    response = client.post(
        "/songs",
        json={"title": title, "filename": filename, "content_type": "image/png", "size": 1000},
        headers=headers,
    )
    assert response.status_code == expect, response.text
    return response


def _songs(db_session) -> list[Song]:
    return db_session.query(Song).all()


# --- case 1 / 2-b: same title, different week = reuse ------------------------


def test_same_title_in_a_second_week_should_reuse_the_song(client, db_session):
    # Arrange
    headers = _register(client)

    # Act
    first = _post_score(client, headers, title="주 은혜임을", week=_week(0)).json()
    second = _post_score(
        client, headers, title="주 은혜임을", week=_week(1), filename="other.png"
    ).json()

    # Assert — one song, two usages
    assert first["song_id"] == second["song_id"]
    songs = _songs(db_session)
    assert len(songs) == 1
    assert db_session.query(Score).count() == 2
    listed = client.get("/scores", headers=headers).json()
    assert len(listed) == 2
    assert listed[0]["song_id"] == listed[1]["song_id"] == songs[0].id


def test_a_second_weeks_usage_should_point_at_the_songs_existing_file(client, db_session):
    """A usage's snapshot is the song's file; a second Sunday must not point at
    a key nobody uploaded to."""
    # Arrange
    headers = _register(client)
    first = _post_score(client, headers, title="주 은혜임을", week=_week(0)).json()
    song = db_session.get(Song, first["song_id"])

    # Act
    second = _post_score(client, headers, title="주 은혜임을", week=_week(1)).json()

    # Assert
    snapshot = db_session.get(Score, second["score_id"])
    assert snapshot.file_uri == song.file_uri


# --- case 2: reuse must not update the file (the core of D5) -----------------


def test_uploading_a_known_title_again_should_not_replace_its_file(client, db_session):
    """If this breaks, the accidental-overwrite path is back: a same-titled
    upload with a different file would rewrite what every past week shows."""
    # Arrange
    headers = _register(client)
    first = _upload_saved(client, headers, title="주만 바라볼찌라").json()

    # Act
    _upload_saved(client, headers, title="주만 바라볼찌라", filename="v2.jpg", expect=409)

    # Assert
    song = _songs(db_session)[0]
    assert song.file_uri == first["s3_key"]
    assert song.file_url.endswith(first["s3_key"])


# --- case 2-a: same song, same week = 409 ------------------------------------


def test_the_same_song_in_the_same_week_should_return_409(client, db_session):
    # Arrange
    headers = _register(client)
    _post_score(client, headers, title="은혜", week=_week(0))

    # Act
    response = _post_score(client, headers, title="은혜", week=_week(0), expect=409)

    # Assert — refused in Korean, and nothing was written
    assert "이미 그 주차에" in response.text
    assert db_session.query(Score).count() == 1
    assert len(_songs(db_session)) == 1


# --- case 3: a file replacement changes only that week (week-copy) -----------


def test_replacing_the_file_should_change_only_that_week(client, db_session):
    # Arrange
    headers = _register(client)
    usage1 = _post_score(client, headers, title="은혜", week=_week(0)).json()["score_id"]
    usage2 = _post_score(client, headers, title="은혜", week=_week(1)).json()["score_id"]
    church_id = db_session.get(Score, usage1).team_id
    new_key = f"scores/{church_id}/replacement.png"
    snapshot_before = db_session.get(Score, usage2).file_uri

    # Act
    patched = client.patch(f"/scores/{usage1}", json={"file_uri": new_key}, headers=headers)

    # Assert — the patched week serves the new file
    assert patched.status_code == 200, patched.text
    listed = {item["id"]: item for item in client.get("/scores", headers=headers).json()}
    assert listed[usage1]["file_uri"] == new_key
    assert listed[usage1]["file_url"].startswith("http")
    assert listed[usage1]["file_url"].endswith(new_key)
    assert new_key in listed[usage1]["download_url"]
    # Assert — the other week keeps the file it was filed with
    assert listed[usage2]["file_uri"] == snapshot_before
    assert listed[usage2]["file_url"].endswith(snapshot_before)
    assert snapshot_before in listed[usage2]["download_url"]
    assert new_key not in listed[usage2]["download_url"]
    db_session.expire_all()
    assert db_session.get(Score, usage2).file_uri == snapshot_before


# --- case 4: a rename changes only that week, no collision check (week-copy) --


def test_renaming_should_change_only_that_week(client):
    # Arrange
    headers = _register(client)
    usage1 = _post_score(client, headers, title="옛 제목", week=_week(0)).json()["score_id"]
    usage2 = _post_score(client, headers, title="옛 제목", week=_week(1)).json()["score_id"]

    # Act
    patched = client.patch(f"/scores/{usage1}", json={"title": "새 제목"}, headers=headers)

    # Assert
    assert patched.status_code == 200, patched.text
    titles = {item["id"]: item["title"] for item in client.get("/scores", headers=headers).json()}
    assert titles == {usage1: "새 제목", usage2: "옛 제목"}


def test_renaming_onto_another_songs_title_should_change_only_that_week(client, db_session):
    """A week's title is that week's copy, so another song already owning the
    title is no collision: the songs table is not written at all."""
    # Arrange
    headers = _register(client)
    usage = _post_score(client, headers, title="가나다", week=_week(0)).json()["score_id"]
    other = _post_score(client, headers, title="라마바", week=_week(0)).json()["score_id"]

    # Act
    response = client.patch(f"/scores/{usage}", json={"title": "라마바"}, headers=headers)

    # Assert — accepted, only this week's title moved, both songs untouched
    assert response.status_code == 200, response.text
    assert response.json()["title"] == "라마바"
    titles = {item["id"]: item["title"] for item in client.get("/scores", headers=headers).json()}
    assert titles == {usage: "라마바", other: "라마바"}
    db_session.expire_all()
    assert sorted(song.title for song in _songs(db_session)) == ["가나다", "라마바"]


def test_renaming_to_a_spacing_variant_of_itself_should_be_accepted(client, db_session):
    """Same normalized key, so there is no collision to refuse — the user is
    fixing the display spacing of their own song."""
    # Arrange
    headers = _register(client)
    usage = _post_score(client, headers, title="참아름다워라", week=_week(0)).json()["score_id"]

    # Act
    response = client.patch(f"/scores/{usage}", json={"title": "참 아름다워라"}, headers=headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json()["title"] == "참 아름다워라"
    assert len(_songs(db_session)) == 1


# --- case 5: the unique key is per church ------------------------------------


def test_the_same_title_in_another_church_should_make_its_own_song(client, db_session):
    # Arrange
    ours = _register(client)
    theirs = _register(client, OTHER_CHURCH)

    # Act — both uploads are new songs: no cross-church 409
    mine = _upload_saved(client, ours, title="은혜").json()
    other = _upload_saved(client, theirs, title="은혜").json()

    # Assert — no cross-church reuse
    assert mine["song_id"] != other["song_id"]
    assert len(_songs(db_session)) == 2


# --- case 6: DELETE removes the usage, not the song --------------------------


def test_deleting_one_usage_should_keep_the_song_and_the_other_weeks(client, db_session):
    # Arrange
    headers = _register(client)
    usage1 = _post_score(client, headers, title="은혜", week=_week(0)).json()["score_id"]
    usage2 = _post_score(client, headers, title="은혜", week=_week(1)).json()["score_id"]

    # Act
    response = client.delete(f"/scores/{usage1}", headers=headers)

    # Assert
    assert response.status_code == 204, response.text
    remaining = [item["id"] for item in client.get("/scores", headers=headers).json()]
    assert remaining == [usage2]
    assert len(_songs(db_session)) == 1


# --- case 6-a: attach_usage files a weekless row into the Sunday (D11) -------


def _set_items_of(db_session, score_id: str) -> list:
    """The Sunday sets (contis) this row is filed in — at most one now that the
    order lives on the score itself (D9)."""
    db_session.expire_all()
    score = db_session.get(Score, score_id)
    return [score.conti] if score.conti is not None else []


def test_patching_a_week_onto_a_weekless_row_should_create_its_set_item(client, db_session):
    """The old PATCH did nothing when no SetItem existed (`if items:`); the
    unified attach_usage inserts one, and that change is deliberate — a row
    moved into a week must end up in that week's set either way. Library
    uploads no longer make such rows, but older ones exist (dev has two)."""
    # Arrange — a week_of NULL usage with no SetItem, as legacy library rows are
    headers = _register(client)
    score_id = _post_score(client, headers, title="주차없음", week=_week(0)).json()["score_id"]
    weekless = db_session.get(Score, score_id)
    weekless.conti_id = None
    weekless.order_no = None
    db_session.commit()
    assert _set_items_of(db_session, score_id) == []

    # Act
    response = client.patch(
        f"/scores/{score_id}", json={"week_of": _week(1)}, headers=headers
    )

    # Assert
    assert response.status_code == 200, response.text
    items = _set_items_of(db_session, score_id)
    assert len(items) == 1
    assert items[0].week_of.isoformat() == _week(1)


# --- case 7: the GET /scores contract ----------------------------------------

CONTRACT_KEYS = {
    "id",
    "church_id",
    "week_of",
    "title",
    "file_url",
    "file_uri",
    "download_url",
    "created_at",
}


def test_get_scores_should_keep_the_flutter_contract(client, monkeypatch):
    # Arrange — three usages in creation order, plus one library-only song
    headers = _register(client)
    serve_anonymous_scores(monkeypatch, client, headers)
    ids = [
        _post_score(client, headers, title=f"곡{i}", week=_week(i)).json()["score_id"]
        for i in range(3)
    ]
    library_song = _upload_saved(client, headers, title="비공개 보관곡").json()["song_id"]

    # Act — anonymous, exactly as the tablets call it
    response = client.get("/scores")

    # Assert
    assert response.status_code == 200, response.text
    items = response.json()
    for item in items:
        assert set(item.keys()) >= CONTRACT_KEYS, item.keys()
        assert item["song_id"] is not None
    # created_at ascending == creation order; a join must not reshuffle it
    assert [item["id"] for item in items] == ids
    # A song only in someone's library has no Sunday and stays out of the answer
    assert library_song not in {item["song_id"] for item in items}


def test_get_one_score_should_serve_that_weeks_own_copy(client, db_session):
    """GET /scores/{id} builds its answer separately from the list route, so
    the list serving the week's copy does not prove the single route does.
    After another week replaced its file, this week still answers with the
    file it was filed with."""
    # Arrange
    headers = _register(client)
    usage1 = _post_score(client, headers, title="은혜", week=_week(0)).json()["score_id"]
    usage2 = _post_score(client, headers, title="은혜", week=_week(1)).json()["score_id"]
    church_id = db_session.get(Score, usage1).team_id
    old_key = db_session.get(Score, usage2).file_uri
    new_key = f"scores/{church_id}/replacement.png"
    patched = client.patch(f"/scores/{usage1}", json={"file_uri": new_key}, headers=headers)
    assert patched.status_code == 200, patched.text

    # Act
    response = client.get(f"/scores/{usage2}", headers=headers)

    # Assert — same key set as the list, and this week's copy, not the other week's file
    assert response.status_code == 200, response.text
    body = response.json()
    assert set(body.keys()) >= CONTRACT_KEYS, body.keys()
    assert body["song_id"] is not None
    assert body["file_uri"] == old_key
    assert body["file_url"].endswith(old_key)
    assert old_key in body["download_url"]
    assert new_key not in body["download_url"]


# --- case 8 / 8-a: the library path ------------------------------------------


def test_an_uploaded_song_should_reach_get_scores_only_once_placed(client, db_session):
    # Arrange
    headers = _register(client)
    body = _upload_saved(client, headers, title="보관곡").json()
    assert db_session.get(Song, body["song_id"]) is not None
    assert client.get("/scores", headers=headers).json() == []

    # Act
    placed = client.post(
        f"/songs/{body['song_id']}/usages",
        json={"week_of": _week(0)},
        headers=headers,
    )

    # Assert
    assert placed.status_code == 200, placed.text
    listed = [item for item in client.get("/scores", headers=headers).json() if item["song_id"] == body["song_id"]]
    assert [item["week_of"][:10] for item in listed] == [_week(0)]


def test_reuploading_a_library_song_should_return_409(client, db_session):
    """The library answers a duplicate with 409: issuing a presign anyway is
    what filled the bucket with orphans."""
    # Arrange
    headers = _register(client)
    _upload_saved(client, headers, title="보관곡")

    # Act
    response = _upload_saved(client, headers, title="보관곡", expect=409)

    # Assert
    assert "이미 보관함에 있는 곡" in response.text
    assert len(_songs(db_session)) == 1


def test_the_library_should_not_follow_a_weeks_rename_or_file_swap(client, db_session):
    """The library lists what the user would file *next*, so it reads the song,
    and PATCH /scores/{id} only rewrites that one week's copy. A week's fix must
    not reach back into the library and, through it, every later placement."""
    # Arrange — one library song, plus a week's usage of it
    headers = _register(client)
    uploaded = _upload_saved(client, headers, title="보관곡").json()
    library_id = uploaded["song_id"]
    original_key = uploaded["s3_key"]
    usage_id = _post_score(client, headers, title="보관곡", week=_week(0)).json()["score_id"]
    church_id = db_session.get(Score, usage_id).team_id
    new_key = f"scores/{church_id}/renamed.png"

    # Act — patch the week's usage; the library itself is never touched
    patched = client.patch(
        f"/scores/{usage_id}",
        json={"title": "새 보관곡", "file_uri": new_key},
        headers=headers,
    )
    assert patched.status_code == 200, patched.text

    # Assert — the library still shows the song as uploaded
    listed = client.get("/songs", headers=headers)
    assert listed.status_code == 200, listed.text
    items = {item["song_id"]: item for item in listed.json()}
    assert items[library_id]["title"] == "보관곡"
    assert items[library_id]["file_uri"] == original_key
    assert items[library_id]["file_url"].endswith(original_key)
    assert original_key in items[library_id]["download_url"]
    assert new_key not in items[library_id]["download_url"]
    # Assert — while the week itself took both changes
    week = {item["id"]: item for item in client.get("/scores", headers=headers).json()}[usage_id]
    assert (week["title"], week["file_uri"]) == ("새 보관곡", new_key)


# --- case 9 / 9-a: title normalization (D4) ----------------------------------


def test_spacing_and_case_variants_should_all_be_the_same_song(client, db_session):
    # Arrange
    headers = _register(client)
    variants = [
        "참 아름다워라",
        " 참 아름다워라 ",
        "참아름다워라",
        "참  아름다워라",
    ]

    # Act
    statuses = [
        _upload_saved(client, headers, title=title, expect=201 if i == 0 else 409).status_code
        for i, title in enumerate(variants)
    ]
    for i, title in enumerate(variants):
        _post_score(client, headers, title=title, week=_week(i))

    # Assert — one song, and the display title is the first registration's own
    assert statuses == [201, 409, 409, 409]
    assert len(_songs(db_session)) == 1
    titles = {item["title"] for item in client.get("/scores", headers=headers).json()}
    assert titles == {"참 아름다워라"}


def test_title_case_should_not_split_a_song(client, db_session):
    # Arrange
    headers = _register(client)
    _post_score(client, headers, title="Amazing Grace", week=_week(0))

    # Act
    _upload_saved(client, headers, title="amazing grace", expect=409)
    _post_score(client, headers, title="amazing grace", week=_week(1))

    # Assert
    assert len(_songs(db_session)) == 1
    assert {item["title"] for item in client.get("/scores", headers=headers).json()} == {"Amazing Grace"}


def test_fullwidth_space_and_nbsp_should_normalize_too(client, db_session):
    """Catches an implementation that strips ' ' instead of \\s: U+3000 comes
    in from Korean IMEs and NBSP from pasted text, and both are real input.
    Built with chr() because both characters render like a plain space, and a
    plain space here would make this test a silent no-op."""
    # Arrange
    fullwidth_space = chr(0x3000)
    nbsp = chr(0x00A0)
    assert fullwidth_space != " " and nbsp != " "
    headers = _register(client)
    _post_score(client, headers, title="참 아름다워라", week=_week(0))

    # Act / Assert — both are the title the church already has
    _upload_saved(client, headers, title="참" + fullwidth_space + "아름다워라", expect=409)
    _upload_saved(client, headers, title="참" + nbsp + "아름다워라", expect=409)
    assert len(_songs(db_session)) == 1
