import { Navigate, useParams } from "react-router-dom";

import MemberContiView from "../features/conti/components/member-conti-view";
import FirstUseGuide from "../features/team/components/first-use-guide";
import { LeaderOnlyNotice } from "../features/team/components/team-notice";
import TeamLayout from "../features/team/components/team-layout";
import { isAuthenticated } from "../lib/auth-storage";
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
  return (
    <SignedIn>
      <TeamLayout teamId={teamId}>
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
            <LibraryPage teamId={teamId} />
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
      <TeamLayout teamId={teamId}>
        {({ team, role }) =>
          role === "member" ? (
            <LeaderOnlyNotice message="팀 관리는 인도자만 할 수 있습니다." teamId={teamId} />
          ) : (
            <TeamManagePage
              teamId={teamId}
              team={team ? { name: team.name, churchName: team.churchName } : null}
            />
          )
        }
      </TeamLayout>
    </SignedIn>
  );
}
