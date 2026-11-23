from sqlalchemy.orm import Session

from app.models import Church, Team

DEFAULT_TEAM_NAME = "찬양팀"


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
