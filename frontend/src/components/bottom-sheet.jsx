import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

/**
 * The panel that slides up from the bottom below md. It opens with the focus on
 * its current row, or on the first row that can be pressed. Giving the focus
 * back is the opener's part: only the opener knows its trigger.
 */
export default function BottomSheet({ label, onClose, children }) {
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    const first =
      dialog.querySelector('[aria-current="true"]') ??
      dialog.querySelector("button:not(:disabled)") ??
      dialog;
    first.focus();
  }, []);

  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handleBackdropClick = (event) => {
    if (event.target === event.currentTarget) onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex flex-col justify-end bg-black/40"
      onClick={handleBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="max-h-[80dvh] overflow-y-auto rounded-t-lg bg-panel pt-2 pb-[calc(12px+env(safe-area-inset-bottom))] outline-none transition-transform duration-200 motion-reduce:transition-none starting:translate-y-full"
      >
        {children}
      </div>
    </div>,
    document.body
  );
}
