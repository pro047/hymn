/** One song below md: a line of text, then the sheet from edge to edge. */
export default function NarrowSong({ number, title, imageUrl, isBlank, menu = null }) {
  return (
    <div role="group" aria-label={title}>
      <div className="flex h-12 items-center gap-2.5 pr-1 pl-4 text-title">
        <span className="shrink-0 text-muted">{number}</span>
        <span className="min-w-0 flex-1 truncate font-medium text-ink">{title}</span>
        {menu}
      </div>
      {imageUrl ? (
        <img src={imageUrl} alt={title} className="block h-auto w-full" />
      ) : (
        <p className="flex h-32 items-center justify-center bg-panel-2 text-sm text-muted">
          {isBlank ? "악보 없음" : "악보 파일이 없습니다."}
        </p>
      )}
    </div>
  );
}
