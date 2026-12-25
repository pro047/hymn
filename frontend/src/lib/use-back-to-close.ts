import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router-dom";

type Phase = "none" | "entering" | "on" | "leaving";

const isOverlayEntry = (state: unknown) =>
  typeof state === "object" && state !== null && "overlay" in state && state.overlay === true;

/**
 * Lets the browser's back close what covers the page instead of leaving it.
 * While `open`, one history entry of the same address sits on top; going back
 * takes it away and calls onClose, and closing any other way takes it away too.
 *
 * Such an entry reached with nothing open (a reload, the forward button) is
 * stepped back over, so back never needs a press that does nothing.
 */
export function useBackToClose(open: boolean, onClose: () => void): void {
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const onEntry = isOverlayEntry(state);
  // The router answers a navigation in a later render, so what was asked for
  // is remembered; without it the same step would be taken twice.
  const phaseRef = useRef<Phase>("none");

  useEffect(() => {
    if (onEntry) {
      if (phaseRef.current === "leaving") return;
      if (open) {
        phaseRef.current = "on";
      } else {
        phaseRef.current = "leaving";
        navigate(-1);
      }
      return;
    }
    if (phaseRef.current === "on") {
      phaseRef.current = "none";
      if (open) onClose();
      return;
    }
    if (phaseRef.current === "leaving") phaseRef.current = "none";
    if (open && phaseRef.current === "none") {
      phaseRef.current = "entering";
      navigate(pathname + search, { state: { overlay: true } });
    }
  }, [onEntry, open, onClose, navigate, pathname, search]);
}
