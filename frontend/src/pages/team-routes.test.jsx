/**
 * @vitest-environment jsdom
 *
 * The three screens inside a team, as their routes draw them: who is turned
 * away before a single request for the team's data, and what an account with
 * two teams sees in each of them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import App from "../App";
import { upcomingSundayOf } from "../lib/dates";
import { contiTitle } from "../lib/conti-title";
import BoardPage from "./board-page";
import { TeamContiRoute, TeamLibraryRoute, TeamManageRoute } from "./team-routes";

const W = upcomingSundayOf();
const OTHER_WEEK = "2020-01-05";

const team = (id, role, name = `${id} 찬양팀`) => ({
  id,
  name,
  church_id: "c1",
  church_name: "작은샘골사랑의교회",
  role,
});

const LIBRARY_SONG = {
  song_id: "lib-1",
  title: "보관함곡",
  file_url: "https://files.example.com/lib.png",
  download_url: "https://s3.example.com/lib.png?sig=1",
  created_at: "2026-10-01T00:00:00Z",
  use_count: 3,
};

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
 * A server that knows the given teams: anything under another team id answers
 * the 404 the backend gives a team the caller does not belong to.
 */
function fakeServer({ teams, scores = {} }) {
  const known = new Map(teams.map((t) => [t.id, t]));
  const fetchMock = vi.fn((input) => {
    const path = new URL(String(input), "http://test").pathname;
    if (/\/teams$/.test(path)) return reply(200, teams);
    const scoped = path.match(/\/teams\/([^/]+)(\/.*)$/);
    if (!scoped) return reply(404, { detail: "Not Found" });
    const [, teamId, rest] = scoped;
    if (!known.has(decodeURIComponent(teamId))) {
      return reply(404, { detail: "팀을 찾을 수 없습니다." });
    }
    if (rest === "/scores") return reply(200, scores[teamId] ?? []);
    if (rest === "/songs") return reply(200, [LIBRARY_SONG]);
    if (rest === "/join-code") return reply(200, { code: "abcd2345" });
    if (rest === "/members") return reply(200, []);
    const conti = rest.match(/^\/weeks\/([^/]+)\/conti$/);
    if (conti) {
      const pages = (scores[teamId] ?? [])
        .filter((s) => s.week_of === decodeURIComponent(conti[1]))
        .map((s) => [
          { score_id: s.id, title: s.title, starts_new_page: false, image_url: s.download_url },
        ]);
      return reply(200, { week_of: decodeURIComponent(conti[1]), slot_ratio: 0.75, pages });
    }
    return reply(404, { detail: "Not Found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const calledUrls = (fetchMock) => fetchMock.mock.calls.map(([url]) => String(url));

const renderRoutes = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/teams/:teamId/conti/:week" element={<TeamContiRoute />} />
        <Route path="/teams/:teamId/library" element={<TeamLibraryRoute />} />
        <Route path="/teams/:teamId/manage" element={<TeamManageRoute />} />
        <Route path="*" element={<p>다른 화면</p>} />
      </Routes>
    </MemoryRouter>
  );

const renderApp = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>
  );

// Lets the effects that would fire a request for the team run, so "0 requests"
// is not read before they had the chance to.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("속하지 않은 팀", () => {
  // AC-415
  it.each([
    ["콘티", `/teams/zzz/conti/${W}`],
    ["보관함", "/teams/zzz/library"],
    ["팀 관리", "/teams/zzz/manage"],
  ])(
    "목록에 없는 팀의 %s 주소를 열면 거부 안내만 보이고 그 팀 요청은 0건이어야 한다 (AC-415)",
    async (_screen, path) => {
      const fetchMock = fakeServer({ teams: [team("t1", "leader")] });

      renderRoutes(path);

      expect(await screen.findByText(/이 팀의 화면을 볼 수 없습니다/)).toBeTruthy();
      expect(screen.getByRole("link", { name: "메인으로" }).getAttribute("href")).toBe("/");
      await settle();
      expect(calledUrls(fetchMock).filter((url) => url.includes("/teams/zzz"))).toEqual([]);
      expect(screen.queryByText("다른 화면")).toBeNull();
    }
  );
});

describe("팀원의 인도자 화면", () => {
  // AC-417 — carries home-page.test.jsx AC-313 and the member half of AC-21.
  it("팀원이 보관함 주소를 열면 인도자만 볼 수 있다고 안내하고 보관함을 요청하지 않아야 한다 (AC-417)", async () => {
    const fetchMock = fakeServer({
      teams: [team("t1", "member")],
      scores: { t1: [scoreOf("s1", "은혜", W)] },
    });

    renderRoutes("/teams/t1/library");

    expect(await screen.findByText("보관함은 인도자만 볼 수 있습니다.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "이 팀 콘티로" }).getAttribute("href")).toBe(
      `/teams/t1/conti/${W}`
    );
    await settle();
    expect(calledUrls(fetchMock).filter((url) => /\/songs|\/scores/.test(url))).toEqual([]);
    expect(screen.queryByRole("button", { name: `${LIBRARY_SONG.title} 메뉴` })).toBeNull();
    expect(screen.queryByRole("button", { name: `${LIBRARY_SONG.title} 수정` })).toBeNull();
    expect(screen.queryByRole("button", { name: `${LIBRARY_SONG.title} 삭제` })).toBeNull();
    expect(screen.queryByText("악보 보관함")).toBeNull();
    expect(screen.queryByRole("button", { name: "콘티에 곡 추가" })).toBeNull();
  });

  // AC-421 — carries church-page.test.tsx's member case.
  it("팀원이 팀 관리 주소를 열면 인도자만 할 수 있다고 안내하고 코드·팀원 목록을 요청하지 않아야 한다 (AC-421)", async () => {
    const fetchMock = fakeServer({ teams: [team("t1", "member")] });

    renderRoutes("/teams/t1/manage");

    expect(await screen.findByText("팀 관리는 인도자만 할 수 있습니다.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "이 팀 콘티로" }).getAttribute("href")).toBe(
      `/teams/t1/conti/${W}`
    );
    await settle();
    expect(calledUrls(fetchMock).filter((url) => /\/join-code|\/members/.test(url))).toEqual([]);
    expect(screen.queryByRole("button", { name: "초대 코드 재발급" })).toBeNull();
    expect(screen.queryByText("abcd2345")).toBeNull();
  });

  // AC-421: the same address is the leader's to open — the notice above was
  // about the role, not the route.
  it("인도자가 팀 관리 주소를 열면 초대 코드를 보여줘야 한다 (AC-421)", async () => {
    fakeServer({ teams: [team("t1", "leader")] });

    renderRoutes("/teams/t1/manage");

    expect(await screen.findByText("abcd2345")).toBeTruthy();
    expect(screen.queryByText("팀 관리는 인도자만 할 수 있습니다.")).toBeNull();
  });

  // AC-417: likewise for the library.
  it("인도자가 보관함 주소를 열면 보관함을 보여줘야 한다 (AC-417)", async () => {
    fakeServer({ teams: [team("t1", "leader")] });

    renderRoutes("/teams/t1/library");

    expect(await screen.findByRole("button", { name: "콘티에 곡 추가" })).toBeTruthy();
    expect(screen.queryByText("보관함은 인도자만 볼 수 있습니다.")).toBeNull();
  });

  // AC-415
  it("로그인하지 않았으면 팀 화면 대신 로그인으로 보내고 팀 요청을 하지 않아야 한다 (AC-415)", async () => {
    localStorage.clear();
    const fetchMock = fakeServer({ teams: [team("t1", "leader")] });

    renderRoutes("/teams/t1/library");

    // Sent to /login, which this router draws as its catch-all.
    expect(await screen.findByText("다른 화면")).toBeTruthy();
    await settle();
    expect(screen.queryByRole("button", { name: "콘티에 곡 추가" })).toBeNull();
    expect(calledUrls(fetchMock).filter((url) => url.includes("/teams/t1"))).toEqual([]);
  });
});

// AC-17 — W09 lives on the leader's conti only, drawn from the team's used rows.
describe("첫 사용 안내(W09) 라우트", () => {
  const GUIDE = { name: "첫 콘티 만들기" };
  const scoresRequests = (fetchMock, teamId) =>
    calledUrls(fetchMock).filter((url) => url.endsWith(`/teams/${teamId}/scores`));

  it("AC-17 인도자가 사용 행 0개인 팀 콘티를 열면 안내 카드와 콘티 화면이 함께 보여야 한다", async () => {
    fakeServer({ teams: [team("t1", "leader")], scores: { t1: [] } });

    renderRoutes(`/teams/t1/conti/${W}`);

    expect(await screen.findByRole("heading", GUIDE)).toBeTruthy();
    expect(screen.getByRole("link", { name: "보관함에서 첫 곡 올리기" }).getAttribute("href")).toBe(
      "/teams/t1/library"
    );
    expect(await screen.findByRole("heading", { name: contiTitle(W) })).toBeTruthy();
  });

  it("AC-17 인도자 팀에 사용 행이 있으면(다른 주차만이어도) 안내 카드가 없어야 한다", async () => {
    const fetchMock = fakeServer({
      teams: [team("t1", "leader")],
      scores: { t1: [scoreOf("s0", "지난곡", OTHER_WEEK)] },
    });

    renderRoutes(`/teams/t1/conti/${W}`);

    expect(await screen.findByRole("heading", { name: contiTitle(W) })).toBeTruthy();
    await vi.waitFor(() => expect(scoresRequests(fetchMock, "t1")).toHaveLength(1));
    await settle();
    expect(screen.queryByRole("heading", GUIDE)).toBeNull();
  });

  it("AC-17 팀원이 사용 행 0개인 팀 콘티를 열면 카드가 없고 scores 요청은 팀원 화면의 1건뿐이어야 한다", async () => {
    const fetchMock = fakeServer({ teams: [team("t1", "member")], scores: { t1: [] } });

    renderRoutes(`/teams/t1/conti/${W}`);

    await vi.waitFor(() => expect(scoresRequests(fetchMock, "t1").length).toBeGreaterThan(0));
    await settle();
    expect(screen.queryByRole("heading", GUIDE)).toBeNull();
    expect(screen.queryByRole("link", { name: "보관함에서 첫 곡 올리기" })).toBeNull();
    expect(scoresRequests(fetchMock, "t1")).toHaveLength(1);
  });

  it("AC-17 인도자의 보관함·팀 관리 화면에는 안내 카드가 없어야 한다", async () => {
    fakeServer({ teams: [team("t1", "leader")], scores: { t1: [] } });

    renderRoutes("/teams/t1/library");
    expect(await screen.findByRole("button", { name: "콘티에 곡 추가" })).toBeTruthy();
    await settle();
    expect(screen.queryByRole("heading", GUIDE)).toBeNull();
    cleanup();

    renderRoutes("/teams/t1/manage");
    expect(await screen.findByText("abcd2345")).toBeTruthy();
    await settle();
    expect(screen.queryByRole("heading", GUIDE)).toBeNull();
  });

  it("AC-17 속하지 않은 팀 콘티에서는 그 팀 scores 를 요청하지 않아야 한다", async () => {
    const fetchMock = fakeServer({ teams: [team("t1", "leader")] });

    renderRoutes(`/teams/zzz/conti/${W}`);

    expect(await screen.findByText(/이 팀의 화면을 볼 수 없습니다/)).toBeTruthy();
    await settle();
    expect(scoresRequests(fetchMock, "zzz")).toEqual([]);
    expect(screen.queryByRole("heading", GUIDE)).toBeNull();
  });
});

describe("두 팀에 속한 계정", () => {
  const TWO_TEAMS = [team("A", "leader", "A 찬양팀"), team("B", "member", "B 찬양팀")];
  const SCORES = {
    A: [scoreOf("a1", "은혜", W), scoreOf("a0", "지난곡", OTHER_WEEK)],
    B: [scoreOf("b1", "믿음", W)],
  };

  // AC-422
  it("메인·인도자 팀 콘티·팀원 팀 콘티가 각 팀의 역할로 열리고 모든 데이터 요청이 팀 주소여야 한다 (AC-422)", async () => {
    const urls = [];

    // (a) the main page: one card per team.
    let fetchMock = fakeServer({ teams: TWO_TEAMS, scores: SCORES });
    const main = renderApp("/");
    await vi.waitFor(() => {
      expect(main.container.querySelector(`a[href="/teams/A/conti/${W}"]`)).not.toBeNull();
      expect(main.container.querySelector(`a[href="/teams/B/conti/${W}"]`)).not.toBeNull();
    });
    await settle();
    urls.push(...calledUrls(fetchMock));
    cleanup();

    // (b) team A, where this account leads: the editing screen.
    fetchMock = fakeServer({ teams: TWO_TEAMS, scores: SCORES });
    renderApp(`/teams/A/conti/${W}`);
    expect(await screen.findByRole("button", { name: "은혜 편집" })).toBeTruthy();
    await settle();
    urls.push(...calledUrls(fetchMock));
    cleanup();

    // (b) team B, where it is a member: read only, with the sheet.
    fetchMock = fakeServer({ teams: TWO_TEAMS, scores: SCORES });
    renderApp(`/teams/B/conti/${W}`);
    expect(await screen.findByRole("img", { name: "믿음" })).toBeTruthy();
    expect(screen.queryAllByRole("button", { name: /위로|아래로|편집|PDF 내려받기/ })).toHaveLength(
      0
    );
    await settle();
    urls.push(...calledUrls(fetchMock));

    // (c) every data request named its team; nothing asked /auth/me, which
    // answers 409 for this account.
    const dataUrls = urls.filter((url) => /\/scores|\/songs|\/weeks\//.test(url));
    expect(dataUrls.length).toBeGreaterThan(0);
    expect(dataUrls.filter((url) => !/\/teams\/[^/]+\/(scores|songs|weeks)/.test(url))).toEqual([]);
    expect(urls.filter((url) => /\/auth\/me|\/auth\/church\/join-code/.test(url))).toEqual([]);
  });
});

// AC-22 — after handing the team over, the old leader's own screen turns into
// a member's without signing out: the conti route's TeamLayout asks GET /teams
// again and draws what the new role allows.
describe("인도자 넘기기 뒤의 화면", () => {
  /** A server whose GET /teams answers by whether the handover has happened. */
  function handoverServer() {
    let handedOver = false;
    const fetchMock = vi.fn((input, init) => {
      const path = new URL(String(input), "http://test").pathname;
      const method = init?.method ?? "GET";
      if (method === "POST" && path.endsWith("/teams/t1/leader-handover")) {
        handedOver = true;
        return reply(204, null);
      }
      if (method === "GET" && /\/teams$/.test(path)) {
        return reply(200, [team("t1", handedOver ? "member" : "leader")]);
      }
      if (method === "GET" && path.endsWith("/teams/t1/members")) {
        return reply(200, [
          { user_id: "u2", name: "김팀원", role: "member", joined_at: "2026-10-08T09:30:00" },
        ]);
      }
      if (method === "GET" && path.endsWith("/teams/t1/join-code")) {
        return reply(200, { code: "abcd2345" });
      }
      if (method === "GET" && path.endsWith("/teams/t1/scores")) {
        return reply(200, [scoreOf("s1", "은혜", W)]);
      }
      return reply(404, { detail: "Not Found" });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const requestsOf = (fetchMock) =>
    fetchMock.mock.calls.map(([input, init]) => ({
      method: init?.method ?? "GET",
      path: new URL(String(input), "http://test").pathname,
    }));

  // AC-22
  it("AC-22 팀원에게 넘기면 로그아웃 없이 팀원 콘티로 바뀌고 보관함·팀 관리 메뉴가 사라져야 한다", async () => {
    const fetchMock = handoverServer();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderRoutes("/teams/t1/manage");

    // Before: the leader's menu, which also proves the queries below can see it.
    const handover = await screen.findByRole("button", { name: "김팀원님에게 인도자 넘기기" });
    const menu = screen.getByRole("navigation", { name: "주 메뉴" });
    expect(within(menu).getByRole("link", { name: "보관함" })).toBeTruthy();
    expect(within(menu).getByRole("link", { name: "팀 관리" })).toBeTruthy();

    fireEvent.click(handover);

    // After: a member's conti — the sheet, and nothing to press.
    expect(await screen.findByRole("img", { name: "은혜" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "은혜 편집" })).toBeNull();
    expect(screen.queryAllByRole("button", { name: /위로|아래로|편집|PDF 내려받기/ })).toHaveLength(
      0
    );
    const menuAfter = screen.getByRole("navigation", { name: "주 메뉴" });
    expect(within(menuAfter).queryByRole("link", { name: "보관함" })).toBeNull();
    expect(within(menuAfter).queryByRole("link", { name: "팀 관리" })).toBeNull();
    await settle();

    const calls = requestsOf(fetchMock);
    expect(calls.filter((c) => c.method === "GET" && /\/teams$/.test(c.path))).toHaveLength(2);
    expect(
      calls.filter((c) => c.method === "POST" && c.path.endsWith("/teams/t1/leader-handover"))
    ).toHaveLength(1);
    expect(calls.filter((c) => c.path.endsWith("/teams/t1/scores")).length).toBeGreaterThanOrEqual(
      1
    );
    expect(calls.filter((c) => c.path.includes("/weeks/"))).toHaveLength(0);

    // Not signed out, not refreshed: the same token, and no /auth/ request.
    expect(localStorage.getItem("hymn_access_token")).toBe("token");
    expect(calls.filter((c) => c.path.includes("/auth/"))).toHaveLength(0);
  });
});

// M8 8.4b — W10's [게시판에 올리기]: the same dialog, fixed to this team and week.
describe("W10 게시판에 올리기", () => {
  const POST_LABEL = "게시판에 올리기";

  /**
   * A server for W10 and /board together: the team list, the week's conti
   * (any week, two songs), the nickname, the POST, and the board's reads.
   */
  function w10Server({ teams = [team("t1", "leader")], created } = {}) {
    const fetchMock = vi.fn((input, init) => {
      const url = new URL(String(input), "http://test");
      const path = url.pathname;
      const method = (init?.method ?? "GET").toUpperCase();
      if (/\/teams$/.test(path)) return reply(200, teams);
      if (path.endsWith("/auth/nickname")) return reply(200, { nickname: "찬양" });
      if (/\/teams\/[^/]+\/scores$/.test(path)) return reply(200, [scoreOf("s1", "은혜", W)]);
      const conti = path.match(/\/teams\/[^/]+\/weeks\/([^/]+)\/conti$/);
      if (conti) {
        const weekOf = decodeURIComponent(conti[1]);
        return reply(200, {
          week_of: weekOf,
          slot_ratio: 0.75,
          pages: [
            [
              { score_id: "s1", title: "은혜", starts_new_page: false, image_url: "https://x/1" },
              { score_id: "s2", title: "평안", starts_new_page: false, image_url: "https://x/2" },
            ],
          ],
        });
      }
      if (method === "POST" && /\/teams\/[^/]+\/conti-posts$/.test(path)) {
        return created
          ? created(JSON.parse(String(init.body)))
          : reply(201, {
              id: "new-1",
              title: "새 글",
              worship_date: "2027-01-03",
              season: null,
              author_nickname: "찬양",
              songs: [{ order_no: 1, title: "은혜" }],
              created_at: "2026-12-16T09:00:00Z",
            });
      }
      if (/\/conti-posts$/.test(path)) {
        return reply(200, {
          posts: [
            {
              id: "other",
              title: "다른 글",
              worship_date: "2027-01-10",
              season: null,
              author_nickname: "다윗",
              song_count: 1,
              first_song_titles: ["가"],
              is_mine: false,
              created_at: "2026-12-01T09:00:00Z",
            },
            {
              id: "new-1",
              title: "새 글",
              worship_date: "2027-01-03",
              season: null,
              author_nickname: "찬양",
              song_count: 1,
              first_song_titles: ["은혜"],
              is_mine: true,
              created_at: "2026-12-16T09:00:00Z",
            },
          ],
          season_counts: { all: 2, easter: 0, wheat_harvest: 0, thanksgiving: 0, christmas: 0 },
          months_with_posts: [1],
          total: 2,
          years_with_posts: [2026, 2027],
        });
      }
      const detail = path.match(/\/conti-posts\/([^/]+)$/);
      if (detail) {
        const id = decodeURIComponent(detail[1]);
        return reply(200, {
          id,
          title: id === "new-1" ? "새 글" : "다른 글",
          worship_date: "2027-01-03",
          season: null,
          author_nickname: "찬양",
          songs: [{ order_no: 1, title: "은혜" }],
          created_at: "2026-12-16T09:00:00Z",
          is_mine: id === "new-1",
          reported_by_me: false,
        });
      }
      return reply(404, { detail: "Not Found" });
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  const renderW10 = (path) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/teams/:teamId/conti/:week" element={<TeamContiRoute />} />
          <Route path="/board" element={<BoardPage />} />
        </Routes>
      </MemoryRouter>
    );

  const postDialog = () => screen.queryByRole("dialog", { name: "콘티 올리기" });
  const paths = (fetchMock) =>
    fetchMock.mock.calls.map(([input, init]) => ({
      method: (init?.method ?? "GET").toUpperCase(),
      path: decodeURIComponent(new URL(String(input), "http://test").pathname),
      search: new URL(String(input), "http://test").search,
      body: init?.body ? JSON.parse(String(init.body)) : null,
    }));

  async function openFromW10() {
    const button = await screen.findByRole("button", { name: POST_LABEL });
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    const dialog = await screen.findByRole("dialog", { name: "콘티 올리기" });
    await within(dialog).findByRole("textbox", { name: "제목" });
    await vi.waitFor(() =>
      expect(
        within(within(dialog).getByRole("list", { name: "곡" }))
          .getAllByRole("listitem")
          .map((item) => item.textContent.trim())
      ).toEqual(["은혜", "평안"])
    );
    return dialog;
  }

  // AC-628
  it("AC-628 인도자가 W10 을 열면 [게시판에 올리기] 가 활성이고 팀·주차 고르는 칸 없이 대화상자가 열려야 한다", async () => {
    const fetchMock = w10Server();
    renderW10(`/teams/t1/conti/${W}`);
    expect(await screen.findByRole("heading", { name: contiTitle(W) })).toBeTruthy();

    const dialog = await openFromW10();

    expect(within(dialog).queryByRole("combobox", { name: "팀" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "이전 콘티" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "다음 콘티" })).toBeNull();
    expect(within(dialog).getByLabelText("예배일").value).toBe(W);
    expect(
      paths(fetchMock).filter((r) => r.path.endsWith(`/teams/t1/weeks/${W}/conti`)).length
    ).toBeGreaterThanOrEqual(1);
  });

  // AC-628 — a week in the address that is not a Sunday is posted as that very day.
  it("AC-628 W10 주소의 주차가 월요일이면 그 날로 읽고 보내야 한다", async () => {
    const fetchMock = w10Server();
    renderW10("/teams/t1/conti/2026-12-21");

    const dialog = await openFromW10();
    expect(within(dialog).getByLabelText("예배일").value).toBe("2026-12-21");
    fireEvent.click(within(dialog).getByRole("button", { name: "올리기" }));

    await vi.waitFor(() =>
      expect(paths(fetchMock).filter((r) => r.method === "POST")).toHaveLength(1)
    );
    const [sent] = paths(fetchMock).filter((r) => r.method === "POST");
    expect(sent.path).toMatch(/\/teams\/t1\/conti-posts$/);
    expect(sent.body.week_of).toBe("2026-12-21");
    expect(paths(fetchMock).some((r) => r.path.endsWith("/teams/t1/weeks/2026-12-21/conti"))).toBe(
      true
    );
  });

  // AC-628
  it("AC-628 팀원이 W10 을 열면 [게시판에 올리기] 가 비활성이고 눌러도 대화상자·추가 요청이 없어야 한다", async () => {
    const fetchMock = w10Server({ teams: [team("t1", "member")] });
    renderW10(`/teams/t1/conti/${W}`);
    const button = await screen.findByRole("button", { name: POST_LABEL });
    await settle();
    const before = fetchMock.mock.calls.length;

    fireEvent.click(button);
    await settle();

    expect(button.disabled).toBe(true);
    expect(postDialog()).toBeNull();
    expect(fetchMock.mock.calls.length).toBe(before);
    expect(paths(fetchMock).filter((r) => r.path.endsWith("/auth/nickname"))).toEqual([]);
    expect(paths(fetchMock).filter((r) => r.path.includes("/weeks/"))).toEqual([]);
  });

  // AC-628 — an address week that is not a date cannot be posted.
  it("AC-628 W10 주소의 주차가 날짜가 아니면 [게시판에 올리기] 가 비활성이어야 한다", async () => {
    w10Server();
    renderW10("/teams/t1/conti/abc");

    const button = await screen.findByRole("button", { name: POST_LABEL });
    await settle();

    expect(button.disabled).toBe(true);
  });

  // AC-629
  it("AC-629 W10 에서 올리기에 성공하면 /board 로 가서 예배일의 달을 열고 새 글 상세를 보여야 한다", async () => {
    const fetchMock = w10Server();
    renderW10(`/teams/t1/conti/${W}`);
    const dialog = await openFromW10();
    fireEvent.change(within(dialog).getByLabelText("예배일"), {
      target: { value: "2027-01-03" },
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "올리기" }));

    expect(await screen.findByRole("heading", { level: 2, name: "새 글" })).toBeTruthy();
    expect(postDialog()).toBeNull();
    const lists = paths(fetchMock).filter(
      (r) => r.method === "GET" && /\/conti-posts$/.test(r.path)
    );
    expect(lists[0].search).toBe("?year=2027&month=1");
    const details = paths(fetchMock)
      .map((r) => r.path.match(/\/conti-posts\/([^/]+)$/))
      .filter(Boolean)
      .map((match) => match[1]);
    expect(details).toEqual(["new-1"]);
  });
});

// M9 9.4 — W10's [다른 교회 콘티 가져오기]: entrance ② to the board, carrying
// this team and week in the address.
describe("W10 다른 교회 콘티 가져오기", () => {
  const IMPORT_LABEL = "다른 교회 콘티 가져오기";

  function BoardProbe() {
    const location = useLocation();
    return <p>{`게시판 ${location.pathname}${location.search}`}</p>;
  }

  const renderW10 = (path) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/teams/:teamId/conti/:week" element={<TeamContiRoute />} />
          <Route path="/board" element={<BoardProbe />} />
        </Routes>
      </MemoryRouter>
    );

  // AC-34
  it("AC-34 인도자가 누르면 /board?team=<팀>&week=<주차> 로 이동해야 한다", async () => {
    fakeServer({ teams: [team("t1", "leader")], scores: { t1: [scoreOf("s1", "은혜", W)] } });
    renderW10(`/teams/t1/conti/${W}`);

    const button = await screen.findByRole("button", { name: IMPORT_LABEL });
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    expect(await screen.findByText(`게시판 /board?team=t1&week=${W}`)).toBeTruthy();
  });

  // AC-34 — the day carried is the one in the address.
  it("AC-34 주소의 주차가 평일이면 그 날을 실어 이동해야 한다", async () => {
    // Held in that day's own week: a past day cannot be imported into.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 12) });
    fakeServer({ teams: [team("t1", "leader")] });
    renderW10("/teams/t1/conti/2026-12-23");

    const button = await screen.findByRole("button", { name: IMPORT_LABEL });
    await vi.waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);

    expect(await screen.findByText("게시판 /board?team=t1&week=2026-12-23")).toBeTruthy();
  });

  // AC-34
  it("AC-34 팀원 콘티 보기에서는 비활성이고 눌러도 이동하지 않아야 한다", async () => {
    fakeServer({ teams: [team("t1", "member")], scores: { t1: [scoreOf("s1", "은혜", W)] } });
    renderW10(`/teams/t1/conti/${W}`);
    const button = await screen.findByRole("button", { name: IMPORT_LABEL });
    await settle();

    fireEvent.click(button);
    await settle();

    expect(button.disabled).toBe(true);
    expect(screen.queryByText(/^게시판 /)).toBeNull();
  });

  // AC-34 — weekOf === null: no week to carry.
  it("AC-34 주소의 주차가 날짜가 아니면 비활성이어야 한다", async () => {
    fakeServer({ teams: [team("t1", "leader")] });
    renderW10("/teams/t1/conti/abc");

    const button = await screen.findByRole("button", { name: IMPORT_LABEL });
    await settle();

    expect(button.disabled).toBe(true);
  });
});

describe("지난 날짜의 다른 교회 콘티 가져오기", () => {
  // A Wednesday: this week opened on Sunday 2026-12-20.
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 12) }));
  afterEach(() => vi.useRealTimers());

  it.each([
    ["2026-12-19", true],
    ["2026-12-20", false],
  ])("%s 이면 비활성이 %s 이고 게시판에 올리기는 그대로여야 한다", async (day, disabled) => {
    fakeServer({ teams: [team("t1", "leader")] });
    renderRoutes(`/teams/t1/conti/${day}`);

    const post = await screen.findByRole("button", { name: "게시판에 올리기" });
    await vi.waitFor(() => expect(post.disabled).toBe(false));

    expect(screen.getByRole("button", { name: "다른 교회 콘티 가져오기" }).disabled).toBe(disabled);
  });
});
