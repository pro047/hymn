import { Link } from "react-router-dom";

import { logout } from "../api/client";
import AppHeader from "../components/app-header";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { useUpcomingSunday } from "../features/home/hooks/use-upcoming-sunday";
import { useMyTeams } from "../features/team/hooks/use-my-teams";
import { useWeekScores } from "../features/team/hooks/use-week-scores";
import { alertMessageOf } from "../lib/api-error";
import { roleLabel, teamPaths, weekDayLabel } from "../lib/teams";

// The whole card is one link and holds no button: a button inside an anchor
// is two controls for one click, and everything editable lives in the team.
function TeamCard({ team, weekOf }) {
  const { status, scores } = useWeekScores(team.id, weekOf);

  return (
    <Link
      to={teamPaths.conti(team.id, weekOf)}
      className="block rounded-lg border border-stone-200 bg-white p-4 hover:border-stone-400"
    >
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold text-stone-950">{team.name}</h2>
        <span className="rounded-full border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600">
          {roleLabel(team.role)}
        </span>
      </div>
      <p className="mt-1 text-xs text-stone-500">
        {team.churchName} · 이번 주 {weekDayLabel(weekOf)}
      </p>
      {status === "ready" && scores.length > 0 ? (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-stone-800">
          {scores.map((score) => (
            <li key={score.id}>{score.title}</li>
          ))}
        </ol>
      ) : status === "ready" ? (
        <p className="mt-3 text-sm text-stone-500">이번 주 콘티가 아직 비었습니다</p>
      ) : status === "error" || status === "notFound" ? (
        <p className="mt-3 text-sm text-stone-500">곡을 불러오지 못했습니다.</p>
      ) : null}
    </Link>
  );
}

export default function MainPage() {
  const { status, teams, error } = useMyTeams();
  const weekOf = useUpcomingSunday();

  return (
    <div className="min-h-screen bg-white text-stone-900">
      <AppHeader
        actions={
          <>
            <Button type="button" variant="outline" size="sm" asChild>
              <Link to="/account">마이페이지</Link>
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={logout}>
              로그아웃
            </Button>
          </>
        }
      />
      <main className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 sm:px-6 lg:px-8">
        {status === "loading" ? <p className="text-sm text-stone-500">불러오는 중…</p> : null}
        {status === "error" ? (
          <Alert variant="destructive">
            <AlertTitle>요청 실패</AlertTitle>
            <AlertDescription>{alertMessageOf(error)}</AlertDescription>
          </Alert>
        ) : null}
        {status === "ready" && teams.length === 0 ? (
          <div className="space-y-1 text-sm text-stone-600">
            <p>아직 속한 팀이 없습니다.</p>
            <p>
              받은 초대 코드가 있으면{" "}
              <Link to="/account" className="font-medium underline underline-offset-2">
                마이페이지
              </Link>
              에서 합류하세요.
            </p>
          </div>
        ) : null}
        {teams.map((team) => (
          <TeamCard key={team.id} team={team} weekOf={weekOf} />
        ))}
      </main>
    </div>
  );
}
