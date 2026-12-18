/**
 * The import dialog's pure rules: which of a post's songs are brought in, the
 * order the dialog starts from, how a brought-in song moves between the week's
 * existing songs, the body the POST carries, when [가져오기] is allowed, and the
 * team and week the board's address may fix. Nothing here reads the clock or
 * the network.
 */
import { describe, expect, it } from "vitest";

import type { ImportPlan } from "../api/board";
import {
  canImport,
  importTargetFrom,
  importableSongs,
  initialImportRows,
  moveImportRow,
  skippedCount,
  toImportBody,
  type ImportRow,
} from "./board-import";

// Week [X, Y]; post [A (library), S (skip), B (blank)].
const PLAN: ImportPlan = {
  weekOf: "2027-01-03",
  existing: [
    { scoreId: "x", title: "X", isBlank: false },
    { scoreId: "y", title: "Y", isBlank: true },
  ],
  songs: [
    { orderNo: 1, title: "A", status: "library" },
    { orderNo: 2, title: "S", status: "skip" },
    { orderNo: 3, title: "B", status: "blank" },
  ],
};

const EMPTY_WEEK_PLAN: ImportPlan = { ...PLAN, existing: [] };

const ALL_SKIPPED_PLAN: ImportPlan = {
  ...PLAN,
  songs: [
    { orderNo: 1, title: "A", status: "skip" },
    { orderNo: 2, title: "B", status: "skip" },
  ],
};

const X: ImportRow = { kind: "existing", scoreId: "x", title: "X" };
const Y: ImportRow = { kind: "existing", scoreId: "y", title: "Y" };
const A: ImportRow = { kind: "post", orderNo: 1, title: "A", status: "library" };
const B: ImportRow = { kind: "post", orderNo: 3, title: "B", status: "blank" };

describe("importableSongs · skippedCount", () => {
  // AC-26
  it("AC-26 importableSongs 는 skip 을 뺀 곡을 게시글 순서대로 돌려줘야 한다", () => {
    expect(importableSongs(PLAN)).toEqual([
      { orderNo: 1, title: "A", status: "library" },
      { orderNo: 3, title: "B", status: "blank" },
    ]);
  });

  // AC-26
  it("AC-26 skippedCount 는 skip 곡 수여야 한다", () => {
    expect(skippedCount(PLAN)).toBe(1);
    expect(skippedCount(ALL_SKIPPED_PLAN)).toBe(2);
    expect(skippedCount({ ...PLAN, songs: [PLAN.songs[0]] })).toBe(0);
  });

  // AC-26
  it("AC-26 전부 건너뛰면 importableSongs 는 빈 배열이어야 한다", () => {
    expect(importableSongs(ALL_SKIPPED_PLAN)).toEqual([]);
  });
});

describe("initialImportRows", () => {
  // AC-26
  it("AC-26 기존 곡(콘티 순서) 다음에 가져올 곡(게시글 순서)이 오고 skip 곡은 없어야 한다", () => {
    expect(initialImportRows(PLAN)).toEqual([X, Y, A, B]);
  });

  // AC-26
  it("AC-26 빈 주차면 가져올 곡만 게시글 순서대로여야 한다", () => {
    expect(initialImportRows(EMPTY_WEEK_PLAN)).toEqual([A, B]);
  });

  // AC-26
  it("AC-26 전부 건너뛰면 기존 곡만 남아야 한다", () => {
    expect(initialImportRows(ALL_SKIPPED_PLAN)).toEqual([X, Y]);
  });
});

describe("moveImportRow", () => {
  // AC-26 — a brought-in song goes between the week's songs.
  it("AC-26 가져올 곡을 기존 곡 사이로 옮기면 기존 곡의 서로 간 순서는 그대로여야 한다", () => {
    expect(moveImportRow([X, Y, A, B], 2, 1)).toEqual([X, A, Y, B]);
    expect(moveImportRow([X, Y, A, B], 3, 0)).toEqual([B, X, Y, A]);
  });

  // AC-26
  it("AC-26 가져올 곡끼리 자리를 바꿀 수 있어야 한다", () => {
    expect(moveImportRow([X, Y, A, B], 3, 2)).toEqual([X, Y, B, A]);
    expect(moveImportRow([X, Y, A, B], 2, 3)).toEqual([X, Y, B, A]);
  });

  // AC-26 — the week's own songs have no way to move.
  it.each([
    ["기존 곡을 아래로", 0, 1],
    ["기존 곡을 맨 뒤로", 1, 3],
    ["범위 밖 from (음수)", -1, 0],
    ["범위 밖 from (길이)", 4, 0],
  ])("AC-26 %s 옮기려 하면 순서가 그대로여야 한다", (_label, from, to) => {
    expect(moveImportRow([X, Y, A, B], from, to)).toEqual([X, Y, A, B]);
  });
});

describe("toImportBody", () => {
  // AC-26
  it("AC-26 기존 곡이 있으면 화면 순서대로 score_id · post_order_no 를 실어야 한다", () => {
    expect(toImportBody("2027-01-03", [X, A, Y, B])).toStrictEqual({
      week_of: "2027-01-03",
      order: [{ score_id: "x" }, { post_order_no: 1 }, { score_id: "y" }, { post_order_no: 3 }],
    });
  });

  // AC-26
  it("AC-26 기존 곡 순서 그대로면 그 순서를 그대로 실어야 한다", () => {
    expect(toImportBody("2027-01-03", [X, Y, A, B])).toStrictEqual({
      week_of: "2027-01-03",
      order: [{ score_id: "x" }, { score_id: "y" }, { post_order_no: 1 }, { post_order_no: 3 }],
    });
  });

  // AC-26
  it("AC-26 빈 주차면 가져올 곡만 화면 순서대로 실어야 한다", () => {
    expect(toImportBody("2027-01-10", [B, A])).toStrictEqual({
      week_of: "2027-01-10",
      order: [{ post_order_no: 3 }, { post_order_no: 1 }],
    });
  });
});

describe("canImport", () => {
  // AC-26 — 확정 A: nothing to bring in, nothing to press.
  it("AC-26 준비됐고 가져올 곡이 있고 보내는 중이 아니면 true 여야 한다", () => {
    expect(canImport({ planStatus: "ready", importableCount: 2, submitting: false })).toBe(true);
  });

  // AC-26
  it.each([
    ["가져올 곡 0", { planStatus: "ready", importableCount: 0, submitting: false }],
    ["불러오는 중", { planStatus: "loading", importableCount: 2, submitting: false }],
    ["미리보기 실패", { planStatus: "error", importableCount: 2, submitting: false }],
    ["보내는 중", { planStatus: "ready", importableCount: 2, submitting: true }],
  ] as const)("AC-26 %s 이면 false 여야 한다", (_label, state) => {
    expect(canImport(state)).toBe(false);
  });
});

describe("importTargetFrom", () => {
  const LEADS = ["t1", "t2"];

  // AC-26
  it("AC-26 인도자 팀과 일요일이면 그대로 돌려줘야 한다", () => {
    expect(importTargetFrom(new URLSearchParams("team=t1&week=2027-01-03"), LEADS)).toEqual({
      teamId: "t1",
      weekOf: "2027-01-03",
    });
  });

  // AC-26
  it("AC-26 평일이면 그 주 일요일(그 날 또는 그 앞)로 바꿔야 한다", () => {
    expect(importTargetFrom(new URLSearchParams("team=t2&week=2027-01-06"), LEADS)).toEqual({
      teamId: "t2",
      weekOf: "2027-01-03",
    });
    expect(importTargetFrom(new URLSearchParams("team=t1&week=2027-01-09"), LEADS)).toEqual({
      teamId: "t1",
      weekOf: "2027-01-03",
    });
  });

  // AC-26
  it.each([
    ["인도자가 아닌 팀", "team=m1&week=2027-01-03"],
    ["team 없음", "week=2027-01-03"],
    ["week 없음", "team=t1"],
    ["날짜가 아님", "team=t1&week=abc"],
    ["없는 날짜", "team=t1&week=2027-02-30"],
    ["모양이 다른 날짜", "team=t1&week=2027-1-3"],
  ])("AC-26 %s 이면 null 이어야 한다", (_label, query) => {
    expect(importTargetFrom(new URLSearchParams(query), LEADS)).toBeNull();
  });

  // AC-26
  it("AC-26 인도자 팀이 하나도 없으면 null 이어야 한다", () => {
    expect(importTargetFrom(new URLSearchParams("team=t1&week=2027-01-03"), [])).toBeNull();
  });
});
