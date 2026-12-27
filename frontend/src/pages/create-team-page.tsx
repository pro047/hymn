import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";

import { searchChurches, type ChurchCandidate } from "../api/church-search";
import { createTeam } from "../api/teams";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Card, CardContent } from "../components/ui/card";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { useMyTeams } from "../features/team/hooks/use-my-teams";
import { alertMessageOf, clearFieldError, type ApiError } from "../lib/api-error";
import { upcomingSundayOf } from "../lib/dates";
import {
  defaultChoiceFrom,
  initialChurchName,
  manualChurchSchema,
  teamDetailsSchema,
  toCreateTeamBody,
  type ChurchChoice,
} from "../lib/create-team";
import { teamPaths } from "../lib/teams";
import { useIsNarrow } from "../lib/use-is-narrow";
import { toValidationError } from "../lib/validation/auth-schema";

// Idle time after the last keystroke before a search is sent: each one is a
// call to Kakao on our quota, and a per-keystroke search would 429 mid-word.
const SEARCH_DEBOUNCE_MS = 400;

const UNAVAILABLE_MESSAGE = "교회 검색을 쓸 수 없습니다. 직접 입력해 주세요.";

type Step = "pick" | "manual" | "details";
type SearchState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; results: ChurchCandidate[] }
  | { status: "unavailable" };

/**
 * W06 → W07 in one page: choose the church (the one the account already has,
 * a Kakao search hit, or typed by hand), then name the church as this team
 * writes it and the team itself.
 */
export default function CreateTeamPage() {
  const navigate = useNavigate();
  const isNarrow = useIsNarrow();
  const { status: teamsStatus, teams } = useMyTeams();
  const defaultChoice = defaultChoiceFrom(teams);

  const [step, setStep] = useState<Step>("pick");
  // The existing church is offered first; [다른 교회] turns the offer off.
  const [offerExisting, setOfferExisting] = useState(true);
  const [choice, setChoice] = useState<ChurchChoice | null>(null);

  const [query, setQuery] = useState("");
  const [search, setSearch] = useState<SearchState>({ status: "idle" });
  // Counts [다시 검색]: the same query is asked again.
  const [searchTry, setSearchTry] = useState(0);

  const [manualName, setManualName] = useState("");
  const [manualAddress, setManualAddress] = useState("");

  const [churchName, setChurchName] = useState("");
  const [teamName, setTeamName] = useState("");

  const [apiError, setApiError] = useState<ApiError | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === "") {
      setSearch({ status: "idle" });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setSearch({ status: "loading" });
      const outcome = await searchChurches(trimmed, controller.signal);
      // A reply that outlived its input must not draw over a newer one.
      if (controller.signal.aborted) return;
      setSearch(
        outcome.available
          ? { status: "ready", results: outcome.results }
          : { status: "unavailable" }
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, searchTry]);

  const fieldErrors = apiError?.fieldErrors ?? {};
  const alertMessage = alertMessageOf(apiError);

  const goToDetails = (picked: ChurchChoice) => {
    setChoice(picked);
    setChurchName(initialChurchName(picked));
    setApiError(null);
    setStep("details");
  };

  const handleSearchAgain = () => {
    setSearch({ status: "idle" });
    setSearchTry((count) => count + 1);
  };

  // Back to where the church was picked, with what was typed there.
  const handlePickAgain = () => {
    setApiError(null);
    setStep("pick");
  };

  const handlePickExisting = () => {
    if (defaultChoice) goToDetails(defaultChoice);
  };

  const handlePickCandidate = (candidate: ChurchCandidate) => {
    goToDetails({
      kind: "kakao",
      placeId: candidate.placeId,
      placeUrl: candidate.placeUrl,
      label: candidate.name,
      address: candidate.address,
    });
  };

  const handleManualSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = manualChurchSchema.safeParse({ name: manualName, address: manualAddress });
    if (!parsed.success) {
      setApiError(toValidationError(parsed.error));
      return;
    }
    goToDetails({ kind: "manual", name: parsed.data.name, address: parsed.data.address });
  };

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitting || choice === null) return;

    const parsed = teamDetailsSchema.safeParse({ church_name: churchName, team_name: teamName });
    if (!parsed.success) {
      setApiError(toValidationError(parsed.error));
      return;
    }

    setApiError(null);
    setIsSubmitting(true);
    try {
      const outcome = await createTeam(
        toCreateTeamBody(choice, parsed.data.church_name, parsed.data.team_name)
      );
      if (!outcome.ok) {
        setApiError(outcome.error);
        return;
      }
      navigate(teamPaths.conti(outcome.team.id, upcomingSundayOf()), { replace: true });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFieldChange =
    (field: string, setValue: (value: string) => void) =>
    (event: ChangeEvent<HTMLInputElement>) => {
      setValue(event.target.value);
      setApiError((previous) => clearFieldError(previous, field));
    };

  const showsExistingOffer = step === "pick" && offerExisting && defaultChoice !== null;
  const showsSearch = step === "pick" && !showsExistingOffer && teamsStatus !== "loading";
  const unavailable = search.status === "unavailable";

  return (
    <div className="mx-auto w-full max-w-md px-4 py-6 max-md:py-4">
      <Card className="border-line max-md:border-0">
        <CardContent className="space-y-4 pt-6 max-md:p-0">
          {/* Below md the top bar says it. */}
          {isNarrow ? null : <h1 className="text-title font-medium text-ink-2">팀 만들기</h1>}

          {teamsStatus === "loading" ? <p className="text-sm text-muted">불러오는 중…</p> : null}

          {showsExistingOffer && defaultChoice?.kind === "existing" ? (
            <div className="space-y-3">
              <p className="text-sm text-ink-2">기존 교회: {defaultChoice.churchName}</p>
              <Button type="button" className="w-full" onClick={handlePickExisting}>
                이 교회로 계속
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => setOfferExisting(false)}
              >
                다른 교회
              </Button>
            </div>
          ) : null}

          {showsSearch && !unavailable ? (
            <div className="space-y-3">
              <div className="space-y-2">
                <Label htmlFor="church-search" className="text-sm text-ink-2">
                  교회 이름 검색
                </Label>
                <Input
                  id="church-search"
                  type="text"
                  placeholder="교회 이름"
                  autoComplete="off"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>
              {search.status === "loading" ? (
                <p className="text-meta text-muted" aria-live="polite">
                  검색 중...
                </p>
              ) : null}
              {search.status === "ready" && search.results.length === 0 ? (
                <p className="text-meta text-muted" role="status">
                  검색 결과가 없습니다.
                </p>
              ) : null}
              {search.status === "ready" && search.results.length > 0 ? (
                <ul className="max-h-80 space-y-2 overflow-y-auto">
                  {search.results.map((candidate) => (
                    <li key={candidate.placeId}>
                      <button
                        type="button"
                        className="w-full rounded-md border border-line px-3 py-2 text-left hover:border-line-2"
                        onClick={() => handlePickCandidate(candidate)}
                      >
                        <span className="block text-sm font-medium text-ink">{candidate.name}</span>
                        <span className="block text-meta text-muted">{candidate.address}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => setStep("manual")}
              >
                목록에 없어요
              </Button>
            </div>
          ) : null}

          {(showsSearch && unavailable) || step === "manual" ? (
            <form className="space-y-4" onSubmit={handleManualSubmit} noValidate>
              {unavailable && step !== "manual" ? (
                <div className="space-y-2">
                  <p className="text-sm text-ink-2" role="status">
                    {UNAVAILABLE_MESSAGE}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    className="w-full"
                    onClick={handleSearchAgain}
                  >
                    다시 검색
                  </Button>
                </div>
              ) : null}
              <div className="space-y-2">
                <Label htmlFor="manual-church-name" className="text-sm text-ink-2">
                  교회 이름
                </Label>
                <Input
                  id="manual-church-name"
                  type="text"
                  placeholder="예: 사랑의교회"
                  autoComplete="organization"
                  value={manualName}
                  onChange={handleFieldChange("name", setManualName)}
                  aria-invalid={Boolean(fieldErrors.name)}
                  aria-describedby={fieldErrors.name ? "manual-church-name-error" : undefined}
                />
                {fieldErrors.name ? (
                  <p id="manual-church-name-error" className="text-meta text-danger">
                    {fieldErrors.name}
                  </p>
                ) : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="manual-church-address" className="text-sm text-ink-2">
                  교회 주소
                </Label>
                <Input
                  id="manual-church-address"
                  type="text"
                  placeholder="예: 서울 서초구 반포대로 121"
                  autoComplete="street-address"
                  value={manualAddress}
                  onChange={handleFieldChange("address", setManualAddress)}
                  aria-invalid={Boolean(fieldErrors.address)}
                  aria-describedby={fieldErrors.address ? "manual-church-address-error" : undefined}
                />
                {fieldErrors.address ? (
                  <p id="manual-church-address-error" className="text-meta text-danger">
                    {fieldErrors.address}
                  </p>
                ) : null}
              </div>
              <Button type="submit" className="w-full">
                다음
              </Button>
            </form>
          ) : null}

          {step === "details" && choice !== null ? (
            <form className="space-y-4" onSubmit={handleCreate} noValidate>
              {choice.kind === "kakao" ? (
                <p className="text-meta text-muted">
                  선택한 장소: {choice.label} · {choice.address}
                </p>
              ) : null}
              <div className="space-y-2">
                <Label htmlFor="church-name" className="text-sm text-ink-2">
                  교회 이름
                </Label>
                <Input
                  id="church-name"
                  type="text"
                  placeholder="우리 팀이 부르는 교회 이름"
                  autoComplete="organization"
                  value={churchName}
                  onChange={handleFieldChange("church_name", setChurchName)}
                  aria-invalid={Boolean(fieldErrors.church_name)}
                  aria-describedby={fieldErrors.church_name ? "church-name-error" : undefined}
                />
                {fieldErrors.church_name ? (
                  <p id="church-name-error" className="text-meta text-danger">
                    {fieldErrors.church_name}
                  </p>
                ) : null}
              </div>
              <div className="space-y-2">
                <Label htmlFor="team-name" className="text-sm text-ink-2">
                  팀 이름
                </Label>
                <Input
                  id="team-name"
                  type="text"
                  placeholder="예: 청년부 찬양팀"
                  autoComplete="off"
                  value={teamName}
                  onChange={handleFieldChange("team_name", setTeamName)}
                  aria-invalid={Boolean(fieldErrors.team_name)}
                  aria-describedby={fieldErrors.team_name ? "team-name-error" : undefined}
                />
                {fieldErrors.team_name ? (
                  <p id="team-name-error" className="text-meta text-danger">
                    {fieldErrors.team_name}
                  </p>
                ) : null}
              </div>
              {alertMessage ? (
                <Alert variant="destructive">
                  <AlertDescription>{alertMessage}</AlertDescription>
                </Alert>
              ) : null}
              <Button type="submit" className="w-full" disabled={isSubmitting}>
                {isSubmitting ? "만드는 중..." : "팀 만들기"}
              </Button>
              <Button
                type="button"
                variant="outline"
                className="w-full"
                disabled={isSubmitting}
                onClick={handlePickAgain}
              >
                교회 다시 고르기
              </Button>
            </form>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
