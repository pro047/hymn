import {
  authorLabel,
  seasonDotClass,
  seasonLabel,
  songCountLabel,
  songsPreview,
  worshipDayLabel,
} from "../../../lib/board";
import { cn } from "../../../lib/utils";

/** The posts below md, three lines each. No row is marked: opening one leaves the list. */
export default function NarrowPostList({ posts, onSelect }) {
  return (
    <ul aria-label="게시글">
      {posts.map((post) => (
        <li key={post.id} className="border-b border-line">
          <button
            type="button"
            onClick={() => onSelect(post.id)}
            className="block w-full px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover"
          >
            <span className="flex items-center gap-2 text-title">
              {post.season ? (
                <span
                  role="img"
                  aria-label={seasonLabel(post.season)}
                  className={cn("size-2 shrink-0 rounded-[2px]", seasonDotClass(post.season))}
                />
              ) : null}
              <span className="min-w-0 truncate font-medium text-ink">{post.title}</span>
              {post.isMine ? (
                <span className="shrink-0 rounded-full border border-line-2 px-2 text-meta text-ink-2">
                  내 글
                </span>
              ) : null}
            </span>
            <span className="mt-0.5 block truncate text-body text-muted">
              {songsPreview(post.firstSongTitles, post.songCount)}
            </span>
            <span className="mt-0.5 block truncate text-body text-muted">
              {[
                worshipDayLabel(post.worshipDate),
                songCountLabel(post.songCount),
                authorLabel(post.authorNickname),
              ].join(" · ")}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
