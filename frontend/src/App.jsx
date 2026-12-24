import { Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from "react-router-dom";

import AppShell from "./components/app-shell";
import SiteFooter from "./components/site-footer";
import AccountScreen from "./features/account/account-screen";
import { useUpcomingSunday } from "./features/home/hooks/use-upcoming-sunday";
import { useMyTeams } from "./features/team/hooks/use-my-teams";
import { isAuthenticated } from "./lib/auth-storage";
import { afterAuthPath, inviteCodeFromSearch } from "./lib/invite";
import { LEGAL_PATHS } from "./lib/legal";
import { tabFromSearch } from "./lib/my-posts";
import { useIsNarrow } from "./lib/use-is-narrow";
import { cn } from "./lib/utils";
import BoardPage from "./pages/board-page";
import CreateTeamPage from "./pages/create-team-page";
import ForgotPasswordPage from "./pages/forgot-password-page";
import JoinPage from "./pages/join-page";
import LoginPage from "./pages/login-page";
import MainPage from "./pages/main-page";
import MyPage from "./pages/my-page";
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

// The sidebar asks GET /teams on its own here, apart from the account screen's
// teams section: a team joined on this page shows in the sidebar after the next load.
//
// Below md each panel is a screen of its own, named as [마이] names it.
function AccountShell() {
  const [searchParams] = useSearchParams();
  const narrowTitle = tabFromSearch(searchParams) === "posts" ? "내 글" : "계정 설정";
  const title = useIsNarrow() ? narrowTitle : "마이페이지";
  const { status, teams } = useMyTeams();
  const weekOf = useUpcomingSunday();
  return (
    <AppShell
      teams={teams}
      teamsStatus={status}
      weekOf={weekOf}
      backToMy
      crumb={<span className="font-medium text-ink">{title}</span>}
    >
      <AccountScreen />
    </AppShell>
  );
}

function CreateTeamShell() {
  const { status, teams } = useMyTeams();
  const weekOf = useUpcomingSunday();
  return (
    <AppShell
      teams={teams}
      teamsStatus={status}
      weekOf={weekOf}
      backToMy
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

function MyShell() {
  const { status, teams } = useMyTeams();
  const weekOf = useUpcomingSunday();
  return (
    <AppShell
      teams={teams}
      teamsStatus={status}
      weekOf={weekOf}
      crumb={<span className="font-medium text-ink">마이</span>}
    >
      <MyPage status={status} teams={teams} />
    </AppShell>
  );
}

// The wide sidebar already holds everything on it.
function ProtectedMyPage() {
  const isNarrow = useIsNarrow();
  if (!isAuthenticated()) {
    return <Navigate to="/login" replace />;
  }
  return isNarrow ? <MyShell /> : <Navigate to="/account" replace />;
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

// Only the viewport-high frame is fixed: the footer stays in view and the page
// area scrolls inside it, so the window itself never scrolls. The safe-area
// padding keeps the page off the notch and the home bar.
function ViewportFrame({ hasFooter }) {
  return (
    <div
      className={cn(
        "flex h-dvh flex-col pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)]",
        hasFooter && "pb-[env(safe-area-inset-bottom)]"
      )}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        <Outlet />
      </div>
      {hasFooter ? <SiteFooter /> : null}
    </div>
  );
}

// Below md an AppShell screen ends in the tab bar, and [마이] holds the legal
// links the footer would.
function ShellFrame() {
  const isNarrow = useIsNarrow();
  return <ViewportFrame hasFooter={!isNarrow} />;
}

function App() {
  return (
    <Routes>
      <Route element={<ShellFrame />}>
        <Route path="/account" element={<ProtectedAccountPage />} />
        <Route path="/my" element={<ProtectedMyPage />} />
        <Route path="/create-team" element={<ProtectedCreateTeamPage />} />
        <Route path="/teams/:teamId/conti/:week" element={<TeamContiRoute />} />
        <Route path="/teams/:teamId/library" element={<TeamLibraryRoute />} />
        <Route path="/teams/:teamId/manage" element={<TeamManageRoute />} />
        <Route path="/board" element={<ProtectedBoardPage />} />
        <Route path="/" element={<ProtectedMainPage />} />
      </Route>
      <Route element={<ViewportFrame hasFooter />}>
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
        {/* No redirect: the old /conti/:week and /church are gone, and saying so
            beats landing a bookmark somewhere it did not ask to go. */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export default App;
