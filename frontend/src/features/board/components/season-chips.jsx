import { SEASONS } from "../../../lib/board";
import { useIsNarrow } from "../../../lib/use-is-narrow";
import { cn } from "../../../lib/utils";

const CHIP = "inline-flex items-center gap-1.5 rounded-md border";

const CHIPS = [{ key: null, label: "전체", dotClass: null }, ...SEASONS];

export default function SeasonChips({ counts, selected, onSelect }) {
  const isNarrow = useIsNarrow();
  // Below md the chips are one line that slides sideways, and each button is
  // taller than the chip it draws, to be easy to tap.
  return (
    <div
      role="group"
      aria-label="절기"
      className={cn(
        "flex items-center",
        isNarrow
          ? "shrink-0 overflow-x-auto border-b border-line px-3 text-body [scrollbar-width:none]"
          : "flex-wrap gap-1"
      )}
    >
      {CHIPS.map(({ key, label, dotClass }) => {
        const count = counts?.[key ?? "all"];
        const chipClass = cn(
          CHIP,
          isNarrow
            ? "h-8 border-line-2 px-3 whitespace-nowrap text-ink-2"
            : "h-7 border-line px-2.5 text-meta text-ink-2 hover:bg-hover",
          count === 0 && "text-muted",
          selected === key && "bg-side-on font-medium text-accent-ink"
        );
        const content = (
          <>
            {dotClass ? (
              <span
                aria-hidden="true"
                className={cn("size-2 rounded-[2px]", dotClass, count === 0 && "opacity-45")}
              />
            ) : null}
            <span>{label}</span>
            <span className="text-muted">{count}</span>
          </>
        );
        return (
          <button
            key={label}
            type="button"
            aria-pressed={selected === key}
            data-zero={count === 0 ? "true" : undefined}
            onClick={() => onSelect(key)}
            className={
              isNarrow
                ? "flex h-12 shrink-0 items-center px-1 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
                : chipClass
            }
          >
            {isNarrow ? <span className={chipClass}>{content}</span> : content}
          </button>
        );
      })}
    </div>
  );
}
