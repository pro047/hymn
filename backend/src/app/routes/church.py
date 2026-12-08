from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BeforeValidator

from app.deps import ChurchSearcher, get_church_searcher, get_signed_in_user
from app.models import User
from app.rate_limit import CHURCH_SEARCH_LIMIT, limiter
from app.schemas.church import ChurchCandidateOut, ChurchSearchResponse

router = APIRouter(prefix="/churches", tags=["churches"])


def _strip(value: object) -> object:
    return value.strip() if isinstance(value, str) else value


# Trimmed before the length bound, so "   " is rejected rather than sent to Kakao.
SearchQuery = Annotated[str, BeforeValidator(_strip), Query(min_length=1, max_length=100)]


@router.get("/search", response_model=ChurchSearchResponse)
@limiter.limit(CHURCH_SEARCH_LIMIT)
def search_churches(
    request: Request,
    query: SearchQuery,
    _user: User = Depends(get_signed_in_user),
    searcher: ChurchSearcher = Depends(get_church_searcher),
):
    """Relays a Kakao Local church search. Writes nothing.

    Always 200: when Kakao cannot be reached the answer is `available: false`,
    which the screen turns into "type the church in by hand". A 5xx here would
    block signup on a third party's outage.
    """
    result = searcher(query)
    return ChurchSearchResponse(
        available=result.available,
        results=[
            ChurchCandidateOut(place_id=c.place_id, place_url=c.place_url, name=c.name, address=c.address)
            for c in result.candidates
        ],
    )
