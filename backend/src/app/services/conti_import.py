"""Copying a board post's song list into the caller's own week.

Only titles travel: the post keeps no reference to songs or sheets, so a title
the team already has is filed from its library and any other becomes a blank
slot (a song with no file) waiting for a sheet. The plan is computed twice, once
for the preview and once on import, because the browser's copy may be stale.
"""

from collections.abc import Mapping, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from datetime import date
from typing import Literal

from sqlalchemy.orm import Session

from app.models import ContiPost, Song
from app.services.conti import ContiEmpty, ContiEntry, ContiOrderItem, list_week_entries, set_week_order
from app.services.song import add_usage, create_blank_song, normalize_title

ImportStatus = Literal["library", "blank", "skip"]


@dataclass(frozen=True)
class PlannedSong:
    order_no: int
    title: str
    status: ImportStatus
    song_id: str | None


@dataclass(frozen=True)
class ImportSlot:
    score_id: str | None = None
    post_order_no: int | None = None


@dataclass(frozen=True)
class ImportResult:
    imported: int
    skipped: int
    blank: int


class ImportOrderMismatch(Exception):
    """The submitted order does not describe this week as it is now."""


def plan_import(
    post_songs: Sequence[tuple[int, str]],
    library: Mapping[str, str],
    week_song_ids: AbstractSet[str],
) -> list[PlannedSong]:
    planned: list[PlannedSong] = []
    seen: set[str] = set()
    for order_no, title in post_songs:
        key = normalize_title(title)
        song_id = library.get(key)
        if key in seen:
            planned.append(PlannedSong(order_no, title, "skip", song_id))
            continue
        seen.add(key)
        if song_id is not None and song_id in week_song_ids:
            planned.append(PlannedSong(order_no, title, "skip", song_id))
        elif song_id is not None:
            planned.append(PlannedSong(order_no, title, "library", song_id))
        else:
            planned.append(PlannedSong(order_no, title, "blank", None))
    return planned


def merge_order(
    existing_ids: Sequence[str],
    importable: Sequence[int],
    order: Sequence[ImportSlot] | None,
) -> list[ImportSlot]:
    """The week's final sequence. Existing songs keep their relative order;
    only the new ones may be moved around them."""
    if order is None:
        return [ImportSlot(score_id=i) for i in existing_ids] + [
            ImportSlot(post_order_no=n) for n in importable
        ]
    for slot in order:
        if (slot.score_id is None) == (slot.post_order_no is None):
            raise ImportOrderMismatch()
    if [s.score_id for s in order if s.score_id is not None] != list(existing_ids):
        raise ImportOrderMismatch()
    new_ones = [s.post_order_no for s in order if s.post_order_no is not None]
    if len(new_ones) != len(set(new_ones)) or set(new_ones) != set(importable):
        raise ImportOrderMismatch()
    return list(order)


def build_import_plan(
    session: Session, *, team_id: str, post: ContiPost, week_of: date
) -> tuple[list[ContiEntry], list[PlannedSong]]:
    try:
        entries = list_week_entries(session, team_id=team_id, week_of=week_of)
    except ContiEmpty:
        entries = []
    library = {
        key: song_id
        for key, song_id in session.query(Song.title_key, Song.id).filter(Song.team_id == team_id)
    }
    week_song_ids = {e.song_id for e in entries if e.song_id is not None}
    post_songs = sorted((s.order_no, s.title) for s in post.songs)
    return entries, plan_import(post_songs, library, week_song_ids)


def import_conti_post(
    session: Session,
    *,
    team_id: str,
    uploader_id: str,
    post: ContiPost,
    week_of: date,
    order: Sequence[ImportSlot] | None,
) -> ImportResult:
    """Files the post's songs onto the week. Flushes only: the route commits,
    so a failure part-way leaves nothing behind."""
    entries, planned = build_import_plan(session, team_id=team_id, post=post, week_of=week_of)
    importable = [p for p in planned if p.status != "skip"]
    # Validated before the first write: a mismatch must leave no trace.
    slots = merge_order([e.score_id for e in entries], [p.order_no for p in importable], order)

    score_by_order_no: dict[int, str] = {}
    for item in importable:
        if item.status == "library" and item.song_id is not None:
            song = session.get(Song, item.song_id)
        else:
            song = create_blank_song(
                session, team_id=team_id, title=item.title, uploader_id=uploader_id
            )
        assert song is not None
        score = add_usage(
            session, song, team_id=team_id, uploader_id=uploader_id, week_of=week_of
        )
        score_by_order_no[item.order_no] = score.id

    if importable:
        # The session does not autoflush (app/db.py): the last song's conti_id
        # is still pending here, and set_week_order re-reads the week from the DB.
        session.flush()
        set_week_order(
            session,
            team_id=team_id,
            week_of=week_of,
            items=[
                ContiOrderItem(
                    score_id=s.score_id
                    if s.score_id is not None
                    else score_by_order_no[s.post_order_no],  # type: ignore[index]
                    starts_new_page=None,
                )
                for s in slots
            ],
        )
    session.flush()
    return ImportResult(
        imported=len(importable),
        skipped=len(planned) - len(importable),
        blank=sum(1 for p in importable if p.status == "blank"),
    )
