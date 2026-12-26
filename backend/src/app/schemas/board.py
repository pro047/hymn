from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.auth import TrimmedStr
from app.schemas.score import reject_past_week

# The keys of models.CONTI_POST_SEASONS, spelled out so pydantic can refuse the rest.
ContiPostSeason = Literal["easter", "wheat_harvest", "thanksgiving", "christmas"]
# models.CONTI_POST_REPORT_REASONS, spelled out for the same reason.
ContiPostReportReason = Literal["ad", "abuse", "personal_info", "other"]
# The width of conti_posts.title.
CONTI_POST_TITLE_MAX_LENGTH = 100
# How many song titles a list row previews.
LIST_FIRST_SONGS = 3


class CreateContiPostRequest(BaseModel):
    # forbid: the song list is read from the team's own week, so a client that
    # sends one must be told it was not used.
    model_config = ConfigDict(extra="forbid")

    title: TrimmedStr = Field(..., min_length=1, max_length=CONTI_POST_TITLE_MAX_LENGTH)
    # The date readers see; week_of names the conti copied. They may differ.
    worship_date: date
    season: ContiPostSeason | None = None
    week_of: date


class ReportContiPostRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: ContiPostReportReason


class ContiPostSongItem(BaseModel):
    order_no: int
    title: str


class ContiPostResponse(BaseModel):
    """What any signed-in account may see. No church, team or file field may be
    added here: the board is read from outside the author's church."""

    id: str
    title: str
    worship_date: date
    season: ContiPostSeason | None
    # None once the author has withdrawn.
    author_nickname: str | None
    songs: list[ContiPostSongItem]
    created_at: datetime
    # False once the author has withdrawn.
    is_mine: bool
    # The viewer's own report only -- never a count, nor whether it hid anything.
    reported_by_me: bool


class ContiPostListItem(BaseModel):
    """One row of the board list. Same rule as ContiPostResponse: no church,
    team, file or author-id field."""

    id: str
    title: str
    worship_date: date
    season: ContiPostSeason | None
    author_nickname: str | None
    song_count: int
    first_song_titles: list[str]
    is_mine: bool
    created_at: datetime


class MyContiPostListResponse(BaseModel):
    """The caller's own posts, newest worship date first. Rows are board rows."""

    posts: list[ContiPostListItem]


class ContiPostSeasonCounts(BaseModel):
    all: int
    easter: int
    wheat_harvest: int
    thanksgiving: int
    christmas: int


class ContiPostListResponse(BaseModel):
    posts: list[ContiPostListItem]
    season_counts: ContiPostSeasonCounts
    months_with_posts: list[int]
    total: int
    years_with_posts: list[int]


class ImportSlotRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    score_id: str | None = None
    post_order_no: int | None = None

    @model_validator(mode="after")
    def _exactly_one(self) -> "ImportSlotRequest":
        if (self.score_id is None) == (self.post_order_no is None):
            raise ValueError("score_id 와 post_order_no 중 하나만 보내야 합니다.")
        return self


class ImportContiPostRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    week_of: date
    order: list[ImportSlotRequest] | None = None

    _reject_past_week = field_validator("week_of")(reject_past_week)


class ImportPlanExisting(BaseModel):
    score_id: str
    title: str
    is_blank: bool


class ImportPlanSong(BaseModel):
    order_no: int
    title: str
    status: Literal["library", "blank", "skip"]


class ImportPlanResponse(BaseModel):
    week_of: date
    existing: list[ImportPlanExisting]
    songs: list[ImportPlanSong]


class ImportContiPostResponse(BaseModel):
    week_of: date
    imported: int
    skipped: int
    blank: int
