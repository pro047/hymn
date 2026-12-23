import datetime as dt
import re
import unicodedata
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import and_, desc, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.sql.elements import ColumnElement

from app.models import Church, Conti, Score, Song, Team
from app.services.score_edit import clear_edit

DEFAULT_TIMEZONE = "Asia/Seoul"


class SongTitleTaken(Exception):
    """Raised by rename_song when the target title already names another song
    in the same team."""


def normalize_title(title: str) -> str:
    """The matching key for a title: NFC, then every run of whitespace gone,
    then lowercased.

    \\s rather than a literal space so a full-width space (U+3000) or an NBSP
    pasted in from elsewhere still collapses — both show up in real input.
    This is the one place the rule is computed; the migration keeps its own
    copy rather than importing this, since a migration has to stay pinned to
    the rule it ran with.
    """
    folded = unicodedata.normalize("NFC", title)
    collapsed = re.sub(r"\s+", "", folded)
    return collapsed.lower()


def find_song(session: Session, *, team_id: str, title: str) -> Song | None:
    return (
        session.query(Song)
        .filter(Song.team_id == team_id, Song.title_key == normalize_title(title))
        .first()
    )


def get_or_reuse_song(
    session: Session,
    *,
    team_id: str,
    title: str,
    uploader_id: str | None,
    file_url: str | None,
    file_uri: str | None,
) -> tuple[Song, bool]:
    """(song, created). If a song with this title already exists in the
    church, its file is left untouched and the caller must not issue a
    presign — reuse is the default path, so accidentally overwriting the file
    a church has been using for months takes a deliberate PATCH, not a
    same-titled upload.
    """
    existing = find_song(session, team_id=team_id, title=title)
    if existing is not None:
        return existing, False

    song = Song(
        team_id=team_id,
        uploader_id=uploader_id,
        title=title.strip(),
        title_key=normalize_title(title),
        file_url=file_url,
        file_uri=file_uri,
    )
    session.add(song)
    session.flush()
    return song, True


def utc_now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def church_today(session: Session, *, team_id: str) -> dt.date:
    """Today where the team's church is.

    Not date.today(): the server may run on UTC, where a Korean Sunday morning
    is still Saturday. churches.timezone is free text, so a name that is not a
    zone falls back to the column's default rather than failing the library.
    """
    name = (
        session.query(Church.timezone)
        .join(Team, Team.church_id == Church.id)
        .filter(Team.id == team_id)
        .scalar()
    )
    try:
        zone = ZoneInfo(name or DEFAULT_TIMEZONE)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        zone = ZoneInfo(DEFAULT_TIMEZONE)
    return utc_now().astimezone(zone).date()


def _sung_clause(*, team_id: str, today: dt.date) -> ColumnElement[bool]:
    """Which usages, joined to their conti, count as sung: the Sunday is today
    or earlier. The one definition the counts and the week list both read."""
    return and_(Score.team_id == team_id, Conti.week_of <= today)


def sung_weeks(session: Session, *, team_id: str, song_id: str) -> list[dt.date]:
    """Every Sunday the song was sung on, newest first, each once."""
    today = church_today(session, team_id=team_id)
    rows = (
        session.query(Conti.week_of)
        .join(Score, Score.conti_id == Conti.id)
        .filter(_sung_clause(team_id=team_id, today=today), Score.song_id == song_id)
        .distinct()
        .order_by(desc(Conti.week_of))
        .all()
    )
    return [row.week_of for row in rows]


def library_rows(
    session: Session,
    *,
    team_id: str,
    song_id: str | None = None,
) -> list[tuple[Song, int, dt.date | None]]:
    """(song, use_count, last_week_of) for the team's songs, newest first.

    A usage counts only when it is filed on a conti whose Sunday has come:
    usages without a conti are legacy library-upload drafts, and a later Sunday
    has not been sung yet. Two usages on one Sunday are one use. Shared by the
    list and the edit answer so the two cannot drift apart. song_id narrows to
    one song.
    """
    today = church_today(session, team_id=team_id)
    usage = (
        session.query(
            Score.song_id.label("song_id"),
            func.count(Conti.id.distinct()).label("use_count"),
            func.max(Conti.week_of).label("last_week_of"),
        )
        .join(Conti, Score.conti_id == Conti.id)
        .filter(_sung_clause(team_id=team_id, today=today))
        .group_by(Score.song_id)
        .subquery()
    )
    use_count = func.coalesce(usage.c.use_count, 0)
    query = (
        session.query(Song, use_count, usage.c.last_week_of)
        .outerjoin(usage, usage.c.song_id == Song.id)
        .filter(Song.team_id == team_id)
    )
    if song_id is not None:
        query = query.filter(Song.id == song_id)
    return [tuple(row) for row in query.order_by(desc(Song.created_at), Song.id).all()]


def has_usage_in_week(
    session: Session, *, song_id: str, team_id: str, week_of: dt.date | None
) -> bool:
    query = session.query(Score.id).filter(Score.song_id == song_id, Score.team_id == team_id)
    if week_of is None:
        query = query.filter(Score.conti_id.is_(None))
    else:
        query = query.join(Conti, Score.conti_id == Conti.id).filter(Conti.week_of == week_of)
    return query.first() is not None


def add_usage(
    session: Session,
    song: Song,
    *,
    team_id: str,
    uploader_id: str,
    week_of: dt.date,
) -> Score:
    """A new usage of `song` filed under `week_of`, placed last on its conti.

    Title and file are the usage's snapshot of the song's own.
    """
    score = Score(
        team_id=team_id,
        uploader_id=uploader_id,
        song_id=song.id,
        title=song.title,
        file_url=song.file_url,
        file_uri=song.file_uri,
    )
    session.add(score)
    session.flush()
    attach_usage(session, score, week_of)
    return score


def replace_song_file(session: Session, song: Song, *, file_url: str, file_uri: str | None) -> None:
    song.file_url = file_url
    song.file_uri = file_uri


def is_blank_song(song: Song) -> bool:
    """A blank slot is a song with no file at all. Both columns, not just
    file_uri: rows from before the key scheme carry file_url alone and are
    still real sheets."""
    return song.file_url is None and song.file_uri is None


def blank_score_clause() -> ColumnElement[bool]:
    return and_(Score.file_url.is_(None), Score.file_uri.is_(None))


def create_blank_song(
    session: Session, *, team_id: str, title: str, uploader_id: str | None
) -> Song:
    """A song with no file, for a title imported from another church's conti.

    Losing the uq_songs_team_title_key race hands back the winner instead of
    failing the whole import.
    """
    existing = find_song(session, team_id=team_id, title=title)
    if existing is not None:
        return existing
    try:
        # A savepoint, so losing the race costs the INSERT and not the caller's
        # transaction (same shape as ensure_conti).
        with session.begin_nested():
            song = Song(
                team_id=team_id,
                uploader_id=uploader_id,
                title=title.strip(),
                title_key=normalize_title(title),
                file_url=None,
                file_uri=None,
            )
            session.add(song)
    except IntegrityError:
        song = find_song(session, team_id=team_id, title=title)
        if song is None:
            raise
    return song


def rename_usage(score: Score, new_title: str) -> None:
    """Renames one week's copy only. The song and every other week keep their
    titles, so there is no collision to check."""
    score.title = new_title.strip()


def replace_usage_file(score: Score, *, file_url: str, file_uri: str) -> None:
    """Points one week's copy at a new file. The edit was drawn on the sheet
    being replaced, so it goes too; other weeks' edits are their own sheets."""
    score.file_url = file_url
    score.file_uri = file_uri
    clear_edit(score)


def heal_song_file(session: Session, song: Song, *, file_url: str, file_uri: str) -> int:
    """Gives a song whose file never arrived a new one, and moves the weeks
    that were still holding the dead key along with it.

    Matched on the old key rather than on song_id alone: a week whose file was
    replaced through PATCH /scores holds a key that is alive, and healing must
    not overwrite it. Edit columns are left alone for the same reason.
    Returns how many weeks moved.
    """
    old = song.file_uri
    replace_song_file(session, song, file_url=file_url, file_uri=file_uri)
    if old is None:
        return 0
    rows = (
        session.query(Score)
        .filter(Score.song_id == song.id, Score.file_uri == old)
        .all()
    )
    for row in rows:
        row.file_url = file_url
        row.file_uri = file_uri
    return len(rows)


def fill_blank_song(session: Session, song: Song, *, file_url: str, file_uri: str) -> int:
    """Gives a song a new file and fills the weeks that were still blank.

    Only rows with neither file nor edit are touched, so a week whose sheet was
    replaced through PATCH /scores keeps it. Returns how many weeks were filled.
    """
    replace_song_file(session, song, file_url=file_url, file_uri=file_uri)
    rows = (
        session.query(Score)
        .filter(
            Score.song_id == song.id,
            blank_score_clause(),
            Score.edited_file_uri.is_(None),
        )
        .all()
    )
    for row in rows:
        row.file_url = file_url
        row.file_uri = file_uri
    return len(rows)


def rename_song(session: Session, song: Song, new_title: str) -> None:
    """Renames a song for every week it was used. Raises SongTitleTaken if the
    new title already names a different song in the same team — merging two
    songs is out of scope, and title/title_key are updated together so the
    display and the matching key never drift apart.
    """
    new_key = normalize_title(new_title)
    if new_key != song.title_key:
        collision = (
            session.query(Song.id)
            .filter(Song.team_id == song.team_id, Song.title_key == new_key, Song.id != song.id)
            .first()
        )
        if collision is not None:
            raise SongTitleTaken(new_title)
    song.title = new_title.strip()
    song.title_key = new_key


def normalize_week_date(week_of: dt.date | None) -> dt.date | None:
    """Snap a date back to the Sunday that starts its week.

    Every write path files a Score under the normalized date, so every read
    path has to normalize too or it asks about a week that cannot exist in
    the table. This lives here rather than in a router because three routers
    now need it, and a private function imported sideways out of one of them
    is the pattern deps.py already warns about.
    """
    if not week_of:
        return week_of
    return week_of - dt.timedelta(days=(week_of.weekday() + 1) % 7)


def ensure_conti(session: Session, *, team_id: str, week_of: dt.date) -> Conti:
    conti = (
        session.query(Conti).filter(Conti.team_id == team_id, Conti.week_of == week_of).first()
    )
    if conti is not None:
        return conti
    try:
        # A savepoint, so losing the uq_contis_team_week_of race costs the
        # INSERT and not the caller's transaction.
        with session.begin_nested():
            conti = Conti(team_id=team_id, week_of=week_of)
            session.add(conti)
    except IntegrityError:
        conti = (
            session.query(Conti)
            .filter(Conti.team_id == team_id, Conti.week_of == week_of)
            .first()
        )
        if conti is None:
            raise
    return conti


def attach_usage(session: Session, score: Score, week_of: dt.date) -> None:
    """Files `score` on its team's conti for `week_of`, last in that conti.

    Callers must already have normalized week_of (see normalize_week_date) —
    this only handles the conti side.
    """
    current = session.get(Conti, score.conti_id) if score.conti_id else None
    if current is not None and current.week_of == week_of:
        # Already filed there: keep the edited sheet and the arranged order.
        return

    # The edited sheet does not travel either: it was drawn for the service
    # this row used to be filed under, and the markings on it ("3부", a repeat
    # someone agreed on that morning) describe that Sunday. Left in place it
    # would show up on a week nobody drew it for.
    clear_edit(score)
    conti = ensure_conti(session, team_id=score.team_id, week_of=week_of)
    # Counted before the assignment below: with autoflush the row would
    # otherwise see itself, hence the id filter as well.
    order_no = (
        session.query(func.coalesce(func.max(Score.order_no), 0))
        .filter(Score.conti_id == conti.id, Score.id != score.id)
        .scalar()
        or 0
    ) + 1
    score.conti_id = conti.id
    score.order_no = order_no
    # The break does not travel with the song: it describes where a page was
    # cut in the conti the leader arranged, not in the one this row lands in.
    score.starts_new_page = False
    session.expire(score, ["conti"])
