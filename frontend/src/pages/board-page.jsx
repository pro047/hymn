import { ArrowUpDown, MessageSquare, Plus, Upload } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import AppShell from "../components/app-shell";
import TopBarPortal from "../components/top-bar-portal";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import MonthNav from "../features/board/components/month-nav";
import NarrowPostList from "../features/board/components/narrow-post-list";
import PostContiDialog from "../features/board/components/post-conti-dialog";
import PostDetail from "../features/board/components/post-detail";
import PostList from "../features/board/components/post-list";
import SeasonChips from "../features/board/components/season-chips";
import { useBoardMonth } from "../features/board/hooks/use-board-month";
import { useBoardPost } from "../features/board/hooks/use-board-post";
import { useMyTeams } from "../features/team/hooks/use-my-teams";
import { useOpeningDay } from "../features/team/hooks/use-opening-day";
import { alertMessageOf } from "../lib/api-error";
import { boardMonthLimit, yearMonthOf } from "../lib/board";
import { importTargetFrom } from "../lib/board-import";
import { leaderTeams, yearMonthOfDate } from "../lib/board-post";
import { isRealDate } from "../lib/dates";
import { useBackToClose } from "../lib/use-back-to-close";
import { useIsNarrow } from "../lib/use-is-narrow";
import { cn } from "../lib/utils";

// History state is whatever the last navigation left there, so it is checked.
function postedFrom(state) {
  const { id, worshipDate } = state?.posted ?? {};
  if (typeof id !== "string" || typeof worshipDate !== "string") return null;
  return isRealDate(worshipDate) ? { id, worshipDate } : null;
}

export default function BoardPage() {
  const isNarrow = useIsNarrow();
  const { status: teamsStatus, teams } = useMyTeams();
  const openingDayFor = useOpeningDay();
  const [today] = useState(() => yearMonthOf(new Date()));
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // The post just shared, here or from a week's screen: its month opens and it
  // is the row selected.
  const [posted, setPosted] = useState(() => postedFrom(location.state));
  const [view, setView] = useState(() => (posted ? yearMonthOfDate(posted.worshipDate) : today));
  const [reload, setReload] = useState(0);
  const [season, setSeason] = useState(null);
  const [selection, setSelection] = useState(null);
  // Below md only one of the two panels is on screen. Kept at every width, so
  // a post chosen on a wide screen is the one a narrowed screen shows.
  const [narrowView, setNarrowView] = useState(posted ? "detail" : "list");

  const isReading = isNarrow && narrowView === "detail";
  const isListing = isNarrow && !isReading;
  // Held here, not beside the button: the button's place depends on the width,
  // and crossing 768px must not close a dialog that is being filled in.
  const [posting, setPosting] = useState(false);

  const { status, month, error } = useBoardMonth({ ...view, season, reload });
  // A click belongs to the list it was made on: any other list starts at the
  // post just shared if it holds it, else at its first row, and while there is
  // no list nothing is selected.
  const listedId =
    month === null
      ? null
      : selection?.month === month
        ? selection.id
        : month.posts.some((post) => post.id === posted?.id)
          ? posted.id
          : (month.posts[0]?.id ?? null);
  // Below md a post is open only when asked for, and one just shared does not
  // wait for its list, which may fail to load.
  const selectedId = isListing
    ? null
    : isReading && (month === null || selection?.month !== month)
      ? (posted?.id ?? listedId)
      : listedId;
  const detail = useBoardPost(selectedId);

  // Below md the list is taken down while a post is read; where it was scrolled
  // to is kept here and given back to the next one drawn.
  const listScrollRef = useRef(0);
  const restoreListScroll = useCallback((list) => {
    if (list) list.scrollTop = listScrollRef.current;
  }, []);
  const handleListScroll = (event) => {
    listScrollRef.current = event.currentTarget.scrollTop;
  };

  const handleSelectSeason = (nextSeason) => {
    setSeason(nextSeason);
    setNarrowView("list");
  };
  const handleChangeMonth = (nextView) => {
    setView(nextView);
    setNarrowView("list");
  };
  const handleSelectPost = (id) => {
    setSelection({ month, id });
    setNarrowView("detail");
  };
  const handleBackToList = useCallback(() => setNarrowView("list"), []);
  useBackToClose(isReading, handleBackToList);
  // Opening a dialog on a post chooses it: if the width drops below md, that
  // post stays open with the dialog instead of giving way to the list.
  const handleActOnPost = () => handleSelectPost(selectedId);
  // The season filter goes too: it could hide the new post.
  const handlePosted = (post) => {
    listScrollRef.current = 0;
    setPosting(false);
    setPosted(post);
    setView(yearMonthOfDate(post.worshipDate));
    setSeason(null);
    setNarrowView("detail");
    setReload((count) => count + 1);
  };
  const postableTeams = leaderTeams(teams);
  const canPost = postableTeams.length > 0;
  const handleOpenPost = () => setPosting(true);
  const handleClosePost = () => setPosting(false);
  // Entrance ② arrives with a team and day in the address; anything that does
  // not name a team this account leads is ignored, leaving entrance ①.
  const importFixed = importTargetFrom(
    searchParams,
    postableTeams.map((candidate) => candidate.id)
  );
  const fixedTeam = importFixed
    ? postableTeams.find((candidate) => candidate.id === importFixed.teamId)
    : null;
  const importTeams = fixedTeam ? [fixedTeam] : postableTeams;
  const handleImported = ({ teamId, weekOf: importedWeekOf }) =>
    navigate(`/teams/${encodeURIComponent(teamId)}/conti/${importedWeekOf}`);

  const monthNav = (
    <MonthNav
      view={view}
      limit={boardMonthLimit(
        today,
        view,
        month?.monthsWithPosts ?? null,
        month?.yearsWithPosts ?? []
      )}
      monthsWithPosts={month?.monthsWithPosts ?? null}
      yearsWithPosts={month?.yearsWithPosts ?? []}
      count={month?.posts.length}
      onChange={handleChangeMonth}
    />
  );
  const seasonChips = (
    <SeasonChips
      counts={month?.seasonCounts ?? null}
      selected={season}
      onSelect={handleSelectSeason}
    />
  );

  const wideCrumb = (
    <>
      <MessageSquare aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
      <span className="text-ink-2">게시판</span>
      <span aria-hidden="true" className="text-muted">
        ›
      </span>
      <span className="font-medium text-ink">콘티 나눔</span>
      {month ? <span className="text-meta text-muted">{month.total}</span> : null}
    </>
  );
  const wideActions = (
    <>
      <Button variant="ghost" size="sm" disabled>
        <ArrowUpDown strokeWidth={1.5} />
        최신 주일순
      </Button>
      <Button size="sm" disabled={!canPost} onClick={handleOpenPost}>
        <Upload strokeWidth={1.5} />내 콘티 올리기
      </Button>
    </>
  );

  // Both widths share this one tree, so the open post stays mounted (and a
  // dialog on it) when the width crosses 768px.
  return (
    <AppShell
      teams={teams}
      teamsStatus={teamsStatus}
      crumb={isNarrow ? <span className="font-medium text-ink">게시판</span> : wideCrumb}
      actions={isNarrow ? null : wideActions}
      back={isReading ? { label: "목록으로 돌아가기", onBack: handleBackToList } : null}
    >
      <div className="flex h-full min-h-0 flex-col">
        {isListing ? (
          <>
            <TopBarPortal>
              <Button
                variant="ghost"
                size="icon"
                aria-label="내 콘티 올리기"
                disabled={!canPost}
                onClick={handleOpenPost}
                className="[&_svg]:size-5"
              >
                <Plus aria-hidden="true" strokeWidth={1.5} />
              </Button>
            </TopBarPortal>
            {monthNav}
            {seasonChips}
          </>
        ) : null}
        {isNarrow ? null : <div className="border-b border-line px-3 py-2">{seasonChips}</div>}
        {/* Short of room, the post gives way first: the list keeps its 280px. */}
        <div
          className={cn(
            "grid min-h-0 flex-1",
            isNarrow ? "grid-cols-1" : "grid-cols-[minmax(280px,1fr)_minmax(0,420px)]"
          )}
        >
          {isReading ? null : (
            <div
              ref={restoreListScroll}
              onScroll={handleListScroll}
              className="min-h-0 min-w-0 overflow-y-auto"
            >
              {isNarrow ? null : monthNav}
              {status === "loading" ? (
                <p className="px-3 py-4 text-body text-muted">불러오는 중…</p>
              ) : null}
              {status === "error" ? (
                <div className="p-3">
                  <Alert variant="destructive">
                    <AlertDescription>{alertMessageOf(error)}</AlertDescription>
                  </Alert>
                </div>
              ) : null}
              {status === "ready" && month.posts.length === 0 ? (
                <p className="px-3 py-4 text-body text-muted">이 달에 올라온 글이 없습니다.</p>
              ) : null}
              {status === "ready" && month.posts.length > 0 ? (
                isNarrow ? (
                  <NarrowPostList posts={month.posts} onSelect={handleSelectPost} />
                ) : (
                  <PostList
                    posts={month.posts}
                    selectedId={selectedId}
                    onSelect={handleSelectPost}
                  />
                )
              ) : null}
            </div>
          )}
          {isListing ? null : (
            <div
              className={cn("min-h-0 min-w-0 overflow-y-auto", !isNarrow && "border-l border-line")}
            >
              <PostDetail
                {...detail}
                importTeams={importTeams}
                importWeekOf={importFixed?.weekOf ?? openingDayFor(importTeams[0])}
                importFixed={importFixed}
                onImported={handleImported}
                onAct={handleActOnPost}
              />
            </div>
          )}
        </div>
      </div>
      {posting && canPost ? (
        <PostContiDialog
          teams={postableTeams}
          initialWeekOf={openingDayFor(postableTeams[0])}
          fixed={null}
          onClose={handleClosePost}
          onPosted={handlePosted}
        />
      ) : null}
    </AppShell>
  );
}
