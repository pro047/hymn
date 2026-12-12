import { z } from "zod";

// Mirrors WITHDRAW_CONFIRM_PHRASE in backend/src/app/schemas/auth.py.
export const WITHDRAW_CONFIRM_PHRASE = "탈퇴";

// Not trimmed: the server compares the exact string, so trimming here would
// enable a button whose request is then refused.
export function isWithdrawConfirmed(input: string): boolean {
  return input === WITHDRAW_CONFIRM_PHRASE;
}

export type BlockingTeam = {
  id: string;
  name: string;
  churchName: string;
  reason: "leader_handover_required" | "protected_team";
};

const refusalSchema = z.object({
  detail: z.object({
    blocking_teams: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        church_name: z.string(),
        reason: z.enum(["leader_handover_required", "protected_team"]),
      })
    ),
  }),
});

/** The teams a 409 body names, or null when the body is not that refusal. */
export function parseBlockingTeams(payload: unknown): BlockingTeam[] | null {
  const parsed = refusalSchema.safeParse(payload);
  if (!parsed.success) return null;
  return parsed.data.detail.blocking_teams.map(({ id, name, church_name, reason }) => ({
    id,
    name,
    churchName: church_name,
    reason,
  }));
}

export function teamLabel(team: BlockingTeam): string {
  return `${team.churchName} ${team.name}`.trim();
}

export function blockingTeamMessage(team: BlockingTeam): string {
  return team.reason === "leader_handover_required"
    ? `${teamLabel(team)}의 인도자를 넘긴 뒤 탈퇴할 수 있습니다.`
    : `${teamLabel(team)}은 교회 태블릿이 악보를 보는 팀이라 탈퇴로 지울 수 없습니다.`;
}

export function teamManagePath(teamId: string): string {
  return `/teams/${encodeURIComponent(teamId)}/manage`;
}
