import { useLayoutEffect, type RefObject } from "react";

const STOPS =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Tab stops at a radio group once, on whichever of its radios it likes. */
const isSameStop = (a: Element | undefined, b: Element | null) =>
  a === b ||
  (a instanceof HTMLInputElement &&
    b instanceof HTMLInputElement &&
    a.type === "radio" &&
    b.type === "radio" &&
    a.name === b.name);

/** The focus on what is being taken away, or already dropped to the page. */
const isFocusLoose = (active: Element | null) =>
  active === null || active === document.body || active.closest('[role="dialog"]') !== null;

/**
 * Gives the focus back to what had it when `open` turned true. Not when it has
 * been put somewhere else meanwhile: whoever closed the dialog chose that place.
 *
 * Layout effects, here and below: a dialog that replaces another one reads its
 * opener after the first has handed the focus back.
 */
export function useReturnFocus(open = true): void {
  useLayoutEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    return () => {
      if (
        opener instanceof HTMLElement &&
        opener.isConnected &&
        isFocusLoose(document.activeElement)
      )
        opener.focus();
    };
  }, [open]);
}

/**
 * Keeps the focus inside a dialog while `open`: moved in (to `initialRef`, or the
 * dialog itself, which therefore needs tabIndex -1), turned round by Tab at both
 * ends, and given back at the end. Escape stays each dialog's own, since only it
 * knows when it may close.
 *
 * A popover opened from the dialog is drawn outside it, as a role="dialog" of its
 * own, and is left alone.
 */
export function useDialogFocus(
  dialogRef: RefObject<HTMLElement | null>,
  { open = true, initialRef }: { open?: boolean; initialRef?: RefObject<HTMLElement | null> } = {}
): void {
  useReturnFocus(open);

  useLayoutEffect(() => {
    if (!open) return undefined;
    (initialRef?.current ?? dialogRef.current)?.focus();

    // On the document, reading the ref each time: a dialog may be drawn as another
    // element when the width crosses 768px.
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      const active = document.activeElement;
      if (event.key !== "Tab" || !dialog?.contains(active)) return;
      const stops = [...dialog.querySelectorAll<HTMLElement>(STOPS)];
      const edge = event.shiftKey ? stops[0] : stops.at(-1);
      const atEdge = isSameStop(edge, active) || (event.shiftKey && active === dialog);
      if (!atEdge && stops.length > 0) return;
      event.preventDefault();
      (event.shiftKey ? stops.at(-1) : stops[0])?.focus();
    };
    // Focus that lands on the page behind, by whatever way, is brought back. A
    // moment later: whoever closes the dialog may first put the focus elsewhere.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const bringBack = () => {
      const dialog = dialogRef.current;
      const active = document.activeElement;
      if (dialog?.contains(active) || active?.closest('[role="dialog"]')) return;
      dialog?.focus();
    };
    const handleFocusIn = () => {
      clearTimeout(timer);
      timer = setTimeout(bringBack);
    };
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("focusin", handleFocusIn);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("focusin", handleFocusIn);
    };
  }, [open, dialogRef, initialRef]);
}
