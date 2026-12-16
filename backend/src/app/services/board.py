import uuid
from collections.abc import Iterable
from datetime import date

from sqlalchemy import Integer, cast, extract, func, select
from sqlalchemy.orm import Session, selectinload

from app.models import ContiPost, ContiPostSong, User
from app.schemas.board import (
    LIST_FIRST_SONGS,
    ContiPostListItem,
    ContiPostListResponse,
    ContiPostResponse,
    ContiPostSeasonCounts,
    ContiPostSongItem,
)
from app.services.conti import list_week_entries
from app.services.song import normalize_week_date


class NicknameRequiredError(Exception):
    """The board shows authors by nickname, and this account has none."""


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


def get_conti_post(session: Session, post_id: str) -> ContiPost | None:
    # Anything that is not an id names no post; it never reaches the database,
    # which rejects some strings (a NUL byte) with an error instead of no row.
    try:
        uuid.UUID(post_id)
    except ValueError:
        return None
    return session.get(ContiPost, post_id)


def conti_post_response(post: ContiPost) -> ContiPostResponse:
    return ContiPostResponse(
        id=post.id,
        title=post.title,
        worship_date=post.worship_date,
        season=post.season,
        author_nickname=post.author.nickname if post.author is not None else None,
        songs=[ContiPostSongItem(order_no=song.order_no, title=song.title) for song in post.songs],
        created_at=post.created_at,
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
    filter narrows the posts only; every count ignores it."""
    start, end = month_range(year, month)
    in_month = (ContiPost.worship_date >= start, ContiPost.worship_date < end)
    in_year = (
        ContiPost.worship_date >= date(year, 1, 1),
        ContiPost.worship_date < date(year + 1, 1, 1),
    )

    query = (
        select(ContiPost)
        .where(*in_month)
        .options(selectinload(ContiPost.songs), selectinload(ContiPost.author))
        .order_by(
            ContiPost.worship_date.desc(), ContiPost.created_at.desc(), ContiPost.id.desc()
        )
    )
    if season is not None:
        query = query.where(ContiPost.season == season)

    month_of = cast(extract("month", ContiPost.worship_date), Integer)
    year_of = cast(extract("year", ContiPost.worship_date), Integer)
    by_season = select(ContiPost.season, func.count()).where(*in_month).group_by(ContiPost.season)

    return ContiPostListResponse(
        posts=[conti_post_list_item(post, viewer_id) for post in session.scalars(query)],
        season_counts=season_counts(session.execute(by_season).tuples().all()),
        months_with_posts=list(
            session.scalars(select(month_of).where(*in_year).distinct().order_by(month_of))
        ),
        total=session.scalar(select(func.count()).select_from(ContiPost)),
        years_with_posts=list(session.scalars(select(year_of).distinct().order_by(year_of))),
    )
