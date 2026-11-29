import { useEffect, useState } from "react";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";
import { alertMessageOf, readApiError, toFormError } from "../../../lib/api-error";
import { scoresOfWeek } from "../../../lib/teams";

const NETWORK_ERROR_MESSAGE = "네트워크 연결을 확인한 뒤 다시 시도해 주세요.";

// One team's scores for one Sunday, read from the team's own list. Used where
// the caller may only look (a member's conti, a card on the main screen), so
// there is no per-week request: the list is the only one a member may read.
export function useWeekScores(teamId, weekOf) {
  // Tagged with the request it answers: a team or week change then reads as
  // "loading" at once, without resetting state from inside the effect.
  const key = `${teamId}|${weekOf}`;
  const [state, setState] = useState({ key, status: "loading", scores: [], error: "" });

  useEffect(() => {
    let active = true;
    apiFetch(API_PATHS.teamScores(teamId))
      .then(async (response) => {
        if (!active) return;
        if (response.status === 404) {
          setState({ key, status: "notFound", scores: [], error: "" });
          return;
        }
        if (!response.ok) {
          const apiError = await readApiError(response, "악보 목록을 불러오지 못했습니다.", []);
          if (active)
            setState({ key, status: "error", scores: [], error: alertMessageOf(apiError) });
          return;
        }
        const data = await response.json();
        if (active)
          setState({ key, status: "ready", scores: scoresOfWeek(data, weekOf), error: "" });
      })
      .catch(() => {
        if (active) {
          setState({
            status: "error",
            scores: [],
            error: alertMessageOf(toFormError(NETWORK_ERROR_MESSAGE)),
          });
        }
      });
    return () => {
      active = false;
    };
  }, [key, teamId, weekOf]);

  return state.key === key ? state : { status: "loading", scores: [], error: "" };
}
