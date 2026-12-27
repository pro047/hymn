import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { reportContiPost } from "../../../api/board";
import { Alert, AlertDescription } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { alertMessageOf } from "../../../lib/api-error";
import { REPORT_REASONS } from "../../../lib/board";
import { useDialogFocus } from "../../../lib/use-dialog-focus";

// The parent mounts it per opening, so every opening starts with no reason picked.
export default function ReportPostDialog({ postId, onClose, onReported }) {
  const [reason, setReason] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const pressedOnBackdropRef = useRef(false);
  const dialogRef = useRef(null);
  useDialogFocus(dialogRef);

  // While the report is in flight nothing closes the dialog: its answer would
  // have nowhere to show.
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [submitting, onClose]);

  // As in ScoreViewerDialog: the press has to have started on the backdrop too.
  const handleBackdropMouseDown = (event) => {
    pressedOnBackdropRef.current = event.target === event.currentTarget;
  };
  const handleBackdropClick = (event) => {
    if (pressedOnBackdropRef.current && event.target === event.currentTarget && !submitting) {
      onClose();
    }
    pressedOnBackdropRef.current = false;
  };
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (reason === null || submitting) return;
    setErrorMessage("");
    setSubmitting(true);
    const outcome = await reportContiPost(postId, reason);
    // Success leaves the button busy: the parent unmounts the dialog.
    if (outcome.ok) {
      onReported();
      return;
    }
    setErrorMessage(alertMessageOf(outcome.error));
    setSubmitting(false);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40 px-4 py-10 text-body backdrop-blur-sm"
      onMouseDown={handleBackdropMouseDown}
      onClick={handleBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-post-title"
        tabIndex={-1}
        className="mx-auto w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id="report-post-title" className="text-xl font-semibold text-ink">
            글 신고
          </h2>
          <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={onClose}>
            닫기
          </Button>
        </div>
        <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
          <div
            role="radiogroup"
            aria-label="신고 사유"
            className="flex flex-col gap-2 max-md:gap-0"
          >
            {REPORT_REASONS.map((choice) => (
              <label key={choice.key} className="flex items-center gap-1.5 text-ink max-md:h-11">
                <input
                  type="radio"
                  name="report-reason"
                  className="accent-accent"
                  checked={reason === choice.key}
                  disabled={submitting}
                  onChange={() => setReason(choice.key)}
                />
                {choice.label}
              </label>
            ))}
          </div>

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" disabled={reason === null || submitting}>
              {submitting ? "신고하는 중…" : "신고하기"}
            </Button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
