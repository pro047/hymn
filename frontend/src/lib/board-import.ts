import type { ImportPlan } from "../api/board";
import { sundayOnOrBefore } from "./board-post";

export type ImportRow =
  | { kind: "existing"; scoreId: string; title: string }
  | { kind: "post"; orderNo: number; title: string; status: "library" | "blank" };

type ImportBody = {
  week_of: string;
  order: ({ score_id: string } | { post_order_no: number })[] | null;
};

export function importableSongs(plan: ImportPlan): ImportPlan["songs"] {
  return plan.songs.filter((song) => song.status !== "skip");
}

export function skippedCount(plan: ImportPlan): number {
  return plan.songs.length - importableSongs(plan).length;
}

/** The week's own songs first, then the brought-in ones in the post's order. */
export function initialImportRows(plan: ImportPlan): ImportRow[] {
  const existing: ImportRow[] = plan.existing.map((song) => ({
    kind: "existing",
    scoreId: song.scoreId,
    title: song.title,
  }));
  const incoming: ImportRow[] = [];
  for (const song of importableSongs(plan)) {
    if (song.status === "skip") continue;
    incoming.push({ kind: "post", orderNo: song.orderNo, title: song.title, status: song.status });
  }
  return [...existing, ...incoming];
}

/** Only brought-in songs move; the week's own order is not this dialog's to change. */
export function moveImportRow(rows: ImportRow[], from: number, to: number): ImportRow[] {
  if (from < 0 || from >= rows.length || to < 0 || to >= rows.length) return rows;
  if (rows[from].kind === "existing") return rows;
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** Always the order shown: on an empty week too, or a move made there is lost. */
export function toImportBody(weekOf: string, rows: ImportRow[]): ImportBody {
  return {
    week_of: weekOf,
    order: rows.map((row) =>
      row.kind === "existing" ? { score_id: row.scoreId } : { post_order_no: row.orderNo }
    ),
  };
}

export function canImport(state: {
  planStatus: "loading" | "ready" | "error";
  importableCount: number;
  submitting: boolean;
}): boolean {
  return state.planStatus === "ready" && state.importableCount > 0 && !state.submitting;
}

/** The team and week the board's address fixes, or null when it names none this account leads. */
export function importTargetFrom(
  search: URLSearchParams,
  leaderTeamIds: string[]
): { teamId: string; weekOf: string } | null {
  const teamId = search.get("team");
  const week = search.get("week");
  if (!teamId || !week || !leaderTeamIds.includes(teamId)) return null;
  const weekOf = sundayOnOrBefore(week);
  return weekOf === null ? null : { teamId, weekOf };
}
