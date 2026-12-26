import {
  Archive,
  ChevronLeft,
  House,
  ListOrdered,
  LogOut,
  MessageSquare,
  User,
  Users,
} from "lucide-react";
import { useState } from "react";
import { Link, NavLink } from "react-router-dom";

import { logout } from "../api/client";
import { useOpeningDay } from "../features/team/hooks/use-opening-day";
import { getSeenTeams, rememberedTeamId } from "../lib/last-team";
import { pickTabTeam } from "../lib/mobile-nav";
import { findTeam, roleLabel, teamPaths } from "../lib/teams";
import { useIsNarrow } from "../lib/use-is-narrow";
import { cn } from "../lib/utils";
import TabBar from "./tab-bar";
import TeamAvatar from "./team-avatar";
import TeamSwitcher from "./team-switcher";
import ThemeToggle from "./theme-toggle";
import { TopBarSlotContext } from "./top-bar-slot";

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

// Only the team on screen is opened up. The others are one link each, to
// their conti, so a menu item like [보관함] always means this team's.
function TeamNav({ team, current, contiDay, role }) {
  if (!current) {
    return (
      <li>
        <Link
          to={teamPaths.conti(team.id, contiDay)}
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
          <SideLink to={teamPaths.conti(team.id, contiDay)} icon={<ListOrdered {...ICON} />}>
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

// GET /teams failed: the team on screen is not known by name, so only its
// menu is drawn — [팀 관리] stays hidden, the server decides the rest.
function UnknownTeamNav({ teamId, contiDay }) {
  return (
    <ul className="mt-4 space-y-0.5">
      <li>
        <SideLink to={teamPaths.conti(teamId, contiDay)} icon={<ListOrdered {...ICON} />}>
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

function Sidebar({ teams, currentTeam, teamId, role, openingDayFor }) {
  return (
    <header className="flex h-full min-h-0 flex-col gap-1 bg-bg px-2 py-3">
      <div className="flex h-8 items-center gap-2 px-2">
        <span
          aria-hidden="true"
          className="inline-flex size-5 items-center justify-center rounded-sm bg-ink text-meta font-medium text-bg"
        >
          H
        </span>
        <span className="font-medium text-ink">hymn</span>
      </div>

      <nav aria-label="주 메뉴" className="mt-3 flex flex-1 flex-col gap-0.5 overflow-y-auto">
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
                  contiDay={openingDayFor(team)}
                />
              ))}
            </ul>
          </>
        ) : null}
        {currentTeam === null && teamId ? (
          <UnknownTeamNav teamId={teamId} contiDay={openingDayFor(null)} />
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
  );
}

function TopBar({ teams, team, openingDayFor, crumb, backToMy, back, slotRef }) {
  return (
    <header className="flex h-[52px] shrink-0 items-center border-b border-line bg-panel px-2">
      {backToMy ? (
        <Link
          to="/my"
          aria-label="마이로 돌아가기"
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink-2 active:bg-hover"
        >
          <ChevronLeft aria-hidden="true" className="size-5" strokeWidth={1.5} />
        </Link>
      ) : null}
      {back ? (
        <button
          type="button"
          aria-label={back.label}
          onClick={back.onBack}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink-2 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover"
        >
          <ChevronLeft aria-hidden="true" className="size-5" strokeWidth={1.5} />
        </button>
      ) : null}
      {team ? (
        <TeamSwitcher teams={teams} team={team} openingDayFor={openingDayFor} />
      ) : (
        <div className="flex min-w-0 items-center gap-2 px-2 text-title">{crumb}</div>
      )}
      <div ref={slotRef} className="ml-auto flex shrink-0" />
    </header>
  );
}

/**
 * The frame of every signed-in screen. From md up: a sidebar (the banner
 * landmark — brand, where you are, the menu, leaving) and the page beside it
 * with an optional trail and actions. Below md: one line on top, the page, and
 * the tab bar. Teams are passed in, not fetched, so a page that already asked
 * GET /teams does not ask twice.
 *
 * `teamId` is the team in the address while it is not known by name: the list
 * is still loading, or could not be read.
 *
 * `back` ({ label, onBack }) is for a page that has a screen of its own open
 * below md: the top bar gets a back button, and tapping the tab the page is
 * already on does the same.
 */
export default function AppShell({
  teams = [],
  teamsStatus = "ready",
  currentTeam = null,
  teamId = null,
  role = null,
  crumb = null,
  actions = null,
  backToMy = false,
  back = null,
  children,
}) {
  const isNarrow = useIsNarrow();
  const openingDayFor = useOpeningDay();
  const [topBarSlot, setTopBarSlot] = useState(null);
  const isLoading = teamsStatus === "loading";

  const knownTeams = isLoading ? getSeenTeams() : teams;
  const shownTeam = currentTeam ?? findTeam(knownTeams, teamId);
  // A team only the address names is taken at its word, as in UnknownTeamNav.
  const unknownTeamId = shownTeam ? null : teamId;
  const tabTeam = unknownTeamId ? null : pickTabTeam(knownTeams, shownTeam, rememberedTeamId());

  // One tree for both widths, with the parts around <main> switched on and off
  // in place: crossing 768px must not remount the page and drop what was typed.
  return (
    <div
      className={cn(
        "h-full bg-bg text-ink",
        isNarrow ? "flex flex-col" : "grid grid-cols-[232px_1fr]"
      )}
    >
      {isNarrow ? null : (
        <Sidebar
          teams={teams}
          currentTeam={currentTeam}
          teamId={isLoading ? null : teamId}
          role={role}
          openingDayFor={openingDayFor}
        />
      )}

      <div className={cn("flex min-h-0 min-w-0 flex-1 flex-col", !isNarrow && "pt-2 pr-2")}>
        {isNarrow ? (
          <TopBar
            teams={knownTeams}
            team={shownTeam}
            openingDayFor={openingDayFor}
            crumb={crumb}
            backToMy={backToMy}
            back={back}
            slotRef={setTopBarSlot}
          />
        ) : null}
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col bg-panel",
            !isNarrow && "rounded-t-lg border border-b-0 border-line"
          )}
        >
          {(!isNarrow && crumb) || actions ? (
            <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
              {isNarrow ? null : (
                <div className="flex min-w-0 items-center gap-2 text-body">{crumb}</div>
              )}
              {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
            </div>
          ) : null}
          <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            <TopBarSlotContext value={topBarSlot}>{children}</TopBarSlotContext>
          </main>
        </div>
      </div>

      {isNarrow ? (
        <TabBar
          teamId={unknownTeamId ?? tabTeam?.id ?? null}
          showLibrary={tabTeam?.role !== "member"}
          contiDay={openingDayFor(tabTeam)}
          onReselect={back?.onBack}
        />
      ) : null}
    </div>
  );
}
