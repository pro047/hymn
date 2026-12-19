/**
 * @vitest-environment jsdom
 *
 * AccountScreen joins useMyPosts to the account page: the "내 글" tab's number,
 * the list and the remove flow end to end. fetch is the only fake; apiFetch is
 * the real one. The server answers by path and method, and records every call
 * so a test can also ask what was never requested.
 */
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import AccountScreen from "./account-screen";

const NETWORK_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";
const NOT_FOUND_MESSAGE = "게시글을 찾을 수 없습니다.";

const row = (id: string, title: string, worshipDate: string) => ({
  id,
  title,
  worship_date: worshipDate,
  season: null,
  author_nickname: "찬양",
  song_count: 3,
  first_song_titles: ["a", "b", "c"],
  is_mine: true,
  created_at: "2026-12-01T09:00:00Z",
});

const THREE = [
  row("p1", "대림절 넷째 주일", "2026-12-20"),
  row("p2", "대림절 셋째 주일", "2026-12-13"),
  row("p3", "부활 주일", "2026-04-05"),
];

type Reply = { status: number; body?: unknown } | "network" | "pending";

let fetchMock: Mock<typeof fetch>;

function respond(reply: Reply): Promise<Response> {
  if (reply === "pending") return new Promise<Response>(() => {});
  if (reply === "network") return Promise.reject(new TypeError("Failed to fetch"));
  const { status, body } = reply;
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
      return body;
    },
  } as Response);
}

function mockServer({
  mine = { status: 200, body: { posts: THREE } },
  remove = { status: 204 },
}: { mine?: Reply; remove?: Reply } = {}) {
  fetchMock = vi.fn<typeof fetch>((input, init) => {
    const path = new URL(String(input), "http://test.local").pathname;
    const method = (init?.method ?? "GET").toUpperCase();
    if (method === "GET" && path.endsWith("/auth/nickname")) {
      return respond({ status: 200, body: { nickname: "찬양" } });
    }
    if (method === "GET" && path.endsWith("/teams")) return respond({ status: 200, body: [] });
    if (method === "GET" && path.endsWith("/conti-posts/mine")) return respond(mine);
    if (method === "DELETE" && /\/conti-posts\/[^/]+$/.test(path)) return respond(remove);
    return respond({ status: 404, body: { detail: "없음" } });
  });
  vi.stubGlobal("fetch", fetchMock);
}

const calls = (method: string, pattern: RegExp) =>
  fetchMock.mock.calls.filter(
    ([input, init]) =>
      (init?.method ?? "GET").toUpperCase() === method &&
      pattern.test(new URL(String(input), "http://test.local").pathname)
  );

function renderScreen({ entry = "/account", strict = false } = {}) {
  const tree = (
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/account" element={<AccountScreen />} />
        <Route path="/board" element={<p>게시판 화면</p>} />
      </Routes>
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

const postsTab = () => screen.getByRole("tab", { name: /^내 글/ });
const panel = () => screen.getByRole("tabpanel");
const list = () => screen.getByRole("list", { name: "내 글" });
const titles = () =>
  within(list())
    .getAllByRole("listitem")
    .map((item) => within(item).getByRole("link").textContent);
const dialog = () => screen.getByRole("dialog", { name: "삭제" });

/** Opens the posts tab and waits for the list. */
async function openPosts() {
  fireEvent.click(postsTab());
  await screen.findByRole("list", { name: "내 글" });
}

/** Opens the dialog on the row with this title, then confirms it. */
async function removeRow(title: string) {
  const item = within(list())
    .getAllByRole("listitem")
    .find((candidate) => candidate.textContent?.includes(title));
  if (!item) throw new Error(`no row titled ${title}`);
  fireEvent.click(within(item).getByRole("button", { name: "삭제" }));
  await act(async () => {
    fireEvent.click(within(dialog()).getByRole("button", { name: "삭제" }));
  });
}

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "access");
  localStorage.setItem("hymn_refresh_token", "refresh");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("내 글 탭의 글 수", () => {
  // AC-116 — a failed load shows no number, not 0.
  it("AC-116 /conti-posts/mine 이 500 이면 내 글 탭 이름에 숫자가 없어야 한다", async () => {
    mockServer({ mine: { status: 500, body: { detail: "서버 오류가 났습니다." } } });
    renderScreen();

    fireEvent.click(postsTab());

    const alert = await within(panel()).findByRole("alert");
    expect(alert.textContent).toContain("서버 오류가 났습니다.");
    expect(screen.getByRole("tab", { name: /^내 글$/ })).toBeTruthy();
    expect(screen.queryByText("올린 콘티 없음")).toBeNull();
  });

  // AC-116 — while loading, no number either.
  it("AC-116 응답 전에는 내 글 탭 이름에 숫자가 없고 불러오는 중…이어야 한다", () => {
    mockServer({ mine: "pending" });
    renderScreen();

    fireEvent.click(postsTab());

    expect(screen.getByRole("tab", { name: /^내 글$/ })).toBeTruthy();
    expect(within(panel()).getByText("불러오는 중…")).toBeTruthy();
  });

  // AC-110 — entering on ?tab=posts shows the list straight away.
  it("AC-110 /account?tab=posts 로 오면 탭을 누르지 않아도 목록이 보여야 한다", async () => {
    mockServer();
    renderScreen({ entry: "/account?tab=posts" });

    expect(await screen.findByRole("list", { name: "내 글" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^내 글\s*3$/ })).toBeTruthy();
    expect(titles()).toEqual(["대림절 넷째 주일", "대림절 셋째 주일", "부활 주일"]);
  });
});

describe("삭제", () => {
  // AC-119 · AC-126
  it("AC-119 두 번째 행을 삭제하면 그 행만 빠지고 글 수가 2 로 줄어야 한다", async () => {
    mockServer();
    renderScreen();
    await openPosts();
    expect(screen.getByRole("tab", { name: /^내 글\s*3$/ })).toBeTruthy();

    await removeRow("대림절 셋째 주일");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(titles()).toEqual(["대림절 넷째 주일", "부활 주일"]);
    expect(panel().textContent).toMatch(/게시한 콘티\s*2\s*예배일 최신순/);
    expect(screen.getByRole("tab", { name: /^내 글\s*2$/ })).toBeTruthy();
    const deletes = calls("DELETE", /\/conti-posts\//);
    expect(deletes).toHaveLength(1);
    expect(new URL(String(deletes[0][0]), "http://test.local").pathname).toMatch(
      /\/conti-posts\/p2$/
    );
  });

  // AC-119 — the list is not asked for again after a removal.
  it("AC-119 삭제한 뒤 목록을 다시 요청하지 않아야 한다", async () => {
    mockServer();
    renderScreen();
    await openPosts();

    await removeRow("부활 주일");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls("GET", /\/conti-posts\/mine$/)).toHaveLength(1);
  });

  // AC-120
  it("AC-120 하나뿐인 글을 삭제하면 올린 콘티 없음과 내 글 0 이어야 한다", async () => {
    mockServer({ mine: { status: 200, body: { posts: [THREE[0]] } } });
    renderScreen();
    await openPosts();

    await removeRow("대림절 넷째 주일");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(panel()).getByText("올린 콘티 없음")).toBeTruthy();
    expect(screen.getByRole("tab", { name: /^내 글\s*0$/ })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "내 글" })).toBeNull();
  });

  // AC-121 · AC-131 — gone on the server already: drop the row and say so (notice unchanged).
  it("AC-121 삭제 응답이 404 면 그 행을 빼고 글 수를 줄이고 이미 없다고 알려야 한다", async () => {
    mockServer({ remove: { status: 404, body: { detail: NOT_FOUND_MESSAGE } } });
    renderScreen();
    await openPosts();

    await removeRow("대림절 셋째 주일");

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(titles()).toEqual(["대림절 넷째 주일", "부활 주일"]);
    expect(screen.getByRole("tab", { name: /^내 글\s*2$/ })).toBeTruthy();
    expect(panel().textContent).toMatch(/게시한 콘티\s*2\s*예배일 최신순/);
    expect(within(panel()).getByRole("status").textContent).toBe(
      "‘대림절 셋째 주일’ 글은 이미 게시판에 없습니다."
    );
  });

  // AC-121 — the notice is cleared when the next removal is opened.
  it("AC-121 다음 삭제를 열면 404 안내가 지워져야 한다", async () => {
    mockServer({ remove: { status: 404, body: { detail: NOT_FOUND_MESSAGE } } });
    renderScreen();
    await openPosts();
    await removeRow("대림절 셋째 주일");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const item = within(list()).getAllByRole("listitem")[0];
    fireEvent.click(within(item).getByRole("button", { name: "삭제" }));

    expect(dialog()).toBeTruthy();
    expect(within(panel()).queryByText(/이미 게시판에 없습니다/)).toBeNull();
  });

  // AC-122
  it("AC-122 삭제가 네트워크 오류면 대화상자에 문구를 보이고 행·글 수가 그대로여야 한다", async () => {
    mockServer({ remove: "network" });
    renderScreen();
    await openPosts();

    await removeRow("대림절 셋째 주일");

    expect(within(dialog()).getByText(NETWORK_MESSAGE)).toBeTruthy();
    const confirm = within(dialog()).getByRole("button", { name: "삭제" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    expect(titles()).toEqual(["대림절 넷째 주일", "대림절 셋째 주일", "부활 주일"]);
    expect(screen.getByRole("tab", { name: /^내 글\s*3$/ })).toBeTruthy();
    expect(within(panel()).queryByRole("status")).toBeNull();
  });

  // AC-122
  it("AC-122 삭제가 500 이면 대화상자에 서버 문구를 보이고 행·글 수가 그대로여야 한다", async () => {
    mockServer({ remove: { status: 500, body: { detail: "서버 오류가 났습니다." } } });
    renderScreen();
    await openPosts();

    await removeRow("부활 주일");

    expect(within(dialog()).getByText("서버 오류가 났습니다.")).toBeTruthy();
    const confirm = within(dialog()).getByRole("button", { name: "삭제" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(false);
    expect(titles()).toEqual(["대림절 넷째 주일", "대림절 셋째 주일", "부활 주일"]);
    expect(screen.getByRole("tab", { name: /^내 글\s*3$/ })).toBeTruthy();
  });

  // AC-122 — retrying after a failure sends a second DELETE and can succeed.
  it("AC-122 실패 뒤 다시 삭제를 누르면 DELETE 가 한 번 더 나가야 한다", async () => {
    mockServer({ remove: "network" });
    renderScreen();
    await openPosts();
    await removeRow("부활 주일");

    await act(async () => {
      fireEvent.click(within(dialog()).getByRole("button", { name: "삭제" }));
    });

    expect(calls("DELETE", /\/conti-posts\//)).toHaveLength(2);
  });
});

describe("마운트 요청", () => {
  // AC-125
  it("AC-125 StrictMode 에서도 /conti-posts/mine GET 이 정확히 1건이고 탭에 글 수가 보여야 한다", async () => {
    mockServer({ mine: { status: 200, body: { posts: THREE.slice(0, 2) } } });

    renderScreen({ strict: true });

    expect(await screen.findByRole("tab", { name: /^내 글\s*2$/ })).toBeTruthy();
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));
    expect(calls("GET", /\/conti-posts\/mine$/)).toHaveLength(1);
    expect(calls("GET", /\/auth\/me$/)).toHaveLength(0);
    expect(calls("GET", /\/auth\/email$/)).toHaveLength(0);
    expect(fetchMock.mock.calls.some(([input]) => /\/auth\/(me|email)\b/.test(String(input)))).toBe(
      false
    );
  });

  // AC-125 — switching tabs never fetches.
  it("AC-125 탭을 오가도 추가 요청이 0건이어야 한다", async () => {
    mockServer();
    renderScreen();
    await openPosts();
    const before = fetchMock.mock.calls.length;

    fireEvent.click(screen.getByRole("tab", { name: "계정" }));
    fireEvent.click(postsTab());
    await act(() => new Promise((resolve) => setTimeout(resolve, 30)));

    expect(fetchMock.mock.calls.length).toBe(before);
  });
});
