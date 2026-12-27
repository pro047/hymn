import { Button } from "../../../components/ui/button";

// The library's header: what this page is, how many songs, and the one action.
// The old home's marketing lines ("주간 콘티를 빠르게 정리합니다") said nothing
// about this page and are gone. `totalSongs` is null while it is not known.
export default function HeroSection({ totalSongs, onUpload }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-title font-medium text-ink">보관함</h1>
        {totalSongs === null ? null : (
          <p className="mt-0.5 text-meta text-muted">
            <span>총 곡 수</span> <span className="text-ink-2">{totalSongs}</span>
          </p>
        )}
      </div>
      {/* No handler means the visitor cannot add: only a leader files
          songs, and a button that could only be refused is not offered. */}
      {onUpload ? (
        <Button type="button" onClick={onUpload}>
          콘티에 곡 추가
        </Button>
      ) : null}
    </div>
  );
}
