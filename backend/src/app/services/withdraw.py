"""An account deleting itself, and what that does to each of its teams."""

import os
from collections.abc import Sequence
from dataclasses import dataclass
from enum import Enum

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models import Church, Membership, Team, User
from app.services.team import team_church_label

# The name routes/score.py reads, spelled again so a service does not import a
# route module. A test holds the two together.
ANONYMOUS_SCORES_CHURCH_ENV = "ANONYMOUS_SCORES_CHURCH_ID"


@dataclass(frozen=True)
class TeamStanding:
    """One team the account belongs to, read under the team row's lock."""

    team_id: str
    team_name: str
    church_id: str
    church_label: str
    my_role: str  # "leader" | "member"
    member_count: int  # memberships in the team, me included
    leader_count: int  # leaders in the team, me included if I lead


class TeamOutcome(Enum):
    DELETE_TEAM = "delete_team"
    LEAVE = "leave"
    HANDOVER_REQUIRED = "leader_handover_required"
    PROTECTED = "protected_team"


Blocking = tuple[tuple[TeamStanding, TeamOutcome], ...]


@dataclass(frozen=True)
class WithdrawalPlan:
    delete_team_ids: tuple[str, ...]
    leave_team_ids: tuple[str, ...]
    blocking: Blocking


class WithdrawalBlockedError(Exception):
    """At least one team has to be sorted out first. Nothing was written."""

    def __init__(self, blocking: Blocking) -> None:
        super().__init__("withdrawal blocked")
        self.blocking = blocking


class AccountGoneError(Exception):
    """The users row vanished before the lock was taken (a second withdraw won)."""


def team_outcome(standing: TeamStanding, protected_church_id: str | None) -> TeamOutcome:
    """What withdrawing does to one team.

    A team of one goes with its account, unless it belongs to the church whose
    tablets read GET /scores without a token. With no such church configured
    there is nothing to protect.
    """
    if standing.member_count == 1:
        if standing.church_id == protected_church_id:
            return TeamOutcome.PROTECTED
        return TeamOutcome.DELETE_TEAM
    if standing.my_role == "leader" and standing.leader_count == 1:
        return TeamOutcome.HANDOVER_REQUIRED
    return TeamOutcome.LEAVE


def plan_withdrawal(
    standings: Sequence[TeamStanding], protected_church_id: str | None
) -> WithdrawalPlan:
    """Sorts every team into delete, leave or blocking, keeping the given order."""
    judged = [(standing, team_outcome(standing, protected_church_id)) for standing in standings]
    return WithdrawalPlan(
        delete_team_ids=tuple(
            standing.team_id for standing, outcome in judged if outcome is TeamOutcome.DELETE_TEAM
        ),
        leave_team_ids=tuple(
            standing.team_id for standing, outcome in judged if outcome is TeamOutcome.LEAVE
        ),
        blocking=tuple(
            (standing, outcome)
            for standing, outcome in judged
            if outcome in (TeamOutcome.HANDOVER_REQUIRED, TeamOutcome.PROTECTED)
        ),
    )


def protected_church_id_from_env() -> str | None:
    """Read per call and trimmed, the way GET /scores reads it."""
    return os.getenv(ANONYMOUS_SCORES_CHURCH_ENV, "").strip() or None


def _locked_standings(session: Session, *, user_id: str) -> list[TeamStanding]:
    """Locks the account's teams and reads where it stands in each, oldest first.

    Team rows are locked in id order so that two withdrawals sharing teams
    cannot deadlock on them. Everything is read after the locks, with
    populate_existing: a lock alone does not refresh what the session holds.
    """
    team_ids = session.scalars(
        select(Membership.team_id).where(Membership.user_id == user_id)
    ).all()
    locked = session.scalars(
        select(Team.id).where(Team.id.in_(team_ids)).order_by(Team.id).with_for_update()
    ).all()

    counts = {
        team_id: (members, leaders)
        for team_id, members, leaders in session.execute(
            select(
                Membership.team_id,
                func.count(),
                func.count().filter(Membership.role == "leader"),
            )
            .where(Membership.team_id.in_(locked))
            .group_by(Membership.team_id)
        )
    }
    rows = session.execute(
        select(Membership, Team, Church)
        .join(Team, Team.id == Membership.team_id)
        .join(Church, Church.id == Team.church_id)
        .where(Membership.user_id == user_id, Team.id.in_(locked))
        .order_by(Membership.created_at, Membership.id)
        .execution_options(populate_existing=True)
    )
    return [
        TeamStanding(
            team_id=team.id,
            team_name=team.name,
            church_id=team.church_id,
            church_label=team_church_label(team, church),
            my_role=membership.role,
            member_count=counts[team.id][0],
            leader_count=counts[team.id][1],
        )
        for membership, team, church in rows
    ]


def withdraw_account(
    session: Session, *, user_id: str, protected_church_id: str | None
) -> WithdrawalPlan:
    """Deletes the account and the teams it was alone in. The caller commits.

    The account row is locked first: a join or a second withdrawal by the same
    account has to wait on it. Then the team rows, the lock every role change
    takes, so the verdict cannot be overtaken by a handover or a join.
    """
    locked_user = session.execute(
        select(User.id).where(User.id == user_id).with_for_update()
    ).scalar_one_or_none()
    if locked_user is None:
        raise AccountGoneError

    plan = plan_withdrawal(_locked_standings(session, user_id=user_id), protected_church_id)
    if plan.blocking:
        raise WithdrawalBlockedError(plan.blocking)

    # Core deletes: the database cascades take the team's data, and the
    # account's remaining memberships and tokens, and null its uploader ids.
    if plan.delete_team_ids:
        session.execute(delete(Team).where(Team.id.in_(plan.delete_team_ids)))
    session.execute(delete(User).where(User.id == user_id))
    session.flush()
    return plan
