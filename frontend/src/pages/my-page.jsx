import { Link } from "react-router-dom";

import { logout } from "../api/client";
import RowChevron from "../components/row-chevron";
import { GROUP_CLASS, GROUP_HEADING_CLASS, GROUP_ROW_CLASS } from "../lib/group-styles";
import { getSeenTeams, rememberedTeamId } from "../lib/last-team";
import { LEGAL_PATHS } from "../lib/legal";
import { pickTabTeam } from "../lib/mobile-nav";
import { teamPaths } from "../lib/teams";
import { useTheme } from "../lib/use-theme";
import { cn } from "../lib/utils";

function Group({ children }) {
  return <div className={GROUP_CLASS}>{children}</div>;
}

function MenuLink({ to, children }) {
  return (
    <Link to={to} className={GROUP_ROW_CLASS}>
      {children}
      <RowChevron />
    </Link>
  );
}

function NewTabLink({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={GROUP_ROW_CLASS}>
      {children}
      <RowChevron />
    </a>
  );
}

function DarkModeSwitch() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      onClick={toggleTheme}
      className={GROUP_ROW_CLASS}
    >
      다크 모드
      <span
        aria-hidden="true"
        className={cn(
          "flex h-6 w-10 shrink-0 items-center rounded-full p-0.5",
          isDark ? "justify-end bg-accent" : "bg-line-2"
        )}
      >
        <span className="size-5 rounded-full bg-on-accent" />
      </span>
    </button>
  );
}

/** What the wide sidebar keeps at its foot, as a screen of its own. */
export default function MyPage({ status, teams }) {
  const team = pickTabTeam(status === "loading" ? getSeenTeams() : teams, null, rememberedTeamId());

  return (
    <div className="min-h-full bg-bg px-4 py-3">
      {team?.role === "leader" ? (
        <>
          <h2 className={GROUP_HEADING_CLASS}>{team.name}</h2>
          <Group>
            <MenuLink to={teamPaths.manage(team.id)}>팀 관리</MenuLink>
          </Group>
        </>
      ) : null}
      <h2 className={GROUP_HEADING_CLASS}>계정</h2>
      <Group>
        <MenuLink to="/account">계정 설정</MenuLink>
        <MenuLink to="/account?tab=posts">내 글</MenuLink>
        <DarkModeSwitch />
      </Group>
      <Group>
        <NewTabLink href={LEGAL_PATHS.terms}>이용약관</NewTabLink>
        <NewTabLink href={LEGAL_PATHS.privacy}>개인정보 처리방침</NewTabLink>
      </Group>
      <Group>
        <button type="button" onClick={logout} className={GROUP_ROW_CLASS}>
          로그아웃
        </button>
      </Group>
    </div>
  );
}
