import { afterEach, describe, expect, it, vi } from "vitest";

import { searchChurches } from "./church-search";
import { apiFetch } from "./client";
import { API_PATHS } from "./paths";

// apiFetch owns the token and the refresh; what is pinned here is the address
// and how every answer that is not a usable list collapses to "unavailable".
vi.mock("./client", () => ({ apiFetch: vi.fn() }));

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

function replyWith(status: number, body: unknown) {
  vi.mocked(apiFetch).mockResolvedValue(jsonResponse(status, body));
}

afterEach(() => {
  vi.mocked(apiFetch).mockReset();
});

describe("searchChurches", () => {
  // AC-35
  it("AC-35 churchSearch 주소를 부르고 결과를 camelCase 로 바꿔 순서대로 돌려줘야 한다", async () => {
    replyWith(200, {
      available: true,
      results: [
        {
          place_id: "23965497",
          place_url: "http://place.map.kakao.com/23965497",
          name: "사랑의교회",
          address: "서울 서초구 반포대로 121",
        },
        {
          place_id: "11",
          place_url: "http://place.map.kakao.com/11",
          name: "사랑교회",
          address: "",
        },
      ],
    });

    const outcome = await searchChurches("사랑 교회");

    expect(outcome).toEqual({
      available: true,
      results: [
        {
          placeId: "23965497",
          placeUrl: "http://place.map.kakao.com/23965497",
          name: "사랑의교회",
          address: "서울 서초구 반포대로 121",
        },
        { placeId: "11", placeUrl: "http://place.map.kakao.com/11", name: "사랑교회", address: "" },
      ],
    });
    const calls = vi.mocked(apiFetch).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(API_PATHS.churchSearch("사랑 교회"));
  });

  // AC-35
  it("AC-35 빈 결과는 available:true 와 빈 목록이어야 한다", async () => {
    replyWith(200, { available: true, results: [] });

    expect(await searchChurches("없는교회")).toEqual({ available: true, results: [] });
  });

  // AC-35
  it("AC-35 서버가 available:false 를 주면 available:false 여야 한다", async () => {
    replyWith(200, { available: false, results: [] });

    expect(await searchChurches("사랑")).toEqual({ available: false });
  });

  // AC-35
  it("AC-35 500 이면 available:false 여야 한다", async () => {
    replyWith(500, { detail: "서버 오류" });

    expect(await searchChurches("사랑")).toEqual({ available: false });
  });

  // AC-35
  it("AC-35 요청이 예외를 던지면 available:false 여야 한다", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new TypeError("Failed to fetch"));

    expect(await searchChurches("사랑")).toEqual({ available: false });
  });

  // AC-35
  it.each([
    ["본문이 null", null],
    ["results 가 목록이 아님", { available: true, results: "x" }],
    ["available 이 없음", { results: [] }],
  ])("AC-35 모양이 이상하면(%s) available:false 여야 한다", async (_label, body) => {
    replyWith(200, body);

    expect(await searchChurches("사랑")).toEqual({ available: false });
  });
});
