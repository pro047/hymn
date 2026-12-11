import { afterEach, describe, expect, it, vi } from "vitest";

import { alertMessageOf } from "../lib/api-error";
import { apiFetch } from "./client";
import { API_PATHS } from "./paths";
import {
  createTeam,
  fetchMyTeams,
  fetchTeamJoinCode,
  fetchTeamMembers,
  handOverLeadership,
  joinTeam,
  joinTeamByInvite,
  rotateTeamJoinCode,
} from "./teams";

// apiFetch owns the token and the refresh; what is pinned here is which
// address each wrapper calls and how it reads the answer.
vi.mock("./client", () => ({ apiFetch: vi.fn() }));

const NETWORK_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";
const ROTATE_FAILED_MESSAGE = "초대 코드를 재발급하지 못했습니다.";
const ROTATE_UNREADABLE_MESSAGE =
  "코드는 재발급됐지만 화면에 표시하지 못했습니다. 새로고침해 주세요.";
const INVALID_JOIN_CODE = "초대 코드가 올바르지 않습니다. 교회 리더에게 확인해 주세요.";

const SERVER_TEAM = {
  id: "t1",
  name: "청년부 찬양팀",
  church_id: "c1",
  church_name: "작은샘골사랑의교회",
  role: "leader",
};
const CLIENT_TEAM = {
  id: "t1",
  name: "청년부 찬양팀",
  churchId: "c1",
  churchName: "작은샘골사랑의교회",
  role: "leader",
};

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

function lastCall() {
  const calls = vi.mocked(apiFetch).mock.calls;
  expect(calls).toHaveLength(1);
  const [url, init] = calls[0];
  return { url, method: init?.method ?? "GET", body: init?.body };
}

afterEach(() => {
  vi.mocked(apiFetch).mockReset();
});

// AC-424
describe("fetchMyTeams", () => {
  it("GET /teams 의 snake_case 응답을 camelCase 팀 목록으로 바꿔야 한다", async () => {
    replyWith(200, [SERVER_TEAM, { ...SERVER_TEAM, id: "t2", name: "2부", role: "member" }]);

    const outcome = await fetchMyTeams();

    expect(outcome).toEqual({
      ok: true,
      teams: [CLIENT_TEAM, { ...CLIENT_TEAM, id: "t2", name: "2부", role: "member" }],
    });
    expect(lastCall()).toEqual({ url: API_PATHS.teams, method: "GET", body: undefined });
  });

  it("응답이 2xx 가 아니면 ok:false 와 서버 문구를 돌려줘야 한다", async () => {
    replyWith(500, { detail: "서버 오류" });

    const outcome = await fetchMyTeams();

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe("서버 오류");
  });

  it("요청이 예외를 던지면 네트워크 문구로 ok:false 를 돌려줘야 한다", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new TypeError("Failed to fetch"));

    const outcome = await fetchMyTeams();

    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe(NETWORK_MESSAGE);
  });
});

// AC-424
describe("joinTeam", () => {
  it("초대 코드를 POST /teams/join 본문 join_code 로 보내고 201 이면 합류한 팀을 돌려줘야 한다", async () => {
    replyWith(201, { ...SERVER_TEAM, role: "member" });

    const outcome = await joinTeam("abcd2345");

    expect(outcome).toEqual({ ok: true, team: { ...CLIENT_TEAM, role: "member" } });
    const call = lastCall();
    expect(call.url).toBe(API_PATHS.teamsJoin);
    expect(call.method).toBe("POST");
    expect(JSON.parse(String(call.body))).toEqual({ join_code: "abcd2345" });
  });

  it("201 이 아닌 2xx(200) 이면 합류로 치지 않아야 한다", async () => {
    replyWith(200, SERVER_TEAM);

    const outcome = await joinTeam("abcd2345");

    expect(outcome.ok).toBe(false);
  });

  it.each([
    [403, INVALID_JOIN_CODE],
    [409, "이미 속한 팀입니다."],
    [429, "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요."],
  ])("%i 이면 서버 detail 이 alertMessageOf 로 나와야 한다", async (status, detail) => {
    replyWith(status, { detail });

    const outcome = await joinTeam("abcd2345");

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe(detail);
  });

  it("detail 이 없는 실패면 기본 문구를 보여야 한다", async () => {
    replyWith(500, null);

    const outcome = await joinTeam("abcd2345");

    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe("팀에 합류하지 못했습니다.");
  });

  it("요청이 예외를 던지면 네트워크 문구로 ok:false 를 돌려줘야 한다", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new TypeError("Failed to fetch"));

    const outcome = await joinTeam("abcd2345");

    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe(NETWORK_MESSAGE);
  });
});

// AC-424
describe("fetchTeamJoinCode", () => {
  it("그 팀의 join-code 주소를 GET 하고 코드를 돌려줘야 한다", async () => {
    replyWith(200, { code: "abcd2345" });

    const outcome = await fetchTeamJoinCode("t1");

    expect(outcome).toEqual({ ok: true, code: "abcd2345" });
    expect(lastCall()).toEqual({
      url: API_PATHS.teamJoinCode("t1"),
      method: "GET",
      body: undefined,
    });
  });

  it("403 이면 ok:false 와 서버 문구를 돌려줘야 한다", async () => {
    replyWith(403, { detail: "인도자만 할 수 있는 작업입니다." });

    const outcome = await fetchTeamJoinCode("t1");

    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe("인도자만 할 수 있는 작업입니다.");
  });
});

// AC-424
describe("rotateTeamJoinCode", () => {
  it("그 팀의 join-code 주소로 POST 하고 새 코드를 돌려줘야 한다", async () => {
    replyWith(200, { code: "wxyz6789" });

    const outcome = await rotateTeamJoinCode("t1");

    expect(outcome).toEqual({ ok: true, code: "wxyz6789" });
    const call = lastCall();
    expect(call.url).toBe(API_PATHS.teamJoinCode("t1"));
    expect(call.method).toBe("POST");
  });

  it("요청이 예외를 던지면 네트워크 문구를 돌려줘야 한다", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new TypeError("Failed to fetch"));

    const outcome = await rotateTeamJoinCode("t1");

    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe(NETWORK_MESSAGE);
  });

  it("거부되면 서버 detail 을, detail 이 없으면 재발급 실패 문구를 돌려줘야 한다", async () => {
    replyWith(403, { detail: "인도자만 할 수 있는 작업입니다." });
    const refused = await rotateTeamJoinCode("t1");
    replyWith(500, null);
    const failed = await rotateTeamJoinCode("t1");

    expect(refused.ok ? "" : alertMessageOf(refused.error)).toBe("인도자만 할 수 있는 작업입니다.");
    expect(failed.ok ? "" : alertMessageOf(failed.error)).toBe(ROTATE_FAILED_MESSAGE);
  });

  it("재발급은 됐는데 코드가 문자열이 아니면 새로고침 문구를 돌려줘야 한다", async () => {
    replyWith(200, { code: 12345 });

    const outcome = await rotateTeamJoinCode("t1");

    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe(ROTATE_UNREADABLE_MESSAGE);
  });
});

// AC-424
describe("fetchTeamMembers", () => {
  it("그 팀의 members 주소를 GET 하고 camelCase 로 바꿔 순서 그대로 돌려줘야 한다", async () => {
    replyWith(200, [
      { user_id: "u1", name: "이진성", role: "leader", joined_at: "2026-07-26T03:12:00" },
      { user_id: "u2", name: "김팀원", role: "member", joined_at: "2026-10-08T09:00:00" },
    ]);

    const outcome = await fetchTeamMembers("t1");

    expect(outcome).toEqual({
      ok: true,
      members: [
        { userId: "u1", name: "이진성", role: "leader", joinedAt: "2026-07-26T03:12:00" },
        { userId: "u2", name: "김팀원", role: "member", joinedAt: "2026-10-08T09:00:00" },
      ],
    });
    expect(lastCall()).toEqual({
      url: API_PATHS.teamMembers("t1"),
      method: "GET",
      body: undefined,
    });
  });

  it("404 이면 ok:false 와 서버 문구를 돌려줘야 한다", async () => {
    replyWith(404, { detail: "팀을 찾을 수 없습니다." });

    const outcome = await fetchTeamMembers("t1");

    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe("팀을 찾을 수 없습니다.");
  });
});

// AC-10 — the invite link's landing page needs four outcomes the plain
// joinTeam folds into one: 409 and 403 lead to different screens.
describe("joinTeamByInvite", () => {
  it("AC-10 201 이면 POST /teams/join 본문 join_code 로 보내고 joined 와 변환한 팀을 돌려줘야 한다", async () => {
    replyWith(201, { ...SERVER_TEAM, role: "member" });

    const outcome = await joinTeamByInvite("abcd2345");

    expect(outcome).toEqual({ kind: "joined", team: { ...CLIENT_TEAM, role: "member" } });
    const call = lastCall();
    expect(call.url).toBe(API_PATHS.teamsJoin);
    expect(call.method).toBe("POST");
    expect(JSON.parse(String(call.body))).toEqual({ join_code: "abcd2345" });
  });

  it("AC-10 409 본문에 team_id 문자열이 있으면 already 와 그 teamId 를 돌려줘야 한다", async () => {
    replyWith(409, { detail: "이미 속한 팀입니다.", team_id: "t9" });

    const outcome = await joinTeamByInvite("abcd2345");

    expect(outcome).toEqual({ kind: "already", teamId: "t9" });
  });

  it.each([
    ["team_id 없음", { detail: "이미 속한 팀입니다." }],
    ["team_id 가 숫자", { detail: "이미 속한 팀입니다.", team_id: 9 }],
    ["team_id 가 null", { detail: "이미 속한 팀입니다.", team_id: null }],
    ["본문 없음", null],
  ])("AC-10 409 에 %s 이면 already 와 teamId null 을 돌려줘야 한다", async (_name, body) => {
    replyWith(409, body);

    const outcome = await joinTeamByInvite("abcd2345");

    expect(outcome).toEqual({ kind: "already", teamId: null });
  });

  it("AC-10 403 이면 invalid 를 돌려줘야 한다", async () => {
    replyWith(403, { detail: INVALID_JOIN_CODE });

    const outcome = await joinTeamByInvite("abcd2345");

    expect(outcome).toEqual({ kind: "invalid" });
  });

  it("AC-10 429 면 failed 와 서버 문구를 돌려줘야 한다", async () => {
    const tooMany = "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
    replyWith(429, { detail: tooMany });

    const outcome = await joinTeamByInvite("abcd2345");

    expect(outcome.kind).toBe("failed");
    expect(outcome.kind === "failed" ? alertMessageOf(outcome.error) : "").toBe(tooMany);
  });

  it("AC-10 500 이면 failed 를 돌려줘야 한다", async () => {
    replyWith(500, { detail: "서버 오류" });

    const outcome = await joinTeamByInvite("abcd2345");

    expect(outcome.kind).toBe("failed");
    expect(outcome.kind === "failed" ? alertMessageOf(outcome.error) : "").toBe("서버 오류");
  });

  it("AC-10 요청이 예외를 던지면 failed 와 네트워크 문구를 돌려줘야 한다", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new TypeError("Failed to fetch"));

    const outcome = await joinTeamByInvite("abcd2345");

    expect(outcome.kind).toBe("failed");
    expect(outcome.kind === "failed" ? alertMessageOf(outcome.error) : "").toBe(NETWORK_MESSAGE);
  });

  it("AC-10 201 인데 본문을 못 읽으면 joined 가 아니라 failed 여야 한다", async () => {
    replyWith(201, null);

    const outcome = await joinTeamByInvite("abcd2345");

    expect(outcome.kind).toBe("failed");
  });
});

// AC-16
describe("handOverLeadership", () => {
  const HANDOVER_FAILED_MESSAGE = "인도자를 넘기지 못했습니다.";

  it("AC-16 그 팀의 leader-handover 주소로 user_id 를 JSON POST 하고 204 면 ok:true 를 돌려줘야 한다", async () => {
    replyWith(204, null);

    const outcome = await handOverLeadership("t1", "u2");

    expect(outcome).toEqual({ ok: true });
    const calls = vi.mocked(apiFetch).mock.calls;
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0];
    expect(url).toBe(API_PATHS.teamLeaderHandover("t1"));
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ user_id: "u2" });
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
  });

  it.each([
    [403, "인도자만 할 수 있는 작업입니다."],
    [404, "팀원을 찾을 수 없습니다."],
    [409, "이미 인도자인 팀원입니다."],
    [422, "자기 자신에게는 인도자를 넘길 수 없습니다."],
  ])("AC-16 %i 이면 ok:false 와 서버 문구를 돌려줘야 한다", async (status, detail) => {
    replyWith(status, { detail });

    const outcome = await handOverLeadership("t1", "u2");

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe(detail);
  });

  it("AC-16 204 가 아닌 2xx(200) 이면 넘긴 것으로 치지 않아야 한다", async () => {
    replyWith(200, {});

    const outcome = await handOverLeadership("t1", "u2");

    expect(outcome.ok).toBe(false);
  });

  it("AC-16 detail 이 없는 실패면 기본 문구를 보여야 한다", async () => {
    replyWith(500, null);

    const outcome = await handOverLeadership("t1", "u2");

    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe(HANDOVER_FAILED_MESSAGE);
  });

  it("AC-16 요청이 예외를 던지면 네트워크 문구로 ok:false 를 돌려줘야 한다", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new TypeError("Failed to fetch"));

    const outcome = await handOverLeadership("t1", "u2");

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? "" : alertMessageOf(outcome.error)).toBe(NETWORK_MESSAGE);
  });
});

describe("createTeam", () => {
  const BODY = {
    church: { kind: "manual" as const, address: "서울 강남구" },
    church_name: "한빛교회",
    team_name: "청년부 찬양팀",
  };

  // AC-35
  it("AC-35 본문을 그대로 POST /teams 로 보내고 201 이면 만든 팀을 camelCase 로 돌려줘야 한다", async () => {
    replyWith(201, SERVER_TEAM);

    const outcome = await createTeam(BODY);

    expect(outcome).toEqual({ ok: true, team: CLIENT_TEAM });
    const call = lastCall();
    expect(call.url).toBe(API_PATHS.teams);
    expect(call.method).toBe("POST");
    expect(JSON.parse(String(call.body))).toEqual(BODY);
  });

  // AC-35
  it("AC-35 201 이 아닌 2xx(200) 이면 성공으로 치지 않아야 한다", async () => {
    replyWith(200, SERVER_TEAM);

    const outcome = await createTeam(BODY);

    expect(outcome.ok).toBe(false);
  });

  // AC-35
  it("AC-35 422 면 ok:false 를 돌려줘야 한다", async () => {
    replyWith(422, { detail: [{ loc: ["body", "team_name"], msg: "필수", type: "missing" }] });

    const outcome = await createTeam(BODY);

    expect(outcome.ok).toBe(false);
  });

  // AC-35
  it("AC-35 요청이 예외를 던지면 네트워크 문구로 ok:false 를 돌려줘야 한다", async () => {
    vi.mocked(apiFetch).mockRejectedValue(new TypeError("Failed to fetch"));

    const outcome = await createTeam(BODY);

    expect(outcome.ok).toBe(false);
    expect(outcome.ok ? null : alertMessageOf(outcome.error)).toBe(NETWORK_MESSAGE);
  });
});
