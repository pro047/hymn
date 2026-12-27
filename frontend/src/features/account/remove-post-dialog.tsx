import { useEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";

import { removeContiPost } from "../../api/board";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { alertMessageOf } from "../../lib/api-error";
import { isGoneOnServer, removeConfirmText } from "../../lib/my-posts";
import { useDialogFocus } from "../../lib/use-dialog-focus";

type Props = {
  post: { id: string; title: string };
  onClose: () => void;
  onRemoved: () => void;
  onGone: () => void;
};

// The parent mounts it per opening. Closing rules are ReportPostDialog's.
export default function RemovePostDialog({ post, onClose, onRemoved, onGone }: Props) {
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const pressedOnBackdropRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogFocus(dialogRef);

  // While the removal is in flight nothing closes the dialog: its answer would
  // have nowhere to show.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [submitting, onClose]);

  // As in ScoreViewerDialog: the press has to have started on the backdrop too.
  const handleBackdropMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    pressedOnBackdropRef.current = event.target === event.currentTarget;
  };
  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    if (pressedOnBackdropRef.current && event.target === event.currentTarget && !submitting) {
      onClose();
    }
    pressedOnBackdropRef.current = false;
  };
  const handleRemove = async () => {
    if (submitting) return;
    setErrorMessage("");
    setSubmitting(true);
    const outcome = await removeContiPost(post.id);
    // Success and "already gone" leave the buttons busy: the parent unmounts the
    // dialog.
    if (outcome.ok) {
      onRemoved();
      return;
    }
    if (isGoneOnServer(outcome.error)) {
      onGone();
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
        aria-labelledby="remove-post-title"
        tabIndex={-1}
        className="mx-auto w-full max-w-sm space-y-4 rounded-2xl border border-line bg-panel p-6 shadow-xl outline-none"
      >
        <h2 id="remove-post-title" className="text-xl font-semibold text-ink">
          삭제
        </h2>
        <p className="text-ink-2">{removeConfirmText(post.title)}</p>

        {errorMessage ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        ) : null}

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={submitting} onClick={onClose}>
            취소
          </Button>
          <Button
            type="button"
            className="bg-danger text-white hover:bg-danger/90"
            disabled={submitting}
            onClick={handleRemove}
          >
            {submitting ? "삭제하는 중…" : "삭제"}
          </Button>
        </div>
      </div>
    </div>,
    document.body
  );
}
