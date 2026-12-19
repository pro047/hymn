import datetime as dt
import secrets
import uuid

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    false,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


class Base(DeclarativeBase):
    pass


def _uuid() -> str:
    return str(uuid.uuid4())


def naive_utc_now() -> dt.datetime:
    """UTC now, tz-naive — the shape every DateTime column below stores.

    Lives here rather than in a service because more than one of them compares
    against these columns, and a second copy of the expression is how the
    writer and the reader of a timestamp drift apart: make the columns
    timezone-aware and a stale copy keeps producing naive values that no longer
    compare.
    """
    return dt.datetime.now(dt.UTC).replace(tzinfo=None)


# l/1 and o/0 are left out: the code is read off one screen and typed into
# another by a person, and those are the pairs that get transcribed wrong.
# 32 symbols over 8 places is ~1.1e12 codes, so guessing one is not a way in.
JOIN_CODE_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789"
JOIN_CODE_LENGTH = 8


def generate_join_code() -> str:
    """A fresh church invite code. secrets, not random: this is a credential."""
    return "".join(secrets.choice(JOIN_CODE_ALPHABET) for _ in range(JOIN_CODE_LENGTH))


class Church(Base):
    __tablename__ = "churches"
    __table_args__ = (
        UniqueConstraint("kakao_place_id", name="uq_churches_kakao_place_id"),
        Index("ix_churches_name_key", "name_key"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    # Not unique: two congregations can share a name. NOT NULL stays on purpose —
    # a church picked from Kakao stores "" (the place name is never kept), and an
    # older image rolled back onto this schema still validates "" but not NULL.
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    # Set only for a church picked from Kakao Local; NULL means "typed by hand".
    kakao_place_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    kakao_place_url: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # normalize_title(name) for hand-typed churches, so a later screen can offer
    # "same name already exists" without comparing raw spellings.
    name_key: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Wider than the 8 the generator emits, so the format can grow without a
    # column change. Defaulted here rather than at every call site: a church
    # without a code cannot be joined, so there is no valid row to leave one off.
    join_code: Mapped[str] = mapped_column(
        String(16), unique=True, nullable=False, default=generate_join_code
    )
    address: Mapped[str | None] = mapped_column(String(255), nullable=True)
    timezone: Mapped[str] = mapped_column(String(64), nullable=False, default="Asia/Seoul")
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)

    teams: Mapped[list["Team"]] = relationship(
        back_populates="church", cascade="all, delete-orphan", passive_deletes=True
    )


class Team(Base):
    """The unit that owns songs, contis and scores; a church groups teams.

    Accounts belong to a team through `Membership`, not to the church, so a
    church delete removes the data but leaves the people (users.church_id is
    SET NULL).
    """

    __tablename__ = "teams"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    church_id: Mapped[str] = mapped_column(
        ForeignKey("churches.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    # The church name as the team's own people wrote it. NULL falls back to
    # churches.name (see team_church_label).
    church_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    is_default: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    # Unique across every team, not per church: POST /teams/join finds the team
    # by the code alone. No server default on purpose — a raw INSERT without a
    # code must fail rather than mint a row nobody can join.
    join_code: Mapped[str] = mapped_column(
        String(16), unique=True, nullable=False, default=generate_join_code
    )
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)

    church: Mapped["Church"] = relationship(back_populates="teams")
    memberships: Mapped[list["Membership"]] = relationship(
        back_populates="team", cascade="all, delete-orphan", passive_deletes=True
    )
    songs: Mapped[list["Song"]] = relationship(
        back_populates="team", cascade="all, delete-orphan", passive_deletes=True
    )
    contis: Mapped[list["Conti"]] = relationship(
        back_populates="team", cascade="all, delete-orphan", passive_deletes=True
    )
    scores: Mapped[list["Score"]] = relationship(
        back_populates="team", cascade="all, delete-orphan", passive_deletes=True
    )


class Membership(Base):
    __tablename__ = "memberships"
    __table_args__ = (UniqueConstraint("user_id", "team_id", name="uq_memberships_user_team"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    # Indexed on its own: the pair constraint above leads with user_id, but the
    # F-1 unique constraint that used to serve this lookup is gone.
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    team_id: Mapped[str] = mapped_column(
        ForeignKey("teams.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(Enum("leader", "member", name="membership_role"), nullable=False)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)

    user: Mapped["User"] = relationship(back_populates="memberships")
    team: Mapped["Team"] = relationship(back_populates="memberships")


class Conti(Base):
    __tablename__ = "contis"
    __table_args__ = (
        UniqueConstraint("team_id", "week_of", name="uq_contis_team_week_of"),
        # Target of scores' composite FK, so a usage cannot sit on another team's conti.
        UniqueConstraint("id", "team_id", name="uq_contis_id_team_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    team_id: Mapped[str] = mapped_column(ForeignKey("teams.id", ondelete="CASCADE"), nullable=False)
    week_of: Mapped[dt.date] = mapped_column(Date, nullable=False)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)

    team: Mapped["Team"] = relationship(back_populates="contis")


class User(Base):
    __tablename__ = "users"
    # Case-insensitive uniqueness lives in the index, not in a pre-check alone.
    __table_args__ = (Index("uq_users_nickname_lower", text("lower(nickname)"), unique=True),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    nickname: Mapped[str | None] = mapped_column(String(12), nullable=True)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Bumped whenever every session must end at once — a password change, or a
    # detected refresh-token replay. Access tokens carry the value they were
    # minted under; get_current_user rejects any that no longer match, which is
    # what lets a stateless 1-hour JWT be killed before it expires.
    token_version: Mapped[int] = mapped_column(nullable=False, default=0, server_default="0")
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)

    # Oldest first (created_at, then id): the F-1 migration stamped every row
    # with one now(), so the id breaks the tie. There is deliberately no
    # singular accessor — with two rows, uselist=False picks one at random.
    memberships: Mapped[list["Membership"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="(Membership.created_at, Membership.id)",
    )
    uploaded_scores: Mapped[list["Score"]] = relationship(back_populates="uploader")


class RefreshToken(Base):
    __tablename__ = "refresh_tokens"

    # id is the JWT jti claim of the issued refresh token
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime, nullable=False)
    # NULL while the token is live; stamped when it is rotated. A rotated token
    # is kept rather than deleted so that presenting it again is distinguishable
    # from presenting one that was never issued: the first is a replay to catch,
    # the second is garbage to ignore. The timestamp is what separates a genuine
    # replay (stamped long ago) from two tabs racing the same rotation (stamped
    # a moment ago).
    rotated_at: Mapped[dt.datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)


class PasswordResetToken(Base):
    """One outstanding reset link for one account.

    The token itself is never stored — only its SHA-256 — so a dump of this
    table cannot be turned back into a working link. Hashing rather than
    bcrypt: the value is 32 bytes of `secrets`, so there is nothing to brute
    force and a slow hash would only cost the confirm route ~200ms.

    Rows are deleted when spent or superseded rather than kept and flagged. A
    refresh token is soft-deleted so a replay stays visible, but a reset link
    has no session to protect after the fact — presenting a spent one is
    answered the same way as presenting garbage, so there is nothing the extra
    row would let us say.
    """

    __tablename__ = "password_reset_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    # Indexed because every request deletes this user's outstanding tokens
    # first; Postgres does not index a foreign key on its own.
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    # 64 hex characters, unique so a lookup can claim the row in one statement.
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime, nullable=False)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)


class Song(Base):
    """The canonical song a church sings, distinct from a week's use of it.

    `Score` stayed a weekly usage row (see below) rather than being renamed,
    so this table sits above it: title/file here are the source of truth, and
    every Score.song_id points at the row that answers "which song is this."
    """

    __tablename__ = "songs"
    __table_args__ = (UniqueConstraint("team_id", "title_key", name="uq_songs_team_title_key"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    team_id: Mapped[str] = mapped_column(
        ForeignKey("teams.id", ondelete="CASCADE", name="fk_songs_team_id_teams"), nullable=False, index=True
    )
    uploader_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    # Matching key, not display: normalize_title() applied to `title`. Kept as
    # its own column so the migration and the app compute it the same way
    # without either one re-deriving it from the other at read time.
    title_key: Mapped[str] = mapped_column(String(255), nullable=False)
    file_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    file_uri: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime, default=dt.datetime.utcnow, onupdate=dt.datetime.utcnow, nullable=False
    )

    team: Mapped["Team"] = relationship(back_populates="songs")
    usages: Mapped[list["Score"]] = relationship(back_populates="song", passive_deletes=True)


class Score(Base):
    __tablename__ = "scores"
    __table_args__ = (
        ForeignKeyConstraint(
            ["conti_id", "team_id"],
            ["contis.id", "contis.team_id"],
            ondelete="CASCADE",
            name="fk_scores_conti_team",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    team_id: Mapped[str] = mapped_column(
        ForeignKey("teams.id", ondelete="CASCADE", name="fk_scores_team_id_teams"), nullable=False, index=True
    )
    # Written directly; `conti` below is read-only because it shares team_id
    # with the team relationship.
    conti_id: Mapped[str | None] = mapped_column(String(36), nullable=True, index=True)
    # Position inside the conti. order_no is the only source of sequence;
    # starts_new_page is a mark on top of it, so the two cannot disagree.
    order_no: Mapped[int | None] = mapped_column(nullable=True)
    starts_new_page: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    uploader_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    # Emptied, not cascaded, when the song is deleted: the row keeps its own
    # copy of title, file and edits, so the Sunday still reads without it.
    song_id: Mapped[str | None] = mapped_column(ForeignKey("songs.id", ondelete="SET NULL"), nullable=True, index=True)
    # Weekly snapshot: what was actually filed for this week. `songs` holds the
    # canonical values GET /scores now serves; these stay so a reupload can be
    # traced and so downgrading the split migration loses nothing.
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    file_url: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    file_uri: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    # Not part of that snapshot: what this one week *displays*, once a leader
    # has edited the sheet for it. Kept apart from file_uri above so the
    # filing record above stays a record. NULL means "show the song's file".
    edited_file_uri: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    # The same edit in the shape the editor reopens: the objects drawn on top
    # of the song's own file, rather than the flattened result above. Written
    # and cleared with edited_file_uri, never on its own -- a row that had one
    # without the other would be a sheet nobody could take the marks back off.
    # Stored opaquely; the shape is the editor's (see routes/score.py).
    edit_doc: Mapped[dict | None] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql"), nullable=True
    )
    # What that edit was drawn over. Reopening on the song's current file
    # instead would replay the markings onto a sheet they were never placed
    # against, the moment any other week replaced it. NULL means "the song's
    # own file", which is true of every edit made before this column existed.
    edit_source_uri: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=dt.datetime.utcnow, nullable=False)
    updated_at: Mapped[dt.datetime] = mapped_column(
        DateTime, default=dt.datetime.utcnow, onupdate=dt.datetime.utcnow, nullable=False
    )

    team: Mapped["Team"] = relationship(back_populates="scores", foreign_keys=[team_id])
    uploader: Mapped["User"] = relationship(back_populates="uploaded_scores")
    song: Mapped["Song | None"] = relationship(back_populates="usages")
    conti: Mapped["Conti | None"] = relationship(
        primaryjoin="Score.conti_id == Conti.id",
        foreign_keys=[conti_id],
        viewonly=True,
    )

    @property
    def week_of(self) -> dt.date | None:
        return self.conti.week_of if self.conti is not None else None


# The only values ck_conti_posts_season accepts; NULL means "no season". Stored
# as ASCII keys so a change of the Korean display name never touches the data.
CONTI_POST_SEASONS: tuple[str, ...] = ("easter", "wheat_harvest", "thanksgiving", "christmas")


# The only values ck_conti_post_reports_reason accepts.
CONTI_POST_REPORT_REASONS: tuple[str, ...] = ("ad", "abuse", "personal_info", "other")


class ContiPost(Base):
    """A conti shared to the community board.

    Deliberately carries no church_id / team_id: the board's reader must not be
    able to reach a church through a post, and the author's account (not their
    team) is the only thing that outlives deletion of either.
    """

    __tablename__ = "conti_posts"
    __table_args__ = (
        CheckConstraint(
            "season IS NULL OR season IN ('easter', 'wheat_harvest', 'thanksgiving', 'christmas')",
            name="ck_conti_posts_season",
        ),
        Index("ix_conti_posts_worship_date", "worship_date"),
        Index("ix_conti_posts_season_worship_date", "season", "worship_date"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    # SET NULL: withdrawal deletes the account row with a Core DELETE, and the
    # post must outlive it as "withdrawn user" content.
    author_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", name="fk_conti_posts_author_id_users"),
        nullable=True,
        index=True,
    )
    title: Mapped[str] = mapped_column(String(100), nullable=False)
    worship_date: Mapped[dt.date] = mapped_column(Date, nullable=False)
    season: Mapped[str | None] = mapped_column(String(32), nullable=True)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=naive_utc_now, nullable=False)
    # NULL = shown. Set once, by the report that meets the threshold; never cleared here.
    hidden_at: Mapped[dt.datetime | None] = mapped_column(DateTime, nullable=True)
    # NULL = up. Set once, by its author taking it down; the row and its songs
    # and reports stay.
    removed_at: Mapped[dt.datetime | None] = mapped_column(DateTime, nullable=True)

    author: Mapped["User | None"] = relationship()
    songs: Mapped[list["ContiPostSong"]] = relationship(
        back_populates="post",
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="ContiPostSong.order_no",
    )


class ContiPostSong(Base):
    """A song title copied onto a post -- no FK to songs/scores on purpose, so
    deleting or renaming the original never reaches what was shared."""

    __tablename__ = "conti_post_songs"
    __table_args__ = (UniqueConstraint("post_id", "order_no", name="uq_conti_post_songs_post_order"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    post_id: Mapped[str] = mapped_column(
        ForeignKey("conti_posts.id", ondelete="CASCADE", name="fk_conti_post_songs_post_id_conti_posts"),
        nullable=False,
    )
    order_no: Mapped[int] = mapped_column(nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)

    post: Mapped["ContiPost"] = relationship(back_populates="songs")


class ContiPostReport(Base):
    """One account's report of one post. Carries no team: the threshold reads the
    reporter's memberships at the moment it judges."""

    __tablename__ = "conti_post_reports"
    __table_args__ = (
        UniqueConstraint("post_id", "reporter_id", name="uq_conti_post_reports_post_reporter"),
        CheckConstraint(
            "reason IN ('ad', 'abuse', 'personal_info', 'other')",
            name="ck_conti_post_reports_reason",
        ),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    post_id: Mapped[str] = mapped_column(
        ForeignKey(
            "conti_posts.id", ondelete="CASCADE", name="fk_conti_post_reports_post_id_conti_posts"
        ),
        nullable=False,
    )
    # SET NULL: a withdrawn reporter still counts as one person who reported.
    reporter_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL", name="fk_conti_post_reports_reporter_id_users"),
        nullable=True,
        index=True,
    )
    reason: Mapped[str] = mapped_column(String(32), nullable=False)
    created_at: Mapped[dt.datetime] = mapped_column(DateTime, default=naive_utc_now, nullable=False)
