import { useBackToClose } from "../lib/use-back-to-close";

/** useBackToClose as an element, for a page that is also drawn outside a router. */
export default function BackToClose({ open, onClose }) {
  useBackToClose(open, onClose);
  return null;
}
