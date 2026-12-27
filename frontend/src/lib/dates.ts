import { addDays, format, isValid, parseISO, startOfWeek } from "date-fns";

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

/** Whether the text is "yyyy-MM-dd" and names a day that exists. */
export function isRealDate(date: string | null | undefined): date is string {
  return typeof date === "string" && DATE_SHAPE.test(date) && isValid(parseISO(date));
}

/** Today as "yyyy-MM-dd". */
export function todayOf(now: Date = new Date()): string {
  return format(now, "yyyy-MM-dd");
}

/**
 * Midnight of a given day, defaulting to today.
 *
 * The calendar compares the dates it renders against this, so the time of day
 * has to go: left in, "today" is this afternoon and the calendar greys today
 * itself out.
 */
export function startOfToday(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * The Sunday that closes the week `now` falls in, as "yyyy-MM-dd".
 *
 * Weeks start on Monday, so on a Sunday this is today, and it only moves at
 * Monday 00:00 -- the one moment anything showing it has to refresh.
 */
export function upcomingSundayOf(now: Date = new Date()): string {
  return format(addDays(startOfWeek(now, { weekStartsOn: 1 }), 6), "yyyy-MM-dd");
}

/**
 * Whether the server refuses to file a song on `day` ("yyyy-MM-dd"): it takes any
 * day from the Sunday that opened this week on (current_week_start, schemas/score.py).
 */
export function isBeforeThisWeek(day: string | null | undefined, now: Date = new Date()): boolean {
  return isRealDate(day) && day < format(startOfWeek(now, { weekStartsOn: 0 }), "yyyy-MM-dd");
}

/** Milliseconds from `now` until the next midnight. */
export function msUntilTomorrow(now: Date = new Date()): number {
  return addDays(startOfToday(now), 1).getTime() - now.getTime();
}

/** Milliseconds from `now` until the next Monday 00:00. */
export function msUntilNextWeek(now: Date = new Date()): number {
  const nextMonday = addDays(startOfWeek(now, { weekStartsOn: 1 }), 7);
  return nextMonday.getTime() - now.getTime();
}
