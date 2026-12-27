import { Archive, ListOrdered, MessageSquare, User } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { tabOf } from "../lib/mobile-nav";
import { teamPaths } from "../lib/teams";
import { cn } from "../lib/utils";

const TABS = {
  conti: { label: "콘티", Icon: ListOrdered },
  library: { label: "보관함", Icon: Archive },
  board: { label: "게시판", Icon: MessageSquare },
  my: { label: "마이", Icon: User },
};

/**
 * The narrow screen's menu. It sits in the page's flow, not over it: nothing
 * can end up behind it, and every dialog (fixed, z-50) still covers it.
 *
 * `teamId` is the team [콘티] and [보관함] lead to, null when there is none.
 * `onReselect`, when given, is what tapping the lit tab does instead.
 */
export default function TabBar({ teamId, showLibrary, contiDay, onReselect }) {
  const { pathname } = useLocation();
  const current = tabOf(pathname);
  const items = [
    { key: "conti", to: teamId ? teamPaths.conti(teamId, contiDay) : "/" },
    ...(teamId && showLibrary ? [{ key: "library", to: teamPaths.library(teamId) }] : []),
    { key: "board", to: "/board" },
    { key: "my", to: "/my" },
  ];

  const handleReselect = (event) => {
    // Opening the tab's address in a new browser tab is still a plain link.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    onReselect();
  };

  return (
    <nav
      aria-label="주 메뉴"
      className="flex h-[calc(56px+env(safe-area-inset-bottom))] shrink-0 border-t border-line bg-panel text-meta pb-[env(safe-area-inset-bottom)]"
    >
      {items.map(({ key, to }) => {
        const { label, Icon } = TABS[key];
        return (
          <Link
            key={key}
            to={to}
            aria-current={key === current ? "page" : undefined}
            onClick={onReselect && key === current ? handleReselect : undefined}
            className={cn(
              "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5",
              key === current ? "font-medium text-accent-ink" : "text-muted"
            )}
          >
            <Icon aria-hidden="true" className="size-[22px]" strokeWidth={1.5} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
