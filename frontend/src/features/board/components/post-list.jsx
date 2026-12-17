import { TeamAvatar } from "../../../components/app-shell";
import {
  authorLabel,
  seasonDotClass,
  seasonLabel,
  songCountLabel,
  songsPreview,
  worshipDayLabel,
} from "../../../lib/board";
import { cn } from "../../../lib/utils";

export default function PostList({ posts, selectedId, onSelect }) {
  return (
    <ul aria-label="게시글">
      {posts.map((post) => (
        <li key={post.id} className="border-b border-line">
          <button
            type="button"
            aria-current={post.id === selectedId ? "true" : undefined}
            onClick={() => onSelect(post.id)}
            className={cn(
              "flex min-h-10 w-full flex-wrap items-center gap-2 px-3 py-1.5 text-left text-body hover:bg-hover",
              post.id === selectedId && "bg-side-on"
            )}
          >
            <span
              {...(post.season
                ? { role: "img", "aria-label": seasonLabel(post.season) }
                : { "aria-hidden": true })}
              className={cn("size-2 shrink-0 rounded-[2px]", seasonDotClass(post.season))}
            />
            <span className="min-w-0 truncate font-medium text-ink">{post.title}</span>
            {post.isMine ? (
              <span className="shrink-0 rounded-full border border-line px-2 text-meta text-ink-2">
                내 글
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate text-meta text-muted">
              {songsPreview(post.firstSongTitles, post.songCount)}
            </span>
            <span className="shrink-0 text-meta text-muted">{songCountLabel(post.songCount)}</span>
            <span className="inline-flex shrink-0 items-center gap-1 text-meta">
              {post.authorNickname === null ? null : <TeamAvatar name={post.authorNickname} />}
              <span className={post.authorNickname === null ? "text-muted" : "text-ink-2"}>
                {authorLabel(post.authorNickname)}
              </span>
            </span>
            <span className="shrink-0 text-meta text-muted">
              {worshipDayLabel(post.worshipDate)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
