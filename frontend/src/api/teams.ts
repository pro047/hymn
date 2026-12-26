import { readApiError, toFormError, type ApiError } from "../lib/api-error";
import { apiFetch } from "./client";
import { API_PATHS } from "./paths";

const NETWORK_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";

export type Team = {
  id: string;
  name: string;
  churchId: string;
  churchName: string;
  role: string;
  /** Earliest day from today on that has a song. Only GET /teams answers it. */
  nextContiDate?: string | null;
};

export type TeamMember = {
  userId: string;
  name: string;
  role: string;
  joinedAt: string;
};

type ServerTeam = {
  id: string;
  name: string;
  church_id: string;
  church_name: string;
  role: string;
  next_conti_date?: string | null;
};

type ServerMember = {
  user_id: string;
  name: string;
  role: string;
  joined_at: string;
};

function toTeam(team: ServerTeam): Team {
  return {
    id: team.id,
    name: team.name,
    churchId: team.church_id,
    churchName: team.church_name,
    role: team.role,
    nextContiDate: team.next_conti_date,
  };
}

// A thrown fetch is the only failure that never reaches the server; everything
// else is read from the response by the caller.
async function send(
  url: string,
  init?: Parameters<typeof apiFetch>[1]
): Promise<Response | ApiError> {
  try {
    return await apiFetch(url, init);
  } catch {
    return toFormError(NETWORK_MESSAGE);
  }
}

function isApiError(value: Response | ApiError): value is ApiError {
  return !("ok" in value);
}

export type TeamsOutcome = { ok: true; teams: Team[] } | { ok: false; error: ApiError };

export async function fetchMyTeams(): Promise<TeamsOutcome> {
  const response = await send(API_PATHS.teams);
  if (isApiError(response)) return { ok: false, error: response };
  if (!response.ok) {
    return { ok: false, error: await readApiError(response, "팀 목록을 불러오지 못했습니다.", []) };
  }
  const payload = (await response.json().catch(() => null)) as ServerTeam[] | null;
  if (!Array.isArray(payload)) {
    return { ok: false, error: toFormError("팀 목록을 불러오지 못했습니다.") };
  }
  return { ok: true, teams: payload.map(toTeam) };
}

export type JoinOutcome = { ok: true; team: Team } | { ok: false; error: ApiError };

export async function joinTeam(joinCode: string): Promise<JoinOutcome> {
  const response = await send(API_PATHS.teamsJoin, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ join_code: joinCode }),
  });
  if (isApiError(response)) return { ok: false, error: response };
  // 201 only: a 200 here would be some other route's answer, not a new membership.
  if (response.status !== 201) {
    return { ok: false, error: await readApiError(response, "팀에 합류하지 못했습니다.", []) };
  }
  const payload = (await response.json().catch(() => null)) as ServerTeam | null;
  if (!payload) {
    return { ok: false, error: toFormError("팀에 합류하지 못했습니다.") };
  }
  return { ok: true, team: toTeam(payload) };
}

export type InviteJoinOutcome =
  | { kind: "joined"; team: Team }
  | { kind: "already"; teamId: string | null }
  | { kind: "invalid" }
  | { kind: "failed"; error: ApiError };

// The invite link's own reading of POST /teams/join: "already a member" and
// "dead code" lead to different screens, which joinTeam's one error cannot say.
export async function joinTeamByInvite(joinCode: string): Promise<InviteJoinOutcome> {
  const response = await send(API_PATHS.teamsJoin, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ join_code: joinCode }),
  });
  if (isApiError(response)) return { kind: "failed", error: response };
  if (response.status === 409) {
    const body = (await response.json().catch(() => null)) as { team_id?: unknown } | null;
    return { kind: "already", teamId: typeof body?.team_id === "string" ? body.team_id : null };
  }
  if (response.status === 403) return { kind: "invalid" };
  if (response.status !== 201) {
    return { kind: "failed", error: await readApiError(response, "팀에 합류하지 못했습니다.", []) };
  }
  const payload = (await response.json().catch(() => null)) as ServerTeam | null;
  if (!payload) {
    return { kind: "failed", error: toFormError("팀에 합류하지 못했습니다.") };
  }
  return { kind: "joined", team: toTeam(payload) };
}

export type CreateTeamBody = {
  church:
    | { kind: "kakao"; place_id: string; place_url: string }
    | { kind: "manual"; address: string }
    | { kind: "existing"; church_id: string };
  church_name: string;
  team_name: string;
};

export async function createTeam(body: CreateTeamBody): Promise<JoinOutcome> {
  const response = await send(API_PATHS.teams, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (isApiError(response)) return { ok: false, error: response };
  // 201 only, like joinTeam: anything else is not a team this call created.
  if (response.status !== 201) {
    return { ok: false, error: await readApiError(response, "팀을 만들지 못했습니다.", []) };
  }
  const payload = (await response.json().catch(() => null)) as ServerTeam | null;
  if (!payload) {
    return { ok: false, error: toFormError("팀을 만들지 못했습니다.") };
  }
  return { ok: true, team: toTeam(payload) };
}

export type CodeOutcome = { ok: true; code: string } | { ok: false; error: ApiError };

export async function fetchTeamJoinCode(teamId: string): Promise<CodeOutcome> {
  const response = await send(API_PATHS.teamJoinCode(teamId));
  if (isApiError(response)) return { ok: false, error: response };
  if (!response.ok) {
    return {
      ok: false,
      error: await readApiError(response, "초대 코드를 불러오지 못했습니다.", []),
    };
  }
  const payload = (await response.json().catch(() => null)) as { code?: unknown } | null;
  if (typeof payload?.code !== "string") {
    return { ok: false, error: toFormError("초대 코드를 불러오지 못했습니다.") };
  }
  return { ok: true, code: payload.code };
}

/**
 * Issues a new invite code, retiring the current one. Leader only — the server
 * answers 403 to anyone else, and its wording is what gets shown.
 */
export async function rotateTeamJoinCode(teamId: string): Promise<CodeOutcome> {
  const response = await send(API_PATHS.teamJoinCode(teamId), { method: "POST" });
  if (isApiError(response)) return { ok: false, error: response };
  if (!response.ok) {
    return {
      ok: false,
      error: await readApiError(response, "초대 코드를 재발급하지 못했습니다.", []),
    };
  }
  const payload = (await response.json().catch(() => null)) as { code?: unknown } | null;
  if (typeof payload?.code !== "string") {
    // The old code has already stopped working at this point, so this must not
    // read as "nothing happened" — reloading is how the caller recovers.
    return {
      ok: false,
      error: toFormError("코드는 재발급됐지만 화면에 표시하지 못했습니다. 새로고침해 주세요."),
    };
  }
  return { ok: true, code: payload.code };
}

export type HandoverOutcome = { ok: true } | { ok: false; error: ApiError };

/** Makes a member the team's leader; the caller becomes a member. */
export async function handOverLeadership(teamId: string, userId: string): Promise<HandoverOutcome> {
  const response = await send(API_PATHS.teamLeaderHandover(teamId), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ user_id: userId }),
  });
  if (isApiError(response)) return { ok: false, error: response };
  // 204 only: anything else is not a handover that happened.
  if (response.status !== 204) {
    return { ok: false, error: await readApiError(response, "인도자를 넘기지 못했습니다.", []) };
  }
  return { ok: true };
}

export type MembersOutcome = { ok: true; members: TeamMember[] } | { ok: false; error: ApiError };

export async function fetchTeamMembers(teamId: string): Promise<MembersOutcome> {
  const response = await send(API_PATHS.teamMembers(teamId));
  if (isApiError(response)) return { ok: false, error: response };
  if (!response.ok) {
    return { ok: false, error: await readApiError(response, "팀원을 불러오지 못했습니다.", []) };
  }
  const payload = (await response.json().catch(() => null)) as ServerMember[] | null;
  if (!Array.isArray(payload)) {
    return { ok: false, error: toFormError("팀원을 불러오지 못했습니다.") };
  }
  return {
    ok: true,
    members: payload.map((member) => ({
      userId: member.user_id,
      name: member.name,
      role: member.role,
      joinedAt: member.joined_at,
    })),
  };
}
