import { useState } from "react";

import { inviteLink } from "../lib/invite";
import { Button } from "./ui/button";

const IDLE_LABEL = "초대 링크 복사";
const DONE_LABEL = "링크 복사됨";
const FAILED_LABEL = "링크 복사 실패";

export default function InviteLinkCopy({
  code,
  primary = false,
}: {
  code: string;
  /** Draws it as the screen's one filled button. */
  primary?: boolean;
}) {
  // Tied to the code it copied, as in JoinCodeDisplay: after a rotation a
  // leftover "copied" would vouch for a link that no longer works.
  const [attempt, setAttempt] = useState<{ code: string; label: string } | null>(null);
  const label = attempt?.code === code ? attempt.label : IDLE_LABEL;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink(window.location.origin, code));
      setAttempt({ code, label: DONE_LABEL });
    } catch {
      setAttempt({ code, label: FAILED_LABEL });
    }
  };

  return (
    <Button
      type="button"
      variant={primary ? "default" : "outline"}
      className="w-full"
      onClick={handleCopy}
    >
      {label}
    </Button>
  );
}
