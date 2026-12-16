import { useEffect, useMemo, useState } from "react";

import { fetchBoardPost } from "../../../api/board";

export function useBoardPost(postId) {
  // Matched by identity, like useBoardMonth.
  const request = useMemo(() => ({ postId }), [postId]);
  const [answer, setAnswer] = useState(null);

  useEffect(() => {
    if (request.postId === null) return undefined;
    let active = true;
    fetchBoardPost(request.postId).then((outcome) => {
      if (active) setAnswer({ request, outcome });
    });
    return () => {
      active = false;
    };
  }, [request]);

  if (postId === null) return { status: "idle", post: null, error: null };
  if (answer?.request !== request) return { status: "loading", post: null, error: null };
  const { outcome } = answer;
  return outcome.ok
    ? { status: "ready", post: outcome.post, error: null }
    : { status: "error", post: null, error: outcome.error };
}
