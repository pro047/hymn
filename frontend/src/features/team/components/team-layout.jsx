import { Link } from "react-router-dom";

import { logout } from "../../../api/client";
import AppHeader from "../../../components/app-header";
import { Button } from "../../../components/ui/button";
import { findTeam, roleLabel, teamPaths } from "../../../lib/teams";
import { useUpcomingSunday } from "../../home/hooks/use-upcoming-sunday";
import { useMyTeams } from "../hooks/use-my-teams";
import { TeamDenied } from "./team-notice";

function MenuLink({ to, children }) {
  return (
    <Button type="button" variant="outline" size="sm" asChild>
      <Link to={to}>{children}</Link>
    </Button>
  );
}

// The frame of every screen inside a team. Children are not rendered until
// GET /teams has answered: a child that mounts early sends its own data
// request for a team id nobody has checked yet.
export default function TeamLayout({ teamId, children }) {
  const { status, teams } = useMyTeams();
  const weekOf = useUpcomingSunday();

  if (status === "loading") {
    return (
      <>
        <AppHeader />
        <p className="px-4 py-8 text-sm text-stone-500">불러오는 중…</p>
      </>
    );
  }

  const team = status === "ready" ? findTeam(teams, teamId) : null;
  if (status === "ready" && team === null) {
    return (
      <>
        <AppHeader left={<MenuLink to="/">메인</MenuLink>} />
        <main>
          <TeamDenied />
        </main>
      </>
    );
  }

  // A failed GET /teams (status "error") keeps the leader's screens and lets
  // the server's 403/404 decide, as the old role check did for an unreadable
  // session. Only [팀 관리] stays hidden: it needs the team to be known.
  const role = team ? team.role : null;
  const isMember = role === "member";

  const left = (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Link to="/" className="text-stone-500 underline underline-offset-2">
        메인
      </Link>
      {team ? (
        <>
          <span aria-hidden="true">›</span>
          <span className="font-semibold text-stone-950">{team.name}</span>
          <span className="rounded-full border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600">
            {roleLabel(team.role)}
          </span>
        </>
      ) : null}
    </div>
  );

  const actions = (
    <>
      <MenuLink to={teamPaths.conti(teamId, weekOf)}>콘티</MenuLink>
      {isMember ? null : <MenuLink to={teamPaths.library(teamId)}>보관함</MenuLink>}
      {role === "leader" ? <MenuLink to={teamPaths.manage(teamId)}>팀 관리</MenuLink> : null}
      <MenuLink to="/account">마이페이지</MenuLink>
      <Button type="button" variant="outline" size="sm" onClick={logout}>
        로그아웃
      </Button>
    </>
  );

  return (
    <>
      <AppHeader left={left} actions={actions} />
      <main>{children({ team, role })}</main>
    </>
  );
}
