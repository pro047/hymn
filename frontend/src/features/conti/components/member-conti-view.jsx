import { Alert, AlertDescription, AlertTitle } from "../../../components/ui/alert";
import { isBlankSlot } from "../../../lib/blank-score";
import { useIsNarrow } from "../../../lib/use-is-narrow";
import { cn } from "../../../lib/utils";
import { TeamDenied } from "../../team/components/team-notice";
import { useWeekScores } from "../../team/hooks/use-week-scores";
import NarrowSong from "./narrow-song";
import WeekHeading from "./week-heading";

// A member's W10: the week's sheets in the server's order and nothing to
// press. It reads the team's score list, the one list a member may read; the
// per-week conti route is the leader's editor and answers a member 403.
export default function MemberContiView({ teamId, weekOf }) {
  const { status, scores, error, filedDays } = useWeekScores(teamId, weekOf);
  const isNarrow = useIsNarrow();

  if (status === "notFound") return <TeamDenied />;

  return (
    <div
      className={cn(
        "flex w-full flex-col",
        !isNarrow && "mx-auto max-w-6xl gap-4 px-4 py-8 sm:px-6 lg:px-8"
      )}
    >
      <WeekHeading teamId={teamId} day={weekOf} filedDays={filedDays} />

      {status === "error" ? (
        <Alert variant="destructive" className={isNarrow ? "m-4 w-auto" : undefined}>
          <AlertTitle>요청 실패</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {status === "loading" ? (
        <p className={cn("text-sm text-muted", isNarrow && "p-4")}>콘티를 불러오는 중…</p>
      ) : status === "ready" && scores.length === 0 ? (
        <div
          className={cn(
            "rounded-md border border-dashed border-line-2 p-4 text-sm text-muted",
            isNarrow && "m-4"
          )}
        >
          아직 등록된 곡이 없습니다.
        </div>
      ) : isNarrow ? (
        <ol className="divide-y divide-line">
          {scores.map((score, index) => (
            <li key={score.id}>
              <NarrowSong
                number={index + 1}
                title={score.title}
                imageUrl={score.download_url ?? score.file_url}
                isBlank={isBlankSlot(score)}
              />
            </li>
          ))}
        </ol>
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
