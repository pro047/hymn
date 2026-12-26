import { isRealDate } from "./dates";
import { dayLabel } from "./teams";

/**
 * "2026-12-30" → "12월 30일(수) 콘티", with the year only when it is not this year.
 * An address that names no real day is shown as it was typed.
 */
export function contiTitle(date: string, now: Date = new Date()): string {
  if (!isRealDate(date)) return `${date} 콘티`;
  const year = Number(date.slice(0, 4));
  const prefix = year === now.getFullYear() ? "" : `${year}년 `;
  return `${prefix}${dayLabel(date)} 콘티`;
}
