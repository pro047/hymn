import { use } from "react";
import { createPortal } from "react-dom";

import { TopBarSlotContext } from "./top-bar-slot";

/** Draws its children at the right end of the narrow top bar; nothing without one. */
export default function TopBarPortal({ children }) {
  const slot = use(TopBarSlotContext);
  return slot ? createPortal(children, slot) : null;
}
