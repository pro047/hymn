import secrets

from sqlalchemy import case
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Church, Membership, Team, User, generate_join_code

DEFAULT_TEAM_NAME = "찬양팀"

# Rendered straight to the user, like the other services' messages.
TEAM_CHOICE_REQUIRED_MESSAGE = "팀을 골라야 합니다."


class InvalidJoinCodeError(Exception):
    """No code, or the wrong one, for a team that already exists.

    Lives here rather than in services.auth because both signup and
    POST /teams/join raise it, and auth already imports this module.
    """


class AlreadyMemberError(Exception):
    """The account already holds a membership in the team it tried to join."""


class TeamChoiceRequiredError(Exception):
    """The account belongs to more than one team and the request named none."""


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


def create_default_team(session: Session, church: Church) -> Team:
    """Adds a default team under a fresh uuid, never the church's own id.

    Reusing the church id would make a query that filters by church_id instead
    of team_id pass every test on a new church, hiding the isolation bug.
    """
    # Linked through the relationship, not church_id: a church not yet flushed
    # has no id to copy.
    team = Team(church=church, name=DEFAULT_TEAM_NAME, is_default=True)
    session.add(team)
    return team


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


def _codes_match(offered: str, stored: str) -> bool:
    """Bytes through compare_digest: the code is a shared secret, and the str
    form raises TypeError on non-ASCII input a caller can put in this field."""
    return secrets.compare_digest(offered.encode("utf-8"), stored.encode("utf-8"))


def team_of_church_by_code(church: Church, join_code: str | None) -> Team:
    """The church's team that this code opens, or raises.

    Every team is compared rather than stopping at the first hit, so the time
    taken does not say which team matched or how many there are.
    """
    matched: Team | None = None
    if join_code:
        for team in church.teams:
            if _codes_match(join_code, team.join_code) and matched is None:
                matched = team
    if matched is None:
        raise InvalidJoinCodeError
    return matched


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
    if membership_in(session, user_id=user.id, team_id=team.id) is not None:
        raise AlreadyMemberError

    # team= as well as team_id=: the session does not autoflush, so a pending
    # row built from the id alone has team None until the commit.
    membership = Membership(user_id=user.id, team_id=team.id, team=team, role="member")
    try:
        # A savepoint, so two concurrent joins cost one INSERT and not the
        # whole transaction.
        with session.begin_nested():
            session.add(membership)
    except IntegrityError as exc:
        raise AlreadyMemberError from exc
    return membership, team, team.church


def rotate_team_join_code(session: Session, team: Team) -> str:
    """Retires the team's code and returns the new one. The caller commits.

    Returned from the local: commit() expires every loaded attribute, so
    reading team.join_code afterwards would cost another SELECT.
    """
    code = generate_join_code()
    team.join_code = code
    return code
