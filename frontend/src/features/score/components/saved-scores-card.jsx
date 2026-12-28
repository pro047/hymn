import { ArrowDownWideNarrow, EllipsisVertical } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import ActionMenu from "../../../components/action-menu";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { Input } from "../../../components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import { matchesTitle } from "../../../lib/korean-search";
import { useIsNarrow } from "../../../lib/use-is-narrow";
import { DEFAULT_SONG_SORT, SONG_SORTS, lastSungLabel, sortSongs } from "../../../lib/song-recall";
import { cn } from "../../../lib/utils";
import NarrowSongGrid from "./narrow-song-grid";
import ScoreThumbnail from "./score-thumbnail";
import { UPLOAD_ACCEPT } from "../../../lib/upload-type";

// Every song the church has is here. Deleting one removes it from the library
// only: Sundays that already placed it keep their own copy.
//
// `onPlaceRequest` and `notice` are for the narrow screen only: placing is a
// menu item there, and a failure is pinned with the search line.
//
// `status` is how reading `scores` went; the page tells a failure in its own alert.
export default function SavedScoresCard({
  scores,
  status = "ready",
  onViewRequest,
  onQuickUpload,
  onEditRequest,
  onDeleteRequest,
  onPlaceRequest,
  notice = null,
}) {
  const isNarrow = useIsNarrow();
  const fileInputRef = useRef(null);
  // One menu open at a time, closed again once 수정 hands the song over.
  const [menuFor, setMenuFor] = useState(null);
  const menuTriggerRef = useRef(null);
  // Kept here and nowhere else, so leaving the library forgets both.
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState(DEFAULT_SONG_SORT);
  const thisYear = new Date().getFullYear();

  const visible = useMemo(
    () =>
      sortSongs(
        scores.filter((score) => matchesTitle(score.title, query)),
        sort
      ),
    [scores, query, sort]
  );

  const handleFileChange = (event) => {
    const selectedFile = event.target.files?.[0] || null;
    if (selectedFile) {
      onQuickUpload?.(selectedFile);
    }
    event.target.value = "";
  };

  const hasSearch = scores.length > 0;

  // One tree for both widths, with the parts around the search box switched in
  // place: crossing 768px must not take it away while it is being typed in.
  return (
    <Card className={isNarrow ? "rounded-none border-0" : undefined}>
      {isNarrow ? null : (
        <CardHeader className="flex-row items-center justify-between space-y-0">
          <div>
            <CardTitle>악보 보관함</CardTitle>
            <p className="mt-1 text-xs text-muted">
              교회의 모든 곡이 여기 있습니다. 골라서 날짜에 반영하거나 새 악보를 추가합니다.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              className="hidden"
              type="file"
              accept={UPLOAD_ACCEPT}
              onChange={handleFileChange}
            />
            <Button type="button" size="sm" onClick={() => fileInputRef.current?.click()}>
              업로드
            </Button>
          </div>
        </CardHeader>
      )}
      <CardContent className={isNarrow ? "p-0" : "space-y-3"}>
        {hasSearch || (isNarrow && notice) ? (
          <div className={cn(isNarrow && "sticky top-0 z-10 space-y-2 bg-panel px-4 py-3")}>
            {hasSearch ? (
              <div className="flex gap-2">
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="제목 · 초성"
                  aria-label="보관함 검색"
                  className="min-w-0 flex-1"
                />
                {isNarrow ? (
                  <ActionMenu
                    label="정렬"
                    icon={ArrowDownWideNarrow}
                    className="border border-line-2"
                    items={SONG_SORTS.map(({ value, label }) => ({
                      label,
                      current: value === sort,
                      onSelect: () => setSort(value),
                    }))}
                  />
                ) : (
                  <select
                    aria-label="정렬"
                    value={sort}
                    onChange={(event) => setSort(event.target.value)}
                    className="h-8 shrink-0 rounded-md border border-line-2 bg-panel px-2.5 text-body text-ink focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/20"
                  >
                    {SONG_SORTS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            ) : null}
            {isNarrow ? notice : null}
          </div>
        ) : null}
        {scores.length === 0 && status !== "ready" ? (
          status === "loading" ? (
            <p className={cn("text-body text-muted", isNarrow && "p-4")}>불러오는 중…</p>
          ) : null
        ) : scores.length === 0 ? (
          <div
            className={cn(
              "rounded-md border border-dashed border-line-2 p-4 text-sm text-muted",
              isNarrow && "m-4"
            )}
          >
            아직 올린 악보가 없습니다.
          </div>
        ) : visible.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">검색 결과가 없습니다.</p>
        ) : isNarrow ? (
          <NarrowSongGrid
            songs={visible}
            thisYear={thisYear}
            onView={onViewRequest}
            onPlace={onPlaceRequest}
            onEdit={onEditRequest}
            onDelete={onDeleteRequest}
          />
        ) : (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
            {visible.map((score) => (
              <div key={score.song_id} className="group relative min-w-0">
                <button
                  type="button"
                  className="block w-full text-left"
                  onClick={() => onViewRequest(score)}
                >
                  <div className="overflow-hidden rounded-xl border border-line bg-panel-2 shadow-sm transition group-hover:border-line-2 group-hover:shadow-md">
                    <div className="aspect-square overflow-hidden bg-panel-2">
                      <ScoreThumbnail
                        score={score}
                        className="origin-top transition duration-200 group-hover:scale-[1.02]"
                      />
                    </div>
                    <div className="border-t border-line bg-panel px-3 py-2">
                      <p className="truncate text-sm font-medium text-ink">{score.title}</p>
                      <p className="text-xs text-muted">{lastSungLabel(score, thisYear)}</p>
                    </div>
                  </div>
                </button>
                {/* A sibling of the tile, not a child: a button inside a button is
                    invalid HTML and a click would bubble into onViewRequest.
                    Shown on hover or focus where there is a pointer, always on
                    touch screens, which have no hover to reveal it with. */}
                {onEditRequest || onDeleteRequest ? (
                  <Popover
                    open={menuFor === score.song_id}
                    onOpenChange={(open) => setMenuFor(open ? score.song_id : null)}
                  >
                    <PopoverTrigger asChild>
                      <button
                        ref={menuFor === score.song_id ? menuTriggerRef : undefined}
                        type="button"
                        aria-label={`${score.title} 메뉴`}
                        className="absolute right-2 top-2 inline-flex h-8 w-8 items-center justify-center rounded-md bg-panel/90 text-ink-2 opacity-0 shadow-sm transition hover:bg-panel hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100"
                      >
                        <EllipsisVertical className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent align="end" className="w-32 p-1">
                      {onEditRequest ? (
                        <button
                          type="button"
                          aria-label={`${score.title} 수정`}
                          className="w-full rounded px-3 py-2 text-left text-sm text-ink-2 hover:bg-hover"
                          onClick={() => {
                            // As ActionMenu does: the dialog gives the focus back
                            // to what had it, and this item is about to go.
                            menuTriggerRef.current?.focus();
                            setMenuFor(null);
                            onEditRequest(score);
                          }}
                        >
                          수정
                        </button>
                      ) : null}
                      {onDeleteRequest ? (
                        <button
                          type="button"
                          aria-label={`${score.title} 삭제`}
                          className="w-full rounded px-3 py-2 text-left text-sm text-danger hover:bg-hover"
                          onClick={() => {
                            setMenuFor(null);
                            onDeleteRequest(score);
                          }}
                        >
                          삭제
                        </button>
                      ) : null}
                    </PopoverContent>
                  </Popover>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
