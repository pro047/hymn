import { ArrowUpDown, MessageSquare } from "lucide-react";
import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";

import AppShell from "../components/app-shell";
import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import MonthNav from "../features/board/components/month-nav";
import PostContiButton from "../features/board/components/post-conti-button";
import PostDetail from "../features/board/components/post-detail";
import PostList from "../features/board/components/post-list";
import SeasonChips from "../features/board/components/season-chips";
import { useBoardMonth } from "../features/board/hooks/use-board-month";
import { useBoardPost } from "../features/board/hooks/use-board-post";
import { useUpcomingSunday } from "../features/home/hooks/use-upcoming-sunday";
import { useMyTeams } from "../features/team/hooks/use-my-teams";
import { alertMessageOf } from "../lib/api-error";
import { boardMonthLimit, yearMonthOf } from "../lib/board";
import { importTargetFrom } from "../lib/board-import";
import { leaderTeams, sundayOnOrBefore, yearMonthOfDate } from "../lib/board-post";
import { cn } from "../lib/utils";

// History state is whatever the last navigation left there, so it is checked.
function postedFrom(state) {
  const { id, worshipDate } = state?.posted ?? {};
  if (typeof id !== "string" || typeof worshipDate !== "string") return null;
  return sundayOnOrBefore(worshipDate) === null ? null : { id, worshipDate };
}

export default function BoardPage() {
  const { status: teamsStatus, teams } = useMyTeams();
  const weekOf = useUpcomingSunday();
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
  // Below md only one of the two panels is on screen.
  const [narrowView, setNarrowView] = useState(posted ? "detail" : "list");

  const { status, month, error } = useBoardMonth({ ...view, season, reload });
  // A click belongs to the list it was made on: any other list starts at the
  // post just shared if it holds it, else at its first row, and while there is
  // no list nothing is selected.
  const selectedId =
    month === null
      ? null
      : selection?.month === month
        ? selection.id
        : month.posts.some((post) => post.id === posted?.id)
          ? posted.id
          : (month.posts[0]?.id ?? null);
  const detail = useBoardPost(selectedId);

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
  const handleBackToList = () => setNarrowView("list");
  // The season filter goes too: it could hide the new post.
  const handlePosted = (post) => {
    setPosted(post);
    setView(yearMonthOfDate(post.worshipDate));
    setSeason(null);
    setNarrowView("detail");
    setReload((count) => count + 1);
  };
  const postableTeams = leaderTeams(teams);
  // Entrance ② arrives with a team and week in the address; anything that does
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

  return (
    <AppShell
      teams={teams}
      teamsStatus={teamsStatus}
      weekOf={weekOf}
      crumb={
        <>
          <MessageSquare aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.5} />
          <span className="text-ink-2">게시판</span>
          <span aria-hidden="true" className="text-muted">
            ›
          </span>
          <span className="font-medium text-ink">콘티 나눔</span>
          {month ? <span className="text-meta text-muted">{month.total}</span> : null}
        </>
      }
      actions={
        <>
          <Button variant="ghost" size="sm" disabled>
            <ArrowUpDown strokeWidth={1.5} />
            최신 주일순
          </Button>
          <PostContiButton
            label="내 콘티 올리기"
            disabled={postableTeams.length === 0}
            teams={postableTeams}
            initialWeekOf={weekOf}
            fixed={null}
            onPosted={handlePosted}
          />
        </>
      }
    >
      <div className="flex h-full min-h-0 flex-col">
        <div className="border-b border-line px-3 py-2">
          <SeasonChips
            counts={month?.seasonCounts ?? null}
            selected={season}
            onSelect={handleSelectSeason}
          />
        </div>
        <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
          <div
            className={cn(
              "min-h-0 min-w-0 overflow-y-auto",
              narrowView !== "list" && "max-md:hidden"
            )}
          >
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
              <PostList posts={month.posts} selectedId={selectedId} onSelect={handleSelectPost} />
            ) : null}
          </div>
          <div
            className={cn(
              "min-h-0 min-w-0 overflow-y-auto md:border-l md:border-line",
              narrowView !== "detail" && "max-md:hidden"
            )}
          >
            <PostDetail
              {...detail}
              onBack={handleBackToList}
              importTeams={importTeams}
              importWeekOf={importFixed?.weekOf ?? weekOf}
              importFixed={importFixed}
              onImported={handleImported}
            />
          </div>
        </div>
      </div>
    </AppShell>
  );
}
