/**
 * The board's pure helpers: month arithmetic, the labels a row and the detail
 * panel print, and the picker's bounds. The clock is always an argument here,
 * so nothing in this file depends on the day it runs.
 */
import { describe, expect, it } from "vitest";

import {
  REPORT_REASONS,
  SEASONS,
  WITHDRAWN_AUTHOR,
  authorLabel,
  boardMonthLimit,
  canGoNextMonth,
  compareYearMonth,
  isMonthSelectable,
  pickerYearBounds,
  reportButtonOf,
  seasonDotClass,
  seasonLabel,
  songCountLabel,
  songsPreview,
  stepMonth,
  worshipDateLabel,
  worshipDayLabel,
  yearMonthLabel,
  yearMonthOf,
} from "./board";

describe("stepMonth", () => {
  // AC-506
  it("AC-506 12월에서 한 달 뒤로 가면 다음 해 1월이어야 한다", () => {
    expect(stepMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
  });

  // AC-506
  it("AC-506 1월에서 한 달 앞으로 가면 지난 해 12월이어야 한다", () => {
    expect(stepMonth({ year: 2027, month: 1 }, -1)).toEqual({ year: 2026, month: 12 });
  });

  // AC-506
  it("AC-506 해 안에서 한 달 앞으로 가면 달만 줄어야 한다", () => {
    expect(stepMonth({ year: 2026, month: 6 }, -1)).toEqual({ year: 2026, month: 5 });
    expect(stepMonth({ year: 2026, month: 6 }, 1)).toEqual({ year: 2026, month: 7 });
  });

  // AC-506
  it("AC-506 12달을 더하거나 빼면 해만 바뀌어야 한다", () => {
    expect(stepMonth({ year: 2026, month: 12 }, 12)).toEqual({ year: 2027, month: 12 });
    expect(stepMonth({ year: 2026, month: 12 }, -12)).toEqual({ year: 2025, month: 12 });
    expect(stepMonth({ year: 2026, month: 1 }, -12)).toEqual({ year: 2025, month: 1 });
  });

  // AC-506 — boundary: more than a year at once, and 0.
  it("AC-506 여러 해를 한 번에 넘거나 0 이면 그만큼만 움직여야 한다", () => {
    expect(stepMonth({ year: 2026, month: 12 }, 25)).toEqual({ year: 2029, month: 1 });
    expect(stepMonth({ year: 2026, month: 1 }, -13)).toEqual({ year: 2024, month: 12 });
    expect(stepMonth({ year: 2026, month: 7 }, 0)).toEqual({ year: 2026, month: 7 });
  });
});

describe("yearMonthOf", () => {
  // AC-506 — local midnight of New Year's day is already the new month, even
  // though its UTC instant is still in December east of Greenwich.
  it("AC-506 현지 1월 1일 0시 30분이면 그 해 1월이어야 한다", () => {
    expect(yearMonthOf(new Date(2027, 0, 1, 0, 30))).toEqual({ year: 2027, month: 1 });
  });

  // AC-506
  it("AC-506 현지 12월 31일 23시 59분이면 그 해 12월이어야 한다", () => {
    expect(yearMonthOf(new Date(2026, 11, 31, 23, 59))).toEqual({ year: 2026, month: 12 });
    expect(yearMonthOf(new Date(2026, 11, 16, 10, 0))).toEqual({ year: 2026, month: 12 });
  });
});

describe("compareYearMonth", () => {
  // AC-506
  it("AC-506 해가 먼저, 같으면 달로 앞뒤를 가려야 한다", () => {
    expect(compareYearMonth({ year: 2026, month: 12 }, { year: 2027, month: 1 })).toBeLessThan(0);
    expect(compareYearMonth({ year: 2027, month: 1 }, { year: 2026, month: 12 })).toBeGreaterThan(
      0
    );
    expect(compareYearMonth({ year: 2026, month: 3 }, { year: 2026, month: 3 })).toBe(0);
    expect(compareYearMonth({ year: 2026, month: 2 }, { year: 2026, month: 11 })).toBeLessThan(0);
  });
});

describe("canGoNextMonth · isMonthSelectable", () => {
  // AC-507
  it("AC-507 보고 있는 달이 이번 달이면 다음 달로 갈 수 없어야 한다", () => {
    expect(canGoNextMonth({ year: 2026, month: 12 }, { year: 2026, month: 12 })).toBe(false);
  });

  // AC-507
  it("AC-507 보고 있는 달이 이번 달보다 앞이면 다음 달로 갈 수 있어야 한다", () => {
    expect(canGoNextMonth({ year: 2026, month: 11 }, { year: 2026, month: 12 })).toBe(true);
    expect(canGoNextMonth({ year: 2025, month: 12 }, { year: 2026, month: 1 })).toBe(true);
  });

  // AC-511 — the picker's rule: this month and before, never after.
  it("AC-511 이번 달까지는 고를 수 있고 그 뒤의 달은 고를 수 없어야 한다", () => {
    const today = { year: 2026, month: 6 };
    expect(isMonthSelectable({ year: 2026, month: 6 }, today)).toBe(true);
    expect(isMonthSelectable({ year: 2026, month: 1 }, today)).toBe(true);
    expect(isMonthSelectable({ year: 2025, month: 12 }, today)).toBe(true);
    expect(isMonthSelectable({ year: 2026, month: 7 }, today)).toBe(false);
    expect(isMonthSelectable({ year: 2027, month: 1 }, today)).toBe(false);
  });
});

describe("날짜·문구", () => {
  // AC-507
  it("AC-507 예배일은 'M월 D일' 로, 앞의 0 없이 보여야 한다", () => {
    expect(worshipDayLabel("2026-12-25")).toBe("12월 25일");
    expect(worshipDayLabel("2026-01-05")).toBe("1월 5일");
  });

  // AC-507
  it("AC-507 상세의 예배일은 해까지 'YYYY년 M월 D일' 로 보여야 한다", () => {
    expect(worshipDateLabel("2026-12-25")).toBe("2026년 12월 25일");
    expect(worshipDateLabel("2027-03-01")).toBe("2027년 3월 1일");
  });

  // AC-507
  it("AC-507 연월은 'YYYY년 M월' 로 보여야 한다", () => {
    expect(yearMonthLabel({ year: 2026, month: 12 })).toBe("2026년 12월");
    expect(yearMonthLabel({ year: 2027, month: 1 })).toBe("2027년 1월");
  });

  // AC-507
  it("AC-507 곡 미리보기는 ' · ' 로 잇고 곡이 더 있으면 ' …' 를 붙여야 한다", () => {
    expect(songsPreview(["a", "b", "c"], 5)).toBe("a · b · c …");
    expect(songsPreview(["a", "b", "c"], 3)).toBe("a · b · c");
    expect(songsPreview(["a"], 1)).toBe("a");
    expect(songsPreview([], 0)).toBe("");
  });

  // AC-507
  it("AC-507 곡 수는 'N곡' 이어야 한다", () => {
    expect(songCountLabel(6)).toBe("6곡");
    expect(songCountLabel(0)).toBe("0곡");
  });

  // AC-507
  it("AC-507 작성자가 null 이면 '탈퇴한 사용자', 아니면 닉네임 그대로여야 한다", () => {
    expect(WITHDRAWN_AUTHOR).toBe("탈퇴한 사용자");
    expect(authorLabel(null)).toBe("탈퇴한 사용자");
    expect(authorLabel("찬양")).toBe("찬양");
  });
});

describe("절기 표", () => {
  // AC-513 — the chips are drawn from this table, in this order.
  it("AC-513 절기는 부활절·맥추감사절·추수감사절·성탄절 순서와 고정 색 클래스여야 한다", () => {
    expect(SEASONS).toEqual([
      { key: "easter", label: "부활절", dotClass: "bg-[#d0a93c]" },
      { key: "wheat_harvest", label: "맥추감사절", dotClass: "bg-[#5f9c5a]" },
      { key: "thanksgiving", label: "추수감사절", dotClass: "bg-[#c46a2b]" },
      { key: "christmas", label: "성탄절", dotClass: "bg-[#cf4a4a]" },
    ]);
  });

  // AC-516
  it("AC-516 절기 이름과 색은 표에서 찾고 절기가 없으면 null 과 투명이어야 한다", () => {
    expect(seasonLabel("christmas")).toBe("성탄절");
    expect(seasonLabel("wheat_harvest")).toBe("맥추감사절");
    expect(seasonLabel(null)).toBeNull();
    expect(seasonDotClass("easter")).toBe("bg-[#d0a93c]");
    expect(seasonDotClass("thanksgiving")).toBe("bg-[#c46a2b]");
    expect(seasonDotClass(null)).toBe("bg-transparent");
  });
});

describe("pickerYearBounds", () => {
  // AC-507
  it("AC-507 최소는 글 있는 해와 보고 있는 해 중 가장 이른 해, 최대는 이번 해여야 한다", () => {
    expect(pickerYearBounds([2024, 2026], 2026, 2026)).toEqual({ min: 2024, max: 2026 });
    expect(pickerYearBounds([], 2025, 2026)).toEqual({ min: 2025, max: 2026 });
  });

  // AC-515 — a year reached with the arrows stays reachable in the picker,
  // and the order of years_with_posts does not matter.
  it("AC-515 화살표로 간 해가 글 있는 해보다 이르면 그 해가 최소여야 한다", () => {
    expect(pickerYearBounds([2025, 2026], 2023, 2026)).toEqual({ min: 2023, max: 2026 });
    expect(pickerYearBounds([2026, 2022, 2025], 2026, 2027)).toEqual({ min: 2022, max: 2027 });
  });
});

describe("boardMonthLimit", () => {
  const today = { year: 2026, month: 12 };

  // AC-609
  it("AC-609 글이 없거나 이번 달까지만 있으면 이번 달이어야 한다", () => {
    expect(boardMonthLimit(today, today, [], [])).toEqual({ year: 2026, month: 12 });
    expect(boardMonthLimit(today, today, null, [])).toEqual({ year: 2026, month: 12 });
    expect(boardMonthLimit(today, today, [3, 12], [2025, 2026])).toEqual({
      year: 2026,
      month: 12,
    });
    expect(
      boardMonthLimit({ year: 2026, month: 6 }, { year: 2026, month: 6 }, [1, 6], [2026])
    ).toEqual({ year: 2026, month: 6 });
  });

  // AC-609
  it("AC-609 보고 있는 해의 더 늦은 달에 글이 있으면 그 달이어야 한다", () => {
    expect(
      boardMonthLimit({ year: 2026, month: 6 }, { year: 2026, month: 6 }, [8, 1], [2026])
    ).toEqual({ year: 2026, month: 8 });
    expect(
      boardMonthLimit({ year: 2026, month: 6 }, { year: 2026, month: 3 }, [3, 11], [2025, 2026])
    ).toEqual({ year: 2026, month: 11 });
  });

  // AC-609 — [결정] 7: a later year not yet viewed stays open through its December.
  it("AC-609 보고 있는 해보다 늦은 해에 글이 있으면 그 해 12월이어야 한다", () => {
    expect(boardMonthLimit(today, today, [12], [2026, 2027])).toEqual({ year: 2027, month: 12 });
    expect(boardMonthLimit(today, { year: 2025, month: 4 }, [4], [2027, 2025])).toEqual({
      year: 2027,
      month: 12,
    });
  });

  // AC-609
  it("AC-609 그 늦은 해를 보고 있으면 그 해의 마지막 글 달이어야 한다", () => {
    expect(boardMonthLimit(today, { year: 2027, month: 1 }, [1], [2026, 2027])).toEqual({
      year: 2027,
      month: 1,
    });
    expect(boardMonthLimit(today, { year: 2027, month: 1 }, [1, 3], [2026, 2027])).toEqual({
      year: 2027,
      month: 3,
    });
  });

  // AC-609 — while the viewed year's months are unknown, that year is open through December.
  it("AC-609 보고 있는 해의 달을 아직 모르면(null) 그 해 12월까지여야 한다", () => {
    expect(
      boardMonthLimit({ year: 2026, month: 6 }, { year: 2026, month: 6 }, null, [2026])
    ).toEqual({ year: 2026, month: 12 });
  });

  // AC-609 — the limit never falls before this month.
  it("AC-609 글 있는 마지막 달이 이번 달보다 이르면 이번 달이어야 한다", () => {
    expect(boardMonthLimit(today, { year: 2025, month: 5 }, [5], [2024, 2025])).toEqual({
      year: 2026,
      month: 12,
    });
  });
});

describe("상한을 받은 달 이동 규칙", () => {
  const limit = { year: 2027, month: 1 };

  // AC-609
  it("AC-609 상한이 이번 달보다 늦으면 [다음 달]은 상한 앞까지 열려야 한다", () => {
    expect(canGoNextMonth({ year: 2026, month: 12 }, limit)).toBe(true);
    expect(canGoNextMonth({ year: 2027, month: 1 }, limit)).toBe(false);
  });

  // AC-609
  it("AC-609 피커는 상한 달까지 고를 수 있고 그 뒤는 고를 수 없어야 한다", () => {
    expect(isMonthSelectable({ year: 2027, month: 1 }, limit)).toBe(true);
    expect(isMonthSelectable({ year: 2026, month: 12 }, limit)).toBe(true);
    expect(isMonthSelectable({ year: 2027, month: 2 }, limit)).toBe(false);
  });

  // AC-609
  it("AC-609 피커의 최대 해는 상한의 해여야 한다", () => {
    expect(pickerYearBounds([2026, 2027], 2026, limit.year)).toEqual({ min: 2026, max: 2027 });
  });
});

describe("신고 사유 표", () => {
  // AC-33
  it("AC-33 사유는 광고 · 욕설·비방 · 개인정보 · 기타 순서이고 키가 서버의 네 값이어야 한다", () => {
    expect(REPORT_REASONS.map((reason) => [reason.key, reason.label])).toEqual([
      ["ad", "광고"],
      ["abuse", "욕설·비방"],
      ["personal_info", "개인정보"],
      ["other", "기타"],
    ]);
  });
});

describe("reportButtonOf", () => {
  // AC-33
  it("AC-33 남의 글이고 신고하지 않았으면 [신고] 활성이어야 한다", () => {
    expect(reportButtonOf({ isMine: false, reportedByMe: false })).toEqual({
      label: "신고",
      disabled: false,
    });
  });

  // AC-33
  it("AC-33 내 글이면 [신고] 비활성이어야 한다", () => {
    expect(reportButtonOf({ isMine: true, reportedByMe: false })).toEqual({
      label: "신고",
      disabled: true,
    });
  });

  // AC-33
  it("AC-33 이미 신고했으면 [신고함] 비활성이어야 한다", () => {
    expect(reportButtonOf({ isMine: false, reportedByMe: true })).toEqual({
      label: "신고함",
      disabled: true,
    });
  });

  // AC-33 — the server never answers both, but "reported" wins if it does.
  it("AC-33 내 글이면서 신고함이면 [신고함] 비활성이어야 한다", () => {
    expect(reportButtonOf({ isMine: true, reportedByMe: true })).toEqual({
      label: "신고함",
      disabled: true,
    });
  });
});
