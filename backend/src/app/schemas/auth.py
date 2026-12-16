import re
import unicodedata
from datetime import datetime
from typing import Annotated, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    EmailStr,
    Field,
    field_validator,
    model_validator,
)

# SOURCE OF TRUTH for signup input rules.
# frontend/src/lib/validation/auth-schema.ts mirrors these; change both together.
PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 16
NAME_MAX_LENGTH = 255
# Matches the churches.join_code column, not the 8 the generator emits: the
# column is deliberately wider so the format can grow, and a request carrying an
# older or longer code should reach the comparison rather than be rejected here.
JOIN_CODE_MAX_LENGTH = 16

# Split out of the old single `.{8,16}` rule so length stays a Field constraint
# (which yields a typed 422 the client can word itself) and case does not.
_HAS_LOWER = re.compile(r"[a-z]")
_HAS_UPPER = re.compile(r"[A-Z]")

# C0 controls plus DEL. CR and LF are the ones that actually bite: the HTML value
# sanitization algorithm removes them from <input type="password">, so a password
# containing one can be registered through the API but never typed back in on the
# web form — an account that can never sign in again.
_HAS_CONTROL_CHAR = re.compile(r"[\x00-\x1f\x7f]")

# Raised through ValueError, so pydantic emits it as `Value error, <text>`.
# The client strips that prefix and shows the rest, so these must be Korean.
PASSWORD_CASE_MESSAGE = "영문 대문자와 소문자를 모두 포함해야 합니다."
PASSWORD_CONTROL_MESSAGE = "비밀번호에 줄바꿈이나 탭 같은 제어 문자를 넣을 수 없습니다."
PASSWORD_UNCHANGED_MESSAGE = "새 비밀번호가 현재 비밀번호와 같습니다."
AGREED_TERMS_MESSAGE = "약관 동의가 필요합니다."


def _strip(value: object) -> object:
    """Trims a str, passes anything else through for pydantic to reject."""
    return value.strip() if isinstance(value, str) else value


def validate_password_strength(value: str) -> str:
    """Every rule a password has to clear on its way in, in one place.

    Signup and a password change share it deliberately. Two gates for the same
    thing drift — password_confirm and church_is_registered both did — and the
    drift here would be silent: an account could set a password its own signup
    form would have refused.
    """
    if not _HAS_LOWER.search(value) or not _HAS_UPPER.search(value):
        raise ValueError(PASSWORD_CASE_MESSAGE)
    if _HAS_CONTROL_CHAR.search(value):
        raise ValueError(PASSWORD_CONTROL_MESSAGE)
    return value


def normalize_email(value: object) -> object:
    """Case- and whitespace-folds an address so lookups match what was stored."""
    return value.strip().lower() if isinstance(value, str) else value


def normalize_join_code(value: object) -> object:
    """Folds case and whitespace on an invite code before it is compared.

    The generated alphabet is lowercase by construction, so folding can never
    make two distinct codes collide. It is here because the code travels by
    hand: a phone keyboard capitalising the first letter, or a space picked up
    while copying, would otherwise read as the wrong code and cost a 403.
    """
    return value.strip().lower() if isinstance(value, str) else value


# BOM plus the zero-width set (ZWSP/ZWNJ/ZWJ/word joiner): characters that ride
# along invisibly when a name is copied out of a document or chat, and that
# str.strip() does not remove.
_INVISIBLE_CHARS = re.compile(r"[\ufeff\u200b-\u200d\u2060]")


def normalize_church_name(value: object) -> object:
    """Folds a church name to the one spelling lookups and storage share.

    The name feeds name_key and is shown back to the church, so spellings the
    eye cannot tell apart must not be stored apart: macOS copies Korean out of
    filenames in NFD, and a pasted name can carry a BOM. NFC + stripping the
    invisibles closes that; case is left alone because the name is also what
    the church sees displayed.
    """
    if not isinstance(value, str):
        return value
    return unicodedata.normalize("NFC", _INVISIBLE_CHARS.sub("", value)).strip()


# BeforeValidator runs ahead of the Field constraints (verified against pydantic
# 2.x), so min_length sees the trimmed value: "   " is rejected as
# string_too_short with ctx, which the client already words itself. Trimming
# afterwards instead would let it through and store an empty church name.
TrimmedStr = Annotated[str, BeforeValidator(_strip)]
NormalizedEmail = Annotated[EmailStr, BeforeValidator(normalize_email)]
JoinCode = Annotated[str, BeforeValidator(normalize_join_code)]
ChurchName = Annotated[str, BeforeValidator(normalize_church_name)]
# A password being *set*, as opposed to one being offered as proof of identity.
# Length stays a Field constraint and only the rest moves into the validator:
# pydantic reports a constraint as string_too_short/string_too_long with ctx,
# which the client reads to word its own message, while anything raised inside
# AfterValidator arrives as value_error carrying only the sentence above. Core
# validation runs first and skips the AfterValidator when it fails, so a short
# password is reported as short rather than as a case violation.
NewPassword = Annotated[
    str,
    Field(min_length=PASSWORD_MIN_LENGTH, max_length=PASSWORD_MAX_LENGTH),
    AfterValidator(validate_password_strength),
]
# A password being *checked*. Deliberately NOT PASSWORD_MAX_LENGTH and
# deliberately not strength-checked: rules on this side lock out accounts that
# predate the rule. The gate belongs on the way in, not on the way back.
CurrentPassword = Annotated[str, Field(min_length=PASSWORD_MIN_LENGTH, max_length=128)]

# Rule is the same in frontend/src/lib/validation/auth-schema.ts. NFC only, no
# strip: a trailing newline would otherwise pass here and fail the zod mirror.
NICKNAME_PATTERN = r"[가-힣A-Za-z0-9_]{2,12}"
NICKNAME_RULE_MESSAGE = "닉네임은 2~12자의 한글·영문·숫자·밑줄(_)만 쓸 수 있습니다."


def normalize_nickname(value: object) -> object:
    return unicodedata.normalize("NFC", value) if isinstance(value, str) else value


def validate_nickname(value: str) -> str:
    if re.fullmatch(NICKNAME_PATTERN, value) is None:
        raise ValueError(NICKNAME_RULE_MESSAGE)
    return value


Nickname = Annotated[str, BeforeValidator(normalize_nickname), AfterValidator(validate_nickname)]


class LoginRequest(BaseModel):
    email: NormalizedEmail
    password: CurrentPassword


class SignupRequest(BaseModel):
    # forbid: the old church / join_code / church_address / phone fields must
    # fail loudly, not be dropped, so a stale client learns it is stale.
    model_config = ConfigDict(extra="forbid")

    name: TrimmedStr = Field(..., min_length=1, max_length=NAME_MAX_LENGTH)
    email: NormalizedEmail
    password: NewPassword
    nickname: Nickname
    agreed_terms: bool = Field(..., description="User agreed to terms")

    @field_validator("agreed_terms")
    @classmethod
    def terms_must_be_agreed(cls, value: bool) -> bool:
        if not value:
            raise ValueError(AGREED_TERMS_MESSAGE)
        return value


class NicknameUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    nickname: Nickname


class NicknameResponse(BaseModel):
    nickname: str


class NicknameReadResponse(BaseModel):
    # None until the account sets one (accounts made before nicknames existed).
    nickname: str | None


class PasswordChangeRequest(BaseModel):
    current_password: CurrentPassword
    new_password: NewPassword

    @model_validator(mode="after")
    def new_password_must_differ(self) -> "PasswordChangeRequest":
        """Refuses a change that changes nothing.

        Cross-field, so it cannot be a field_validator. The cost is where the
        message lands: pydantic reports it against the model rather than a
        field, so the client shows it as a form-level alert instead of under
        the new-password box. The zod schema repeats the rule on the field so
        the usual case never reaches here.
        """
        if self.new_password == self.current_password:
            raise ValueError(PASSWORD_UNCHANGED_MESSAGE)
        return self


# Typed by the person, and compared as typed: no trimming on either side.
WITHDRAW_CONFIRM_PHRASE = "탈퇴"


class WithdrawRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    confirm: Literal["탈퇴"]  # anything else is a 422 before the route runs


class BlockingTeam(BaseModel):
    """A team that has to be sorted out before its account can be deleted."""

    id: str
    name: str
    church_name: str
    reason: Literal["leader_handover_required", "protected_team"]


class PasswordResetRequest(BaseModel):
    """Who to send a reset link to. Nothing else — not even a captcha field.

    The route answers 202 whether or not this address is registered, so any
    extra field here would be one more thing an unauthenticated caller could
    vary to tell the two cases apart.
    """

    email: NormalizedEmail


class PasswordResetConfirm(BaseModel):
    # 43 characters for the 32 bytes token_urlsafe emits today. Bounded loosely
    # on both sides: the point is to refuse a body that is obviously not a token
    # before it reaches a database lookup, not to pin the current format.
    token: str = Field(..., min_length=16, max_length=256)
    # The same NewPassword signup and /auth/password use. A separate rule here
    # would let a reset set a password the signup form would have refused, and
    # the drift would be invisible until someone was locked out by it.
    new_password: NewPassword


class EmailCheckResponse(BaseModel):
    available: bool


class JoinCodeResponse(BaseModel):
    code: str


class RefreshRequest(BaseModel):
    refresh_token: str = Field(..., min_length=20, max_length=512)


class LogoutRequest(BaseModel):
    refresh_token: str | None = None


class AuthUser(BaseModel):
    id: str
    # None for an account that has not made or joined a team yet.
    church_id: str | None
    team_id: str | None
    email: str
    name: str
    nickname: str | None
    role: str | None


class AuthChurch(BaseModel):
    id: str
    name: str
    # None for a member. The code lets anyone who holds it join the church, so
    # only the account that can rotate it is shown it — a member's browser
    # storage, or any log of their session response, is not a place for it.
    code: str | None


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class LoginResponse(BaseModel):
    tokens: TokenPair
    user: AuthUser
    church: AuthChurch | None


class SignupResponse(LoginResponse):
    pass


class RefreshResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int


class SessionResponse(BaseModel):
    user: AuthUser
    church: AuthChurch
    issued_at: datetime
