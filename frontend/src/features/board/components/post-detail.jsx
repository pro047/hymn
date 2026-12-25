import { Ellipsis, Flag } from "lucide-react";
import { useState } from "react";

import TeamAvatar from "../../../components/team-avatar";
import { Alert, AlertDescription } from "../../../components/ui/alert";
import { Button } from "../../../components/ui/button";
import { alertMessageOf } from "../../../lib/api-error";
import {
  authorLabel,
  reportButtonOf,
  seasonDotClass,
  seasonLabel,
  songCountLabel,
  worshipDateLabel,
} from "../../../lib/board";
import { useIsNarrow } from "../../../lib/use-is-narrow";
import { cn } from "../../../lib/utils";
import ImportContiButton from "./import-conti-button";
import ReportPostDialog from "./report-post-dialog";

function WideArticle({ post }) {
  return (
    <>
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 text-base font-semibold break-words text-ink">
          {post.title}
        </h2>
        <Button variant="ghost" size="icon" aria-label="더보기" disabled>
          <Ellipsis strokeWidth={1.5} />
        </Button>
      </div>
      <dl className="mt-3 grid grid-cols-[72px_1fr] gap-y-2 text-body">
        <dt className="text-muted">절기</dt>
        <dd className="flex items-center gap-1.5">
          {post.season ? (
            <span
              aria-hidden="true"
              className={cn("size-2 rounded-[2px]", seasonDotClass(post.season))}
            />
          ) : null}
          {seasonLabel(post.season) ?? "없음"}
        </dd>
        <dt className="text-muted">예배일</dt>
        <dd>{worshipDateLabel(post.worshipDate)}</dd>
        <dt className="text-muted">올린 사람</dt>
        <dd className="flex items-center gap-1.5">
          {post.authorNickname === null ? null : <TeamAvatar name={post.authorNickname} />}
          <span className={post.authorNickname === null ? "text-muted" : undefined}>
            {authorLabel(post.authorNickname)}
          </span>
        </dd>
        <dt className="text-muted">곡</dt>
        <dd>{songCountLabel(post.songs.length)}</dd>
      </dl>
      <p className="mt-5 text-meta text-muted">곡 순서</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5 text-body text-ink">
        {post.songs.map((song) => (
          <li key={song.orderNo}>{song.title}</li>
        ))}
      </ol>
    </>
  );
}

function NarrowArticle({ post }) {
  const season = seasonLabel(post.season);
  return (
    <>
      <h2 className="text-xl font-medium break-words text-ink">{post.title}</h2>
      <p className="mt-1 flex items-center gap-1.5 text-title text-muted">
        {season ? (
          <span
            aria-hidden="true"
            className={cn("size-2 shrink-0 rounded-[2px]", seasonDotClass(post.season))}
          />
        ) : null}
        {season ? `${season} · ` : null}
        {worshipDateLabel(post.worshipDate)}
      </p>
      <p className="mt-1 text-title text-muted">{authorLabel(post.authorNickname)}</p>
      <ol aria-label="곡 순서" className="mt-4 border-t border-line text-title text-ink">
        {post.songs.map((song, index) => (
          <li
            key={song.orderNo}
            className="flex min-h-11 items-center gap-2.5 border-b border-line py-2"
          >
            <span className="shrink-0 text-muted">{index + 1}</span>
            <span className="min-w-0 break-words">{song.title}</span>
          </li>
        ))}
      </ol>
    </>
  );
}

function PostBody({ post, importTeams, importWeekOf, importFixed, onImported, onAct }) {
  const isNarrow = useIsNarrow();
  const [reported, setReported] = useState(post.reportedByMe);
  const [reporting, setReporting] = useState(false);
  const reportButton = reportButtonOf({ isMine: post.isMine, reportedByMe: reported });

  const handleReport = () => {
    setReporting(true);
    onAct();
  };
  const handleReported = () => {
    setReported(true);
    setReporting(false);
  };

  // The action row is one tree for both widths: it holds the import dialog,
  // which must not lose what was arranged in it when the width crosses 768px.
  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {isNarrow ? <NarrowArticle post={post} /> : <WideArticle post={post} />}
      </div>
      <div
        className={cn(
          "flex items-center gap-2 border-t border-line px-4",
          isNarrow ? "py-2 text-title" : "flex-wrap justify-between py-3"
        )}
      >
        <ImportContiButton
          disabled={importTeams.length === 0}
          postId={post.id}
          teams={importTeams}
          initialWeekOf={importWeekOf}
          fixed={importFixed}
          onImported={onImported}
          onOpen={onAct}
          className={isNarrow ? "flex-1 [&_svg]:hidden" : undefined}
        />
        <Button
          variant="ghost"
          disabled={reportButton.disabled}
          className={isNarrow ? "[&_svg]:hidden" : undefined}
          onClick={handleReport}
        >
          <Flag strokeWidth={1.5} />
          {reportButton.label}
        </Button>
      </div>
      {reporting ? (
        <ReportPostDialog
          postId={post.id}
          onClose={() => setReporting(false)}
          onReported={handleReported}
        />
      ) : null}
    </>
  );
}

// The import props default so a panel mounted without them (no team to import
// into) still draws its button, disabled. `onAct` hears that a dialog on
// this post was opened.
export default function PostDetail({
  status,
  post,
  error,
  importTeams = [],
  importWeekOf = null,
  importFixed = null,
  onImported = () => {},
  onAct = () => {},
}) {
  if (status === "idle") return null;
  // Ready: the body scrolls and the action row stays at the panel's foot, as in
  // the mockup, so the buttons do not move with the number of songs.
  if (status === "ready") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PostBody
          key={post.id}
          post={post}
          importTeams={importTeams}
          importWeekOf={importWeekOf}
          importFixed={importFixed}
          onImported={onImported}
          onAct={onAct}
        />
      </div>
    );
  }
  return (
    <div className="p-4">
      {status === "loading" ? <p className="text-body text-muted">불러오는 중…</p> : null}
      {status === "error" ? (
        <Alert variant="destructive">
          <AlertDescription>{alertMessageOf(error)}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
