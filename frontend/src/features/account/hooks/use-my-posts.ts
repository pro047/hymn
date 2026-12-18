import { useEffect, useRef, useState } from "react";

import { fetchMyPosts, type MyPostsOutcome } from "../../../api/board";
import { withoutPost, type MyPostsState } from "../../../lib/my-posts";

/** The caller's posts, asked once per mount. A removal is applied locally. */
export function useMyPosts(): { state: MyPostsState; drop: (postId: string) => void } {
  const [state, setState] = useState<MyPostsState>({ status: "loading" });
  // Held as in join-page.tsx: StrictMode runs the effect twice, and the second
  // run has to hear the answer to the one GET the first run sent.
  const requestRef = useRef<Promise<MyPostsOutcome> | null>(null);

  useEffect(() => {
    requestRef.current ??= fetchMyPosts();
    let active = true;
    requestRef.current.then((outcome) => {
      if (!active) return;
      setState(
        outcome.ok
          ? { status: "ready", posts: outcome.posts }
          : { status: "failed", error: outcome.error }
      );
    });
    return () => {
      active = false;
    };
  }, []);

  const drop = (postId: string) => {
    setState((previous) =>
      previous.status === "ready"
        ? { status: "ready", posts: withoutPost(previous.posts, postId) }
        : previous
    );
  };

  return { state, drop };
}
