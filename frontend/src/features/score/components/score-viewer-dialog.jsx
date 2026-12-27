import { useEffect, useRef, useState } from "react";

import { Button } from "../../../components/ui/button";
import { isBlankSlot } from "../../../lib/blank-score";
import { useDialogFocus } from "../../../lib/use-dialog-focus";
import { useIsNarrow } from "../../../lib/use-is-narrow";
import SongWeeks from "./song-weeks";

const WEEKS_LOADING = { status: "loading", weeks: [] };

// A look at one library song. It never closes itself: the page owns which song
// is open, so the rule that no two dialogs stack lives in one place.
export default function ScoreViewerDialog({
  open,
  song,
  songWeeks = WEEKS_LOADING,
  onClose,
  onPlaceRequest,
  onEditRequest,
}) {
  const isNarrow = useIsNarrow();
  // The page keys this dialog on the song id, so a different song starts clean.
  const [imageFailed, setImageFailed] = useState(false);
  const pressedOnBackdropRef = useRef(false);
  const isShown = Boolean(open && song);
  const dialogRef = useRef(null);
  useDialogFocus(dialogRef, { open: isShown });

  useEffect(() => {
    if (!isShown) return undefined;

    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isShown, onClose]);

  if (!isShown) return null;

  // A drag that starts on the sheet and ends outside it still clicks the
  // backdrop, so the press has to have started there too.
  const handleBackdropMouseDown = (event) => {
    pressedOnBackdropRef.current = event.target === event.currentTarget;
  };

  const handleBackdropClick = (event) => {
    if (pressedOnBackdropRef.current && event.target === event.currentTarget) {
      onClose();
    }
    pressedOnBackdropRef.current = false;
  };

  // The whole screen below md. Only the sheet and the weeks scroll: closing and
  // the two actions stay in reach however long the sheet is.
  if (isNarrow) {
    return (
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="score-viewer-title"
        tabIndex={-1}
        className="fixed inset-0 z-50 flex flex-col bg-panel outline-none pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex h-[52px] shrink-0 items-center gap-2 border-b border-line pr-1 pl-4">
          <h2
            id="score-viewer-title"
            className="min-w-0 flex-1 truncate text-title font-medium text-ink"
          >
            {song.title}
          </h2>
          <Button type="button" variant="ghost" onClick={onClose}>
            닫기
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {isBlankSlot(song) ? (
            <p className="flex h-32 items-center justify-center bg-panel-2 text-title text-muted">
              악보 없음
            </p>
          ) : imageFailed ? (
            <p className="flex h-32 items-center justify-center bg-panel-2 text-title text-muted">
              악보 이미지를 불러오지 못했습니다.
            </p>
          ) : (
            <img
              src={song.download_url ?? song.file_url}
              alt={song.title}
              className="block h-auto w-full"
              onError={() => setImageFailed(true)}
            />
          )}
          <div className="p-4">
            <SongWeeks status={songWeeks.status} weeks={songWeeks.weeks} />
          </div>
        </div>
        <div className="flex shrink-0 gap-2 border-t border-line px-4 py-2">
          <Button
            type="button"
            variant="outline"
            className="flex-1"
            onClick={() => onEditRequest(song)}
          >
            수정
          </Button>
          <Button type="button" className="flex-1" onClick={() => onPlaceRequest(song)}>
            콘티에 넣기
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40 px-4 py-10 backdrop-blur-sm"
      onMouseDown={handleBackdropMouseDown}
      onClick={handleBackdropClick}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="score-viewer-title"
        tabIndex={-1}
        className="mx-auto w-full max-w-4xl rounded-2xl border border-line bg-panel p-6 shadow-xl outline-none"
      >
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted">악보 보기</p>
            <h2 id="score-viewer-title" className="mt-1 text-xl font-semibold text-ink">
              {song.title}
            </h2>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            닫기
          </Button>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_12rem]">
          {/* A presigned GET lasts 15 minutes and the list is fetched once on
            mount, so a page left open would otherwise show a broken image. */}
          {isBlankSlot(song) ? (
            <div className="flex aspect-[4/3] items-center justify-center rounded-xl border border-line bg-panel-2 text-sm text-muted">
              악보 없음
            </div>
          ) : imageFailed ? (
            <div className="rounded-md border border-dashed border-line-2 p-4 text-sm text-muted">
              악보 이미지를 불러오지 못했습니다.
            </div>
          ) : (
            <div className="rounded-xl border border-line bg-panel-2">
              <img
                src={song.download_url ?? song.file_url}
                alt={song.title}
                className="mx-auto max-h-[75vh] w-full object-contain"
                onError={() => setImageFailed(true)}
              />
            </div>
          )}
          <SongWeeks status={songWeeks.status} weeks={songWeeks.weeks} />
        </div>

        <div className="flex justify-end gap-2 pt-4">
          <Button type="button" variant="outline" onClick={() => onEditRequest(song)}>
            수정
          </Button>
          <Button type="button" onClick={() => onPlaceRequest(song)}>
            콘티에 넣기
          </Button>
        </div>
      </div>
    </div>
  );
}
