import type { Season } from "./board";

const API_BASE = import.meta.env.VITE_API_BASE_URL;

// Every data route lives under a team. The team id is a path segment, so it is
// encoded like weekOf: an id with `/` or `?` must not reshape the URL.
const teamBase = (teamId: string) => `${API_BASE}/teams/${encodeURIComponent(teamId)}`;

export const API_PATHS = {
  // The account's own teams and joining one: about the person, not one team.
  teams: `${API_BASE}/teams`,
  teamsJoin: `${API_BASE}/teams/join`,
  teamScores: (teamId: string) => `${teamBase(teamId)}/scores`,
  teamScore: (teamId: string, scoreId: string) => `${teamBase(teamId)}/scores/${scoreId}`,
  // Signs a PUT for a replacement file. Writes nothing — the score moves onto
  // the new key only when the PATCH above follows a successful upload.
  teamScoreFile: (teamId: string, scoreId: string) => `${teamBase(teamId)}/scores/${scoreId}/file`,
  // Reads what the editor opens with, writes a finished edit, and deletes one.
  // The GET hands back the *song's* image to draw on, not the edited sheet:
  // the edited one already has these markings painted in, so reopening it
  // would show every one of them twice.
  teamScoreEdit: (teamId: string, scoreId: string) => `${teamBase(teamId)}/scores/${scoreId}/edit`,
  // Signs a PUT for the flattened canvas. Like teamScoreFile, it writes nothing —
  // the week moves onto the new sheet only when the PUT above follows.
  teamScoreEditedFile: (teamId: string, scoreId: string) =>
    `${teamBase(teamId)}/scores/${scoreId}/edited-file`,
  // The library: every song of the team. POST files a song with no Sunday; a
  // Sunday gets one only through teamSongUsages.
  teamSongs: (teamId: string) => `${teamBase(teamId)}/songs`,
  // PATCH target for a library song: renames it and/or moves it onto a new file.
  teamSong: (teamId: string, songId: string) => `${teamBase(teamId)}/songs/${songId}`,
  // Signs a PUT for a song's replacement file. Writes nothing, like teamScoreFile.
  teamSongFile: (teamId: string, songId: string) => `${teamBase(teamId)}/songs/${songId}/file`,
  // POST places the song on a Sunday; GET answers the Sundays it was sung on.
  teamSongUsages: (teamId: string, songId: string) => `${teamBase(teamId)}/songs/${songId}/usages`,
  // The address goes in the query string, so it must be escaped: `+` and `&` are
  // legal in a local part and would otherwise be read as syntax.
  authCheckEmail: (email: string) =>
    `${API_BASE}/auth/check-email?email=${encodeURIComponent(email)}`,
  // The query is free text (Korean, spaces, `&`), so it is escaped like the address above.
  churchSearch: (query: string) => `${API_BASE}/churches/search?query=${encodeURIComponent(query)}`,
  authLogin: `${API_BASE}/auth/login`,
  authSignup: `${API_BASE}/auth/signup`,
  // Kept for the key set, unused by the web: it answers 409 for an account on
  // more than one team, so the roles come from GET /teams instead.
  authMe: `${API_BASE}/auth/me`,
  authPassword: `${API_BASE}/auth/password`,
  authWithdraw: `${API_BASE}/auth/withdraw`,
  // GET reads, PUT sets. The person's, so no team in the path.
  authNickname: `${API_BASE}/auth/nickname`,
  // Both live behind PASSWORD_RESET_ENABLED on the server, so a deployment
  // without that flag answers 404 here rather than 202/204.
  authPasswordResetRequest: `${API_BASE}/auth/password-reset/request`,
  authPasswordResetConfirm: `${API_BASE}/auth/password-reset/confirm`,
  authRefresh: `${API_BASE}/auth/refresh`,
  authLogout: `${API_BASE}/auth/logout`,
  // week_of is a path segment. The server normalizes it to the Sunday of that
  // week (routes/conti.py:43,78,110), so it is not normalized here too —
  // only encoded, leaving format validation to the server.
  teamWeekConti: (teamId: string, weekOf: string) =>
    `${teamBase(teamId)}/weeks/${encodeURIComponent(weekOf)}/conti`,
  teamWeekContiOrder: (teamId: string, weekOf: string) =>
    `${teamBase(teamId)}/weeks/${encodeURIComponent(weekOf)}/conti/order`,
  teamWeekPdf: (teamId: string, weekOf: string) =>
    `${teamBase(teamId)}/weeks/${encodeURIComponent(weekOf)}/pdf`,
  // POST target for sharing a week. Under the team: the server copies that team's week.
  teamContiPosts: (teamId: string) => `${teamBase(teamId)}/conti-posts`,
  // The week is a path segment, not a query: every team URL is query-free.
  teamContiPostImportPlan: (teamId: string, postId: string, weekOf: string) =>
    `${teamBase(teamId)}/conti-posts/${encodeURIComponent(postId)}/import-plan/${encodeURIComponent(weekOf)}`,
  teamContiPostImport: (teamId: string, postId: string) =>
    `${teamBase(teamId)}/conti-posts/${encodeURIComponent(postId)}/import`,
  teamJoinCode: (teamId: string) => `${teamBase(teamId)}/join-code`,
  teamMembers: (teamId: string) => `${teamBase(teamId)}/members`,
  teamLeaderHandover: (teamId: string) => `${teamBase(teamId)}/leader-handover`,
  // Reading the board belongs to no team, so there is no team in the path.
  contiPosts: (year: number, month: number, season?: Season | null) => {
    const query = new URLSearchParams({ year: String(year), month: String(month) });
    if (season) query.set("season", season);
    return `${API_BASE}/conti-posts?${query}`;
  },
  // GET: the caller's own posts. Fixed path, declared before /{post_id} on the server.
  contiPostsMine: `${API_BASE}/conti-posts/mine`,
  // DELETE reuses this address — the same one the detail GET reads.
  contiPost: (postId: string) => `${API_BASE}/conti-posts/${encodeURIComponent(postId)}`,
  contiPostReports: (postId: string) =>
    `${API_BASE}/conti-posts/${encodeURIComponent(postId)}/reports`,
};
