import { useSyncExternalStore } from "react";

// Tailwind's `md`, so the frame and the `max-md:` classes switch together.
const WIDE_QUERY = "(min-width: 48rem)";

function wideMedia(): MediaQueryList | null {
  return typeof window.matchMedia === "function" ? window.matchMedia(WIDE_QUERY) : null;
}

function subscribe(onChange: () => void): () => void {
  const media = wideMedia();
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

// Where the width cannot be asked (jsdom) the screen counts as wide.
const isNarrow = () => wideMedia()?.matches === false;

/** Below 768px, where the tab bar replaces the sidebar. */
export function useIsNarrow(): boolean {
  return useSyncExternalStore(subscribe, isNarrow);
}
