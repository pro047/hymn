import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "../../../components/ui/button";
import { shiftWeek, sundayOnOrBefore } from "../../../lib/board-post";
import { teamPaths } from "../../../lib/teams";

function WeekLink({ to, label, children }) {
  return (
    <Button variant="ghost" size="icon" asChild>
      <Link to={to} aria-label={label}>
        {children}
      </Link>
    </Button>
  );
}

// `week` is the address's day and decides where the links go; `weekOf` is what
// the title says. They differ until the server answers a mid-week address.
export default function WeekHeading({ teamId, week, weekOf }) {
  const sunday = sundayOnOrBefore(week);

  return (
    <div className="flex shrink-0 items-center gap-1">
      {sunday ? (
        <WeekLink to={teamPaths.conti(teamId, shiftWeek(sunday, -1))} label="이전 주">
          <ChevronLeft strokeWidth={1.5} />
        </WeekLink>
      ) : null}
      <h1 className="text-base font-semibold tracking-tight text-ink">{weekOf} 콘티</h1>
      {sunday ? (
        <WeekLink to={teamPaths.conti(teamId, shiftWeek(sunday, 1))} label="다음 주">
          <ChevronRight strokeWidth={1.5} />
        </WeekLink>
      ) : null}
    </div>
  );
}
