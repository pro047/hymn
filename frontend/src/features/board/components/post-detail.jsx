import { Download, Ellipsis, Flag } from "lucide-react";
import { useState } from "react";

import { TeamAvatar } from "../../../components/app-shell";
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
import { cn } from "../../../lib/utils";
import ReportPostDialog from "./report-post-dialog";

function PostBody({ post, backButton }) {
  const [reported, setReported] = useState(post.reportedByMe);
  const [reporting, setReporting] = useState(false);
  const reportButton = reportButtonOf({ isMine: post.isMine, reportedByMe: reported });

  const handleReported = () => {
    setReported(true);
    setReporting(false);
  };

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {backButton}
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
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3">
        <Button disabled>
          <Download strokeWidth={1.5} />
          우리 팀 콘티로 가져오기
        </Button>
        <Button variant="ghost" disabled={reportButton.disabled} onClick={() => setReporting(true)}>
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

export default function PostDetail({ status, post, error, onBack }) {
  if (status === "idle") return null;
  const backButton = (
    <Button variant="ghost" size="sm" className="mb-2 md:hidden" onClick={onBack}>
      목록
    </Button>
  );
  // Ready: the body scrolls and the action row stays at the panel's foot, as in
  // the mockup, so the buttons do not move with the number of songs.
  if (status === "ready") {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <PostBody key={post.id} post={post} backButton={backButton} />
      </div>
    );
  }
  return (
    <div className="p-4">
      {backButton}
      {status === "loading" ? <p className="text-body text-muted">불러오는 중…</p> : null}
      {status === "error" ? (
        <Alert variant="destructive">
          <AlertDescription>{alertMessageOf(error)}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
