import re
from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.auth import (
    JOIN_CODE_MAX_LENGTH,
    NAME_MAX_LENGTH,
    ChurchName,
    JoinCode,
    TrimmedStr,
)

_PLACE_ID = r"[0-9]{1,20}"
_PLACE_URL = re.compile(rf"https?://place\.map\.kakao\.com/({_PLACE_ID})")


class TeamSummary(BaseModel):
    """One of the caller's teams. Carries no invite code on purpose: the list
    is read by members too, and the code is the leader's to hand out."""

    id: str
    name: str
    church_id: str
    church_name: str
    role: str  # "leader" | "member"


class MyTeamSummary(TeamSummary):
    """A row of GET /teams: the team, and where its conti should open."""

    # The earliest day from today on (in the church's timezone) that has a
    # song; None when there is none.
    next_conti_date: date | None


class TeamMember(BaseModel):
    """One account on a team. No email or phone on purpose: leaders see who is
    on the team, not how to reach them outside it."""

    user_id: str
    name: str
    role: str  # "leader" | "member"
    joined_at: datetime


class JoinTeamRequest(BaseModel):
    join_code: JoinCode = Field(..., min_length=1, max_length=JOIN_CODE_MAX_LENGTH)


class LeaderHandoverRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    user_id: str = Field(..., min_length=1, max_length=36)


class KakaoChurchChoice(BaseModel):
    """A church picked from Kakao Local search. Only the place's id and URL are
    taken from the client — never its name or address (Kakao's terms)."""

    model_config = ConfigDict(extra="forbid")

    kind: Literal["kakao"]
    place_id: str = Field(..., pattern=rf"^{_PLACE_ID}$")
    place_url: str = Field(..., max_length=255)

    @model_validator(mode="after")
    def url_must_name_the_same_place(self) -> "KakaoChurchChoice":
        match = _PLACE_URL.fullmatch(self.place_url)
        if match is None or match.group(1) != self.place_id:
            raise ValueError("장소 주소가 장소 번호와 맞지 않습니다.")
        return self


class ManualChurchChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["manual"]
    address: TrimmedStr = Field(..., min_length=1, max_length=NAME_MAX_LENGTH)


class ExistingChurchChoice(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["existing"]
    church_id: str = Field(..., min_length=1, max_length=36)


ChurchChoice = Annotated[
    KakaoChurchChoice | ManualChurchChoice | ExistingChurchChoice,
    Field(discriminator="kind"),
]


class CreateTeamRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    church: ChurchChoice
    church_name: ChurchName = Field(..., min_length=1, max_length=NAME_MAX_LENGTH)
    team_name: TrimmedStr = Field(..., min_length=1, max_length=NAME_MAX_LENGTH)
