/**
 * The team address of every data request, and the absence of the old ones.
 *
 * AC-407 pins what each team builder produces. AC-408 reads the web sources
 * themselves: an unprefixed path left behind anywhere would still be served by
 * the backend for a one-team account and only break for an account with two
 * teams, so nothing else in the suite would notice it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { API_PATHS } from "./paths";

// Whatever VITE_API_BASE_URL is in this environment, read off a key that is
// not changing.
const BASE = API_PATHS.authLogin.slice(0, -"/auth/login".length);

const TEAM_BUILDERS = [
  ["teamScores", ["t1"], "/teams/t1/scores"],
  ["teamScore", ["t1", "s1"], "/teams/t1/scores/s1"],
  ["teamScoreFile", ["t1", "s1"], "/teams/t1/scores/s1/file"],
  ["teamScoreEdit", ["t1", "s1"], "/teams/t1/scores/s1/edit"],
  ["teamScoreEditedFile", ["t1", "s1"], "/teams/t1/scores/s1/edited-file"],
  ["teamSongs", ["t1"], "/teams/t1/songs"],
  ["teamSong", ["t1", "g1"], "/teams/t1/songs/g1"],
  ["teamSongFile", ["t1", "g1"], "/teams/t1/songs/g1/file"],
  ["teamSongUsages", ["t1", "g1"], "/teams/t1/songs/g1/usages"],
  ["teamWeekConti", ["t1", "2026-09-13"], "/teams/t1/weeks/2026-09-13/conti"],
  ["teamWeekContiOrder", ["t1", "2026-09-13"], "/teams/t1/weeks/2026-09-13/conti/order"],
  ["teamWeekPdf", ["t1", "2026-09-13"], "/teams/t1/weeks/2026-09-13/pdf"],
  ["teamJoinCode", ["t1"], "/teams/t1/join-code"],
  ["teamMembers", ["t1"], "/teams/t1/members"],
  // AC-15
  ["teamLeaderHandover", ["t1"], "/teams/t1/leader-handover"],
  // AC-610
  ["teamContiPosts", ["t1"], "/teams/t1/conti-posts"],
  // AC-28
  [
    "teamContiPostImportPlan",
    ["t1", "p1", "2027-01-03"],
    "/teams/t1/conti-posts/p1/import-plan/2027-01-03",
  ],
  ["teamContiPostImport", ["t1", "p1"], "/teams/t1/conti-posts/p1/import"],
];

const OLD_KEYS = [
  "scores",
  "score",
  "scoreFile",
  "scoreEdit",
  "scoreEditedFile",
  "songs",
  "song",
  "songFile",
  "songUsages",
  "authChurchJoinCode",
  "weekConti",
  "weekContiOrder",
  "weekPdf",
];

describe("팀 경로 빌더", () => {
  // AC-407
  it.each(TEAM_BUILDERS)(
    "%s 는 팀 주소 아래의 경로를 만들어야 한다 (AC-407)",
    (name, args, path) => {
      expect(typeof API_PATHS[name]).toBe("function");
      expect(API_PATHS[name](...args)).toBe(`${BASE}${path}`);
    }
  );

  // AC-407
  it.each(TEAM_BUILDERS)("%s 는 팀 id 의 / 와 ? 를 인코딩해야 한다 (AC-407)", (name, args) => {
    const url = API_PATHS[name]("a/b?c", ...args.slice(1));

    expect(url.startsWith(`${BASE}/teams/a%2Fb%3Fc/`) || url === `${BASE}/teams/a%2Fb%3Fc`).toBe(
      true
    );
    expect(url).not.toContain("a/b");
    expect(url).not.toContain("?");
  });

  // AC-407
  it("주차가 든 빌더는 주차도 인코딩해야 한다 (AC-407)", () => {
    expect(API_PATHS.teamWeekConti("t1", "2026/09?13")).toBe(
      `${BASE}/teams/t1/weeks/2026%2F09%3F13/conti`
    );
  });

  // AC-407 · AC-15 · AC-610 · AC-28
  it("team 으로 시작하는 함수 키는 정확히 이 18개여야 한다 (AC-407, AC-15, AC-610, AC-28)", () => {
    const builders = Object.keys(API_PATHS)
      .filter((key) => key.startsWith("team") && typeof API_PATHS[key] === "function")
      .sort();

    expect(builders).toEqual(TEAM_BUILDERS.map(([name]) => name).sort());
  });

  // AC-407
  it("정적 키 teams 와 teamsJoin 은 문자열 경로여야 한다 (AC-407)", () => {
    expect(API_PATHS.teams).toBe(`${BASE}/teams`);
    expect(API_PATHS.teamsJoin).toBe(`${BASE}/teams/join`);
  });

  // AC-407
  it.each(OLD_KEYS)("옛 키 %s 는 없어야 한다 (AC-407)", (key) => {
    expect(API_PATHS[key]).toBeUndefined();
  });

  // AC-407: the keys that stay, unchanged.
  it("인증 키는 그대로 남아야 한다 (AC-407)", () => {
    expect(API_PATHS.authMe).toBe(`${BASE}/auth/me`);
    expect(API_PATHS.authRefresh).toBe(`${BASE}/auth/refresh`);
    expect(API_PATHS.authLogout).toBe(`${BASE}/auth/logout`);
    expect(API_PATHS.authPassword).toBe(`${BASE}/auth/password`);
  });

  // AC-29
  it("탈퇴 키는 /auth/withdraw 여야 한다 (AC-29)", () => {
    expect(API_PATHS.authWithdraw).toBe(`${BASE}/auth/withdraw`);
  });

  // AC-8
  it("닉네임 키는 /auth/nickname 이어야 한다 (AC-8)", () => {
    expect(API_PATHS.authNickname).toBe(`${BASE}/auth/nickname`);
  });
});

const SRC = fileURLToPath(new URL("..", import.meta.url));

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    if (entry.name.includes(".test.")) return [];
    return /\.(js|jsx|ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

const FORBIDDEN = [
  /\$\{API_BASE\}\/(scores|songs|weeks|auth\/church\/join-code)/,
  /API_PATHS\.(scores|score|scoreFile|scoreEdit|scoreEditedFile|songs|song|songFile|songUsages|authChurchJoinCode|weekConti|weekContiOrder|weekPdf|authMe)\b/,
  /["'`]\/(conti\/|church["'`])/,
];

describe("웹 소스의 옛 경로", () => {
  // AC-408
  it("테스트가 아닌 소스 어디에도 팀 없는 데이터 경로·옛 화면 주소·authMe 사용이 없어야 한다 (AC-408)", () => {
    const files = sourceFiles(SRC);
    const hits = files.flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) =>
          FORBIDDEN.some((pattern) => pattern.test(line))
            ? [`${file.slice(SRC.length)}:${index + 1}: ${line.trim()}`]
            : []
        )
    );

    // Not vacuous: the walk found the sources it was meant to read.
    expect(files.length).toBeGreaterThan(20);
    expect(files.some((file) => file.endsWith("paths.ts"))).toBe(true);
    expect(hits).toEqual([]);
  });
});

describe("게시판 경로", () => {
  // AC-503
  it("AC-503 contiPosts 는 year → month 순서의 쿼리를 만들고 절기가 없으면 season 을 빼야 한다", () => {
    expect(API_PATHS.contiPosts(2026, 12)).toBe(`${BASE}/conti-posts?year=2026&month=12`);
    expect(API_PATHS.contiPosts(2026, 12, null)).toBe(`${BASE}/conti-posts?year=2026&month=12`);
    expect(API_PATHS.contiPosts(2026, 1)).toBe(`${BASE}/conti-posts?year=2026&month=1`);
  });

  // AC-503
  it("AC-503 contiPosts 에 절기를 주면 season 을 맨 뒤에 붙여야 한다", () => {
    expect(API_PATHS.contiPosts(2026, 12, "christmas")).toBe(
      `${BASE}/conti-posts?year=2026&month=12&season=christmas`
    );
    expect(API_PATHS.contiPosts(2025, 4, "wheat_harvest")).toBe(
      `${BASE}/conti-posts?year=2025&month=4&season=wheat_harvest`
    );
  });

  // AC-503
  it("AC-503 contiPost 는 글 id 의 / 와 ? 를 인코딩해야 한다", () => {
    expect(API_PATHS.contiPost("p1")).toBe(`${BASE}/conti-posts/p1`);
    expect(API_PATHS.contiPost("a/b?c")).toBe(`${BASE}/conti-posts/a%2Fb%3Fc`);
  });

  // AC-30
  it("AC-30 contiPostReports 는 글 주소 아래 reports 이고 글 id 의 / 와 ? 를 인코딩해야 한다", () => {
    expect(API_PATHS.contiPostReports("p1")).toBe(`${BASE}/conti-posts/p1/reports`);
    expect(API_PATHS.contiPostReports("a/b?c")).toBe(`${BASE}/conti-posts/a%2Fb%3Fc/reports`);
  });

  // AC-101 — a fixed string, not a builder: the server declares /mine before /{post_id}.
  it("AC-101 contiPostsMine 은 /conti-posts/mine 문자열이어야 한다", () => {
    expect(API_PATHS.contiPostsMine).toBe(`${BASE}/conti-posts/mine`);
  });
});

describe("게시 경로", () => {
  // AC-610
  it("AC-610 teamContiPosts 는 팀 주소 아래 conti-posts 이고 팀 id 를 인코딩해야 한다", () => {
    expect(API_PATHS.teamContiPosts("t1")).toBe(`${BASE}/teams/t1/conti-posts`);
    expect(API_PATHS.teamContiPosts("a/b?c")).toBe(`${BASE}/teams/a%2Fb%3Fc/conti-posts`);
  });
});

describe("가져오기 경로", () => {
  // AC-28
  it("AC-28 teamContiPostImportPlan 은 팀 · 글 · 주차를 각각 인코딩한 경로 조각이어야 한다", () => {
    expect(API_PATHS.teamContiPostImportPlan("a/b?c", "p/1?x", "2027/01?03")).toBe(
      `${BASE}/teams/a%2Fb%3Fc/conti-posts/p%2F1%3Fx/import-plan/2027%2F01%3F03`
    );
    expect(API_PATHS.teamContiPostImportPlan("t1", "p1", "2027-01-03")).not.toContain("?");
  });

  // AC-28
  it("AC-28 teamContiPostImport 는 팀 · 글 id 를 인코딩하고 주차를 싣지 않아야 한다", () => {
    expect(API_PATHS.teamContiPostImport("a/b?c", "p/1?x")).toBe(
      `${BASE}/teams/a%2Fb%3Fc/conti-posts/p%2F1%3Fx/import`
    );
    expect(API_PATHS.teamContiPostImport("t1", "p1")).toBe(
      `${BASE}/teams/t1/conti-posts/p1/import`
    );
  });
});

describe("교회 검색 경로", () => {
  // AC-35
  it("AC-35 authCheckChurch 는 없어져야 한다", () => {
    expect(API_PATHS.authCheckChurch).toBeUndefined();
  });

  // AC-35
  it("AC-35 churchSearch 는 검색어를 인코딩한 주소를 만들어야 한다", () => {
    expect(API_PATHS.churchSearch("사랑 교회&x")).toBe(
      `${BASE}/churches/search?query=${encodeURIComponent("사랑 교회&x")}`
    );
    expect(API_PATHS.churchSearch("사랑 교회&x")).toBe(
      `${BASE}/churches/search?query=%EC%82%AC%EB%9E%91%20%EA%B5%90%ED%9A%8C%26x`
    );
  });
});
