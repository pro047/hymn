import { Download } from "lucide-react";
import { Navigate, useNavigate, useParams } from "react-router-dom";

import { Button } from "../components/ui/button";
import PostContiButton from "../features/board/components/post-conti-button";
import MemberContiView from "../features/conti/components/member-conti-view";
import FirstUseGuide from "../features/team/components/first-use-guide";
import { LeaderOnlyNotice } from "../features/team/components/team-notice";
import TeamLayout from "../features/team/components/team-layout";
import { isAuthenticated } from "../lib/auth-storage";
import { sundayOnOrBefore } from "../lib/board-post";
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

// W10: the leader gets the editor, a member the read-only view. An unreadable
// team list (role null) draws the editor and leaves the refusal to the server,
// without the first-use card: that one is for a known leader.
export function TeamContiRoute() {
  const { teamId, week } = useParams();
  const navigate = useNavigate();
  // The URL may name any day; the screen shows the week the server reads it as.
  const weekOf = sundayOnOrBefore(week);
  const handlePosted = (post) => navigate("/board", { state: { posted: post } });
  const handleImportFromBoard = () =>
    navigate(`/board?team=${encodeURIComponent(teamId)}&week=${weekOf}`);
  const renderActions = ({ team, role }) => (
    <>
      <Button
        variant="ghost"
        size="sm"
        disabled={role !== "leader" || weekOf === null}
        onClick={handleImportFromBoard}
      >
        <Download strokeWidth={1.5} />
        다른 교회 콘티 가져오기
      </Button>
      <PostContiButton
        label="게시판에 올리기"
        disabled={role !== "leader" || weekOf === null}
        teams={team ? [team] : []}
        initialWeekOf={weekOf}
        fixed={{ teamId, weekOf }}
        onPosted={handlePosted}
      />
    </>
  );
  return (
    <SignedIn>
      <TeamLayout teamId={teamId} actions={renderActions}>
        {({ role }) =>
          role === "member" ? (
            <MemberContiView teamId={teamId} weekOf={week} />
          ) : (
            <>
              {role === "leader" ? <FirstUseGuide teamId={teamId} /> : null}
              <ContiPage />
            </>
          )
        }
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
        {({ role }) =>
          role === "member" ? (
            <LeaderOnlyNotice message="보관함은 인도자만 볼 수 있습니다." teamId={teamId} />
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
            <LeaderOnlyNotice message="팀 관리는 인도자만 할 수 있습니다." teamId={teamId} />
          ) : (
            <TeamManagePage
              key={teamId}
              teamId={teamId}
              team={team ? { name: team.name, churchName: team.churchName } : null}
            />
          )
        }
      </TeamLayout>
    </SignedIn>
  );
}
