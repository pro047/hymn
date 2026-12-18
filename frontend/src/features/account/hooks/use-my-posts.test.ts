/**
 * @vitest-environment jsdom
 *
 * useMyPosts asks for the caller's posts once per mount — StrictMode's
 * development double effect included — and drops a removed post locally.
 * fetch is the only fake; apiFetch is the real one.
 */
import { StrictMode, createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import { useMyPosts } from "./use-my-posts";

const row = (id: string, worshipDate: string) => ({
  id,
  title: `글 ${id}`,
  worship_date: worshipDate,
  season: null,
  author_nickname: "찬양",
  song_count: 3,
  first_song_titles: ["a", "b", "c"],
  is_mine: true,
  created_at: "2026-12-01T09:00:00Z",
});

const MINE = {
  posts: [row("p1", "2026-12-20"), row("p2", "2026-11-01"), row("p3", "2026-04-05")],
};

let fetchMock: Mock<typeof fetch>;

function mockMine(status = 200, body: unknown = MINE) {
  fetchMock = vi.fn<typeof fetch>((input) => {
    const url = new URL(String(input), "http://test.local");
    if (!url.pathname.endsWith("/conti-posts/mine")) {
      throw new Error(`unexpected request to ${url.pathname}`);
    }
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    } as Response);
  });
  vi.stubGlobal("fetch", fetchMock);
}

const mineCalls = () =>
  fetchMock.mock.calls.filter(([input]) => String(input).endsWith("/conti-posts/mine"));

const strict = ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children);

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "access");
  localStorage.setItem("hymn_refresh_token", "refresh");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("useMyPosts", () => {
  // AC-124 (가)
  it("AC-124 렌더하면 GET 을 1건 보내고 응답 뒤 ready 여야 한다", async () => {
    mockMine();

    const { result } = renderHook(() => useMyPosts());

    expect(result.current.state).toEqual({ status: "loading" });
    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(mineCalls()).toHaveLength(1);
    const state = result.current.state;
    expect(state.status === "ready" && state.posts.map((post) => post.id)).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
  });

  // AC-124 (가)
  it("AC-124 drop(id) 하면 그 글만 빠지고 순서가 유지되어야 한다", async () => {
    mockMine();
    const { result } = renderHook(() => useMyPosts());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    act(() => result.current.drop("p2"));

    const state = result.current.state;
    expect(state.status === "ready" && state.posts.map((post) => post.id)).toEqual(["p1", "p3"]);
  });

  // AC-124 (가)
  it("AC-124 재렌더하거나 drop 해도 추가 요청이 0건이어야 한다", async () => {
    mockMine();
    const { result, rerender } = renderHook(() => useMyPosts());
    await waitFor(() => expect(result.current.state.status).toBe("ready"));

    rerender();
    act(() => result.current.drop("p1"));
    rerender();

    expect(mineCalls()).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // AC-124 (나)
  it("AC-124 StrictMode 로 감싸 렌더해도 GET 이 정확히 1건이고 글 수가 응답과 같아야 한다", async () => {
    mockMine();

    const { result } = renderHook(() => useMyPosts(), { wrapper: strict });

    await waitFor(() => expect(result.current.state.status).toBe("ready"));
    expect(mineCalls()).toHaveLength(1);
    const state = result.current.state;
    expect(state.status === "ready" && state.posts).toHaveLength(3);
  });

  // AC-124 — a failure is kept as failed, with the error the API returned.
  it("AC-124 500 이면 failed 와 그 오류여야 하고 drop 해도 그대로여야 한다", async () => {
    mockMine(500, { detail: "서버 오류가 났습니다." });
    const { result } = renderHook(() => useMyPosts());
    await waitFor(() => expect(result.current.state.status).toBe("failed"));

    act(() => result.current.drop("p1"));

    expect(result.current.state).toMatchObject({
      status: "failed",
      error: { status: 500, formError: "서버 오류가 났습니다." },
    });
    expect(mineCalls()).toHaveLength(1);
  });
});
