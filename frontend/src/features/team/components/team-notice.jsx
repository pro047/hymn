import { Link } from "react-router-dom";

import { Button } from "../../../components/ui/button";
import { teamPaths } from "../../../lib/teams";
import { useUpcomingSunday } from "../../home/hooks/use-upcoming-sunday";

// Same words for "not your team" and "no such team": the server answers both
// with one 404, and the screen must not tell them apart either.
export function TeamDenied() {
  return (
    <div role="alert" className="mx-auto max-w-md space-y-3 px-4 py-12 text-center">
      <p className="text-sm text-stone-700">
        이 팀의 화면을 볼 수 없습니다. 속한 팀인지 확인해 주세요.
      </p>
      <Button type="button" variant="outline" size="sm" asChild>
        <Link to="/">메인으로</Link>
      </Button>
    </div>
  );
}

// For a member on a leader's screen: said in words, with the way back to the
// one screen they may use, instead of a silent redirect.
export function LeaderOnlyNotice({ message, teamId }) {
  const weekOf = useUpcomingSunday();
  return (
    <div className="mx-auto max-w-md space-y-3 px-4 py-12 text-center">
      <p className="text-sm text-stone-700">{message}</p>
      <Button type="button" variant="outline" size="sm" asChild>
        <Link to={teamPaths.conti(teamId, weekOf)}>이 팀 콘티로</Link>
      </Button>
    </div>
  );
}
