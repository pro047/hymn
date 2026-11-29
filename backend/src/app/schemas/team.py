from datetime import datetime

from pydantic import BaseModel, Field

from app.schemas.auth import JOIN_CODE_MAX_LENGTH, JoinCode


class TeamSummary(BaseModel):
    """One of the caller's teams. Carries no invite code on purpose: the list
    is read by members too, and the code is the leader's to hand out."""

    id: str
    name: str
    church_id: str
    church_name: str
    role: str  # "leader" | "member"


class TeamMember(BaseModel):
    """One account on a team. No email or phone on purpose: leaders see who is
    on the team, not how to reach them outside it."""

    user_id: str
    name: str
    role: str  # "leader" | "member"
    joined_at: datetime


class JoinTeamRequest(BaseModel):
    join_code: JoinCode = Field(..., min_length=1, max_length=JOIN_CODE_MAX_LENGTH)
