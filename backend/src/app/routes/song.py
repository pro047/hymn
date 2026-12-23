"""The library: every song of the caller's team.

Uploading files a song and nothing else; a Sunday gets a song only by placing
one from here. The songs table already held one row per church and title with
its canonical file, so the library is that table rather than a list kept
beside it.
"""

import datetime as dt
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.db import get_session
from app.deps import Caller, ObjectProbe, get_object_probe, require_leader
from app.models import Song
from app.rate_limit import (
    SONG_DELETE_SCOPE,
    SONG_FILE_UPLOAD_SCOPE,
    SONG_PLACE_SCOPE,
    SONG_SCORE_UPLOAD_LIMIT,
    SONG_SCORE_WRITE_LIMIT,
    SONG_UPDATE_SCOPE,
    SONG_UPLOAD_SCOPE,
    limiter,
)
from app.routes.score import _reject_foreign_object_key
from app.schemas.score import ScoreFileUploadRequest, ScoreFileUploadResponse
from app.schemas.song import (
    SongLibraryItem,
    SongUpdate,
    SongUploadRequest,
    SongUploadResponse,
    SongUsageRequest,
    SongUsageResponse,
    SongWeeksResponse,
)
from app.services.song import (
    SongTitleTaken,
    add_usage,
    fill_blank_song,
    get_or_reuse_song,
    has_usage_in_week,
    heal_song_file,
    is_blank_song,
    library_rows,
    normalize_week_date,
    rename_song,
    sung_weeks,
)
from app.utils.files import extension_from_input
from app.utils.s3 import object_url, presign_get, presign_put, presign_score_download

router = APIRouter(prefix="/songs", tags=["songs"])


def _church_song_or_404(session: Session, caller: Caller, song_id: str) -> Song:
    song = session.get(Song, song_id)
    if not song or song.team_id != caller.team_id:
        raise HTTPException(status_code=404, detail="Song not found")
    return song


def _library_item(song: Song, use_count: int, last_week_of: dt.date | None) -> SongLibraryItem:
    return SongLibraryItem(
        song_id=song.id,
        title=song.title,
        file_url=song.file_url,
        file_uri=song.file_uri,
        download_url=presign_score_download(song.file_uri),
        created_at=song.created_at,
        last_week_of=last_week_of,
        use_count=use_count,
    )


@router.get("", response_model=list[SongLibraryItem])
def list_songs(
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    # "Used" means filed on a Sunday up to today, however it got there; see
    # library_rows.
    rows = library_rows(session, team_id=caller.team_id)
    return [_library_item(*row) for row in rows]


@router.patch("/{song_id}", response_model=SongLibraryItem)
@limiter.shared_limit(SONG_SCORE_WRITE_LIMIT, scope=SONG_UPDATE_SCOPE)
def update_song(
    request: Request,
    song_id: str,
    payload: SongUpdate,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    song = _church_song_or_404(session, caller, song_id)

    # Every check runs before any assignment: the title is changed in memory
    # first, so a 400 raised after it would leave a half-edited song visible to
    # whatever shares this session.
    if payload.file_uri is not None:
        _reject_foreign_object_key(payload.file_uri, song.team_id)
    if payload.title is not None:
        try:
            rename_song(session, song, payload.title)
        except SongTitleTaken:
            raise HTTPException(status_code=409, detail="같은 제목의 곡이 이미 있습니다.") from None
    if payload.file_uri is not None:
        # Only weeks that are still blank follow the song; see fill_blank_song.
        fill_blank_song(
            session, song, file_url=object_url(payload.file_uri), file_uri=payload.file_uri
        )
    # Other usages are deliberately left alone, edited sheets included: a sheet
    # drawn on a Sunday stays what that Sunday shows, unlike PATCH /scores,
    # which clears the edit of the one usage it replaces the file of.
    session.commit()

    [row] = library_rows(session, team_id=caller.team_id, song_id=song.id)
    return _library_item(*row)


@router.delete("/{song_id}", status_code=204)
@limiter.shared_limit(SONG_SCORE_WRITE_LIMIT, scope=SONG_DELETE_SCOPE)
def delete_song(
    request: Request,
    song_id: str,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
) -> None:
    song = _church_song_or_404(session, caller, song_id)
    # Hard delete of the song only: the FK empties song_id on the Sundays that
    # placed it, and the S3 object stays because those rows share its key.
    session.delete(song)
    session.commit()


@router.post("/{song_id}/file", response_model=ScoreFileUploadResponse)
@limiter.shared_limit(SONG_SCORE_UPLOAD_LIMIT, scope=SONG_FILE_UPLOAD_SCOPE)
def sign_song_file_upload(
    request: Request,
    song_id: str,
    payload: ScoreFileUploadRequest,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    song = _church_song_or_404(session, caller, song_id)
    # Signing only; the song points at the new file once the client PATCHes it.
    ext = extension_from_input(payload.filename, payload.content_type)
    key = f"scores/{song.team_id}/{uuid4()}.{ext}"
    return {"upload_url": presign_put(key, payload.size, 900), "s3_key": key}


@router.post("", response_model=SongUploadResponse, status_code=status.HTTP_201_CREATED)
@limiter.shared_limit(SONG_SCORE_UPLOAD_LIMIT, scope=SONG_UPLOAD_SCOPE)
def upload_song(
    request: Request,
    payload: SongUploadRequest,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
    object_exists: ObjectProbe = Depends(get_object_probe),
):
    ext = extension_from_input(payload.filename, payload.content_type)
    key = f"scores/{caller.team_id}/{uuid4()}.{ext}"

    song, created = get_or_reuse_song(
        session,
        team_id=caller.team_id,
        title=payload.title,
        uploader_id=caller.user.id,
        file_url=object_url(key),
        file_uri=key,
    )
    if not created and is_blank_song(song):
        # A blank slot has no file to protect: taking its title again is how it
        # gets one, and its blank weeks follow.
        fill_blank_song(session, song, file_url=object_url(key), file_uri=key)
    elif not created:
        # The row is written before the browser PUTs the file, so an upload
        # that died on the way leaves a song whose file never arrived. Taking
        # the same title again is how that song gets its file; only keys this
        # route mints are probed, since legacy keys ("a.pdf") were never in the
        # bucket to begin with.
        if song.file_uri and song.file_uri.startswith(f"scores/{caller.team_id}/") and not object_exists(song.file_uri):
            heal_song_file(session, song, file_url=object_url(key), file_uri=key)
        else:
            # Otherwise a same-titled upload is refused rather than reused: the
            # song is already in the library, and taking the new file silently
            # would either drop it or redraw every Sunday that used the old one.
            raise HTTPException(
                status_code=409,
                detail="이미 보관함에 있는 곡입니다. 보관함에서 골라 배치해 주세요.",
            )
    session.commit()

    return SongUploadResponse(
        song_id=song.id,
        upload_url=presign_put(key, payload.size, 900),
        download_url=presign_get(key),
        s3_key=key,
    )


@router.get("/{song_id}/usages", response_model=SongWeeksResponse)
def list_song_weeks(
    song_id: str,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    song = _church_song_or_404(session, caller, song_id)
    return SongWeeksResponse(weeks=sung_weeks(session, team_id=caller.team_id, song_id=song.id))


@router.post("/{song_id}/usages", response_model=SongUsageResponse)
@limiter.shared_limit(SONG_SCORE_WRITE_LIMIT, scope=SONG_PLACE_SCOPE)
def place_song(
    request: Request,
    song_id: str,
    payload: SongUsageRequest,
    session: Session = Depends(get_session),
    caller: Caller = Depends(require_leader),
):
    song = _church_song_or_404(session, caller, song_id)

    # One song, many Sundays: a new usage is filed and the Sundays the song is
    # already on keep it.
    week_of = normalize_week_date(payload.week_of)
    if has_usage_in_week(
        session, song_id=song.id, team_id=caller.team_id, week_of=week_of
    ):
        raise HTTPException(status_code=409, detail="이 곡은 이미 그 주차에 등록되어 있습니다.")
    score = add_usage(
        session,
        song,
        team_id=caller.team_id,
        uploader_id=caller.user.id,
        week_of=week_of,
    )
    session.commit()

    return SongUsageResponse(song_id=song.id, score_id=score.id)
