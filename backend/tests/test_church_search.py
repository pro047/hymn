"""GET /churches/search: Kakao Local keyword search, churches only (F-3a W06).

The network never runs here. The route takes its searcher from
app.dependency_overrides[get_church_searcher], and search_churches takes the
HTTP call as its `fetch` argument, so every Kakao answer — a good page, an
error status, a timeout, garbage — is a function the test hands in. What is
pinned: the church-only filter, the "unavailable" answer for every failure
(never a 5xx), and that the API key appears in neither the response nor a log.
"""

import io
import json
import logging
import urllib.error
from urllib.parse import parse_qs, urlsplit

import pytest

from app.main import app

FAKE_KEY = "SECRETKEY123-fake-kakao-key"
UNAVAILABLE = {"available": False, "results": []}

# probe/kakao-filter.out — category strings measured against the live API.
CHURCH_CATEGORY = "문화,예술 > 종교 > 기독교 > 교회"
WELFARE_CATEGORY = "사회,공공기관 > 단체,협회 > 사회복지시설"
CHURCH_DOC = {
    "id": "23965497",
    "place_name": "작은샘골사랑의교회",
    "category_name": CHURCH_CATEGORY,
    "place_url": "http://place.map.kakao.com/23965497",
    "road_address_name": "서울 관악구 어딘가로 1",
    "address_name": "서울 관악구 어딘동 1-1",
}
WELFARE_DOC = {
    "id": "1",
    "place_name": "작은샘골공동체",
    "category_name": WELFARE_CATEGORY,
    "place_url": "http://place.map.kakao.com/1",
    "road_address_name": "서울 관악구 어딘가로 2",
    "address_name": "서울 관악구 어딘동 2-2",
}


def _kakao():
    # Imported per test: until the module exists each case fails on its own,
    # not the whole file at collection.
    from app.services import kakao_local

    return kakao_local


def _body(*documents) -> bytes:
    return json.dumps({"documents": list(documents), "meta": {"is_end": True}}).encode()


def _fetch_returning(payload: bytes):
    calls = []

    def fetch(url, headers, timeout):
        calls.append({"url": url, "headers": dict(headers), "timeout": timeout})
        return payload

    fetch.calls = calls
    return fetch


def _fetch_raising(error: BaseException):
    calls = []

    def fetch(url, headers, timeout):
        calls.append(url)
        raise error

    fetch.calls = calls
    return fetch


@pytest.fixture()
def use_searcher():
    """Puts a searcher built from search_churches(…, fetch=…) behind the route."""
    from app.deps import get_church_searcher

    def install(*, fetch, api_key=FAKE_KEY):
        kakao = _kakao()
        app.dependency_overrides[get_church_searcher] = lambda: (
            lambda query: kakao.search_churches(query, api_key=api_key, fetch=fetch)
        )

    yield install
    app.dependency_overrides.pop(get_church_searcher, None)


def _token(client) -> dict:
    response = client.post(
        "/auth/signup",
        json={
            "name": "searcher",
            "email": "searcher@example.com",
            "password": "Password1",
            "nickname": "searcher",
            "agreed_terms": True,
        },
    )
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['tokens']['access_token']}"}


def _search(client, headers, query="사랑의교회"):
    return client.get("/churches/search", params={"query": query}, headers=headers)


# --- AC-8 --------------------------------------------------------------------


# AC-8
def test_search_should_return_only_the_church_with_exactly_four_keys_AC_8(client, use_searcher):
    # Arrange
    headers = _token(client)
    use_searcher(fetch=_fetch_returning(_body(CHURCH_DOC, WELFARE_DOC)))

    # Act
    response = _search(client, headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {
        "available": True,
        "results": [
            {
                "place_id": "23965497",
                "place_url": "http://place.map.kakao.com/23965497",
                "name": "작은샘골사랑의교회",
                "address": "서울 관악구 어딘가로 1",
            }
        ],
    }


# AC-8 — no hits is still "available", with an empty list.
def test_search_with_no_documents_should_be_available_and_empty_AC_8(client, use_searcher):
    # Arrange
    headers = _token(client)
    use_searcher(fetch=_fetch_returning(_body()))

    # Act
    response = _search(client, headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == {"available": True, "results": []}


# AC-8 — Kakao's order is kept.
def test_search_should_keep_kakaos_order_AC_8(client, use_searcher):
    # Arrange
    headers = _token(client)
    second = {**CHURCH_DOC, "id": "7", "place_name": "둘째교회", "place_url": "http://place.map.kakao.com/7"}
    use_searcher(fetch=_fetch_returning(_body(second, WELFARE_DOC, CHURCH_DOC)))

    # Act
    response = _search(client, headers)

    # Assert
    assert response.status_code == 200, response.text
    assert [result["place_id"] for result in response.json()["results"]] == ["7", "23965497"]


# AC-8 — searching writes nothing.
def test_search_should_write_nothing_to_the_database_AC_8(client, db_session, use_searcher):
    # Arrange
    from sqlalchemy import func, select

    from app.models import Church, Team

    headers = _token(client)
    use_searcher(fetch=_fetch_returning(_body(CHURCH_DOC)))
    before = (
        db_session.scalar(select(func.count()).select_from(Church)),
        db_session.scalar(select(func.count()).select_from(Team)),
    )

    # Act
    assert _search(client, headers).status_code == 200

    # Assert
    after = (
        db_session.scalar(select(func.count()).select_from(Church)),
        db_session.scalar(select(func.count()).select_from(Team)),
    )
    assert after == before


# --- AC-9 --------------------------------------------------------------------


# AC-9
@pytest.mark.parametrize("api_key", [None, ""])
def test_search_with_no_key_should_not_call_fetch_and_be_unavailable_AC_9(client, use_searcher, api_key):
    # Arrange
    headers = _token(client)
    fetch = _fetch_returning(_body(CHURCH_DOC))
    use_searcher(fetch=fetch, api_key=api_key)

    # Act
    response = _search(client, headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == UNAVAILABLE
    assert fetch.calls == []


# AC-9 — the real searcher, with the env var unset, never reaches the network.
@pytest.mark.parametrize("env_value", [None, ""])
def test_the_default_searcher_without_the_env_key_should_be_unavailable_AC_9(client, monkeypatch, env_value):
    # Arrange
    kakao = _kakao()
    if env_value is None:
        monkeypatch.delenv(kakao.KAKAO_API_KEY_ENV, raising=False)
    else:
        monkeypatch.setenv(kakao.KAKAO_API_KEY_ENV, env_value)
    calls = []
    monkeypatch.setattr(kakao, "urllib_fetch", lambda *args, **kwargs: calls.append(args) or b"{}")
    headers = _token(client)

    # Act
    response = _search(client, headers)

    # Assert
    assert kakao.KAKAO_API_KEY_ENV == "KAKAO_REST_API_KEY"
    assert response.status_code == 200, response.text
    assert response.json() == UNAVAILABLE
    assert calls == []


def _http_error(status: int, body: bytes) -> urllib.error.HTTPError:
    return urllib.error.HTTPError(
        "https://dapi.kakao.com/v2/local/search/keyword.json", status, "x", {}, io.BytesIO(body)
    )


FAILURES = {
    "401-key-in-body": lambda: _fetch_raising(
        _http_error(
            401, json.dumps({"errorType": "AccessDeniedError", "message": f"wrong appKey({FAKE_KEY}) format"}).encode()
        )
    ),
    "403-not-authorized": lambda: _fetch_raising(
        _http_error(403, json.dumps({"errorType": "NotAuthorizedError", "message": f"disabled {FAKE_KEY}"}).encode())
    ),
    "500": lambda: _fetch_raising(_http_error(500, b"oops")),
    "url-error": lambda: _fetch_raising(urllib.error.URLError("name resolution failed")),
    "timeout": lambda: _fetch_raising(TimeoutError("timed out")),
    "not-json": lambda: _fetch_returning(b"<html>not json</html>"),
    "documents-not-a-list": lambda: _fetch_returning(json.dumps({"documents": "x"}).encode()),
}


# AC-9
@pytest.mark.parametrize("failure", list(FAILURES))
def test_search_when_kakao_fails_should_be_unavailable_without_leaking_the_key_AC_9(
    client, use_searcher, caplog, failure
):
    # Arrange
    headers = _token(client)
    use_searcher(fetch=FAILURES[failure]())

    # Act
    with caplog.at_level(logging.DEBUG):
        response = _search(client, headers)

    # Assert
    assert response.status_code == 200, response.text
    assert response.json() == UNAVAILABLE
    assert FAKE_KEY not in response.text
    assert FAKE_KEY not in caplog.text


# AC-9 — an HTTP error is logged as one warning naming its type and status, nothing more.
def test_search_http_error_should_log_type_and_status_only_AC_9(client, use_searcher, caplog):
    # Arrange
    headers = _token(client)
    use_searcher(fetch=FAILURES["401-key-in-body"]())

    # Act
    with caplog.at_level(logging.WARNING):
        _search(client, headers)

    # Assert
    messages = [
        record.getMessage() for record in caplog.records if "kakao local search unavailable" in record.getMessage()
    ]
    assert messages == ["kakao local search unavailable: HTTPError status=401"]


# --- AC-10 -------------------------------------------------------------------


# AC-10 — probe/kakao-filter.out, input for input.
@pytest.mark.parametrize(
    ("category", "keep"),
    [
        ("문화,예술 > 종교 > 기독교 > 교회", True),
        ("사회,공공기관 > 단체,협회 > 사회복지시설", False),
        ("음식점 > 카페 > 교회카페", False),
        ("문화,예술 > 종교 > 천주교 > 성당", False),
        (None, False),
        ("문화,예술 > 종교 > 기독교 > 교회 > 장로교", True),
        (123, False),
    ],
)
def test_is_church_category_should_match_the_measured_verdicts_AC_10(category, keep):
    assert _kakao().is_church_category(category) is keep


# AC-10
def test_church_candidates_should_drop_documents_missing_an_id_url_or_name_AC_10():
    # Arrange
    kakao = _kakao()
    payload = {
        "documents": [
            {key: value for key, value in CHURCH_DOC.items() if key != "id"},
            {key: value for key, value in CHURCH_DOC.items() if key != "place_url"},
            {key: value for key, value in CHURCH_DOC.items() if key != "place_name"},
            {**CHURCH_DOC, "id": ""},
            {**CHURCH_DOC, "place_name": ""},
            {**CHURCH_DOC, "id": 23965497},
            {**CHURCH_DOC, "category_name": None},
            WELFARE_DOC,
            CHURCH_DOC,
        ]
    }

    # Act
    candidates = kakao.church_candidates(payload)

    # Assert
    assert candidates == [
        kakao.ChurchCandidate(
            place_id="23965497",
            place_url="http://place.map.kakao.com/23965497",
            name="작은샘골사랑의교회",
            address="서울 관악구 어딘가로 1",
        )
    ]


# AC-10
@pytest.mark.parametrize(
    ("road", "lot", "expected"),
    [
        ("서울 도로명 1", "서울 지번 1-1", "서울 도로명 1"),
        ("", "서울 지번 1-1", "서울 지번 1-1"),
        (None, "서울 지번 1-1", "서울 지번 1-1"),
        ("", "", ""),
        (None, None, ""),
    ],
)
def test_church_candidates_should_fall_back_to_the_lot_address_AC_10(road, lot, expected):
    # Arrange
    kakao = _kakao()
    document = {**CHURCH_DOC, "road_address_name": road, "address_name": lot}

    # Act
    candidates = kakao.church_candidates({"documents": [document]})

    # Assert
    assert [candidate.address for candidate in candidates] == [expected]


# AC-10
def test_church_candidates_with_no_documents_should_be_empty_AC_10():
    assert _kakao().church_candidates({"documents": []}) == []


# AC-10
def test_search_churches_should_call_fetch_with_the_url_header_and_timeout_AC_10():
    # Arrange
    kakao = _kakao()
    fetch = _fetch_returning(_body(CHURCH_DOC, WELFARE_DOC))

    # Act
    result = kakao.search_churches("사랑의 교회", api_key=FAKE_KEY, fetch=fetch)

    # Assert
    assert len(fetch.calls) == 1
    call = fetch.calls[0]
    url = urlsplit(call["url"])
    assert f"{url.scheme}://{url.netloc}{url.path}" == kakao.KAKAO_KEYWORD_URL
    assert kakao.KAKAO_KEYWORD_URL == "https://dapi.kakao.com/v2/local/search/keyword.json"
    assert parse_qs(url.query) == {"query": ["사랑의 교회"], "size": ["15"], "page": ["1"]}
    assert call["headers"]["Authorization"] == f"KakaoAK {FAKE_KEY}"
    assert call["timeout"] == 3.0
    assert kakao.KAKAO_TIMEOUT_SECONDS == 3.0
    assert result.available is True
    assert [candidate.place_id for candidate in result.candidates] == ["23965497"]
    assert isinstance(result.candidates, tuple)


# AC-10
def test_build_search_url_should_encode_the_query_with_size_and_page_AC_10():
    # Act
    url = urlsplit(_kakao().build_search_url("사랑 교회&x=1"))

    # Assert
    assert parse_qs(url.query) == {"query": ["사랑 교회&x=1"], "size": ["15"], "page": ["1"]}


# AC-10
def test_search_churches_with_a_failing_fetch_should_be_unavailable_AC_10():
    # Act
    result = _kakao().search_churches("교회", api_key=FAKE_KEY, fetch=_fetch_raising(urllib.error.URLError("x")))

    # Assert
    assert result.available is False
    assert tuple(result.candidates) == ()


# --- AC-11 -------------------------------------------------------------------


# AC-11
def test_search_without_a_token_should_return_401_AC_11(client, use_searcher):
    # Arrange
    use_searcher(fetch=_fetch_returning(_body(CHURCH_DOC)))

    # Act
    response = client.get("/churches/search", params={"query": "교회"})

    # Assert
    assert response.status_code == 401, response.text


# AC-11
@pytest.mark.parametrize("query", ["   ", "", "가" * 101])
def test_search_with_a_blank_or_too_long_query_should_return_422_AC_11(client, use_searcher, query):
    # Arrange
    headers = _token(client)
    fetch = _fetch_returning(_body(CHURCH_DOC))
    use_searcher(fetch=fetch)

    # Act
    response = _search(client, headers, query=query)

    # Assert
    assert response.status_code == 422, response.text
    assert fetch.calls == []


# AC-11
def test_search_without_a_query_should_return_422_AC_11(client, use_searcher):
    # Arrange
    headers = _token(client)
    use_searcher(fetch=_fetch_returning(_body(CHURCH_DOC)))

    # Act
    response = client.get("/churches/search", headers=headers)

    # Assert
    assert response.status_code == 422, response.text


# AC-11 — 100 characters is the last length that is searched.
def test_search_with_a_100_character_query_should_search_AC_11(client, use_searcher):
    # Arrange
    headers = _token(client)
    fetch = _fetch_returning(_body(CHURCH_DOC))
    use_searcher(fetch=fetch)

    # Act
    response = _search(client, headers, query="가" * 100)

    # Assert
    assert response.status_code == 200, response.text
    assert len(fetch.calls) == 1


# AC-11
def test_search_past_the_limit_should_return_429_AC_11(client, use_searcher):
    # Arrange
    from app.rate_limit import CHURCH_SEARCH_LIMIT

    assert CHURCH_SEARCH_LIMIT == "30/minute"
    allowed = int(CHURCH_SEARCH_LIMIT.split("/")[0])
    headers = _token(client)
    use_searcher(fetch=_fetch_returning(_body(CHURCH_DOC)))
    for _ in range(allowed):
        assert _search(client, headers).status_code == 200

    # Act
    response = _search(client, headers)

    # Assert
    assert response.status_code == 429, response.text
