import { X } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "./ui/alert";

/** A failure on a narrow screen, where it stays pinned until it is closed. */
export default function DismissibleAlert({ title, message, onClose }) {
  return (
    <Alert variant="destructive" className="flex items-start gap-2 py-1 pr-1">
      <div className="min-w-0 flex-1 py-2 break-words">
        <AlertTitle>{title}</AlertTitle>
        <AlertDescription>{message}</AlertDescription>
      </div>
      <button
        type="button"
        aria-label="알림 닫기"
        onClick={onClose}
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-md focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover"
      >
        <X aria-hidden="true" className="size-5" strokeWidth={1.5} />
      </button>
    </Alert>
  );
}
