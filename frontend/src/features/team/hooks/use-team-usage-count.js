import { useEffect, useState } from "react";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";
import { filedDaysOf } from "../../../lib/conti-days";

// How many times the team has put a song on any day. No error text: the one
// caller is a hint that simply stays away when the answer is unknown.
//
// The same list says which days have a song, so `onFiledDays` (stable) gets them
// and the conti screen need not ask twice. Read again when `day` changes: moving
// on is when a song just added or deleted matters.
export function useTeamUsageCount(teamId, { day, onFiledDays } = {}) {
  // Tagged with the team it answers, so a team change reads as "loading" at once.
  const [state, setState] = useState({ teamId, status: "loading", count: 0 });

  useEffect(() => {
    let active = true;
    apiFetch(API_PATHS.teamScores(teamId))
      .then(async (response) => {
        const data = response.ok ? await response.json() : null;
        if (!active) return;
        if (Array.isArray(data)) onFiledDays?.(filedDaysOf(data));
        setState(
          Array.isArray(data)
            ? { teamId, status: "ready", count: data.length }
            : { teamId, status: "error", count: 0 }
        );
      })
      .catch(() => {
        if (active) setState({ teamId, status: "error", count: 0 });
      });
    return () => {
      active = false;
    };
  }, [teamId, day, onFiledDays]);

  return state.teamId === teamId ? state : { status: "loading", count: 0 };
}
