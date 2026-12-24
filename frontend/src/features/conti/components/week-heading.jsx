import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "../../../components/ui/button";
import { contiTitle } from "../../../lib/conti-title";
import { shiftWeek, sundayOnOrBefore } from "../../../lib/board-post";
import { teamPaths } from "../../../lib/teams";
import { useIsNarrow } from "../../../lib/use-is-narrow";
import { cn } from "../../../lib/utils";

function WeekLink({ to, label, className, children }) {
  return (
    <Button variant="ghost" size="icon" className={className} asChild>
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
  const isNarrow = useIsNarrow();
  const linkClass = isNarrow ? "size-11 shrink-0" : undefined;

  return (
    <div
      className={cn(
        "flex shrink-0 items-center",
        isNarrow ? "sticky top-0 z-10 h-12 border-b border-line bg-panel px-1" : "gap-1"
      )}
    >
      {sunday ? (
        <WeekLink
          to={teamPaths.conti(teamId, shiftWeek(sunday, -1))}
          label="이전 주"
          className={linkClass}
        >
          <ChevronLeft strokeWidth={1.5} />
        </WeekLink>
      ) : null}
      <h1
        className={
          isNarrow
            ? "min-w-0 flex-1 truncate text-center text-title font-medium text-ink"
            : "text-base font-semibold tracking-tight text-ink"
        }
      >
        {isNarrow ? contiTitle(weekOf) : `${weekOf} 콘티`}
      </h1>
      {sunday ? (
        <WeekLink
          to={teamPaths.conti(teamId, shiftWeek(sunday, 1))}
          label="다음 주"
          className={linkClass}
        >
          <ChevronRight strokeWidth={1.5} />
        </WeekLink>
      ) : null}
    </div>
  );
}
