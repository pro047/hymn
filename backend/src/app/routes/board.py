from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.orm import Session

from app.db import get_session
from app.deps import Caller, get_signed_in_user, require_leader
from app.models import User
from app.rate_limit import CONTI_POST_CREATE_LIMIT, limiter
from app.schemas.board import (
    ContiPostListResponse,
    ContiPostResponse,
    ContiPostSeason,
    CreateContiPostRequest,
)
from app.services.board import (
    NicknameRequiredError,
    conti_post_response,
    create_conti_post,
    get_conti_post,
    list_conti_posts,
)
from app.services.conti import ContiEmpty

# Rendered straight to the user, like the other routers' messages.
CONTI_EMPTY_MESSAGE = "그 주차에 등록된 곡이 없습니다."
NICKNAME_REQUIRED_MESSAGE = "게시판에 글을 올리려면 먼저 닉네임을 정해 주세요."
POST_NOT_FOUND_MESSAGE = "게시글을 찾을 수 없습니다."

# Reading the board belongs to no team, so there is no team in the path.
board_router = APIRouter(prefix="/conti-posts", tags=["board"])

# Mounted by main.py under /teams/{team_id} only: the team whose week is copied
# is always named, and comes from the caller's membership there.
team_board_router = APIRouter(tags=["board"])


@team_board_router.post("/conti-posts", response_model=ContiPostResponse, status_code=201)
@limiter.limit(CONTI_POST_CREATE_LIMIT)
def create_post(
    request: Request,
    payload: CreateContiPostRequest,
    caller: Caller = Depends(require_leader),
    session: Session = Depends(get_session),
):
    """Shares one week of the team's conti to the board."""
    try:
        post = create_conti_post(
            session,
            author=caller.user,
            team_id=caller.team_id,
            title=payload.title,
            worship_date=payload.worship_date,
            season=payload.season,
            week_of=payload.week_of,
        )
    except NicknameRequiredError:
        raise HTTPException(status_code=409, detail=NICKNAME_REQUIRED_MESSAGE) from None
    except ContiEmpty:
        raise HTTPException(status_code=409, detail=CONTI_EMPTY_MESSAGE) from None
    session.commit()
    return conti_post_response(post)


@board_router.get("", response_model=ContiPostListResponse)
def list_posts(
    # 9998, not 9999: the query needs the first day of the year after.
    year: int = Query(..., ge=1, le=9998),
    month: int = Query(..., ge=1, le=12),
    season: ContiPostSeason | None = Query(default=None),
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """Open to every signed-in account, with or without a team."""
    return list_conti_posts(session, viewer_id=user.id, year=year, month=month, season=season)


@board_router.get("/{post_id}", response_model=ContiPostResponse)
def read_post(
    post_id: str,
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """Open to every signed-in account, with or without a team."""
    post = get_conti_post(session, post_id)
    if post is None:
        raise HTTPException(status_code=404, detail=POST_NOT_FOUND_MESSAGE)
    return conti_post_response(post)
