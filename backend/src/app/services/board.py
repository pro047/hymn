import uuid
from collections.abc import Iterable, Sequence
from datetime import date

from sqlalchemy import Integer, cast, extract, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models import (
    ContiPost,
    ContiPostReport,
    ContiPostSong,
    Membership,
    User,
    naive_utc_now,
)
from app.schemas.board import (
    LIST_FIRST_SONGS,
    ContiPostListItem,
    ContiPostListResponse,
    ContiPostResponse,
    ContiPostSeasonCounts,
    ContiPostSongItem,
    MyContiPostListResponse,
)
from app.services.conti import list_week_entries
from app.services.song import normalize_week_date

# A post is hidden once this many accounts, from this many places, reported it.
HIDE_MIN_REPORTERS = 2
HIDE_MIN_TEAMS = 2

# The board's order, shared by the month list and the caller's own list.
NEWEST_FIRST = (ContiPost.worship_date.desc(), ContiPost.created_at.desc(), ContiPost.id.desc())

# What every reader of the board sees: neither hidden by reports nor taken down.
SHOWN = (ContiPost.hidden_at.is_(None), ContiPost.removed_at.is_(None))


class NicknameRequiredError(Exception):
    """The board shows authors by nickname, and this account has none."""


class PostNotFoundError(Exception):
    """No such post: missing, not an id, hidden, or removed."""


class OwnPostReportError(Exception):
    """An author cannot report their own post."""


class AlreadyReportedError(Exception):
    """One report per account per post."""


def create_conti_post(
    session: Session,
    *,
    author: User,
    team_id: str,
    title: str,
    worship_date: date,
    season: str | None,
    week_of: date,
) -> ContiPost:
    """Copies the team's week onto a new post. The caller commits.

    Titles and order are what the conti screen shows, renumbered from 1 because
    a score's order_no may be NULL. Raises NicknameRequiredError, or ContiEmpty
    for a week with no songs.
    """
    if author.nickname is None:
        raise NicknameRequiredError
    entries = list_week_entries(session, team_id=team_id, week_of=normalize_week_date(week_of))
    post = ContiPost(
        author_id=author.id,
        title=title,
        worship_date=worship_date,
        season=season,
        songs=[
            ContiPostSong(order_no=order_no, title=entry.title)
            for order_no, entry in enumerate(entries, start=1)
        ],
    )
    session.add(post)
    session.flush()
    return post


def _is_id(post_id: str) -> bool:
    # Anything that is not an id names no post; it never reaches the database,
    # which rejects some strings (a NUL byte) with an error instead of no row.
    try:
        uuid.UUID(post_id)
    except ValueError:
        return False
    return True


def is_shown(post: ContiPost) -> bool:
    """The row form of SHOWN."""
    return post.hidden_at is None and post.removed_at is None


def get_conti_post(session: Session, post_id: str) -> ContiPost | None:
    """None for a hidden or removed post too: neither may be told apart from a
    missing one."""
    if not _is_id(post_id):
        return None
    post = session.get(ContiPost, post_id)
    if post is None or not is_shown(post):
        return None
    return post


def has_reported(session: Session, *, post_id: str, user_id: str) -> bool:
    report_id = session.scalar(
        select(ContiPostReport.id).where(
            ContiPostReport.post_id == post_id, ContiPostReport.reporter_id == user_id
        )
    )
    return report_id is not None


def meets_hide_threshold(reporter_teams: Sequence[frozenset[str] | None]) -> bool:
    """One entry per report, which the UNIQUE makes one per distinct reporter.

    frozenset() is a living account with no team, and all of those together count
    as one place. None is a withdrawn reporter: a person, but no place.
    """
    teams = frozenset().union(*(entry for entry in reporter_teams if entry is not None))
    teamless_places = 1 if frozenset() in reporter_teams else 0
    return (
        len(reporter_teams) >= HIDE_MIN_REPORTERS
        and len(teams) + teamless_places >= HIDE_MIN_TEAMS
    )


def reporter_teams_of(session: Session, post_id: str) -> list[frozenset[str] | None]:
    """The teams of each report's account as they are now, not as they were."""
    rows = session.execute(
        select(ContiPostReport.id, ContiPostReport.reporter_id, Membership.team_id)
        .outerjoin(Membership, Membership.user_id == ContiPostReport.reporter_id)
        .where(ContiPostReport.post_id == post_id)
    ).tuples()
    by_report: dict[str, set[str] | None] = {}
    for report_id, reporter_id, team_id in rows:
        if reporter_id is None:
            by_report[report_id] = None
            continue
        teams = by_report.setdefault(report_id, set())
        if team_id is not None:
            teams.add(team_id)
    return [None if teams is None else frozenset(teams) for teams in by_report.values()]


def report_conti_post(session: Session, *, reporter: User, post_id: str, reason: str) -> None:
    """Files one report and hides the post if that meets the threshold. The
    caller commits.

    Raises PostNotFoundError, OwnPostReportError or AlreadyReportedError.
    """
    if not _is_id(post_id):
        raise PostNotFoundError
    # The row lock makes reports of one post take turns: without it two at once
    # each count only themselves and neither hides it. populate_existing so that
    # hidden_at is what the lock found, not what this session read earlier.
    post = session.scalar(
        select(ContiPost)
        .where(ContiPost.id == post_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if post is None or not is_shown(post):
        raise PostNotFoundError
    if post.author_id == reporter.id:
        raise OwnPostReportError
    if has_reported(session, post_id=post_id, user_id=reporter.id):
        raise AlreadyReportedError
    try:
        with session.begin_nested():
            session.add(ContiPostReport(post_id=post_id, reporter_id=reporter.id, reason=reason))
    except IntegrityError:
        raise AlreadyReportedError from None
    if meets_hide_threshold(reporter_teams_of(session, post_id)):
        post.hidden_at = naive_utc_now()
        session.flush()


def remove_conti_post(session: Session, *, author: User, post_id: str) -> None:
    """Takes the caller's own shown post down. The row, its songs and its
    reports stay. The caller commits.

    Raises PostNotFoundError for anything else: not an id, missing, someone
    else's (or nobody's), hidden, or already down -- one answer for all.
    """
    if not _is_id(post_id):
        raise PostNotFoundError
    # Same lock as report_conti_post, so a report that hides the post and this
    # take turns and the later one finds the earlier one's result.
    post = session.scalar(
        select(ContiPost)
        .where(ContiPost.id == post_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if post is None or not is_shown(post) or post.author_id != author.id:
        raise PostNotFoundError
    post.removed_at = naive_utc_now()
    session.flush()


def conti_post_response(
    post: ContiPost, *, viewer_id: str, reported_by_me: bool
) -> ContiPostResponse:
    return ContiPostResponse(
        id=post.id,
        title=post.title,
        worship_date=post.worship_date,
        season=post.season,
        author_nickname=post.author.nickname if post.author is not None else None,
        songs=[ContiPostSongItem(order_no=song.order_no, title=song.title) for song in post.songs],
        created_at=post.created_at,
        is_mine=post.author_id == viewer_id,
        reported_by_me=reported_by_me,
    )


def month_range(year: int, month: int) -> tuple[date, date]:
    """[first day of the month, first day of the next month)."""
    start = date(year, month, 1)
    if month == 12:
        return start, date(year + 1, 1, 1)
    return start, date(year, month + 1, 1)


def season_counts(rows: Iterable[tuple[str | None, int]]) -> ContiPostSeasonCounts:
    """GROUP BY season rows -> all (None row included) + four seasons, missing as 0."""
    counts = dict(rows)
    return ContiPostSeasonCounts(
        all=sum(counts.values()),
        easter=counts.get("easter", 0),
        wheat_harvest=counts.get("wheat_harvest", 0),
        thanksgiving=counts.get("thanksgiving", 0),
        christmas=counts.get("christmas", 0),
    )


def conti_post_list_item(post: ContiPost, viewer_id: str) -> ContiPostListItem:
    """Count, first LIST_FIRST_SONGS titles in order_no order, is_mine
    (False when the author is gone)."""
    return ContiPostListItem(
        id=post.id,
        title=post.title,
        worship_date=post.worship_date,
        season=post.season,
        author_nickname=post.author.nickname if post.author is not None else None,
        song_count=len(post.songs),
        first_song_titles=[song.title for song in post.songs[:LIST_FIRST_SONGS]],
        is_mine=post.author_id == viewer_id,
        created_at=post.created_at,
    )


def list_conti_posts(
    session: Session, *, viewer_id: str, year: int, month: int, season: str | None
) -> ContiPostListResponse:
    """One month of the board, plus what the filters around it need. The season
    filter narrows the posts only; every count ignores it. A hidden or removed
    post is in none of them."""
    start, end = month_range(year, month)
    in_month = (ContiPost.worship_date >= start, ContiPost.worship_date < end)
    in_year = (
        ContiPost.worship_date >= date(year, 1, 1),
        ContiPost.worship_date < date(year + 1, 1, 1),
    )

    query = (
        select(ContiPost)
        .where(*SHOWN, *in_month)
        .options(selectinload(ContiPost.songs), selectinload(ContiPost.author))
        .order_by(*NEWEST_FIRST)
    )
    if season is not None:
        query = query.where(ContiPost.season == season)

    month_of = cast(extract("month", ContiPost.worship_date), Integer)
    year_of = cast(extract("year", ContiPost.worship_date), Integer)
    by_season = (
        select(ContiPost.season, func.count())
        .where(*SHOWN, *in_month)
        .group_by(ContiPost.season)
    )

    return ContiPostListResponse(
        posts=[conti_post_list_item(post, viewer_id) for post in session.scalars(query)],
        season_counts=season_counts(session.execute(by_season).tuples().all()),
        months_with_posts=list(
            session.scalars(select(month_of).where(*SHOWN, *in_year).distinct().order_by(month_of))
        ),
        total=session.scalar(select(func.count()).select_from(ContiPost).where(*SHOWN)),
        years_with_posts=list(
            session.scalars(select(year_of).where(*SHOWN).distinct().order_by(year_of))
        ),
    )


def list_my_conti_posts(session: Session, *, author_id: str) -> MyContiPostListResponse:
    """Every post whose author is this account, in the board's order. No period
    filter. A hidden or removed post is left out here too, as it is everywhere
    else."""
    query = (
        select(ContiPost)
        .where(ContiPost.author_id == author_id, *SHOWN)
        .options(selectinload(ContiPost.songs), selectinload(ContiPost.author))
        .order_by(*NEWEST_FIRST)
    )
    return MyContiPostListResponse(
        posts=[conti_post_list_item(post, author_id) for post in session.scalars(query)]
    )
