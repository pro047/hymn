from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.db import get_session
from app.deps import LEADER_ONLY_MESSAGE, Caller, get_signed_in_user, require_leader
from app.models import Team, User
from app.rate_limit import (
    CREATE_TEAM_LIMIT,
    JOIN_TEAM_LIMIT,
    LEADER_HANDOVER_LIMIT,
    ROTATE_JOIN_CODE_LIMIT,
    limiter,
)
from app.routes.auth import INVALID_JOIN_CODE_MESSAGE
from app.schemas.auth import JoinCodeResponse
from app.schemas.team import (
    CreateTeamRequest,
    JoinTeamRequest,
    LeaderHandoverRequest,
    MyTeamSummary,
    TeamMember,
    TeamSummary,
)
from app.services.conti import next_conti_dates
from app.services.song import today_in_timezone
from app.services.team import (
    AlreadyMemberError,
    CannotHandOverToSelfError,
    ChurchNotFoundError,
    HandoverTargetAlreadyLeaderError,
    HandoverTargetNotFoundError,
    HandoverTeamGoneError,
    InvalidJoinCodeError,
    NotTeamLeaderError,
    create_team,
    hand_over_leadership,
    join_team_by_code,
    my_teams,
    rotate_team_join_code,
    team_church_label,
    team_members,
)

# Rendered straight to the user, like the other routers' messages.
ALREADY_MEMBER_MESSAGE = "이미 속한 팀입니다."
TEAM_MISSING_MESSAGE = "팀을 찾을 수 없습니다."
CHURCH_NOT_FOUND_MESSAGE = "교회를 찾을 수 없습니다."
SELF_HANDOVER_MESSAGE = "자기 자신에게는 인도자를 넘길 수 없습니다."
HANDOVER_TARGET_MISSING_MESSAGE = "팀원을 찾을 수 없습니다."
HANDOVER_TARGET_ALREADY_LEADER_MESSAGE = "이미 인도자인 팀원입니다."

# The account's own teams and joining one: about the person, not about any one
# team, so nothing here asks which team the request is for.
router = APIRouter(prefix="/teams", tags=["teams"])

# Mounted by main.py under /teams/{team_id}, so require_leader reads the team
# from the path like every other team route.
team_router = APIRouter(tags=["teams"])


@router.get("", response_model=list[MyTeamSummary])
def list_my_teams(
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    rows = my_teams(session, user_id=user.id)
    next_dates = next_conti_dates(
        session,
        today_by_team={team.id: today_in_timezone(church.timezone) for _, team, church in rows},
    )
    return [
        MyTeamSummary(
            id=team.id,
            name=team.name,
            church_id=church.id,
            church_name=team_church_label(team, church),
            role=membership.role,
            next_conti_date=next_dates.get(team.id),
        )
        for membership, team, church in rows
    ]


@router.post("/join", response_model=TeamSummary, status_code=201)
@limiter.limit(JOIN_TEAM_LIMIT)
def join_team(
    request: Request,
    payload: JoinTeamRequest,
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """Adds the caller to the team that owns the code, as a member."""
    try:
        membership, team, church = join_team_by_code(session, user=user, join_code=payload.join_code)
    except InvalidJoinCodeError:
        raise HTTPException(status_code=403, detail=INVALID_JOIN_CODE_MESSAGE) from None
    except AlreadyMemberError as exc:
        # detail stays a plain string, which clients render as is; the id sits beside it.
        return JSONResponse(
            status_code=409,
            content={"detail": ALREADY_MEMBER_MESSAGE, "team_id": str(exc.team_id)},
        )
    # Read before the commit: commit() expires every loaded attribute.
    summary = TeamSummary(
        id=team.id,
        name=team.name,
        church_id=church.id,
        church_name=team_church_label(team, church),
        role=membership.role,
    )
    session.commit()
    return summary


@router.post("", response_model=TeamSummary, status_code=201)
@limiter.limit(CREATE_TEAM_LIMIT)
def create_my_team(
    request: Request,
    payload: CreateTeamRequest,
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """Makes a team with the caller as its leader, under the church they chose."""
    try:
        membership, team, church = create_team(
            session,
            user=user,
            choice=payload.church,
            church_name=payload.church_name,
            team_name=payload.team_name,
        )
    except ChurchNotFoundError:
        # Same answer for a church that does not exist and one the caller has
        # no team in, so the status says nothing about which ids are real.
        raise HTTPException(status_code=404, detail=CHURCH_NOT_FOUND_MESSAGE) from None
    # Column defaults mint the ids at flush, so flush before reading them.
    session.flush()
    summary = TeamSummary(
        id=team.id,
        name=team.name,
        church_id=church.id,
        church_name=team_church_label(team, church),
        role=membership.role,
    )
    session.commit()
    return summary


@team_router.get("/join-code", response_model=JoinCodeResponse)
def read_team_join_code(
    caller: Caller = Depends(require_leader),
    session: Session = Depends(get_session),
):
    team = session.get(Team, caller.team_id)
    if team is None:
        raise HTTPException(status_code=404, detail=TEAM_MISSING_MESSAGE)
    return JoinCodeResponse(code=team.join_code)


@team_router.get("/members", response_model=list[TeamMember])
def list_team_members(
    caller: Caller = Depends(require_leader),
    session: Session = Depends(get_session),
):
    return [
        TeamMember(
            user_id=user.id,
            name=user.name,
            role=membership.role,
            joined_at=membership.created_at,
        )
        for membership, user in team_members(session, team_id=caller.team_id)
    ]


@team_router.post("/join-code", response_model=JoinCodeResponse)
@limiter.limit(ROTATE_JOIN_CODE_LIMIT)
def rotate_join_code_of_team(
    request: Request,
    caller: Caller = Depends(require_leader),
    session: Session = Depends(get_session),
):
    """Replaces the team's invite code; the old one stops working at once."""
    team = session.get(Team, caller.team_id)
    if team is None:
        raise HTTPException(status_code=404, detail=TEAM_MISSING_MESSAGE)
    code = rotate_team_join_code(session, team)
    session.commit()
    return JoinCodeResponse(code=code)


@team_router.post("/leader-handover", status_code=204)
@limiter.limit(LEADER_HANDOVER_LIMIT)
def hand_over_team_leader(
    request: Request,
    payload: LeaderHandoverRequest,
    caller: Caller = Depends(require_leader),
    session: Session = Depends(get_session),
):
    """Makes a member the team's leader; the caller becomes a member."""
    # No rollback on refusal: nothing was written, and closing the session
    # releases the team row's lock.
    try:
        hand_over_leadership(
            session,
            team_id=caller.team_id,
            from_user_id=caller.user.id,
            to_user_id=payload.user_id,
        )
    except CannotHandOverToSelfError:
        raise HTTPException(status_code=422, detail=SELF_HANDOVER_MESSAGE) from None
    except NotTeamLeaderError:
        raise HTTPException(status_code=403, detail=LEADER_ONLY_MESSAGE) from None
    except HandoverTargetNotFoundError:
        raise HTTPException(status_code=404, detail=HANDOVER_TARGET_MISSING_MESSAGE) from None
    except HandoverTargetAlreadyLeaderError:
        raise HTTPException(
            status_code=409, detail=HANDOVER_TARGET_ALREADY_LEADER_MESSAGE
        ) from None
    except HandoverTeamGoneError:
        raise HTTPException(status_code=404, detail=TEAM_MISSING_MESSAGE) from None
    session.commit()
    return Response(status_code=204)
