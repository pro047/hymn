import { useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { changePassword } from "../api/password";
import { alertMessageOf, clearFieldErrors, toFormError, type ApiError } from "../lib/api-error";
import {
  FIELDS_SETTLED_TOGETHER,
  PASSWORD_RULE_HINT,
  passwordChangeFormSchema,
  toValidationError,
} from "../lib/validation/auth-schema";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import SettingsSection from "../components/settings-section";
import WithdrawSection from "../features/account/withdraw-section";
import { GROUP_BLOCK_CLASS } from "../lib/group-styles";
import { tabFromSearch, type AccountTab } from "../lib/my-posts";
import { useIsNarrow } from "../lib/use-is-narrow";
import { cn } from "../lib/utils";

const TABS: { key: AccountTab; label: string }[] = [
  { key: "account", label: "계정" },
  { key: "posts", label: "내 글" },
];

/**
 * The account screen, in two tabs: the account itself (change the password, or
 * delete the account) and the caller's own board posts.
 *
 * The tab is read from the address so a reload or a link keeps it. Both panels
 * stay mounted: unmounting one would ask the server again and drop what was
 * typed into it.
 *
 * Below md there are no tabs: [마이] links to each panel, the top bar names it,
 * and the panels drop the roles that would point at a tab.
 *
 * Not folded into the church management page, which is leader-only — a member
 * has a password too. The server is the gate on everything here; this page only
 * spares the user a round trip for mistakes it can already see.
 *
 * A successful change ends every session including this one, so the page does
 * not show a confirmation — it navigates to /login and lets that screen say so.
 * Anything rendered here would be gone before it could be read.
 */
export default function AccountPage({
  nicknameSection = null,
  teamsSection = null,
  postsCount = null,
  postsPanel = null,
}: {
  nicknameSection?: ReactNode;
  teamsSection?: ReactNode;
  /** null shows no number: not loaded yet, or the load failed. */
  postsCount?: number | null;
  postsPanel?: ReactNode;
} = {}) {
  const navigate = useNavigate();
  const isNarrow = useIsNarrow();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedTab = tabFromSearch(searchParams);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPasswordConfirm, setNewPasswordConfirm] = useState("");
  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const fieldErrors = apiError?.fieldErrors ?? {};
  const alertMessage = alertMessageOf(apiError);

  // `replace`: a tab is a view of this screen, so Back leaves the screen instead
  // of walking through the tabs.
  const selectTab = (key: AccountTab) => {
    const next = new URLSearchParams(searchParams);
    if (key === "posts") next.set("tab", key);
    else next.delete("tab");
    setSearchParams(next, { replace: true });
  };

  const handleFieldChange =
    (field: string, setValue: (value: string) => void) =>
    (event: ChangeEvent<HTMLInputElement>) => {
      setValue(event.target.value);
      // Also clears the fields this one settles: a refine files its message
      // under a single path, so editing the other half of the comparison would
      // otherwise leave a message on input that is now correct.
      setApiError((previous) =>
        clearFieldErrors(previous, [field, ...(FIELDS_SETTLED_TOGETHER[field] ?? [])])
      );
    };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting) return;

    const parsed = passwordChangeFormSchema.safeParse({
      current_password: currentPassword,
      new_password: newPassword,
      new_password_confirm: newPasswordConfirm,
    });
    if (!parsed.success) {
      setApiError(toValidationError(parsed.error));
      return;
    }

    setApiError(null);
    setIsSubmitting(true);
    try {
      const outcome = await changePassword({
        current_password: parsed.data.current_password,
        new_password: parsed.data.new_password,
      });

      if (!outcome.ok) {
        // Nothing is cleared here: after a failure the three fields are what the
        // user is about to correct, and wiping them would make a typo in one
        // cost all three.
        setApiError(outcome.error);
        return;
      }

      // changePassword has already dropped the tokens, so this navigation lands
      // on the login form rather than bouncing back home. `replace` keeps Back
      // from returning to a form whose session no longer exists.
      navigate("/login", { replace: true, state: { passwordChanged: true } });
    } catch {
      setApiError(toFormError("요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요."));
    } finally {
      setIsSubmitting(false);
    }
  };

  const panelProps = (key: AccountTab) => ({
    id: `account-panel-${key}`,
    hidden: selectedTab !== key,
    ...(isNarrow ? {} : { role: "tabpanel", "aria-labelledby": `account-tab-${key}` }),
  });

  return (
    <div
      className={cn(
        "flex min-h-full flex-col text-ink",
        isNarrow && selectedTab === "account" ? "bg-bg" : "bg-panel"
      )}
    >
      {isNarrow ? null : (
        <div
          role="tablist"
          aria-label="마이페이지"
          className="flex h-10 shrink-0 items-end gap-4 border-b border-line px-4"
        >
          {TABS.map(({ key, label }) => (
            <button
              key={key}
              id={`account-tab-${key}`}
              type="button"
              role="tab"
              aria-selected={selectedTab === key}
              aria-controls={`account-panel-${key}`}
              onClick={() => selectTab(key)}
              className={cn(
                "-mb-px inline-flex h-10 items-center gap-1.5 border-b-2 text-body",
                selectedTab === key
                  ? "border-accent font-medium text-ink"
                  : "border-transparent text-muted hover:text-ink"
              )}
            >
              {label}
              {key === "posts" && typeof postsCount === "number" ? (
                <>
                  {" "}
                  <span className="text-meta font-normal text-faint">{postsCount}</span>
                </>
              ) : null}
            </button>
          ))}
        </div>
      )}

      {/* No display class on the panels themselves: it would compete with `hidden`. */}
      <div {...panelProps("account")}>
        <div className={isNarrow ? "px-4 py-3" : "mx-auto w-full max-w-md space-y-4 px-4 py-6"}>
          {/* Slots, not imports: the nickname card and the teams list ask the
              server on mount, and this page's own tests answer nothing but
              /auth/password. */}
          {nicknameSection}
          {teamsSection}
          <SettingsSection title="비밀번호 변경" as="h1">
            <form className={`space-y-4 ${GROUP_BLOCK_CLASS}`} onSubmit={handleSubmit}>
              <div className="space-y-2">
                <Label htmlFor="current-password" className="text-muted">
                  현재 비밀번호
                </Label>
                <Input
                  id="current-password"
                  type="password"
                  value={currentPassword}
                  onChange={handleFieldChange("current_password", setCurrentPassword)}
                  autoComplete="current-password"
                  aria-invalid={Boolean(fieldErrors.current_password)}
                  aria-describedby={
                    fieldErrors.current_password ? "current-password-error" : undefined
                  }
                />
                {fieldErrors.current_password ? (
                  <p id="current-password-error" className="text-meta text-danger">
                    {fieldErrors.current_password}
                  </p>
                ) : null}
              </div>

              <div className="space-y-2">
                <Label htmlFor="new-password" className="text-muted">
                  새 비밀번호
                </Label>
                <Input
                  id="new-password"
                  type="password"
                  value={newPassword}
                  onChange={handleFieldChange("new_password", setNewPassword)}
                  autoComplete="new-password"
                  aria-invalid={Boolean(fieldErrors.new_password)}
                  aria-describedby={
                    fieldErrors.new_password ? "new-password-error" : "new-password-hint"
                  }
                />
                {fieldErrors.new_password ? (
                  <p id="new-password-error" className="text-meta text-danger">
                    {fieldErrors.new_password}
                  </p>
                ) : (
                  // Shown at all times rather than after a rejection, so the
                  // rules do not have to be discovered one submit at a time.
                  <p id="new-password-hint" className="text-meta text-muted">
                    {PASSWORD_RULE_HINT}
                  </p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="new-password-confirm" className="text-muted">
                  새 비밀번호 확인
                </Label>
                <Input
                  id="new-password-confirm"
                  type="password"
                  value={newPasswordConfirm}
                  onChange={handleFieldChange("new_password_confirm", setNewPasswordConfirm)}
                  autoComplete="new-password"
                  aria-invalid={Boolean(fieldErrors.new_password_confirm)}
                  aria-describedby={
                    fieldErrors.new_password_confirm ? "new-password-confirm-error" : undefined
                  }
                />
                {fieldErrors.new_password_confirm ? (
                  <p id="new-password-confirm-error" className="text-meta text-danger">
                    {fieldErrors.new_password_confirm}
                  </p>
                ) : null}
              </div>

              {alertMessage ? (
                <Alert variant="destructive">
                  <AlertTitle>변경 실패</AlertTitle>
                  <AlertDescription>{alertMessage}</AlertDescription>
                </Alert>
              ) : null}

              <p className="text-meta text-muted">
                변경하면 모든 기기에서 로그아웃되고, 새 비밀번호로 다시 로그인해야 합니다.
              </p>

              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting ? "변경 중..." : "비밀번호 변경"}
              </Button>
            </form>

            {isNarrow ? null : (
              <p className="text-center text-meta text-muted">
                <Link to="/" className="font-medium text-ink-2 underline underline-offset-2">
                  메인으로
                </Link>
              </p>
            )}
          </SettingsSection>
          <WithdrawSection />
        </div>
      </div>

      <div {...panelProps("posts")}>{postsPanel}</div>
    </div>
  );
}
