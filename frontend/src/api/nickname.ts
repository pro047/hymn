import { readApiError, toFormError, type ApiError } from "../lib/api-error";
import type { NicknameBody } from "../lib/validation/auth-schema";
import { apiFetch } from "./client";
import { API_PATHS } from "./paths";

export type NicknameReadOutcome =
  { ok: true; nickname: string | null } | { ok: false; error: ApiError };
export type NicknameSaveOutcome = { ok: true; nickname: string } | { ok: false; error: ApiError };

export const NICKNAME_READ_FAILED = "닉네임을 불러오지 못했습니다.";
const NICKNAME_SAVE_FAILED = "닉네임을 저장하지 못했습니다.";
const NETWORK_FAILED = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";

// A 200 is not trusted by its status alone: undefined means the body was not
// `{nickname}`, which is different from a nickname that is really null.
async function readNicknameBody(response: Response): Promise<string | null | undefined> {
  const payload: unknown = await response.json().catch(() => undefined);
  if (typeof payload !== "object" || payload === null) return undefined;
  const { nickname } = payload as { nickname?: unknown };
  return typeof nickname === "string" || nickname === null ? nickname : undefined;
}

export async function readNickname(): Promise<NicknameReadOutcome> {
  let response: Response;
  try {
    response = await apiFetch(API_PATHS.authNickname);
  } catch {
    return { ok: false, error: toFormError(NETWORK_FAILED) };
  }

  if (!response.ok) {
    return { ok: false, error: await readApiError(response, NICKNAME_READ_FAILED, []) };
  }

  const nickname = await readNicknameBody(response);
  if (nickname === undefined) return { ok: false, error: toFormError(NICKNAME_READ_FAILED) };
  return { ok: true, nickname };
}

export async function saveNickname(body: NicknameBody): Promise<NicknameSaveOutcome> {
  let response: Response;
  try {
    response = await apiFetch(API_PATHS.authNickname, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: toFormError(NETWORK_FAILED) };
  }

  if (!response.ok) {
    return {
      ok: false,
      error: await readApiError(response, NICKNAME_SAVE_FAILED, ["nickname"]),
    };
  }

  const nickname = await readNicknameBody(response);
  if (typeof nickname !== "string") {
    return { ok: false, error: toFormError(NICKNAME_SAVE_FAILED) };
  }
  return { ok: true, nickname };
}
