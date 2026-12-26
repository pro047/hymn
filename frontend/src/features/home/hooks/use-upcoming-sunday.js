import { msUntilNextWeek, upcomingSundayOf } from "../../../lib/dates";
import { useTurningDate } from "./use-turning-date";

const readSunday = () => upcomingSundayOf();
const untilMonday = () => msUntilNextWeek();

// The coming Sunday. It only changes at Monday 00:00.
export function useUpcomingSunday() {
  return useTurningDate(readSunday, untilMonday);
}
