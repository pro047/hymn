import { useState } from "react";
import { Link } from "react-router-dom";

import type { BoardListItem } from "../../api/board";
import ActionMenu from "../../components/action-menu";
import { Alert, AlertDescription } from "../../components/ui/alert";
import { Button } from "../../components/ui/button";
import { alertMessageOf } from "../../lib/api-error";
import {
  seasonDotClass,
  seasonLabel,
  songCountLabel,
  songsPreview,
  worshipDateLabel,
} from "../../lib/board";
import { goneNotice, type MyPostsState } from "../../lib/my-posts";
import { useIsNarrow } from "../../lib/use-is-narrow";
import { cn } from "../../lib/utils";
import NarrowPostLines from "../board/components/narrow-post-lines";
import RemovePostDialog from "./remove-post-dialog";

type Props = { state: MyPostsState; onDrop: (postId: string) => void };

// What the board reads to open this post.
const openedPost = (post: BoardListItem) => ({
  posted: { id: post.id, worshipDate: post.worshipDate },
});

export default function MyPostsPanel({ state, onDrop }: Props) {
  const isNarrow = useIsNarrow();
  const [target, setTarget] = useState<{ id: string; title: string } | null>(null);
  const [notice, setNotice] = useState("");

  if (state.status === "loading") {
    return <p className="px-4 py-6 text-body text-muted">불러오는 중…</p>;
  }

  if (state.status === "failed") {
    return (
      <div className="px-4 py-4">
        <Alert variant="destructive">
          <AlertDescription>{alertMessageOf(state.error)}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const openDialog = (post: BoardListItem) => {
    setNotice("");
    setTarget({ id: post.id, title: post.title });
  };

  const dropTarget = (postId: string) => {
    setTarget(null);
    onDrop(postId);
  };

  return (
    <>
      {isNarrow ? null : (
        <div className="flex h-9 items-center gap-2 border-b border-line px-4 text-meta">
          <span className="font-medium text-ink">게시한 콘티</span>
          <span className="text-faint">{state.posts.length}</span>
          <span className="ml-auto text-muted">예배일 최신순</span>
        </div>
      )}

      {notice ? (
        <p role="status" className="border-b border-line px-4 py-2 text-meta text-ink-2">
          {notice}
        </p>
      ) : null}

      {state.posts.length === 0 ? (
        <div className="flex flex-col items-center gap-3 px-4 py-16 text-body">
          <p className="text-muted">올린 콘티 없음</p>
          <Button asChild variant="outline">
            <Link to="/board">게시판에 콘티 올리기</Link>
          </Button>
        </div>
      ) : (
        <ul aria-label="내 글">
          {state.posts.map((post) =>
            isNarrow ? (
              <li key={post.id} className="flex items-center border-b border-line pr-1">
                <Link
                  to="/board"
                  state={openedPost(post)}
                  className="block min-w-0 flex-1 py-3 pr-1 pl-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover"
                >
                  <NarrowPostLines
                    post={post}
                    facts={[worshipDateLabel(post.worshipDate), songCountLabel(post.songCount)]}
                  />
                </Link>
                <ActionMenu
                  label={`${post.title} 메뉴`}
                  title={post.title}
                  items={[{ label: "삭제", danger: true, onSelect: () => openDialog(post) }]}
                />
              </li>
            ) : (
              <li
                key={post.id}
                className="flex min-h-10 flex-wrap items-center gap-2 border-b border-line px-4 py-1.5 text-body hover:bg-hover"
              >
                <span
                  {...(post.season
                    ? { role: "img", "aria-label": seasonLabel(post.season) ?? undefined }
                    : { "aria-hidden": true })}
                  className={cn("size-2 shrink-0 rounded-[2px]", seasonDotClass(post.season))}
                />
                {/* Only the title is the link: the row also holds a button. */}
                <Link
                  to="/board"
                  state={openedPost(post)}
                  className="min-w-0 max-w-56 truncate font-medium text-ink hover:underline"
                >
                  {post.title}
                </Link>
                <span className="min-w-0 flex-1 truncate text-meta text-muted">
                  {songsPreview(post.firstSongTitles, post.songCount)}
                </span>
                <span className="shrink-0 text-meta text-muted">
                  {songCountLabel(post.songCount)}
                </span>
                <span className="shrink-0 text-right text-meta text-muted sm:w-28">
                  {worshipDateLabel(post.worshipDate)}
                </span>
                <Button type="button" variant="outline" size="sm" onClick={() => openDialog(post)}>
                  삭제
                </Button>
              </li>
            )
          )}
        </ul>
      )}

      {target ? (
        <RemovePostDialog
          post={target}
          onClose={() => setTarget(null)}
          onRemoved={() => dropTarget(target.id)}
          onGone={() => {
            setNotice(goneNotice(target.title));
            dropTarget(target.id);
          }}
        />
      ) : null}
    </>
  );
}
