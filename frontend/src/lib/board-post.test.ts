/**
 * The post dialog's pure rules: which teams may post, the week and its
 * Sunday, the title it starts with and when that title follows the date, the
 * title check, the request body, and the month a worship date falls in.
 * Nothing here reads the clock or the network.
 */
import { describe, expect, it } from "vitest";

import type { Team } from "../api/teams";
import {
  POST_TITLE_MAX_LENGTH,
  canSubmitPost,
  defaultPostTitle,
  followTitle,
  isPostTitleValid,
  leaderTeams,
  shiftWeek,
  sundayOnOrBefore,
  toCreatePostBody,
  yearMonthOfDate,
} from "./board-post";

const team = (id: string, role: string): Team => ({
  id,
  name: `${id} 찬양팀`,
  churchId: "c1",
  churchName: "작은샘골사랑의교회",
  role,
});

describe("leaderTeams", () => {
  // AC-601
  it("AC-601 인도자인 팀만 GET /teams 순서 그대로 돌려줘야 한다", () => {
    const teams = [team("c", "leader"), team("a", "member"), team("b", "leader")];

    const result = leaderTeams(teams);

    expect(result.map((t) => t.id)).toEqual(["c", "b"]);
    expect(result[0]).toBe(teams[0]);
  });

  // AC-601
  it("AC-601 팀원 팀만 있거나 팀이 없으면 빈 목록이어야 한다", () => {
    expect(leaderTeams([team("a", "member"), team("b", "member")])).toEqual([]);
    expect(leaderTeams([])).toEqual([]);
  });
});

describe("sundayOnOrBefore · shiftWeek", () => {
  // AC-602
  it("AC-602 일요일은 그대로, 월~토는 그 앞 일요일이어야 한다", () => {
    expect(sundayOnOrBefore("2026-12-20")).toBe("2026-12-20");
    expect(sundayOnOrBefore("2026-12-21")).toBe("2026-12-20");
    expect(sundayOnOrBefore("2026-12-26")).toBe("2026-12-20");
    expect(sundayOnOrBefore("2027-01-02")).toBe("2026-12-27");
    expect(sundayOnOrBefore("2027-01-03")).toBe("2027-01-03");
  });

  // AC-602
  it("AC-602 날짜가 아니면 null 이어야 한다", () => {
    expect(sundayOnOrBefore("abc")).toBeNull();
    expect(sundayOnOrBefore("2026-02-30")).toBeNull();
    expect(sundayOnOrBefore("")).toBeNull();
  });

  // AC-602
  it("AC-602 shiftWeek 는 ±1 주가 해 경계를 넘어야 한다", () => {
    expect(shiftWeek("2026-12-27", 1)).toBe("2027-01-03");
    expect(shiftWeek("2026-12-20", -1)).toBe("2026-12-13");
    expect(shiftWeek("2027-01-03", -1)).toBe("2026-12-27");
    expect(shiftWeek("2026-12-20", 0)).toBe("2026-12-20");
  });
});

describe("defaultPostTitle", () => {
  // AC-603
  it("AC-603 주일이면 'M월 D일 주일 콘티' 여야 한다", () => {
    expect(defaultPostTitle("2026-12-20")).toBe("12월 20일 주일 콘티");
    expect(defaultPostTitle("2027-01-03")).toBe("1월 3일 주일 콘티");
  });

  // AC-603
  it("AC-603 주일이 아니면 '주일' 대신 그 요일 이름이어야 한다", () => {
    expect(defaultPostTitle("2026-12-24")).toBe("12월 24일 목요일 콘티");
    expect(defaultPostTitle("2026-12-21")).toBe("12월 21일 월요일 콘티");
    expect(defaultPostTitle("2026-12-26")).toBe("12월 26일 토요일 콘티");
  });
});

describe("followTitle", () => {
  // AC-604
  it("AC-604 제목이 직전 예배일의 처음 값이면 새 예배일의 처음 값이어야 한다", () => {
    expect(followTitle("12월 20일 주일 콘티", "2026-12-20", "2026-12-24")).toBe(
      "12월 24일 목요일 콘티"
    );
    expect(followTitle("12월 24일 목요일 콘티", "2026-12-24", "2027-01-03")).toBe(
      "1월 3일 주일 콘티"
    );
  });

  // AC-604
  it("AC-604 사용자가 고친 제목은 예배일이 바뀌어도 그대로여야 한다", () => {
    expect(followTitle("성탄 감사 예배", "2026-12-20", "2026-12-24")).toBe("성탄 감사 예배");
    // Cleared by the user is an edit too.
    expect(followTitle("", "2026-12-20", "2026-12-24")).toBe("");
    // The default of a different date is not this date's default.
    expect(followTitle("12월 13일 주일 콘티", "2026-12-20", "2026-12-24")).toBe(
      "12월 13일 주일 콘티"
    );
  });
});

describe("isPostTitleValid", () => {
  // AC-605
  it("AC-605 빈 값과 공백뿐인 값은 거짓이어야 한다", () => {
    expect(isPostTitleValid("")).toBe(false);
    expect(isPostTitleValid("   ")).toBe(false);
  });

  // AC-605
  it("AC-605 앞뒤 공백을 뺀 1~100자만 참이어야 한다", () => {
    expect(POST_TITLE_MAX_LENGTH).toBe(100);
    expect(isPostTitleValid("가")).toBe(true);
    expect(isPostTitleValid("가".repeat(100))).toBe(true);
    expect(isPostTitleValid("가".repeat(101))).toBe(false);
    expect(isPostTitleValid(`  ${"가".repeat(100)}  `)).toBe(true);
  });

  // AC-605 — the server counts code points (Python len), not UTF-16 units.
  it("AC-605 이모지는 코드 포인트로 세어 100개 참, 101개 거짓이어야 한다", () => {
    expect(isPostTitleValid("😀".repeat(100))).toBe(true);
    expect(isPostTitleValid("😀".repeat(101))).toBe(false);
  });
});

describe("toCreatePostBody", () => {
  // AC-606
  it("AC-606 절기가 없으면 키는 정확히 title·worship_date·week_of 이고 제목은 공백이 빠져야 한다", () => {
    const body = toCreatePostBody({
      title: "  성탄 감사 예배 ",
      worshipDate: "2026-12-24",
      weekOf: "2026-12-20",
      season: null,
    });

    expect(body).toStrictEqual({
      title: "성탄 감사 예배",
      worship_date: "2026-12-24",
      week_of: "2026-12-20",
    });
    expect(Object.keys(body).sort()).toEqual(["title", "week_of", "worship_date"]);
  });

  // AC-606
  it("AC-606 절기를 고르면 season 이 붙고 곡 목록 키는 없어야 한다", () => {
    const body = toCreatePostBody({
      title: "성탄",
      worshipDate: "2026-12-25",
      weekOf: "2026-12-20",
      season: "christmas",
    });

    expect(body).toStrictEqual({
      title: "성탄",
      worship_date: "2026-12-25",
      week_of: "2026-12-20",
      season: "christmas",
    });
    expect(Object.keys(body).filter((key) => /song/i.test(key))).toEqual([]);
  });
});

describe("canSubmitPost", () => {
  const ready = {
    title: "12월 20일 주일 콘티",
    worshipDate: "2026-12-20",
    songStatus: "ready" as const,
    songCount: 3,
    submitting: false,
  };

  // AC-607
  it("AC-607 제목이 맞고 예배일·곡이 있고 요청 중이 아니면 참이어야 한다", () => {
    expect(canSubmitPost(ready)).toBe(true);
    expect(canSubmitPost({ ...ready, songCount: 1 })).toBe(true);
  });

  // AC-607
  it.each([
    ["제목이 빈 값", { title: "" }],
    ["제목이 공백뿐", { title: "   " }],
    ["제목이 101자", { title: "가".repeat(101) }],
    ["예배일이 빈 값", { worshipDate: "" }],
    ["곡이 0개", { songCount: 0 }],
    ["곡을 읽는 중", { songStatus: "loading" as const }],
    ["곡 읽기 실패", { songStatus: "error" as const }],
    ["요청 중", { submitting: true }],
  ])("AC-607 %s 이면 거짓이어야 한다", (_label, change) => {
    expect(canSubmitPost({ ...ready, ...change })).toBe(false);
  });
});

describe("yearMonthOfDate", () => {
  // AC-608
  it("AC-608 문자열의 연·월을 시간대와 무관하게 읽어야 한다", () => {
    expect(yearMonthOfDate("2027-01-03")).toEqual({ year: 2027, month: 1 });
    expect(yearMonthOfDate("2026-12-31")).toEqual({ year: 2026, month: 12 });
    expect(yearMonthOfDate("2026-01-01")).toEqual({ year: 2026, month: 1 });
  });
});
