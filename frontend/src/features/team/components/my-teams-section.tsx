import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";

import { joinTeam } from "../../../api/teams";
import { Alert, AlertDescription } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { Card, CardContent } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { alertMessageOf, type ApiError } from "../../../lib/api-error";
import { roleLabel } from "../../../lib/teams";
import { joinTeamSchema } from "../../../lib/validation/auth-schema";
import { useMyTeams } from "../hooks/use-my-teams";

/**
 * The teams the caller belongs to, and joining one more with an invite code.
 *
 * Joining stays on this page: the person is managing their account, and the
 * new team simply appears in the list. A refusal leaves the typed code alone so
 * a one-letter typo is a small fix, not a retype.
 */
export default function MyTeamsSection() {
  const { teams, addTeam, error: listError } = useMyTeams();
  const [joinCode, setJoinCode] = useState("");
  const [fieldError, setFieldError] = useState("");
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [joinedName, setJoinedName] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;
    setApiError(null);
    setJoinedName("");

    const parsed = joinTeamSchema.safeParse({ join_code: joinCode });
    if (!parsed.success) {
      setFieldError(parsed.error.issues[0]?.message ?? "");
      return;
    }
    setFieldError("");

    setIsSubmitting(true);
    const outcome = await joinTeam(parsed.data.join_code);
    setIsSubmitting(false);

    if (!outcome.ok) {
      setApiError(outcome.error);
      return;
    }
    addTeam(outcome.team);
    setJoinCode("");
    setJoinedName(outcome.team.name);
  };

  const alertMessage = alertMessageOf(apiError) || alertMessageOf(listError);

  return (
    <Card className="border-line">
      <CardContent className="space-y-4 pt-6">
        <h2 className="text-title font-medium text-ink-2">내 팀</h2>

        <ul className="space-y-2">
          {teams.map((team) => (
            <li key={team.id} className="rounded-md border border-line px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium text-ink">{team.name}</span>
                <span className="rounded-full border border-line px-2 py-0.5 text-meta text-ink-2">
                  {roleLabel(team.role)}
                </span>
              </div>
              <span className="text-meta text-muted">{team.churchName}</span>
            </li>
          ))}
        </ul>

        <Link
          to="/create-team"
          className="text-sm font-medium text-ink-2 underline underline-offset-2"
        >
          팀 만들기
        </Link>

        <form className="space-y-2" onSubmit={handleSubmit} noValidate>
          <Label htmlFor="team-join-code" className="text-muted">
            초대 코드로 합류
          </Label>
          <div className="flex gap-2">
            <Input
              id="team-join-code"
              value={joinCode}
              onChange={(event) => {
                setJoinCode(event.target.value);
                setFieldError("");
              }}
              autoComplete="off"
              aria-invalid={Boolean(fieldError)}
              aria-describedby={fieldError ? "team-join-code-error" : undefined}
            />
            <Button type="submit" disabled={isSubmitting}>
              합류
            </Button>
          </div>
          {fieldError ? (
            <p id="team-join-code-error" className="text-meta text-danger">
              {fieldError}
            </p>
          ) : null}
        </form>

        {joinedName ? (
          <p role="status" className="text-meta text-ink-2">
            {`"${joinedName}"에 팀원으로 합류했습니다.`}
          </p>
        ) : null}
        {alertMessage ? (
          <Alert variant="destructive">
            <AlertDescription>{alertMessage}</AlertDescription>
          </Alert>
        ) : null}
      </CardContent>
    </Card>
  );
}
