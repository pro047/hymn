/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { API_PATHS } from "./paths";
import { withdrawAccount } from "./withdraw";

// fetch is the only fake: apiFetch and endSession are the real ones, so what
// is pinned here includes the tokens actually leaving storage.

const NETWORK_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";
const FALLBACK_MESSAGE = "탈퇴하지 못했습니다.";

const BLOCKED_BODY = {
  detail: {
    message: "탈퇴하기 전에 정리해야 할 팀이 있습니다.",
    blocking_teams: [
      { id: "t1", name: "찬양팀", church_name: "○○교회", reason: "leader_handover_required" },
      { id: "t2", name: "청년팀", church_name: "", reason: "protected_team" },
    ],
  },
};

function respond(status: number, body?: unknown) {
  const fetchMock = vi.fn<typeof fetch>(() =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        // A real 204 has no body; the success path must not read one.
        if (status === 204 || body === undefined)
          throw new SyntaxError("Unexpected end of JSON input");
        return body;
      },
    } as Response)
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "old-access");
  localStorage.setItem("hymn_refresh_token", "old-refresh");
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("withdrawAccount", () => {
  // AC-22
  it("AC-22 POST 로 authWithdraw 에 정확히 {confirm:'탈퇴'} 를 보내야 한다", async () => {
    const fetchMock = respond(204);

    await withdrawAccount();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.authWithdraw);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe(JSON.stringify({ confirm: "탈퇴" }));
    expect(JSON.parse(String(init?.body))).toEqual({ confirm: "탈퇴" });
  });

  // AC-22
  it("AC-22 204 면 ok:true 이고 두 토큰이 지워져야 한다", async () => {
    respond(204);

    const outcome = await withdrawAccount();

    expect(outcome).toEqual({ ok: true });
    expect(localStorage.getItem("hymn_access_token")).toBeNull();
    expect(localStorage.getItem("hymn_refresh_token")).toBeNull();
  });

  // AC-22
  it("AC-22 409 거부 본문이면 blocked 와 팀 목록을 돌려주고 토큰은 남아야 한다", async () => {
    respond(409, BLOCKED_BODY);

    const outcome = await withdrawAccount();

    expect(outcome).toEqual({
      ok: false,
      kind: "blocked",
      teams: [
        { id: "t1", name: "찬양팀", churchName: "○○교회", reason: "leader_handover_required" },
        { id: "t2", name: "청년팀", churchName: "", reason: "protected_team" },
      ],
    });
    expect(localStorage.getItem("hymn_access_token")).toBe("old-access");
    expect(localStorage.getItem("hymn_refresh_token")).toBe("old-refresh");
  });

  // AC-22 — a 409 that is not the refusal shape is an ordinary error.
  it("AC-22 409 라도 detail 이 문자열이면 error 와 그 문구여야 한다", async () => {
    respond(409, { detail: "다른 충돌" });

    const outcome = await withdrawAccount();

    expect(outcome).toEqual({
      ok: false,
      kind: "error",
      error: { status: 409, formError: "다른 충돌", fieldErrors: {} },
    });
    expect(localStorage.getItem("hymn_access_token")).toBe("old-access");
  });

  // AC-22
  it("AC-22 500 이면 error 이고 토큰은 남아야 한다", async () => {
    respond(500, { detail: "서버 오류" });

    const outcome = await withdrawAccount();

    expect(outcome).toEqual({
      ok: false,
      kind: "error",
      error: { status: 500, formError: "서버 오류", fieldErrors: {} },
    });
    expect(localStorage.getItem("hymn_access_token")).toBe("old-access");
  });

  // AC-22
  it("AC-22 본문 없는 500 이면 기본 문구의 error 여야 한다", async () => {
    respond(500);

    const outcome = await withdrawAccount();

    expect(outcome.ok).toBe(false);
    expect(outcome).toMatchObject({
      kind: "error",
      error: { status: 500, formError: FALLBACK_MESSAGE },
    });
  });

  // AC-22
  it("AC-22 네트워크 예외면 네트워크 문구의 error 이고 토큰은 남아야 한다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch")))
    );

    const outcome = await withdrawAccount();

    expect(outcome).toEqual({
      ok: false,
      kind: "error",
      error: { status: 0, formError: NETWORK_MESSAGE, fieldErrors: {} },
    });
    expect(localStorage.getItem("hymn_access_token")).toBe("old-access");
  });
});
