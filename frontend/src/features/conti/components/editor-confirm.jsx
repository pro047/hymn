import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import BottomSheet from "../../../components/bottom-sheet";
import { Button } from "../../../components/ui/button";
import { useDialogFocus, useReturnFocus } from "../../../lib/use-dialog-focus";
import { cn } from "../../../lib/utils";

const ROW_CLASS =
  "flex h-12 w-full items-center px-4 text-left text-title focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover disabled:pointer-events-none disabled:opacity-40";

/** A question over the editor that stops everything under it: a sheet from the
 * bottom on a narrow screen, a dialog in the middle on a wide one. */
export default function EditorConfirm({
  isNarrow,
  label,
  message = label,
  confirmLabel,
  cancelLabel,
  disabled = false,
  onConfirm,
  onCancel,
}) {
  // The sheet leaves giving the focus back to its opener; the wide one does it itself.
  useReturnFocus(isNarrow);
  if (isNarrow) {
    return (
      <BottomSheet label={label} onClose={onCancel}>
        <p className="px-4 py-2 text-title font-medium text-ink">{message}</p>
        <button
          type="button"
          disabled={disabled}
          onClick={onConfirm}
          className={cn(ROW_CLASS, "text-danger")}
        >
          {confirmLabel}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onCancel}
          className={cn(ROW_CLASS, "text-ink")}
        >
          {cancelLabel}
        </button>
      </BottomSheet>
    );
  }
  return (
    <WideConfirm
      label={label}
      message={message}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      disabled={disabled}
      onConfirm={onConfirm}
      onCancel={onCancel}
    />
  );
}

function WideConfirm({ label, message, confirmLabel, cancelLabel, disabled, onConfirm, onCancel }) {
  const dialogRef = useRef(null);
  const cancelRef = useRef(null);
  // On the harmless answer: a second Enter must not throw the drawing away.
  useDialogFocus(dialogRef, { initialRef: cancelRef });

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onCancel]);

  // Out of the editor: its backdrop blur would make "fixed" mean fixed to it,
  // and it scrolls.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="w-full max-w-sm rounded-lg border border-line bg-panel p-6 shadow-xl outline-none"
      >
        <p className="text-title font-medium text-ink">{message}</p>
        <div className="mt-6 flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            className="text-danger"
            disabled={disabled}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
          <Button ref={cancelRef} type="button" disabled={disabled} onClick={onCancel}>
            {cancelLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
