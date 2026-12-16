import uuid
from datetime import date

from sqlalchemy.orm import Session

from app.models import ContiPost, ContiPostSong, User
from app.schemas.board import ContiPostResponse, ContiPostSongItem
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
