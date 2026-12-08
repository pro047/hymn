from pydantic import BaseModel


class ChurchCandidateOut(BaseModel):
    place_id: str
    place_url: str
    name: str
    address: str


class ChurchSearchResponse(BaseModel):
    # False means "search is not available right now", not "no match": the
    # screen switches to typing the church in by hand.
    available: bool
    results: list[ChurchCandidateOut]
