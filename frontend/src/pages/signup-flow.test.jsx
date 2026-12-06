/**
 * @vitest-environment jsdom
 *
 * Flow B end to end in the browser half: signup (W05) → the empty main page
 * (W08) → create a team (W06 → W07) → that team's conti. Only fetch is fake;
 * App, its routes, the pages and the API wrappers are the real ones.
 *
 * Also reads the new and changed screens' sources for the colour/size classes
 * the design tokens replaced (AC-36) — jsdom has no layout, so this is the one
 * styling rule a test can hold.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import App from "../App";
import { upcomingSundayOf } from "../lib/dates";

const W = upcomingSundayOf();

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

let teams;
let requested;
let signupBodies;
let createBodies;

function fakeServer() {
  teams = [];
  requested = [];
  signupBodies = [];
  createBodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input, init) => {
      const url = new URL(String(input), "http://test.local");
      const method = init?.method ?? "GET";
      requested.push(`${method} ${url.pathname}`);
      if (url.pathname.endsWith("/auth/check-email")) return reply(200, { available: true });
      if (method === "POST" && url.pathname.endsWith("/auth/signup")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        signupBodies.push(body);
        return reply(201, {
          tokens: {
            access_token: "access-new",
            refresh_token: "refresh-new",
            token_type: "bearer",
            expires_in: 3600,
          },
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
      if (url.pathname.endsWith("/churches/search")) {
        return reply(200, { available: true, results: [] });
      }
      if (method === "POST" && url.pathname.endsWith("/teams")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        createBodies.push(body);
        const created = {
          id: "t-new",
          name: body.team_name,
          church_id: "c-new",
          church_name: body.church_name,
          role: "leader",
        };
        teams = [...teams, created];
        return reply(201, created);
      }
      if (method === "GET" && url.pathname.endsWith("/teams")) return reply(200, teams);
      if (/\/weeks\/[^/]+\/conti$/.test(url.pathname)) {
        return reply(200, { week_of: W, slot_ratio: 0.75, pages: [] });
      }
      return reply(200, []);
    })
  );
}

const setField = (label, value) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  localStorage.clear();
  fakeServer();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("흐름 B — 가입부터 첫 콘티까지", () => {
  // AC-34
  it("AC-34 가입 → 빈 메인 → 팀 만들기(직접 입력) → 팀 콘티 화면까지 가야 한다", async () => {
    render(
      <MemoryRouter initialEntries={["/signup"]}>
        <App />
      </MemoryRouter>
    );

    // W05
    setField("이름", "홍길동");
    setField("이메일", "new@example.com");
    setField("비밀번호", "Password1");
    setField("비밀번호 확인", "Password1");
    setField("닉네임", "hong_1");
    fireEvent.click(screen.getByRole("checkbox"));
    // Submitting mid email-lookup is blocked on purpose; wait for its verdict.
    await screen.findByText("사용할 수 있는 이메일입니다.", {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "회원가입" }));

    // W08
    const create = await screen.findByRole("link", { name: /팀 만들기/ }, { timeout: 2000 });
    expect(signupBodies).toEqual([
      {
        name: "홍길동",
        email: "new@example.com",
        password: "Password1",
        nickname: "hong_1",
        agreed_terms: true,
      },
    ]);
    expect(requested.filter((entry) => entry.includes("/auth/check-church"))).toHaveLength(0);
    fireEvent.click(create);

    // W06 — typed by hand
    fireEvent.click(await screen.findByRole("button", { name: /목록에 없어요/ }));
    setField("교회 이름", "한빛교회");
    setField("교회 주소", "서울 강남구");
    fireEvent.click(screen.getByRole("button", { name: /다음|계속/ }));

    // W07
    const churchName = await screen.findByLabelText("교회 이름");
    expect(churchName.value).toBe("한빛교회");
    setField("팀 이름", "찬양팀");
    fireEvent.click(screen.getByRole("button", { name: "팀 만들기" }));

    // The team's conti, asked with the signup's own token — no second login.
    await waitFor(
      () =>
        expect(
          requested.some(
            (entry) =>
              entry.startsWith("GET ") &&
              entry.endsWith(`/teams/t-new/weeks/${encodeURIComponent(W)}/conti`)
          )
        ).toBe(true),
      { timeout: 2000 }
    );
    expect(createBodies).toEqual([
      {
        church: { kind: "manual", address: "서울 강남구" },
        church_name: "한빛교회",
        team_name: "찬양팀",
      },
    ]);
    expect(requested.filter((entry) => entry.endsWith("/auth/login"))).toHaveLength(0);
  });
});

// Raw palette and pixel-size classes the design tokens replaced.
const RAW_STYLE = /stone-|text-\[[0-9]|bg-white|text-white|red-[0-9]/;

const STYLED_SOURCES = [
  "./create-team-page.tsx",
  "../lib/create-team.ts",
  "../api/church-search.ts",
  "./signup-page.tsx",
  "./main-page.jsx",
  "../features/team/components/my-teams-section.tsx",
];

describe("새 화면의 토큰 규칙", () => {
  // AC-36
  it.each(STYLED_SOURCES)("AC-36 %s 에 토큰 밖 색·크기 클래스가 0건이어야 한다", (relative) => {
    const source = readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

    const hits = source
      .split("\n")
      .flatMap((line, index) => (RAW_STYLE.test(line) ? [`${index + 1}: ${line.trim()}`] : []));

    expect(hits).toEqual([]);
  });
});
