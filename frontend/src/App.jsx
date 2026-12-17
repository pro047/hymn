import { Navigate, Route, Routes, useLocation } from "react-router-dom";

import AppShell from "./components/app-shell";
import SiteFooter from "./components/site-footer";
import NicknameSection from "./features/account/nickname-section";
import { useUpcomingSunday } from "./features/home/hooks/use-upcoming-sunday";
import MyTeamsSection from "./features/team/components/my-teams-section";
import { useMyTeams } from "./features/team/hooks/use-my-teams";
import { isAuthenticated } from "./lib/auth-storage";
import { afterAuthPath, inviteCodeFromSearch } from "./lib/invite";
import { LEGAL_PATHS } from "./lib/legal";
import AccountPage from "./pages/account-page";
import BoardPage from "./pages/board-page";
import CreateTeamPage from "./pages/create-team-page";
import ForgotPasswordPage from "./pages/forgot-password-page";
import JoinPage from "./pages/join-page";
import LoginPage from "./pages/login-page";
import MainPage from "./pages/main-page";
import NotFoundPage from "./pages/not-found-page";
import PrivacyPage from "./pages/privacy-page";
import ResetPasswordPage from "./pages/reset-password-page";
import SignupPage from "./pages/signup-page";
import { TeamContiRoute, TeamLibraryRoute, TeamManageRoute } from "./pages/team-routes";
import TermsPage from "./pages/terms-page";

// Without a token apiFetch would take the 401 path, fail to refresh, and
// hard-navigate to /login — replacing the router's own redirect with a full
// page load. So the sign-in is checked before anything that asks the server.
function ProtectedMainPage() {
  if (!isAuthenticated()) {
    return <Navigate to="/login" replace />;
  }
  return <MainPage />;
}

function ProtectedBoardPage() {
  if (!isAuthenticated()) {
    return <Navigate to="/login" replace />;
  }
  return <BoardPage />;
}

// The sidebar asks GET /teams on its own here, apart from the teams section
// below: a team joined on this page shows in the sidebar after the next load.
function AccountShell() {
  const { teams } = useMyTeams();
  const weekOf = useUpcomingSunday();
  return (
    <AppShell
      teams={teams}
      weekOf={weekOf}
      crumb={<span className="font-medium text-ink">마이페이지</span>}
    >
      <AccountPage nicknameSection={<NicknameSection />} teamsSection={<MyTeamsSection />} />
    </AppShell>
  );
}

function CreateTeamShell() {
  const { teams } = useMyTeams();
  const weekOf = useUpcomingSunday();
  return (
    <AppShell
      teams={teams}
      weekOf={weekOf}
      crumb={<span className="font-medium text-ink">팀 만들기</span>}
    >
      <CreateTeamPage />
    </AppShell>
  );
}

function ProtectedAccountPage() {
  if (!isAuthenticated()) {
    return <Navigate to="/login" replace />;
  }
  return <AccountShell />;
}

function ProtectedCreateTeamPage() {
  if (!isAuthenticated()) {
    return <Navigate to="/login" replace />;
  }
  return <CreateTeamShell />;
}

function LoginRoute() {
  const { search } = useLocation();
  if (isAuthenticated()) {
    return <Navigate to={afterAuthPath(inviteCodeFromSearch(search))} replace />;
  }
  return <LoginPage />;
}

function SignupRoute() {
  const { search } = useLocation();
  if (isAuthenticated()) {
    return <Navigate to={afterAuthPath(inviteCodeFromSearch(search))} replace />;
  }
  return <SignupPage />;
}

function App() {
  // Only the viewport-high frame is fixed: the footer stays in view and the
  // page area scrolls inside it, so the window itself never scrolls.
  return (
    <div className="flex h-dvh flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Routes>
          <Route path="/login" element={<LoginRoute />} />
          <Route path="/signup" element={<SignupRoute />} />
          {/* Unwrapped, unlike the two above. A signed-in user can still have
            forgotten their password — /account asks for the very password they
            cannot remember — and the reset link is opened wherever mail is read,
            which may be a browser that is already logged in. Bouncing either
            route to "/" would strand exactly the person they exist for. */}
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/join/:code" element={<JoinPage />} />
          <Route path={LEGAL_PATHS.terms} element={<TermsPage />} />
          <Route path={LEGAL_PATHS.privacy} element={<PrivacyPage />} />
          <Route path="/account" element={<ProtectedAccountPage />} />
          <Route path="/create-team" element={<ProtectedCreateTeamPage />} />
          <Route path="/teams/:teamId/conti/:week" element={<TeamContiRoute />} />
          <Route path="/teams/:teamId/library" element={<TeamLibraryRoute />} />
          <Route path="/teams/:teamId/manage" element={<TeamManageRoute />} />
          <Route path="/board" element={<ProtectedBoardPage />} />
          <Route path="/" element={<ProtectedMainPage />} />
          {/* No redirect: the old /conti/:week and /church are gone, and saying so
            beats landing a bookmark somewhere it did not ask to go. */}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </div>
      <SiteFooter />
    </div>
  );
}

export default App;
