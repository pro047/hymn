import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  fetchTeamJoinCode,
  fetchTeamMembers,
  handOverLeadership,
  rotateTeamJoinCode,
  type TeamMember,
} from "../api/teams";
import ActionMenu from "../components/action-menu";
import InviteLinkCopy from "../components/invite-link-copy";
import JoinCodeDisplay from "../components/join-code-display";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { useOpeningDay } from "../features/team/hooks/use-opening-day";
import { getAccessToken } from "../lib/auth-storage";
import { alertMessageOf, type ApiError } from "../lib/api-error";
import { GROUP_CLASS, GROUP_HEADING_CLASS, GROUP_ROW_CLASS } from "../lib/group-styles";
import { joinedDateLabel, roleLabel, teamPaths, userIdFromAccessToken } from "../lib/teams";
import { useIsNarrow } from "../lib/use-is-narrow";

const ROTATE_CONFIRM_MESSAGE =
  "초대 코드를 재발급하면 지금 코드는 즉시 사용할 수 없습니다. 계속할까요?";

const handoverConfirmMessage = (name: string) =>
  `${name}님에게 인도자를 넘기면 나는 팀원이 되어 팀 관리 · 곡 올리기를 할 수 없습니다. 계속할까요?`;

type TeamManagePageProps = {
  teamId: string;
  /** Null when the list of teams could not be read; the page still works. */
  team: { name: string; churchName: string; nextContiDate?: string | null } | null;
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
  const isNarrow = useIsNarrow();
  const openingDayFor = useOpeningDay();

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
    navigate(teamPaths.conti(teamId, openingDayFor(team)), { replace: true });
  };

  // Display only: the signature is not checked, and nothing here decides what
  // the caller may do.
  const myUserId = userIdFromAccessToken(getAccessToken());
  const canReceiveLead = (member: TeamMember) =>
    member.role === "member" && member.userId !== myUserId;
  const rotateLabel = isRotating ? "재발급 중..." : "초대 코드 재발급";
  const rotateMessage = alertMessageOf(rotateError);
  const handoverMessage = alertMessageOf(handoverError);

  // The same words at both widths; only what surrounds them differs.
  const loadFailure = (
    <Alert variant="destructive">
      <AlertTitle>불러오기 실패</AlertTitle>
      <AlertDescription>
        {alertMessageOf(codeError) || "초대 코드를 불러오지 못했습니다."}
      </AlertDescription>
    </Alert>
  );
  const rotateFailure = rotateMessage ? (
    <Alert variant="destructive">
      <AlertTitle>재발급 실패</AlertTitle>
      <AlertDescription>{rotateMessage}</AlertDescription>
    </Alert>
  ) : null;
  const membersFailure = (
    <Alert variant="destructive">
      <AlertTitle>팀원 목록 실패</AlertTitle>
      <AlertDescription>{alertMessageOf(membersError)}</AlertDescription>
    </Alert>
  );
  const handoverFailure = handoverMessage ? (
    <Alert variant="destructive">
      <AlertTitle>인도자 넘기기 실패</AlertTitle>
      <AlertDescription>{handoverMessage}</AlertDescription>
    </Alert>
  ) : null;
  const codeNote = (
    <p className="text-meta text-muted">
      이 코드를 가진 사람은 누구나 이 팀에 팀원으로 합류할 수 있습니다. 외부에 노출됐다면 재발급해
      주세요.
    </p>
  );

  if (isNarrow) {
    return (
      <div className="min-h-full bg-bg px-4 py-3">
        <section>
          <h2 id="team-code-label" className={GROUP_HEADING_CLASS}>
            팀 초대 코드
          </h2>
          <div className={GROUP_CLASS}>
            {isLoading ? (
              <p className="px-4 py-3 text-meta text-muted">불러오는 중...</p>
            ) : code ? (
              <>
                <div className="px-4 py-1.5">
                  <JoinCodeDisplay code={code} labelledBy="team-code-label" />
                </div>
                <div className="space-y-2 px-4 py-3">
                  <InviteLinkCopy code={code} primary />
                  {codeNote}
                </div>
                {rotateFailure ? <div className="px-4 py-3">{rotateFailure}</div> : null}
                <button
                  type="button"
                  className={GROUP_ROW_CLASS}
                  onClick={handleRotate}
                  disabled={isRotating}
                >
                  {rotateLabel}
                </button>
              </>
            ) : (
              <div className="px-4 py-3">{loadFailure}</div>
            )}
          </div>
        </section>

        <section>
          {members ? <h2 className={GROUP_HEADING_CLASS}>{`팀원 ${members.length}명`}</h2> : null}
          <div className={GROUP_CLASS}>
            {members ? (
              <>
                <ul className="divide-y divide-line">
                  {members.map((member) => (
                    <li
                      key={member.userId}
                      className="flex min-h-12 items-center gap-2 py-2 pr-1 pl-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="min-w-0 truncate text-title font-medium text-ink">
                            {member.name}
                          </span>
                          {member.userId === myUserId ? (
                            <span className="shrink-0 text-muted">(나)</span>
                          ) : null}
                          <span className="shrink-0 rounded-full border border-line px-2 py-0.5 text-meta text-ink-2">
                            {roleLabel(member.role)}
                          </span>
                        </div>
                        <p className="text-meta text-muted">{`${joinedDateLabel(member.joinedAt)} 합류`}</p>
                      </div>
                      <ActionMenu
                        label={`${member.name} 메뉴`}
                        title={member.name}
                        disabled={handingOverTo !== null}
                        items={
                          canReceiveLead(member)
                            ? [{ label: "인도자 넘기기", onSelect: () => handleHandover(member) }]
                            : []
                        }
                      />
                    </li>
                  ))}
                </ul>
                {handoverFailure ? <div className="px-4 py-3">{handoverFailure}</div> : null}
              </>
            ) : membersError ? (
              <div className="px-4 py-3">{membersFailure}</div>
            ) : (
              <p className="px-4 py-3 text-meta text-muted">팀원을 불러오는 중...</p>
            )}
          </div>
        </section>
      </div>
    );
  }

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
              {codeNote}
              {rotateFailure}
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={handleRotate}
                disabled={isRotating}
              >
                {rotateLabel}
              </Button>
            </>
          ) : (
            loadFailure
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
                      {canReceiveLead(member) ? (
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
                {handoverFailure}
              </>
            ) : membersError ? (
              membersFailure
            ) : (
              <p className="text-meta text-muted">팀원을 불러오는 중...</p>
            )}
          </section>
        </CardContent>
      </Card>
    </div>
  );
}
