/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NICKNAME_READ_FAILED, readNickname, saveNickname } from "./nickname";
import { API_PATHS } from "./paths";

// fetch is the only fake: apiFetch is the real one.

const NETWORK_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";
const SAVE_FALLBACK = "닉네임을 저장하지 못했습니다.";
const TAKEN_MESSAGE = "이미 사용 중인 닉네임입니다.";
const RULE_MESSAGE = "닉네임은 2~12자의 한글·영문·숫자·밑줄(_)만 쓸 수 있습니다.";

// The 409 body PUT /auth/nickname sends (backend routes/auth.py _nickname_taken).
const TAKEN_BODY = {
  detail: [{ type: "nickname_taken", loc: ["body", "nickname"], msg: TAKEN_MESSAGE }],
};
// The 422 body pydantic sends for a nickname against the rule.
const RULE_BODY = {
  detail: [{ type: "value_error", loc: ["body", "nickname"], msg: `Value error, ${RULE_MESSAGE}` }],
};

function respond(status: number, body?: unknown) {
  const fetchMock = vi.fn<typeof fetch>(() =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: async () => {
        if (body === undefined) throw new SyntaxError("Unexpected end of JSON input");
        return body;
      },
    } as Response)
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "access");
  localStorage.setItem("hymn_refresh_token", "refresh");
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("readNickname", () => {
  // AC-9
  it("AC-9 GET 으로 authNickname 을 한 번만 불러야 한다", async () => {
    const fetchMock = respond(200, { nickname: null });

    await readNickname();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.authNickname);
    expect(String(url)).not.toContain("/auth/me");
    expect((init?.method ?? "GET").toUpperCase()).toBe("GET");
    expect(init?.body ?? null).toBeNull();
  });

  // AC-9
  it("AC-9 200 {nickname:null} 이면 ok:true 이고 nickname 이 null 이어야 한다", async () => {
    respond(200, { nickname: null });

    const outcome = await readNickname();

    expect(outcome).toEqual({ ok: true, nickname: null });
  });

  // AC-9
  it("AC-9 200 {nickname:'찬양'} 이면 ok:true 이고 그 값이어야 한다", async () => {
    respond(200, { nickname: "찬양" });

    const outcome = await readNickname();

    expect(outcome).toEqual({ ok: true, nickname: "찬양" });
  });

  // AC-10
  it("AC-10 본문 없는 500 이면 ok:false 이고 formError 가 NICKNAME_READ_FAILED 여야 한다", async () => {
    respond(500);

    const outcome = await readNickname();

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : outcome.error.formError).toBe(NICKNAME_READ_FAILED);
  });

  // AC-10
  it("AC-10 200 이어도 본문이 [] 이면 ok:false 이고 formError 가 NICKNAME_READ_FAILED 여야 한다", async () => {
    respond(200, []);

    const outcome = await readNickname();

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : outcome.error.formError).toBe(NICKNAME_READ_FAILED);
  });

  // AC-10 — the shape check covers a wrong-typed nickname and a missing key alike.
  it.each([
    ["숫자 nickname", { nickname: 3 }],
    ["nickname 키 없음", {}],
    ["null 본문", null],
  ])("AC-10 200 이어도 본문이 %s 이면 ok:false 여야 한다", async (_label, body) => {
    respond(200, body);

    const outcome = await readNickname();

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : outcome.error.formError).toBe(NICKNAME_READ_FAILED);
  });

  // AC-10
  it("AC-10 네트워크 예외면 ok:false 이고 네트워크 문구여야 한다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch")))
    );

    const outcome = await readNickname();

    expect(outcome).toEqual({
      ok: false,
      error: { status: 0, formError: NETWORK_MESSAGE, fieldErrors: {} },
    });
  });

  it("NICKNAME_READ_FAILED 문구는 '닉네임을 불러오지 못했습니다.' 여야 한다", () => {
    expect(NICKNAME_READ_FAILED).toBe("닉네임을 불러오지 못했습니다.");
  });
});

describe("saveNickname", () => {
  // AC-11
  it("AC-11 PUT 으로 authNickname 에 정확히 {nickname} 을 JSON 으로 보내야 한다", async () => {
    const fetchMock = respond(200, { nickname: "찬양" });

    await saveNickname({ nickname: "찬양" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe(API_PATHS.authNickname);
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ nickname: "찬양" });
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
  });

  // AC-11 — the value returned is the server's, not the one sent.
  it("AC-11 200 이면 ok:true 이고 서버가 돌려준 값이어야 한다", async () => {
    respond(200, { nickname: "서버값" });

    const outcome = await saveNickname({ nickname: "찬양" });

    expect(outcome).toEqual({ ok: true, nickname: "서버값" });
  });

  // AC-11
  it("AC-11 409 nickname_taken 이면 fieldErrors.nickname 이 서버 문구여야 한다", async () => {
    respond(409, TAKEN_BODY);

    const outcome = await saveNickname({ nickname: "찬양" });

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : outcome.error.status).toBe(409);
    expect(outcome.ok ? null : outcome.error.fieldErrors.nickname).toBe(TAKEN_MESSAGE);
  });

  // AC-11 — a 422 for the rule lands under the field too, without pydantic's prefix.
  it("AC-11 422 규칙 위반이면 fieldErrors.nickname 이 접두사 없는 규칙 문구여야 한다", async () => {
    respond(422, RULE_BODY);

    const outcome = await saveNickname({ nickname: "찬양" });

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : outcome.error.fieldErrors.nickname).toBe(RULE_MESSAGE);
  });

  // AC-11
  it("AC-11 본문 없는 500 이면 ok:false 이고 저장 실패 기본 문구여야 한다", async () => {
    respond(500);

    const outcome = await saveNickname({ nickname: "찬양" });

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : outcome.error.formError).toBe(SAVE_FALLBACK);
  });

  // AC-11 — a 200 whose body is not {nickname: string} is not a success.
  it.each([
    ["[]", []],
    ["nickname null", { nickname: null }],
  ])("AC-11 200 이어도 본문이 %s 이면 ok:false 여야 한다", async (_label, body) => {
    respond(200, body);

    const outcome = await saveNickname({ nickname: "찬양" });

    expect(outcome.ok).toBe(false);
  });

  // AC-11 — the design pins the network wording for the read only; the save
  // must still answer an outcome rather than throw.
  it("AC-11 네트워크 예외면 throw 하지 않고 ok:false 여야 한다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError("Failed to fetch")))
    );

    const outcome = await saveNickname({ nickname: "찬양" });

    expect(outcome.ok).toBe(false);
  });
});
