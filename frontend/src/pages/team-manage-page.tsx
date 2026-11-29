import { useEffect, useState } from "react";

import {
  fetchTeamJoinCode,
  fetchTeamMembers,
  rotateTeamJoinCode,
  type TeamMember,
} from "../api/teams";
import JoinCodeDisplay from "../components/join-code-display";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { getAccessToken } from "../lib/auth-storage";
import { alertMessageOf, type ApiError } from "../lib/api-error";
import { joinedDateLabel, roleLabel, userIdFromAccessToken } from "../lib/teams";

const ROTATE_CONFIRM_MESSAGE =
  "초대 코드를 재발급하면 지금 코드는 즉시 사용할 수 없습니다. 계속할까요?";

type TeamManagePageProps = {
  teamId: string;
  /** Null when the list of teams could not be read; the page still works. */
  team: { name: string; churchName: string } | null;
};

/**
 * The leader's side of a team: its invite code, and who is on it.
 *
 * Who may open the page is team-routes' business. The code and the member list
 * come from the team's own routes, never /auth/me — that answers 409 for an
 * account on more than one team. The server stays the gate on all of it.
 */
export default function TeamManagePage({ teamId, team }: TeamManagePageProps) {
  const [code, setCode] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<ApiError | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRotating, setIsRotating] = useState(false);
  const [rotateError, setRotateError] = useState<ApiError | null>(null);
  const [members, setMembers] = useState<TeamMember[] | null>(null);
  const [membersError, setMembersError] = useState<ApiError | null>(null);

  useEffect(() => {
    let active = true;
    fetchTeamJoinCode(teamId).then((outcome) => {
      // The request outlived the page; setting state now would be a write to a
      // component nobody is looking at.
      if (!active) return;
      if (outcome.ok) setCode(outcome.code);
      else setCodeError(outcome.error);
      setIsLoading(false);
    });
    fetchTeamMembers(teamId).then((outcome) => {
      if (!active) return;
      if (outcome.ok) setMembers(outcome.members);
      else setMembersError(outcome.error);
    });
    return () => {
      active = false;
    };
  }, [teamId]);

  const handleRotate = async () => {
    if (isRotating) return;
    // Irreversible and immediate: everyone holding the old code loses access
    // the moment this succeeds, so it is worth one deliberate confirmation.
    if (!window.confirm(ROTATE_CONFIRM_MESSAGE)) return;

    setRotateError(null);
    setIsRotating(true);
    const outcome = await rotateTeamJoinCode(teamId);
    setIsRotating(false);

    if (!outcome.ok) {
      setRotateError(outcome.error);
      return;
    }
    setCode(outcome.code);
  };

  // Display only: the signature is not checked, and nothing here decides what
  // the caller may do.
  const myUserId = userIdFromAccessToken(getAccessToken());
  const rotateMessage = alertMessageOf(rotateError);

  return (
    <div className="mx-auto w-full max-w-md px-4 py-8">
      <Card className="border-stone-200">
        <CardContent className="space-y-4 pt-6">
          <div className="space-y-1">
            <h1 id="team-code-label" className="text-[15px] font-medium text-stone-800">
              팀 초대 코드
            </h1>
            {team ? (
              <p className="text-[12px] text-stone-500">{`${team.name} · ${team.churchName}`}</p>
            ) : null}
          </div>

          {isLoading ? (
            <p className="text-[12px] text-stone-500">불러오는 중...</p>
          ) : code ? (
            <>
              <JoinCodeDisplay code={code} labelledBy="team-code-label" />
              <p className="text-[12px] text-stone-500">
                이 코드를 가진 사람은 누구나 이 팀에 팀원으로 합류할 수 있습니다. 외부에 노출됐다면
                재발급해 주세요.
              </p>
              {rotateMessage ? (
                <Alert variant="destructive">
                  <AlertTitle>재발급 실패</AlertTitle>
                  <AlertDescription>{rotateMessage}</AlertDescription>
                </Alert>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={handleRotate}
                disabled={isRotating}
              >
                {isRotating ? "재발급 중..." : "초대 코드 재발급"}
              </Button>
            </>
          ) : (
            <Alert variant="destructive">
              <AlertTitle>불러오기 실패</AlertTitle>
              <AlertDescription>
                {alertMessageOf(codeError) || "초대 코드를 불러오지 못했습니다."}
              </AlertDescription>
            </Alert>
          )}

          <section className="space-y-2 border-t border-stone-200 pt-4">
            {members ? (
              <>
                <h2 className="text-[13px] font-medium text-stone-800">{`팀원 ${members.length}명`}</h2>
                <ul className="space-y-2">
                  {members.map((member) => (
                    <li key={member.userId} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium text-stone-900">{member.name}</span>
                      {member.userId === myUserId ? (
                        <span className="text-stone-500">(나)</span>
                      ) : null}
                      <span className="rounded-full border border-stone-200 px-2 py-0.5 text-[11px] text-stone-600">
                        {roleLabel(member.role)}
                      </span>
                      <span className="text-[12px] text-stone-500">
                        {`${joinedDateLabel(member.joinedAt)} 합류`}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : membersError ? (
              <Alert variant="destructive">
                <AlertTitle>팀원 목록 실패</AlertTitle>
                <AlertDescription>{alertMessageOf(membersError)}</AlertDescription>
              </Alert>
            ) : (
              <p className="text-[12px] text-stone-500">팀원을 불러오는 중...</p>
            )}
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
