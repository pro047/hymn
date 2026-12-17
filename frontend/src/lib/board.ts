import type { ReportReason, Season } from "../api/board";

export type YearMonth = { year: number; month: number };

// Written out whole: Tailwind only generates a class it can read in the source.
export const SEASONS: { key: Season; label: string; dotClass: string }[] = [
  { key: "easter", label: "부활절", dotClass: "bg-[#d0a93c]" },
  { key: "wheat_harvest", label: "맥추감사절", dotClass: "bg-[#5f9c5a]" },
  { key: "thanksgiving", label: "추수감사절", dotClass: "bg-[#c46a2b]" },
  { key: "christmas", label: "성탄절", dotClass: "bg-[#cf4a4a]" },
];

const seasonOf = (key: Season | null) => SEASONS.find((season) => season.key === key);

export function seasonLabel(season: Season | null): string | null {
  return seasonOf(season)?.label ?? null;
}

export function seasonDotClass(season: Season | null): string {
  return seasonOf(season)?.dotClass ?? "bg-transparent";
}

// Local getters: the month is the one on the reader's calendar, not UTC's.
export function yearMonthOf(now: Date): YearMonth {
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

export function stepMonth({ year, month }: YearMonth, delta: number): YearMonth {
  const index = year * 12 + (month - 1) + delta;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

export function compareYearMonth(a: YearMonth, b: YearMonth): number {
  return a.year - b.year || a.month - b.month;
}

/**
 * The last month the board may move to: the later of this month and the latest
 * month with a post. monthsWithPosts covers view.year only, so a later year with
 * posts is open through its December until that year is viewed.
 */
export function boardMonthLimit(
  today: YearMonth,
  view: YearMonth,
  monthsWithPosts: number[] | null,
  yearsWithPosts: number[]
): YearMonth {
  if (yearsWithPosts.length === 0) return today;
  const year = Math.max(...yearsWithPosts);
  const known = year === view.year && monthsWithPosts !== null && monthsWithPosts.length > 0;
  const latest = { year, month: known ? Math.max(...monthsWithPosts) : 12 };
  return compareYearMonth(latest, today) > 0 ? latest : today;
}

export function canGoNextMonth(view: YearMonth, limit: YearMonth): boolean {
  return compareYearMonth(view, limit) < 0;
}

export function isMonthSelectable(ym: YearMonth, limit: YearMonth): boolean {
  return compareYearMonth(ym, limit) <= 0;
}

export function yearMonthLabel({ year, month }: YearMonth): string {
  return `${year}년 ${month}월`;
}

// Cut from the string: `new Date("2026-12-25")` is UTC midnight, which is the
// 24th west of Greenwich.
export function worshipDayLabel(date: string): string {
  const [, month, day] = date.split("-").map(Number);
  return `${month}월 ${day}일`;
}

export function worshipDateLabel(date: string): string {
  return `${Number(date.split("-")[0])}년 ${worshipDayLabel(date)}`;
}

export function songsPreview(titles: string[], songCount: number): string {
  return titles.join(" · ") + (songCount > titles.length ? " …" : "");
}

export function songCountLabel(count: number): string {
  return `${count}곡`;
}

export const WITHDRAWN_AUTHOR = "탈퇴한 사용자";

export function authorLabel(nickname: string | null): string {
  return nickname ?? WITHDRAWN_AUTHOR;
}

export function pickerYearBounds(
  yearsWithPosts: number[],
  viewYear: number,
  limitYear: number
): { min: number; max: number } {
  return { min: Math.min(viewYear, ...yearsWithPosts), max: limitYear };
}

export const REPORT_REASONS: { key: ReportReason; label: string }[] = [
  { key: "ad", label: "광고" },
  { key: "abuse", label: "욕설·비방" },
  { key: "personal_info", label: "개인정보" },
  { key: "other", label: "기타" },
];

export function reportButtonOf(post: { isMine: boolean; reportedByMe: boolean }): {
  label: "신고" | "신고함";
  disabled: boolean;
} {
  if (post.reportedByMe) return { label: "신고함", disabled: true };
  return { label: "신고", disabled: post.isMine };
}
