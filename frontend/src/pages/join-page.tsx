import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { joinTeamByInvite, type InviteJoinOutcome } from "../api/teams";
import AuthLink from "../components/auth-link";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { alertMessageOf } from "../lib/api-error";
import { isAuthenticated } from "../lib/auth-storage";
import { upcomingSundayOf } from "../lib/dates";
import { afterJoinPath, parseInviteCode, withInvite } from "../lib/invite";
import { rememberTeam } from "../lib/last-team";
import { useIsNarrow } from "../lib/use-is-narrow";

/** W24: where an invite link lands, and the only place that link joins a team. */
export default function JoinPage() {
  const code = parseInviteCode(useParams().code);

  return (
    <div className="flex min-h-full items-center justify-center bg-panel px-4 text-ink sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        <Card className="border-line max-md:border-0">
          <CardContent className="space-y-4 pt-6 text-center max-md:px-2">
            <p className="text-lg font-normal text-faint">H Y M N</p>
            {code === null ? (
              <>
                <p className="text-body text-ink-2">유효하지 않은 초대 링크입니다.</p>
                <HomeLink />
              </>
            ) : isAuthenticated() ? (
              <JoinByCode code={code} />
            ) : (
              <>
                <h1 className="text-title font-medium text-ink-2">팀 초대를 받았습니다</h1>
                <p className="text-meta text-muted">로그인하거나 가입하면 팀에 합류합니다.</p>
                <SignInLinks code={code} />
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function SignInLinks({ code }: { code: string }) {
  const isNarrow = useIsNarrow();
  const login = withInvite("/login", code);
  const signup = withInvite("/signup", code);
  if (isNarrow) {
    return (
      <div className="space-y-2">
        <Button asChild className="w-full">
          <Link to={login}>로그인</Link>
        </Button>
        <Button asChild variant="outline" className="w-full">
          <Link to={signup}>회원가입</Link>
        </Button>
      </div>
    );
  }
  return (
    <p className="flex justify-center gap-4 text-body">
      <AuthLink to={login}>로그인</AuthLink>
      <AuthLink to={signup}>회원가입</AuthLink>
    </p>
  );
}

function HomeLink() {
  return (
    <p className="text-meta">
      <AuthLink to="/">메인으로</AuthLink>
    </p>
  );
}

function JoinByCode({ code }: { code: string }) {
  const navigate = useNavigate();
  const [tries, setTries] = useState(0);
  const key = `${code}|${tries}`;
  const [answer, setAnswer] = useState<{ key: string; outcome: InviteJoinOutcome } | null>(null);
  // The request is held, not just flagged: StrictMode runs the effect, cleans it
  // up and runs it again, and the second run has to hear the answer to the one
  // POST the first run sent.
  const requestRef = useRef<{ key: string; promise: Promise<InviteJoinOutcome> } | null>(null);

  useEffect(() => {
    if (requestRef.current?.key !== key) {
      requestRef.current = { key, promise: joinTeamByInvite(code) };
    }
    let active = true;
    requestRef.current.promise.then((outcome) => {
      if (!active) return;
      if (outcome.kind === "joined" || outcome.kind === "already") {
        // Below md "/" opens the remembered team, so the new one is remembered.
        const teamId = outcome.kind === "joined" ? outcome.team.id : outcome.teamId;
        if (teamId) rememberTeam(teamId);
        navigate(afterJoinPath(null, upcomingSundayOf()), { replace: true });
        return;
      }
      setAnswer({ key, outcome });
    });
    return () => {
      active = false;
    };
  }, [key, code, navigate]);

  const outcome = answer?.key === key ? answer.outcome : null;

  if (outcome?.kind === "invalid") {
    return (
      <>
        <p className="text-body text-ink-2">
          초대 링크가 더 이상 유효하지 않습니다. 인도자에게 새 링크를 요청해 주세요.
        </p>
        <HomeLink />
      </>
    );
  }

  if (outcome?.kind === "failed") {
    return (
      <>
        <Alert variant="destructive" className="text-left">
          <AlertTitle>합류 실패</AlertTitle>
          <AlertDescription>{alertMessageOf(outcome.error)}</AlertDescription>
        </Alert>
        <Button type="button" className="w-full" onClick={() => setTries(tries + 1)}>
          다시 시도
        </Button>
        <HomeLink />
      </>
    );
  }

  return <p className="text-body text-muted">팀에 합류하는 중...</p>;
}
