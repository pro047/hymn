import json
from datetime import date, datetime, timedelta
from typing import Annotated, Any

from pydantic import AfterValidator, BaseModel, Field, field_validator, model_validator

from app.utils.files import extension_from_input
from app.utils.s3 import validate_upload_size

# Raised through ValueError, so pydantic emits it as `Value error, <text>`.
# The client strips that prefix and shows the rest, so it must be Korean.
PAST_WEEK_MESSAGE = "지난 날짜에는 악보를 등록할 수 없습니다."


def current_week_start(today: date | None = None) -> date:
    """The Sunday that opens the week containing `today`.

    The earliest day a song may be filed on. Not today: on a Thursday the
    current week's own Sunday is already in the past by date, and rejecting it
    would block the week the caller is actually working on.
    """
    today = today or date.today()
    return today - timedelta(days=(today.weekday() + 1) % 7)


def reject_past_week(value: date | None) -> date | None:
    """Shared by placement and update; both write the same column."""
    if value is not None and value < current_week_start():
        raise ValueError(PAST_WEEK_MESSAGE)
    return value


class ScoreResponse(BaseModel):
    id: str
    church_id: str
    week_of: date | None = None
    title: str
    file_url: str | None = None
    file_uri: str | None = None
    download_url: str | None = None
    created_at: datetime
    # None only for schema compatibility; the route always fills it in.
    song_id: str | None = None

# Strict so `true`, "1000" and 1000.0 are refused rather than coerced: the
# number is signed into the URL as Content-Length and must be the real byte count.
UploadSize = Annotated[int, Field(strict=True), AfterValidator(validate_upload_size)]


class UploadFileRequest(BaseModel):
    """What every route that signs a sheet upload is told about the file."""

    filename: str
    content_type: str | None = None
    size: UploadSize

    # On the model, not on one field: the answer needs both, and an error with
    # no field in its loc reaches the screen without a field label in front.
    @model_validator(mode="after")
    def _reject_unsupported_type(self):
        extension_from_input(self.filename, self.content_type)
        return self


class ScoreFileUploadRequest(UploadFileRequest):
    # Required: this route has nothing to sign without one.
    filename: str = Field(..., min_length=1, max_length=1024)


class ScoreEditUploadRequest(BaseModel):
    size: UploadSize


class ScoreFileUploadResponse(BaseModel):
    upload_url: str
    s3_key: str


class ScoreUpdate(BaseModel):
    # Same caps as ScoreCreate: both write the same columns.
    title: str | None = Field(None, min_length=1, max_length=255)
    week_of: date | None = None
    file_uri: str | None = Field(None, max_length=1024)

    # Same rule on the way in through an edit: otherwise a score could be
    # created for a valid week and then moved into a past one.
    _reject_past_week = field_validator('week_of')(reject_past_week)


# The editor's document is stored opaquely, so nothing here can bound it by
# counting fields. It is bounded by its serialized size instead: freehand
# strokes are a point list, and a long session on a large sheet is tens of KB
# against production's 137 KB median *image*. 1 MB leaves that an order of
# magnitude of headroom while keeping a runaway document out of a row that
# every conti read touches. Refused at the schema, so an oversized body never
# reaches the transaction.
MAX_EDIT_DOC_BYTES = 1024 * 1024


class ScoreEditUploadResponse(BaseModel):
    upload_url: str
    s3_key: str


class ScoreEditRequest(BaseModel):
    """A finished edit: the flattened sheet, and the objects it was flattened
    from.

    Both are required together. Storing the picture without the document would
    leave a week showing markings that can never be moved or taken off again,
    which is the whole reason the document exists.
    """

    edited_file_uri: str = Field(..., min_length=1, max_length=1024)
    edit_doc: dict[str, Any]

    @field_validator("edit_doc")
    @classmethod
    def _reject_oversized_doc(cls, value: dict[str, Any]) -> dict[str, Any]:
        # separators= matches no whitespace, the same way the JSON reaches the
        # column: measuring the pretty-printed form would refuse documents that
        # fit.
        size = len(json.dumps(value, separators=(",", ":")).encode())
        if size > MAX_EDIT_DOC_BYTES:
            raise ValueError("편집 내용이 너무 큽니다.")
        return value


class ScoreEditResponse(BaseModel):
    """What the editor needs to open a sheet, and what it gets back on save.

    source_image_url is the *song's* file, signed fresh on every read. It is
    the canvas background, and edit_doc is replayed over it. Two consequences
    that are easy to get wrong:

    - Not the edited sheet. That one already has these objects painted into
      it, so using it as the background would draw every marking twice.
    - Not stored in edit_doc either. A presigned URL expires; a document
      holding one would reopen to a broken background once it did.
    """

    edited_file_uri: str | None = None
    edit_doc: dict[str, Any] | None = None
    source_image_url: str | None = None
