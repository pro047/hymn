import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";

import DatePicker from "../../../components/DatePicker";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Label } from "../../../components/ui/label";
import { startOfToday } from "../../../lib/dates";
import { useDialogFocus } from "../../../lib/use-dialog-focus";
import SavedScorePicker from "./saved-score-picker";
import { UPLOAD_ACCEPT } from "../../../lib/upload-type";

function getInitialMode(initialMode) {
  if (initialMode) return initialMode;
  return "pc";
}

function getInitialTitle(file) {
  if (!file?.name) return "";
  return file.name.replace(/\.[^/.]+$/, "");
}

function getSavedScoreWeekLabel(score) {
  if (!score?.last_week_of) return "아직 없음";
  return String(score.last_week_of).slice(0, 10);
}

export default function ScoreUploadDialog({
  open,
  onClose,
  onUploadSubmit,
  onApplySavedScore,
  savedScores,
  savedScoresStatus,
  uploadLoading,
  applyLoading,
  initialMode,
  initialFile,
  initialSavedScore,
}) {
  const [mode, setMode] = useState(getInitialMode(initialMode));
  const [title, setTitle] = useState(() => getInitialTitle(initialFile));
  const [weekOf, setWeekOf] = useState(null);
  // Uploading files the song in the library only; this places it on a day
  // in the same step, through the same placement the library uses.
  const [placeNow, setPlaceNow] = useState(false);
  const [file, setFile] = useState(initialFile ?? null);
  const [selectedSongId, setSelectedSongId] = useState(initialSavedScore?.song_id ?? "");
  const [submitError, setSubmitError] = useState("");
  // Its own flag besides the page's two: between the upload and the placement
  // that follows it, both of those are off.
  const [submitting, setSubmitting] = useState(false);
  const isSubmitting = submitting || uploadLoading || applyLoading;
  const dialogRef = useRef(null);
  useDialogFocus(dialogRef, { open });
  const previewUrl = useMemo(() => {
    if (!file) return "";
    return URL.createObjectURL(file);
  }, [file]);

  const weekLabel = useMemo(() => {
    if (!weekOf) return "";
    return format(weekOf, "yyyy-MM-dd");
  }, [weekOf]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  // Closing mid-submit would not stop it, only hide how it ended.
  useEffect(() => {
    if (!open) return undefined;
    const handleKeyDown = (event) => {
      // The calendar takes its own Escape first.
      if (event.key === "Escape" && !event.defaultPrevented && !isSubmitting) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isSubmitting, onClose]);

  if (!open) return null;

  const selectedSavedScore = savedScores.find((score) => score.song_id === selectedSongId) ?? null;
  const hasTitle = title.trim() !== "";
  const needsWeek = mode === "library" || placeNow;
  const canSubmit =
    !isSubmitting &&
    (mode === "library" ? Boolean(selectedSongId) : hasTitle && Boolean(file)) &&
    (!needsWeek || Boolean(weekLabel));

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await submit();
    } finally {
      setSubmitting(false);
    }
  };

  const submit = async () => {
    let result = null;

    if (mode === "library") {
      result = await onApplySavedScore({
        songId: selectedSongId,
        weekOf: weekLabel,
      });
    } else {
      result = await onUploadSubmit({ title, file });
    }

    if (!result?.ok) {
      // The same-week and same-title 409s carry a server-authored detail; it
      // stays on screen and the dialog stays open so the caller can fix the
      // week or title and retry, rather than losing the form.
      setSubmitError(result?.message || "");
      return;
    }

    let placeError = "";
    if (mode === "pc" && placeNow) {
      const placed = await onApplySavedScore({ songId: result.songId, weekOf: weekLabel });
      placeError = placed?.ok ? "" : placed?.message || "날짜에 배치하지 못했습니다.";
    }

    onClose();
    setTitle("");
    setWeekOf(null);
    setPlaceNow(false);
    setFile(null);
    setSelectedSongId("");
    setSubmitError("");

    // The song is in the library by now, so the dialog closes even if placing
    // it failed: retrying the upload would only hit the same-title 409.
    if (placeError) {
      window.alert(
        `보관함에는 올렸지만 날짜에 배치하지 못했습니다: ${placeError} 보관함에서 골라 다시 배치해 주세요.`
      );
      return;
    }

    window.alert(
      mode === "library"
        ? "콘티에 추가했습니다."
        : placeNow
          ? "보관함에 올리고 날짜에 배치했습니다."
          : "보관함에 업로드되었습니다."
    );
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-black/40 px-4 py-10 backdrop-blur-sm">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="score-upload-title"
        tabIndex={-1}
        className="mx-auto w-full max-w-xl rounded-2xl border border-line bg-panel p-6 shadow-xl outline-none"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p
              id="score-upload-title"
              className="text-xs font-medium uppercase tracking-[0.12em] text-muted"
            >
              {mode === "library" ? "콘티에 곡 추가" : "보관함에 업로드"}
            </p>
            <h2 className="mt-1 text-xl font-semibold text-ink">
              {mode === "library"
                ? "보관함에서 곡을 골라 콘티에 추가하세요"
                : "보관함에 새 악보를 추가하세요"}
            </h2>
          </div>
          <Button type="button" variant="ghost" size="sm" disabled={isSubmitting} onClick={onClose}>
            닫기
          </Button>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          {mode === "library" ? (
            <>
              <div className="space-y-2">
                <Label>보관함 악보</Label>
                <SavedScorePicker
                  scores={savedScores}
                  status={savedScoresStatus}
                  selectedId={selectedSongId}
                  onSelect={setSelectedSongId}
                  onUploadNew={(query) => {
                    // A song the library does not have yet is uploaded first;
                    // the typed search is the likeliest title for it.
                    setMode("pc");
                    setTitle(query);
                    setSubmitError("");
                  }}
                />
              </div>

              {selectedSavedScore ? (
                <div className="rounded-md border border-line bg-panel-2 p-3 text-sm text-ink-2">
                  최근 날짜 {getSavedScoreWeekLabel(selectedSavedScore)} · 사용{" "}
                  {selectedSavedScore.use_count}회
                </div>
              ) : null}

              <div className="space-y-2">
                <Label>날짜 선택</Label>
                {/* The server refuses a Sunday already past (422). */}
                <DatePicker
                  value={weekOf}
                  onChange={setWeekOf}
                  disabled={{ before: startOfToday() }}
                />
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <Label htmlFor="score-title">악보 제목</Label>
                <Input
                  id="score-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="예: 믿음의 고백"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="score-file">이미지 파일</Label>
                <Input
                  id="score-file"
                  type="file"
                  accept={UPLOAD_ACCEPT}
                  onChange={(event) => setFile(event.target.files?.[0] || null)}
                  required={!file}
                />
                {file ? <p className="text-xs text-muted">선택한 파일: {file.name}</p> : null}
              </div>

              {previewUrl ? (
                <div className="w-fit overflow-hidden rounded-xl border border-line bg-panel-2">
                  <img
                    src={previewUrl}
                    alt={title || file?.name || "업로드 미리보기"}
                    className="h-40 w-40 object-cover"
                  />
                  <div className="w-40 border-t border-line bg-panel px-3 py-2">
                    <p className="truncate text-sm font-medium text-ink">{title || file?.name}</p>
                  </div>
                </div>
              ) : null}

              <label className="flex items-center gap-2 text-sm text-ink-2">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-line-2"
                  checked={placeNow}
                  onChange={(event) => setPlaceNow(event.target.checked)}
                />
                업로드 후 바로 날짜에 배치
              </label>

              {placeNow ? (
                <div className="space-y-2">
                  <Label>날짜 선택</Label>
                  {/* Past dates are always a mis-click here: in 140 production
                      uploads every score was filed 1-3 days before its Sunday
                      and none was ever backdated.

                      The song goes on the very day picked. */}
                  <DatePicker
                    value={weekOf}
                    onChange={setWeekOf}
                    disabled={{ before: startOfToday() }}
                  />
                </div>
              ) : null}
            </>
          )}

          {submitError ? (
            <p className="text-sm text-danger" role="alert">
              {submitError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" disabled={isSubmitting} onClick={onClose}>
              취소
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {mode === "library"
                ? isSubmitting
                  ? "추가 중..."
                  : "콘티에 추가"
                : isSubmitting
                  ? "업로드 중..."
                  : "업로드"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
