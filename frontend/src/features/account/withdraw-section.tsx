import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";

import { withdrawAccount, type WithdrawOutcome } from "../../api/withdraw";
import { alertMessageOf } from "../../lib/api-error";
import { blockingTeamMessage, isWithdrawConfirmed, teamManagePath } from "../../lib/withdraw";
import { Alert, AlertDescription, AlertTitle } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";

type Failure = Extract<WithdrawOutcome, { ok: false }>;

/**
 * The [탈퇴] card. Asks the server nothing until the confirmation is typed and
 * sent: which teams stand in the way is learned from the refusal.
 */
export default function WithdrawSection() {
  const navigate = useNavigate();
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
    <Card className="border-line">
      <CardContent className="space-y-4 pt-6">
        <h2 className="text-title font-medium text-ink-2">탈퇴</h2>
        {isConfirming ? (
          <form className="space-y-4" onSubmit={handleSubmit}>
            <div className="space-y-1 text-meta text-muted">
              <p>되돌릴 수 없습니다.</p>
              <ul className="list-disc space-y-0.5 pl-5">
                <li>혼자 속한 팀은 팀과 그 팀의 곡·악보·콘티까지 함께 지워집니다.</li>
                <li>
                  다른 팀원이 있는 팀에서는 내 소속만 빠지고, 내가 올린 곡·악보는 팀에 남습니다.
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
                              className="font-medium underline underline-offset-2"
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
      </CardContent>
    </Card>
  );
}
