import AppShell, { TeamAvatar } from "../../../components/app-shell";
import { findTeam } from "../../../lib/teams";
import { useUpcomingSunday } from "../../home/hooks/use-upcoming-sunday";
import { useMyTeams } from "../hooks/use-my-teams";
import { TeamDenied } from "./team-notice";

// The frame of every screen inside a team. Children are not rendered until
// GET /teams has answered: a child that mounts early sends its own data
// request for a team id nobody has checked yet.
export default function TeamLayout({ teamId, actions, children }) {
  const { status, teams } = useMyTeams();
  const weekOf = useUpcomingSunday();

  if (status === "loading") {
    return (
      <AppShell weekOf={weekOf}>
        <p className="px-4 py-8 text-body text-muted">불러오는 중…</p>
      </AppShell>
    );
  }

  const team = status === "ready" ? findTeam(teams, teamId) : null;
  if (status === "ready" && team === null) {
    return (
      <AppShell teams={teams} weekOf={weekOf}>
        <TeamDenied />
      </AppShell>
    );
  }

  // A failed GET /teams (status "error") keeps the leader's screens and lets
  // the server's 403/404 decide, as the old role check did for an unreadable
  // session. Only [팀 관리] stays hidden: it needs the team to be known.
  const role = team ? team.role : null;

  // Both default teams are called "찬양팀", so the church goes beside the name.
  const crumb = team ? (
    <>
      <TeamAvatar name={team.name} />
      <span className="font-medium text-ink">{team.name}</span>
      <span className="truncate text-meta text-muted">{team.churchName}</span>
    </>
  ) : null;

  return (
    <AppShell
      teams={teams}
      currentTeam={team}
      teamId={team ? null : teamId}
      role={role}
      weekOf={weekOf}
      crumb={crumb}
      actions={actions?.({ team, role })}
    >
      {children({ team, role })}
    </AppShell>
  );
}
