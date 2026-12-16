import { useEffect, useMemo, useState } from "react";

import { fetchBoardMonth } from "../../../api/board";

export function useBoardMonth({ year, month, season }) {
  // A new object per change, so an answer is matched to the request that asked
  // for it: going back to an earlier month loads again instead of reusing it.
  const request = useMemo(() => ({ year, month, season }), [year, month, season]);
  const [answer, setAnswer] = useState(null);

  useEffect(() => {
    let active = true;
    fetchBoardMonth(request).then((outcome) => {
      if (active) setAnswer({ request, outcome });
    });
    return () => {
      active = false;
    };
  }, [request]);

  if (answer?.request !== request) return { status: "loading", month: null, error: null };
  const { outcome } = answer;
  return outcome.ok
    ? { status: "ready", month: outcome.month, error: null }
    : { status: "error", month: null, error: outcome.error };
}
