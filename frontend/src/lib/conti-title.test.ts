import { describe, expect, it } from "vitest";

import { contiTitle } from "./conti-title";

const NOW = new Date(2026, 11, 23);

describe("contiTitle", () => {
  it.each([
    ["올해면 연도 없이", "2026-12-27", "12월 27일(일) 콘티"],
    ["한 자리 월·일이면 0 없이", "2026-03-01", "3월 1일(일) 콘티"],
    ["내년이면 연도와 함께", "2027-01-03", "2027년 1월 3일(일) 콘티"],
    ["작년이면 연도와 함께", "2025-12-28", "2025년 12월 28일(일) 콘티"],
    ["평일이면 그 요일로", "2026-12-30", "12월 30일(수) 콘티"],
    ["날짜가 아니면 주소 그대로", "abc", "abc 콘티"],
    ["없는 날짜면 주소 그대로", "2026-02-30", "2026-02-30 콘티"],
  ])("AC-18 %s 보여야 한다", (_label, weekOf, expected) => {
    expect(contiTitle(weekOf, NOW)).toBe(expected);
  });
});
