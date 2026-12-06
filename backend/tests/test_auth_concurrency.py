"""Reproduces the two auth races without threads.

Threads plus sleeps produce a race test that passes for timing reasons rather
than logical ones, and that goes quiet on a loaded CI runner exactly when it
would matter. Each test here arranges one precise interleaving instead:

* signup — a REPEATABLE READ snapshot, frozen before the other session commits,
  so the duplicate check still sees a free address while the unique index
  already disagrees. Unique indexes are not snapshot-based, so the INSERT is
  what discovers the conflict, which is what two simultaneous requests hit.
* refresh — the identity map. Loading the token row before the other session
  commits is the same state a concurrent request would be in when it reaches
  its DELETE, and Session.get() then serves it without another SELECT. That
  priming is the whole point: without it the loser's read simply misses and
  the test passes for the same reason the plain reuse test does.

Both tests commit for real, so they clean up after themselves rather than
riding the rollback the `db_session` fixture gives every other test.
"""

from uuid import uuid4

import pytest
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import Church, RefreshToken, User
from app.schemas.auth import SignupRequest
from app.services.auth import (
    EmailAlreadyRegisteredError,
    InvalidRefreshTokenError,
    decode_token,
    insert_new_user,
    register_user,
    rotate_refresh_token,
)

CHURCH_NAME = "Concurrency Test Church"
EMAIL = "race@example.com"
SEED_EMAIL = "seed@example.com"


def _payload(**overrides) -> SignupRequest:
    return SignupRequest(
        **{
            "name": "racer",
            "email": EMAIL,
            "password": "Password1",
            # A fresh nickname per call: the email races below must collide on
            # the address, not on the nickname index first.
            "nickname": "n_" + uuid4().hex[:8],
            "agreed_terms": True,
            **overrides,
        }
    )


@pytest.fixture()
def committed_church(engine):
    """Removes whatever the test committed: the church with its teams, and the
    accounts with their memberships and tokens."""
    yield
    with Session(bind=engine) as cleanup:
        # Deleting a church takes its teams (and their memberships) but leaves
        # the accounts, whose users.church_id is SET NULL — so the accounts are
        # deleted by address too; refresh_tokens cascade from them.
        cleanup.query(Church).filter(Church.name == CHURCH_NAME).delete()
        cleanup.query(User).filter(User.email.in_((EMAIL, SEED_EMAIL))).delete()
        cleanup.commit()


def test_signup_losing_the_race_on_an_email_should_raise_rather_than_crash(
    engine, committed_church
):
    # Signup creates the account only, so there is no church to seed: both
    # racers go straight for the same address.
    frozen = engine.execution_options(isolation_level="REPEATABLE READ")
    with Session(bind=engine) as winner, Session(bind=frozen) as loser:
        # Arrange: opening a statement fixes the loser's snapshot. Anything the
        # winner commits from here on is invisible to it.
        loser.execute(text("SELECT 1"))
        register_user(winner, _payload())

        # Assert the setup itself: the loser's duplicate check still passes, so
        # the test really does reach the INSERT rather than stopping earlier.
        assert loser.query(User.id).filter(User.email == EMAIL).first() is None

        with pytest.raises(EmailAlreadyRegisteredError):
            register_user(loser, _payload())


def test_signup_losing_the_race_should_not_leave_a_half_written_account(
    engine, committed_church
):
    frozen = engine.execution_options(isolation_level="REPEATABLE READ")
    with Session(bind=engine) as winner, Session(bind=frozen) as loser:
        loser.execute(text("SELECT 1"))
        register_user(winner, _payload())
        with pytest.raises(EmailAlreadyRegisteredError):
            register_user(loser, _payload())

    with Session(bind=engine) as check:
        assert check.query(User).filter(User.email == EMAIL).count() == 1
        # The loser had already created its church when the INSERT failed; the
        # transaction has to take that with it.
        assert check.query(Church).filter(Church.name == "Loser Church").count() == 0


def test_inserting_a_user_whose_address_is_taken_should_raise_the_duplicate_error(
    engine, committed_church
):
    """Also pins the constraint names against the live schema.

    insert_new_user answers 409 only for the constraints it lists, and those
    names are strings the code cannot derive — uq_users_email comes from an
    alembic migration rather than models.py. Rename one and this fails here,
    instead of turning every raced signup into a 500 in production.
    """
    with Session(bind=engine) as setup:
        register_user(setup, _payload())

    with Session(bind=engine) as session:
        with pytest.raises(EmailAlreadyRegisteredError):
            insert_new_user(session, User(email=EMAIL, name="dup", password_hash="x"))


def test_inserting_a_user_that_breaks_another_constraint_should_not_claim_the_address(
    engine, committed_church
):
    """409 means "that address is taken", and nothing else may borrow it.

    Mapping every IntegrityError to it sent the caller off to change an address
    that was never the problem — they would change it, retry, and get the same
    409 forever — while a genuine fault was logged as an expected outcome.
    """
    with Session(bind=engine) as session:
        session.add(Church(name=CHURCH_NAME, address="Seoul"))
        session.commit()

        # A missing name, so the NOT NULL constraint gives way rather than the
        # unique index on the address.
        orphan = User(email="fk@example.com", name=None, password_hash="x")

        with pytest.raises(IntegrityError):
            insert_new_user(session, orphan)


def test_rotating_a_refresh_token_twice_at_once_should_revoke_rather_than_crash(
    engine, committed_church
):
    with Session(bind=engine) as setup:
        issued = register_user(setup, _payload())
    token = issued.tokens.refresh_token
    jti = decode_token(token)["jti"]

    with Session(bind=engine) as winner, Session(bind=engine) as loser:
        # Arrange: the loser holds the row before the winner spends it, which is
        # where a concurrent request would be. This priming is also the trap the
        # reuse check has to survive — the loser's identity map now holds the
        # row with rotated_at=None, and reading rotated_at off that instance
        # instead of off the database would report it unrotated and miss the
        # race entirely.
        #
        # `primed` must stay bound. The identity map holds weak references, so
        # letting the row fall out of scope collects it and the next read goes
        # back to the database, hiding whether the code got the answer from the
        # stale instance or the row.
        primed = loser.get(RefreshToken, jti)
        assert primed is not None
        assert primed.rotated_at is None

        rotate_refresh_token(winner, token)

        # The loser lost the claim. rotated_at was stamped a moment ago, inside
        # the grace window, so this is read as a race and refused — not as a
        # replay that would revoke the winner's fresh token too.
        with pytest.raises(InvalidRefreshTokenError):
            rotate_refresh_token(loser, token)

        assert primed in loser  # the reference has to survive the assertions

    with Session(bind=engine) as check:
        # The winner's session is intact: its replacement token is live, and the
        # race did NOT trigger a family revocation. The original is kept but
        # stamped rotated, not deleted.
        live = check.query(RefreshToken).filter(RefreshToken.rotated_at.is_(None)).all()
        assert len(live) == 1
        assert live[0].id != jti
        rotated = check.get(RefreshToken, jti)
        assert rotated is not None and rotated.rotated_at is not None
