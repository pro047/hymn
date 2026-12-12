import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  fetchTeamJoinCode,
  fetchTeamMembers,
  handOverLeadership,
  rotateTeamJoinCode,
  type TeamMember,
} from "../api/teams";
import InviteLinkCopy from "../components/invite-link-copy";
import JoinCodeDisplay from "../components/join-code-display";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { getAccessToken } from "../lib/auth-storage";
import { alertMessageOf, type ApiError } from "../lib/api-error";
import { upcomingSundayOf } from "../lib/dates";
import { joinedDateLabel, roleLabel, teamPaths, userIdFromAccessToken } from "../lib/teams";

const ROTATE_CONFIRM_MESSAGE =
  "초대 코드를 재발급하면 지금 코드는 즉시 사용할 수 없습니다. 계속할까요?";

const handoverConfirmMessage = (name: string) =>
  `${name}님에게 인도자를 넘기면 나는 팀원이 되어 팀 관리 · 곡 올리기를 할 수 없습니다. 계속할까요?`;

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
  const [handingOverTo, setHandingOverTo] = useState<string | null>(null);
  const [handoverError, setHandoverError] = useState<ApiError | null>(null);
  const navigate = useNavigate();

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

  const handleHandover = async (member: TeamMember) => {
    if (handingOverTo !== null) return;
    // The caller cannot take this back: only the new leader can hand it over again.
    if (!window.confirm(handoverConfirmMessage(member.name))) return;

    setHandoverError(null);
    setHandingOverTo(member.userId);
    const outcome = await handOverLeadership(teamId, member.userId);

    if (!outcome.ok) {
      setHandingOverTo(null);
      setHandoverError(outcome.error);
      return;
    }
    // This page is the leader's. Leaving for the conti mounts that route's own
    // TeamLayout, which reads the roles again.
    navigate(teamPaths.conti(teamId, upcomingSundayOf()), { replace: true });
  };

  // Display only: the signature is not checked, and nothing here decides what
  // the caller may do.
  const myUserId = userIdFromAccessToken(getAccessToken());
  const rotateMessage = alertMessageOf(rotateError);
  const handoverMessage = alertMessageOf(handoverError);

  return (
    <div className="mx-auto w-full max-w-md px-4 py-8">
      <Card className="border-line">
        <CardContent className="space-y-4 pt-6">
          <div className="space-y-1">
            <h1 id="team-code-label" className="text-title font-medium text-ink-2">
              팀 초대 코드
            </h1>
            {team ? (
              <p className="text-meta text-muted">{`${team.name} · ${team.churchName}`}</p>
            ) : null}
          </div>

          {isLoading ? (
            <p className="text-meta text-muted">불러오는 중...</p>
          ) : code ? (
            <>
              <JoinCodeDisplay code={code} labelledBy="team-code-label" />
              <InviteLinkCopy code={code} />
              <p className="text-meta text-muted">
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

          <section className="space-y-2 border-t border-line pt-4">
            {members ? (
              <>
                <h2 className="text-body font-medium text-ink-2">{`팀원 ${members.length}명`}</h2>
                <ul className="space-y-2">
                  {members.map((member) => (
                    <li key={member.userId} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className="font-medium text-ink">{member.name}</span>
                      {member.userId === myUserId ? <span className="text-muted">(나)</span> : null}
                      <span className="rounded-full border border-line px-2 py-0.5 text-meta text-ink-2">
                        {roleLabel(member.role)}
                      </span>
                      <span className="text-meta text-muted">
                        {`${joinedDateLabel(member.joinedAt)} 합류`}
                      </span>
                      {member.role === "member" && member.userId !== myUserId ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="ml-auto"
                          aria-label={`${member.name}님에게 인도자 넘기기`}
                          onClick={() => handleHandover(member)}
                          disabled={handingOverTo !== null}
                        >
                          {handingOverTo === member.userId ? "넘기는 중..." : "인도자 넘기기"}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {handoverMessage ? (
                  <Alert variant="destructive">
                    <AlertTitle>인도자 넘기기 실패</AlertTitle>
                    <AlertDescription>{handoverMessage}</AlertDescription>
                  </Alert>
                ) : null}
              </>
            ) : membersError ? (
              <Alert variant="destructive">
                <AlertTitle>팀원 목록 실패</AlertTitle>
                <AlertDescription>{alertMessageOf(membersError)}</AlertDescription>
              </Alert>
            ) : (
              <p className="text-meta text-muted">팀원을 불러오는 중...</p>
            )}
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
