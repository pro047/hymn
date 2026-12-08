/** @vitest-environment jsdom */

/**
 * W00 — the main page: one card per team the account belongs to (AC-411).
 *
 * Each card is a link into that team's conti for the coming Sunday and lists
 * that week's songs in the order the server sent them. It replaces the home
 * page's 이번 주 card (stage-card.jsx), so the parts of that card's tests that
 * were about *what the week shows* live on here: no 섞기·발행·저장 buttons, the
 * coming Sunday's date, a link into the week even when it is empty, and an
 * empty-week notice.
 *
 * Only fetch is replaced; the page, its hooks and the API wrappers are real.
 */

import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import { upcomingSundayOf } from "../lib/dates";
import MainPage from "./main-page";

// The coming Sunday, computed the way the page computes it, so the test holds
// on any day it is run.
const W = upcomingSundayOf();
const OTHER_WEEK = "2020-01-05";
const DAY_LABEL = `${Number(W.slice(5, 7))}월 ${Number(W.slice(8, 10))}일`;

const TEAM_A = {
  id: "A",
  name: "주일 찬양팀",
  church_id: "c1",
  church_name: "작은샘골사랑의교회",
  role: "leader",
};
const TEAM_B = {
  id: "B",
  name: "청년부 찬양팀",
  church_id: "c2",
  church_name: "한빛교회",
  role: "member",
};

const score = (id, title, weekOf) => ({
  id,
  song_id: `g-${id}`,
  title,
  week_of: weekOf,
  file_url: `https://files.example.com/${id}.png`,
  download_url: `https://s3.example.com/${id}.png?sig=1`,
  created_at: "2026-10-01T00:00:00Z",
  church_id: "c1",
  file_uri: `scores/${id}.png`,
});

// Another week's song sits between this week's two, and the second of them is
// dated the way a datetime column would send it — a page that compared whole
// strings, or forgot to filter, shows the wrong list.
const SCORES_A = [
  score("a2", "주의 은혜라", W),
  score("x1", "다른주곡", OTHER_WEEK),
  score("a1", "나의 하나님", `${W}T00:00:00`),
];
// B has songs, but none this week.
const SCORES_B = [score("x2", "지난주곡", OTHER_WEEK)];

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

let routes;

function urlsCalled() {
  return vi.mocked(fetch).mock.calls.map(([input]) => String(input));
}

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
  routes = {
    teams: () => reply(200, [TEAM_A, TEAM_B]),
    A: () => reply(200, SCORES_A),
    B: () => reply(200, SCORES_B),
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((input) => {
      const url = String(input);
      if (/\/teams$/.test(url)) return routes.teams();
      const match = url.match(/\/teams\/([^/]+)\/scores$/);
      if (match && routes[match[1]]) return routes[match[1]]();
      return reply(404, { detail: "unexpected" });
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

function renderMain() {
  return render(
    <MemoryRouter>
      <MainPage />
    </MemoryRouter>
  );
}

/** A team's card: the link into that team's conti for the coming Sunday. */
async function findCard(teamId) {
  const href = `/teams/${teamId}/conti/${W}`;
  let card = null;
  await vi.waitFor(() => {
    card = within(screen.getByRole("main"))
      .getAllByRole("link")
      .find((link) => link.getAttribute("href") === href);
    expect(card, `no card linking to ${href}`).toBeTruthy();
  });
  return card;
}

describe("W00 메인", () => {
  // AC-411
  it("속한 팀이 둘이면 팀마다 그 팀 콘티로 가는 카드를 하나씩 그려야 한다", async () => {
    // Arrange & Act
    renderMain();
    await findCard("A");
    await findCard("B");

    // Assert — exactly two cards, one per team
    const cards = within(screen.getByRole("main"))
      .getAllByRole("link")
      .filter((link) => /^\/teams\/[^/]+\/conti\//.test(link.getAttribute("href") ?? ""));
    expect(cards.map((card) => card.getAttribute("href"))).toEqual([
      `/teams/A/conti/${W}`,
      `/teams/B/conti/${W}`,
    ]);
  });

  // AC-411
  it("카드에는 팀 이름·역할 배지·교회 이름·이번 주 날짜가 있어야 한다", async () => {
    // Arrange & Act
    renderMain();
    const cardA = await findCard("A");
    const cardB = await findCard("B");

    // Assert
    expect(within(cardA).getByRole("heading", { level: 2, name: TEAM_A.name })).toBeTruthy();
    expect(within(cardA).getByText("인도자")).toBeTruthy();
    expect(within(cardA).queryByText("팀원")).toBeNull();
    expect(within(cardA).getByText(new RegExp(TEAM_A.church_name))).toBeTruthy();
    expect(within(cardA).getByText(new RegExp(DAY_LABEL))).toBeTruthy();

    expect(within(cardB).getByRole("heading", { level: 2, name: TEAM_B.name })).toBeTruthy();
    expect(within(cardB).getByText("팀원")).toBeTruthy();
    expect(within(cardB).queryByText("인도자")).toBeNull();
    expect(within(cardB).getByText(new RegExp(TEAM_B.church_name))).toBeTruthy();
    expect(within(cardB).getByText(new RegExp(DAY_LABEL))).toBeTruthy();
  });

  // AC-411
  it("카드에는 그 주 곡만 서버가 보낸 순서로 나와야 한다", async () => {
    // Arrange & Act
    renderMain();
    const cardA = await findCard("A");
    await vi.waitFor(() => expect(within(cardA).getAllByRole("listitem")).toHaveLength(2));

    // Assert — server order (a2 before a1), and the other week's song is gone
    const items = within(cardA).getAllByRole("listitem");
    expect(items[0].textContent).toContain("주의 은혜라");
    expect(items[1].textContent).toContain("나의 하나님");
    expect(screen.queryByText("다른주곡")).toBeNull();
    expect(screen.queryByText("지난주곡")).toBeNull();
  });

  // AC-411 (was stage-card "악보가 없으면 빈 상태를 안내" · "악보가 없어도 콘티 편집으로 갈 수 있다")
  it("이번 주 곡이 없는 팀 카드는 비었다고 안내하면서도 그 팀 콘티로 가는 링크여야 한다", async () => {
    // Arrange & Act
    renderMain();
    const cardB = await findCard("B");

    // Assert
    expect(await within(cardB).findByText(/이번 주 콘티가 아직 비었습니다/)).toBeTruthy();
    expect(cardB.getAttribute("href")).toBe(`/teams/B/conti/${W}`);
    expect(within(cardB).queryAllByRole("listitem")).toHaveLength(0);
  });

  // AC-411 (was stage-card "섞기·발행 버튼 없음" · "저장 버튼 없음")
  it("카드 안에는 섞기·발행·저장을 비롯한 어떤 버튼도 없어야 한다", async () => {
    // Arrange & Act
    renderMain();
    const cardA = await findCard("A");
    const cardB = await findCard("B");
    await within(cardA).findByText("주의 은혜라");

    // Assert
    for (const card of [cardA, cardB]) {
      expect(within(card).queryByRole("button", { name: /저장/ })).toBeNull();
      expect(within(card).queryByRole("button", { name: "섞기" })).toBeNull();
      expect(within(card).queryByRole("button", { name: "발행" })).toBeNull();
      expect(within(card).queryAllByRole("button")).toHaveLength(0);
    }
  });

  // AC-411
  it("팀 목록 1번과 팀마다 scores 1번만 요청하고 주차 API 는 부르지 않아야 한다", async () => {
    // Arrange & Act
    renderMain();
    const cardA = await findCard("A");
    await within(cardA).findByText("주의 은혜라");
    await vi.waitFor(() =>
      expect(urlsCalled().filter((url) => /\/teams\/B\/scores$/.test(url))).toHaveLength(1)
    );

    // Assert
    const urls = urlsCalled();
    expect(urls.filter((url) => /\/teams$/.test(url))).toHaveLength(1);
    expect(urls.filter((url) => /\/teams\/A\/scores$/.test(url))).toHaveLength(1);
    expect(urls.filter((url) => /\/teams\/B\/scores$/.test(url))).toHaveLength(1);
    expect(urls.filter((url) => url.includes("/weeks/"))).toHaveLength(0);
    expect(urls.filter((url) => url.includes("/songs"))).toHaveLength(0);
    expect(urls).toHaveLength(3);
  });

  // AC-411
  it("속한 팀이 없으면 안내와 마이페이지 링크를 보여주고 scores 는 요청하지 않아야 한다", async () => {
    // Arrange
    routes.teams = () => reply(200, []);

    // Act
    renderMain();

    // Assert
    expect(await screen.findByText(/아직 속한 팀이 없습니다/)).toBeTruthy();
    const hint = screen.getByText(/받은 초대 코드가 있으면/);
    const link = hint.closest("a") ?? within(hint).getByRole("link");
    expect(link.getAttribute("href")).toBe("/account");
    expect(
      screen
        .queryAllByRole("link")
        .filter((anchor) => /^\/teams\//.test(anchor.getAttribute("href") ?? ""))
    ).toHaveLength(0);
    expect(urlsCalled().filter((url) => url.includes("/scores"))).toHaveLength(0);
  });

  // AC-28
  it("AC-28 속한 팀이 없으면 팀 만들기 링크(/create-team)를 보여줘야 한다", async () => {
    // Arrange
    routes.teams = () => reply(200, []);

    // Act
    renderMain();

    // Assert
    await screen.findByText(/아직 속한 팀이 없습니다/);
    const create = screen.getByRole("link", { name: /팀 만들기/ });
    expect(create.getAttribute("href")).toBe("/create-team");
    const hint = screen.getByText(/받은 초대 코드가 있으면/);
    expect(within(hint).getByRole("link", { name: "마이페이지" }).getAttribute("href")).toBe(
      "/account"
    );
  });

  // AC-411
  it("팀 목록을 못 읽으면 팀 목록을 불러오지 못했다고 알려야 한다", async () => {
    // Arrange
    routes.teams = () => reply(500, {});

    // Act
    renderMain();

    // Assert
    expect(await screen.findByText(/팀 목록을 불러오지 못했습니다/)).toBeTruthy();
    expect(urlsCalled().filter((url) => url.includes("/scores"))).toHaveLength(0);
  });

  // AC-411
  it("팀 목록 실패에 서버 문구가 있으면 그 문구를 보여야 한다", async () => {
    // Arrange
    routes.teams = () => reply(500, { detail: "서버 점검 중입니다." });

    // Act
    renderMain();

    // Assert
    expect(await screen.findByText("서버 점검 중입니다.")).toBeTruthy();
  });
});
