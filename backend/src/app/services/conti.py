"""Weekly conti PDF: query the team's songs for a week, read their files,
and hand the images to conti_pdf.render_conti_pdf.

A read failure is never skipped — a song silently missing from the PDF has no
trace inside the file itself, and this domain has already been burned twice by
a failure nobody could see (SES 202-with-no-mail, saved-score snapshot drift).
So every entry either makes it into the PDF or the whole request fails.
"""

import logging
import threading
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from io import BytesIO

from PIL import Image, ImageOps, UnidentifiedImageError  # type: ignore[import-not-found]
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, contains_eager, joinedload

from app.deps import ObjectReader
from app.models import Conti, Score
from app.services.conti_pdf import blank_slot_image, chunk_pages, fit_to_slot, render_conti_pdf
from app.services.song import blank_score_clause
from app.utils.s3 import ObjectNotReadable

logger = logging.getLogger(__name__)

# MAX_OBJECT_BYTES caps the compressed file; this caps what it decodes to.
# Pillow's own DecompressionBombError only fires above ~178M pixels, so a
# 20 MB PNG can legally expand to ~89M pixels = 268 MB as RGB, and flattening
# alpha makes two more copies of that — on a 2 GiB t4g.small shared with
# nginx and the frontend. 40M pixels is ~4.5x the largest sheet a score
# plausibly needs (A4 at 300dpi is 8.7M) and ~34x production's largest
# measured image (1080x1080).
MAX_IMAGE_PIXELS = 40_000_000

# The only decoders an uploaded file may reach: a TIFF or BMP renamed to .png
# is refused instead of parsed. A phone's multi-picture JPEG (MPO) comes in
# through "JPEG", which hands it over itself. These are the decoders behind the
# extensions in utils/files.py.
DECODER_FORMATS = ("JPEG", "PNG", "GIF", "WEBP")

# Rows composited at a time when alpha is flattened.
FLATTEN_STRIP_ROWS = 256

# One PDF at a time: a single full-size sheet is ~140 MB decoded, so two builds
# side by side double the peak. In-process is enough, the server runs one worker.
# The wait ends well inside nginx's default 60s proxy_read_timeout, so the
# caller reads our sentence rather than a bare 504.
PDF_WAIT_SECONDS = 30
_pdf_lock = threading.Lock()


@dataclass(frozen=True)
class ContiEntry:
    score_id: str
    title: str
    file_uri: str | None
    starts_new_page: bool = False
    song_id: str | None = None
    # No file and no edit: a slot waiting for a sheet. Decided per row rather
    # than from song_id, since a deleted song leaves the row blank but unlinked.
    is_blank: bool = False


class ContiEmpty(Exception):
    """No score is filed for this team in this week."""


class ContiPdfBusy(Exception):
    """Another PDF was still being built after PDF_WAIT_SECONDS."""


class ContiFileUnreadable(Exception):
    """This entry's file could not be fetched: missing key, foreign key, or a
    genuine S3 failure. The three are folded together — none of them tells
    the caller anything they can act on beyond "re-upload this song's file".
    """

    def __init__(self, title: str) -> None:
        self.title = title
        super().__init__(title)


class ContiOrderMismatch(Exception):
    """The submitted order does not name exactly this week's songs.

    Rejected rather than reconciled: a partial list makes the position of the
    songs it leaves out undefined, and silently filing them at the end would
    reorder a conti the leader never touched.
    """


class ContiFileNotAnImage(Exception):
    """This entry's bytes are not an image Pillow can open (e.g. a PDF)."""

    def __init__(self, title: str) -> None:
        self.title = title
        super().__init__(title)


def _flatten_onto_white(image: Image.Image) -> Image.Image:
    """Drop alpha by compositing onto white, not by discarding the channel.

    convert("RGB") on an RGBA/LA image keeps whatever RGB sits under the
    transparent pixels, which for a typical transparent export is black — a
    scanned score would come out as a solid black half-sheet with nothing in
    the pipeline flagging it. 7 of the 85 production songs already carry an
    alpha channel (measured 2026-09-06; none of them has a transparent pixel
    today, so this is prevention, not a live bug).
    """
    if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
        # In strips: compositing the whole sheet at once holds four full-size
        # copies of it.
        flat = Image.new("RGB", image.size)
        for top in range(0, image.height, FLATTEN_STRIP_ROWS):
            bottom = min(top + FLATTEN_STRIP_ROWS, image.height)
            strip = image.crop((0, top, image.width, bottom)).convert("RGBA")
            white = Image.new("RGBA", strip.size, (255, 255, 255, 255))
            flat.paste(Image.alpha_composite(white, strip).convert("RGB"), (0, top))
        return flat
    # convert() copies even when there is nothing to convert.
    return image if image.mode == "RGB" else image.convert("RGB")


def list_filed_scores(
    session: Session, *, team_id: str, include_blank: bool = True
) -> list[Score]:
    """This team's scores filed on a conti, in conti order within each week.

    Days ascending first so the list stays grouped by conti; a Score with no
    order_no goes last in its day, then created_at and id as the final
    tie-break so the answer never depends on the planner. include_blank=False
    leaves out slots with no file: the tablets draw every row as an image.
    """
    query = (
        session.query(Score)
        .join(Conti, Score.conti_id == Conti.id)
        .options(
            contains_eager(Score.conti),
            joinedload(Score.team),
            joinedload(Score.song),
        )
        .filter(Score.team_id == team_id)
    )
    if not include_blank:
        query = query.filter(~blank_score_clause())
    return query.order_by(
        Conti.week_of.asc(),
        Score.order_no.asc().nulls_last(),
        Score.created_at.asc(),
        Score.id.asc(),
    ).all()


def next_conti_dates(
    session: Session, *, today_by_team: Mapping[str, date]
) -> dict[str, date]:
    """Each team's earliest conti day, from its own today on, that has a song.

    Joined to scores because a conti row outlives its last song. A slot with no
    file counts: it is a song still waiting for its sheet. Teams without such a
    day are absent.
    """
    if not today_by_team:
        return {}
    rows = session.execute(
        select(Conti.team_id, func.min(Conti.week_of))
        .join(Score, Score.conti_id == Conti.id)
        .where(
            or_(
                *(
                    and_(Conti.team_id == team_id, Conti.week_of >= today)
                    for team_id, today in today_by_team.items()
                )
            )
        )
        .group_by(Conti.team_id)
    ).all()
    return {team_id: first_day for team_id, first_day in rows}


def list_week_entries(session: Session, *, team_id: str, week_of: date) -> list[ContiEntry]:
    """This team's songs for this week, ordered for a stable set list."""
    # This week's edit first, then this week's own copy of the song's file: a
    # service already held must not change when the library is fixed later, so
    # neither title nor file is read off the song row.
    file_uri = func.coalesce(Score.edited_file_uri, Score.file_uri)
    rows = session.execute(
        select(
            Score.id,
            Score.title,
            file_uri.label("file_uri"),
            Score.starts_new_page.label("starts_new_page"),
            Score.song_id.label("song_id"),
            and_(
                Score.file_url.is_(None),
                Score.file_uri.is_(None),
                Score.edited_file_uri.is_(None),
            ).label("is_blank"),
        )
        .join(Conti, Score.conti_id == Conti.id)
        .where(Conti.team_id == team_id, Conti.week_of == week_of)
        .order_by(Score.order_no.asc().nulls_last(), Score.created_at.asc(), Score.id.asc())
    ).all()

    if not rows:
        raise ContiEmpty()
    return [
        ContiEntry(
            score_id=row.id,
            title=row.title,
            file_uri=row.file_uri,
            starts_new_page=bool(row.starts_new_page),
            song_id=row.song_id,
            is_blank=bool(row.is_blank),
        )
        for row in rows
    ]


def build_week_conti_pdf(
    session: Session, *, team_id: str, week_of: date, read_object: ObjectReader
) -> bytes:
    entries = list_week_entries(session, team_id=team_id, week_of=week_of)

    if not _pdf_lock.acquire(timeout=PDF_WAIT_SECONDS):
        logger.warning("conti pdf: gave up waiting week_of=%s team_id=%s", week_of, team_id)
        raise ContiPdfBusy()
    try:
        return render_entries(entries, team_id=team_id, week_of=week_of, read_object=read_object)
    finally:
        _pdf_lock.release()


def render_entries(
    entries: Sequence[ContiEntry], *, team_id: str, week_of: date, read_object: ObjectReader
) -> bytes:
    """Each sheet is shrunk to its slot before the next one is read, so only one
    full-size image is ever in memory however many songs the day has."""
    images = [
        blank_slot_image()
        if entry.is_blank
        else _read_slot_image(entry, team_id=team_id, week_of=week_of, read_object=read_object)
        for entry in entries
    ]
    return render_conti_pdf(images, [entry.starts_new_page for entry in entries])


def _read_slot_image(
    entry: ContiEntry, *, team_id: str, week_of: date, read_object: ObjectReader
) -> Image.Image:
    """One entry's sheet at slot size. A function of its own so the file's bytes
    and the full-size image are released when it returns."""
    key = entry.file_uri
    # Same prefix presign_score_download signs on read (utils/s3.py).
    # Not the tighter scores/{team_id}/ that writes use: 60 of the 85
    # production songs still carry keys minted before ece1e92, whose
    # literal placeholder segment makes them scores/.../{uuid}.{ext}.
    # Requiring the team segment here would 502 27 of 32 weeks
    # (measured 2026-09-06). Team scoping is enforced by the query
    # above; this gate only keeps a NULL or off-bucket path out of
    # read_object.
    if not key or not key.startswith("scores/"):
        logger.warning(
            "conti pdf: refusing to read key week_of=%s team_id=%s score_id=%s "
            "key=%s reason=missing_or_unexpected_prefix",
            week_of,
            team_id,
            entry.score_id,
            key,
        )
        raise ContiFileUnreadable(entry.title)

    try:
        raw = read_object(key)
    except ObjectNotReadable as exc:
        logger.warning(
            "conti pdf: object read failed week_of=%s team_id=%s score_id=%s key=%s cause=%s",
            week_of,
            team_id,
            entry.score_id,
            key,
            exc.__cause__,
        )
        raise ContiFileUnreadable(entry.title) from exc

    try:
        image = Image.open(BytesIO(raw), formats=DECODER_FORMATS)
    except (UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ContiFileNotAnImage(entry.title) from exc
    except OSError as exc:
        # Some plugins raise a bare OSError out of _open(); Image.open
        # only swallows SyntaxError/IndexError/TypeError/struct.error
        # itself. Without this a corrupt header of a recognized format
        # escapes as a 500 instead of the 409 this path defines.
        raise ContiFileNotAnImage(entry.title) from exc

    if image.width * image.height > MAX_IMAGE_PIXELS:
        logger.warning(
            "conti pdf: image too large to decode week_of=%s team_id=%s score_id=%s "
            "key=%s pixels=%d",
            week_of,
            team_id,
            entry.score_id,
            key,
            image.width * image.height,
        )
        raise ContiFileUnreadable(entry.title)

    try:
        image.load()
        # In place: the default returns a second full-size copy.
        ImageOps.exif_transpose(image, in_place=True)
        flat = _flatten_onto_white(image)
    except (UnidentifiedImageError, Image.DecompressionBombError) as exc:
        raise ContiFileNotAnImage(entry.title) from exc
    except OSError as exc:
        # A truncated upload raises OSError from load() on an otherwise
        # valid image. That is "fetch it again", not "your file is wrong",
        # so it takes the 502 path rather than the 409 one.
        logger.warning(
            "conti pdf: image decode failed week_of=%s team_id=%s score_id=%s key=%s cause=%s",
            week_of,
            team_id,
            entry.score_id,
            key,
            exc,
        )
        raise ContiFileUnreadable(entry.title) from exc

    return fit_to_slot(flat)


@dataclass(frozen=True)
class ContiOrderItem:
    score_id: str
    starts_new_page: bool | None  # None = keep what is stored


def set_week_order(
    session: Session, *, team_id: str, week_of: date, items: Sequence[ContiOrderItem]
) -> None:
    """Rewrite this week's running order and page breaks.

    The submitted list must name this week's songs exactly once each — see
    ContiOrderMismatch. order_no is renumbered 1..N from the list's own
    order, so the client sends a sequence, not numbers it had to compute.
    """
    scores = (
        session.query(Score)
        .join(Conti, Score.conti_id == Conti.id)
        .filter(Conti.team_id == team_id, Conti.week_of == week_of)
        .all()
    )
    by_id = {score.id: score for score in scores}
    submitted = [item.score_id for item in items]
    if len(submitted) != len(set(submitted)) or set(submitted) != set(by_id):
        raise ContiOrderMismatch()

    for position, item in enumerate(items, start=1):
        score = by_id[item.score_id]
        score.order_no = position
        # An omitted flag keeps what this row stored: the home card reorders
        # without knowing the page breaks, and sending False for it would wipe
        # the ones set on the conti screen.
        wanted = bool(score.starts_new_page) if item.starts_new_page is None else item.starts_new_page
        # The first song's flag is forced off, not stored as sent:
        # chunk_pages ignores a break there (it already starts a page), so
        # keeping it would leave a value that changes nothing, is invisible
        # on screen, and cannot be cleared — moving a broken-before song to
        # the front is exactly how a leader lands in that state.
        score.starts_new_page = wanted and position > 1


def list_week_pages(
    session: Session, *, team_id: str, week_of: date
) -> list[list[ContiEntry]]:
    """This week's songs already grouped into the pages the PDF will make.

    The split is computed here, not in the browser: chunk_pages is the
    renderer's own rule, and a second copy of it in JS would drift from what
    the PDF actually does — which is exactly what the preview exists to show.
    An empty week is an empty list, not ContiEmpty; the editing screen has to
    render "nothing filed yet".
    """
    try:
        entries = list_week_entries(session, team_id=team_id, week_of=week_of)
    except ContiEmpty:
        return []
    return chunk_pages(entries, [entry.starts_new_page for entry in entries])
