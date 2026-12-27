import datetime as dt
import secrets
import uuid

from sqlalchemy import case, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Church, Membership, Team, User, generate_join_code
from app.services.song import normalize_title

DEFAULT_TEAM_NAME = "찬양팀"

# churches.name of a church picked from Kakao: NOT NULL is kept, and the place
# name is never stored (Kakao's terms), so the column holds "" for those rows.
KAKAO_CHURCH_NAME = ""

# Rendered straight to the user, like the other services' messages.
TEAM_CHOICE_REQUIRED_MESSAGE = "팀을 골라야 합니다."


class InvalidJoinCodeError(Exception):
    """No code, or the wrong one, for a team that already exists.

    Lives here rather than in services.auth because both signup and
    POST /teams/join raise it, and auth already imports this module.
    """


class AlreadyMemberError(Exception):
    """The account already holds a membership in the team it tried to join."""

    def __init__(self, team_id: str):
        super().__init__(team_id)
        self.team_id = team_id


class ChurchNotFoundError(Exception):
    """`existing` named a church the caller has no team in (or no such church)."""


class TeamChoiceRequiredError(Exception):
    """The account belongs to more than one team and the request named none."""


class CannotHandOverToSelfError(Exception):
    """The leader named their own account as the next leader."""


class NotTeamLeaderError(Exception):
    """Read under the team's lock, the caller no longer leads the team."""


class HandoverTargetNotFoundError(Exception):
    """The named account holds no membership in the team (or does not exist)."""


class HandoverTargetAlreadyLeaderError(Exception):
    """The named account already leads the team."""


class HandoverTeamGoneError(Exception):
    """The team's row was deleted after the request had been let in."""


def default_team_of(session: Session, church_id: str) -> Team | None:
    """The church's default team, or None if it has none.

    One definition for the anonymous list, invite-code joins and the migration,
    so they cannot disagree about which team a church's data lives in.
    """
    return (
        session.query(Team)
        .filter(Team.church_id == church_id, Team.is_default.is_(True))
        .first()
    )


def sole_membership(user: User) -> Membership | None:
    """The account's only membership, None for none, or raises for several.

    The one resolver the unprefixed legacy routes and /auth/me may use. Picking
    "the first" of several would answer with another team's data and call it
    200, so more than one is an error the caller has to resolve by naming a team.
    """
    memberships = user.memberships
    if not memberships:
        return None
    if len(memberships) > 1:
        raise TeamChoiceRequiredError
    return memberships[0]


def oldest_membership(user: User) -> Membership | None:
    """The earliest membership, for the token placeholder and the login body.

    Never a data scope: nothing that reads or writes a team's rows may use it.
    """
    return user.memberships[0] if user.memberships else None


def membership_in(session: Session, *, user_id: str, team_id: str) -> Membership | None:
    return (
        session.query(Membership)
        .filter(Membership.user_id == user_id, Membership.team_id == team_id)
        .first()
    )


def my_teams(session: Session, *, user_id: str) -> list[tuple[Membership, Team, Church]]:
    """Every membership with its team and church, oldest membership first."""
    rows = (
        session.query(Membership, Team, Church)
        .join(Team, Team.id == Membership.team_id)
        .join(Church, Church.id == Team.church_id)
        .filter(Membership.user_id == user_id)
        .order_by(Membership.created_at, Membership.id)
        .all()
    )
    return [(membership, team, church) for membership, team, church in rows]


def team_members(session: Session, *, team_id: str) -> list[tuple[Membership, User]]:
    """Every membership of the team with its account: leaders first, then by
    joined time (memberships.created_at), then membership id."""
    # The role order is spelled out rather than left to the Postgres enum
    # declaration order, which a later migration could change silently.
    rows = (
        session.query(Membership, User)
        .join(User, User.id == Membership.user_id)
        .filter(Membership.team_id == team_id)
        .order_by(
            case((Membership.role == "leader", 0), else_=1),
            Membership.created_at,
            Membership.id,
        )
        .all()
    )
    return [(membership, user) for membership, user in rows]


def handover_refusal(caller_role: str | None, target_role: str | None) -> type[Exception] | None:
    """Which refusal applies, or None when the handover may proceed.

    The caller is judged first, so someone who does not lead the team learns
    nothing about the account they named.
    """
    if caller_role != "leader":
        return NotTeamLeaderError
    if target_role is None:
        return HandoverTargetNotFoundError
    if target_role == "leader":
        return HandoverTargetAlreadyLeaderError
    return None


def hand_over_leadership(
    session: Session, *, team_id: str, from_user_id: str, to_user_id: str
) -> None:
    """Makes to_user the team's leader and from_user a member. The caller commits.

    Every path that changes a role in a team must take that team's row FOR
    UPDATE first, so that such changes happen one at a time. The memberships are
    then re-read with populate_existing: the verdict must not depend on what the
    caller's session already holds, which a lock alone would not refresh.
    """
    if from_user_id == to_user_id:
        raise CannotHandOverToSelfError

    locked = session.execute(
        select(Team.id).where(Team.id == team_id).with_for_update()
    ).scalar_one_or_none()
    if locked is None:
        raise HandoverTeamGoneError

    rows = session.scalars(
        select(Membership)
        .where(
            Membership.team_id == team_id,
            Membership.user_id.in_((from_user_id, to_user_id)),
        )
        .execution_options(populate_existing=True)
    )
    memberships = {membership.user_id: membership for membership in rows}
    caller = memberships.get(from_user_id)
    target = memberships.get(to_user_id)
    refusal = handover_refusal(
        caller.role if caller else None, target.role if target else None
    )
    if refusal is not None:
        raise refusal

    target.role = "leader"
    caller.role = "member"
    session.flush()


def _codes_match(offered: str, stored: str) -> bool:
    """Bytes through compare_digest: the code is a shared secret, and the str
    form raises TypeError on non-ASCII input a caller can put in this field."""
    return secrets.compare_digest(offered.encode("utf-8"), stored.encode("utf-8"))


def join_team_by_code(
    session: Session, *, user: User, join_code: str
) -> tuple[Membership, Team, Church]:
    """Adds the account to the team that owns `join_code`, as a member.

    The caller commits. The code is globally unique, so no church name is
    needed to find the team.
    """
    team = session.query(Team).filter(Team.join_code == join_code).first()
    if team is None:
        raise InvalidJoinCodeError
    # Read before the savepoint, whose rollback may expire the row.
    team_id = team.id
    if membership_in(session, user_id=user.id, team_id=team_id) is not None:
        raise AlreadyMemberError(team_id)

    # team= as well as team_id=: the session does not autoflush, so a pending
    # row built from the id alone has team None until the commit.
    membership = Membership(user_id=user.id, team_id=team_id, team=team, role="member")
    try:
        # A savepoint, so two concurrent joins cost one INSERT and not the
        # whole transaction.
        with session.begin_nested():
            session.add(membership)
    except IntegrityError as exc:
        raise AlreadyMemberError(team_id) from exc
    return membership, team, team.church


def rotate_team_join_code(session: Session, team: Team) -> str:
    """Retires the team's code and returns the new one. The caller commits.

    Returned from the local: commit() expires every loaded attribute, so
    reading team.join_code afterwards would cost another SELECT.
    """
    code = generate_join_code()
    team.join_code = code
    return code


def team_church_label(team: Team, church: Church) -> str:
    """The church name to show for a team: what its people typed, else the church row's."""
    return team.church_name or church.name or ""


def resolve_church(session: Session, *, user: User, choice, church_name: str) -> Church:
    """The church row this new team will sit under, creating it when needed.

    Three ways in, and none of them looks a church up by name: a name is not a
    key any more, so two congregations with one name stay two rows.
    """
    if choice.kind == "kakao":
        # ON CONFLICT DO NOTHING + re-SELECT: two people picking one place at
        # the same moment both get the same row, and neither sees an error.
        # The first writer's URL stays; it is never overwritten.
        session.execute(
            pg_insert(Church.__table__)
            .values(
                id=str(uuid.uuid4()),
                name=KAKAO_CHURCH_NAME,
                kakao_place_id=choice.place_id,
                kakao_place_url=choice.place_url,
                join_code=generate_join_code(),
                timezone="Asia/Seoul",
                created_at=dt.datetime.now(dt.UTC).replace(tzinfo=None),
            )
            .on_conflict_do_nothing(index_elements=["kakao_place_id"])
        )
        return session.query(Church).filter(Church.kakao_place_id == choice.place_id).one()

    if choice.kind == "manual":
        church = Church(
            name=church_name,
            address=choice.address,
            name_key=normalize_title(church_name),
            kakao_place_id=None,
        )
        session.add(church)
        return church

    church = (
        session.query(Church)
        .join(Team, Team.church_id == Church.id)
        .join(Membership, Membership.team_id == Team.id)
        .filter(Church.id == choice.church_id, Membership.user_id == user.id)
        .first()
    )
    if church is None:
        raise ChurchNotFoundError
    return church


def create_team(
    session: Session, *, user: User, choice, church_name: str, team_name: str
) -> tuple[Membership, Team, Church]:
    """A new team under the chosen church, with the caller as its leader.

    Never the church's default team: is_default is what the anonymous
    GET /scores serves, and a team anyone can create must not take that over.
    The caller commits.
    """
    church = resolve_church(session, user=user, choice=choice, church_name=church_name)
    team = Team(church=church, name=team_name, church_name=church_name, is_default=False)
    # team= as well as team_id=: the session does not autoflush, so a pending
    # row built from the id alone has team None until the commit.
    membership = Membership(user_id=user.id, team=team, role="leader")
    session.add_all([team, membership])
    return membership, team, church
