import { Link } from "react-router-dom";

import { Card, CardContent } from "../../../components/ui/card";
import { teamPaths } from "../../../lib/teams";
import { useTeamUsageCount } from "../hooks/use-team-usage-count";

// W09. Shown from the team's data alone, so there is nothing to dismiss or
// remember: the first song put on a day retires it. Who sees it is the
// route's business.
export default function FirstUseGuide({ teamId, day, onFiledDays }) {
  const { status, count } = useTeamUsageCount(teamId, { day, onFiledDays });

  if (status !== "ready" || count !== 0) return null;

  return (
    <div className="mx-auto w-full max-w-6xl px-4 pt-6 sm:px-6 lg:px-8">
      <Card className="border-line">
        <CardContent className="space-y-2 pt-6 text-body text-ink-2">
          <h2 className="text-title font-medium text-ink">첫 콘티 만들기</h2>
          <ol className="list-decimal space-y-1 pl-5">
            <li>
              <Link
                to={teamPaths.library(teamId)}
                className="font-medium underline underline-offset-2"
              >
                보관함에서 첫 곡 올리기
              </Link>
            </li>
            <li>보관함에서 곡의 [콘티에 넣기] 누르기</li>
            <li>이 화면에서 곡 순서 확인하기</li>
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}
