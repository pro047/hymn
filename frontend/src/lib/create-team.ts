import { z } from "zod";

import type { CreateTeamBody, Team } from "../api/teams";

const NAME_MAX_LENGTH = 255;
const REQUIRED_MESSAGE = "필수 입력 항목입니다.";
const tooLongMessage = (max: number) => `최대 ${max}자까지 입력할 수 있습니다.`;

// Same fold the server applies to a church name (ChurchName in schemas/auth.py):
// NFC plus stripping the BOM/zero-width set, so a name pasted from a filename
// or a chat is stored as the spelling it looks like.
const INVISIBLE_CHARS = /[\uFEFF\u200B-\u200D\u2060]/g;

export const normalizeChurchName = (raw: string) =>
  raw.replace(INVISIBLE_CHARS, "").normalize("NFC").trim();

// A kakao choice keeps the place's name and address only to draw the list and
// the confirmation line; neither is ever sent (Kakao's terms), which is why
// toCreateTeamBody below does not read them.
export type ChurchChoice =
  | { kind: "kakao"; placeId: string; placeUrl: string; label: string; address: string }
  | { kind: "manual"; name: string; address: string }
  | { kind: "existing"; churchId: string; churchName: string };

// GET /teams lists the oldest membership first, so the first team's church is
// the one the person has been with longest.
export function defaultChoiceFrom(teams: Team[]): ChurchChoice | null {
  const first = teams[0];
  if (!first) return null;
  return { kind: "existing", churchId: first.churchId, churchName: first.churchName };
}

// A kakao place's name is not copied into the church-name box: the person
// types the name their team uses, and that is the only name we keep.
export function initialChurchName(choice: ChurchChoice): string {
  if (choice.kind === "kakao") return "";
  if (choice.kind === "manual") return choice.name;
  return choice.churchName;
}

export function toCreateTeamBody(
  choice: ChurchChoice,
  churchName: string,
  teamName: string
): CreateTeamBody {
  const church: CreateTeamBody["church"] =
    choice.kind === "kakao"
      ? { kind: "kakao", place_id: choice.placeId, place_url: choice.placeUrl }
      : choice.kind === "manual"
        ? { kind: "manual", address: choice.address }
        : { kind: "existing", church_id: choice.churchId };
  return { church, church_name: churchName, team_name: teamName };
}

const requiredText = (max: number) =>
  z.string().trim().min(1, REQUIRED_MESSAGE).max(max, tooLongMessage(max));

const churchNameField = z
  .string()
  .transform(normalizeChurchName)
  .pipe(requiredText(NAME_MAX_LENGTH));

export const manualChurchSchema = z.object({
  name: churchNameField,
  address: requiredText(NAME_MAX_LENGTH),
});

export const teamDetailsSchema = z.object({
  church_name: churchNameField,
  team_name: requiredText(NAME_MAX_LENGTH),
});
