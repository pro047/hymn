import { useEffect, useState } from "react";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";

// How many times the team has put a song on any Sunday. No error text: the one
// caller is a hint that simply stays away when the answer is unknown.
export function useTeamUsageCount(teamId) {
  // Tagged with the team it answers, so a team change reads as "loading" at once.
  const [state, setState] = useState({ teamId, status: "loading", count: 0 });

  useEffect(() => {
    let active = true;
    apiFetch(API_PATHS.teamScores(teamId))
      .then(async (response) => {
        const data = response.ok ? await response.json() : null;
        if (!active) return;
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
  }, [teamId]);

  return state.teamId === teamId ? state : { status: "loading", count: 0 };
}
