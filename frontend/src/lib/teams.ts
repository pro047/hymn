import { parseISO } from "date-fns";

// Pure helpers for the team screens: nothing here reads the clock, the network
// or storage, so each one can be pinned by a plain input/output test.

export const ROLE_LABELS = { leader: "인도자", member: "팀원" } as const;

export function roleLabel(role: string): string {
  return role === "leader" ? ROLE_LABELS.leader : ROLE_LABELS.member;
}

export function findTeam<T extends { id: string }>(
  teams: T[],
  teamId: string | undefined
): T | null {
  if (!teamId) return null;
  return teams.find((team) => team.id === teamId) ?? null;
}

// Compared on the first ten characters because week_of arrives as either
// "2026-09-13" or "2026-09-13T00:00:00".
export function scoresOfWeek<S extends { week_of?: string | null }>(
  scores: S[],
  weekOf: string
): S[] {
  return scores.filter((score) => String(score.week_of).slice(0, 10) === weekOf);
}

// Read off the string, not through Date: a Date would shift the day by the
// viewer's time zone and the label must say the day that was asked for.
export function weekDayLabel(weekOf: string): string {
  const [, month, day] = weekOf.split("-");
  return `${Number(month)}월 ${Number(day)}일`;
}

const WEEKDAY_LETTERS = ["일", "월", "화", "수", "목", "금", "토"];

/** "2026-12-30" → "12월 30일(수)". The date must be real. */
export function dayLabel(date: string): string {
  return `${weekDayLabel(date)}(${WEEKDAY_LETTERS[parseISO(date).getDay()]})`;
}

// joined_at is stored as UTC without an offset: shown as written.
export function joinedDateLabel(joinedAt: string): string {
  return joinedAt.slice(0, 10);
}

/**
 * The `sub` claim of an access token, or null when it cannot be read.
 *
 * The signature is not checked: this only decides which row to mark "(나)",
 * never what the caller may do — the server is the gate on that.
 */
export function userIdFromAccessToken(token: string | null): string | null {
  if (!token) return null;
  const segment = token.split(".")[1];
  if (!segment) return null;
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    // atob yields one char per byte; re-decode so a non-ASCII sub survives.
    const bytes = Uint8Array.from(atob(padded), (char) => char.charCodeAt(0));
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const sub = (payload as { sub?: unknown } | null)?.sub;
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

export const teamPaths = {
  conti: (teamId: string, weekOf: string) => `/teams/${teamId}/conti/${weekOf}`,
  library: (teamId: string) => `/teams/${teamId}/library`,
  manage: (teamId: string) => `/teams/${teamId}/manage`,
};
