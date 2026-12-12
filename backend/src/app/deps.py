"""Request dependencies shared by the routers.

get_current_user used to live in routes/saved_score.py, which meant any other
router wanting it had to import from a sibling router. It is the same check for
every protected route, so it belongs beside the session dependency instead.
"""

import os
from collections.abc import Callable
from dataclasses import dataclass

from fastapi import Depends, Header, HTTPException, Request
from jose import JWTError
from sqlalchemy.orm import Session

from app.db import get_session
from app.models import User
from app.request_log import set_request_church_id
from app.services import kakao_local
from app.services.auth import decode_token, parse_bearer_token
from app.services.team import (
    TEAM_CHOICE_REQUIRED_MESSAGE,
    TeamChoiceRequiredError,
    membership_in,
    sole_membership,
)
from app.utils.s3 import get_object_bytes, object_exists

# Rendered straight to the user by the client, like the auth router's messages.
# One wording for every way a token can fail: the caller can only sign in again
# either way, and splitting them apart tells an attacker which guess got closer.
SESSION_EXPIRED_MESSAGE = "로그인이 만료되었습니다. 다시 로그인해 주세요."
# One wording for a team that does not exist and one the caller is not in, so
# the answer says nothing about which ids are real.
TEAM_NOT_FOUND_MESSAGE = "팀을 찾을 수 없습니다."


@dataclass(frozen=True)
class Caller:
    """Who is asking, and the team every data query is scoped to.

    The team comes from the membership row, not from the token: a token's
    claim is only checked for presence, so moving an account between teams
    takes effect on the next request.
    """

    user: User
    team_id: str
    church_id: str
    role: str  # "leader" | "member"


def get_signed_in_user(
    authorization: str | None = Header(default=None, alias="Authorization"),
    session: Session = Depends(get_session),
) -> User:
    """The account behind a valid access token, or 401. No team is looked up.

    For routes that are about the person and not a team (their password, their
    team list), so an account in several teams is not asked to pick one.
    """
    try:
        token = parse_bearer_token(authorization)
        claims = decode_token(token)
    except JWTError:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE) from None

    if claims.get("type") != "access":
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)

    user_id = claims.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)

    user = session.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)

    # The token is only good for the version it was minted under. A password
    # change or a detected replay bumps user.token_version, which retires every
    # access token issued before it — the one thing that can end a stateless JWT
    # ahead of its exp. Missing tv reads as 0, so tokens predating the column
    # keep working until they expire on their own rather than all 401-ing at
    # deploy.
    if claims.get("tv", 0) != user.token_version:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)

    # Tokens minted before teams existed carry no team_id; refusing them is what
    # sends a pre-deploy session back through login once.
    if "team_id" not in claims:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)
    return user


def get_current_caller(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    session: Session = Depends(get_session),
) -> Caller:
    """The signed-in caller with the team this request is about. Attach with Depends().

    The one place a request's team is decided, so no data route can pick its
    own rule and forget the others. A team in the path wins: the caller must
    hold a membership there (404 otherwise) and the role is that row's. With no
    team in the path the account must have exactly one membership; two or more
    is a 409, because answering from "some" team would be another team's data
    delivered as a 200.
    """
    user = get_signed_in_user(authorization=authorization, session=session)

    path_team_id = request.path_params.get("team_id")
    if path_team_id is not None:
        membership = membership_in(session, user_id=user.id, team_id=path_team_id)
        if membership is None:
            raise HTTPException(status_code=404, detail=TEAM_NOT_FOUND_MESSAGE)
    else:
        try:
            membership = sole_membership(user)
        except TeamChoiceRequiredError:
            raise HTTPException(status_code=409, detail=TEAM_CHOICE_REQUIRED_MESSAGE) from None
        if membership is None:
            raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)
    set_request_church_id(membership.team.church_id)
    return Caller(
        user=user,
        team_id=membership.team_id,
        church_id=membership.team.church_id,
        role=membership.role,
    )


def get_current_user(caller: Caller = Depends(get_current_caller)) -> User:
    """The signed-in user, or 401 (same checks as get_current_caller)."""
    return caller.user


# One wording for every leader-only route, for the same reason as above: the
# client shows it as is, and a member has the same next step whichever screen
# they were refused on.
LEADER_ONLY_MESSAGE = "인도자만 할 수 있는 작업입니다."


def require_leader(caller: Caller = Depends(get_current_caller)) -> Caller:
    """The signed-in caller if they lead their team, or 403.

    A member account exists so that a person belongs to a church and can open
    its scores; uploading, placing, editing and arranging are the leader's.
    Checked before the route looks anything up, so a member gets the same 403
    whether or not the id in the path names something — the refusal says
    nothing about what exists.
    """
    if caller.role != "leader":
        raise HTTPException(status_code=403, detail=LEADER_ONLY_MESSAGE)
    return caller


def get_optional_caller(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    session: Session = Depends(get_session),
) -> Caller | None:
    """None when no Authorization header was sent; otherwise get_current_caller.

    For the one route that still answers anonymous callers (GET /scores, which
    the tablets call without a login). The split is on the header's presence,
    not its validity: a header that is there but stale gets the same 401 as on
    any protected route. Falling back to anonymous instead would show a leader
    with an expired token the tablets' church in place of their own without a
    word, and the web client would never see the 401 that makes it refresh.

    Anonymous only on the unprefixed path: the same handler is mounted under
    /teams/{team_id}, and a team's list must never fall back to the tablets'.
    """
    if authorization is None:
        if "team_id" in request.path_params:
            raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)
        return None
    return get_current_caller(request=request, authorization=authorization, session=session)


ObjectReader = Callable[[str], bytes]


def get_object_reader() -> ObjectReader:
    """How this request reads an S3 object's bytes.

    Production resolves to app.utils.s3.get_object_bytes; a test overrides it
    with app.dependency_overrides[get_object_reader], the same seam
    get_session already uses, so no test ever opens a real S3 connection.
    """
    return get_object_bytes


ObjectProbe = Callable[[str], bool]


def get_object_probe() -> ObjectProbe:
    """How this request asks whether an S3 object exists.

    Production resolves to app.utils.s3.object_exists; tests override it the
    same way as get_object_reader.
    """
    return object_exists


ChurchSearcher = Callable[[str], kakao_local.ChurchSearchResult]


def get_church_searcher() -> ChurchSearcher:
    """How this request searches for churches.

    The key is read per request, and urllib_fetch is looked up on the module
    when it is called, so a test can unset the key or swap the fetch without
    reloading anything. Overridable through app.dependency_overrides.
    """

    def search(query: str) -> kakao_local.ChurchSearchResult:
        return kakao_local.search_churches(
            query,
            api_key=os.environ.get(kakao_local.KAKAO_API_KEY_ENV),
            fetch=kakao_local.urllib_fetch,
        )

    return search
