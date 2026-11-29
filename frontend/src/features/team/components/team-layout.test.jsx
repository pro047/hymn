/**
 * @vitest-environment jsdom
 *
 * The frame of every screen inside a team: the header that says which team
 * and which role, the menu that role gets, and the wait for GET /teams before
 * anything inside asks the server for that team's data.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { upcomingSundayOf } from "../../../lib/dates";
import TeamLayout from "./team-layout";

const W = upcomingSundayOf();

const LEADER_TEAM = {
  id: "t1",
  name: "청년부 찬양팀",
  church_id: "c1",
  church_name: "작은샘골사랑의교회",
  role: "leader",
};
const MEMBER_TEAM = { ...LEADER_TEAM, role: "member" };
const OTHER_LEADER_TEAM = { ...LEADER_TEAM, id: "t0", name: "장년부 찬양팀", role: "leader" };

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

function stubTeams(teams, status = 200) {
  const fetchMock = vi.fn(() => reply(status, teams));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderLayout({ teamId = "t1", active = "conti" } = {}) {
  const child = vi.fn((ctx) => <p>자식 화면 {ctx.role ?? "없음"}</p>);
  render(
    <MemoryRouter initialEntries={[`/teams/${teamId}/conti/${W}`]}>
      <TeamLayout teamId={teamId} active={active}>
        {child}
      </TeamLayout>
    </MemoryRouter>
  );
  return child;
}

const hrefOf = (scope, name) => scope.getByRole("link", { name }).getAttribute("href");

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("팀 화면 틀", () => {
  // AC-412
  it("인도자 팀이면 헤더에 메인·팀 이름·인도자 배지와 인도자 메뉴가 있어야 한다 (AC-412)", async () => {
    stubTeams([LEADER_TEAM]);

    renderLayout();

    await screen.findByText("자식 화면 leader");
    const header = within(screen.getByRole("banner"));
    expect(hrefOf(header, "메인")).toBe("/");
    expect(header.getByText(/청년부 찬양팀/)).toBeTruthy();
    expect(header.getByText("인도자")).toBeTruthy();
    expect(hrefOf(header, "콘티")).toBe(`/teams/t1/conti/${W}`);
    expect(hrefOf(header, "보관함")).toBe("/teams/t1/library");
    expect(hrefOf(header, "팀 관리")).toBe("/teams/t1/manage");
    expect(hrefOf(header, "마이페이지")).toBe("/account");
    expect(header.getByRole("button", { name: "로그아웃" })).toBeTruthy();
  });

  // AC-412
  it("팀원 팀이면 팀원 배지와 콘티·마이페이지 메뉴만 있어야 한다 (AC-412)", async () => {
    stubTeams([MEMBER_TEAM]);

    renderLayout();

    await screen.findByText("자식 화면 member");
    const header = within(screen.getByRole("banner"));
    expect(header.getByText("팀원")).toBeTruthy();
    expect(header.queryByText("인도자")).toBeNull();
    expect(hrefOf(header, "콘티")).toBe(`/teams/t1/conti/${W}`);
    expect(hrefOf(header, "마이페이지")).toBe("/account");
    expect(screen.queryByRole("link", { name: "보관함" })).toBeNull();
    expect(screen.queryByRole("link", { name: "팀 관리" })).toBeNull();
  });

  // AC-412
  it("팀 전환 드롭다운은 없어야 한다 (AC-412)", async () => {
    stubTeams([OTHER_LEADER_TEAM, LEADER_TEAM]);

    renderLayout();

    await screen.findByText("자식 화면 leader");
    expect(screen.queryAllByRole("combobox")).toHaveLength(0);
    expect(screen.queryAllByRole("listbox")).toHaveLength(0);
  });

  // AC-412: the role is the one held in the team of the address, not any other.
  it("다른 팀에서는 인도자여도 이 팀이 팀원이면 팀원 메뉴를 보여줘야 한다 (AC-412)", async () => {
    stubTeams([OTHER_LEADER_TEAM, MEMBER_TEAM]);

    const child = renderLayout();

    await screen.findByText("자식 화면 member");
    expect(child).toHaveBeenLastCalledWith(
      expect.objectContaining({
        role: "member",
        team: expect.objectContaining({ id: "t1", name: "청년부 찬양팀" }),
      })
    );
    expect(screen.queryByRole("link", { name: "보관함" })).toBeNull();
    expect(screen.queryByRole("link", { name: "팀 관리" })).toBeNull();
  });

  // AC-412
  it("자식에게 팀과 역할을 camelCase 팀 객체로 넘겨야 한다 (AC-412)", async () => {
    stubTeams([LEADER_TEAM]);

    const child = renderLayout();

    await screen.findByText("자식 화면 leader");
    expect(child).toHaveBeenLastCalledWith({
      team: {
        id: "t1",
        name: "청년부 찬양팀",
        churchId: "c1",
        churchName: "작은샘골사랑의교회",
        role: "leader",
      },
      role: "leader",
    });
  });

  // AC-412: rendering the child early would let it send its own team request
  // before the membership is known.
  it("GET /teams 응답 전에는 자식을 그리지 않아야 한다 (AC-412)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => {}))
    );

    const child = renderLayout();

    expect(await screen.findByText("불러오는 중…")).toBeTruthy();
    expect(child).not.toHaveBeenCalled();
    expect(screen.queryByText(/자식 화면/)).toBeNull();
  });

  // AC-412 · AC-415
  it("목록에 없는 팀이면 거부 안내만 그리고 자식은 그리지 않아야 한다 (AC-412)", async () => {
    stubTeams([LEADER_TEAM]);

    const child = renderLayout({ teamId: "zzz" });

    expect(await screen.findByText(/이 팀의 화면을 볼 수 없습니다/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "메인으로" }).getAttribute("href")).toBe("/");
    expect(child).not.toHaveBeenCalled();
  });

  // AC-412: [결정] 4 — a failed GET /teams draws the leader's screen and
  // leaves the refusal to the server.
  it("GET /teams 가 실패하면 팀과 역할을 null 로 넘겨 자식을 그려야 한다 (AC-412)", async () => {
    stubTeams({ detail: "서버 오류" }, 500);

    const child = renderLayout();

    await screen.findByText("자식 화면 없음");
    expect(child).toHaveBeenLastCalledWith({ team: null, role: null });
  });

  // AC-412
  it("자식은 main 안에 그려야 한다 (AC-412)", async () => {
    stubTeams([LEADER_TEAM]);

    renderLayout();

    const text = await screen.findByText("자식 화면 leader");
    expect(within(screen.getByRole("main")).getByText("자식 화면 leader")).toBe(text);
  });
});
