import { ChevronLeft, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "../../../components/ui/button";
import { neighborDays } from "../../../lib/conti-days";
import { contiTitle } from "../../../lib/conti-title";
import { teamPaths } from "../../../lib/teams";
import { useIsNarrow } from "../../../lib/use-is-narrow";
import { cn } from "../../../lib/utils";

function DayLink({ to, label, className, children }) {
  return (
    <Button variant="ghost" size="icon" className={className} asChild>
      <Link to={to} aria-label={label}>
        {children}
      </Link>
    </Button>
  );
}

// `day` is the address's own text: one that is no real date gets no links.
export default function WeekHeading({ teamId, day, filedDays }) {
  const neighbors = neighborDays(day, filedDays);
  const isNarrow = useIsNarrow();
  const linkClass = isNarrow ? "size-11 shrink-0" : undefined;

  return (
    <div
      className={cn(
        "flex shrink-0 items-center",
        isNarrow ? "sticky top-0 z-10 h-12 border-b border-line bg-panel px-1" : "gap-1"
      )}
    >
      {neighbors ? (
        <DayLink
          to={teamPaths.conti(teamId, neighbors.previous)}
          label="이전 콘티"
          className={linkClass}
        >
          <ChevronLeft strokeWidth={1.5} />
        </DayLink>
      ) : null}
      <h1
        className={
          isNarrow
            ? "min-w-0 flex-1 truncate text-center text-title font-medium text-ink"
            : "text-base font-semibold tracking-tight text-ink"
        }
      >
        {contiTitle(day)}
      </h1>
      {neighbors ? (
        <DayLink
          to={teamPaths.conti(teamId, neighbors.next)}
          label="다음 콘티"
          className={linkClass}
        >
          <ChevronRight strokeWidth={1.5} />
        </DayLink>
      ) : null}
    </div>
  );
}
