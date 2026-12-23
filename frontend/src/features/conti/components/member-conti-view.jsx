import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert";
import { isBlankSlot } from "../../../lib/blank-score";
import { TeamDenied } from "../../team/components/team-notice";
import { useWeekScores } from "../../team/hooks/use-week-scores";
import WeekHeading from "./week-heading";

// A member's W10: the week's sheets in the server's order and nothing to
// press. It reads the team's score list, the one list a member may read; the
// per-week conti route is the leader's editor and answers a member 403.
export default function MemberContiView({ teamId, weekOf }) {
  const { status, scores, error } = useWeekScores(teamId, weekOf);

  if (status === "notFound") return <TeamDenied />;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 sm:px-6 lg:px-8">
      <WeekHeading teamId={teamId} week={weekOf} weekOf={weekOf} />

      {status === "error" ? (
        <Alert variant="destructive">
          <AlertTitle>요청 실패</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {status === "loading" ? (
        <p className="text-sm text-muted">콘티를 불러오는 중…</p>
      ) : status === "ready" && scores.length === 0 ? (
        <div className="rounded-md border border-dashed border-line-2 p-4 text-sm text-muted">
          아직 등록된 곡이 없습니다.
        </div>
      ) : (
        <ol className="space-y-6">
          {scores.map((score, index) => (
            <li key={score.id} className="space-y-2">
              {/* Text, not a button: a title opens nothing for a member. */}
              <p className="text-sm font-medium text-ink-2">
                {index + 1}. {score.title}
              </p>
              {isBlankSlot(score) ? (
                <div className="flex aspect-[4/3] w-full items-center justify-center rounded-md border border-line bg-panel-2 text-sm text-muted">
                  악보 없음
                </div>
              ) : (
                <img
                  src={score.download_url ?? score.file_url}
                  alt={score.title}
                  className="w-full rounded-md border border-line"
                />
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
