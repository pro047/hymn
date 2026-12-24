import { Link, Navigate } from "react-router-dom";

import AppShell from "../components/app-shell";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { useUpcomingSunday } from "../features/home/hooks/use-upcoming-sunday";
import { useMyTeams } from "../features/team/hooks/use-my-teams";
import { useWeekScores } from "../features/team/hooks/use-week-scores";
import { alertMessageOf } from "../lib/api-error";
import { rememberedTeamId } from "../lib/last-team";
import { pickTabTeam } from "../lib/mobile-nav";
import { roleLabel, teamPaths, weekDayLabel } from "../lib/teams";
import { useIsNarrow } from "../lib/use-is-narrow";

// The whole card is one link and holds no button: a button inside an anchor
// is two controls for one click, and everything editable lives in the team.
function TeamCard({ team, weekOf }) {
  const { status, scores } = useWeekScores(team.id, weekOf);

  return (
    <Link
      to={teamPaths.conti(team.id, weekOf)}
      className="block rounded-lg border border-line bg-panel p-4 hover:border-line-2"
    >
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold text-ink">{team.name}</h2>
        <span className="rounded-full border border-line px-2 py-0.5 text-meta text-ink-2">
          {roleLabel(team.role)}
        </span>
      </div>
      <p className="mt-1 text-xs text-muted">
        {team.churchName} · 이번 주 {weekDayLabel(weekOf)}
      </p>
      {status === "ready" && scores.length > 0 ? (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-ink-2">
          {scores.map((score) => (
            <li key={score.id}>{score.title}</li>
          ))}
        </ol>
      ) : status === "ready" ? (
        <p className="mt-3 text-sm text-muted">이번 주 콘티가 아직 비었습니다</p>
      ) : status === "error" || status === "notFound" ? (
        <p className="mt-3 text-sm text-muted">곡을 불러오지 못했습니다.</p>
      ) : null}
    </Link>
  );
}

function NoTeam({ isNarrow }) {
  if (isNarrow) {
    return (
      <div className="space-y-2">
        <p className="pb-2 text-title text-ink-2">아직 속한 팀이 없습니다.</p>
        <Button asChild className="w-full">
          <Link to="/create-team">팀 만들기</Link>
        </Button>
        <Button asChild variant="outline" className="w-full">
          <Link to="/account">초대 코드로 합류</Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-1 text-sm text-ink-2">
      <p>아직 속한 팀이 없습니다.</p>
      <p>
        <Link to="/create-team" className="font-medium underline underline-offset-2">
          팀 만들기
        </Link>
      </p>
      <p>
        받은 초대 코드가 있으면{" "}
        <Link to="/account" className="font-medium underline underline-offset-2">
          마이페이지
        </Link>
        에서 합류하세요.
      </p>
    </div>
  );
}

export default function MainPage() {
  const { status, teams, error } = useMyTeams();
  const weekOf = useUpcomingSunday();
  const isNarrow = useIsNarrow();

  // Below md the tabs do what the cards do, so the first screen is the conti
  // itself. Replaced, or Back would land here and be sent forward again.
  const firstTeam = isNarrow ? pickTabTeam(teams, null, rememberedTeamId()) : null;
  if (firstTeam) return <Navigate to={teamPaths.conti(firstTeam.id, weekOf)} replace />;

  return (
    <AppShell
      teams={teams}
      teamsStatus={status}
      weekOf={weekOf}
      crumb={<span className="font-medium text-ink">메인</span>}
    >
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 px-4 py-6">
        {status === "loading" ? <p className="text-sm text-muted">불러오는 중…</p> : null}
        {status === "error" ? (
          <Alert variant="destructive">
            <AlertTitle>요청 실패</AlertTitle>
            <AlertDescription>{alertMessageOf(error)}</AlertDescription>
          </Alert>
        ) : null}
        {status === "ready" && teams.length === 0 ? <NoTeam isNarrow={isNarrow} /> : null}
        {teams.map((team) => (
          <TeamCard key={team.id} team={team} weekOf={weekOf} />
        ))}
      </div>
    </AppShell>
  );
}
