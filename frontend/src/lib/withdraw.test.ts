import { describe, expect, it } from "vitest";

import {
  WITHDRAW_CONFIRM_PHRASE,
  blockingTeamMessage,
  isWithdrawConfirmed,
  parseBlockingTeams,
  teamLabel,
  teamManagePath,
  type BlockingTeam,
} from "./withdraw";

const HANDOVER_TEAM: BlockingTeam = {
  id: "t1",
  name: "찬양팀",
  churchName: "○○교회",
  reason: "leader_handover_required",
};
const PROTECTED_TEAM: BlockingTeam = {
  id: "t2",
  name: "찬양팀",
  churchName: "우리교회",
  reason: "protected_team",
};

const blockedBody = (teams: unknown) => ({
  detail: { message: "탈퇴하기 전에 정리해야 할 팀이 있습니다.", blocking_teams: teams },
});

// AC-21
describe("isWithdrawConfirmed", () => {
  it("AC-21 확인 문구는 정확히 '탈퇴' 여야 한다", () => {
    expect(WITHDRAW_CONFIRM_PHRASE).toBe("탈퇴");
  });

  it("AC-21 '탈퇴' 를 입력하면 참이어야 한다", () => {
    expect(isWithdrawConfirmed("탈퇴")).toBe(true);
  });

  // The server compares the exact string; trimming here would enable a button
  // whose request the server then answers with 422.
  it.each(["", "탈퇴 ", " 탈퇴", "탈 퇴", "탈퇴하기", "withdraw", "탈"])(
    "AC-21 %j 를 입력하면 거짓이어야 한다",
    (input) => {
      expect(isWithdrawConfirmed(input)).toBe(false);
    }
  );
});

// AC-21
describe("parseBlockingTeams", () => {
  it("AC-21 409 본문의 팀 목록을 camelCase 로, 순서 그대로 바꿔야 한다", () => {
    const payload = blockedBody([
      { id: "t1", name: "찬양팀", church_name: "○○교회", reason: "leader_handover_required" },
      { id: "t2", name: "찬양팀", church_name: "우리교회", reason: "protected_team" },
    ]);

    expect(parseBlockingTeams(payload)).toEqual([HANDOVER_TEAM, PROTECTED_TEAM]);
  });

  it("AC-21 church_name 이 빈 문자열이면 빈 문자열 그대로여야 한다", () => {
    const payload = blockedBody([
      { id: "t1", name: "찬양팀", church_name: "", reason: "leader_handover_required" },
    ]);

    expect(parseBlockingTeams(payload)).toEqual([{ ...HANDOVER_TEAM, churchName: "" }]);
  });

  it.each([
    ["detail 이 문자열", { detail: "이미 속한 팀입니다." }],
    ["detail 이 배열", { detail: [{ loc: ["body", "confirm"], msg: "x", type: "literal_error" }] }],
    ["blocking_teams 누락", { detail: { message: "탈퇴하기 전에 정리해야 할 팀이 있습니다." } }],
    ["blocking_teams 가 배열이 아님", blockedBody("t1")],
    [
      "알 수 없는 reason",
      blockedBody([{ id: "t1", name: "찬양팀", church_name: "○○교회", reason: "something_else" }]),
    ],
    [
      "id 가 없는 팀",
      blockedBody([{ name: "찬양팀", church_name: "○○교회", reason: "protected_team" }]),
    ],
    ["본문이 null", null],
    ["detail 없음", {}],
  ])("AC-21 %s 이면 null 이어야 한다", (_label, payload) => {
    expect(parseBlockingTeams(payload)).toBeNull();
  });
});

// AC-21
describe("teamLabel · blockingTeamMessage", () => {
  it("AC-21 라벨은 '교회 이름 팀 이름' 이어야 한다", () => {
    expect(teamLabel(HANDOVER_TEAM)).toBe("○○교회 찬양팀");
  });

  it("AC-21 교회 이름이 비면 앞 공백 없이 팀 이름만이어야 한다", () => {
    expect(teamLabel({ ...HANDOVER_TEAM, churchName: "" })).toBe("찬양팀");
  });

  it("AC-21 인도자 넘기기가 필요한 팀의 문장", () => {
    expect(blockingTeamMessage(HANDOVER_TEAM)).toBe(
      "○○교회 찬양팀의 인도자를 넘긴 뒤 탈퇴할 수 있습니다."
    );
  });

  it("AC-21 보호된 팀의 문장", () => {
    expect(blockingTeamMessage(PROTECTED_TEAM)).toBe(
      "우리교회 찬양팀은 교회 태블릿이 악보를 보는 팀이라 탈퇴로 지울 수 없습니다."
    );
  });

  it("AC-21 교회 이름이 비면 문장도 팀 이름으로 시작해야 한다", () => {
    expect(blockingTeamMessage({ ...HANDOVER_TEAM, churchName: "" })).toBe(
      "찬양팀의 인도자를 넘긴 뒤 탈퇴할 수 있습니다."
    );
  });
});

// AC-21
describe("teamManagePath", () => {
  it("AC-21 팀 관리 화면 경로여야 한다", () => {
    expect(teamManagePath("t1")).toBe("/teams/t1/manage");
  });

  it("AC-21 팀 id 는 경로 조각으로 인코딩해야 한다", () => {
    expect(teamManagePath("a/b")).toBe("/teams/a%2Fb/manage");
  });
});
