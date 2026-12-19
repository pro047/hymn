from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session

from app.db import get_session
from app.deps import Caller, get_signed_in_user, require_leader
from app.models import User
from app.rate_limit import (
    CONTI_POST_CREATE_LIMIT,
    CONTI_POST_REPORT_LIMIT,
    CONTI_POST_REPORT_SCOPE,
    limiter,
)
from app.schemas.board import (
    ContiPostListResponse,
    ContiPostResponse,
    ContiPostSeason,
    CreateContiPostRequest,
    ImportContiPostRequest,
    ImportContiPostResponse,
    ImportPlanResponse,
    MyContiPostListResponse,
    ReportContiPostRequest,
)
from app.schemas.conti import WeekOfPath
from app.services.board import (
    AlreadyReportedError,
    NicknameRequiredError,
    OwnPostReportError,
    PostNotFoundError,
    conti_post_response,
    create_conti_post,
    get_conti_post,
    has_reported,
    list_conti_posts,
    list_my_conti_posts,
    remove_conti_post,
    report_conti_post,
)
from app.services.conti import ContiEmpty
from app.services.conti_import import (
    ImportOrderMismatch,
    ImportSlot,
    build_import_plan,
    import_conti_post,
)
from app.services.song import normalize_week_date

# Rendered straight to the user, like the other routers' messages.
CONTI_EMPTY_MESSAGE = "그 주차에 등록된 곡이 없습니다."
NICKNAME_REQUIRED_MESSAGE = "게시판에 글을 올리려면 먼저 닉네임을 정해 주세요."
POST_NOT_FOUND_MESSAGE = "게시글을 찾을 수 없습니다."
IMPORT_ORDER_MISMATCH_MESSAGE = "그 사이 주차가 바뀌었습니다. 다시 열어 주세요."
OWN_POST_REPORT_MESSAGE = "내 글은 신고할 수 없습니다."
ALREADY_REPORTED_MESSAGE = "이미 신고한 글입니다."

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
    return conti_post_response(post, viewer_id=caller.user.id, reported_by_me=False)


@team_board_router.get(
    "/conti-posts/{post_id}/import-plan/{week_of}", response_model=ImportPlanResponse
)
def read_import_plan(
    post_id: str,
    week_of: WeekOfPath,
    caller: Caller = Depends(require_leader),
    session: Session = Depends(get_session),
):
    """What importing would do to this week. A past week is readable; only the
    write refuses it."""
    post = get_conti_post(session, post_id)
    if post is None:
        raise HTTPException(status_code=404, detail=POST_NOT_FOUND_MESSAGE)
    week_of = normalize_week_date(week_of)
    entries, planned = build_import_plan(
        session, team_id=caller.team_id, post=post, week_of=week_of
    )
    return ImportPlanResponse(
        week_of=week_of,
        existing=[
            {"score_id": e.score_id, "title": e.title, "is_blank": e.is_blank} for e in entries
        ],
        songs=[{"order_no": p.order_no, "title": p.title, "status": p.status} for p in planned],
    )


@team_board_router.post("/conti-posts/{post_id}/import", response_model=ImportContiPostResponse)
@limiter.limit(CONTI_POST_CREATE_LIMIT)
def import_post(
    request: Request,
    post_id: str,
    payload: ImportContiPostRequest,
    caller: Caller = Depends(require_leader),
    session: Session = Depends(get_session),
):
    """Copies the post's song list into one of this team's weeks."""
    post = get_conti_post(session, post_id)
    if post is None:
        raise HTTPException(status_code=404, detail=POST_NOT_FOUND_MESSAGE)
    week_of = normalize_week_date(payload.week_of)
    order = (
        None
        if payload.order is None
        else [ImportSlot(score_id=s.score_id, post_order_no=s.post_order_no) for s in payload.order]
    )
    try:
        result = import_conti_post(
            session,
            team_id=caller.team_id,
            uploader_id=caller.user.id,
            post=post,
            week_of=week_of,
            order=order,
        )
    except ImportOrderMismatch:
        session.rollback()
        raise HTTPException(status_code=409, detail=IMPORT_ORDER_MISMATCH_MESSAGE) from None
    session.commit()
    return ImportContiPostResponse(
        week_of=week_of,
        imported=result.imported,
        skipped=result.skipped,
        blank=result.blank,
    )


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


# Must stay above /{post_id}, which would otherwise take "mine" for an id.
@board_router.get("/mine", response_model=MyContiPostListResponse)
def list_my_posts(
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """The caller's own posts. Any signed-in account, with or without a team."""
    return list_my_conti_posts(session, author_id=user.id)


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
    return conti_post_response(
        post,
        viewer_id=user.id,
        reported_by_me=has_reported(session, post_id=post.id, user_id=user.id),
    )


@board_router.post("/{post_id}/reports", status_code=204)
@limiter.shared_limit(CONTI_POST_REPORT_LIMIT, scope=CONTI_POST_REPORT_SCOPE)
def report_post(
    request: Request,
    post_id: str,
    payload: ReportContiPostRequest,
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """Open to every signed-in account. Answers nothing about what the report did."""
    try:
        report_conti_post(session, reporter=user, post_id=post_id, reason=payload.reason)
    except PostNotFoundError:
        raise HTTPException(status_code=404, detail=POST_NOT_FOUND_MESSAGE) from None
    except OwnPostReportError:
        raise HTTPException(status_code=409, detail=OWN_POST_REPORT_MESSAGE) from None
    except AlreadyReportedError:
        raise HTTPException(status_code=409, detail=ALREADY_REPORTED_MESSAGE) from None
    session.commit()
    return Response(status_code=204)


@board_router.delete("/{post_id}", status_code=204)
def remove_post(
    post_id: str,
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """The author takes down their own post. Anything else is 404."""
    try:
        remove_conti_post(session, author=user, post_id=post_id)
    except PostNotFoundError:
        raise HTTPException(status_code=404, detail=POST_NOT_FOUND_MESSAGE) from None
    session.commit()
    return Response(status_code=204)
