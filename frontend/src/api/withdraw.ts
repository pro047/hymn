import { normalizeApiError, toFormError, type ApiError } from "../lib/api-error";
import { WITHDRAW_CONFIRM_PHRASE, parseBlockingTeams, type BlockingTeam } from "../lib/withdraw";
import { apiFetch, endSession } from "./client";
import { API_PATHS } from "./paths";

export type WithdrawOutcome =
  | { ok: true }
  | { ok: false; kind: "blocked"; teams: BlockingTeam[] }
  | { ok: false; kind: "error"; error: ApiError };

/** Deletes the signed-in account and, on success, drops its now-dead session. */
export async function withdrawAccount(): Promise<WithdrawOutcome> {
  let response: Response;
  try {
    response = await apiFetch(API_PATHS.authWithdraw, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: WITHDRAW_CONFIRM_PHRASE }),
    });
  } catch {
    return {
      ok: false,
      kind: "error",
      error: toFormError("네트워크 연결을 확인한 뒤 다시 시도해 주세요."),
    };
  }

  if (response.ok) {
    endSession();
    return { ok: true };
  }

  // Read once and used for both readings: a response body cannot be read twice.
  const payload: unknown = await response.json().catch(() => null);
  const teams = response.status === 409 ? parseBlockingTeams(payload) : null;
  if (teams !== null) return { ok: false, kind: "blocked", teams };
  return {
    ok: false,
    kind: "error",
    error: normalizeApiError(payload, response.status, "탈퇴하지 못했습니다."),
  };
}
