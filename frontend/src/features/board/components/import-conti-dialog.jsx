import { ChevronLeft, ChevronRight } from "lucide-react";
import { parseISO } from "date-fns";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { importContiPost } from "../../../api/board";
import DatePicker from "../../../components/DatePicker";
import { Alert, AlertDescription } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { alertMessageOf } from "../../../lib/api-error";
import {
  canImport,
  importableSongs,
  initialImportRows,
  moveImportRow,
  skippedCount,
  toImportBody,
} from "../../../lib/board-import";
import { neighborDays } from "../../../lib/conti-days";
import { startOfToday, todayOf } from "../../../lib/dates";
import { weekDayLabel } from "../../../lib/teams";
import { useDialogFocus } from "../../../lib/use-dialog-focus";
import { useFiledDays } from "../../team/hooks/use-filed-days";
import { useOpeningDay } from "../../team/hooks/use-opening-day";
import { useImportPlan } from "../hooks/use-import-plan";

function ErrorAlert({ message }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

// Both entrances to importing a post. The parent mounts it per opening, so
// every opening starts from the first values.
export default function ImportContiDialog({
  postId,
  teams,
  initialWeekOf,
  fixed,
  onClose,
  onImported,
}) {
  const [pickedTeamId, setPickedTeamId] = useState(teams[0].id);
  const [pickedWeekOf, setPickedWeekOf] = useState(initialWeekOf);
  const teamId = fixed ? fixed.teamId : pickedTeamId;
  const weekOf = fixed ? fixed.weekOf : pickedWeekOf;
  const team = teams.find((candidate) => candidate.id === teamId);
  const openingDayFor = useOpeningDay();
  const filedDays = useFiledDays(fixed ? null : teamId, weekOf);
  const { status, plan, error } = useImportPlan(teamId, postId, weekOf);
  const neighbors = neighborDays(weekOf, filedDays);

  // The rows are the plan's initial order until the first move; a new plan
  // (another team or week) is a new list, so an old arrangement never carries.
  const [arranged, setArranged] = useState({ plan: null, rows: [] });
  const rows =
    plan === null ? [] : arranged.plan === plan ? arranged.rows : initialImportRows(plan);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const submittingRef = useRef(false);
  const dragFromRef = useRef(null);
  const pressedOnBackdropRef = useRef(false);
  const dialogRef = useRef(null);
  useDialogFocus(dialogRef);

  // While the import is in flight nothing closes the dialog: its answer would
  // have nowhere to show.
  useEffect(() => {
    const handleKeyDown = (event) => {
      // The calendar takes its own Escape first.
      if (event.key === "Escape" && !event.defaultPrevented && !submitting) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [submitting, onClose]);

  const handleBackdropMouseDown = (event) => {
    pressedOnBackdropRef.current = event.target === event.currentTarget;
  };
  const handleBackdropClick = (event) => {
    if (pressedOnBackdropRef.current && event.target === event.currentTarget && !submitting) {
      onClose();
    }
    pressedOnBackdropRef.current = false;
  };

  const handleSelectTeam = (event) => {
    const nextTeam = teams.find((candidate) => candidate.id === event.target.value);
    setPickedTeamId(nextTeam.id);
    handlePickDay(openingDayFor(nextTeam));
  };
  const handlePickDay = (nextWeekOf) => {
    setPickedWeekOf(nextWeekOf);
    setErrorMessage("");
  };
  const handlePickDate = (date) => handlePickDay(todayOf(date));
  const handleMove = (from, to) => {
    const next = moveImportRow(rows, from, to);
    if (next !== rows) setArranged({ plan, rows: next });
  };

  const handleDragStart = (index) => (event) => {
    dragFromRef.current = index;
    event.dataTransfer?.setData("text/plain", String(index));
  };
  const handleDragOver = (event) => event.preventDefault();
  const handleDrop = (index) => (event) => {
    event.preventDefault();
    const from = dragFromRef.current;
    dragFromRef.current = null;
    if (from !== null) handleMove(from, index);
  };

  const importable = plan === null ? 0 : importableSongs(plan).length;
  const canSubmit = canImport({ planStatus: status, importableCount: importable, submitting });

  const handleImport = async () => {
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setErrorMessage("");
    setSubmitting(true);
    const outcome = await importContiPost(teamId, postId, toImportBody(weekOf, rows));
    // Success leaves the button busy: the parent leaves the page, and until it
    // does a second press must not import twice.
    if (outcome.ok) {
      onImported({ teamId, weekOf, result: outcome.result });
      return;
    }
    setErrorMessage(alertMessageOf(outcome.error));
    submittingRef.current = false;
    setSubmitting(false);
  };

  const skipped = plan === null ? [] : plan.songs.filter((song) => song.status === "skip");

  // Portalled: the button that opens it sits in the detail panel's footer.
  return createPortal(
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40 px-4 py-10 text-body backdrop-blur-sm"
      onMouseDown={handleBackdropMouseDown}
      onClick={handleBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-conti-title"
        tabIndex={-1}
        className="mx-auto w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id="import-conti-title" className="text-xl font-semibold text-ink">
            콘티 가져오기
          </h2>
          <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={onClose}>
            닫기
          </Button>
        </div>

        <div className="flex flex-col gap-3">
          {!fixed && teams.length > 1 ? (
            <select
              aria-label="팀"
              value={teamId}
              disabled={submitting}
              onChange={handleSelectTeam}
              className="h-8 w-full rounded-md border border-line-2 bg-panel px-2.5 text-body text-ink focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/20"
            >
              {teams.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name} · {option.churchName}
                </option>
              ))}
            </select>
          ) : (
            <p className="font-medium text-ink">{team?.name}</p>
          )}

          <div className="flex items-center gap-1">
            {fixed ? null : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="이전 콘티"
                disabled={submitting}
                onClick={() => handlePickDay(neighbors.previous)}
              >
                <ChevronLeft strokeWidth={1.5} />
              </Button>
            )}
            {fixed ? (
              <span className="text-ink">{weekDayLabel(weekOf)}</span>
            ) : (
              // The arrows stop only where there is a conti or a Sunday.
              <div className="min-w-0 flex-1">
                <DatePicker
                  value={parseISO(weekOf)}
                  onChange={handlePickDate}
                  disabled={{ before: startOfToday() }}
                  locked={submitting}
                />
              </div>
            )}
            {fixed ? null : (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="다음 콘티"
                disabled={submitting}
                onClick={() => handlePickDay(neighbors.next)}
              >
                <ChevronRight strokeWidth={1.5} />
              </Button>
            )}
          </div>

          <div className="rounded-md border border-line bg-panel-2 px-3 py-2">
            {status === "loading" ? <p className="text-muted">불러오는 중…</p> : null}
            {status === "error" ? <ErrorAlert message={error} /> : null}
            {status === "ready" ? (
              <>
                <ol aria-label="가져올 순서" className="flex flex-col gap-1">
                  {rows.map((row, index) => (
                    <li
                      key={row.kind === "existing" ? `e-${row.scoreId}` : `p-${row.orderNo}`}
                      draggable={row.kind === "post" && !submitting}
                      onDragStart={row.kind === "post" ? handleDragStart(index) : undefined}
                      onDragOver={handleDragOver}
                      onDrop={handleDrop(index)}
                      className="flex items-center justify-between gap-2 text-ink"
                    >
                      <span className="min-w-0 truncate">
                        {index + 1}. {row.title}
                      </span>
                      {row.kind === "post" ? (
                        <span className="flex shrink-0 items-center gap-1">
                          <span className="text-meta text-muted">
                            {row.status === "library" ? "우리 악보" : "빈 자리"}
                          </span>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={submitting || index === 0}
                            aria-label={`${row.title} 위로`}
                            onClick={() => handleMove(index, index - 1)}
                          >
                            위로
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={submitting || index === rows.length - 1}
                            aria-label={`${row.title} 아래로`}
                            onClick={() => handleMove(index, index + 1)}
                          >
                            아래로
                          </Button>
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ol>
                {skipped.length > 0 ? (
                  <div className="mt-2 text-muted">
                    <p>이미 있어 건너뜀 {skippedCount(plan)}곡</p>
                    <ul>
                      {skipped.map((song) => (
                        <li key={song.orderNo}>{song.title}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>

          {errorMessage ? <ErrorAlert message={errorMessage} /> : null}

          <div className="flex justify-end">
            <Button type="button" disabled={!canSubmit} onClick={handleImport}>
              가져오기
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
