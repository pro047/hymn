/** @vitest-environment jsdom */

/**
 * The board page (/board): one month of shared contis, filtered by season,
 * with the first post opened beside the list.
 *
 * Only fetch and the Date clock are replaced; the page, its hooks and the API
 * wrappers are real. The clock is faked with toFake: ["Date"] alone — faking
 * timers as well leaves Testing Library's findBy* waiting forever.
 */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import BoardPage from "./board-page";

const PICKER = "예배일 연·월 선택";
const LOADING = "불러오는 중…";

const reply = (status, body) =>
  Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
      return body;
    },
  });

const later = (ms, status, body) =>
  new Promise((resolve) => setTimeout(() => resolve(reply(status, body)), ms));

function deferred(status, body) {
  let release;
  const promise = new Promise((resolve) => {
    release = () => resolve(reply(status, body));
  });
  return { promise, release };
}

const row = (id, overrides = {}) => ({
  id,
  title: `글 ${id}`,
  worship_date: "2026-12-20",
  season: null,
  author_nickname: "찬양",
  song_count: 3,
  first_song_titles: ["가", "나", "다"],
  is_mine: false,
  created_at: "2026-12-01T09:00:00Z",
  ...overrides,
});

const COUNTS = { all: 5, easter: 0, wheat_harvest: 1, thanksgiving: 0, christmas: 4 };

const monthBody = (overrides = {}) => ({
  posts: [row("p1"), row("p2")],
  season_counts: COUNTS,
  months_with_posts: [12],
  total: 30,
  years_with_posts: [2026],
  ...overrides,
});

const detailBody = (id, overrides = {}) => ({
  id,
  title: `상세 ${id}`,
  worship_date: "2026-12-20",
  season: null,
  author_nickname: "찬양",
  songs: [{ order_no: 1, title: "곡 하나" }],
  created_at: "2026-12-01T09:00:00Z",
  is_mine: false,
  reported_by_me: false,
  ...overrides,
});

/**
 * list(params) answers GET /conti-posts, post(id) answers GET /conti-posts/{id},
 * report(id, body) answers POST /conti-posts/{id}/reports.
 * GET /teams is the sidebar's and answers an empty list.
 */
function boardServer({
  list = () => reply(200, monthBody()),
  post = (id) => reply(200, detailBody(id)),
  report = () => reply(204),
} = {}) {
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test");
    if (/\/teams$/.test(url.pathname)) return reply(200, []);
    const reported = url.pathname.match(/\/conti-posts\/([^/]+)\/reports$/);
    if (reported) return report(decodeURIComponent(reported[1]), JSON.parse(String(init?.body)));
    if (/\/conti-posts$/.test(url.pathname)) return list(url.searchParams);
    const detail = url.pathname.match(/\/conti-posts\/([^/]+)$/);
    if (detail) return post(decodeURIComponent(detail[1]));
    return reply(200, []);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const urlsOf = (fetchMock) =>
  fetchMock.mock.calls.map(([input]) => new URL(String(input), "http://test"));

// The query string of every GET /conti-posts, in order. A POST to the same
// path (publishing) is not a list request and is left out.
const listQueries = (fetchMock) =>
  fetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? "GET").toUpperCase() === "GET")
    .map(([input]) => new URL(String(input), "http://test"))
    .filter((url) => /\/conti-posts$/.test(url.pathname))
    .map((url) => url.search);

const lastListQuery = (fetchMock) => listQueries(fetchMock).at(-1);

// The post id of every GET /conti-posts/{id}, in order.
const detailIds = (fetchMock) =>
  urlsOf(fetchMock)
    .map((url) => url.pathname.match(/\/conti-posts\/([^/]+)$/))
    .filter(Boolean)
    .map((match) => decodeURIComponent(match[1]));

const settle = (ms = 30) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));

const setClock = (year, monthIndex, day) =>
  vi.setSystemTime(new Date(year, monthIndex, day, 10, 0));

const renderBoard = () =>
  render(
    <MemoryRouter initialEntries={["/board"]}>
      <BoardPage />
    </MemoryRouter>
  );

const postList = () => screen.getByRole("list", { name: "게시글" });
const rows = () => within(postList()).getAllByRole("listitem");
const rowButtons = () => rows().map((item) => within(item).getByRole("button"));
const chip = (pattern) =>
  within(screen.getByRole("group", { name: "절기" })).getByRole("button", { name: pattern });

async function openPicker(label) {
  fireEvent.click(await screen.findByRole("button", { name: label }));
  return screen.findByRole("dialog", { name: PICKER });
}

const monthButtons = (dialog) => within(dialog).getAllByRole("button", { name: /^\d{1,2}월$/ });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setClock(2026, 11, 16);
  localStorage.setItem("hymn_access_token", "token");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("달 이동", () => {
  // AC-508
  it("AC-508 열면 이번 달(2026-12) 목록을 season 없이 요청하고 연월을 보여줘야 한다", async () => {
    const fetchMock = boardServer();

    renderBoard();

    expect(await screen.findByRole("button", { name: "2026년 12월" })).toBeTruthy();
    await vi.waitFor(() => expect(listQueries(fetchMock).length).toBeGreaterThan(0));
    expect(listQueries(fetchMock)[0]).toBe("?year=2026&month=12");
  });

  // AC-509
  it("AC-509 [지난 달]을 누르면 11월 목록을 요청하고 '2026년 11월' 을 보여줘야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();
    await screen.findByRole("button", { name: "2026년 12월" });

    fireEvent.click(screen.getByRole("button", { name: "지난 달" }));

    expect(await screen.findByRole("button", { name: "2026년 11월" })).toBeTruthy();
    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2026&month=11"));
  });

  // AC-510
  it("AC-510 1월에 [지난 달]을 누르면 지난 해 12월을 요청해야 한다", async () => {
    setClock(2027, 0, 10);
    const fetchMock = boardServer();
    renderBoard();
    await screen.findByRole("button", { name: "2027년 1월" });
    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2027&month=1"));

    fireEvent.click(screen.getByRole("button", { name: "지난 달" }));

    expect(await screen.findByRole("button", { name: "2026년 12월" })).toBeTruthy();
    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2026&month=12"));
  });

  // AC-510
  it("AC-510 지난 해 12월에서 [다음 달]을 누르면 다음 해 1월을 요청해야 한다", async () => {
    setClock(2027, 2, 5);
    const fetchMock = boardServer();
    renderBoard();
    await screen.findByRole("button", { name: "2027년 3월" });

    for (const label of ["2027년 2월", "2027년 1월", "2026년 12월"]) {
      fireEvent.click(screen.getByRole("button", { name: "지난 달" }));
      await screen.findByRole("button", { name: label });
    }
    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2026&month=12"));
    fireEvent.click(screen.getByRole("button", { name: "다음 달" }));

    expect(await screen.findByRole("button", { name: "2027년 1월" })).toBeTruthy();
    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2027&month=1"));
  });

  // AC-511
  it("AC-511 이번 달에서는 [다음 달]이 비활성이고 눌러도 요청이 늘지 않아야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();
    await screen.findByRole("button", { name: "2026년 12월" });
    await settle();
    const before = listQueries(fetchMock).length;

    const next = screen.getByRole("button", { name: "다음 달" });
    fireEvent.click(next);
    await settle();

    expect(next.disabled).toBe(true);
    expect(listQueries(fetchMock)).toHaveLength(before);
    expect(screen.getByRole("button", { name: "2026년 12월" })).toBeTruthy();
  });

  // AC-511
  it("AC-511 지난 달로 가면 [다음 달]이 활성이고 누르면 이번 달로 돌아와야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();
    await screen.findByRole("button", { name: "2026년 12월" });

    fireEvent.click(screen.getByRole("button", { name: "지난 달" }));
    await screen.findByRole("button", { name: "2026년 11월" });

    const next = screen.getByRole("button", { name: "다음 달" });
    expect(next.disabled).toBe(false);
    fireEvent.click(next);
    expect(await screen.findByRole("button", { name: "2026년 12월" })).toBeTruthy();
    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2026&month=12"));
    expect(screen.getByRole("button", { name: "다음 달" }).disabled).toBe(true);
  });

  // AC-511
  it("AC-511 피커에서 이번 해의 이번 달 뒤의 달과 [다음 해]는 비활성이어야 한다", async () => {
    setClock(2026, 5, 10);
    boardServer({ list: () => reply(200, monthBody({ months_with_posts: [1, 2, 3, 4, 5, 6] })) });
    renderBoard();

    const dialog = await openPicker("2026년 6월");

    const buttons = monthButtons(dialog);
    expect(buttons.map((button) => button.textContent)).toEqual([
      "1월",
      "2월",
      "3월",
      "4월",
      "5월",
      "6월",
      "7월",
      "8월",
      "9월",
      "10월",
      "11월",
      "12월",
    ]);
    expect(buttons.map((button) => button.disabled)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      true,
      true,
      true,
      true,
      true,
      true,
    ]);
    expect(within(dialog).getByRole("button", { name: "다음 해" }).disabled).toBe(true);
  });
});

describe("개수", () => {
  // AC-512 — the breadcrumb counts the whole board, the month header counts
  // the rows on screen.
  it("AC-512 빵부스러기 옆은 total(30), 달 머리줄 옆은 보이는 행 수(5)여야 한다", async () => {
    boardServer({
      list: () =>
        reply(
          200,
          monthBody({
            posts: ["p1", "p2", "p3", "p4", "p5"].map((id) => row(id)),
            total: 30,
          })
        ),
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(5));

    // The breadcrumb bar is the one AppShell draws right above <main>.
    const main = screen.getByRole("main");
    const crumbBar = main.previousElementSibling;
    expect(crumbBar.textContent).toContain("콘티 나눔");
    expect(crumbBar.textContent).toContain("30");
    expect(main.textContent).not.toContain("30");
    const monthCounts = within(main)
      .getAllByText("5")
      .filter((element) => element.closest('[role="group"]') === null);
    expect(monthCounts).toHaveLength(1);
  });
});

describe("절기 칩", () => {
  // AC-513
  it("AC-513 칩 5개가 이름에 season_counts 개수를 담고 0 인 칩만 data-zero 여야 한다", async () => {
    boardServer();
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));

    const group = screen.getByRole("group", { name: "절기" });
    expect(within(group).getAllByRole("button")).toHaveLength(5);
    const expected = [
      [/^전체\s*5$/, null],
      [/^부활절\s*0$/, "true"],
      [/^맥추감사절\s*1$/, null],
      [/^추수감사절\s*0$/, "true"],
      [/^성탄절\s*4$/, null],
    ];
    for (const [pattern, zero] of expected) {
      expect(chip(pattern).getAttribute("data-zero")).toBe(zero);
    }
    expect(chip(/^전체/).getAttribute("aria-pressed")).toBe("true");
    expect(chip(/^성탄절/).getAttribute("aria-pressed")).toBe("false");
  });

  it("0 인 칩은 점만 흐리고 글자는 흐리지 않아야 한다", async () => {
    boardServer();
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));

    const empty = chip(/^부활절/);
    expect(empty.className).not.toMatch(/opacity-/);
    expect(empty.className).toContain("text-muted");
    expect(empty.querySelector("[aria-hidden]").className).toContain("opacity-45");
    expect(chip(/^성탄절/).querySelector("[aria-hidden]").className).not.toMatch(/opacity-/);
  });

  // AC-513
  it("AC-513 '성탄절' 을 누르면 season=christmas 로 요청하고 그 칩이 눌린 상태여야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));

    fireEvent.click(chip(/^성탄절/));

    await vi.waitFor(() =>
      expect(lastListQuery(fetchMock)).toBe("?year=2026&month=12&season=christmas")
    );
    expect(chip(/^성탄절/).getAttribute("aria-pressed")).toBe("true");
    expect(chip(/^전체/).getAttribute("aria-pressed")).toBe("false");
    await settle();
    // The answer carried the same counts, so the chips still read the same.
    expect(chip(/^전체\s*5$/)).toBeTruthy();
    expect(chip(/^성탄절\s*4$/)).toBeTruthy();
  });

  // AC-513
  it("AC-513 절기를 고른 채 [지난 달]을 누르면 season 이 유지되고 '전체' 를 누르면 빠져야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));

    fireEvent.click(chip(/^성탄절/));
    await vi.waitFor(() =>
      expect(lastListQuery(fetchMock)).toBe("?year=2026&month=12&season=christmas")
    );
    fireEvent.click(screen.getByRole("button", { name: "지난 달" }));
    await vi.waitFor(() =>
      expect(lastListQuery(fetchMock)).toBe("?year=2026&month=11&season=christmas")
    );
    expect(chip(/^성탄절/).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(chip(/^전체/));

    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2026&month=11"));
    expect(chip(/^전체/).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("연·월 피커", () => {
  // AC-514
  it("AC-514 연월을 누르면 달 12개가 있는 피커가 열리고 글 없는 달만 흐리고 이번 달이 현재여야 한다", async () => {
    boardServer({
      list: () =>
        reply(200, monthBody({ months_with_posts: [1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 12] })),
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));

    const dialog = await openPicker("2026년 12월");

    const buttons = monthButtons(dialog);
    expect(buttons).toHaveLength(12);
    expect(
      buttons
        .filter((button) => button.getAttribute("data-empty") === "true")
        .map((b) => b.textContent)
    ).toEqual(["6월"]);
    expect(
      buttons
        .filter((button) => button.getAttribute("aria-current") === "true")
        .map((b) => b.textContent)
    ).toEqual(["12월"]);
    expect(within(dialog).getByText("2026년")).toBeTruthy();
  });

  // AC-514
  it("AC-514 피커에서 '3월' 을 누르면 3월을 요청하고 피커가 닫혀야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const dialog = await openPicker("2026년 12월");

    fireEvent.click(within(dialog).getByRole("button", { name: "3월" }));

    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2026&month=3"));
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: PICKER })).toBeNull());
    expect(screen.getByRole("button", { name: "2026년 3월" })).toBeTruthy();
  });

  // AC-515 — [결정] 1 answered yes: another year in the picker is not fetched,
  // so it shows no dimmed month and asks the server nothing.
  it("AC-515 글 있는 해까지만 [이전 해]로 갈 수 있고 [다음 해]는 이번 해에서 비활성이어야 한다", async () => {
    const fetchMock = boardServer({
      list: () =>
        reply(200, monthBody({ years_with_posts: [2025, 2026], months_with_posts: [12] })),
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const dialog = await openPicker("2026년 12월");
    expect(within(dialog).getByRole("button", { name: "다음 해" }).disabled).toBe(true);
    await settle();
    const before = fetchMock.mock.calls.length;

    fireEvent.click(within(dialog).getByRole("button", { name: "이전 해" }));

    expect(await within(dialog).findByText("2025년")).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: "이전 해" }).disabled).toBe(true);
    expect(within(dialog).getByRole("button", { name: "다음 해" }).disabled).toBe(false);
    const buttons = monthButtons(dialog);
    expect(buttons.filter((button) => button.getAttribute("data-empty") === "true")).toEqual([]);
    expect(buttons.filter((button) => button.getAttribute("aria-current") === "true")).toEqual([]);
    expect(buttons.every((button) => button.disabled === false)).toBe(true);
    await settle();
    expect(fetchMock.mock.calls.length).toBe(before);
  });

  // AC-515 — a picked month of the earlier year is requested with that year.
  it("AC-515 지난 해로 넘겨 '5월' 을 누르면 그 해 5월을 요청해야 한다", async () => {
    const fetchMock = boardServer({
      list: () => reply(200, monthBody({ years_with_posts: [2025, 2026] })),
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    const dialog = await openPicker("2026년 12월");
    fireEvent.click(within(dialog).getByRole("button", { name: "이전 해" }));
    await within(dialog).findByText("2025년");

    fireEvent.click(within(dialog).getByRole("button", { name: "5월" }));

    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2025&month=5"));
    expect(await screen.findByRole("button", { name: "2025년 5월" })).toBeTruthy();
  });

  // AC-515 — reopening starts again at the year being viewed.
  it("AC-515 피커를 다시 열면 피커의 해는 보고 있는 해여야 한다", async () => {
    boardServer({ list: () => reply(200, monthBody({ years_with_posts: [2025, 2026] })) });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    let dialog = await openPicker("2026년 12월");
    fireEvent.click(within(dialog).getByRole("button", { name: "이전 해" }));
    await within(dialog).findByText("2025년");
    fireEvent.keyDown(dialog, { key: "Escape" });
    await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: PICKER })).toBeNull());

    dialog = await openPicker("2026년 12월");

    expect(within(dialog).getByText("2026년")).toBeTruthy();
  });
});

describe("목록 행", () => {
  // AC-516 — dates are deliberately out of order: the page keeps the server's.
  it("AC-516 행이 응답 순서대로 절기·제목·내 글·곡 미리보기·곡 수·작성자·예배일을 보여줘야 한다", async () => {
    boardServer({
      list: () =>
        reply(
          200,
          monthBody({
            posts: [
              row("p1", {
                title: "성탄 감사 예배",
                worship_date: "2026-12-25",
                season: "christmas",
                author_nickname: "다윗",
                song_count: 5,
                first_song_titles: ["a", "b", "c"],
                is_mine: false,
              }),
              row("p2", {
                title: "대림 둘째 주일",
                worship_date: "2026-12-06",
                season: null,
                song_count: 3,
                first_song_titles: ["d", "e", "f"],
                is_mine: true,
              }),
              row("p3", {
                title: "빈 콘티",
                worship_date: "2026-12-20",
                song_count: 0,
                first_song_titles: [],
              }),
              row("p4", {
                title: "탈퇴자 글",
                worship_date: "2026-12-13",
                author_nickname: null,
              }),
            ],
          })
        ),
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(4));

    const [first, second, third, fourth] = rows();
    expect(rows().map((item) => item.textContent)).toEqual([
      expect.stringContaining("성탄 감사 예배"),
      expect.stringContaining("대림 둘째 주일"),
      expect.stringContaining("빈 콘티"),
      expect.stringContaining("탈퇴자 글"),
    ]);

    expect(first.textContent).toContain("a · b · c …");
    expect(first.textContent).toContain("5곡");
    expect(first.textContent).toContain("12월 25일");
    expect(first.textContent).toContain("다윗");
    expect(first.textContent).not.toContain("내 글");
    expect(within(first).getByRole("img", { name: "성탄절" })).toBeTruthy();

    expect(second.textContent).toContain("내 글");
    expect(second.textContent).toContain("d · e · f");
    expect(second.textContent).not.toContain("…");
    expect(second.textContent).toContain("12월 6일");
    expect(within(second).queryByRole("img", { name: "성탄절" })).toBeNull();

    expect(third.textContent).toContain("0곡");
    expect(third.textContent).toContain("12월 20일");

    expect(fourth.textContent).toContain("탈퇴한 사용자");
    expect(fourth.textContent).toContain("12월 13일");
  });
});

describe("선택과 상세", () => {
  // AC-517
  it("AC-517 목록이 오면 첫 행을 골라 그 글만 상세 요청해야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();

    await vi.waitFor(() => expect(detailIds(fetchMock)).toEqual(["p1"]));
    await settle();

    expect(detailIds(fetchMock)).toEqual(["p1"]);
    expect(rowButtons().map((button) => button.getAttribute("aria-current"))).toEqual([
      "true",
      null,
    ]);
  });

  // AC-517
  it("AC-517 둘째 행을 누르면 그 글을 상세 요청하고 둘째 행만 현재여야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();
    await vi.waitFor(() => expect(detailIds(fetchMock)).toEqual(["p1"]));

    fireEvent.click(rowButtons()[1]);

    await vi.waitFor(() => expect(detailIds(fetchMock).at(-1)).toBe("p2"));
    expect(rowButtons().map((button) => button.getAttribute("aria-current"))).toEqual([
      null,
      "true",
    ]);
    expect(await screen.findByRole("heading", { level: 2, name: "상세 p2" })).toBeTruthy();
  });

  // AC-517
  it("AC-517 칩을 바꿔 새 목록이 오면 그 목록의 첫 행을 상세 요청해야 한다", async () => {
    const fetchMock = boardServer({
      list: (params) =>
        reply(
          200,
          params.get("season") === "christmas"
            ? monthBody({ posts: [row("c9", { season: "christmas" }), row("c8")] })
            : monthBody()
        ),
    });
    renderBoard();
    await vi.waitFor(() => expect(detailIds(fetchMock)).toEqual(["p1"]));

    fireEvent.click(chip(/^성탄절/));

    await vi.waitFor(() => expect(detailIds(fetchMock).at(-1)).toBe("c9"));
    expect(rowButtons()[0].getAttribute("aria-current")).toBe("true");
    expect(await screen.findByRole("heading", { level: 2, name: "상세 c9" })).toBeTruthy();
  });

  // AC-518
  it("AC-518 상세는 제목·절기·예배일·작성자·곡 수와 order_no 순서의 곡 목록을 보여줘야 한다", async () => {
    boardServer({
      list: () => reply(200, monthBody({ posts: [row("p1", { season: "christmas" })] })),
      post: (id) =>
        reply(
          200,
          detailBody(id, {
            title: "성탄 감사 예배",
            season: "christmas",
            worship_date: "2026-12-25",
            author_nickname: "다윗",
            songs: [
              { order_no: 3, title: "셋" },
              { order_no: 1, title: "하나" },
              { order_no: 6, title: "여섯" },
              { order_no: 2, title: "둘" },
              { order_no: 5, title: "다섯" },
              { order_no: 4, title: "넷" },
            ],
          })
        ),
    });
    renderBoard();

    expect(await screen.findByRole("heading", { level: 2, name: "성탄 감사 예배" })).toBeTruthy();
    const facts = document.querySelector("dl");
    expect(facts).not.toBeNull();
    expect(facts.textContent).toContain("성탄절");
    expect(facts.textContent).toContain("2026년 12월 25일");
    expect(facts.textContent).toContain("다윗");
    expect(facts.textContent).toContain("6곡");
    expect(screen.getByText("곡 순서")).toBeTruthy();
    const songs = document.querySelector("main ol");
    expect(songs).not.toBeNull();
    expect(
      within(songs)
        .getAllByRole("listitem")
        .map((item) => item.textContent)
    ).toEqual([
      expect.stringContaining("하나"),
      expect.stringContaining("둘"),
      expect.stringContaining("셋"),
      expect.stringContaining("넷"),
      expect.stringContaining("다섯"),
      expect.stringContaining("여섯"),
    ]);
  });

  // AC-518
  it("AC-518 절기가 없으면 '없음', 작성자가 탈퇴했으면 '탈퇴한 사용자' 여야 한다", async () => {
    boardServer({
      post: (id) => reply(200, detailBody(id, { season: null, author_nickname: null })),
    });
    renderBoard();

    await screen.findByRole("heading", { level: 2, name: "상세 p1" });
    const facts = document.querySelector("dl");
    expect(facts.textContent).toContain("없음");
    expect(facts.textContent).toContain("탈퇴한 사용자");
    expect(facts.textContent).not.toContain("성탄절");
  });
});

describe("비활성 버튼", () => {
  // AC-519 — [신고] left this list when reporting arrived (m8-board-report US-1).
  it("AC-519 아직 없는 동작의 버튼 4개는 비활성이고 눌러도 요청이 늘지 않아야 한다", async () => {
    const fetchMock = boardServer();
    renderBoard();
    await screen.findByRole("heading", { level: 2, name: "상세 p1" });
    await settle();
    const before = fetchMock.mock.calls.length;

    for (const name of ["최신 주일순", "내 콘티 올리기", "우리 팀 콘티로 가져오기", "더보기"]) {
      const button = screen.getByRole("button", { name });
      expect(button.disabled).toBe(true);
      fireEvent.click(button);
    }
    await settle();

    expect(fetchMock.mock.calls.length).toBe(before);
    expect(screen.getByRole("heading", { level: 2, name: "상세 p1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "신고" }).disabled).toBe(false);
  });
});

describe("실패·빈 달·로딩", () => {
  // AC-520
  it("AC-520 목록이 500 이면 목록 실패 문구를 알리고 상세를 요청하지 않으며 [지난 달]은 동작해야 한다", async () => {
    const fetchMock = boardServer({ list: () => reply(500) });
    renderBoard();

    expect((await screen.findByRole("alert")).textContent).toContain(
      "게시글을 불러오지 못했습니다."
    );
    await settle();
    expect(detailIds(fetchMock)).toEqual([]);
    const before = listQueries(fetchMock).length;

    const previous = screen.getByRole("button", { name: "지난 달" });
    expect(previous.disabled).toBe(false);
    fireEvent.click(previous);

    await vi.waitFor(() => expect(listQueries(fetchMock)).toHaveLength(before + 1));
    expect(lastListQuery(fetchMock)).toBe("?year=2026&month=11");
  });

  // AC-521
  it("AC-521 상세가 500 이면 상세 자리에 상세 실패 문구를 보이고 목록은 남아야 한다", async () => {
    boardServer({ post: () => reply(500) });
    renderBoard();

    expect((await screen.findByRole("alert")).textContent.trim()).toBe("글을 불러오지 못했습니다.");
    expect(rows()).toHaveLength(2);
    expect(screen.queryByText("게시글을 불러오지 못했습니다.")).toBeNull();
  });

  // AC-521
  it("AC-521 상세가 404 면 서버 문구 '게시글을 찾을 수 없습니다.' 를 보여야 한다", async () => {
    boardServer({ post: () => reply(404, { detail: "게시글을 찾을 수 없습니다." }) });
    renderBoard();

    expect((await screen.findByRole("alert")).textContent).toContain("게시글을 찾을 수 없습니다.");
    expect(rows()).toHaveLength(2);
  });

  // AC-522
  it("AC-522 글이 없는 달이면 빈 달 문구를 보이고 상세를 요청하지 않아야 한다", async () => {
    const fetchMock = boardServer({
      list: () =>
        reply(
          200,
          monthBody({
            posts: [],
            season_counts: { all: 0, easter: 0, wheat_harvest: 0, thanksgiving: 0, christmas: 0 },
            months_with_posts: [],
          })
        ),
    });
    renderBoard();

    expect(await screen.findByText("이 달에 올라온 글이 없습니다.")).toBeTruthy();
    await settle();
    expect(detailIds(fetchMock)).toEqual([]);
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  // AC-522 — a month emptied by a season filter drops the earlier selection.
  it("AC-522 칩을 바꿔 빈 목록이 오면 이전 글의 상세가 사라져야 한다", async () => {
    const fetchMock = boardServer({
      list: (params) =>
        reply(
          200,
          params.get("season") === "easter"
            ? monthBody({ posts: [] })
            : monthBody({ posts: [row("p1")] })
        ),
    });
    renderBoard();
    await screen.findByRole("heading", { level: 2, name: "상세 p1" });

    fireEvent.click(chip(/^부활절/));

    expect(await screen.findByText("이 달에 올라온 글이 없습니다.")).toBeTruthy();
    await settle();
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();
    expect(detailIds(fetchMock)).toEqual(["p1"]);
  });

  // AC-523
  it("AC-523 목록·상세 응답 전에는 '불러오는 중…' 이 보이고 응답 뒤 사라져야 한다", async () => {
    const list = deferred(200, monthBody());
    const post = deferred(200, detailBody("p1"));
    boardServer({ list: () => list.promise, post: () => post.promise });
    renderBoard();

    expect(await screen.findByText(LOADING)).toBeTruthy();
    expect(screen.getAllByText(LOADING)).toHaveLength(1);
    expect(screen.queryByRole("list", { name: "게시글" })).toBeNull();

    await act(async () => list.release());
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    // The list is in; the detail is the one still waiting.
    await vi.waitFor(() => expect(screen.getAllByText(LOADING)).toHaveLength(1));
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull();

    await act(async () => post.release());
    expect(await screen.findByRole("heading", { level: 2, name: "상세 p1" })).toBeTruthy();
    expect(screen.queryByText(LOADING)).toBeNull();
  });
});

describe("늦은 응답", () => {
  // AC-524 — the old month's answer arrives last and must be dropped.
  it("AC-524 12월 목록이 11월 목록보다 늦게 와도 11월 행만 남아야 한다", async () => {
    const fetchMock = boardServer({
      list: (params) =>
        params.get("month") === "12"
          ? later(300, 200, monthBody({ posts: [row("d1", { title: "12월 글" })] }))
          : later(20, 200, monthBody({ posts: [row("n1", { title: "11월 글" })] })),
    });
    renderBoard();
    await vi.waitFor(() => expect(listQueries(fetchMock)).toEqual(["?year=2026&month=12"]));

    fireEvent.click(screen.getByRole("button", { name: "지난 달" }));

    expect(await screen.findByText("11월 글")).toBeTruthy();
    await settle(400);
    expect(screen.getByText("11월 글")).toBeTruthy();
    expect(screen.queryByText("12월 글")).toBeNull();
    expect(screen.getByRole("button", { name: "2026년 11월" })).toBeTruthy();
    expect(detailIds(fetchMock)).not.toContain("d1");
  });

  // AC-524 — the first post's detail arrives after the second's.
  it("AC-524 첫 글 상세가 둘째 글 상세보다 늦게 와도 둘째 글이 남아야 한다", async () => {
    const fetchMock = boardServer({
      post: (id) =>
        id === "p1" ? later(300, 200, detailBody("p1")) : later(20, 200, detailBody(id)),
    });
    renderBoard();
    await vi.waitFor(() => expect(detailIds(fetchMock)).toEqual(["p1"]));

    fireEvent.click(rowButtons()[1]);

    expect(await screen.findByRole("heading", { level: 2, name: "상세 p2" })).toBeTruthy();
    await settle(400);
    expect(screen.getByRole("heading", { level: 2, name: "상세 p2" })).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 2, name: "상세 p1" })).toBeNull();
  });
});

// ---- M8 8.4b: posting from /board, landing on the new post, the month limit ----

const leaderTeam = (id, role = "leader") => ({
  id,
  name: `${id} 찬양팀`,
  church_id: "c1",
  church_name: "작은샘골사랑의교회",
  role,
});

const contiOf = (weekOf, titles) => ({
  week_of: weekOf,
  slot_ratio: 0.75,
  pages: [
    titles.map((title, index) => ({
      score_id: `s${index}`,
      title,
      starts_new_page: index === 0,
      image_url: `https://files.example.com/s${index}.png`,
    })),
  ],
});

/**
 * boardServer plus what posting needs: GET /teams answers `teams`, the
 * nickname is set, every week has songs, and POST answers `created`.
 */
function postingServer({
  teams = [leaderTeam("t1")],
  list = () => reply(200, monthBody()),
  post = (id) => reply(200, detailBody(id)),
  created = () => reply(201, detailBody("new-1", { worship_date: "2026-12-20" })),
} = {}) {
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test");
    const method = (init?.method ?? "GET").toUpperCase();
    if (/\/teams$/.test(url.pathname)) return reply(200, teams);
    if (url.pathname.endsWith("/auth/nickname")) return reply(200, { nickname: "찬양" });
    const week = url.pathname.match(/\/teams\/[^/]+\/weeks\/([^/]+)\/conti$/);
    if (week) return reply(200, contiOf(decodeURIComponent(week[1]), ["은혜", "평안"]));
    if (method === "POST" && /\/teams\/[^/]+\/conti-posts$/.test(url.pathname)) {
      return created(JSON.parse(String(init.body)));
    }
    if (/\/conti-posts$/.test(url.pathname)) return list(url.searchParams);
    const detail = url.pathname.match(/\/conti-posts\/([^/]+)$/);
    if (detail) return post(decodeURIComponent(detail[1]));
    return reply(404, { detail: "Not Found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const renderBoardAt = (entry) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <BoardPage />
    </MemoryRouter>
  );

const postButton = () => screen.getByRole("button", { name: "내 콘티 올리기" });
const postDialog = () => screen.queryByRole("dialog", { name: "콘티 올리기" });

async function postFromBoard({ worshipDate } = {}) {
  await vi.waitFor(() => expect(postButton().disabled).toBe(false));
  fireEvent.click(postButton());
  const dialog = await screen.findByRole("dialog", { name: "콘티 올리기" });
  await within(dialog).findByRole("textbox", { name: "제목" });
  await vi.waitFor(() =>
    expect(
      within(within(dialog).getByRole("list", { name: "곡" })).getAllByRole("listitem")
    ).toHaveLength(2)
  );
  if (worshipDate) {
    fireEvent.change(within(dialog).getByLabelText("예배일"), { target: { value: worshipDate } });
  }
  fireEvent.click(within(dialog).getByRole("button", { name: "올리기" }));
}

describe("내 콘티 올리기 입구", () => {
  // AC-624
  it("AC-624 인도자 팀이 있으면 [내 콘티 올리기] 가 활성이고 누르면 대화상자가 열려야 한다", async () => {
    postingServer({ teams: [leaderTeam("m1", "member"), leaderTeam("t1")] });
    renderBoard();

    await vi.waitFor(() => expect(postButton().disabled).toBe(false));
    expect(postDialog()).toBeNull();
    fireEvent.click(postButton());

    expect(await screen.findByRole("dialog", { name: "콘티 올리기" })).toBeTruthy();
  });

  // AC-624 — only the teams the account leads are offered.
  it("AC-624 대화상자의 팀은 인도자 팀만이어야 한다", async () => {
    postingServer({ teams: [leaderTeam("A"), leaderTeam("m1", "member"), leaderTeam("B")] });
    renderBoard();
    await vi.waitFor(() => expect(postButton().disabled).toBe(false));

    fireEvent.click(postButton());

    const dialog = await screen.findByRole("dialog", { name: "콘티 올리기" });
    const select = await within(dialog).findByRole("combobox", { name: "팀" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent)
    ).toEqual(["A 찬양팀 · 작은샘골사랑의교회", "B 찬양팀 · 작은샘골사랑의교회"]);
  });

  // AC-624
  it.each([
    ["팀원 팀만", [leaderTeam("m1", "member"), leaderTeam("m2", "member")]],
    ["팀 없음", []],
  ])(
    "AC-624 %s 있으면 [내 콘티 올리기] 가 비활성이고 눌러도 열리지 않아야 한다",
    async (_label, teams) => {
      const fetchMock = postingServer({ teams });
      renderBoard();
      await screen.findByRole("heading", { level: 2, name: "상세 p1" });
      await settle();

      fireEvent.click(postButton());
      await settle();

      expect(postButton().disabled).toBe(true);
      expect(postDialog()).toBeNull();
      expect(urlsOf(fetchMock).filter((url) => url.pathname.endsWith("/auth/nickname"))).toEqual(
        []
      );
    }
  );

  // weekday-conti AC-18
  it("올리기 창의 처음 날은 첫 인도자 팀의 곡 있는 평일이어야 한다", async () => {
    postingServer({
      teams: [
        { ...leaderTeam("m1", "member"), next_conti_date: "2026-12-17" },
        { ...leaderTeam("t1"), next_conti_date: "2026-12-18" },
      ],
    });
    renderBoard();
    await vi.waitFor(() => expect(postButton().disabled).toBe(false));

    fireEvent.click(postButton());

    const dialog = await screen.findByRole("dialog", { name: "콘티 올리기" });
    expect((await within(dialog).findByLabelText("예배일")).value).toBe("2026-12-18");
  });

  // AC-624 — the first week offered is this week's Sunday (2026-12-16 → 2026-12-20).
  it("AC-624 대화상자의 처음 주차는 이번 주 일요일이어야 한다", async () => {
    const fetchMock = postingServer();
    renderBoard();
    await vi.waitFor(() => expect(postButton().disabled).toBe(false));

    fireEvent.click(postButton());

    const dialog = await screen.findByRole("dialog", { name: "콘티 올리기" });
    expect((await within(dialog).findByLabelText("예배일")).value).toBe("2026-12-20");
    await vi.waitFor(() =>
      expect(
        urlsOf(fetchMock)
          .map((url) => url.pathname)
          .filter((path) => path.endsWith("/conti") && path.includes("/weeks/"))
      ).toEqual([expect.stringMatching(/\/teams\/t1\/weeks\/2026-12-20\/conti$/)])
    );
  });
});

describe("올린 뒤 게시판", () => {
  // AC-625
  it("AC-625 다음 해 1월 예배일로 올리면 대화상자가 닫히고 절기 없이 그 달을 열어 새 글 상세를 보여야 한다", async () => {
    const fetchMock = postingServer({
      list: (params) =>
        reply(
          200,
          params.get("year") === "2027"
            ? monthBody({
                posts: [row("old", { worship_date: "2027-01-10" }), row("new-1")],
                months_with_posts: [1],
                years_with_posts: [2026, 2027],
              })
            : monthBody()
        ),
      created: () => reply(201, detailBody("new-1", { worship_date: "2027-01-03" })),
      post: (id) => reply(200, detailBody(id, { title: id === "new-1" ? "새 글" : `상세 ${id}` })),
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    fireEvent.click(chip(/^성탄절/));
    await vi.waitFor(() =>
      expect(lastListQuery(fetchMock)).toBe("?year=2026&month=12&season=christmas")
    );

    await postFromBoard({ worshipDate: "2027-01-03" });

    await vi.waitFor(() => expect(postDialog()).toBeNull());
    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2027&month=1"));
    expect(await screen.findByRole("heading", { level: 2, name: "새 글" })).toBeTruthy();
    expect(detailIds(fetchMock).at(-1)).toBe("new-1");
    expect(screen.getByRole("button", { name: "2027년 1월" })).toBeTruthy();
    expect(chip(/^전체/).getAttribute("aria-pressed")).toBe("true");
    expect(rowButtons().map((button) => button.getAttribute("aria-current"))).toEqual([
      null,
      "true",
    ]);
  });

  // AC-625 — posting into the month on screen reads that month again.
  it("AC-625 같은 달에 올리면 그 달 목록을 다시 요청하고 새 글을 골라야 한다", async () => {
    let posted = false;
    const fetchMock = postingServer({
      list: () =>
        reply(200, monthBody({ posts: posted ? [row("p1"), row("new-1")] : [row("p1")] })),
      created: () => {
        posted = true;
        return reply(201, detailBody("new-1", { worship_date: "2026-12-20" }));
      },
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(1));
    const before = listQueries(fetchMock).length;

    await postFromBoard();

    await vi.waitFor(() => expect(postDialog()).toBeNull());
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    expect(listQueries(fetchMock).slice(before)).toEqual(["?year=2026&month=12"]);
    expect(await screen.findByRole("heading", { level: 2, name: "상세 new-1" })).toBeTruthy();
    expect(rowButtons().map((button) => button.getAttribute("aria-current"))).toEqual([
      null,
      "true",
    ]);
  });

  // AC-625 — a refused post leaves the board where it was.
  it("AC-625 올리기가 거절되면 대화상자가 열린 채 게시판 요청이 늘지 않아야 한다", async () => {
    const fetchMock = postingServer({
      created: () => reply(409, { detail: "그 날짜에 등록된 곡이 없습니다." }),
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    await settle();
    const before = listQueries(fetchMock).length;

    await postFromBoard();

    expect((await within(postDialog()).findByRole("alert")).textContent).toContain(
      "그 날짜에 등록된 곡이 없습니다."
    );
    await settle();
    expect(listQueries(fetchMock)).toHaveLength(before);
  });

  // AC-626
  it("AC-626 location.state.posted 를 가지고 들어오면 그 예배일의 달을 열고 그 글을 골라야 한다", async () => {
    const fetchMock = postingServer({
      list: () =>
        reply(
          200,
          monthBody({
            posts: [row("a1"), row("p9")],
            months_with_posts: [1],
            years_with_posts: [2026, 2027],
          })
        ),
    });

    renderBoardAt({
      pathname: "/board",
      state: { posted: { id: "p9", worshipDate: "2027-01-03" } },
    });

    expect(await screen.findByRole("heading", { level: 2, name: "상세 p9" })).toBeTruthy();
    expect(listQueries(fetchMock)[0]).toBe("?year=2027&month=1");
    expect(detailIds(fetchMock)).toEqual(["p9"]);
    expect(screen.getByRole("button", { name: "2027년 1월" })).toBeTruthy();
  });

  // AC-626 — a state that is not a post is ignored: this month, first row.
  it("AC-626 state.posted 가 글 모양이 아니면 이번 달 첫 행을 열어야 한다", async () => {
    const fetchMock = postingServer();

    renderBoardAt({ pathname: "/board", state: { posted: "p9" } });

    expect(await screen.findByRole("heading", { level: 2, name: "상세 p1" })).toBeTruthy();
    expect(listQueries(fetchMock)[0]).toBe("?year=2026&month=12");
  });
});

describe("다음 달 상한", () => {
  const byYear = (params) =>
    reply(
      200,
      params.get("year") === "2027"
        ? monthBody({ months_with_posts: [1], years_with_posts: [2026, 2027] })
        : monthBody({ months_with_posts: [12], years_with_posts: [2026, 2027] })
    );

  // AC-627
  it("AC-627 다음 해 1월에 글이 있으면 이번 달에서 [다음 달]로 그 달까지 가고 거기서 막혀야 한다", async () => {
    const fetchMock = postingServer({ list: byYear });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));

    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "다음 달" }).disabled).toBe(false)
    );
    fireEvent.click(screen.getByRole("button", { name: "다음 달" }));

    expect(await screen.findByRole("button", { name: "2027년 1월" })).toBeTruthy();
    await vi.waitFor(() => expect(lastListQuery(fetchMock)).toBe("?year=2027&month=1"));
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    await settle();
    const before = listQueries(fetchMock).length;
    const next = screen.getByRole("button", { name: "다음 달" });
    expect(next.disabled).toBe(true);
    fireEvent.click(next);
    await settle();
    expect(listQueries(fetchMock)).toHaveLength(before);
  });

  // AC-627
  it("AC-627 다음 해에 글이 있으면 피커의 [다음 해] 가 이번 해에서 활성이어야 한다", async () => {
    postingServer({ list: byYear });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));

    const dialog = await openPicker("2026년 12월");

    await vi.waitFor(() =>
      expect(within(dialog).getByRole("button", { name: "다음 해" }).disabled).toBe(false)
    );
  });

  // AC-627 — the old rule still holds when no post is later than this month.
  it("AC-627 글이 이번 달까지만 있으면 이번 달에서 [다음 달] 이 비활성이어야 한다", async () => {
    postingServer({
      list: () =>
        reply(200, monthBody({ months_with_posts: [12], years_with_posts: [2025, 2026] })),
    });
    renderBoard();
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    await settle();

    expect(screen.getByRole("button", { name: "다음 달" }).disabled).toBe(true);
  });
});

// POST /conti-posts/{id}/reports, in order: [post id, body].
const reportRequests = (fetchMock) =>
  fetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? "GET").toUpperCase() === "POST")
    .map(([input, init]) => [
      new URL(String(input), "http://test").pathname.match(/\/conti-posts\/([^/]+)\/reports$/),
      init?.body ? JSON.parse(String(init.body)) : null,
    ])
    .filter(([match]) => match)
    .map(([match, body]) => [decodeURIComponent(match[1]), body]);

// A server that remembers who reported what, like the real one does.
function reportingServer(initiallyReported = []) {
  const reported = new Set(initiallyReported);
  return boardServer({
    post: (id) => reply(200, detailBody(id, { reported_by_me: reported.has(id) })),
    report: (id) => {
      reported.add(id);
      return reply(204);
    },
  });
}

async function reportOpenPost(reasonLabel = "광고") {
  fireEvent.click(screen.getByRole("button", { name: "신고" }));
  const dialog = await screen.findByRole("dialog", { name: "글 신고" });
  fireEvent.click(within(dialog).getByRole("radio", { name: reasonLabel }));
  fireEvent.click(within(dialog).getByRole("button", { name: "신고하기" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: "글 신고" })).toBeNull());
}

describe("신고", () => {
  // AC-38
  it("AC-38 상세가 reported_by_me:true 인 글을 열면 [신고함] 비활성이어야 한다", async () => {
    reportingServer(["p1"]);
    renderBoard();

    await screen.findByRole("heading", { level: 2, name: "상세 p1" });

    const button = await screen.findByRole("button", { name: "신고함" });
    expect(button.disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "신고" })).toBeNull();
  });

  // AC-38
  it("AC-38 신고한 뒤 다른 글로 옮기면 그 글의 서버 값대로 [신고], 돌아오면 [신고함] 이어야 한다", async () => {
    const fetchMock = reportingServer();
    renderBoard();
    await screen.findByRole("heading", { level: 2, name: "상세 p1" });

    await reportOpenPost("욕설·비방");

    expect(reportRequests(fetchMock)).toEqual([["p1", { reason: "abuse" }]]);
    expect(screen.getByRole("button", { name: "신고함" }).disabled).toBe(true);

    fireEvent.click(rowButtons()[1]);
    await screen.findByRole("heading", { level: 2, name: "상세 p2" });
    const onP2 = await screen.findByRole("button", { name: "신고" });
    expect(onP2.disabled).toBe(false);
    expect(screen.queryByRole("button", { name: "신고함" })).toBeNull();

    fireEvent.click(rowButtons()[0]);
    await screen.findByRole("heading", { level: 2, name: "상세 p1" });
    const backOnP1 = await screen.findByRole("button", { name: "신고함" });
    expect(backOnP1.disabled).toBe(true);
    expect(detailIds(fetchMock)).toEqual(["p1", "p2", "p1"]);
  });

  // AC-38 — the label follows the server: a post the server calls mine stays [신고] disabled.
  it("AC-38 상세가 is_mine:true 면 [신고] 비활성이고 눌러도 대화상자가 열리지 않아야 한다", async () => {
    const fetchMock = boardServer({ post: (id) => reply(200, detailBody(id, { is_mine: true })) });
    renderBoard();
    await screen.findByRole("heading", { level: 2, name: "상세 p1" });

    const button = screen.getByRole("button", { name: "신고" });
    fireEvent.click(button);
    await settle();

    expect(button.disabled).toBe(true);
    expect(screen.queryByRole("dialog", { name: "글 신고" })).toBeNull();
    expect(reportRequests(fetchMock)).toEqual([]);
  });

  // AC-39
  it("AC-39 신고에 성공해도 목록을 다시 요청하지 않아야 한다", async () => {
    const fetchMock = reportingServer();
    renderBoard();
    await screen.findByRole("heading", { level: 2, name: "상세 p1" });
    await settle();
    const listsBefore = listQueries(fetchMock);
    const detailsBefore = detailIds(fetchMock);

    await reportOpenPost();
    await settle();

    expect(reportRequests(fetchMock)).toEqual([["p1", { reason: "ad" }]]);
    expect(listQueries(fetchMock)).toEqual(listsBefore);
    expect(detailIds(fetchMock)).toEqual(detailsBefore);
    expect(rowButtons()).toHaveLength(2);
    expect(screen.getByRole("heading", { level: 2, name: "상세 p1" })).toBeTruthy();
  });
});

// ---- M9 9.4: importing the open post into one of my teams' weeks ----

const IMPORT_LABEL = "우리 팀 콘티로 가져오기";

/**
 * boardServer plus what importing needs: GET /teams answers `teams`, the
 * preview answers a week with one song of its own and a post of two songs,
 * and the import POST answers `imported`.
 */
function importingServer({
  teams = [leaderTeam("t1")],
  imported = (body) => reply(200, { week_of: body.week_of, imported: 2, skipped: 0, blank: 1 }),
} = {}) {
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test");
    const method = (init?.method ?? "GET").toUpperCase();
    if (/\/teams$/.test(url.pathname)) return reply(200, teams);
    const preview = url.pathname.match(/\/conti-posts\/[^/]+\/import-plan\/([^/]+)$/);
    if (preview) {
      return reply(200, {
        week_of: decodeURIComponent(preview[1]),
        existing: [{ score_id: "x", title: "기존 곡", is_blank: false }],
        songs: [
          { order_no: 1, title: "곡 하나", status: "library" },
          { order_no: 2, title: "곡 둘", status: "blank" },
        ],
      });
    }
    if (method === "POST" && /\/conti-posts\/[^/]+\/import$/.test(url.pathname)) {
      return imported(JSON.parse(String(init.body)));
    }
    if (/\/conti-posts$/.test(url.pathname)) return reply(200, monthBody());
    const detail = url.pathname.match(/\/conti-posts\/([^/]+)$/);
    if (detail) return reply(200, detailBody(decodeURIComponent(detail[1])));
    return reply(404, { detail: "Not Found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// "t1|p1|2026-12-20" for every preview GET, in order.
const planRequests = (fetchMock) =>
  urlsOf(fetchMock)
    .map((url) =>
      decodeURIComponent(url.pathname).match(
        /\/teams\/([^/]+)\/conti-posts\/([^/]+)\/import-plan\/([^/]+)$/
      )
    )
    .filter(Boolean)
    .map(([, teamId, postId, weekOf]) => `${teamId}|${postId}|${weekOf}`);

const importPosts = (fetchMock) =>
  fetchMock.mock.calls
    .filter(([, init]) => (init?.method ?? "GET").toUpperCase() === "POST")
    .map(([input, init]) => ({
      path: decodeURIComponent(new URL(String(input), "http://test").pathname),
      body: JSON.parse(String(init.body)),
    }))
    .filter((request) => /\/import$/.test(request.path));

function LocationProbe() {
  const location = useLocation();
  return <p>{`위치 ${location.pathname}${location.search}`}</p>;
}

// /board and the week screen the import lands on, drawn as its address.
const renderBoardRoutes = (entry) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/board" element={<BoardPage />} />
        <Route path="/teams/:teamId/conti/:week" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );

const importButton = () => screen.getByRole("button", { name: IMPORT_LABEL });

async function openImport() {
  await screen.findByRole("heading", { level: 2, name: "상세 p1" });
  await vi.waitFor(() => expect(importButton().disabled).toBe(false));
  fireEvent.click(importButton());
  const dialog = await screen.findByRole("dialog");
  const order = await within(dialog).findByRole("list", { name: "가져올 순서" });
  await vi.waitFor(() => expect(within(order).getAllByRole("listitem")).toHaveLength(3));
  return dialog;
}

describe("우리 팀 콘티로 가져오기 입구", () => {
  // AC-29 · AC-30 — the first week is the coming Sunday (2026-12-16 → 2026-12-20).
  it("AC-29 인도자 팀이 있으면 활성이고 누르면 대화상자가 그 인도자 팀 · 다가오는 주일로 미리보기를 요청해야 한다", async () => {
    const fetchMock = importingServer({ teams: [leaderTeam("m1", "member"), leaderTeam("t1")] });
    renderBoardRoutes("/board");

    const dialog = await openImport();

    expect(within(dialog).queryByRole("combobox", { name: "팀" })).toBeNull();
    expect(planRequests(fetchMock)).toEqual(["t1|p1|2026-12-20"]);
  });

  // AC-29
  it("AC-29 팀원 팀만 있으면 비활성이고 눌러도 대화상자·미리보기 요청이 없어야 한다", async () => {
    const fetchMock = importingServer({
      teams: [leaderTeam("m1", "member"), leaderTeam("m2", "member")],
    });
    renderBoardRoutes("/board");
    await screen.findByRole("heading", { level: 2, name: "상세 p1" });
    await settle();

    fireEvent.click(importButton());
    await settle();

    expect(importButton().disabled).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(planRequests(fetchMock)).toEqual([]);
  });

  // AC-31 — a weekday in the address is that very day.
  it("AC-31 /board?team=t2&week=<평일> 로 열면 팀 선택칸·주차 이동 없이 t2 · 그 날로 고정돼야 한다", async () => {
    const fetchMock = importingServer({ teams: [leaderTeam("t1"), leaderTeam("t2")] });
    renderBoardRoutes("/board?team=t2&week=2027-01-06");

    const dialog = await openImport();

    expect(within(dialog).queryByRole("combobox", { name: "팀" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "이전 콘티" })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "다음 콘티" })).toBeNull();
    expect(planRequests(fetchMock)).toEqual(["t2|p1|2027-01-06"]);
  });

  // AC-31 — a team the account does not lead fixes nothing: entrance ①.
  it("AC-31 인도자가 아닌 팀 id 로 열면 고정 없이 팀 선택칸이 있고 다가오는 주일로 요청해야 한다", async () => {
    const fetchMock = importingServer({
      teams: [leaderTeam("m1", "member"), leaderTeam("t1"), leaderTeam("t2")],
    });
    renderBoardRoutes("/board?team=m1&week=2027-01-06");

    const dialog = await openImport();

    const select = within(dialog).getByRole("combobox", { name: "팀" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((option) => option.textContent)
    ).toEqual(["t1 찬양팀 · 작은샘골사랑의교회", "t2 찬양팀 · 작은샘골사랑의교회"]);
    expect(within(dialog).getByRole("button", { name: "다음 콘티" })).toBeTruthy();
    expect(planRequests(fetchMock)).toEqual(["t1|p1|2026-12-20"]);
  });
});

describe("가져온 뒤", () => {
  // weekday-conti AC-18
  it("가져오기 창의 처음 날은 첫 인도자 팀의 곡 있는 평일이어야 한다", async () => {
    const fetchMock = importingServer({
      teams: [{ ...leaderTeam("t1"), next_conti_date: "2026-12-18" }],
    });
    renderBoardRoutes("/board");

    await openImport();

    expect(planRequests(fetchMock)).toEqual(["t1|p1|2026-12-18"]);
  });

  // AC-33 — 확정 C.
  it("AC-33 가져오기에 성공하면 /teams/<팀>/conti/<주차> 로 이동해야 한다", async () => {
    const fetchMock = importingServer();
    renderBoardRoutes("/board");
    const dialog = await openImport();

    fireEvent.click(within(dialog).getByRole("button", { name: "가져오기" }));

    expect(await screen.findByText("위치 /teams/t1/conti/2026-12-20")).toBeTruthy();
    expect(importPosts(fetchMock)).toEqual([
      {
        path: expect.stringMatching(/\/teams\/t1\/conti-posts\/p1\/import$/),
        body: {
          week_of: "2026-12-20",
          order: [{ score_id: "x" }, { post_order_no: 1 }, { post_order_no: 2 }],
        },
      },
    ]);
  });

  // AC-33 — the fixed entrance lands on the fixed team and week.
  it("AC-33 고정 입구에서 성공하면 고정 팀 · 주차의 콘티 화면으로 이동해야 한다", async () => {
    importingServer({ teams: [leaderTeam("t1"), leaderTeam("t2")] });
    renderBoardRoutes("/board?team=t2&week=2027-01-06");
    const dialog = await openImport();

    fireEvent.click(within(dialog).getByRole("button", { name: "가져오기" }));

    expect(await screen.findByText("위치 /teams/t2/conti/2027-01-06")).toBeTruthy();
  });

  // AC-33
  it("AC-33 가져오기가 거절되면 게시판에 남고 대화상자 안에 서버 문구가 보여야 한다", async () => {
    importingServer({
      imported: () => reply(409, { detail: "그 사이 날짜가 바뀌었습니다. 다시 열어 주세요." }),
    });
    renderBoardRoutes("/board");
    const dialog = await openImport();

    fireEvent.click(within(dialog).getByRole("button", { name: "가져오기" }));

    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      "그 사이 날짜가 바뀌었습니다. 다시 열어 주세요."
    );
    await settle();
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(screen.queryByText(/^위치 /)).toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "상세 p1" })).toBeTruthy();
  });
});
