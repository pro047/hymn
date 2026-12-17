import { useEffect, useMemo, useState } from "react";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";
import { alertMessageOf, readApiError, toFormError } from "../../../lib/api-error";

const LOAD_FAILED = "곡 목록을 불러오지 못했습니다.";
const NETWORK_FAILED = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";

const failed = (error) => ({ status: "error", titles: [], error: alertMessageOf(error) });

// The week's conti rather than the score list: its pages flattened are the
// order the server copies into a post.
async function readTitles(teamId, weekOf) {
  let response;
  try {
    response = await apiFetch(API_PATHS.teamWeekConti(teamId, weekOf));
  } catch {
    return failed(toFormError(NETWORK_FAILED));
  }
  if (!response.ok) return failed(await readApiError(response, LOAD_FAILED, []));

  const body = await response.json().catch(() => null);
  if (!Array.isArray(body?.pages)) return failed(toFormError(LOAD_FAILED));
  return { status: "ready", titles: body.pages.flat().map((slot) => slot.title), error: "" };
}

/** Song titles of one team's week; idle (no request) while either is null. */
export function useWeekSongTitles(teamId, weekOf) {
  // Matched by identity, like useBoardMonth: a late answer for a week the
  // dialog has left is never shown.
  const request = useMemo(() => ({ teamId, weekOf }), [teamId, weekOf]);
  const [answer, setAnswer] = useState(null);
  const idle = teamId === null || weekOf === null;

  useEffect(() => {
    if (request.teamId === null || request.weekOf === null) return undefined;
    let active = true;
    readTitles(request.teamId, request.weekOf).then((result) => {
      if (active) setAnswer({ request, result });
    });
    return () => {
      active = false;
    };
  }, [request]);

  if (idle) return { status: "idle", titles: [], error: "" };
  if (answer?.request !== request) return { status: "loading", titles: [], error: "" };
  return answer.result;
}
