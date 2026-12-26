import { useCallback, useEffect, useState } from "react";

import { fetchMyTeams, type Team } from "../../../api/teams";
import type { ApiError } from "../../../lib/api-error";
import { noteSeenTeams } from "../../../lib/last-team";

type Status = "loading" | "ready" | "error";

/**
 * The caller's teams from GET /teams — the one place the web learns which teams
 * exist and what role the caller holds in each. /auth/me cannot do it: it
 * answers 409 for an account on more than one team.
 */
export function useMyTeams() {
  const [status, setStatus] = useState<Status>("loading");
  const [teams, setTeams] = useState<Team[]>([]);
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    let active = true;
    fetchMyTeams().then((outcome) => {
      // The screen left before the answer came back.
      if (!active) return;
      if (outcome.ok) {
        noteSeenTeams(outcome.teams);
        setTeams(outcome.teams);
        setStatus("ready");
      } else {
        setError(outcome.error);
        setStatus("error");
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // After a 201 the new team is appended locally rather than re-reading the
  // list, so the join form needs no second request to show its result.
  const addTeam = useCallback((team: Team) => {
    setTeams((previous) =>
      previous.some((existing) => existing.id === team.id) ? previous : [...previous, team]
    );
  }, []);

  // For a page that added or removed a song: the day a team's conti opens on may
  // have moved. Quiet either way, a failure keeps the list already on screen.
  const refresh = useCallback(async () => {
    const outcome = await fetchMyTeams();
    if (!outcome.ok) return;
    noteSeenTeams(outcome.teams);
    setTeams(outcome.teams);
  }, []);

  return { status, teams: status === "ready" ? teams : [], error, addTeam, refresh };
}
