/**
 * @vitest-environment jsdom
 *
 * The invite link (W24, /join/:code) end to end in the browser half: the code
 * rides the URL query between login and signup, and every finished sign-in
 * comes back to /join/<code>, where the one join request is made. Only fetch
 * is fake; App, its routes, the pages and the API wrappers are the real ones.
 *
 * Destination decision answered "yes" (2026-12-08): a join — new or already a
 * member — lands on the main page. The waiting screen for a signed-out visitor
 * was also answered "yes": it shows [로그인] and [회원가입], it does not move.
 */
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

import App from "../App";
import { upcomingSundayOf } from "../lib/dates";

const W = upcomingSundayOf();
const CODE = "abcd2345";

const JOINED_TEAM = {
  id: "t2",
  name: "초대받은 찬양팀",
  church_id: "c2",
  church_name: "한빛교회",
  role: "member",
};

const TOKENS = {
  access_token: "access-new",
  refresh_token: "refresh-new",
  token_type: "bearer",
  expires_in: 3600,
};

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

let teams;
let requested;
let joinBodies;

/**
 * `join` is what POST /teams/join answers: a 201 also adds JOINED_TEAM to what
 * GET /teams lists from then on, as the server would.
 */
function fakeServer({ join = { status: 201, body: JOINED_TEAM }, initialTeams = [] } = {}) {
  teams = [...initialTeams];
  requested = [];
  joinBodies = [];
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test.local");
    const method = init?.method ?? "GET";
    requested.push(`${method} ${url.pathname}`);
    if (method === "POST" && url.pathname.endsWith("/teams/join")) {
      joinBodies.push(JSON.parse(String(init?.body ?? "{}")));
      if (join.status === 201) teams = [...teams, JOINED_TEAM];
      return reply(join.status, join.body);
    }
    if (method === "POST" && url.pathname.endsWith("/auth/login")) {
      return reply(200, { tokens: TOKENS });
    }
    if (method === "POST" && url.pathname.endsWith("/auth/signup")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      return reply(201, {
        tokens: TOKENS,
        user: {
          id: "u-new",
          church_id: null,
          team_id: null,
          email: body.email,
          name: body.name,
          nickname: body.nickname,
          role: null,
        },
        church: null,
      });
    }
    if (url.pathname.endsWith("/auth/check-email")) return reply(200, { available: true });
    if (method === "GET" && url.pathname.endsWith("/teams")) return reply(200, teams);
    if (/\/weeks\/[^/]+\/conti$/.test(url.pathname)) {
      return reply(200, { week_of: W, slot_ratio: 0.75, pages: [] });
    }
    return reply(200, []);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const joinPosts = () => requested.filter((entry) => /^POST .*\/teams\/join$/.test(entry));

/** Shows where the router is, query included, so a test can read the address bar. */
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

const currentLocation = () => screen.getByTestId("location").textContent;

const renderAt = (path, { strict = false } = {}) => {
  const tree = (
    <MemoryRouter initialEntries={[path]}>
      <App />
      <LocationProbe />
    </MemoryRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
};

const signIn = () => localStorage.setItem("hymn_access_token", "token");

const setField = (label, value) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

/** The main page with the joined team's card on it. */
async function expectMainWithJoinedTeam(container) {
  await waitFor(() => expect(currentLocation()).toBe("/"), { timeout: 2000 });
  await waitFor(
    () => expect(container.querySelector(`a[href="/teams/t2/conti/${W}"]`)).not.toBeNull(),
    { timeout: 2000 }
  );
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("로그인 상태로 초대 링크를 열면", () => {
  // AC-1 — under StrictMode, as main.jsx runs the app: the doubled effect must
  // still send one join, and still arrive.
  it("AC-1 확인 창 없이 POST /teams/join 이 정확히 1번 나가고 메인에 그 팀 카드가 보여야 한다", async () => {
    signIn();
    fakeServer();
    const confirm = vi.spyOn(window, "confirm");

    const { container } = renderAt(`/join/${CODE}`, { strict: true });

    await expectMainWithJoinedTeam(container);
    expect(joinPosts()).toHaveLength(1);
    expect(joinBodies).toEqual([{ join_code: CODE }]);
    expect(confirm).not.toHaveBeenCalled();
    expect(screen.getByRole("heading", { level: 2, name: /초대받은 찬양팀/ })).toBeTruthy();
  });

  // AC-1 — the code in the address is normalised before it is sent.
  it("AC-1 주소의 코드가 대문자여도 소문자로 1번 보내야 한다", async () => {
    signIn();
    fakeServer();

    const { container } = renderAt("/join/ABCD2345");

    await expectMainWithJoinedTeam(container);
    expect(joinBodies).toEqual([{ join_code: CODE }]);
  });

  // AC-5 — already a member: no failure wording, straight to the main page.
  it.each([
    ["team_id 없는 본문", { detail: "이미 속한 팀입니다." }],
    ["team_id 가 있는 본문", { detail: "이미 속한 팀입니다.", team_id: "t9" }],
  ])("AC-5 409(%s)를 받으면 실패 문구 없이 메인(/)에 도착해야 한다", async (_name, body) => {
    signIn();
    fakeServer({ join: { status: 409, body }, initialTeams: [JOINED_TEAM] });

    const { container } = renderAt(`/join/${CODE}`);

    await expectMainWithJoinedTeam(container);
    expect(joinPosts()).toHaveLength(1);
    expect(screen.queryByText(/이미 속한 팀입니다/)).toBeNull();
    expect(container.querySelector(`a[href^="/teams/t9/"]`)).toBeNull();
  });

  // AC-6 — the code is dead: say so, and do not carry it anywhere.
  it("AC-6 403 이면 메인으로 가지 않고 더 이상 유효하지 않다고 안내하며 어떤 링크에도 join= 이 없어야 한다", async () => {
    signIn();
    fakeServer({
      join: {
        status: 403,
        body: { detail: "초대 코드가 올바르지 않습니다. 교회 리더에게 확인해 주세요." },
      },
    });

    const { container } = renderAt(`/join/${CODE}`);

    expect(
      await screen.findByText(/더 이상 유효하지 않습니다/, {}, { timeout: 2000 })
    ).toBeTruthy();
    expect(joinPosts()).toHaveLength(1);
    expect(currentLocation()).not.toBe("/");
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.filter((href) => href.includes("join="))).toEqual([]);
    expect(hrefs.filter((href) => href.includes(CODE))).toEqual([]);
  });

  // AC-8
  it.each([`/login?join=${CODE}`, `/signup?join=${CODE}`])(
    "AC-8 %s 를 열면 /join 으로 보내져 1번 합류하고 메인에 도착해야 한다",
    async (path) => {
      signIn();
      fakeServer();

      const { container } = renderAt(path);

      await expectMainWithJoinedTeam(container);
      expect(joinPosts()).toHaveLength(1);
      expect(joinBodies).toEqual([{ join_code: CODE }]);
    }
  );

  // AC-8 — without the query nothing changes: straight home, no join.
  it.each(["/login", "/signup"])(
    "AC-8 쿼리 없는 %s 는 지금처럼 / 로 가고 합류 요청이 없어야 한다",
    async (path) => {
      signIn();
      fakeServer({ initialTeams: [JOINED_TEAM] });

      const { container } = renderAt(path);

      await expectMainWithJoinedTeam(container);
      expect(joinPosts()).toHaveLength(0);
    }
  );
});

describe("형식이 틀린 초대 코드", () => {
  // AC-7
  it.each([
    ["특수문자", "/join/abc!"],
    ["17자", "/join/abcdefgh23456789a"],
  ])("AC-7 로그인 상태에서 %s 코드면 요청 0건으로 무효 안내를 보여야 한다", async (_name, path) => {
    signIn();
    const fetchMock = fakeServer();

    renderAt(path);

    expect(await screen.findByText(/유효하지 않은/)).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(joinPosts()).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(currentLocation()).toBe(path);
  });

  // AC-7 — signed out, the dead code is not carried into login either.
  it("AC-7 로그아웃 상태에서도 형식이 틀리면 무효 안내만 보이고 join= 링크가 없어야 한다", async () => {
    const fetchMock = fakeServer();

    const { container } = renderAt("/join/abc!");

    expect(await screen.findByText(/유효하지 않은/)).toBeTruthy();
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? "");
    expect(hrefs.filter((href) => href.includes("join="))).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("로그아웃 상태로 초대 링크를 열면", () => {
  // AC-2
  it("AC-2 합류 요청 없이 로그인·회원가입 링크에 코드를 실어 보여주고 그 자리에 머물러야 한다", async () => {
    const fetchMock = fakeServer();

    renderAt(`/join/${CODE}`);

    const login = await screen.findByRole("link", { name: "로그인" });
    expect(login.getAttribute("href")).toBe(`/login?join=${CODE}`);
    expect(screen.getByRole("link", { name: "회원가입" }).getAttribute("href")).toBe(
      `/signup?join=${CODE}`
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(currentLocation()).toBe(`/join/${CODE}`);
    expect(joinPosts()).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // AC-3
  it("AC-3 [로그인] → 로그인 성공이면 1번 합류하고 메인에 그 팀 카드가 보여야 한다", async () => {
    fakeServer();

    const { container } = renderAt(`/join/${CODE}`);
    fireEvent.click(await screen.findByRole("link", { name: "로그인" }));
    await waitFor(() => expect(currentLocation()).toBe(`/login?join=${CODE}`));

    setField("이메일", "member@example.com");
    setField("비밀번호", "Password1");
    fireEvent.click(screen.getByRole("button", { name: "로그인" }));

    await expectMainWithJoinedTeam(container);
    expect(joinPosts()).toHaveLength(1);
    expect(joinBodies).toEqual([{ join_code: CODE }]);
    expect(localStorage.getItem("hymn_access_token")).toBe("access-new");
  });

  // AC-4
  it("AC-4 가입↔로그인 화면을 오가도 주소에 join= 이 남고 가입에 성공하면 1번 합류해 메인에 가야 한다", async () => {
    fakeServer();

    const { container } = renderAt(`/join/${CODE}`);

    fireEvent.click(await screen.findByRole("link", { name: "회원가입" }));
    await waitFor(() => expect(currentLocation()).toBe(`/signup?join=${CODE}`));

    fireEvent.click(screen.getByRole("link", { name: "로그인" }));
    await waitFor(() => expect(currentLocation()).toBe(`/login?join=${CODE}`));

    fireEvent.click(screen.getByRole("link", { name: "회원가입" }));
    await waitFor(() => expect(currentLocation()).toBe(`/signup?join=${CODE}`));

    setField("이름", "홍길동");
    setField("이메일", "new@example.com");
    setField("비밀번호", "Password1");
    setField("비밀번호 확인", "Password1");
    setField("닉네임", "hong_1");
    fireEvent.click(screen.getByRole("checkbox"));
    // Submitting mid email-lookup is blocked on purpose; wait for its verdict.
    await screen.findByText("사용할 수 있는 이메일입니다.", {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "회원가입" }));

    await expectMainWithJoinedTeam(container);
    expect(joinPosts()).toHaveLength(1);
    expect(joinBodies).toEqual([{ join_code: CODE }]);
    expect(requested.filter((entry) => entry.endsWith("/auth/login"))).toHaveLength(0);
  });
});

describe("W08 의 기존 합류 경로", () => {
  // AC-14 — unchanged: the account page joins in place and stays there.
  it("AC-14 팀 없는 계정이 메인 → 마이페이지에서 코드로 합류하면 /account 에 머물며 합류 문구를 보여야 한다", async () => {
    signIn();
    fakeServer();

    renderAt("/");

    const main = await screen.findByRole("main");
    await within(main).findByText("아직 속한 팀이 없습니다.", {}, { timeout: 2000 });
    fireEvent.click(within(main).getByRole("link", { name: "마이페이지" }));
    await waitFor(() => expect(currentLocation()).toBe("/account"));

    setField("초대 코드로 합류", CODE);
    fireEvent.click(screen.getByRole("button", { name: "합류" }));

    expect(
      await screen.findByText(
        `"${JOINED_TEAM.name}"에 팀원으로 합류했습니다.`,
        {},
        { timeout: 2000 }
      )
    ).toBeTruthy();
    expect(joinPosts()).toHaveLength(1);
    expect(joinBodies).toEqual([{ join_code: CODE }]);
    expect(currentLocation()).toBe("/account");
  });
});
