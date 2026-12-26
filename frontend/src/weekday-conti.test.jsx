/**
 * @vitest-environment jsdom
 *
 * Weekday contis (docs/prd/weekday-conti.md): which day every way into a team
 * opens, and where the arrows lead. Whole-app renders over a fake server that
 * keeps one list of scores, so what is placed or deleted shows up everywhere.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

import App from "./App";
import { forgetTeam } from "./lib/last-team";

const TODAY = "2026-12-28"; // Monday
const SUNDAY = "2027-01-03";

const reply = (status, body) =>
  Promise.resolve({ ok: status < 400, status, headers: new Headers(), json: async () => body });

const score = (id, team, title, week_of) => ({
  id,
  team,
  title,
  week_of,
  song_id: `song-${id}`,
  file_url: `https://cdn.test/${id}.png`,
  download_url: null,
});

let scores;
let teams;
let posted;
let failScores;

const nextDateOf = (id) =>
  scores
    .filter((row) => row.team === id && row.week_of >= TODAY)
    .map((row) => row.week_of)
    .sort()[0] ?? null;

function answer(url, init = {}) {
  const { pathname } = new URL(String(url), "http://test");
  const method = init.method ?? "GET";
  if (/\/auth\/nickname$/.test(pathname)) return reply(200, { nickname: "찬양" });
  if (/\/conti-posts$/.test(pathname) && method === "POST") {
    posted.push(JSON.parse(init.body));
    return reply(500, { detail: "여기까지" });
  }
  if (/\/teams\/join$/.test(pathname)) return reply(201, teams[1]);
  if (/\/teams$/.test(pathname)) {
    return reply(
      200,
      teams.map((team) => ({ ...team, next_conti_date: nextDateOf(team.id) }))
    );
  }
  const team = pathname.match(/\/teams\/([^/]+)\//)?.[1];
  if (/\/usages$/.test(pathname) && method === "POST") {
    scores.push(score("new", team, "은혜", JSON.parse(init.body).week_of));
    return reply(200, { song_id: "g1", score_id: "new" });
  }
  if (method === "DELETE") {
    scores = scores.filter((row) => !pathname.endsWith(`/${row.id}`));
    return reply(204);
  }
  if (/\/scores$/.test(pathname)) {
    if (failScores) return Promise.reject(new TypeError("Failed to fetch"));
    return reply(
      200,
      scores.filter((row) => row.team === team)
    );
  }
  const day = pathname.match(/\/weeks\/([^/]+)\/conti$/)?.[1];
  if (day) {
    const songs = scores.filter((row) => row.team === team && row.week_of === day);
    const page = songs.map((row) => ({
      score_id: row.id,
      title: row.title,
      starts_new_page: false,
      image_url: row.file_url,
    }));
    return reply(200, { week_of: day, slot_ratio: 0.75, pages: page.length ? [page] : [] });
  }
  if (/\/songs$/.test(pathname)) {
    return reply(200, [
      { song_id: "g1", title: "은혜", file_url: "https://cdn.test/g1.png", use_count: 0 },
    ]);
  }
  return reply(200, []);
}

function Location() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Location />
    </MemoryRouter>
  );
const location = () => screen.getByTestId("location").textContent;
const arrives = (path) => vi.waitFor(() => expect(location()).toBe(path));
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
const menu = () => within(screen.getByRole("navigation", { name: "주 메뉴" }));
const hrefOf = (name) => menu().getByRole("link", { name }).getAttribute("href");
const heading = () => screen.getByRole("heading", { level: 1 }).textContent;

const narrow = () =>
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

const team = (id, role, church_name) => ({
  id,
  name: `${id} 찬양팀`,
  church_id: `c-${id}`,
  church_name,
  role,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 28, 12) });
  localStorage.setItem("hymn_access_token", "token");
  teams = [
    team("A", "leader", "가교회"),
    team("B", "member", "나교회"),
    team("C", "leader", "다교회"),
  ];
  scores = [
    score("a1", "A", "주일곡", "2026-12-27"),
    score("a2", "A", "수요곡", "2026-12-30"),
    score("b1", "B", "새해곡", "2027-01-01"),
  ];
  posted = [];
  failScores = false;
  vi.stubGlobal("fetch", vi.fn(answer));
  vi.stubGlobal("alert", vi.fn());
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  forgetTeam();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("처음 보이는 날", () => {
  it("AC-7 AC-8 메인의 카드는 팀마다 자기 날짜와 그 날의 곡을 보이고 그 날로 이어져야 한다", async () => {
    renderAt("/");
    await settle();

    const cards = within(screen.getByRole("main")).getAllByRole("link");
    expect(cards.map((card) => card.getAttribute("href"))).toEqual([
      "/teams/A/conti/2026-12-30",
      "/teams/B/conti/2027-01-01",
      `/teams/C/conti/${SUNDAY}`,
    ]);
    expect(cards[0].textContent).toContain("가교회 · 12월 30일(수)");
    expect(cards[0].textContent).toContain("수요곡");
    expect(cards[0].textContent).not.toContain("주일곡");
    expect(cards[1].textContent).toContain("1월 1일(금)");
    expect(cards[2].textContent).toContain("1월 3일(일)");
  });

  it("AC-7 왼쪽 메뉴의 콘티와 다른 팀이 각자의 날을 열어야 한다", async () => {
    renderAt("/teams/A/library");
    await settle();

    expect(hrefOf("콘티")).toBe("/teams/A/conti/2026-12-30");
    expect(hrefOf(/B 찬양팀/)).toBe("/teams/B/conti/2027-01-01");
    expect(hrefOf(/C 찬양팀/)).toBe(`/teams/C/conti/${SUNDAY}`);
  });

  it("AC-7 좁은 화면은 첫 화면과 하단 탭이 그 팀의 날을 열어야 한다", async () => {
    narrow();
    renderAt("/");

    await arrives("/teams/A/conti/2026-12-30");
    expect(await screen.findByText(/수요곡/)).toBeTruthy();
    expect(hrefOf("콘티")).toBe("/teams/A/conti/2026-12-30");
  });

  it("AC-7 D:3 콘티에서 팀을 바꾸면 고른 팀의 날을 열어야 한다", async () => {
    narrow();
    renderAt("/teams/A/conti/2026-12-27");
    fireEvent.click(await screen.findByRole("button", { name: /A 찬양팀/ }));

    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /나교회/ }));

    await arrives("/teams/B/conti/2027-01-01");
  });

  it("AC-7 초대로 합류하면 합류한 팀의 날을 열어야 한다", async () => {
    narrow();
    renderAt("/join/abcd1234");

    await arrives("/teams/B/conti/2027-01-01");
  });

  it("AC-7 팀원이 보관함 주소로 오면 콘티 링크도 그 팀의 날이어야 한다", async () => {
    renderAt("/teams/B/library");

    const link = await screen.findByRole("link", { name: "이 팀 콘티로" });
    expect(link.getAttribute("href")).toBe("/teams/B/conti/2027-01-01");
  });
});

describe("곡이 바뀐 뒤", () => {
  it("AC-1 AC-7 보관함에서 평일에 넣으면 고른 날 그대로 보내고 메뉴의 콘티가 그 날을 열어야 한다", async () => {
    renderAt("/teams/C/library");
    await settle();
    expect(hrefOf("콘티")).toBe(`/teams/C/conti/${SUNDAY}`);

    fireEvent.click(screen.getByRole("button", { name: "콘티에 곡 추가" }));
    fireEvent.click(await screen.findByRole("button", { name: /은혜.*사용/ }));
    fireEvent.click(screen.getByRole("button", { name: "날짜 선택" }));
    fireEvent.click(screen.getByRole("button", { name: /December 30th/ }));
    fireEvent.click(screen.getByRole("button", { name: "콘티에 추가", hidden: true }));

    await vi.waitFor(() => expect(hrefOf("콘티")).toBe("/teams/C/conti/2026-12-30"));
    expect(scores.at(-1)).toMatchObject({ team: "C", week_of: "2026-12-30" });
  });

  it("그 날의 마지막 곡을 지우면 메뉴의 콘티가 다음 날로 옮겨야 한다", async () => {
    renderAt("/teams/A/conti/2026-12-30");
    fireEvent.click(await screen.findByRole("button", { name: /수요곡.*삭제/ }));
    expect(screen.getByText(/이 날 콘티에서 삭제할까요\? 이 날에 그린 표시도/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "삭제" }));

    await vi.waitFor(() => expect(hrefOf("콘티")).toBe(`/teams/A/conti/${SUNDAY}`));
  });
});

describe.each([
  ["인도자", "leader"],
  ["팀원", "member"],
])("%s 의 앞뒤 이동", (_label, role) => {
  beforeEach(() => {
    teams = [team("A", role, "가교회")];
  });

  const go = async (name, day) => {
    fireEvent.click(screen.getByRole("link", { name }));
    await arrives(`/teams/A/conti/${day}`);
    await settle();
  };

  it("AC-5 AC-10 AC-11 AC-13 곡이 있는 평일을 거쳐 가고 같은 길로 돌아와야 한다", async () => {
    renderAt("/teams/A/conti/2026-12-27");
    await settle();

    await go("다음 콘티", "2026-12-30");
    expect(heading()).toBe("12월 30일(수) 콘티");
    expect(screen.getByRole("img", { name: "수요곡" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: "주일곡" })).toBeNull();
    await go("다음 콘티", SUNDAY);
    expect(heading()).toBe("2027년 1월 3일(일) 콘티");
    expect(screen.getByText("아직 등록된 곡이 없습니다.")).toBeTruthy();
    await go("다음 콘티", "2027-01-10");
    await go("이전 콘티", SUNDAY);
    await go("이전 콘티", "2026-12-30");
    await go("이전 콘티", "2026-12-27");
  });

  it("AC-5 곡이 없는 평일이면 빈 콘티 화면이어야 한다", async () => {
    renderAt("/teams/A/conti/2026-12-29");

    expect(await screen.findByText("아직 등록된 곡이 없습니다.")).toBeTruthy();
    expect(heading()).toBe("12월 29일(화) 콘티");
  });

  it("곡이 있는 날을 읽지 못하면 주일로 이동해야 한다", async () => {
    failScores = true;
    renderAt("/teams/A/conti/2026-12-27");
    await settle();

    await go("다음 콘티", SUNDAY);
  });
});

it("AC-14 평일 콘티에서 연 올리기는 예배일이 그 날이고 그 날의 콘티를 올려야 한다", async () => {
  renderAt("/teams/A/conti/2026-12-30");
  const open = await screen.findByRole("button", { name: "게시판에 올리기" });
  await settle();
  fireEvent.click(open);

  const dialog = within(await screen.findByRole("dialog", { name: "콘티 올리기" }));
  expect((await dialog.findByLabelText("예배일")).value).toBe("2026-12-30");
  expect(await dialog.findByText("수요곡")).toBeTruthy();
  expect(dialog.queryByText("주일곡")).toBeNull();
  fireEvent.click(dialog.getByRole("button", { name: "올리기" }));

  await vi.waitFor(() => expect(posted).toHaveLength(1));
  expect(posted[0]).toMatchObject({ week_of: "2026-12-30", worship_date: "2026-12-30" });
});
