import type { Team } from "../api/teams";
import { findTeam, teamPaths } from "./teams";

// Pure rules of the narrow frame: which tab is lit, which team the tabs mean,
// and where picking another team leads.

export type TabKey = "conti" | "library" | "board" | "my";

const TEAM_SCREEN = /^\/teams\/[^/]+\/(conti|library|manage)(?:\/([^/]+))?\/?$/;
const MY_PATHS = ["/my", "/account", "/create-team"];

export function tabOf(pathname: string): TabKey | null {
  const screen = pathname.match(TEAM_SCREEN)?.[1];
  if (screen === "conti" || screen === "library") return screen;
  if (screen === "manage") return "my";
  const path = pathname.replace(/\/+$/, "");
  if (path === "") return "conti";
  if (path === "/board") return "board";
  return MY_PATHS.includes(path) ? "my" : null;
}

/** The team on screen, else the remembered one if still mine, else the first. */
export function pickTabTeam(
  teams: Team[],
  currentTeam: Team | null,
  rememberedId: string | null
): Team | null {
  return currentTeam ?? findTeam(teams, rememberedId ?? undefined) ?? teams[0] ?? null;
}

/**
 * The same kind of screen in another team. A conti opens on that team's own
 * nearest service (`contiDay`), and so does a screen its members may not see.
 */
export function teamSwitchPath(pathname: string, team: Team, contiDay: string): string {
  const screen = pathname.match(TEAM_SCREEN)?.[1];
  if (team.role === "leader" && screen === "library") return teamPaths.library(team.id);
  if (team.role === "leader" && screen === "manage") return teamPaths.manage(team.id);
  return teamPaths.conti(team.id, contiDay);
}
