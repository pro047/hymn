"""Withdrawal racing the other writers of a team, with real commits.

Reproduced without threads, the way test_team_leader_handover does it: two
Sessions that commit for real, arranged into one exact interleaving, and a
fixture that removes what they committed (the church takes its teams and their
memberships; the accounts are removed by address).

The service is read off its module (not imported by name), so a missing piece
fails the test that needs it instead of the whole file.
"""

import importlib
from uuid import uuid4

import psycopg2.errors
import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.models import Church, Membership, Team, User
from app.services import team as team_service

RACE_CHURCH = "Withdraw Race Church"
RACE_EMAILS = ("withdraw-race-a@example.com", "withdraw-race-b@example.com", "withdraw-race-c@example.com")

JOIN_SQL = text(
    "INSERT INTO memberships (id, user_id, team_id, role, created_at) "
    "VALUES (:id, :user_id, :team_id, 'member', now())"
)


def _service():
    return importlib.import_module("app.services.withdraw")


def _build(engine, roles: dict[str, str | None]) -> dict[str, str]:
    """Commits a church, team T and accounts a, b, c; `roles` gives each one's
    membership in T (None: an account outside the team)."""
    with Session(bind=engine) as setup:
        church = Church(name=RACE_CHURCH, address="Seoul")
        setup.add(church)
        setup.flush()
        team = Team(church_id=church.id, name="찬양팀", is_default=True)
        users = {
            key: User(email=email, name=key, password_hash="x")
            for key, email in zip("abc", RACE_EMAILS, strict=True)
        }
        setup.add(team)
        setup.add_all(users.values())
        setup.flush()
        setup.add_all(
            Membership(user_id=users[key].id, team_id=team.id, role=role)
            for key, role in roles.items()
            if role is not None
        )
        setup.commit()
        return {"team": team.id, "church": church.id, **{key: user.id for key, user in users.items()}}


@pytest.fixture()
def race(engine):
    """A builder for committed race data, and the clean-up after it."""
    yield lambda roles: _build(engine, roles)
    with Session(bind=engine) as cleanup:
        cleanup.query(Church).filter(Church.name == RACE_CHURCH).delete()
        cleanup.query(User).filter(User.email.in_(RACE_EMAILS)).delete()
        cleanup.commit()


def _committed_roles(engine, team_id: str) -> dict[str, str]:
    with Session(bind=engine) as check:
        rows = check.execute(
            select(Membership.user_id, Membership.role).where(Membership.team_id == team_id)
        ).all()
        return {user_id: role for user_id, role in rows}


def _committed_count(engine, model, *where) -> int:
    with Session(bind=engine) as check:
        return check.scalar(select(func.count()).select_from(model).where(*where))


# AC-16
def test_a_withdrawal_should_wait_for_a_team_row_another_role_change_holds_AC_16(engine, race):
    ids = race({"a": "leader", "b": "member", "c": None})
    with Session(bind=engine) as holder, Session(bind=engine) as worker:
        # Arrange — a handover (or any role change) holds the team row.
        holder.execute(text("SELECT id FROM teams WHERE id = :t FOR UPDATE"), {"t": ids["team"]})
        worker.execute(text("SET LOCAL lock_timeout = '200ms'"))

        # Act & Assert — the withdrawal queues on that row instead of deciding without it.
        with pytest.raises(OperationalError) as raised:
            _service().withdraw_account(worker, user_id=ids["b"], protected_church_id=None)
        assert isinstance(raised.value.orig, psycopg2.errors.LockNotAvailable)
        worker.rollback()
        holder.rollback()

    assert _committed_roles(engine, ids["team"]) == {ids["a"]: "leader", ids["b"]: "member"}
    assert _committed_count(engine, User, User.id == ids["b"]) == 1


# AC-16 — the same for a team the account is alone in, which it would delete.
def test_a_withdrawal_deleting_a_team_should_wait_for_its_row_lock_AC_16(engine, race):
    ids = race({"a": "leader", "b": None, "c": None})
    with Session(bind=engine) as holder, Session(bind=engine) as worker:
        # Arrange
        holder.execute(text("SELECT id FROM teams WHERE id = :t FOR UPDATE"), {"t": ids["team"]})
        worker.execute(text("SET LOCAL lock_timeout = '200ms'"))

        # Act & Assert
        with pytest.raises(OperationalError) as raised:
            _service().withdraw_account(worker, user_id=ids["a"], protected_church_id=None)
        assert isinstance(raised.value.orig, psycopg2.errors.LockNotAvailable)
        worker.rollback()
        holder.rollback()

    assert _committed_count(engine, Team, Team.id == ids["team"]) == 1
    assert _committed_roles(engine, ids["team"]) == {ids["a"]: "leader"}


# AC-17
def test_a_join_racing_a_withdrawal_that_deletes_the_team_should_fail_not_land_in_a_deleted_team_AC_17(
    engine, race
):
    ids = race({"a": "leader", "b": None, "c": None})
    with Session(bind=engine) as withdrawer, Session(bind=engine) as joiner:
        # Arrange — the withdrawal has locked and deleted the team, not yet committed.
        plan = _service().withdraw_account(withdrawer, user_id=ids["a"], protected_church_id=None)
        assert plan.delete_team_ids == (ids["team"],)

        # Act 1 — the join waits on the team row.
        joiner.execute(text("SET LOCAL lock_timeout = '200ms'"))
        with pytest.raises(OperationalError) as waited:
            joiner.execute(JOIN_SQL, {"id": str(uuid4()), "user_id": ids["b"], "team_id": ids["team"]})
        assert isinstance(waited.value.orig, psycopg2.errors.LockNotAvailable)
        joiner.rollback()

        # Act 2 — once the withdrawal commits, the same join finds no team.
        withdrawer.commit()
        with pytest.raises(IntegrityError) as refused:
            joiner.execute(JOIN_SQL, {"id": str(uuid4()), "user_id": ids["b"], "team_id": ids["team"]})
        assert isinstance(refused.value.orig, psycopg2.errors.ForeignKeyViolation)
        joiner.rollback()

    # Assert
    assert _committed_count(engine, Team, Team.id == ids["team"]) == 0
    assert _committed_count(engine, Membership, Membership.team_id == ids["team"]) == 0
    assert _committed_count(engine, User, User.id == ids["a"]) == 0
    assert _committed_count(engine, User, User.id == ids["b"]) == 1


# AC-18
def test_a_join_committed_before_the_withdrawal_locks_should_turn_delete_into_a_refusal_AC_18(engine, race):
    ids = race({"a": "leader", "b": None, "c": None})
    with Session(bind=engine) as withdrawer, Session(bind=engine) as joiner:
        # Arrange — the withdrawer has already read its membership while the
        # team was still a team of one. `primed` must stay bound: the identity
        # map keeps weak references, and a collected row would be read again
        # from the database, hiding whether the service re-reads it.
        primed = withdrawer.scalars(select(Membership).where(Membership.user_id == ids["a"])).all()
        assert [(row.team_id, row.role) for row in primed] == [(ids["team"], "leader")]
        primed_team = withdrawer.get(Team, ids["team"])
        assert primed_team is not None

        joiner.execute(JOIN_SQL, {"id": str(uuid4()), "user_id": ids["b"], "team_id": ids["team"]})
        joiner.commit()

        # Act
        service = _service()
        with pytest.raises(service.WithdrawalBlockedError) as raised:
            service.withdraw_account(withdrawer, user_id=ids["a"], protected_church_id=None)

        # Assert
        assert [(standing.team_id, outcome) for standing, outcome in raised.value.blocking] == [
            (ids["team"], service.TeamOutcome.HANDOVER_REQUIRED)
        ]
        assert all(row in withdrawer for row in primed)  # the references have to survive the call
        withdrawer.rollback()

    assert _committed_count(engine, Team, Team.id == ids["team"]) == 1
    assert _committed_roles(engine, ids["team"]) == {ids["a"]: "leader", ids["b"]: "member"}
    assert _committed_count(engine, User, User.id == ids["a"]) == 1


# AC-19
def test_a_handover_committed_first_should_leave_the_new_leader_unable_to_just_leave_AC_19(engine, race):
    ids = race({"a": "leader", "b": "member", "c": None})
    with Session(bind=engine) as winner, Session(bind=engine) as loser:
        # Arrange — B's session holds B as a member before A hands the team to B.
        primed = team_service.membership_in(loser, user_id=ids["b"], team_id=ids["team"])
        assert primed is not None
        assert primed.role == "member"

        team_service.hand_over_leadership(winner, team_id=ids["team"], from_user_id=ids["a"], to_user_id=ids["b"])
        winner.commit()

        # Act
        service = _service()
        with pytest.raises(service.WithdrawalBlockedError) as raised:
            service.withdraw_account(loser, user_id=ids["b"], protected_church_id=None)

        # Assert
        [(standing, outcome)] = raised.value.blocking
        assert outcome is service.TeamOutcome.HANDOVER_REQUIRED
        assert (standing.team_id, standing.my_role, standing.leader_count) == (ids["team"], "leader", 1)
        assert primed in loser  # the reference has to survive the call
        loser.rollback()

    assert _committed_roles(engine, ids["team"]) == {ids["a"]: "member", ids["b"]: "leader"}
    assert _committed_count(engine, User, User.id == ids["b"]) == 1
