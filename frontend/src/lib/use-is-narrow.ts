import { useSyncExternalStore } from "react";

// Tailwind's `md`, so the frame and the `max-md:` classes switch together.
const WIDE_QUERY = "(min-width: 48rem)";
const DESK_QUERY = "(min-width: 48rem) and (pointer: fine)";

/** Whether `query` does not match, and a subscription to when that changes. */
function unmatched(query: string) {
  const media = (): MediaQueryList | null =>
    typeof window.matchMedia === "function" ? window.matchMedia(query) : null;
  return {
    subscribe(onChange: () => void): () => void {
      const list = media();
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    // Where it cannot be asked (jsdom) the screen counts as wide, with a mouse.
    read: () => media()?.matches === false,
  };
}

const narrow = unmatched(WIDE_QUERY);
const handheld = unmatched(DESK_QUERY);

/** Below 768px, where the tab bar replaces the sidebar. */
export function useIsNarrow(): boolean {
  return useSyncExternalStore(narrow.subscribe, narrow.read);
}

/**
 * Narrow, or worked with a finger at any width: a phone on its side and a
 * tablet are wide, but have no wheel or scrollbar to move a sheet with.
 */
export function useIsHandheld(): boolean {
  return useSyncExternalStore(handheld.subscribe, handheld.read);
}
