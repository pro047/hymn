import { describe, expect, it } from "vitest";

import type { Team } from "../api/teams";
import { pickTabTeam, tabOf, teamSwitchPath } from "./mobile-nav";

const team = (id: string, role = "leader"): Team => ({
  id,
  name: "찬양팀",
  churchId: "c1",
  churchName: "교회",
  role,
});
const [A, B] = [team("a"), team("b")];

describe("pickTabTeam", () => {
  it("지금 화면의 팀 → 기억한 팀 → 첫 팀 순서로 골라야 한다", () => {
    expect(pickTabTeam([A, B], A, "b")).toBe(A);
    expect(pickTabTeam([A, B], null, "b")).toBe(B);
    expect(pickTabTeam([A, B], null, "gone")).toBe(A);
    expect(pickTabTeam([A, B], null, null)).toBe(A);
    expect(pickTabTeam([], null, "a")).toBeNull();
  });
});

describe("tabOf", () => {
  it("탭에 없는 주소는 어느 탭도 아니어야 한다", () => {
    expect(tabOf("/terms")).toBeNull();
    expect(tabOf("/teams/a/other")).toBeNull();
  });
  it("끝 슬래시가 있어도 같은 탭이어야 한다", () => {
    expect(tabOf("/board/")).toBe("board");
    expect(tabOf("/teams/a/library/")).toBe("library");
    expect(tabOf("/")).toBe("conti");
  });
});

describe("teamSwitchPath", () => {
  it("콘티에서는 보던 날을 버리고 넘겨받은 그 팀의 날로 가야 한다", () => {
    expect(teamSwitchPath("/teams/a/conti/2026-12-16", B, "2026-12-27")).toBe(
      "/teams/b/conti/2026-12-27"
    );
  });
  it("날짜가 아닌 주소면 이번 주로 가야 한다", () => {
    expect(teamSwitchPath("/teams/a/conti/nope", B, "2026-12-27")).toBe(
      "/teams/b/conti/2026-12-27"
    );
  });
});
