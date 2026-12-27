import { useCallback } from "react";

import { openingDay } from "../../../lib/conti-days";
import { msUntilTomorrow, todayOf } from "../../../lib/dates";
import { useTurningDate } from "../../home/hooks/use-turning-date";
import { useUpcomingSunday } from "../../home/hooks/use-upcoming-sunday";

const readToday = () => todayOf();
const untilTomorrow = () => msUntilTomorrow();

/**
 * Answers which day a team's conti opens on. A null team (not known, or the
 * list could not be read) opens on the coming Sunday.
 */
export function useOpeningDay() {
  const today = useTurningDate(readToday, untilTomorrow);
  const upcomingSunday = useUpcomingSunday();
  return useCallback(
    (team) => openingDay(team?.nextContiDate, today, upcomingSunday),
    [today, upcomingSunday]
  );
}
