import { cn } from "../lib/utils";

// The first syllable on a neutral square: colour stays for state, and two
// teams both called "찬양팀" are told apart by the church line beside it.
export default function TeamAvatar({ name, size = "sm" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-sm bg-hover font-medium text-ink",
        size === "sm" ? "size-5 text-meta" : "size-6 text-meta"
      )}
    >
      {name.slice(0, 1)}
    </span>
  );
}
