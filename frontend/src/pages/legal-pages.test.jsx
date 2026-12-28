/**
 * @vitest-environment jsdom
 *
 * W21 terms, W22 privacy and the footer that links them from every screen.
 * Only fetch is fake; App and its routes are the real ones.
 *
 * The privacy page's list of collected fields is held against the body the
 * real signup form sends, so a field added to the form without the policy
 * saying so fails here.
 *
 * Also reads the new screens' sources for the colour/size classes the design
 * tokens replaced — the one styling rule a test can hold without layout.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";

import App from "../App";
import { upcomingSundayOf } from "../lib/dates";
import { LEGAL_PATHS, PRIVACY_COLLECTED_FIELDS } from "../lib/legal";

const W = upcomingSundayOf();

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

let signupBodies;

function fakeServer() {
  signupBodies = [];
  const fetchMock = vi.fn((input, init) => {
    const url = new URL(String(input), "http://test.local");
    const method = init?.method ?? "GET";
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
    if (method === "GET" && /\/teams$/.test(url.pathname)) {
      return reply(200, [
        {
          id: "t1",
          name: "청년부 찬양팀",
          church_id: "c1",
          church_name: "작은샘골사랑의교회",
          role: "leader",
        },
      ]);
    }
    if (/\/weeks\/[^/]+\/conti$/.test(url.pathname)) {
      return reply(200, { week_of: W, slot_ratio: 0.75, pages: [] });
    }
    return reply(200, []);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <LocationProbe />
    </MemoryRouter>
  );

const currentLocation = () => screen.getByTestId("location").textContent;

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

const setField = (label, value) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("약관 · 처리방침 화면", () => {
  // AC-19
  it("AC-19 경로 상수는 /terms · /privacy 여야 한다", () => {
    expect(LEGAL_PATHS).toEqual({ terms: "/terms", privacy: "/privacy" });
  });

  // AC-19
  it.each([
    ["/terms", "이용약관"],
    ["/privacy", "개인정보 처리방침"],
  ])(
    "AC-19 로그아웃 상태로 %s 를 열면 로그인으로 보내지 않고 제목 %s 를 보여야 한다",
    async (path, title) => {
      const fetchMock = fakeServer();

      renderAt(path);

      expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy();
      await settle();
      expect(currentLocation()).toBe(path);
      expect(screen.queryByRole("button", { name: "로그인" })).toBeNull();
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  // AC-19 — signed in, they are the same pages: no bounce to the main page.
  it.each(["/terms", "/privacy"])(
    "AC-19 로그인 상태로 %s 를 열어도 그 화면에 머물러야 한다",
    async (path) => {
      localStorage.setItem("hymn_access_token", "token");
      fakeServer();

      renderAt(path);

      expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
      await settle();
      expect(currentLocation()).toBe(path);
    }
  );
});

describe("처리방침의 수집 항목", () => {
  // AC-20 — the list itself, value by value.
  it("AC-20 수집 항목은 이름·이메일·비밀번호·닉네임 네 개여야 한다", () => {
    expect(PRIVACY_COLLECTED_FIELDS).toEqual([
      { key: "name", label: "이름" },
      { key: "email", label: "이메일" },
      { key: "password", label: "비밀번호" },
      { key: "nickname", label: "닉네임" },
    ]);
  });

  // AC-20
  it("AC-20 처리방침 화면에 수집 항목 라벨 네 개가 모두 보여야 한다", async () => {
    fakeServer();

    renderAt("/privacy");
    await screen.findByRole("heading", { level: 1, name: "개인정보 처리방침" });

    for (const { label } of PRIVACY_COLLECTED_FIELDS) {
      expect(screen.getAllByText(label, { exact: false }).length).toBeGreaterThan(0);
    }
  });

  // AC-20 — against what the real form sends, not against a copy of it.
  it("AC-20 가입 폼을 실제로 제출한 본문의 키에서 agreed_terms 를 뺀 것이 수집 항목 key 와 같아야 한다", async () => {
    fakeServer();

    renderAt("/signup");
    setField("이름", "홍길동");
    setField("이메일", "new@example.com");
    setField("비밀번호", "Password1");
    setField("비밀번호 확인", "Password1");
    setField("닉네임", "hong_1");
    fireEvent.click(screen.getByRole("checkbox"));
    await screen.findByText("사용할 수 있는 이메일입니다.", {}, { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "회원가입" }));

    await vi.waitFor(() => expect(signupBodies).toHaveLength(1), { timeout: 2000 });
    const sent = Object.keys(signupBodies[0]);
    expect(sent).toContain("agreed_terms");
    expect(sent.filter((key) => key !== "agreed_terms").sort()).toEqual(
      PRIVACY_COLLECTED_FIELDS.map(({ key }) => key).sort()
    );
  });
});

// The wording approved for M5 withdraw (DESIGN [결정] 1 — "예").
const PRIVACY_RETENTION = [
  "계정을 삭제할 때까지 보관합니다.",
  "마이페이지에서 탈퇴하면 계정 정보는 지체 없이 지우며, 장애 복구용 데이터베이스 백업에는 삭제 후 최대 7일 동안 남았다가 자동으로 지워집니다.",
  "다만 올린 악보 이미지 파일은 탈퇴로 바로 지워지지 않고, 별도 정리 작업 전까지 파일 저장소에 남습니다.",
];
const PRIVACY_DELETION = "로그인한 뒤 마이페이지의 [탈퇴] 버튼으로 직접 계정을 삭제할 수 있습니다.";
const TERMS_DELETION = [
  "마이페이지의 [탈퇴] 버튼으로 언제든 계정을 삭제할 수 있습니다.",
  "혼자 속한 팀은 그 팀의 곡·악보·콘티와 함께 지워지고, 팀원이 있는 팀의 유일한 인도자는 인도자를 넘긴 뒤 탈퇴할 수 있습니다.",
  "올린 악보 이미지 파일은 별도 정리 작업 전까지 파일 저장소에 남습니다.",
];

const squash = (text) => (text ?? "").replace(/\s+/g, " ").trim();

/** The text of the <section> a level-2 heading opens, whitespace collapsed. */
const sectionText = (heading) =>
  squash(screen.getByRole("heading", { level: 2, name: heading }).closest("section")?.textContent);

describe("처리방침 · 약관의 탈퇴 안내", () => {
  // AC-30
  it.each([
    ["/privacy", "개인정보 처리방침"],
    ["/terms", "이용약관"],
  ])("AC-30 %s 에 '미정' 이 0건이고 '마이페이지' 와 '탈퇴' 가 있어야 한다", async (path, title) => {
    fakeServer();

    renderAt(path);
    await screen.findByRole("heading", { level: 1, name: title });

    const text = squash(document.body.textContent);
    expect(text).not.toContain("미정");
    expect(text).toContain("마이페이지");
    expect(text).toContain("탈퇴");
  });

  // AC-30
  it("AC-30 처리방침 3절은 탈퇴 경로와 악보 파일 잔존을 밝혀야 한다", async () => {
    fakeServer();

    renderAt("/privacy");
    await screen.findByRole("heading", { level: 1, name: "개인정보 처리방침" });

    const text = sectionText("3. 보유 기간");
    for (const sentence of PRIVACY_RETENTION) {
      expect(text).toContain(sentence);
    }
    // The old wording promised deletion "on request" through a channel that
    // did not exist; it must not survive next to the new one.
    expect(text).not.toContain("삭제 요청을 받으면");
  });

  it("처리방침 2절은 게시판에 올리면 닉네임이 다른 교회에도 보인다고 밝혀야 한다", async () => {
    fakeServer();

    renderAt("/privacy");
    await screen.findByRole("heading", { level: 1, name: "개인정보 처리방침" });

    expect(sectionText("2. 이용 목적")).toContain(
      "콘티를 게시판에 올리면 닉네임이 다른 교회 사용자에게도 보입니다."
    );
  });

  // AC-30
  it("AC-30 처리방침 4절은 마이페이지 [탈퇴] 버튼을 안내해야 한다", async () => {
    fakeServer();

    renderAt("/privacy");
    await screen.findByRole("heading", { level: 1, name: "개인정보 처리방침" });

    expect(sectionText("4. 삭제 요청 창구")).toContain(PRIVACY_DELETION);
  });

  // AC-30
  it("AC-30 약관 4절은 탈퇴 방법과 팀·파일에 생기는 일을 밝혀야 한다", async () => {
    fakeServer();

    renderAt("/terms");
    await screen.findByRole("heading", { level: 1, name: "이용약관" });

    const text = sectionText("4. 이용 중단과 계정 삭제");
    for (const sentence of TERMS_DELETION) {
      expect(text).toContain(sentence);
    }
  });
});

const expectFooterLinks = () => {
  const footer = screen.getByRole("contentinfo");
  const terms = within(footer).getByRole("link", { name: "이용약관" });
  const privacy = within(footer).getByRole("link", { name: "개인정보 처리방침" });
  expect(terms.getAttribute("href")).toBe("/terms");
  expect(privacy.getAttribute("href")).toBe("/privacy");
  return { terms, privacy };
};

describe("모든 화면의 푸터", () => {
  // AC-21
  it.each(["/login", "/signup", "/join/abcd2345", "/terms", "/privacy", "/아무거나"])(
    "AC-21 로그아웃 상태 %s 에 이용약관·개인정보 처리방침 링크가 있는 푸터가 있어야 한다",
    async (path) => {
      fakeServer();

      renderAt(path);
      await settle();

      expectFooterLinks();
      expect(screen.getAllByRole("contentinfo")).toHaveLength(1);
    }
  );

  // AC-21
  it.each(["/", `/teams/t1/conti/${W}`, "/account"])(
    "AC-21 로그인 상태 %s 에 이용약관·개인정보 처리방침 링크가 있는 푸터가 있어야 한다",
    async (path) => {
      localStorage.setItem("hymn_access_token", "token");
      fakeServer();

      renderAt(path);
      await settle();

      expect(currentLocation()).toBe(path);
      expectFooterLinks();
      expect(screen.getAllByRole("contentinfo")).toHaveLength(1);
    }
  );

  // AC-23
  it("AC-23 푸터 링크는 새 탭(target=_blank)으로 열리고 rel 에 noopener 가 있어야 한다", async () => {
    fakeServer();

    renderAt("/login");

    const { terms, privacy } = expectFooterLinks();
    for (const link of [terms, privacy]) {
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel") ?? "").toContain("noopener");
    }
  });
});

// Raw palette and pixel-size classes the design tokens replaced (same rule as
// signup-flow.test.jsx's AC-36).
const RAW_STYLE = /stone-|text-\[[0-9]|bg-white|text-white|red-[0-9]/;

const STYLED_SOURCES = [
  "../lib/invite.ts",
  "../lib/legal.ts",
  "./join-page.tsx",
  "./terms-page.tsx",
  "./privacy-page.tsx",
  "../components/site-footer.tsx",
  "../components/invite-link-copy.tsx",
  "../features/team/hooks/use-team-usage-count.js",
  "../features/team/components/first-use-guide.jsx",
  "./login-page.tsx",
  // AC-31
  "../features/account/withdraw-section.tsx",
  "../lib/withdraw.ts",
];

describe("새 화면의 토큰 규칙", () => {
  // AC-24
  it.each(STYLED_SOURCES)("AC-24 %s 에 토큰 밖 색·크기 클래스가 0건이어야 한다", (relative) => {
    const source = readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8");

    const hits = source
      .split("\n")
      .flatMap((line, index) => (RAW_STYLE.test(line) ? [`${index + 1}: ${line.trim()}`] : []));

    expect(hits).toEqual([]);
  });
});
