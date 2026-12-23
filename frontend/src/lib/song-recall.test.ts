import { describe, expect, it } from "vitest";

import { SONG_SORTS, lastSungLabel, sortSongs, weeksByYear, type SongSort } from "./song-recall";

const song = (title: string, use_count: number, last_week_of: string | null) => ({
  title,
  use_count,
  last_week_of,
});

// Newest upload first, as the server answers.
const SONGS = [
  song("하늘", 0, null),
  song("나무", 2, "2026-11-22"),
  song("가을", 5, "2025-12-07"),
  song("바다", 0, null),
  song("다리", 2, "2026-12-06"),
];

const titles = (sort: SongSort) => sortSongs(SONGS, sort).map((item) => item.title);

describe("sortSongs", () => {
  it("AC-5 정렬은 최근 추가순부터 정해진 5개여야 한다", () => {
    expect(SONG_SORTS.map((option) => option.label)).toEqual([
      "최근 추가순",
      "이름순",
      "최근 부른 순",
      "오래 안 부른 순",
      "많이 부른 순",
    ]);
  });

  it.each<[SongSort, string[]]>([
    ["newest", ["하늘", "나무", "가을", "바다", "다리"]],
    ["title", ["가을", "나무", "다리", "바다", "하늘"]],
    // AC-7: never sung goes last both ways, keeping the newest-first order
    ["recent", ["다리", "나무", "가을", "하늘", "바다"]],
    ["oldest", ["가을", "나무", "다리", "하늘", "바다"]],
    // A tie goes to the more recently sung
    ["most", ["가을", "다리", "나무", "하늘", "바다"]],
  ])("AC-6 AC-7 %s 로 정렬하면 정해진 순서여야 한다", (sort, expected) => {
    expect(titles(sort)).toEqual(expected);
  });

  it("정렬해도 받은 목록을 바꾸지 않아야 한다", () => {
    const before = [...SONGS];
    sortSongs(SONGS, "title");
    expect(SONGS).toEqual(before);
  });
});

describe("lastSungLabel", () => {
  it("AC-9 올해면 연도 없이, 올해가 아니면 연도를 붙여야 한다", () => {
    expect(lastSungLabel(song("A", 12, "2026-12-06"), 2026)).toBe("12월 6일 · 12회");
    expect(lastSungLabel(song("A", 3, "2025-12-07"), 2026)).toBe("2025년 12월 7일 · 3회");
  });

  it("AC-10 부른 주가 null 이거나 빠졌으면 부른 기록 없음이어야 한다", () => {
    expect(lastSungLabel(song("A", 0, null), 2026)).toBe("부른 기록 없음");
    expect(lastSungLabel({ title: "A", use_count: 0 }, 2026)).toBe("부른 기록 없음");
  });
});

describe("weeksByYear", () => {
  it("AC-14 받은 순서를 지키며 연도별로 묶어야 한다", () => {
    expect(weeksByYear(["2026-12-06", "2026-01-04", "2025-12-28"])).toEqual([
      { year: "2026", weeks: ["2026-12-06", "2026-01-04"] },
      { year: "2025", weeks: ["2025-12-28"] },
    ]);
    expect(weeksByYear([])).toEqual([]);
  });
});
