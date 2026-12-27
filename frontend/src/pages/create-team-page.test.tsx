/**
 * @vitest-environment jsdom
 *
 * W06 → W07 at /create-team: pick the church (search, typed by hand, or the one
 * the account already belongs to), then name the church and the team. Driven
 * through App so the route, its sign-in gate and the page are the real ones;
 * only fetch is replaced.
 *
 * fireEvent rather than user-event, for the same reason as signup-page.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import App from "../App";
import { upcomingSundayOf } from "../lib/dates";

const W = upcomingSundayOf();

type ServerTeam = {
  id: string;
  name: string;
  church_id: string;
  church_name: string;
  role: string;
};

type Reply = { status: number; body?: unknown; throws?: boolean };

const KAKAO_RESULT = {
  place_id: "23965497",
  place_url: "http://place.map.kakao.com/23965497",
  name: "사랑의교회",
  address: "서울 서초구 반포대로 121",
};

const EXISTING_TEAM: ServerTeam = {
  id: "t1",
  name: "주일 찬양팀",
  church_id: "c1",
  church_name: "작은샘골사랑의교회",
  role: "leader",
};

let teams: ServerTeam[] = [];
let searchReply: Reply = { status: 200, body: { available: true, results: [] } };
let searchQueries: string[] = [];
let createBodies: Record<string, unknown>[] = [];
let requested: string[] = [];

function mockServer() {
  searchQueries = [];
  createBodies = [];
  requested = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://test.local");
      const method = init?.method ?? "GET";
      requested.push(`${method} ${url.pathname}`);
      let reply: Reply;
      if (url.pathname.endsWith("/churches/search")) {
        searchQueries.push(url.searchParams.get("query") ?? "");
        reply = searchReply;
      } else if (method === "POST" && url.pathname.endsWith("/teams")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        createBodies.push(body);
        const created: ServerTeam = {
          id: "t-new",
          name: body.team_name,
          church_id: "c-new",
          church_name: body.church_name,
          role: "leader",
        };
        teams = [...teams, created];
        reply = { status: 201, body: created };
      } else if (method === "GET" && url.pathname.endsWith("/teams")) {
        reply = { status: 200, body: teams };
      } else if (/\/weeks\/[^/]+\/conti$/.test(url.pathname)) {
        reply = { status: 200, body: { week_of: W, slot_ratio: 0.75, pages: [] } };
      } else {
        reply = { status: 200, body: [] };
      }
      if (reply.throws) return Promise.reject(new TypeError("Failed to fetch"));
      return Promise.resolve({
        ok: reply.status >= 200 && reply.status < 300,
        status: reply.status,
        json: async () => reply.body,
      } as Response);
    })
  );
}

const renderCreateTeam = () =>
  render(
    <MemoryRouter initialEntries={["/create-team"]}>
      <App />
    </MemoryRouter>
  );

const setField = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const searchFor = async (query: string) => {
  const box = await screen.findByLabelText("교회 이름 검색");
  fireEvent.change(box, { target: { value: query } });
};

/** From the typed-by-hand church form to W07. The design names no label for
 *  this step's button; "다음" or "계속" is what the rest of the flow uses. */
const continueToTeamDetails = () =>
  fireEvent.click(screen.getByRole("button", { name: /다음|계속/ }));

const submitTeam = () => fireEvent.click(screen.getByRole("button", { name: "팀 만들기" }));

const UNAVAILABLE = /직접 입력해 주세요/;

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
  teams = [];
  searchReply = { status: 200, body: { available: true, results: [] } };
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("팀 만들기 — 팀 없는 계정", () => {
  // AC-29
  it("AC-29 검색 결과를 고르면 교회 이름 칸이 빈칸이고 본문에는 장소 id·URL 만 가야 한다", async () => {
    searchReply = { status: 200, body: { available: true, results: [KAKAO_RESULT] } };
    mockServer();
    renderCreateTeam();

    await searchFor("사랑");
    const pick = await screen.findByRole("button", { name: /사랑의교회/ }, { timeout: 2000 });
    expect(searchQueries).toEqual(["사랑"]);
    expect(screen.getByText(/반포대로 121/)).toBeTruthy();

    fireEvent.click(pick);
    const churchName = (await screen.findByLabelText("교회 이름")) as HTMLInputElement;
    expect(churchName.value).toBe("");

    setField("교회 이름", "우리 교회");
    setField("팀 이름", "청년부");
    submitTeam();

    await waitFor(() => expect(createBodies).toHaveLength(1));
    expect(createBodies[0]).toEqual({
      church: {
        kind: "kakao",
        place_id: "23965497",
        place_url: "http://place.map.kakao.com/23965497",
      },
      church_name: "우리 교회",
      team_name: "청년부",
    });
    expect(JSON.stringify(createBodies[0])).not.toContain("사랑의교회");
  });

  // AC-29
  it("AC-29 공백뿐인 검색어로는 검색 요청을 보내지 않아야 한다", async () => {
    mockServer();
    renderCreateTeam();

    await searchFor("   ");
    await new Promise((resolve) => setTimeout(resolve, 600));

    expect(searchQueries).toHaveLength(0);
  });

  // AC-30
  it("AC-30 목록에 없어요로 직접 입력하면 manual 로 만들고 그 팀의 이번 주 콘티로 가야 한다", async () => {
    mockServer();
    renderCreateTeam();

    fireEvent.click(await screen.findByRole("button", { name: /목록에 없어요/ }));
    setField("교회 이름", "한빛교회");
    setField("교회 주소", "서울 강남구");
    continueToTeamDetails();

    const churchName = (await screen.findByLabelText("교회 이름")) as HTMLInputElement;
    expect(churchName.value).toBe("한빛교회");
    setField("팀 이름", "찬양팀");
    submitTeam();

    await waitFor(() => expect(createBodies).toHaveLength(1));
    expect(createBodies[0]).toEqual({
      church: { kind: "manual", address: "서울 강남구" },
      church_name: "한빛교회",
      team_name: "찬양팀",
    });
    await waitFor(() =>
      expect(
        requested.some(
          (entry) =>
            entry.startsWith("GET ") &&
            entry.endsWith(`/teams/t-new/weeks/${encodeURIComponent(W)}/conti`)
        )
      ).toBe(true)
    );
  });
});

describe("팀 만들기 — 검색을 쓸 수 없을 때", () => {
  // AC-31
  it.each([
    ["available:false", { status: 200, body: { available: false, results: [] } }],
    ["fetch 예외", { status: 0, throws: true }],
    ["500", { status: 500, body: { detail: "서버 오류" } }],
  ] as Array<[string, Reply]>)(
    "AC-31 %s 이면 직접 입력 안내와 직접 입력 폼을 보여줘야 한다",
    async (_label, reply) => {
      searchReply = reply;
      mockServer();
      renderCreateTeam();

      await searchFor("사랑");

      expect(await screen.findByText(UNAVAILABLE, {}, { timeout: 2000 })).toBeTruthy();
      expect(screen.getByLabelText("교회 이름")).toBeTruthy();
      expect(screen.getByLabelText("교회 주소")).toBeTruthy();
    }
  );
});

describe("팀 만들기 — 팀이 있는 계정", () => {
  // AC-32
  it("AC-32 기존 교회가 기본이고 그대로 계속하면 existing 으로 보내야 한다", async () => {
    teams = [EXISTING_TEAM];
    mockServer();
    renderCreateTeam();

    const current = await screen.findByText(/기존 교회/);
    expect(current.textContent).toContain("작은샘골사랑의교회");
    fireEvent.click(screen.getByRole("button", { name: /이 교회로 계속/ }));

    const churchName = (await screen.findByLabelText("교회 이름")) as HTMLInputElement;
    expect(churchName.value).toBe("작은샘골사랑의교회");
    setField("팀 이름", "청년부 찬양팀");
    submitTeam();

    await waitFor(() => expect(createBodies).toHaveLength(1));
    expect(createBodies[0]).toEqual({
      church: { kind: "existing", church_id: "c1" },
      church_name: "작은샘골사랑의교회",
      team_name: "청년부 찬양팀",
    });
  });

  // AC-32
  it("AC-32 다른 교회를 누르면 검색창이 나와야 한다", async () => {
    teams = [EXISTING_TEAM];
    mockServer();
    renderCreateTeam();

    fireEvent.click(await screen.findByRole("button", { name: /다른 교회/ }));

    expect(await screen.findByLabelText("교회 이름 검색")).toBeTruthy();
  });
});

describe("팀 만들기 — 되돌아가기", () => {
  it("검색이 한 번 실패해도 [다시 검색] 으로 검색창에 돌아가 같은 말로 다시 찾아야 한다", async () => {
    searchReply = { status: 500, body: {} };
    mockServer();
    renderCreateTeam();
    await searchFor("사랑");
    const again = await screen.findByRole("button", { name: "다시 검색" }, { timeout: 2000 });
    searchReply = { status: 200, body: { available: true, results: [KAKAO_RESULT] } };

    fireEvent.click(again);

    expect((screen.getByLabelText("교회 이름 검색") as HTMLInputElement).value).toBe("사랑");
    expect(
      await screen.findByRole("button", { name: /사랑의교회/ }, { timeout: 2000 })
    ).toBeTruthy();
    expect(searchQueries).toEqual(["사랑", "사랑"]);
  });

  it("검색 결과가 0건이면 없다고 알려야 한다", async () => {
    mockServer();
    renderCreateTeam();

    await searchFor("없는교회");

    expect(await screen.findByText("검색 결과가 없습니다.", {}, { timeout: 2000 })).toBeTruthy();
  });

  it("이름 입력 단계에서 [교회 다시 고르기] 를 누르면 검색 결과로 돌아가야 한다", async () => {
    searchReply = { status: 200, body: { available: true, results: [KAKAO_RESULT] } };
    mockServer();
    renderCreateTeam();
    await searchFor("사랑");
    fireEvent.click(await screen.findByRole("button", { name: /사랑의교회/ }, { timeout: 2000 }));

    fireEvent.click(await screen.findByRole("button", { name: "교회 다시 고르기" }));

    expect(screen.getByLabelText("교회 이름 검색")).toBeTruthy();
    expect(screen.getByRole("button", { name: /사랑의교회/ })).toBeTruthy();
    expect(screen.queryByLabelText("팀 이름")).toBeNull();
  });
});
