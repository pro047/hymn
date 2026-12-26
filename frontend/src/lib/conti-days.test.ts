import { describe, expect, it } from "vitest";

import { filedDaysOf, neighborDays, openingDay } from "./conti-days";
import { upcomingSundayOf } from "./dates";

const open = (today: string, next: string | null | undefined) => {
  const [year, month, day] = today.split("-").map(Number);
  return openingDay(next, today, upcomingSundayOf(new Date(year, month - 1, day)));
};

describe("openingDay", () => {
  // AC-6: `next` is the first day from today on with a song.
  it.each([
    ["2026-12-28", "2026-12-30", "2026-12-30"],
    ["2026-12-30", "2026-12-30", "2026-12-30"],
    ["2026-12-31", "2027-01-03", "2027-01-03"],
    ["2026-12-01", "2026-12-25", "2026-12-06"],
    ["2026-12-28", null, "2027-01-03"],
    ["2027-01-03", "2027-01-03", "2027-01-03"],
  ])("AC-6 오늘 %s · 다음 콘티 %s 이면 %s 여야 한다", (today, next, expected) => {
    expect(open(today, next)).toBe(expected);
  });

  it.each([undefined, "", "abc", "2026-02-30", "2026-12-29T00:00:00"])(
    "다음 콘티가 %s 이면 다가오는 주일이어야 한다",
    (next) => {
      expect(open("2026-12-28", next)).toBe("2027-01-03");
    }
  );

  it("FR-5 받아 둔 날이 지났으면 다가오는 주일이어야 한다", () => {
    expect(open("2026-12-31", "2026-12-30")).toBe("2027-01-03");
  });
});

describe("neighborDays", () => {
  const FILED = ["2026-12-30", "2026-12-27"];

  it("AC-11 다음으로 간 길을 이전으로 그대로 돌아와야 한다", () => {
    const path = ["2026-12-27", "2026-12-30", "2027-01-03", "2027-01-10"];
    for (let index = 1; index < path.length; index += 1) {
      expect(neighborDays(path[index - 1], FILED)?.next).toBe(path[index]);
      expect(neighborDays(path[index], FILED)?.previous).toBe(path[index - 1]);
    }
  });

  it("AC-10 한 주에 평일이 여럿이면 가장 가까운 날이어야 한다", () => {
    const filed = ["2027-01-01", "2026-12-28", "2026-12-30"];
    expect(neighborDays("2026-12-29", filed)).toEqual({
      previous: "2026-12-28",
      next: "2026-12-30",
    });
    expect(neighborDays("2027-01-03", filed)?.previous).toBe("2027-01-01");
  });

  it("AC-12 곡이 있는 평일이 없으면 주일에서 주일로 가야 한다", () => {
    expect(neighborDays("2026-12-27", [])).toEqual({ previous: "2026-12-20", next: "2027-01-03" });
    expect(neighborDays("2026-12-30", [])).toEqual({ previous: "2026-12-27", next: "2027-01-03" });
  });

  it.each(["abc", "2026-02-30", ""])("날짜가 아닌 %s 이면 null 이어야 한다", (day) => {
    expect(neighborDays(day, FILED)).toBeNull();
  });
});

describe("filedDaysOf", () => {
  it("같은 날은 한 번만, 날짜가 없거나 잘못된 줄은 빼야 한다", () => {
    expect(
      filedDaysOf([
        { week_of: "2026-12-30" },
        { week_of: "2026-12-30T00:00:00" },
        { week_of: null },
        {},
        { week_of: "abc" },
        { week_of: "2026-12-27" },
      ])
    ).toEqual(["2026-12-30", "2026-12-27"]);
    expect(filedDaysOf([])).toEqual([]);
  });
});
