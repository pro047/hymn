import { useEffect, useMemo, useState } from "react";

import { fetchImportPlan } from "../../../api/board";
import { alertMessageOf } from "../../../lib/api-error";

/** The preview of importing one post into one team's week. */
export function useImportPlan(teamId, postId, weekOf) {
  // Matched by identity, like useWeekSongTitles: a late answer for a week the
  // dialog has left is never shown.
  const request = useMemo(() => ({ teamId, postId, weekOf }), [teamId, postId, weekOf]);
  const [answer, setAnswer] = useState(null);

  useEffect(() => {
    let active = true;
    fetchImportPlan(request.teamId, request.postId, request.weekOf).then((outcome) => {
      if (active) setAnswer({ request, outcome });
    });
    return () => {
      active = false;
    };
  }, [request]);

  if (answer?.request !== request) return { status: "loading", plan: null, error: "" };
  if (!answer.outcome.ok) {
    return { status: "error", plan: null, error: alertMessageOf(answer.outcome.error) };
  }
  return { status: "ready", plan: answer.outcome.plan, error: "" };
}
