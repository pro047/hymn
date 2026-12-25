import { seasonDotClass, seasonLabel, songsPreview } from "../../../lib/board";
import { cn } from "../../../lib/utils";

/** A post below md: its title, its first songs, and `facts` joined on a third line. */
export default function NarrowPostLines({ post, facts, isMarkedMine = false }) {
  return (
    <>
      <span className="flex items-center gap-2 text-title">
        {post.season ? (
          <span
            role="img"
            aria-label={seasonLabel(post.season)}
            className={cn("size-2 shrink-0 rounded-[2px]", seasonDotClass(post.season))}
          />
        ) : null}
        <span className="min-w-0 truncate font-medium text-ink">{post.title}</span>
        {isMarkedMine ? (
          <span className="shrink-0 rounded-full border border-line-2 px-2 text-meta text-ink-2">
            내 글
          </span>
        ) : null}
      </span>
      <span className="mt-0.5 block truncate text-body text-muted">
        {songsPreview(post.firstSongTitles, post.songCount)}
      </span>
      <span className="mt-0.5 block truncate text-body text-muted">{facts.join(" · ")}</span>
    </>
  );
}
