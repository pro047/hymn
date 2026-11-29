import pytest

from app.models import Membership, Team, User
from app.services import auth as auth_service


def _user() -> User:
    return User(
        id="00000000-0000-0000-0000-000000000001",
        email="a@b.c",
        name="tester",
    )


def test_issue_token_bundle_requires_auth_secret(monkeypatch, db_session):
    monkeypatch.delenv("AUTH_SECRET", raising=False)
    # only the call shape changes; the expectation (RuntimeError without AUTH_SECRET) stays
    user = _user()
    team = Team(
        id="00000000-0000-0000-0000-000000000002",
        church_id="00000000-0000-0000-0000-000000000003",
        name="t",
    )
    membership = Membership(user_id=user.id, team_id=team.id, team=team, role="leader")
    with pytest.raises(RuntimeError):
        auth_service.issue_token_bundle(db_session, user=user, membership=membership)


def test_decode_token_requires_auth_secret(monkeypatch):
    monkeypatch.delenv("AUTH_SECRET", raising=False)
    with pytest.raises(RuntimeError):
        auth_service.decode_token("some.jwt.token")
