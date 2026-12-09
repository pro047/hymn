/**
 * @vitest-environment jsdom
 *
 * W09, the first-use card on a leader's conti. It is drawn from the server's
 * data alone — the team's used rows — so it leaves nothing behind in storage
 * and disappears the first time a song is put in a conti.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import FirstUseGuide from "./first-use-guide";

const scoreOf = (id, weekOf) => ({
  id,
  song_id: `song-${id}`,
  church_id: "c1",
  title: `곡 ${id}`,
  week_of: weekOf,
  file_uri: `scores/${id}.png`,
  file_url: `https://files.example.com/${id}.png`,
  download_url: `https://s3.example.com/${id}.png?sig=1`,
  created_at: "2026-10-01T00:00:00Z",
});

const reply = (status, body) =>
  Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => body });

/** Answers GET /teams/t1/scores with `answer`; anything else is a 404 the card must not ask for. */
function fakeServer(answer) {
  const fetchMock = vi.fn((input) => {
    const path = new URL(String(input), "http://test").pathname;
    if (/\/teams\/t1\/scores$/.test(path)) return answer();
    return reply(404, { detail: "Not Found" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const calledPaths = (fetchMock) =>
  fetchMock.mock.calls.map(([url]) => new URL(String(url), "http://test").pathname);

const renderGuide = () =>
  render(
    <MemoryRouter>
      <FirstUseGuide teamId="t1" />
    </MemoryRouter>
  );

// Lets the request and its state update land before asserting an absence.
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

const storageKeys = () => ({
  local: Object.keys(localStorage).sort(),
  session: Object.keys(sessionStorage).sort(),
});

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "token");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe("첫 사용 안내 카드", () => {
  // AC-15
  it("AC-15 그 팀 사용 행이 0개면 제목과 보관함 링크를 보여줘야 한다", async () => {
    const fetchMock = fakeServer(() => reply(200, []));

    renderGuide();

    expect(await screen.findByRole("heading", { name: "첫 콘티 만들기" })).toBeTruthy();
    const link = screen.getByRole("link", { name: "보관함에서 첫 곡 올리기" });
    expect(link.getAttribute("href")).toBe("/teams/t1/library");
    expect(calledPaths(fetchMock).filter((path) => path.endsWith("/teams/t1/scores"))).toHaveLength(
      1
    );
  });

  // AC-16
  it.each([
    ["이번 주 행 1개", [scoreOf("s1", "2026-12-13")]],
    ["지난 주차 행 1개", [scoreOf("s0", "2020-01-05")]],
    ["여러 주차 행", [scoreOf("s1", "2026-12-13"), scoreOf("s2", "2026-12-20")]],
  ])("AC-16 사용 행이 있으면(%s) 카드가 없어야 한다", async (_name, rows) => {
    const fetchMock = fakeServer(() => reply(200, rows));

    renderGuide();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await settle();

    expect(screen.queryByRole("heading", { name: "첫 콘티 만들기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "보관함에서 첫 곡 올리기" })).toBeNull();
  });

  // AC-16
  it.each([
    ["500", () => reply(500, { detail: "서버 오류" })],
    ["네트워크 실패", () => Promise.reject(new TypeError("Failed to fetch"))],
  ])("AC-16 요청이 %s 이면 카드가 없어야 한다", async (_name, answer) => {
    const fetchMock = fakeServer(answer);

    renderGuide();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await settle();

    expect(screen.queryByRole("heading", { name: "첫 콘티 만들기" })).toBeNull();
    expect(screen.queryByRole("link", { name: "보관함에서 첫 곡 올리기" })).toBeNull();
  });

  // AC-16 — the answer has not come yet: the card must not flash and then vanish.
  it("AC-16 응답을 받기 전에는 카드가 없어야 한다", async () => {
    let answer;
    fakeServer(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );

    renderGuide();
    await settle();

    expect(screen.queryByRole("heading", { name: "첫 콘티 만들기" })).toBeNull();
    await act(async () => {
      answer({ ok: true, status: 200, json: async () => [] });
    });
    expect(await screen.findByRole("heading", { name: "첫 콘티 만들기" })).toBeTruthy();
  });

  // AC-18
  it("AC-18 카드를 그려도 localStorage · sessionStorage 키가 바뀌지 않아야 한다", async () => {
    fakeServer(() => reply(200, []));
    const before = storageKeys();

    renderGuide();
    await screen.findByRole("heading", { name: "첫 콘티 만들기" });
    await settle();
    cleanup();

    expect(storageKeys()).toEqual(before);
    expect(before.local).toEqual(["hymn_access_token"]);
  });

  // AC-15 — the link names stay off the words App.test.jsx finds by exact name.
  it("AC-15 카드의 링크·버튼 이름에 보관함·콘티·팀 관리 단독 이름이 없어야 한다", async () => {
    fakeServer(() => reply(200, []));

    renderGuide();
    await screen.findByRole("heading", { name: "첫 콘티 만들기" });

    for (const name of ["보관함", "콘티", "팀 관리", "콘티 편집"]) {
      expect(screen.queryByRole("link", { name })).toBeNull();
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.queryAllByRole("button", { name: /위로|아래로|편집|PDF 내려받기/ })).toHaveLength(
      0
    );
  });
});
