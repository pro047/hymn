import { Link } from "react-router-dom";

import { Button } from "../components/ui/button";
import { isAuthenticated } from "../lib/auth-storage";

// Says so instead of redirecting: an old bookmark (/conti/…, /church) that
// silently landed on the main screen would hide that the address is gone.
export default function NotFoundPage() {
  const signedIn = isAuthenticated();
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-white px-4 text-stone-900">
      <p className="text-sm text-stone-700">없는 주소입니다.</p>
      <Button type="button" variant="outline" size="sm" asChild>
        {signedIn ? <Link to="/">메인으로</Link> : <Link to="/login">로그인</Link>}
      </Button>
    </div>
  );
}
