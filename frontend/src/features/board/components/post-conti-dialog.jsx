import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "react-router-dom";

import { createContiPost } from "../../../api/board";
import { readNickname } from "../../../api/nickname";
import { Alert, AlertDescription } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { alertMessageOf } from "../../../lib/api-error";
import { SEASONS } from "../../../lib/board";
import {
  canSubmitPost,
  defaultPostTitle,
  followTitle,
  toCreatePostBody,
} from "../../../lib/board-post";
import { neighborDays } from "../../../lib/conti-days";
import { isRealDate } from "../../../lib/dates";
import { weekDayLabel } from "../../../lib/teams";
import { useDialogFocus } from "../../../lib/use-dialog-focus";
import { useFiledDays } from "../../team/hooks/use-filed-days";
import { useOpeningDay } from "../../team/hooks/use-opening-day";
import { useWeekSongTitles } from "../hooks/use-week-song-titles";

// The server's own sentence for the same refusal, shown before anything is typed.
const NICKNAME_REQUIRED = "게시판에 글을 올리려면 먼저 닉네임을 정해 주세요.";
const EMPTY_WEEK = "그 날짜에 등록된 곡이 없습니다.";

const SEASON_CHOICES = [{ key: null, label: "없음" }, ...SEASONS];

function ErrorAlert({ message }) {
  return (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function PostForm({ teams, initialWeekOf, fixed, submitting, onSubmittingChange, onPosted }) {
  const [pickedTeamId, setPickedTeamId] = useState(teams[0].id);
  const [pickedWeekOf, setPickedWeekOf] = useState(initialWeekOf);
  const teamId = fixed ? fixed.teamId : pickedTeamId;
  const weekOf = fixed ? fixed.weekOf : pickedWeekOf;
  const [worshipDate, setWorshipDate] = useState(weekOf);
  const [title, setTitle] = useState(() => defaultPostTitle(weekOf));
  // The last complete date the default title was made from: the date field can
  // be emptied on the way to another day, and the title must still follow.
  const [titleDate, setTitleDate] = useState(weekOf);
  const [season, setSeason] = useState(null);
  const [errorMessage, setErrorMessage] = useState("");
  const songs = useWeekSongTitles(teamId, weekOf);
  const openingDayFor = useOpeningDay();
  const filedDays = useFiledDays(fixed ? null : teamId, weekOf);
  const neighbors = neighborDays(weekOf, filedDays);
  const team = teams.find((candidate) => candidate.id === teamId);
  const canSubmit = canSubmitPost({
    title,
    worshipDate,
    songStatus: songs.status,
    songCount: songs.titles.length,
    submitting,
  });

  const handleChangeWorshipDate = (nextDate) => {
    setWorshipDate(nextDate);
    if (!isRealDate(nextDate)) return;
    setTitle(followTitle(title, titleDate, nextDate));
    setTitleDate(nextDate);
  };
  const handlePickDay = (nextWeekOf) => {
    setPickedWeekOf(nextWeekOf);
    handleChangeWorshipDate(nextWeekOf);
    setErrorMessage("");
  };
  const handleSelectTeam = (event) => {
    const nextTeam = teams.find((candidate) => candidate.id === event.target.value);
    setPickedTeamId(nextTeam.id);
    handlePickDay(openingDayFor(nextTeam));
  };
  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    setErrorMessage("");
    onSubmittingChange(true);
    const body = toCreatePostBody({ title, worshipDate, weekOf, season });
    const outcome = await createContiPost(teamId, body);
    // Success leaves the button busy: the parent closes the dialog, and until
    // it does a second press must not post twice.
    if (outcome.ok) {
      onPosted(outcome.post);
      return;
    }
    setErrorMessage(alertMessageOf(outcome.error));
    onSubmittingChange(false);
  };

  return (
    <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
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
        <span className="text-ink">{weekDayLabel(weekOf)}</span>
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
        {songs.status === "loading" ? <p className="text-muted">불러오는 중…</p> : null}
        {songs.status === "error" ? <ErrorAlert message={songs.error} /> : null}
        {songs.status === "ready" && songs.titles.length === 0 ? (
          <p className="text-muted">{EMPTY_WEEK}</p>
        ) : null}
        {songs.titles.length > 0 ? (
          <ol aria-label="곡" className="list-inside list-decimal text-ink">
            {songs.titles.map((songTitle, index) => (
              <li key={`${index}-${songTitle}`}>{songTitle}</li>
            ))}
          </ol>
        ) : null}
      </div>

      <Input
        type="date"
        aria-label="예배일"
        value={worshipDate}
        disabled={submitting}
        onChange={(event) => handleChangeWorshipDate(event.target.value)}
      />
      <Input
        aria-label="제목"
        value={title}
        disabled={submitting}
        onChange={(event) => setTitle(event.target.value)}
      />

      <div role="radiogroup" aria-label="절기" className="flex flex-wrap gap-x-3 gap-y-1">
        {SEASON_CHOICES.map((choice) => (
          <label key={choice.label} className="flex items-center gap-1.5 text-ink">
            <input
              type="radio"
              name="post-season"
              className="accent-accent"
              checked={season === choice.key}
              disabled={submitting}
              onChange={() => setSeason(choice.key)}
            />
            {choice.label}
          </label>
        ))}
      </div>

      {errorMessage ? <ErrorAlert message={errorMessage} /> : null}

      <div className="flex justify-end">
        <Button type="submit" disabled={!canSubmit}>
          {submitting ? "올리는 중…" : "올리기"}
        </Button>
      </div>
    </form>
  );
}

// Both entrances to posting a week. The parent mounts it per opening, so every
// opening starts from the first values.
export default function PostContiDialog({ teams, initialWeekOf, fixed, onClose, onPosted }) {
  const [nickname, setNickname] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const pressedOnBackdropRef = useRef(false);
  const dialogRef = useRef(null);
  useDialogFocus(dialogRef);

  useEffect(() => {
    let active = true;
    readNickname().then((outcome) => {
      if (active) setNickname(outcome);
    });
    return () => {
      active = false;
    };
  }, []);

  // While the post is in flight nothing closes the dialog: its answer would
  // have nowhere to show.
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !submitting) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [submitting, onClose]);

  // As in ScoreViewerDialog: the press has to have started on the backdrop too.
  const handleBackdropMouseDown = (event) => {
    pressedOnBackdropRef.current = event.target === event.currentTarget;
  };
  const handleBackdropClick = (event) => {
    if (pressedOnBackdropRef.current && event.target === event.currentTarget && !submitting) {
      onClose();
    }
    pressedOnBackdropRef.current = false;
  };

  const renderBody = () => {
    if (nickname === null) return <p className="text-muted">불러오는 중…</p>;
    if (!nickname.ok) return <ErrorAlert message={alertMessageOf(nickname.error)} />;
    if (nickname.nickname === null) {
      return (
        <div className="flex flex-col items-start gap-2">
          <p className="text-ink">{NICKNAME_REQUIRED}</p>
          <Link to="/account" className="font-medium text-accent-ink underline">
            마이페이지
          </Link>
        </div>
      );
    }
    return (
      <PostForm
        teams={teams}
        initialWeekOf={initialWeekOf}
        fixed={fixed}
        submitting={submitting}
        onSubmittingChange={setSubmitting}
        onPosted={onPosted}
      />
    );
  };

  // Portalled: the button that opens it sits in the page's header row.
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
        aria-labelledby="post-conti-title"
        tabIndex={-1}
        className="mx-auto w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id="post-conti-title" className="text-xl font-semibold text-ink">
            콘티 올리기
          </h2>
          <Button type="button" variant="ghost" size="sm" disabled={submitting} onClick={onClose}>
            닫기
          </Button>
        </div>
        {renderBody()}
      </div>
    </div>,
    document.body
  );
}
