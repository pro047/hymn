import { useEffect } from "react";

import AppShell from "../../../components/app-shell";
import TeamAvatar from "../../../components/team-avatar";
import { rememberTeam } from "../../../lib/last-team";
import { findTeam } from "../../../lib/teams";
import { useUpcomingSunday } from "../../home/hooks/use-upcoming-sunday";
import { useMyTeams } from "../hooks/use-my-teams";
import { TeamDenied } from "./team-notice";

// The frame of every screen inside a team. Children are not rendered until
// GET /teams has answered: a child that mounts early sends its own data
// request for a team id nobody has checked yet.
export default function TeamLayout({ teamId, actions, backToMy = false, children }) {
  const { status, teams } = useMyTeams();
  const weekOf = useUpcomingSunday();
  const team = status === "ready" ? findTeam(teams, teamId) : null;

  // Only a team found in the caller's own list is remembered.
  const openedTeamId = team?.id ?? null;
  useEffect(() => {
    if (openedTeamId) rememberTeam(openedTeamId);
  }, [openedTeamId]);

  if (status === "loading") {
    return (
      <AppShell teamsStatus={status} teamId={teamId} weekOf={weekOf} backToMy={backToMy}>
        <p className="px-4 py-8 text-body text-muted">불러오는 중…</p>
      </AppShell>
    );
  }

  if (status === "ready" && team === null) {
    return (
      <AppShell teams={teams} weekOf={weekOf} backToMy={backToMy}>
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
      backToMy={backToMy}
      crumb={crumb}
      actions={actions?.({ team, role })}
    >
      {children({ team, role })}
    </AppShell>
  );
}
