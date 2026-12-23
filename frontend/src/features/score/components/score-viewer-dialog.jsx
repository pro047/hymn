import { useEffect, useRef, useState } from "react";

import { Button } from "../../../components/ui/button";
import { isBlankSlot } from "../../../lib/blank-score";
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
  // The page keys this dialog on the song id, so a different song starts clean.
  const [imageFailed, setImageFailed] = useState(false);
  const pressedOnBackdropRef = useRef(false);
  const isShown = Boolean(open && song);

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

  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-black/40 px-4 py-10 backdrop-blur-sm"
      onMouseDown={handleBackdropMouseDown}
      onClick={handleBackdropClick}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="score-viewer-title"
        className="mx-auto w-full max-w-4xl rounded-2xl border border-line bg-panel p-6 shadow-xl"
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
