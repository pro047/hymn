/**
 * @vitest-environment jsdom
 *
 * M11 11.1: the frame below 768px — the tab bar, the team line, [마이] — and
 * that nothing of it shows from 768px up. Whole-app renders over a fake server:
 * what is pinned is where each tap leads, which no single part decides alone.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, MemoryRouter, RouterProvider, useLocation } from "react-router-dom";

import { endSession, logout } from "./api/client";
import App from "./App";
import { shiftWeek } from "./lib/board-post";
import { upcomingSundayOf } from "./lib/dates";
import { forgetTeam } from "./lib/last-team";

const W = upcomingSundayOf();
// In the last days of December the coming Sunday can be next year's.
const W_YEAR = Number(W.slice(0, 4)) === new Date().getFullYear() ? "" : `${W.slice(0, 4)}년 `;
const W_TITLE = `${W_YEAR}${Number(W.slice(5, 7))}월 ${Number(W.slice(8))}일 콘티`;
const LAST_TEAM = "hymn_last_team";

const team = (id, role, name, church = "작은샘골사랑의교회") => ({
  id,
  name,
  church_id: `c-${id}`,
  church_name: church,
  role,
});
const T1 = team("t1", "leader", "찬양팀");
const T2 = team("t2", "leader", "청년부 찬양팀", "큰샘교회");
const T3 = team("t3", "member", "새벽 찬양팀", "새벽교회");

const SONG = {
  song_id: "s1",
  title: "은혜",
  file_url: null,
  download_url: null,
  last_used: null,
  use_count: 0,
};

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

function fakeServer({ teams = [T1], teamsStatus = 200, teamsReply } = {}) {
  const fetchMock = vi.fn((input) => {
    const path = new URL(String(input), "http://test").pathname;
    if (/\/teams$/.test(path)) {
      return teamsReply ?? reply(teamsStatus, teamsStatus === 200 ? teams : { detail: "고장" });
    }
    const code = path.match(/\/teams\/([^/]+)\/join-code$/);
    if (code) return reply(200, { code: `code${code[1]}` });
    const conti = path.match(/\/weeks\/([^/]+)\/conti$/);
    if (conti) return reply(200, { week_of: conti[1], slot_ratio: 0.75, pages: [] });
    if (/\/conti-posts/.test(path)) return reply(500, { detail: "게시판 고장" });
    if (/\/songs$/.test(path)) return reply(200, [SONG]);
    return reply(200, []);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// jsdom has no matchMedia, which the app reads as "wide".
function stubWidth(width) {
  let current = width;
  const listeners = new Set();
  vi.stubGlobal("matchMedia", (query) => {
    const min = Number(query.match(/min-width: (\d+)rem/)[1]) * 16;
    return {
      get matches() {
        return current >= min;
      },
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
    };
  });
  return (next) =>
    act(() => {
      current = next;
      listeners.forEach((listener) => listener());
    });
}

function Location() {
  const { pathname, search } = useLocation();
  return <output data-testid="location">{pathname + search}</output>;
}

const renderAt = (...entries) =>
  render(
    <MemoryRouter initialEntries={entries}>
      <App />
      <Location />
    </MemoryRouter>
  );

const location = () => screen.getByTestId("location").textContent;
const tabs = () => within(screen.getByRole("navigation", { name: "주 메뉴" }));
const tabList = () =>
  tabs()
    .getAllByRole("link")
    .map((link) => [link.textContent, link.getAttribute("href")]);
const currentTabs = () =>
  tabs()
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.textContent);
// The conti page has a <header> of its own further down.
const topBar = () => within(screen.getAllByRole("banner")[0]);
const teamLine = () => topBar().findByRole("button", { name: /찬양팀/ });
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));

const leaderTabs = (id) => [
  ["콘티", `/teams/${id}/conti/${W}`],
  ["보관함", `/teams/${id}/library`],
  ["게시판", "/board"],
  ["마이", "/my"],
];
const memberTabs = (id) => leaderTabs(id).filter(([label]) => label !== "보관함");
const NO_TEAM_TABS = [
  ["콘티", "/"],
  ["게시판", "/board"],
  ["마이", "/my"],
];

let setWidth;

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
  setWidth = stubWidth(390);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  forgetTeam();
  delete document.documentElement.dataset.theme;
});

describe("하단 탭", () => {
  it("AC-1 인도자에게 콘티·보관함·게시판·마이가 이 순서와 주소로 보여야 한다", async () => {
    fakeServer({ teams: [T1, T2] });
    renderAt(`/teams/t2/conti/${W}`);
    await teamLine();

    expect(tabList()).toEqual(leaderTabs("t2"));
  });

  it("AC-2 탭의 팀에서 팀원이면 보관함이 없고 탭이 3개여야 한다", async () => {
    fakeServer({ teams: [T1, T3] });
    renderAt(`/teams/t3/conti/${W}`);
    await teamLine();

    expect(tabList()).toEqual(memberTabs("t3"));
  });

  it.each(["/board", "/my", "/account", "/create-team"])(
    "AC-3 %s 의 탭은 기억한 팀을 가리켜야 한다",
    async (path) => {
      localStorage.setItem(LAST_TEAM, "t2");
      fakeServer({ teams: [T1, T2] });
      renderAt(path);

      await waitFor(() => expect(tabList()).toEqual(leaderTabs("t2")));
    }
  );

  it("AC-3 기억한 팀이 없으면 게시판의 탭은 첫 팀을 가리켜야 한다", async () => {
    fakeServer({ teams: [T3, T1] });
    renderAt("/board");

    await waitFor(() => expect(tabList()).toEqual(memberTabs("t3")));
  });

  it.each([
    [`/teams/t1/conti/${W}`, "콘티"],
    ["/teams/t1/conti/2026-09-13", "콘티"],
    ["/teams/t1/library", "보관함"],
    ["/board", "게시판"],
    ["/my", "마이"],
    ["/account", "마이"],
    ["/account?tab=posts", "마이"],
    ["/teams/t1/manage", "마이"],
    ["/create-team", "마이"],
  ])("AC-4 %s 에서는 [%s] 탭 하나만 지금 화면이어야 한다", async (path, label) => {
    fakeServer();
    renderAt(path);
    await waitFor(() => expect(tabList()).toEqual(leaderTabs("t1")));

    expect(currentTabs()).toEqual([label]);
  });

  it("AC-5 메뉴 열기 버튼과 사이드바가 없어야 한다", async () => {
    fakeServer();
    renderAt(`/teams/t1/conti/${W}`);
    await topBar().findByText("찬양팀");

    expect(screen.queryByRole("button", { name: "메뉴 열기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "메인" })).toBeNull();
    expect(screen.queryByText("내 팀")).toBeNull();
  });

  it("다른 탭으로 옮겨 팀 목록을 기다리는 동안에도 탭이 그대로여야 한다", async () => {
    fakeServer({ teams: [T1, T2] });
    renderAt("/teams/t2/library");
    await teamLine();

    fakeServer({ teamsReply: new Promise(() => {}) });
    fireEvent.click(tabs().getByRole("link", { name: "게시판" }));

    expect(location()).toBe("/board");
    expect(tabList()).toEqual(leaderTabs("t2"));
  });
});

describe("첫 화면", () => {
  it("AC-7 / 는 기억한 팀의 이번 주 콘티로 가고, 뒤로 가면 / 앞의 화면이어야 한다", async () => {
    localStorage.setItem(LAST_TEAM, "t2");
    fakeServer({ teams: [T1, T2] });
    const router = createMemoryRouter([{ path: "*", element: <App /> }], {
      initialEntries: ["/terms", "/"],
      initialIndex: 1,
    });
    render(<RouterProvider router={router} />);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/teams/t2/conti/${W}`));

    await act(() => router.navigate(-1));
    await settle();

    expect(router.state.location.pathname).toBe("/terms");
  });

  it.each([
    ["없으면", null],
    ["내 팀 목록에 없으면", "gone"],
  ])("AC-8 기억한 팀이 %s 첫 팀의 콘티로 가야 한다", async (_label, remembered) => {
    if (remembered) localStorage.setItem(LAST_TEAM, remembered);
    fakeServer({ teams: [T3, T1] });
    renderAt("/");

    await waitFor(() => expect(location()).toBe(`/teams/t3/conti/${W}`));
  });

  it("AC-9 팀이 0개면 안내와 콘티(/)·게시판·마이 탭이 보여야 한다", async () => {
    fakeServer({ teams: [] });
    renderAt("/");

    expect(await screen.findByText("아직 속한 팀이 없습니다.")).toBeTruthy();
    expect(location()).toBe("/");
    expect(tabList()).toEqual(NO_TEAM_TABS);
    expect(currentTabs()).toEqual(["콘티"]);
  });

  it("연 팀을 기억하고, AC-10 내 팀이 아닌 주소는 기억하지 않아야 한다", async () => {
    fakeServer({ teams: [T1, T2] });
    renderAt("/teams/t2/library");
    await teamLine();
    expect(localStorage.getItem(LAST_TEAM)).toBe("t2");
    cleanup();

    renderAt(`/teams/other/conti/${W}`);
    expect(await screen.findByRole("alert")).toBeTruthy();
    await settle();

    expect(localStorage.getItem(LAST_TEAM)).toBe("t2");
    expect(tabList()).toEqual(leaderTabs("t2"));
  });

  it("팀 목록이 실패하면 / 에 요청 실패를 보이고 다른 곳으로 보내지 않아야 한다", async () => {
    localStorage.setItem(LAST_TEAM, "t1");
    fakeServer({ teamsStatus: 500 });
    renderAt("/");

    expect(await screen.findByText("요청 실패")).toBeTruthy();
    await settle();
    expect(location()).toBe("/");
    expect(tabList()).toEqual(NO_TEAM_TABS);
  });

  it("팀 목록이 실패해도 팀 주소에서는 그 팀의 콘티·보관함 탭이 남고 기억하지 않아야 한다", async () => {
    localStorage.setItem(LAST_TEAM, "t1");
    fakeServer({ teamsStatus: 500 });
    renderAt(`/teams/t9/conti/${W}`);
    await screen.findByRole("heading", { name: W_TITLE });

    expect(tabList()).toEqual(leaderTabs("t9"));
    expect(localStorage.getItem(LAST_TEAM)).toBe("t1");
  });

  it("저장소가 기억한 팀의 읽기·쓰기를 막아도 화면이 열려야 한다", async () => {
    const real = window.localStorage;
    const guard = (method) =>
      vi.fn((key, ...rest) => {
        if (key === LAST_TEAM) throw new DOMException("blocked", "SecurityError");
        return real[method](key, ...rest);
      });
    const blocked = {
      getItem: guard("getItem"),
      setItem: guard("setItem"),
      removeItem: guard("removeItem"),
      clear: () => real.clear(),
    };
    vi.stubGlobal("localStorage", blocked);
    fakeServer({ teams: [T1, T2] });
    renderAt("/");

    expect(await screen.findByRole("heading", { name: W_TITLE })).toBeTruthy();
    expect(location()).toBe(`/teams/t1/conti/${W}`);
    expect(blocked.setItem).toHaveBeenCalledWith(LAST_TEAM, "t1");
    expect(() => endSession()).not.toThrow();
    expect(blocked.removeItem).toHaveBeenCalledWith(LAST_TEAM);
  });
});

describe("기억한 팀 지우기", () => {
  it("AC-28 마이에서 로그아웃하면 기억한 팀이 지워져야 한다", async () => {
    // jsdom does not navigate; it only logs that it cannot.
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.setItem(LAST_TEAM, "t1");
    fakeServer();
    renderAt("/my");

    fireEvent.click(await screen.findByRole("button", { name: "로그아웃" }));

    expect(localStorage.getItem(LAST_TEAM)).toBeNull();
    expect(localStorage.getItem("hymn_access_token")).toBeNull();
  });

  it("AC-28 로그아웃 뒤에 도착한 팀 목록이 기억을 되살리지 않아야 한다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let answer;
    fakeServer({ teamsReply: new Promise((resolve) => (answer = resolve)) });
    renderAt(`/teams/t1/conti/${W}`);

    logout();
    await act(async () => answer({ ok: true, status: 200, json: async () => [T1] }));
    await settle();

    expect(localStorage.getItem(LAST_TEAM)).toBeNull();
  });

  // The one teardown that expiry, a password change and withdrawal all go through.
  it("로그인이 풀리면(만료·비밀번호 변경·탈퇴) 기억한 팀이 지워져야 한다", () => {
    localStorage.setItem(LAST_TEAM, "t1");

    endSession();

    expect(localStorage.getItem(LAST_TEAM)).toBeNull();
  });
});

describe("팀 바꾸기", () => {
  const openSheet = async () => {
    const line = await teamLine();
    fireEvent.click(line);
    return within(screen.getByRole("dialog", { name: "내 팀" }));
  };

  it("AC-11 맨 위 줄에 팀 이름과 교회 이름이 있고 hymn 은 없어야 한다", async () => {
    fakeServer();
    renderAt(`/teams/t1/conti/${W}`);

    expect(await topBar().findByText("찬양팀")).toBeTruthy();
    expect(topBar().getByText("작은샘골사랑의교회")).toBeTruthy();
    expect(screen.queryByText("hymn")).toBeNull();
  });

  it("AC-12 팀 줄을 누르면 내 팀 목록이 열리고 지금 팀에만 표시가 있어야 한다", async () => {
    fakeServer({ teams: [T1, T2, T3] });
    renderAt("/teams/t2/library");

    const rows = (await openSheet()).getAllByRole("button");

    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("작은샘골사랑의교회"),
      expect.stringContaining("큰샘교회"),
      expect.stringContaining("새벽교회"),
    ]);
    expect(rows.map((row) => row.getAttribute("aria-current"))).toEqual([null, "true", null]);
  });

  const LAST_WEEK = shiftWeek(W, -1);
  it.each([
    [
      "콘티 → 같은 주차 콘티(D:2)",
      `/teams/t1/conti/${LAST_WEEK}`,
      "큰샘교회",
      `/teams/t2/conti/${LAST_WEEK}`,
    ],
    [
      "팀원인 팀도 같은 주차 콘티(D:2)",
      `/teams/t1/conti/${LAST_WEEK}`,
      "새벽교회",
      `/teams/t3/conti/${LAST_WEEK}`,
    ],
    ["보관함 → 보관함", "/teams/t1/library", "큰샘교회", "/teams/t2/library"],
    ["팀 관리 → 팀 관리", "/teams/t1/manage", "큰샘교회", "/teams/t2/manage"],
    ["팀원이면 보관함 → 이번 주 콘티", "/teams/t1/library", "새벽교회", `/teams/t3/conti/${W}`],
    ["팀원이면 팀 관리 → 이번 주 콘티", "/teams/t1/manage", "새벽교회", `/teams/t3/conti/${W}`],
  ])("AC-13 %s", async (_label, from, church, to) => {
    fakeServer({ teams: [T1, T2, T3] });
    renderAt(from);

    fireEvent.click((await openSheet()).getByRole("button", { name: new RegExp(church) }));

    expect(location()).toBe(to);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(await topBar().findByText(church)).toBeTruthy();
  });

  it("AC-13 팀 관리에서 팀을 바꾸면 새 팀의 초대 코드만 보여야 한다", async () => {
    fakeServer({ teams: [T1, T2] });
    renderAt("/teams/t1/manage");
    await screen.findByText("codet1");

    fireEvent.click((await openSheet()).getByRole("button", { name: /큰샘/ }));

    expect(screen.queryByText("codet1")).toBeNull();
    expect(await screen.findByText("codet2")).toBeTruthy();
  });

  it.each([
    ["바깥", (dialog) => fireEvent.click(dialog.parentElement)],
    ["Esc", () => fireEvent.keyDown(document.activeElement, { key: "Escape" })],
  ])("AC-14 %s 로 닫히고 포커스가 팀 줄로 돌아와야 한다", async (_label, close) => {
    fakeServer({ teams: [T1, T2] });
    renderAt("/teams/t1/library");
    await openSheet();
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.click(dialog);
    expect(screen.queryByRole("dialog")).not.toBeNull();
    close(dialog);

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(await teamLine());
  });

  it("AC-15 팀이 1개면 팀 줄에 누를 것이 추가 버튼뿐이어야 한다", async () => {
    fakeServer();
    renderAt("/teams/t1/library");
    await topBar().findByText("찬양팀");

    expect(
      topBar()
        .queryAllByRole("button")
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual(["추가"]);
    expect(topBar().queryAllByRole("link")).toEqual([]);
  });
});

describe("마이", () => {
  const menu = () =>
    [...screen.getByRole("main").querySelectorAll("a, button")].map((row) => row.textContent);
  const REST = ["계정 설정", "내 글", "다크 모드", "이용약관", "개인정보 처리방침", "로그아웃"];

  it("AC-16 메뉴가 시안 순서로 보여야 한다", async () => {
    fakeServer();
    renderAt("/my");

    await waitFor(() => expect(menu()).toEqual(["팀 관리", ...REST]));
    expect(topBar().getByText("마이")).toBeTruthy();
  });

  it("AC-17 팀 관리는 탭의 팀에서 인도자일 때만, 그 팀의 주소로 보여야 한다", async () => {
    localStorage.setItem(LAST_TEAM, "t2");
    fakeServer({ teams: [T3, T2] });
    renderAt("/my");
    expect((await screen.findByRole("link", { name: "팀 관리" })).getAttribute("href")).toBe(
      "/teams/t2/manage"
    );
    cleanup();

    localStorage.setItem(LAST_TEAM, "t3");
    renderAt("/my");
    await settle();
    expect(tabList()).toEqual(memberTabs("t3"));
    expect(menu()).toEqual(REST);
  });

  it("AC-18 계정·내 글은 제 주소로, 약관 둘은 새 창으로 열려야 한다", async () => {
    fakeServer();
    renderAt("/my");
    await settle();
    const link = (name) => screen.getByRole("link", { name });

    expect(link("계정 설정").getAttribute("href")).toBe("/account");
    expect(link("내 글").getAttribute("href")).toBe("/account?tab=posts");
    expect(link("이용약관").getAttribute("href")).toBe("/terms");
    expect(link("개인정보 처리방침").getAttribute("href")).toBe("/privacy");
    for (const name of ["이용약관", "개인정보 처리방침"]) {
      expect(link(name).getAttribute("target")).toBe("_blank");
      expect(link(name).getAttribute("rel")).toContain("noopener");
    }
  });

  it("AC-18 다크 모드는 켜고 끌 때 화면과 저장값이 함께 바뀌어야 한다", async () => {
    fakeServer();
    renderAt("/my");
    const toggle = await screen.findByRole("switch", { name: "다크 모드" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(localStorage.getItem("hymn_theme")).toBe("dark");

    fireEvent.click(toggle);
    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(localStorage.getItem("hymn_theme")).toBeNull();
  });

  it.each(["/my", "/account", "/board", `/teams/t1/conti/${W}`])(
    "AC-19 로그인한 좁은 화면 %s 에는 약관 줄이 없어야 한다",
    async (path) => {
      fakeServer();
      renderAt(path);
      await settle();

      expect(screen.queryByRole("contentinfo")).toBeNull();
    }
  );

  it.each(["/login", "/signup", "/forgot-password"])(
    "AC-19 로그인 전 좁은 화면 %s 에는 약관 줄이 있고 탭이 없어야 한다",
    async (path) => {
      localStorage.clear();
      fakeServer();
      renderAt(path);
      await settle();

      expect(location()).toBe(path);
      expect(screen.getByRole("contentinfo")).toBeTruthy();
      expect(screen.queryByRole("navigation", { name: "주 메뉴" })).toBeNull();
    }
  );

  it.each(["/terms", "/privacy", "/forgot-password", "/reset-password", "/join/BAD!", "/church"])(
    "D:4 로그인한 채 좁은 화면에서 연 %s 에는 탭 없이 약관 줄이 있어야 한다",
    async (path) => {
      fakeServer();
      renderAt(path);
      await settle();

      expect(location()).toBe(path);
      expect(screen.getByRole("contentinfo")).toBeTruthy();
      expect(screen.queryByRole("navigation", { name: "주 메뉴" })).toBeNull();
    }
  );

  it.each(["/account", "/teams/t1/manage", "/create-team"])(
    "AC-20 %s 의 맨 위 줄에 마이로 돌아가는 링크가 있어야 한다",
    async (path) => {
      fakeServer();
      renderAt(path);
      await settle();

      expect(topBar().getByRole("link", { name: "마이로 돌아가기" }).getAttribute("href")).toBe(
        "/my"
      );
    }
  );

  it("로그인 전 /my 는 로그인으로 가야 한다", async () => {
    localStorage.clear();
    fakeServer();
    renderAt("/my");

    expect(location()).toBe("/login");
  });
});

describe("넓은 화면", () => {
  it("AC-24 폭 768 이면 사이드바·메인 카드·약관 줄이 있고 하단 탭이 없어야 한다", async () => {
    setWidth(768);
    localStorage.setItem(LAST_TEAM, "t1");
    fakeServer();
    renderAt("/");

    expect(await screen.findByRole("heading", { level: 2, name: "찬양팀" })).toBeTruthy();
    expect(location()).toBe("/");
    const sidebar = within(screen.getByRole("banner"));
    expect(sidebar.getByText("hymn")).toBeTruthy();
    expect(sidebar.getByRole("link", { name: "마이페이지" })).toBeTruthy();
    expect(screen.getByRole("contentinfo")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "마이" })).toBeNull();
  });

  it("AC-24 폭 767 이면 좁은 화면이어야 한다", async () => {
    setWidth(767);
    fakeServer();
    renderAt("/board");

    await waitFor(() => expect(tabList()).toEqual(leaderTabs("t1")));
  });

  it("AC-25 폭 768 이상에서 /my 는 /account 로 가야 한다", async () => {
    setWidth(768);
    fakeServer();
    renderAt("/my");
    await settle();

    expect(location()).toBe("/account");
    expect(screen.getByRole("heading", { name: "비밀번호 변경" })).toBeTruthy();
  });

  it("AC-26 폭이 768 을 넘나들어도 같은 입력칸에 쓰던 값이 남아야 한다", async () => {
    fakeServer();
    renderAt("/account");
    await settle();
    const input = screen.getByLabelText("현재 비밀번호");
    fireEvent.change(input, { target: { value: "typed-1" } });

    setWidth(1024);
    expect(screen.queryByRole("link", { name: "마이" })).toBeNull();
    expect(screen.getByRole("contentinfo")).toBeTruthy();
    expect(screen.getByLabelText("현재 비밀번호")).toBe(input);

    setWidth(390);
    expect(currentTabs()).toEqual(["마이"]);
    expect(screen.getByLabelText("현재 비밀번호")).toBe(input);
    expect(input.value).toBe("typed-1");
  });

  it("AC-26 팀 화면의 검색어도 폭이 바뀐 뒤 남아야 한다", async () => {
    fakeServer();
    renderAt("/teams/t1/library");
    const search = await screen.findByRole("searchbox");
    fireEvent.change(search, { target: { value: "은혜" } });

    setWidth(1024);
    setWidth(390);

    expect(screen.getByRole("searchbox")).toBe(search);
    expect(search.value).toBe("은혜");
  });
});
