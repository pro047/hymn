import type { Team } from "../api/teams";
import { isAuthenticated } from "./auth-storage";

const LAST_TEAM_KEY = "hymn_last_team";

// The last GET /teams answer of this document. Every screen asks again on
// mount; until it hears back, the tabs are drawn from this so that they do not
// shift under a thumb on each tab change.
let seenTeams: Team[] = [];

export function noteSeenTeams(teams: Team[]): void {
  if (isAuthenticated()) seenTeams = teams;
}

export function getSeenTeams(): Team[] {
  return seenTeams;
}

export function rememberedTeamId(): string | null {
  try {
    return localStorage.getItem(LAST_TEAM_KEY);
  } catch {
    return null;
  }
}

// Nothing is written once signed out: a team list that answers after logout
// would otherwise bring back what logout has just removed.
export function rememberTeam(teamId: string): void {
  try {
    if (isAuthenticated()) localStorage.setItem(LAST_TEAM_KEY, teamId);
  } catch {
    // Blocked or full storage: the team is just not remembered.
  }
}

export function forgetTeam(): void {
  seenTeams = [];
  try {
    localStorage.removeItem(LAST_TEAM_KEY);
  } catch {
    // Blocked storage never held it.
  }
}
