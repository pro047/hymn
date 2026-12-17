import {
  Archive,
  House,
  ListOrdered,
  LogOut,
  Menu,
  MessageSquare,
  User,
  Users,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, NavLink } from "react-router-dom";

import { logout } from "../api/client";
import { roleLabel, teamPaths } from "../lib/teams";
import { cn } from "../lib/utils";
import ThemeToggle from "./theme-toggle";

const ICON = { className: "size-4 shrink-0", strokeWidth: 1.5 };

function SideLink({ to, icon, children, end = false }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cn(
          "flex h-8 items-center gap-2 rounded-md px-2 text-body text-ink-2 hover:bg-hover hover:text-ink",
          isActive && "bg-side-on font-medium text-accent-ink"
        )
      }
    >
      {icon}
      {children}
    </NavLink>
  );
}

// The first syllable on a neutral square: colour stays for state, and two
// teams both called "찬양팀" are told apart by the church line beside it.
function TeamAvatar({ name, size = "sm" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-sm bg-hover font-medium text-ink",
        size === "sm" ? "size-5 text-meta" : "size-6 text-meta"
      )}
    >
      {name.slice(0, 1)}
    </span>
  );
}

// Only the team on screen is opened up. The others are one link each, to
// their conti, so a menu item like [보관함] always means this team's.
function TeamNav({ team, current, weekOf, role }) {
  if (!current) {
    return (
      <li>
        <Link
          to={teamPaths.conti(team.id, weekOf)}
          className="flex h-9 items-center gap-2 rounded-md px-2 text-body text-ink-2 hover:bg-hover hover:text-ink"
        >
          <TeamAvatar name={team.name} />
          <span className="min-w-0 truncate">{team.name}</span>
          <span className="min-w-0 truncate text-meta text-muted">{team.churchName}</span>
        </Link>
      </li>
    );
  }
  return (
    <li className="space-y-0.5">
      <div className="flex h-9 items-center gap-2 px-2">
        <TeamAvatar name={team.name} />
        <span className="min-w-0 truncate font-medium text-ink">{team.name}</span>
        <span className="ml-auto shrink-0 text-meta text-muted">{roleLabel(team.role)}</span>
      </div>
      <p className="truncate pl-9 text-meta text-muted">{team.churchName}</p>
      <ul className="space-y-0.5 pl-5">
        <li>
          <SideLink to={teamPaths.conti(team.id, weekOf)} icon={<ListOrdered {...ICON} />}>
            콘티
          </SideLink>
        </li>
        {role === "member" ? null : (
          <li>
            <SideLink to={teamPaths.library(team.id)} icon={<Archive {...ICON} />}>
              보관함
            </SideLink>
          </li>
        )}
        {role === "leader" ? (
          <li>
            <SideLink to={teamPaths.manage(team.id)} icon={<Users {...ICON} />}>
              팀 관리
            </SideLink>
          </li>
        ) : null}
      </ul>
    </li>
  );
}

/**
 * The frame of every signed-in screen: a sidebar (the banner landmark — brand,
 * where you are, the menu, leaving) and the page beside it with an optional
 * trail and actions. Teams are passed in, not fetched, so a page that already
 * asked GET /teams does not ask twice.
 */
// GET /teams failed: the team on screen is not known by name, so only its
// menu is drawn — [팀 관리] stays hidden, the server decides the rest.
function UnknownTeamNav({ teamId, weekOf }) {
  return (
    <ul className="mt-4 space-y-0.5">
      <li>
        <SideLink to={teamPaths.conti(teamId, weekOf)} icon={<ListOrdered {...ICON} />}>
          콘티
        </SideLink>
      </li>
      <li>
        <SideLink to={teamPaths.library(teamId)} icon={<Archive {...ICON} />}>
          보관함
        </SideLink>
      </li>
    </ul>
  );
}

export default function AppShell({
  teams = [],
  currentTeam = null,
  teamId = null,
  role = null,
  weekOf,
  crumb = null,
  actions = null,
  children,
}) {
  // Below md the sidebar is a drawer. A tapped link closes it, so the page it
  // leads to is not left behind the open drawer.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const handleSidebarClick = (event) => {
    if (event.target instanceof Element && event.target.closest("a")) setDrawerOpen(false);
  };
  useEffect(() => {
    if (!drawerOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [drawerOpen]);

  return (
    <div className="flex h-full flex-col bg-bg text-ink md:grid md:grid-cols-[232px_1fr]">
      {drawerOpen ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-30 bg-black/30 md:hidden"
          onClick={() => setDrawerOpen(false)}
        />
      ) : null}
      <header
        id="app-sidebar"
        onClick={handleSidebarClick}
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex w-[264px] flex-col gap-1 bg-bg px-2 py-3 transition-transform",
          "md:static md:z-auto md:h-full md:min-h-0 md:w-auto md:translate-x-0 md:transition-none",
          drawerOpen ? "translate-x-0 shadow-lg" : "max-md:invisible max-md:-translate-x-full"
        )}
      >
        <div className="flex h-8 items-center gap-2 px-2">
          <span
            aria-hidden="true"
            className="inline-flex size-5 items-center justify-center rounded-sm bg-ink text-meta font-medium text-bg"
          >
            H
          </span>
          <span className="font-medium text-ink">hymn</span>
          <button
            type="button"
            aria-label="메뉴 닫기"
            onClick={() => setDrawerOpen(false)}
            className="ml-auto inline-flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-hover md:hidden"
          >
            <X {...ICON} />
          </button>
        </div>

        <nav
          aria-label="주 메뉴"
          className="flex flex-col gap-0.5 md:mt-3 md:flex-1 md:overflow-y-auto"
        >
          <SideLink to="/" icon={<House {...ICON} />} end>
            메인
          </SideLink>
          <SideLink to="/board" icon={<MessageSquare {...ICON} />}>
            게시판
          </SideLink>
          {teams.length > 0 ? (
            <>
              <p className="mt-4 px-2 pb-1 text-meta text-muted">내 팀</p>
              <ul className="space-y-1">
                {teams.map((team) => (
                  <TeamNav
                    key={team.id}
                    team={team}
                    current={currentTeam?.id === team.id}
                    role={currentTeam?.id === team.id ? role : null}
                    weekOf={weekOf}
                  />
                ))}
              </ul>
            </>
          ) : null}
          {currentTeam === null && teamId ? (
            <UnknownTeamNav teamId={teamId} weekOf={weekOf} />
          ) : null}
        </nav>

        <div className="flex flex-col gap-0.5 border-t border-line pt-2">
          <SideLink to="/account" icon={<User {...ICON} />}>
            마이페이지
          </SideLink>
          <ThemeToggle />
          <button
            type="button"
            onClick={logout}
            className="flex h-8 items-center gap-2 rounded-md px-2 text-body text-ink-2 hover:bg-hover hover:text-ink"
          >
            <LogOut {...ICON} />
            로그아웃
          </button>
        </div>
      </header>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col md:pt-2 md:pr-2">
        <div className="flex h-12 items-center gap-2 border-b border-line px-2 md:hidden">
          <button
            type="button"
            aria-label="메뉴 열기"
            aria-expanded={drawerOpen}
            aria-controls="app-sidebar"
            onClick={() => setDrawerOpen(true)}
            className="inline-flex size-8 items-center justify-center rounded-md text-ink-2 hover:bg-hover"
          >
            <Menu {...ICON} />
          </button>
          <span className="font-medium text-ink">hymn</span>
        </div>
        <div className="flex min-h-0 flex-1 flex-col bg-panel md:rounded-t-lg md:border md:border-b-0 md:border-line">
          {crumb || actions ? (
            <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
              <div className="flex min-w-0 items-center gap-2 text-body">{crumb}</div>
              {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
            </div>
          ) : null}
          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>
        </div>
      </div>
    </div>
  );
}

export { TeamAvatar };
