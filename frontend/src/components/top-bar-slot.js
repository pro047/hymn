import { createContext } from "react";

/**
 * The element at the right end of the narrow top bar, or null while there is
 * none (from md up, or outside AppShell). A page portals its menu into it, so
 * the menu can read the page's own state.
 */
export const TopBarSlotContext = createContext(null);
