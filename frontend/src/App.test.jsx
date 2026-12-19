/**
 * @vitest-environment jsdom
 *
 * Routing, plus the seams the pages cannot test alone. What is pinned here is
 * that each screen is reachable at its team address and gated, and that an
 * address that is no longer served says so instead of quietly landing on
 * another screen: a silent redirect from an old bookmark would read as "the
 * conti is gone".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import App from "./App";
import { upcomingSundayOf } from "./lib/dates";

const W = upcomingSundayOf();

const team = (id, role, name = "청년부 찬양팀") => ({
  id,
  name,
  church_id: "c1",
  church_name: "작은샘골사랑의교회",
  role,
});

const LEADER = [team("t1", "leader")];
const MEMBER = [team("t1", "member")];

const scoreOf = (id, title, weekOf) => ({
  id,
  song_id: `song-${id}`,
  church_id: "c1",
  title,
  week_of: weekOf,
  file_uri: `scores/${id}.png`,
  file_url: `https://files.example.com/${id}.png`,
  download_url: `https://s3.example.com/${id}.png?sig=1`,
  created_at: "2026-10-01T00:00:00Z",
});

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

/**
 * One answer per path, so a test can also ask which paths were never called.
 * Everything answers 200 by default: a 401 takes the refresh path, finds no
 * refresh token, and endSession() clears the very token the test wrote — the
 * screen would then be gone for the wrong reason.
 */
function fakeServer({ teams = LEADER, teamsStatus = 200, scores = [] } = {}) {
  const fetchMock = vi.fn((input) => {
    const path = new URL(String(input), "http://test").pathname;
    if (/\/teams$/.test(path)) {
      return reply(teamsStatus, teamsStatus === 200 ? teams : { detail: "서버 오류" });
    }
    if (/\/teams\/[^/]+\/scores$/.test(path)) return reply(200, scores);
    if (/\/teams\/[^/]+\/songs$/.test(path)) return reply(200, []);
    if (/\/join-code$/.test(path)) return reply(200, { code: "abcd2345" });
    if (/\/members$/.test(path)) return reply(200, []);
    const conti = path.match(/\/weeks\/([^/]+)\/conti$/);
    if (conti) {
      return reply(200, { week_of: decodeURIComponent(conti[1]), slot_ratio: 0.75, pages: [] });
    }
    return reply(200, []);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const calledUrls = (fetchMock) => fetchMock.mock.calls.map(([url]) => String(url));

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );

const signIn = () => localStorage.setItem("hymn_access_token", "token");

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("라우팅", () => {
  // AC-409
  it("로그인 상태에서 / 는 내 팀 카드가 있는 메인을 보여줘야 한다 (AC-409)", async () => {
    signIn();
    fakeServer();

    const { container } = renderAt("/");

    await vi.waitFor(() =>
      expect(container.querySelector(`a[href="/teams/t1/conti/${W}"]`)).not.toBeNull()
    );
    expect(screen.getByRole("heading", { level: 2, name: /청년부 찬양팀/ })).toBeTruthy();
  });

  // AC-409
  it("로그인 상태에서 팀 콘티 주소는 그 주차의 콘티 화면을 보여줘야 한다 (AC-409)", async () => {
    signIn();
    fakeServer();

    renderAt("/teams/t1/conti/2026-09-13");

    // The week comes from the URL parameter, so this also pins that the route
    // is parameterised.
    expect(await screen.findByRole("heading", { name: "2026-09-13 콘티" })).toBeTruthy();
  });

  // AC-409
  it("로그인 상태에서 팀 보관함 주소는 보관함을 보여줘야 한다 (AC-409)", async () => {
    signIn();
    fakeServer();

    renderAt("/teams/t1/library");

    expect(await screen.findByText("총 곡 수")).toBeTruthy();
  });

  // AC-409
  it("로그인 상태에서 팀 관리 주소는 초대 코드를 보여줘야 한다 (AC-409)", async () => {
    signIn();
    fakeServer();

    renderAt("/teams/t1/manage");

    expect(await screen.findByText("abcd2345")).toBeTruthy();
  });

  // AC-409
  it("로그인 상태에서 /account 는 내 팀과 비밀번호 변경을 함께 보여줘야 한다 (AC-409)", async () => {
    signIn();
    fakeServer();

    renderAt("/account");

    expect(screen.getByLabelText("현재 비밀번호")).toBeTruthy();
    expect(await screen.findByText("내 팀")).toBeTruthy();
  });

  // AC-21 — fakeServer answers /auth/nickname with its default 200 [], which the
  // card reads as a failed load; the card itself still shows.
  it("로그인 상태에서 /account 는 닉네임 카드를 보여주고 /auth/nickname 만 읽어야 한다 (AC-21)", async () => {
    signIn();
    const fetchMock = fakeServer();

    renderAt("/account");

    expect(await screen.findByRole("heading", { name: "닉네임" })).toBeTruthy();
    await vi.waitFor(() =>
      expect(calledUrls(fetchMock).some((url) => url.endsWith("/auth/nickname"))).toBe(true)
    );
    await settle();
    const nicknameCalls = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith("/auth/nickname")
    );
    expect(nicknameCalls.every(([, init]) => (init?.method ?? "GET").toUpperCase() === "GET")).toBe(
      true
    );
    expect(calledUrls(fetchMock).filter((url) => url.includes("/auth/me"))).toEqual([]);
    // The rest of the page is still there with it.
    expect(screen.getByLabelText("현재 비밀번호")).toBeTruthy();
  });

  // AC-409
  it.each(["/", `/teams/t1/conti/${W}`, "/teams/t1/library", "/teams/t1/manage", "/account"])(
    "로그아웃 상태에서 %s 는 로그인으로 보내야 한다 (AC-409)",
    async (path) => {
      const fetchMock = fakeServer();

      renderAt(path);

      // LoginPage is what /login renders; its submit button names the screen.
      expect(screen.getByRole("button", { name: "로그인" })).toBeTruthy();
      expect(screen.queryByLabelText("현재 비밀번호")).toBeNull();
      await settle();
      expect(calledUrls(fetchMock).filter((url) => url.includes("/teams"))).toEqual([]);
    }
  );
});

describe("게시판", () => {
  const mainNav = async () =>
    within(within(await screen.findByRole("banner")).getByRole("navigation", { name: "주 메뉴" }));

  // AC-501
  it("AC-501 팀 없는 계정의 주 메뉴에는 '메인' 바로 다음에 /board 로 가는 '게시판' 링크가 있어야 한다", async () => {
    signIn();
    fakeServer({ teams: [] });

    renderAt("/");

    const nav = await mainNav();
    await settle();
    const links = nav.getAllByRole("link");
    const mainIndex = links.findIndex((link) => link.textContent.trim() === "메인");
    expect(mainIndex).toBeGreaterThanOrEqual(0);
    expect(links[mainIndex + 1].textContent.trim()).toBe("게시판");
    expect(links[mainIndex + 1].getAttribute("href")).toBe("/board");
    expect(nav.getByRole("link", { name: "게시판" }).getAttribute("href")).toBe("/board");
  });

  // AC-501
  it("AC-501 팀 있는 계정에서도 '게시판' 링크는 '메인' 다음이고 내 팀 목록 밖에 있어야 한다", async () => {
    signIn();
    fakeServer();

    renderAt("/");

    const nav = await mainNav();
    // The team list has arrived: the team's own link is in the menu.
    expect(await nav.findByRole("link", { name: /청년부 찬양팀/ })).toBeTruthy();
    const links = nav.getAllByRole("link");
    const mainIndex = links.findIndex((link) => link.textContent.trim() === "메인");
    expect(links[mainIndex + 1].textContent.trim()).toBe("게시판");
    const board = nav.getByRole("link", { name: "게시판" });
    expect(board.getAttribute("href")).toBe("/board");
    expect(board.closest("ul")).toBeNull();
  });

  // AC-502
  it("AC-502 로그아웃 상태에서 /board 는 로그인으로 보내고 게시판을 요청하지 않아야 한다", async () => {
    const fetchMock = fakeServer();

    renderAt("/board");

    expect(screen.getByRole("button", { name: "로그인" })).toBeTruthy();
    await settle();
    expect(calledUrls(fetchMock).filter((url) => url.includes("conti-posts"))).toEqual([]);
    expect(screen.queryByText("콘티 나눔")).toBeNull();
  });

  // AC-502
  it("AC-502 로그인한 팀 없는 계정이 /board 를 열면 게시판을 보여주고 /auth/me 는 부르지 않아야 한다", async () => {
    signIn();
    const fetchMock = fakeServer({ teams: [] });

    renderAt("/board");

    expect(await screen.findByText("콘티 나눔")).toBeTruthy();
    await vi.waitFor(() =>
      expect(calledUrls(fetchMock).some((url) => url.includes("/conti-posts?"))).toBe(true)
    );
    await settle();
    expect(calledUrls(fetchMock).filter((url) => url.includes("/auth/me"))).toEqual([]);
    expect(screen.queryByText(/없는 주소입니다/)).toBeNull();
    expect(screen.queryByRole("button", { name: "로그인" })).toBeNull();
  });
});

describe("헤더", () => {
  // AC-409: queried through the landmark, so a floating layer fails here even
  // though the controls would still render.
  it("로그인 상태에서 마이페이지와 로그아웃은 메인 헤더 안에 있어야 한다 (AC-409)", async () => {
    signIn();
    fakeServer();

    renderAt("/");

    const header = within(await screen.findByRole("banner"));
    expect(header.getByRole("link", { name: "마이페이지" }).getAttribute("href")).toBe("/account");
    expect(header.getByRole("button", { name: "로그아웃" })).toBeTruthy();
  });

  // AC-409
  it("마이페이지에는 메인으로 가는 링크와 로그아웃이 헤더에 있어야 한다 (AC-409)", async () => {
    signIn();
    fakeServer();

    renderAt("/account");

    const header = within(await screen.findByRole("banner"));
    expect(header.getByRole("link", { name: "메인" }).getAttribute("href")).toBe("/");
    expect(header.getByRole("button", { name: "로그아웃" })).toBeTruthy();
  });
});

describe("없는 주소", () => {
  // AC-410
  it.each(["/conti/2026-09-13", "/church", "/아무거나"])(
    "로그인 상태에서 %s 는 없는 주소라고 알리고 메인으로 가는 링크를 보여줘야 한다 (AC-410)",
    async (path) => {
      signIn();
      const fetchMock = fakeServer();

      renderAt(path);

      expect(await screen.findByText(/없는 주소입니다/)).toBeTruthy();
      expect(screen.getByRole("link", { name: "메인으로" }).getAttribute("href")).toBe("/");
      expect(screen.queryByRole("link", { name: "로그인" })).toBeNull();
      // Not a redirect in disguise: still here once effects have run.
      await settle();
      expect(screen.getByText(/없는 주소입니다/)).toBeTruthy();
      expect(screen.queryByRole("heading", { name: "2026-09-13 콘티" })).toBeNull();
      expect(calledUrls(fetchMock).filter((url) => /\/weeks\/|\/scores|\/songs/.test(url))).toEqual(
        []
      );
    }
  );

  // AC-410
  it.each(["/conti/2026-09-13", "/church", "/아무거나"])(
    "로그아웃 상태에서 %s 는 없는 주소라고 알리고 로그인 링크를 보여줘야 한다 (AC-410)",
    async (path) => {
      const fetchMock = fakeServer();

      renderAt(path);

      expect(await screen.findByText(/없는 주소입니다/)).toBeTruthy();
      expect(screen.getByRole("link", { name: "로그인" }).getAttribute("href")).toBe("/login");
      expect(screen.queryByRole("link", { name: "메인으로" })).toBeNull();
      await settle();
      expect(screen.getByText(/없는 주소입니다/)).toBeTruthy();
      expect(calledUrls(fetchMock).filter((url) => /\/weeks\/|\/scores|\/songs/.test(url))).toEqual(
        []
      );
    }
  );
});

describe("팀원 화면", () => {
  // AC-425 — carries the old member-home cases: no library, no upload, no
  // conti editing, and no request the server would refuse.
  it("팀원이 팀 콘티를 열면 관리 메뉴·업로드·콘티 편집 없이 읽기 전용으로 보여줘야 한다 (AC-425)", async () => {
    signIn();
    const fetchMock = fakeServer({ teams: MEMBER, scores: [scoreOf("s1", "은혜", W)] });

    renderAt(`/teams/t1/conti/${W}`);

    expect(await screen.findByRole("img", { name: "은혜" })).toBeTruthy();
    await settle();
    expect(screen.queryByRole("link", { name: "보관함" })).toBeNull();
    expect(screen.queryByRole("link", { name: "팀 관리" })).toBeNull();
    expect(screen.queryByRole("button", { name: "보관함" })).toBeNull();
    expect(screen.queryByRole("button", { name: "콘티에 곡 추가" })).toBeNull();
    expect(screen.queryByRole("link", { name: "콘티 편집" })).toBeNull();
    // The server answers 403 on /songs; the conti GET is the leader's screen.
    expect(calledUrls(fetchMock).filter((url) => url.includes("/songs"))).toEqual([]);
    expect(calledUrls(fetchMock).filter((url) => url.includes("/weeks/"))).toEqual([]);
  });

  // AC-425: [결정] 4 — a failed GET /teams is a leader on a bad connection far
  // more often than anything else, and the server still refuses a member.
  it("팀 목록을 읽지 못하면 관리 버튼을 숨기지 않되 팀 관리 링크는 숨겨야 한다 (AC-425)", async () => {
    signIn();
    fakeServer({ teamsStatus: 500 });

    renderAt("/teams/t1/library");

    expect(await screen.findByRole("button", { name: "콘티에 곡 추가" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "보관함" })).toBeTruthy();
    // The management link stays a known leader's only.
    expect(screen.queryByRole("link", { name: "팀 관리" })).toBeNull();
  });

  // AC-425
  it("인도자 보관함은 악보 목록을 한 번만 요청하고 보관함 목록도 요청해야 한다 (AC-425)", async () => {
    signIn();
    const fetchMock = fakeServer();

    renderAt("/teams/t1/library");

    await screen.findByRole("button", { name: "콘티에 곡 추가" });
    await vi.waitFor(() =>
      expect(calledUrls(fetchMock).some((url) => /\/teams\/t1\/songs$/.test(url))).toBe(true)
    );
    await settle();
    expect(calledUrls(fetchMock).filter((url) => /\/teams\/t1\/scores$/.test(url))).toHaveLength(1);
  });

  // AC-425
  it("인도자 보관함 헤더에는 보관함 메뉴와 콘티 링크가 있어야 한다 (AC-425)", async () => {
    signIn();
    fakeServer();

    renderAt("/teams/t1/library");

    await screen.findByRole("button", { name: "콘티에 곡 추가" });
    const header = within(screen.getByRole("banner"));
    expect(header.getByRole("link", { name: "보관함" }).getAttribute("href")).toBe(
      "/teams/t1/library"
    );
    expect(header.getByRole("link", { name: "콘티" }).getAttribute("href")).toBe(
      `/teams/t1/conti/${W}`
    );
    expect(header.getByRole("link", { name: "팀 관리" }).getAttribute("href")).toBe(
      "/teams/t1/manage"
    );
  });

  // AC-425
  it("인도자가 팀 콘티 주소를 열면 콘티 화면을 보여줘야 한다 (AC-425)", async () => {
    signIn();
    const fetchMock = fakeServer();

    renderAt("/teams/t1/conti/2026-09-13");

    expect(await screen.findByRole("heading", { name: "2026-09-13 콘티" })).toBeTruthy();
    await vi.waitFor(() =>
      expect(
        calledUrls(fetchMock).some((url) => /\/teams\/t1\/weeks\/2026-09-13\/conti$/.test(url))
      ).toBe(true)
    );
  });
});

describe("마이페이지 탭 연결", () => {
  // AC-125 — App wires /account to AccountScreen: the tabs are there and the
  // posts list is asked for exactly once. fakeServer answers /conti-posts/mine
  // with 200 [], which reads as a failed load, so the tab shows no number.
  it("AC-125 로그인 상태에서 /account 는 계정·내 글 탭을 보여주고 내 글을 1번만 읽어야 한다", async () => {
    signIn();
    const fetchMock = fakeServer();

    renderAt("/account");

    const tablist = await screen.findByRole("tablist", { name: "마이페이지" });
    expect(within(tablist).getByRole("tab", { name: "계정" })).toBeTruthy();
    expect(within(tablist).getByRole("tab", { name: /^내 글$/ })).toBeTruthy();
    await vi.waitFor(() =>
      expect(calledUrls(fetchMock).some((url) => url.endsWith("/conti-posts/mine"))).toBe(true)
    );
    await settle();
    expect(calledUrls(fetchMock).filter((url) => url.endsWith("/conti-posts/mine"))).toHaveLength(
      1
    );
  });

  // AC-110 — the address picks the tab through the real route too.
  it("AC-110 로그인 상태에서 /account?tab=posts 는 내 글 탭이 선택된 채 열려야 한다", async () => {
    signIn();
    fakeServer();

    renderAt("/account?tab=posts");

    const postsTab = await screen.findByRole("tab", { name: /^내 글/ });
    expect(postsTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByRole("heading", { name: "비밀번호 변경" })).toBeNull();
  });
});
