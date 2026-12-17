import { addDays, format, isValid, parseISO } from "date-fns";

import type { CreateContiPostBody, Season } from "../api/board";
import type { Team } from "../api/teams";
import { worshipDayLabel } from "./board";

export const POST_TITLE_MAX_LENGTH = 100;

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
const WEEKDAY_NAMES = ["주일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

// parseISO reads a bare date as local midnight, so no time zone moves the day.
const toDateString = (date: Date) => format(date, "yyyy-MM-dd");

/** Teams the caller leads, in the order GET /teams gave them. */
export function leaderTeams(teams: Team[]): Team[] {
  return teams.filter((team) => team.role === "leader");
}

/**
 * "YYYY-MM-DD" → the Sunday on or before it (the server's normalize_week_date
 * rule, not the app's "coming Sunday"), or null if it is not a real date.
 */
export function sundayOnOrBefore(date: string): string | null {
  if (!DATE_SHAPE.test(date)) return null;
  const parsed = parseISO(date);
  if (!isValid(parsed)) return null;
  return toDateString(addDays(parsed, -parsed.getDay()));
}

/** A Sunday moved by `weeks` × 7 days. */
export function shiftWeek(weekOf: string, weeks: number): string {
  return toDateString(addDays(parseISO(weekOf), weeks * 7));
}

export function defaultPostTitle(worshipDate: string): string {
  const weekday = WEEKDAY_NAMES[parseISO(worshipDate).getDay()];
  return `${worshipDayLabel(worshipDate)} ${weekday} 콘티`;
}

/** Follows the new default while the title is still the previous one, otherwise keeps it. */
export function followTitle(title: string, previousDate: string, nextDate: string): string {
  return title === defaultPostTitle(previousDate) ? defaultPostTitle(nextDate) : title;
}

// Code points, not UTF-16 units: that is what the server's len() counts.
export function isPostTitleValid(title: string): boolean {
  const { length } = [...title.trim()];
  return length >= 1 && length <= POST_TITLE_MAX_LENGTH;
}

/** Never a song list: the server copies the week itself and refuses unknown fields. */
export function toCreatePostBody(form: {
  title: string;
  worshipDate: string;
  weekOf: string;
  season: Season | null;
}): CreateContiPostBody {
  return {
    title: form.title.trim(),
    worship_date: form.worshipDate,
    week_of: form.weekOf,
    ...(form.season ? { season: form.season } : {}),
  };
}

export function canSubmitPost(state: {
  title: string;
  worshipDate: string;
  songStatus: "loading" | "ready" | "error";
  songCount: number;
  submitting: boolean;
}): boolean {
  return (
    isPostTitleValid(state.title) &&
    state.worshipDate !== "" &&
    state.songStatus === "ready" &&
    state.songCount > 0 &&
    !state.submitting
  );
}

// Cut from the string, like worshipDayLabel.
export function yearMonthOfDate(date: string): { year: number; month: number } {
  const [year, month] = date.split("-").map(Number);
  return { year, month };
}
