import { useEffect, useState } from "react";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";
import { filedDaysOf } from "../../../lib/conti-days";

const NONE = [];

/**
 * The days on which the team has a song, for the links between contis. Read
 * again when `day` changes, since moving on is when a song just added or
 * deleted matters; the last answer stays in use meanwhile. Empty until known
 * and when it cannot be read, which leaves the links going Sunday to Sunday.
 * No request while `teamId` is null.
 */
export function useFiledDays(teamId, day) {
  const [state, setState] = useState({ teamId, days: NONE });

  useEffect(() => {
    if (teamId === null) return undefined;
    let active = true;
    apiFetch(API_PATHS.teamScores(teamId))
      .then(async (response) => {
        const data = response.ok ? await response.json() : null;
        if (active && Array.isArray(data)) setState({ teamId, days: filedDaysOf(data) });
      })
      .catch(() => {
        // The links still work without it; the page reports its own failures.
      });
    return () => {
      active = false;
    };
  }, [teamId, day]);

  return state.teamId === teamId ? state.days : NONE;
}
