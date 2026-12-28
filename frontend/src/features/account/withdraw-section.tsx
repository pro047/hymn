import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { withdrawAccount, type WithdrawOutcome } from "../../api/withdraw";
import { alertMessageOf } from "../../lib/api-error";
import { blockingTeamMessage, isWithdrawConfirmed, teamManagePath } from "../../lib/withdraw";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import SettingsSection from "../../components/settings-section";
import { GROUP_BLOCK_CLASS, GROUP_ROW_CLASS } from "../../lib/group-styles";
import { useIsNarrow } from "../../lib/use-is-narrow";

type Failure = Extract<WithdrawOutcome, { ok: false }>;

/**
 * The [탈퇴] section. Asks the server nothing until the confirmation is typed and
 * sent: which teams stand in the way is learned from the refusal.
 */
export default function WithdrawSection() {
  const navigate = useNavigate();
  const isNarrow = useIsNarrow();
  const [isConfirming, setIsConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [failure, setFailure] = useState<Failure | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const canSubmit = isWithdrawConfirmed(confirmation) && !isSubmitting;

  const handleCancel = () => {
    setIsConfirming(false);
    setConfirmation("");
    setFailure(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit) return;

    setFailure(null);
    setIsSubmitting(true);
    try {
      const outcome = await withdrawAccount();
      if (!outcome.ok) {
        setFailure(outcome);
        return;
      }
      // `replace` keeps Back from returning to a screen of a deleted account.
      navigate("/login", { replace: true });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <SettingsSection title="탈퇴" namedWhenNarrow={isConfirming}>
      {isConfirming ? (
        <form className={`space-y-4 ${GROUP_BLOCK_CLASS}`} onSubmit={handleSubmit}>
          <div className="space-y-1 text-meta text-muted">
            <p>되돌릴 수 없습니다.</p>
            <ul className="list-disc space-y-0.5 pl-5">
              <li>혼자 속한 팀은 팀과 그 팀의 곡·악보·콘티까지 함께 지워집니다.</li>
              <li>
                다른 팀원이 있는 팀에서는 내 소속만 빠지고, 내가 올린 곡·악보는 팀에 남습니다.
              </li>
              <li>
                게시판에 올린 콘티는 작성자 이름 없이 남습니다. 지우려면 탈퇴 전에 [내 글]에서
                삭제해 주세요.
              </li>
              <li>팀원이 있는 팀의 유일한 인도자라면 먼저 인도자를 넘겨야 합니다.</li>
            </ul>
          </div>
          <div className="space-y-2">
            <Label htmlFor="withdraw-confirm" className="text-muted">
              {"확인을 위해 '탈퇴'를 입력해 주세요"}
            </Label>
            <Input
              id="withdraw-confirm"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="off"
            />
          </div>

          {failure ? (
            <Alert variant="destructive">
              <AlertTitle>탈퇴 실패</AlertTitle>
              <AlertDescription>
                {failure.kind === "blocked" ? (
                  <ul className="space-y-2">
                    {failure.teams.map((team) => (
                      <li key={team.id}>
                        <p>{blockingTeamMessage(team)}</p>
                        {team.reason === "leader_handover_required" ? (
                          <Link
                            to={teamManagePath(team.id)}
                            className="font-medium underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                          >
                            팀 관리로 가기
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : (
                  alertMessageOf(failure.error)
                )}
              </AlertDescription>
            </Alert>
          ) : null}

          <div className="flex gap-2">
            <Button type="submit" variant="outline" className="text-danger" disabled={!canSubmit}>
              {isSubmitting ? "탈퇴 중..." : "탈퇴하기"}
            </Button>
            <Button type="button" variant="ghost" onClick={handleCancel} disabled={isSubmitting}>
              취소
            </Button>
          </div>
        </form>
      ) : isNarrow ? (
        <button
          type="button"
          className={`${GROUP_ROW_CLASS} text-danger`}
          onClick={() => setIsConfirming(true)}
        >
          탈퇴
        </button>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="text-danger"
          onClick={() => setIsConfirming(true)}
        >
          탈퇴
        </Button>
      )}
    </SettingsSection>
  );
}
