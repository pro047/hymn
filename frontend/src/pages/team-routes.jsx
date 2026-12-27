import { Download, Upload } from "lucide-react";
import { useCallback, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";

import { Button } from "../components/ui/button";
import PostContiDialog from "../features/board/components/post-conti-dialog";
import MemberContiView from "../features/conti/components/member-conti-view";
import FirstUseGuide from "../features/team/components/first-use-guide";
import { LeaderOnlyNotice } from "../features/team/components/team-notice";
import TeamLayout from "../features/team/components/team-layout";
import { isAuthenticated } from "../lib/auth-storage";
import { isBeforeThisWeek, isRealDate } from "../lib/dates";
import { useIsNarrow } from "../lib/use-is-narrow";
import ContiPage from "./conti-page";
import LibraryPage from "./library-page";
import TeamManagePage from "./team-manage-page";

// Each route checks the sign-in before mounting TeamLayout: the layout's first
// act is GET /teams, which without a token would take apiFetch's 401 path and
// hard-navigate to /login, replacing the router's own redirect.
function SignedIn({ children }) {
  if (!isAuthenticated()) return <Navigate to="/login" replace />;
  return children;
}

const NO_DAYS = [];

// The guide reads the team's whole score list, so it also says which days have a
// song. Until it does, and without a guide (role null), the links between contis
// go Sunday to Sunday.
function LeaderConti({ teamId, day, role, isNarrow, menuItems }) {
  const [filed, setFiled] = useState({ teamId, days: NO_DAYS });
  const handleFiledDays = useCallback((days) => setFiled({ teamId, days }), [teamId]);
  const guide =
    role === "leader" ? (
      <FirstUseGuide teamId={teamId} day={day} onFiledDays={handleFiledDays} />
    ) : null;
  return (
    <>
      {isNarrow ? null : guide}
      <ContiPage
        guide={isNarrow ? guide : null}
        menuItems={menuItems}
        filedDays={filed.teamId === teamId ? filed.days : NO_DAYS}
      />
    </>
  );
}

// W10: the leader gets the editor, a member the read-only view. An unreadable
// team list (role null) draws the editor and leaves the refusal to the server,
// without the first-use card: that one is for a known leader.
export function TeamContiRoute() {
  const { teamId, week } = useParams();
  const navigate = useNavigate();
  // The URL may name anything; the board only takes a day that exists.
  const weekOf = isRealDate(week) ? week : null;
  const isNarrow = useIsNarrow();
  // Held here, not beside the button: below md the button is a menu item, and
  // crossing 768px must not close a dialog that is being filled in.
  const [posting, setPosting] = useState(false);
  const canUseBoard = (role) => role === "leader" && weekOf !== null;
  // The import would be refused at its last step: nothing can be filed on a past day.
  const canImport = (role) => canUseBoard(role) && !isBeforeThisWeek(weekOf);
  const handleOpenPost = () => setPosting(true);
  const handleClosePost = () => setPosting(false);
  const handlePosted = (post) => navigate("/board", { state: { posted: post } });
  const handleImportFromBoard = () =>
    navigate(`/board?team=${encodeURIComponent(teamId)}&week=${weekOf}`);
  const renderActions = ({ role }) => (
    <>
      <Button variant="ghost" size="sm" disabled={!canImport(role)} onClick={handleImportFromBoard}>
        <Download strokeWidth={1.5} />
        다른 교회 콘티 가져오기
      </Button>
      <Button size="sm" disabled={!canUseBoard(role)} onClick={handleOpenPost}>
        <Upload strokeWidth={1.5} />
        게시판에 올리기
      </Button>
    </>
  );
  const menuItemsFor = (role) =>
    canUseBoard(role)
      ? [
          { label: "게시판에 올리기", onSelect: handleOpenPost },
          {
            label: "다른 교회 콘티 가져오기",
            onSelect: canImport(role) ? handleImportFromBoard : null,
          },
        ]
      : [];
  return (
    <SignedIn>
      <TeamLayout teamId={teamId} actions={isNarrow ? undefined : renderActions}>
        {({ team, role }) => {
          if (role === "member") return <MemberContiView teamId={teamId} weekOf={week} />;
          return (
            <>
              <LeaderConti
                teamId={teamId}
                day={week}
                role={role}
                isNarrow={isNarrow}
                menuItems={menuItemsFor(role)}
              />
              {posting && canUseBoard(role) ? (
                <PostContiDialog
                  // A day or team that changes under an open dialog starts it over.
                  key={`${teamId}|${weekOf}`}
                  teams={[team]}
                  initialWeekOf={weekOf}
                  fixed={{ teamId, weekOf }}
                  onClose={handleClosePost}
                  onPosted={handlePosted}
                />
              ) : null}
            </>
          );
        }}
      </TeamLayout>
    </SignedIn>
  );
}

// Below md the team can change under the same route. The library and manage
// pages are keyed on it: they hold one team's dialogs and invite code.
//
// W11: a member is told so in words; the library's requests are never sent.
export function TeamLibraryRoute() {
  const { teamId } = useParams();
  return (
    <SignedIn>
      <TeamLayout teamId={teamId}>
        {({ team, role }) =>
          role === "member" ? (
            <LeaderOnlyNotice message="보관함은 인도자만 볼 수 있습니다." team={team} />
          ) : (
            <LibraryPage key={teamId} teamId={teamId} />
          )
        }
      </TeamLayout>
    </SignedIn>
  );
}

// W19, same shape as W11.
export function TeamManageRoute() {
  const { teamId } = useParams();
  return (
    <SignedIn>
      <TeamLayout teamId={teamId} backToMy>
        {({ team, role }) =>
          role === "member" ? (
            <LeaderOnlyNotice message="팀 관리는 인도자만 할 수 있습니다." team={team} />
          ) : (
            <TeamManagePage
              key={teamId}
              teamId={teamId}
              team={
                team
                  ? {
                      name: team.name,
                      churchName: team.churchName,
                      nextContiDate: team.nextContiDate,
                    }
                  : null
              }
            />
          )
        }
      </TeamLayout>
    </SignedIn>
  );
}
