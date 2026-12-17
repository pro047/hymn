import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";

import { NICKNAME_READ_FAILED, readNickname, saveNickname } from "../../api/nickname";
import { alertMessageOf, toFormError, type ApiError } from "../../lib/api-error";
import {
  NICKNAME_RULE_HINT,
  nicknameSchema,
  toValidationError,
} from "../../lib/validation/auth-schema";
import { Button } from "../../components/ui/button";
import { Card, CardContent } from "../../components/ui/card";
import { Input } from "../../components/ui/input";

/**
 * The account's nickname: read on mount, saved on submit. One line under the
 * field carries the error, the saved notice or the rule, in that order.
 */
export default function NicknameSection() {
  const [nickname, setNickname] = useState("");
  const [loadState, setLoadState] = useState<"loading" | "ready" | "failed">("loading");
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void readNickname().then((outcome) => {
      if (cancelled) return;
      if (outcome.ok) {
        setNickname(outcome.nickname ?? "");
        setLoadState("ready");
        return;
      }
      // The field stays usable: a failed read does not stop a new save.
      setLoadState("failed");
      setApiError(toFormError(NICKNAME_READ_FAILED));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const isLoading = loadState === "loading";
  const errorMessage = apiError?.fieldErrors.nickname ?? alertMessageOf(apiError);

  const handleNicknameChange = (event: ChangeEvent<HTMLInputElement>) => {
    setNickname(event.target.value);
    setApiError(null);
    setSavedNotice(false);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    setSavedNotice(false);
    const parsed = nicknameSchema.safeParse({ nickname });
    if (!parsed.success) {
      setApiError(toValidationError(parsed.error));
      return;
    }

    setApiError(null);
    setIsSubmitting(true);
    try {
      const outcome = await saveNickname(parsed.data);
      if (!outcome.ok) {
        setApiError(outcome.error);
        return;
      }
      setNickname(outcome.nickname);
      setSavedNotice(true);
    } catch {
      setApiError(toFormError("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."));
    } finally {
      setIsSubmitting(false);
    }
  };

  let messageLine;
  let describedBy: string | undefined;
  if (errorMessage) {
    describedBy = "nickname-error";
    messageLine = (
      <p id="nickname-error" className="text-meta text-danger">
        {errorMessage}
      </p>
    );
  } else if (savedNotice) {
    messageLine = (
      <p role="status" className="text-meta text-muted">
        저장했습니다.
      </p>
    );
  } else {
    describedBy = "nickname-hint";
    messageLine = (
      <p id="nickname-hint" className="text-meta text-muted">
        {NICKNAME_RULE_HINT}
      </p>
    );
  }

  return (
    <Card className="border-line">
      <CardContent className="pt-6">
        <h2 className="mb-4 text-title font-medium text-ink-2">닉네임</h2>
        <form className="space-y-2" onSubmit={handleSubmit}>
          <div className="flex items-center gap-2">
            <Input
              id="nickname"
              aria-label="닉네임"
              placeholder="닉네임"
              autoComplete="nickname"
              value={nickname}
              onChange={handleNicknameChange}
              disabled={isLoading}
              aria-invalid={Boolean(errorMessage)}
              aria-describedby={describedBy}
              className={errorMessage ? "border-danger focus-visible:border-danger" : undefined}
            />
            <Button type="submit" className="shrink-0" disabled={isLoading || isSubmitting}>
              {isSubmitting ? "저장 중..." : "저장"}
            </Button>
          </div>
          {messageLine}
        </form>
      </CardContent>
    </Card>
  );
}
