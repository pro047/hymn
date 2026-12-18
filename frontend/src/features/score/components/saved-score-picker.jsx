import { useMemo, useState } from "react";
import { Check } from "lucide-react";

import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { isBlankSlot } from "../../../lib/blank-score";
import { matchesTitle } from "../../../lib/korean-search";

// Picking songs for a Sunday favors the ones sung most, so the most used lead
// and the more recently sung break a tie. The library tab keeps its own
// newest-first order; this re-sorts the list it already fetched.
function byMostUsed(a, b) {
  if (b.use_count !== a.use_count) return b.use_count - a.use_count;
  return String(b.last_week_of ?? "").localeCompare(String(a.last_week_of ?? ""));
}

export default function SavedScorePicker({ scores, selectedId, onSelect, onUploadNew }) {
  const [query, setQuery] = useState("");

  const visible = useMemo(() => {
    return [...scores].filter((score) => matchesTitle(score.title, query)).sort(byMostUsed);
  }, [scores, query]);

  // Nothing to pick means the song is not in the library yet, and placing
  // only picks from the library, so the way on is uploading it.
  const uploadNew = onUploadNew ? (
    <Button type="button" variant="outline" size="sm" onClick={() => onUploadNew(query.trim())}>
      보관함에 새 악보 올리기
    </Button>
  ) : null;

  if (scores.length === 0) {
    return (
      <div className="space-y-3 rounded-md border border-dashed border-line-2 p-4 text-sm text-muted">
        <p>보관함이 비어 있습니다.</p>
        {uploadNew}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <Input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="제목 또는 초성으로 찾기 (예: ㅈㅁㅂ)"
        aria-label="보관함 악보 검색"
      />
      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-6 text-sm text-muted">
          <p>검색 결과가 없습니다.</p>
          {uploadNew}
        </div>
      ) : (
        <div className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3">
          {visible.map((score) => {
            const selected = score.song_id === selectedId;
            return (
              <button
                key={score.song_id}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelect(score.song_id)}
                className="relative overflow-hidden rounded-lg border border-line bg-panel text-left transition hover:border-line-2"
              >
                {/* Sheets are portrait and are recognized by their top -- the
                    title and first line -- so the crop keeps the top. */}
                <div className="aspect-[3/4] overflow-hidden bg-panel-2">
                  {isBlankSlot(score) ? (
                    <div className="flex h-full w-full items-center justify-center text-sm text-muted">
                      악보 없음
                    </div>
                  ) : (
                    <img
                      src={score.download_url ?? score.file_url}
                      alt={score.title}
                      loading="lazy"
                      className="h-full w-full object-cover object-top"
                    />
                  )}
                </div>
                <div className="border-t border-line px-2 py-1.5">
                  <p
                    data-testid="saved-score-title"
                    className="truncate text-sm font-medium text-ink"
                  >
                    {score.title}
                  </p>
                  <p className="text-xs text-muted">사용 {score.use_count}회</p>
                </div>
                {selected ? (
                  <span className="absolute right-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-accent text-on-accent">
                    <Check className="h-4 w-4" />
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
