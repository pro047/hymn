import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { requestAuth } from "../api/auth";
import { fetchEmailAvailability } from "../api/check-email";
import { API_PATHS } from "../api/paths";
import {
  alertMessageOf,
  clearFieldError,
  clearFieldErrors,
  toFormError,
  type ApiError,
} from "../lib/api-error";
import { setTokens } from "../lib/auth-storage";
import {
  EMAIL_AVAILABLE_MESSAGE,
  EMAIL_CHECK_DEBOUNCE_MS,
  EMAIL_TAKEN_MESSAGE,
  planEmailCheck,
  resolveEmailCheck,
  type EmailCheckStatus,
} from "../lib/email-check";
import { afterAuthPath, inviteCodeFromSearch, withInvite } from "../lib/invite";
import { LEGAL_PATHS } from "../lib/legal";
import {
  FIELDS_SETTLED_TOGETHER,
  NICKNAME_RULE_HINT,
  PASSWORD_RULE_HINT,
  signupFormSchema,
  toValidationError,
} from "../lib/validation/auth-schema";
import AuthLink from "../components/auth-link";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";

// Backend field names this form renders inline; anything else lands in the alert.
const RENDERED_FIELDS = [
  "name",
  "email",
  "password",
  "password_confirm",
  "nickname",
  "agreed_terms",
] as const;

// What the lookup shows under the email field. `unknown` is absent on purpose:
// "we did not check" is not worth a line of its own, and the address may simply
// be half-typed.
const EMAIL_STATUS_HINT: Partial<Record<EmailCheckStatus, { text: string; className: string }>> = {
  checking: { text: "이메일 중복 확인 중...", className: "text-muted" },
  available: { text: EMAIL_AVAILABLE_MESSAGE, className: "text-emerald-600" },
  taken: { text: EMAIL_TAKEN_MESSAGE, className: "text-danger" },
};

export default function SignupPage() {
  const navigate = useNavigate();
  const inviteCode = inviteCodeFromSearch(useLocation().search);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordConfirm, setPasswordConfirm] = useState("");
  const [nickname, setNickname] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [emailStatus, setEmailStatus] = useState<EmailCheckStatus>("unknown");

  // Read when an answer comes back, so a reply can be compared against what is
  // in the field *now* rather than against the value that requested it.
  const emailRef = useRef("");
  // Answers already received, keyed by normalized value. Refs, not state:
  // writing to them must never re-render, and the effects below read them fresh.
  const cacheRef = useRef(new Map<string, boolean>());

  const fieldErrors = apiError?.fieldErrors ?? {};
  const alertMessage = alertMessageOf(apiError);
  // A real validation error outranks the lookup: it is the thing to fix first.
  const emailHint = fieldErrors.email ? undefined : EMAIL_STATUS_HINT[emailStatus];

  useEffect(() => {
    emailRef.current = email;

    const plan = planEmailCheck(email, cacheRef.current);
    setEmailStatus(plan.status);
    if (plan.action !== "query") return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const available = await fetchEmailAvailability(plan.key, controller.signal);
      // Only verdicts are worth remembering; a 429 would otherwise pin an
      // address to "unchecked" for the rest of the session.
      if (available !== null) cacheRef.current.set(plan.key, available);

      // The cleanup below already cancels this effect's work, but an in-flight
      // promise can still run its continuation after an abort. This asks the
      // narrower question — is this answer about the address on screen? — and is
      // what keeps a slow reply from stamping its verdict on a newer value.
      const resolution = resolveEmailCheck(plan.key, emailRef.current, available);
      if (resolution.apply) setEmailStatus(resolution.status);
    }, EMAIL_CHECK_DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [email]);

  const handleFieldChange =
    (field: string, setValue: (value: string) => void) =>
    (event: ChangeEvent<HTMLInputElement>) => {
      setValue(event.target.value);
      // Also drops errors belonging to fields this one is judged against, so a
      // mismatch fixed from either side stops being reported.
      setApiError((previous) =>
        clearFieldErrors(previous, [field, ...(FIELDS_SETTLED_TOGETHER[field] ?? [])])
      );
    };

  const handleAgreedChange = (event: ChangeEvent<HTMLInputElement>) => {
    setAgreed(event.target.checked);
    setApiError((previous) => clearFieldError(previous, "agreed_terms"));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    // Same rules as the server, checked first so a fixable mistake costs no round
    // trip. `password_confirm` is form-only and is dropped from the request body.
    const parsed = signupFormSchema.safeParse({
      name,
      email,
      password,
      password_confirm: passwordConfirm,
      nickname,
      agreed_terms: agreed,
    });
    if (!parsed.success) {
      setApiError(toValidationError(parsed.error));
      return;
    }

    // An answer is seconds away, and sending now would race it into a 409 that
    // reads worse than waiting. Reported rather than enforced by disabling the
    // button: a submit that silently does nothing has no way to explain itself.
    if (emailStatus === "checking") {
      setApiError(toFormError("이메일 중복 확인 중입니다. 잠시 후 다시 시도해 주세요."));
      return;
    }

    // `password_confirm` is form-only and is dropped from the request body.
    const { password_confirm: _passwordConfirm, ...body } = parsed.data;

    setApiError(null);
    setIsSubmitting(true);

    try {
      const outcome = await requestAuth({
        url: API_PATHS.authSignup,
        body,
        failureMessage: "회원가입에 실패했습니다.",
        // The account exists at this point, so retrying signup would only 409.
        unreadableMessage:
          "회원가입은 완료됐지만 자동 로그인에 실패했습니다. 로그인 화면에서 로그인해 주세요.",
        renderedFields: RENDERED_FIELDS,
      });

      if (!outcome.ok) {
        setApiError(outcome.error);
        return;
      }

      setTokens(outcome.tokens);
      navigate(afterAuthPath(inviteCode), { replace: true });
    } catch {
      // requestAuth already classified every request failure; anything left is
      // local (a blocked localStorage write), so it must not blame the network.
      setApiError(toFormError("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-full items-center justify-center bg-panel px-4 text-ink sm:px-6 lg:px-8">
      <div className="mx-auto w-full max-w-md">
        <Card className="border-line max-md:border-0">
          <CardContent className="pt-6 max-md:px-2">
            <p className="mb-4 text-center text-lg font-normal text-faint">H Y M N</p>
            <>
              {inviteCode ? (
                <p role="status" className="mb-4 text-center text-meta text-ink-2">
                  가입하면 초대받은 팀에 바로 합류합니다.
                </p>
              ) : null}
              <form className="space-y-4" onSubmit={handleSubmit}>
                <div className="space-y-2">
                  <Label htmlFor="name" className="text-sm text-ink-2">
                    이름
                  </Label>
                  <Input
                    id="name"
                    type="text"
                    placeholder="홍길동"
                    autoComplete="name"
                    value={name}
                    onChange={handleFieldChange("name", setName)}
                    aria-invalid={Boolean(fieldErrors.name)}
                    aria-describedby={fieldErrors.name ? "name-error" : undefined}
                  />
                  {fieldErrors.name ? (
                    <p id="name-error" className="text-meta text-danger">
                      {fieldErrors.name}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="email" className="text-sm text-ink-2">
                    이메일
                  </Label>
                  <Input
                    id="email"
                    type="email"
                    placeholder="you@church.org"
                    autoComplete="email"
                    value={email}
                    onChange={handleFieldChange("email", setEmail)}
                    aria-invalid={Boolean(fieldErrors.email) || emailStatus === "taken"}
                    aria-describedby={
                      fieldErrors.email ? "email-error" : emailHint ? "email-status" : undefined
                    }
                  />
                  {fieldErrors.email ? (
                    <p id="email-error" className="text-meta text-danger">
                      {fieldErrors.email}
                    </p>
                  ) : null}
                  {emailHint ? (
                    // The result arrives without the user acting, so it has to be
                    // announced rather than merely rendered.
                    <p
                      id="email-status"
                      aria-live="polite"
                      className={`text-meta ${emailHint.className}`}
                    >
                      {emailHint.text}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password" className="text-sm text-ink-2">
                    비밀번호
                  </Label>
                  <Input
                    id="password"
                    type="password"
                    placeholder="비밀번호"
                    autoComplete="new-password"
                    value={password}
                    onChange={handleFieldChange("password", setPassword)}
                    aria-invalid={Boolean(fieldErrors.password)}
                    // Both ids: the hint stays true whether or not there is an
                    // error, so a screen reader should hear it either way.
                    aria-describedby={
                      fieldErrors.password ? "password-error password-hint" : "password-hint"
                    }
                  />
                  {fieldErrors.password ? (
                    <p id="password-error" className="text-meta text-danger">
                      {fieldErrors.password}
                    </p>
                  ) : null}
                  <p id="password-hint" className="text-meta text-muted">
                    {PASSWORD_RULE_HINT}
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="password-confirm" className="text-sm text-ink-2">
                    비밀번호 확인
                  </Label>
                  <Input
                    id="password-confirm"
                    type="password"
                    placeholder="비밀번호 확인"
                    autoComplete="new-password"
                    value={passwordConfirm}
                    onChange={handleFieldChange("password_confirm", setPasswordConfirm)}
                    aria-invalid={Boolean(fieldErrors.password_confirm)}
                    aria-describedby={
                      fieldErrors.password_confirm ? "password-confirm-error" : undefined
                    }
                  />
                  {fieldErrors.password_confirm ? (
                    <p id="password-confirm-error" className="text-meta text-danger">
                      {fieldErrors.password_confirm}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="nickname" className="text-sm text-ink-2">
                    닉네임
                  </Label>
                  <Input
                    id="nickname"
                    type="text"
                    placeholder="닉네임"
                    autoComplete="nickname"
                    value={nickname}
                    onChange={handleFieldChange("nickname", setNickname)}
                    aria-invalid={Boolean(fieldErrors.nickname)}
                    aria-describedby={
                      fieldErrors.nickname ? "nickname-error nickname-hint" : "nickname-hint"
                    }
                  />
                  {fieldErrors.nickname ? (
                    <p id="nickname-error" className="text-meta text-danger">
                      {fieldErrors.nickname}
                    </p>
                  ) : null}
                  <p id="nickname-hint" className="text-meta text-muted">
                    {NICKNAME_RULE_HINT}
                  </p>
                </div>

                <div className="space-y-2">
                  <label className="flex items-start gap-2 text-meta text-ink-2 max-md:min-h-11 max-md:items-center">
                    <input
                      type="checkbox"
                      className="mt-[2px] h-4 w-4 rounded border-line-2 max-md:mt-0 max-md:size-5 max-md:shrink-0"
                      checked={agreed}
                      onChange={handleAgreedChange}
                      aria-invalid={Boolean(fieldErrors.agreed_terms)}
                      aria-describedby={fieldErrors.agreed_terms ? "agreed-terms-error" : undefined}
                    />
                    <span>
                      <a
                        href={LEGAL_PATHS.terms}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium underline underline-offset-2"
                      >
                        이용약관
                      </a>{" "}
                      및{" "}
                      <a
                        href={LEGAL_PATHS.privacy}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium underline underline-offset-2"
                      >
                        개인정보 처리방침
                      </a>
                      에 동의합니다.
                    </span>
                  </label>
                  {fieldErrors.agreed_terms ? (
                    <p id="agreed-terms-error" className="text-meta text-danger">
                      {fieldErrors.agreed_terms}
                    </p>
                  ) : null}
                </div>

                {alertMessage ? (
                  <Alert variant="destructive">
                    <AlertTitle>회원가입 실패</AlertTitle>
                    <AlertDescription>{alertMessage}</AlertDescription>
                  </Alert>
                ) : null}

                <Button type="submit" className="mt-4 w-full" disabled={isSubmitting}>
                  {isSubmitting ? "회원가입 중..." : "회원가입"}
                </Button>
              </form>

              <p className="mt-4 text-center text-meta text-muted">
                이미 계정이 있으신가요?{" "}
                <AuthLink to={withInvite("/login", inviteCode)}>로그인</AuthLink>
              </p>
            </>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
