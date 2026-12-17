import os
from datetime import UTC, datetime

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request, Response
from jose import JWTError
from sqlalchemy.orm import Session

from app.db import get_session
from app.deps import Caller, get_current_caller, get_signed_in_user
from app.login_guard import ACCOUNT_LOCKED_MESSAGE
from app.models import Church, User
from app.rate_limit import (
    CHECK_EMAIL_LIMIT,
    LOGIN_LIMIT,
    LOGOUT_LIMIT,
    ME_LIMIT,
    NICKNAME_CHANGE_LIMIT,
    PASSWORD_CHANGE_LIMIT,
    PASSWORD_RESET_CONFIRM_LIMIT,
    PASSWORD_RESET_REQUEST_LIMIT,
    REFRESH_LIMIT,
    ROTATE_JOIN_CODE_LIMIT,
    SIGNUP_LIMIT,
    WITHDRAW_LIMIT,
    limiter,
)
from app.schemas.auth import (
    AuthChurch,
    AuthUser,
    BlockingTeam,
    EmailCheckResponse,
    JoinCodeResponse,
    LoginRequest,
    LoginResponse,
    LogoutRequest,
    NicknameReadResponse,
    NicknameResponse,
    NicknameUpdateRequest,
    NormalizedEmail,
    PasswordChangeRequest,
    PasswordResetConfirm,
    PasswordResetRequest,
    RefreshRequest,
    RefreshResponse,
    SessionResponse,
    SignupRequest,
    SignupResponse,
    TokenPair,
    WithdrawRequest,
)
from app.services.auth import (
    AccountLockedError,
    AuthResult,
    ChurchMissingError,
    EmailAlreadyRegisteredError,
    InvalidCredentialsError,
    InvalidPasswordResetTokenError,
    InvalidRefreshTokenError,
    NicknameTakenError,
    NotChurchLeaderError,
    authenticate,
    begin_password_reset,
    change_nickname,
    change_password,
    decode_token,
    parse_bearer_token,
    register_user,
    reset_password,
    revoke_refresh_token,
    rotate_join_code,
    rotate_refresh_token,
    visible_join_code,
)
from app.services.team import (
    TEAM_CHOICE_REQUIRED_MESSAGE,
    TeamChoiceRequiredError,
    sole_membership,
    team_church_label,
)
from app.services.withdraw import (
    AccountGoneError,
    WithdrawalBlockedError,
    protected_church_id_from_env,
    withdraw_account,
)
from app.utils.email import EmailSender, deliver_password_reset, get_email_sender

router = APIRouter(prefix="/auth", tags=["auth"])

# The reset endpoints live on their own router because main.py mounts them only
# when PASSWORD_RESET_ENABLED says to. Not registering beats a dependency that
# answers 404: an unmounted route is absent from /openapi.json too, so the
# feature is invisible rather than visibly switched off.
password_reset_router = APIRouter(prefix="/auth", tags=["auth"])

# Off unless the deployment says otherwise, and the default is the whole point.
# get_email_sender still returns the console sender, which writes the reset link
# — the entire credential — to the application log. In dev that log is how the
# round trip is completed; in production it is a copy of every reset link the
# app has ever minted, readable by anyone who can reach `docker logs` or the log
# pipeline, in exchange for a feature that delivers no mail to anybody. So the
# switch is opt-in and stays off until the SES adapter lands.
#
# Same spelling as S3_FORCE_PATH_STYLE in utils/s3.py: a bare truthiness test
# would read "false" as on.
PASSWORD_RESET_ENABLED = os.getenv("PASSWORD_RESET_ENABLED", "false").lower() in {
    "1",
    "true",
    "yes",
}

# Every `detail` here is rendered straight to the user: api-error.ts shows the
# string as-is for a non-422 body, so an English one reaches the screen in
# English. Wording is uniform on purpose — the credentials message must not
# say which half was wrong, and the session ones must not say which check
# rejected the token.
EMAIL_TAKEN_MESSAGE = "이미 사용 중인 이메일입니다."
NICKNAME_TAKEN_MESSAGE = "이미 사용 중인 닉네임입니다."
INVALID_CREDENTIALS_MESSAGE = "이메일 또는 비밀번호가 올바르지 않습니다."
SESSION_EXPIRED_MESSAGE = "로그인이 만료되었습니다. 다시 로그인해 주세요."
CHURCH_MISSING_MESSAGE = "계정에 연결된 교회를 찾을 수 없습니다. 관리자에게 문의해 주세요."
USER_MISSING_MESSAGE = "계정을 찾을 수 없습니다. 다시 로그인해 주세요."
# One wording for a missing code and a wrong one. Splitting them would tell a
# caller whether their guess was the right shape, and neither answer changes
# what they have to do about it.
INVALID_JOIN_CODE_MESSAGE = "초대 코드가 올바르지 않습니다. 교회 리더에게 확인해 주세요."
# Not INVALID_CREDENTIALS_MESSAGE: on this screen the caller is already signed
# in and is being asked about one field, so "이메일 또는" names something the
# form never showed them. Nothing leaks by being specific here — the account is
# already known — which is why /login cannot word itself this way.
INVALID_CURRENT_PASSWORD_MESSAGE = "현재 비밀번호가 올바르지 않습니다."
NOT_CHURCH_LEADER_MESSAGE = "교회 리더만 초대 코드를 관리할 수 있습니다."
# Expired, already used, never issued — one sentence for all three, and it names
# the only thing the caller can do about any of them.
INVALID_RESET_TOKEN_MESSAGE = "재설정 링크가 만료되었거나 이미 사용되었습니다. 다시 요청해 주세요."
WITHDRAWAL_BLOCKED_MESSAGE = "탈퇴하기 전에 정리해야 할 팀이 있습니다."


def _nickname_taken() -> HTTPException:
    """The 409 signup and the nickname route share."""
    # Same array shape a 422 uses, so the form puts it under the nickname box
    # through the loc it already reads.
    return HTTPException(
        status_code=409,
        detail=[
            {"type": "nickname_taken", "loc": ["body", "nickname"], "msg": NICKNAME_TAKEN_MESSAGE}
        ],
    )


def _auth_response(model: type[LoginResponse], result: AuthResult) -> LoginResponse:
    """Shapes the one payload /login and /signup both answer with."""
    return model(
        tokens=TokenPair(
            access_token=result.tokens.access_token,
            refresh_token=result.tokens.refresh_token,
            expires_in=result.tokens.expires_in,
        ),
        user=AuthUser(
            id=result.user_id,
            church_id=result.church_id,
            team_id=result.team_id,
            email=result.email,
            name=result.name,
            nickname=result.nickname,
            role=result.role,
        ),
        church=(
            AuthChurch(id=result.church_id, name=result.church_name, code=result.church_code)
            if result.church_id is not None and result.church_name is not None
            else None
        ),
    )


@router.get("/check-email", response_model=EmailCheckResponse)
@limiter.limit(CHECK_EMAIL_LIMIT)
def check_email(request: Request, email: NormalizedEmail, session: Session = Depends(get_session)):
    """Reports whether an address is free. Unauthenticated, hence the limit.

    `request` is unused by the body but required on every @limiter.limit route:
    slowapi inspects the signature while applying the decorator, so omitting it
    raises at import and the whole app — /health and the score routes included —
    fails to start.
    """
    exists = session.query(User.id).filter(User.email == email).first() is not None
    return EmailCheckResponse(available=not exists)


@router.post("/login", response_model=LoginResponse)
@limiter.limit(LOGIN_LIMIT)
def login(request: Request, payload: LoginRequest, session: Session = Depends(get_session)):
    try:
        result = authenticate(session, email=payload.email, password=payload.password)
    except AccountLockedError as exc:
        raise HTTPException(
            status_code=429,
            detail=ACCOUNT_LOCKED_MESSAGE,
            headers={"Retry-After": str(exc.retry_after_seconds)},
        ) from None
    except InvalidCredentialsError:
        raise HTTPException(status_code=401, detail=INVALID_CREDENTIALS_MESSAGE) from None
    except ChurchMissingError:
        raise HTTPException(status_code=404, detail=CHURCH_MISSING_MESSAGE) from None
    return _auth_response(LoginResponse, result)


@router.post("/signup", response_model=SignupResponse, status_code=201)
@limiter.limit(SIGNUP_LIMIT)
def signup(request: Request, payload: SignupRequest, session: Session = Depends(get_session)):
    try:
        result = register_user(session, payload)
    except EmailAlreadyRegisteredError:
        raise HTTPException(status_code=409, detail=EMAIL_TAKEN_MESSAGE) from None
    except NicknameTakenError:
        raise _nickname_taken() from None
    return _auth_response(SignupResponse, result)


@router.post("/church/join-code", response_model=JoinCodeResponse)
@limiter.limit(ROTATE_JOIN_CODE_LIMIT)
def rotate_church_join_code(
    request: Request,
    caller: Caller = Depends(get_current_caller),
    session: Session = Depends(get_session),
):
    """Replaces the caller's church invite code. Leader only.

    The old code stops working the moment this returns, so the caller is told
    what the new one is — they are the only account that can read it back
    later, and losing it here would mean rotating again to find out.
    """
    try:
        code = rotate_join_code(session, caller=caller)
    except NotChurchLeaderError:
        raise HTTPException(status_code=403, detail=NOT_CHURCH_LEADER_MESSAGE) from None
    except ChurchMissingError:
        raise HTTPException(status_code=404, detail=CHURCH_MISSING_MESSAGE) from None
    return JoinCodeResponse(code=code)


@router.post("/password", status_code=204)
@limiter.limit(PASSWORD_CHANGE_LIMIT)
def change_own_password(
    request: Request,
    payload: PasswordChangeRequest,
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """Changes the caller's password. Every session ends, this one included.

    Signed-in user, not caller: a password belongs to the person, so an account
    in several teams must not be answered with "pick a team".

    204 with no body: the caller's own tokens were revoked on the way through
    and the client sends them to /login, so there is nothing left to say. An
    earlier version answered with a replacement token pair; once the client
    stopped keeping it, it was only a live credential in a response body.
    """
    try:
        change_password(
            session,
            user=user,
            current_password=payload.current_password,
            new_password=payload.new_password,
        )
    except InvalidCredentialsError:
        # 403, not 401, and the difference is load-bearing on the client: the
        # web client reads a 401 as "this session is over" and answers it by
        # refreshing the token and retrying, then signs the user out when the
        # retry fails the same way. A typo in one field would log them out.
        # 403 is also the truer word — the caller is authenticated, and it is
        # this one request that is refused.
        raise HTTPException(status_code=403, detail=INVALID_CURRENT_PASSWORD_MESSAGE) from None


@router.get("/nickname", response_model=NicknameReadResponse)
def read_own_nickname(user: User = Depends(get_signed_in_user)) -> NicknameReadResponse:
    """The caller's nickname, or null. Apart from /me, which needs exactly one team."""
    return NicknameReadResponse(nickname=user.nickname)


@router.put("/nickname", response_model=NicknameResponse)
@limiter.limit(NICKNAME_CHANGE_LIMIT)
def set_own_nickname(
    request: Request,
    payload: NicknameUpdateRequest,
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """Sets or changes the caller's nickname. A person's, so no team is asked for."""
    try:
        nickname = change_nickname(session, user=user, nickname=payload.nickname)
    except NicknameTakenError:
        raise _nickname_taken() from None
    session.commit()
    return NicknameResponse(nickname=nickname)


@router.post("/withdraw", status_code=204)
@limiter.limit(WITHDRAW_LIMIT)
def withdraw(
    request: Request,
    payload: WithdrawRequest,
    user: User = Depends(get_signed_in_user),
    session: Session = Depends(get_session),
):
    """Deletes the caller's account.

    Signed-in user, not caller: an account with no team, or with several, can
    still leave. `payload` is unused by the body — validating it is the
    confirmation.

    A refusal is a 409 (a 401 would sign the web client out) and wrote nothing,
    so closing the session is enough to release the locks.
    """
    try:
        withdraw_account(
            session, user_id=user.id, protected_church_id=protected_church_id_from_env()
        )
    except AccountGoneError:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE) from None
    except WithdrawalBlockedError as exc:
        blocking_teams = [
            BlockingTeam(
                id=standing.team_id,
                name=standing.team_name,
                church_name=standing.church_label,
                reason=outcome.value,
            ).model_dump()
            for standing, outcome in exc.blocking
        ]
        raise HTTPException(
            status_code=409,
            detail={"message": WITHDRAWAL_BLOCKED_MESSAGE, "blocking_teams": blocking_teams},
        ) from None
    session.commit()


# response_class=Response so the 202 body is empty rather than the `null` that
# FastAPI would render for a route returning None. An empty body is part of the
# uniform answer: whatever is in it, both callers must get the same bytes, and
# nothing is the easiest same.
@password_reset_router.post("/password-reset/request", status_code=202, response_class=Response)
@limiter.limit(PASSWORD_RESET_REQUEST_LIMIT)
def request_password_reset(
    request: Request,
    payload: PasswordResetRequest,
    background_tasks: BackgroundTasks,
    session: Session = Depends(get_session),
    sender: EmailSender = Depends(get_email_sender),
):
    """Mails a reset link, and says the same thing whether or not it did.

    202 with an empty body for every address, registered or not. Anything else
    — a 404, a different message, a different shape — turns this into the
    unauthenticated address oracle that /auth/check-email is rate-limited to
    make expensive, except this one would need no rate limit to be useful.

    The send is a background task for the same reason: SMTP takes hundreds of
    milliseconds and only runs for an address that exists, so sending inline
    would leave the answer in the response time. It is the same defence the
    decoy password hash provides on /login, moved to where the work is.
    """
    grant = begin_password_reset(session, email=payload.email)
    if grant is not None:
        background_tasks.add_task(
            deliver_password_reset, sender, to=grant.email, token=grant.token
        )


@password_reset_router.post("/password-reset/confirm", status_code=204)
@limiter.limit(PASSWORD_RESET_CONFIRM_LIMIT)
def confirm_password_reset(
    request: Request,
    payload: PasswordResetConfirm,
    session: Session = Depends(get_session),
):
    """Sets the new password from a mailed link. Every session ends with it.

    204 and nothing back, deliberately: no token pair, not even the address the
    link belonged to. A reset is the recovery path for an account that may be in
    someone else's hands, so the caller re-authenticates with the password they
    just chose rather than being handed a live session by an unauthenticated
    request.

    401 rather than 403 for a bad link, unlike /auth/password: there is no
    session here for the web client to misread, and the caller genuinely has no
    valid credential — the link *was* the credential.
    """
    try:
        reset_password(session, token=payload.token, new_password=payload.new_password)
    except InvalidPasswordResetTokenError:
        raise HTTPException(status_code=401, detail=INVALID_RESET_TOKEN_MESSAGE) from None


@router.post("/refresh", response_model=RefreshResponse)
@limiter.limit(REFRESH_LIMIT)
def refresh(request: Request, payload: RefreshRequest, session: Session = Depends(get_session)):
    try:
        tokens = rotate_refresh_token(session, payload.refresh_token)
    except InvalidRefreshTokenError:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE) from None
    return RefreshResponse(
        access_token=tokens.access_token,
        refresh_token=tokens.refresh_token,
        expires_in=tokens.expires_in,
    )


@router.post("/logout", status_code=204)
@limiter.limit(LOGOUT_LIMIT)
def logout(request: Request, payload: LogoutRequest, session: Session = Depends(get_session)):
    revoke_refresh_token(session, payload.refresh_token)


@router.get("/me", response_model=SessionResponse)
@limiter.limit(ME_LIMIT)
def me(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    session: Session = Depends(get_session),
):
    try:
        token = parse_bearer_token(authorization)
        claims = decode_token(token)
    except JWTError:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE) from None

    if claims.get("type") != "access":
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)

    user_id = claims.get("sub")
    # The key, not its value: an account with no team yet carries team_id: null.
    if not user_id or "team_id" not in claims:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)

    user = session.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=404, detail=USER_MISSING_MESSAGE)

    # Same version gate as get_current_user: a token minted before the last
    # password change or replay revocation is spent, whatever its exp still says.
    if claims.get("tv", 0) != user.token_version:
        raise HTTPException(status_code=401, detail=SESSION_EXPIRED_MESSAGE)

    # The membership row's team and church, not the token's: every other route
    # scopes by the row, and answering with the claim here would name one team
    # while the data routes serve another.
    try:
        membership = sole_membership(user)
    except TeamChoiceRequiredError:
        # Which team's role and code to report is the caller's to say, and this
        # route has no way to be told yet.
        raise HTTPException(status_code=409, detail=TEAM_CHOICE_REQUIRED_MESSAGE) from None
    church = session.get(Church, membership.team.church_id) if membership is not None else None
    if membership is None or church is None:
        raise HTTPException(status_code=404, detail=CHURCH_MISSING_MESSAGE)

    return SessionResponse(
        user=AuthUser(
            id=user.id,
            church_id=church.id,
            team_id=membership.team_id,
            email=user.email,
            name=user.name,
            nickname=user.nickname,
            role=membership.role,
        ),
        church=AuthChurch(
            id=church.id,
            name=team_church_label(membership.team, church),
            code=visible_join_code(membership.role, membership.team),
        ),
        issued_at=datetime.fromtimestamp(int(claims.get("iat", 0)), tz=UTC),
    )
