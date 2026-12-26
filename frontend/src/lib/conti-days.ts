import { shiftWeek, sundayOnOrBefore } from "./board-post";
import { isRealDate } from "./dates";

// Which day's conti a screen opens, and which days its arrows lead to. Days are
// "YYYY-MM-DD" strings, so comparing the text compares the dates.

/**
 * The day a team's conti opens on: the nearest day with a song or the coming
 * Sunday, whichever is earlier. `nextContiDate` is the server's answer, which a
 * page left open may have outlived.
 */
export function openingDay(
  nextContiDate: string | null | undefined,
  today: string,
  upcomingSunday: string
): string {
  if (!isRealDate(nextContiDate) || nextContiDate < today) return upcomingSunday;
  return nextContiDate < upcomingSunday ? nextContiDate : upcomingSunday;
}

/** The days that hold at least one song, each once. */
export function filedDaysOf(scores: { week_of?: string | null }[]): string[] {
  const days = scores.map((score) => String(score.week_of).slice(0, 10)).filter(isRealDate);
  return [...new Set(days)];
}

/**
 * The contis before and after `day`: the nearest day with a song or the nearest
 * Sunday, whichever is closer. Null when `day` is not a real date.
 */
export function neighborDays(
  day: string,
  filedDays: string[]
): { previous: string; next: string } | null {
  const sunday = sundayOnOrBefore(day);
  if (sunday === null) return null;
  let previous = sunday < day ? sunday : shiftWeek(sunday, -1);
  let next = shiftWeek(sunday, 1);
  for (const filed of filedDays) {
    if (filed < day && filed > previous) previous = filed;
    if (filed > day && filed < next) next = filed;
  }
  return { previous, next };
}
