/** Query key that carries an invite code between /login and /signup. */
export const INVITE_QUERY_KEY = "join";

// Looser than the alphabet the server mints from, on purpose: this only keeps
// the value safe inside a path and a query. Whether it is a code is the server's
// call (403).
const INVITE_CODE_PATTERN = /^[a-z0-9]{1,16}$/;

export function parseInviteCode(raw: string | null | undefined): string | null {
  const code = (raw ?? "").trim().toLowerCase();
  return INVITE_CODE_PATTERN.test(code) ? code : null;
}

export function inviteCodeFromSearch(search: string): string | null {
  return parseInviteCode(new URLSearchParams(search).get(INVITE_QUERY_KEY));
}

/** The code of an invite link's own path (/join/<code>), or null anywhere else. */
export function inviteCodeFromPath(pathname: string): string | null {
  return parseInviteCode(/^\/join\/([^/]+)\/?$/i.exec(pathname)?.[1]);
}

export function withInvite(path: "/login" | "/signup", code: string | null): string {
  return code ? `${path}?${INVITE_QUERY_KEY}=${code}` : path;
}

/** Where a finished login or signup goes. The join itself happens over there. */
export function afterAuthPath(code: string | null): string {
  return code ? `/join/${code}` : "/";
}

export function inviteLink(origin: string, code: string): string {
  return `${origin}/join/${code}`;
}

/**
 * Where a successful or already-member join lands: the main page, whose team
 * cards show the new team. The arguments name what a per-team destination would
 * need, so a change of mind stays inside this function.
 */
export const afterJoinPath: (teamId: string | null, weekOf: string) => string = () => "/";
