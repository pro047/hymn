import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert";
import { TeamDenied } from "../../team/components/team-notice";
import { useWeekScores } from "../../team/hooks/use-week-scores";

// A member's W10: the week's sheets in the server's order and nothing to
// press. It reads the team's score list, the one list a member may read; the
// per-week conti route is the leader's editor and answers a member 403.
export default function MemberContiView({ teamId, weekOf }) {
  const { status, scores, error } = useWeekScores(teamId, weekOf);

  if (status === "notFound") return <TeamDenied />;

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-base font-semibold tracking-tight text-stone-950">{weekOf} 콘티</h1>

      {status === "error" ? (
        <Alert variant="destructive">
          <AlertTitle>요청 실패</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {status === "loading" ? (
        <p className="text-sm text-stone-500">콘티를 불러오는 중…</p>
      ) : status === "ready" && scores.length === 0 ? (
        <div className="rounded-md border border-dashed border-stone-300 p-4 text-sm text-stone-500">
          아직 등록된 곡이 없습니다.
        </div>
      ) : (
        <ol className="space-y-6">
          {scores.map((score, index) => (
            <li key={score.id} className="space-y-2">
              {/* Text, not a button: a title opens nothing for a member. */}
              <p className="text-sm font-medium text-stone-800">
                {index + 1}. {score.title}
              </p>
              <img
                src={score.download_url ?? score.file_url}
                alt={score.title}
                className="w-full rounded-md border border-stone-200"
              />
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
