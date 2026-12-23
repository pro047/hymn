import { useEffect, useMemo, useState } from "react";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";

const isWeek = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

// Null for every kind of failure: the screen says the same thing for all of them.
async function fetchSongWeeks(teamId, songId) {
  try {
    const response = await apiFetch(API_PATHS.teamSongUsages(teamId, songId));
    if (!response.ok) return null;
    const weeks = (await response.json())?.weeks;
    return Array.isArray(weeks) && weeks.every(isWeek) ? weeks : null;
  } catch {
    return null;
  }
}

// The Sundays one song was sung on. songId is null while no song is open.
export function useSongWeeks({ teamId, songId }) {
  // Matched by identity, like useBoardPost: a late answer for a song that is no
  // longer open is dropped, and opening the same song again asks again.
  const request = useMemo(() => ({ teamId, songId }), [teamId, songId]);
  const [answer, setAnswer] = useState(null);

  useEffect(() => {
    if (request.songId === null) return undefined;
    let active = true;
    fetchSongWeeks(request.teamId, request.songId).then((weeks) => {
      if (active) setAnswer({ request, weeks });
    });
    return () => {
      active = false;
    };
  }, [request]);

  if (songId === null) return { status: "idle", weeks: [] };
  if (answer?.request !== request) return { status: "loading", weeks: [] };
  return answer.weeks === null
    ? { status: "error", weeks: [] }
    : { status: "ready", weeks: answer.weeks };
}
