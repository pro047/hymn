"""Church search through Kakao Local (keyword search).

Pure parsing and filtering live apart from the one function that touches the
network, so tests drive everything with a fake `fetch` and nothing here opens a
socket on its own.
"""

import json
import logging
import urllib.request
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from urllib.parse import urlencode

logger = logging.getLogger(__name__)

KAKAO_KEYWORD_URL = "https://dapi.kakao.com/v2/local/search/keyword.json"
KAKAO_API_KEY_ENV = "KAKAO_REST_API_KEY"
KAKAO_TIMEOUT_SECONDS = 3.0
KAKAO_PAGE_SIZE = 15

# A place counts as a church only when every one of these appears as a whole
# step of its category path. Substring matching would let "교회카페" through.
CHURCH_CATEGORY_LEVELS = frozenset({"종교", "기독교", "교회"})


@dataclass(frozen=True)
class ChurchCandidate:
    place_id: str
    place_url: str
    name: str
    address: str


@dataclass(frozen=True)
class ChurchSearchResult:
    # False = "could not search", which is not the same as "found nothing".
    available: bool
    candidates: tuple[ChurchCandidate, ...]


# (url, headers, timeout) -> body. Failure is an exception.
KakaoFetch = Callable[[str, Mapping[str, str], float], bytes]

_UNAVAILABLE = ChurchSearchResult(available=False, candidates=())


def is_church_category(category_name: object) -> bool:
    if not isinstance(category_name, str):
        return False
    return CHURCH_CATEGORY_LEVELS <= set(category_name.split(" > "))


def _text(value: object) -> str | None:
    return value if isinstance(value, str) and value else None


def church_candidates(payload: object) -> list[ChurchCandidate]:
    """Church documents of a Kakao response, in Kakao's order.

    A document missing its id, URL or name is dropped rather than patched up:
    the id is what a team is later tied to, and a guessed one ties it to
    nothing.
    """
    documents = payload.get("documents") if isinstance(payload, dict) else None
    if not isinstance(documents, list):
        return []
    found: list[ChurchCandidate] = []
    for document in documents:
        if not isinstance(document, dict) or not is_church_category(document.get("category_name")):
            continue
        place_id = _text(document.get("id"))
        place_url = _text(document.get("place_url"))
        name = _text(document.get("place_name"))
        if place_id is None or place_url is None or name is None:
            continue
        address = _text(document.get("road_address_name")) or _text(document.get("address_name")) or ""
        found.append(ChurchCandidate(place_id=place_id, place_url=place_url, name=name, address=address))
    return found


def build_search_url(query: str) -> str:
    return f"{KAKAO_KEYWORD_URL}?{urlencode({'query': query, 'size': KAKAO_PAGE_SIZE, 'page': 1})}"


def search_churches(query: str, *, api_key: str | None, fetch: KakaoFetch) -> ChurchSearchResult:
    """Never raises: every way Kakao can fail reads as "unavailable".

    Only the exception's type and HTTP status are logged. Kakao echoes the
    submitted key back inside its error bodies, so the body is never read.
    """
    if not api_key:
        return _UNAVAILABLE
    try:
        body = fetch(build_search_url(query), {"Authorization": f"KakaoAK {api_key}"}, KAKAO_TIMEOUT_SECONDS)
        payload = json.loads(body)
        if not isinstance(payload, dict) or not isinstance(payload.get("documents"), list):
            raise ValueError("unexpected response shape")
    except Exception as exc:  # noqa: BLE001 -- any failure must degrade to manual entry
        logger.warning(
            "kakao local search unavailable: %s status=%s", type(exc).__name__, getattr(exc, "code", None)
        )
        return _UNAVAILABLE
    return ChurchSearchResult(available=True, candidates=tuple(church_candidates(payload)))


def urllib_fetch(url: str, headers: Mapping[str, str], timeout: float) -> bytes:
    """The only place this module touches the network."""
    request = urllib.request.Request(url, headers=dict(headers))  # noqa: S310 -- fixed https URL
    with urllib.request.urlopen(request, timeout=timeout) as response:  # noqa: S310
        return response.read()
