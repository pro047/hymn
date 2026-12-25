import { sundayOnOrBefore } from "./board-post";
import { weekDayLabel } from "./teams";

/**
 * "2026-12-27" → "12월 27일 콘티", with the year only when it is not this year.
 * An address that names no real day is shown as it was typed.
 */
export function contiTitle(weekOf: string, now: Date = new Date()): string {
  if (sundayOnOrBefore(weekOf) === null) return `${weekOf} 콘티`;
  const year = Number(weekOf.slice(0, 4));
  const prefix = year === now.getFullYear() ? "" : `${year}년 `;
  return `${prefix}${weekDayLabel(weekOf)} 콘티`;
}
