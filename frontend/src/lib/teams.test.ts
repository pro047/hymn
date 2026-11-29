import { describe, expect, it } from "vitest";

import {
  ROLE_LABELS,
  findTeam,
  joinedDateLabel,
  roleLabel,
  scoresOfWeek,
  teamPaths,
  userIdFromAccessToken,
  weekDayLabel,
} from "./teams";

const base64Url = (value: string) =>
  btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const tokenWith = (payload: Record<string, unknown>) =>
  `${base64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${base64Url(JSON.stringify(payload))}.signature`;

// AC-423
describe("roleLabel", () => {
  it("인도자와 팀원을 한국어 이름으로 바꿔야 한다 (AC-423)", () => {
    expect(ROLE_LABELS).toEqual({ leader: "인도자", member: "팀원" });
    expect(roleLabel("leader")).toBe("인도자");
    expect(roleLabel("member")).toBe("팀원");
  });

  it("모르는 역할이면 팀원으로 보여줘야 한다 (AC-423)", () => {
    expect(roleLabel("owner")).toBe("팀원");
    expect(roleLabel("")).toBe("팀원");
  });
});

// AC-423
describe("findTeam", () => {
  const teams = [
    { id: "a", name: "A" },
    { id: "b", name: "B" },
  ];

  it("id 가 같은 팀을 돌려줘야 한다 (AC-423)", () => {
    expect(findTeam(teams, "b")).toBe(teams[1]);
  });

  it("없는 id 이거나 id 가 undefined 면 null 이어야 한다 (AC-423)", () => {
    expect(findTeam(teams, "c")).toBeNull();
    expect(findTeam(teams, undefined)).toBeNull();
    expect(findTeam([], "a")).toBeNull();
  });
});

// AC-423
describe("scoresOfWeek", () => {
  it("그 주의 곡만 입력 순서대로 남겨야 한다 (AC-423)", () => {
    const scores = [
      { id: "3", week_of: "2026-09-13" },
      { id: "x", week_of: "2026-09-06" },
      { id: "1", week_of: "2026-09-13T00:00:00" },
      { id: "n", week_of: null },
      { id: "u" },
      { id: "2", week_of: "2026-09-13" },
    ];

    expect(scoresOfWeek(scores, "2026-09-13").map((score: { id: string }) => score.id)).toEqual([
      "3",
      "1",
      "2",
    ]);
  });

  it("그 주 곡이 없으면 빈 목록이어야 한다 (AC-423)", () => {
    expect(scoresOfWeek([{ id: "x", week_of: "2026-09-06" }], "2026-09-13")).toEqual([]);
    expect(scoresOfWeek([], "2026-09-13")).toEqual([]);
  });
});

// AC-423
describe("날짜 라벨", () => {
  it("주차는 'M월 D일' 로, 앞의 0 없이 보여줘야 한다 (AC-423)", () => {
    expect(weekDayLabel("2026-12-06")).toBe("12월 6일");
    expect(weekDayLabel("2026-01-04")).toBe("1월 4일");
    expect(weekDayLabel("2026-09-13")).toBe("9월 13일");
  });

  it("합류 시각은 날짜 부분만 보여줘야 한다 (AC-423)", () => {
    expect(joinedDateLabel("2026-07-26T03:12:00")).toBe("2026-07-26");
    // Stored as UTC without an offset: shown as written, not shifted into the
    // viewer's time zone.
    expect(joinedDateLabel("2026-07-26T23:59:59.123456")).toBe("2026-07-26");
  });
});

// AC-423
describe("userIdFromAccessToken", () => {
  it("토큰 payload 의 sub 를 돌려줘야 한다 (AC-423)", () => {
    const token = tokenWith({ sub: "3f1c9a2e-0000-4000-8000-00000000abcd", exp: 1 });

    expect(userIdFromAccessToken(token)).toBe("3f1c9a2e-0000-4000-8000-00000000abcd");
  });

  it("base64url 문자(-, _)가 든 payload 도 읽어야 한다 (AC-423)", () => {
    // This sub's JSON encodes to base64 with '+' and '/', so the base64url form
    // carries '-' and '_' — a plain atob() without translating them fails.
    const sub = "user->>>???";
    const token = tokenWith({ sub });

    expect(token.split(".")[1]).toMatch(/[-_]/);
    expect(userIdFromAccessToken(token)).toBe(sub);
  });

  it("토큰이 없거나 읽을 수 없으면 null 이어야 한다 (AC-423)", () => {
    expect(userIdFromAccessToken(null)).toBeNull();
    expect(userIdFromAccessToken("x")).toBeNull();
    expect(userIdFromAccessToken("not-a-jwt")).toBeNull();
    expect(userIdFromAccessToken("a.%%%.c")).toBeNull();
  });
});

// AC-423
describe("teamPaths", () => {
  it("팀 안 화면 주소를 만들어야 한다 (AC-423)", () => {
    expect(teamPaths.conti("t1", "2026-09-13")).toBe("/teams/t1/conti/2026-09-13");
    expect(teamPaths.library("t1")).toBe("/teams/t1/library");
    expect(teamPaths.manage("t1")).toBe("/teams/t1/manage");
  });
});
