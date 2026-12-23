import { EllipsisVertical } from "lucide-react";
import { useRef, useState } from "react";

import BottomSheet from "./bottom-sheet";

/**
 * A ⋮ button and the sheet of actions it opens. An item ({ label, onSelect,
 * disabled }) without onSelect cannot be done now and is left out; with nothing
 * left there is no ⋮.
 */
export default function ActionMenu({ label, title, items, disabled = false }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);

  const available = items.filter((item) => item.onSelect);
  if (available.length === 0) return null;

  const handleClose = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };
  // Run inside the click itself: iOS Safari opens a file picker for nothing less.
  const handleSelect = (item) => {
    handleClose();
    item.onSelect();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(true)}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover disabled:pointer-events-none disabled:opacity-40"
      >
        <EllipsisVertical aria-hidden="true" className="size-5" strokeWidth={1.5} />
      </button>
      {open ? (
        <BottomSheet label={label} onClose={handleClose}>
          {title ? (
            <p className="truncate px-4 py-2 text-title font-medium text-ink">{title}</p>
          ) : null}
          <ul>
            {available.map((item) => (
              <li key={item.label}>
                <button
                  type="button"
                  disabled={item.disabled}
                  onClick={() => handleSelect(item)}
                  className="flex h-12 w-full items-center px-4 text-left text-title text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover disabled:pointer-events-none disabled:text-muted"
                >
                  {item.label}
                </button>
              </li>
            ))}
          </ul>
        </BottomSheet>
      ) : null}
    </>
  );
}
