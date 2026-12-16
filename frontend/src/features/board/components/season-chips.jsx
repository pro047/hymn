import { SEASONS } from "../../../lib/board";
import { cn } from "../../../lib/utils";

const CHIPS = [{ key: null, label: "전체", dotClass: null }, ...SEASONS];

export default function SeasonChips({ counts, selected, onSelect }) {
  return (
    <div role="group" aria-label="절기" className="flex flex-wrap items-center gap-1">
      {CHIPS.map(({ key, label, dotClass }) => {
        const count = counts?.[key ?? "all"];
        return (
          <button
            key={label}
            type="button"
            aria-pressed={selected === key}
            data-zero={count === 0 ? "true" : undefined}
            onClick={() => onSelect(key)}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md border border-line px-2.5 text-meta text-ink-2 hover:bg-hover",
              selected === key && "bg-side-on font-medium text-accent-ink",
              count === 0 && "opacity-45"
            )}
          >
            {dotClass ? (
              <span aria-hidden="true" className={cn("size-2 rounded-[2px]", dotClass)} />
            ) : null}
            <span>{label}</span>
            <span className="text-muted">{count}</span>
          </button>
        );
      })}
    </div>
  );
}
