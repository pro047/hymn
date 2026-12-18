import os
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.db import get_session
from app.deps import Caller, get_current_caller, get_optional_caller, require_leader
from app.models import Score
from app.rate_limit import (
    SCORE_DELETE_SCOPE,
    SCORE_EDIT_CLEAR_SCOPE,
    SCORE_EDIT_SAVE_SCOPE,
    SCORE_EDITED_FILE_UPLOAD_SCOPE,
    SCORE_FILE_UPLOAD_SCOPE,
    SCORE_UPDATE_SCOPE,
    SONG_SCORE_UPLOAD_LIMIT,
    SONG_SCORE_WRITE_LIMIT,
    limiter,
)
from app.schemas.score import (
    ScoreEditRequest,
    ScoreEditResponse,
    ScoreEditUploadRequest,
    ScoreEditUploadResponse,
    ScoreFileUploadRequest,
    ScoreFileUploadResponse,
    ScoreResponse,
    ScoreUpdate,
)
from app.services.conti import list_filed_scores
from app.services.score_edit import clear_edit, save_edit
from app.services.song import (
    attach_usage,
    normalize_week_date,
    rename_usage,
    replace_usage_file,
)
from app.services.team import default_team_of
from app.utils.files import extension_from_input
from app.utils.s3 import object_url, presign_put, presign_score_download

router = APIRouter()

ANONYMOUS_SCORES_CHURCH_ENV = "ANONYMOUS_SCORES_CHURCH_ID"


def _reject_foreign_object_key(file_uri: str, team_id: str) -> None:
    """Refuses a storage key that is not this team's, or returns.

    file_uri is written straight through from the request body on PATCH, and
    presign_score_download signs anything under the scores/ prefix. Together
    those made the route a signing oracle: point a score's file_uri at another
    church's key and the server hands back a presigned GET for it. That
    survives scoping the read routes, because the URL is minted on demand from
    a key rather than read off a row the caller may see — so it is closed here,
    on the way in.

    Checked only when a key is supplied, and only on write. Rows already stored
    are left alone: the keys predating the s3 branch ("a.pdf", "local/x.pdf")
    do not match the prefix and already resolve to download_url=None, and
    rejecting them here would make a title-only edit fail on an old score.
    """
    if not is_church_object_key(file_uri, team_id):
        raise HTTPException(400, "잘못된 파일 경로입니다.")


def is_church_object_key(file_uri: str, owner_id: str) -> bool:
    """Whether a key has exactly the shape the server issues for this team:
    scores/{team_id}/{name}.

    Segments rather than a prefix: scores/{mine}/../{theirs}/x.png starts with
    this church's prefix too. Whether S3 would resolve that to the other
    church's object was never established, so the key is refused on its shape
    instead of on what the store might do with it.
    """
    parts = file_uri.split("/")
    if len(parts) != 3:
        return False
    root, owner, name = parts
    return root == "scores" and owner == owner_id and name not in ("", ".", "..")


def _own_score_or_404(session: Session, score_id: str, caller: Caller) -> Score:
    """A score of the caller's own team, or 404.

    404 rather than 403 for a score that exists in another church: 403 would
    confirm the id is real, which is one bit more than a caller outside that
    congregation should get. Same choice the library routes make.

    This is the church boundary only. Who inside the church may write is
    decided before the route body runs, by Depends(require_leader) on every
    route but the two reads.
    """
    score = session.get(Score, score_id)
    if score is None or score.team_id != caller.team_id:
        raise HTTPException(404, "악보를 찾을 수 없습니다.")
    return score


def _anonymous_church_id() -> str:
    """The church a caller with no Authorization header is shown.

    Read per request, and 503 when it is missing. The alternative to refusing
    is the answer this replaced, every church's list, and a deployment that
    dropped one line would hand that out without a sign that anything changed.
    """
    church_id = os.getenv(ANONYMOUS_SCORES_CHURCH_ENV, "").strip()
    if not church_id:
        raise HTTPException(503, "악보 목록을 불러올 수 없습니다.")
    return church_id


def score_response(score: Score) -> ScoreResponse:
    """One week's row as the clients see it, read from the row's own copy.

    A single builder so the three routes that answer with a score cannot
    disagree on which file wins: this week's edit first, as conti reads it.
    The app draws download_url and nothing else, so it is the only place an
    edit can reach it. file_uri stays the copy's own key: the web replaces the
    file through it.
    """
    return ScoreResponse(
        id=score.id,
        church_id=score.team.church_id,
        week_of=score.week_of,
        title=score.title,
        file_url=score.file_url,
        file_uri=score.file_uri,
        download_url=presign_score_download(score.edited_file_uri or score.file_uri),
        created_at=score.created_at,
        song_id=score.song_id,
    )


@router.get("/scores", response_model=list[ScoreResponse])
def list_scores(
    session: Session = Depends(get_session),
    caller: Caller | None = Depends(get_optional_caller),
):
    # A signed-in caller sees their own church. Without a token the answer is
    # one church's, named by the deployment: the tablets already in the field
    # send no header, have no login screen, and all belong to that church.
    if caller is not None:
        team_id = caller.team_id
    else:
        # The church's default team: the tablets predate teams, and one church
        # has exactly one such team.
        team = default_team_of(session, _anonymous_church_id())
        if team is None:
            return []
        team_id = team.id
    # The tablets draw every row as an image, so a slot with no file stays off
    # their list; signed-in callers see it.
    scores = list_filed_scores(session, team_id=team_id, include_blank=caller is not None)
    return [score_response(s) for s in scores]


@router.get("/scores/{score_id}", response_model=ScoreResponse)
def get_score(
    score_id: str,
    session: Session = Depends(get_session),
    caller: Caller = Depends(get_current_caller),
):
    """One score of the caller's own team.

    Authenticated even though the list above is not, and the difference is not
    an oversight. list_scores filters on week_of IS NOT NULL, which keeps the
    legacy weekless library uploads out of the public answer. This route had no filter and no dependency, so it handed
    those to anyone who could name the id.

    No client ever called it: the Flutter app makes exactly one request, GET
    /scores (hymn_app/lib/data/scores_api.dart:12), and the web uses this path
    for PATCH and DELETE only. Closing it therefore breaks nothing. It is kept
    rather than deleted so the next reader copies a protected route.
    """
    return score_response(_own_score_or_404(session, score_id, caller))

@router.post("/scores/{score_id}/file", response_model=ScoreFileUploadResponse)
@limiter.shared_limit(SONG_SCORE_UPLOAD_LIMIT, scope=SCORE_FILE_UPLOAD_SCOPE)
def create_score_file_upload(
    request: Request,
    score_id: str,
    payload: ScoreFileUploadRequest,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    """A presigned PUT for replacing the file of a score that already exists.

    Mints a key and signs it, and touches no column. The client uploads to the
    URL and only then PATCHes file_uri, so an upload that fails leaves the score
    pointing at the file it already had rather than at an object that was never
    written. Doing it the other way round would show a broken image instead.

    The key is a fresh uuid rather than the score's current one. Overwriting in
    place would keep the old extension when the type changes, let any cache
    keyed on the unchanged URL keep serving the old image, and destroy the
    original before the new bytes are known to be good. The superseded object is
    left in the bucket: nothing references it, and presign_score_download signs only the
    key stored on the row.

    Two paths leave an object nothing points at, and neither is cleaned up here.
    A PATCH that fails after a successful upload orphans the new key, and a
    retry signs another one rather than reusing it. Both are bounded by how
    often a write fails and cost a few KB each; a sweep over keys absent from
    the scores table is the way to reclaim them if it ever matters.
    """
    score = _own_score_or_404(session, score_id, caller)
    ext = extension_from_input(payload.filename, payload.content_type)
    key = f"scores/{score.team_id}/{uuid4()}.{ext}"
    return {"upload_url": presign_put(key, payload.size, 900), "s3_key": key}


def _edit_state_of(score: Score) -> ScoreEditResponse:
    """This week's edit, and the sheet to lay it over.

    The source is the one the edit was drawn against, falling back to the
    song's own file for a week that has never been edited — and for every row
    that predates the column. Handing back the song's current file instead
    would replay saved markings onto a sheet they were never placed on, as
    soon as any other week replaced it: the conti keeps drawing the flattened
    picture correctly, so nothing looks wrong until this screen opens.

    Signed on every read rather than stored: a presigned URL expires, and one
    written into a row outlives its own credential.
    """
    return ScoreEditResponse(
        edited_file_uri=score.edited_file_uri,
        edit_doc=score.edit_doc,
        source_image_url=presign_score_download(score.edit_source_uri or score.file_uri),
    )


@router.get("/scores/{score_id}/edit", response_model=ScoreEditResponse)
def get_score_edit(
    score_id: str,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    """What the editor needs to open this week's sheet.

    Leader-only like the save it leads to: this is the read the edit screen
    opens with, and a member who could load it only to be refused on save
    would have drawn for nothing.

    source_image_url is the song's file, not the edited one. The document is
    replayed over it, so the edited sheet would put every earlier marking on
    the canvas twice — once painted into the background, once as the object
    that painted it.
    """
    score = _own_score_or_404(session, score_id, caller)
    return _edit_state_of(score)


@router.post("/scores/{score_id}/edited-file", response_model=ScoreEditUploadResponse)
@limiter.shared_limit(SONG_SCORE_UPLOAD_LIMIT, scope=SCORE_EDITED_FILE_UPLOAD_SCOPE)
def create_score_edit_upload(
    request: Request,
    score_id: str,
    payload: ScoreEditUploadRequest,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    """A presigned PUT for the flattened sheet the editor is about to produce.

    The same three-step shape as replacing a score's file (sign, upload, then
    write the key): an upload that fails leaves the week showing the sheet it
    already had.

    The key is minted here rather than accepted from the request, which is what
    keeps this from becoming a signing oracle — the caller never gets to name
    an object. PUT /scores/{id}/edit checks the key it is handed anyway, since
    that route cannot tell a key this one minted from one the caller invented.

    Always .png: the editor flattens a canvas, and a canvas has transparent
    pixels wherever nothing was drawn. JPEG would fill those with black.
    """
    score = _own_score_or_404(session, score_id, caller)
    key = f"scores/{score.team_id}/{uuid4()}.png"
    return {"upload_url": presign_put(key, payload.size, 900), "s3_key": key}


@router.put("/scores/{score_id}/edit", response_model=ScoreEditResponse)
@limiter.shared_limit(SONG_SCORE_WRITE_LIMIT, scope=SCORE_EDIT_SAVE_SCOPE)
def save_score_edit(
    request: Request,
    score_id: str,
    payload: ScoreEditRequest,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    """Records a finished edit against this one week.

    PUT, not PATCH: the request carries the whole edit, and applying half of
    one is not a thing the editor can ask for.

    The key goes through the same gate every other written key does. Without
    it, a caller could name another church's object here and have the server
    hand back signed GETs for it through conti — the read side signs anything
    under scores/, for reasons documented in build_week_conti_pdf.
    """
    score = _own_score_or_404(session, score_id, caller)
    if score.file_url is None and score.file_uri is None:
        raise HTTPException(status_code=409, detail="악보가 없는 곡은 편집할 수 없습니다.")
    _reject_foreign_object_key(payload.edited_file_uri, score.team_id)
    save_edit(
        score,
        edited_file_uri=payload.edited_file_uri,
        edit_doc=payload.edit_doc,
        # This week's file as it stands now, which is the sheet the editor was
        # handed when it opened. Reading it here rather than trusting the
        # request keeps the record honest with no second source to reconcile.
        source_file_uri=score.file_uri,
    )
    session.commit()
    session.refresh(score)
    return _edit_state_of(score)


@router.delete("/scores/{score_id}/edit", response_model=ScoreEditResponse)
@limiter.shared_limit(SONG_SCORE_WRITE_LIMIT, scope=SCORE_EDIT_CLEAR_SCOPE)
def delete_score_edit(
    request: Request,
    score_id: str,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    """Takes this week back to the song's own sheet.

    The only way back to unedited: saving an empty canvas would still flatten
    to a picture, and the week would go on showing that copy rather than the
    song's file as it changes.

    200 with the cleared state rather than 204, and clearing an unedited score
    is not an error — the screen wants the same body either way, and a leader
    pressing "원본으로" twice has not done anything wrong.
    """
    score = _own_score_or_404(session, score_id, caller)
    clear_edit(score)
    session.commit()
    session.refresh(score)
    return _edit_state_of(score)


@router.patch("/scores/{score_id}", response_model=ScoreResponse)
@limiter.shared_limit(SONG_SCORE_WRITE_LIMIT, scope=SCORE_UPDATE_SCOPE)
def update_score(
    request: Request,
    score_id: str,
    payload: ScoreUpdate,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    score = _own_score_or_404(session, score_id, caller)

    # Every check runs before any assignment, so a 400 never leaves a
    # half-edited row visible to whatever shares this session. The song row is
    # never written here: this route edits one week's copy, and the library
    # has its own PATCH.
    if payload.file_uri is not None:
        _reject_foreign_object_key(payload.file_uri, score.team_id)
    if payload.title is not None:
        rename_usage(score, payload.title)
    if payload.week_of is not None:
        normalized_week_of = normalize_week_date(payload.week_of)
        if normalized_week_of != score.week_of:
            attach_usage(session, score, normalized_week_of)
    if payload.file_uri is not None:
        # object_url, not the key itself — the column holds a URL everywhere
        # else (the library upload does the same) and every client
        # reads it as `download_url ?? file_url`.
        replace_usage_file(
            score, file_url=object_url(payload.file_uri), file_uri=payload.file_uri
        )

    session.commit()
    session.refresh(score)
    return score_response(score)

@router.delete('/scores/{score_id}', status_code=204)
@limiter.shared_limit(SONG_SCORE_WRITE_LIMIT, scope=SCORE_DELETE_SCOPE)
def delete_score(
    request: Request,
    score_id: str,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    score = _own_score_or_404(session, score_id, caller)
    session.delete(score)
    session.commit()
    return
