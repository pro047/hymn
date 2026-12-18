/**
 * @vitest-environment jsdom
 *
 * Page-level tests for the password change form. The rules themselves are
 * pinned in lib/validation/auth-schema.test.ts and mirrored by
 * backend/tests/test_auth_password.py; what is checked here is the wiring —
 * that the gate runs before the request, that the server's wording reaches the
 * screen, and that a success ends the session and says so on the next screen.
 *
 * The real LoginPage is mounted at /login rather than a stub, because the
 * confirmation is handed between the two files through router state and a stub
 * would pin only the writing half.
 *
 * jsdom has no rendering engine: colour and layout stay on the manual list.
 * Input goes through fireEvent, not user-event, which deadlocks against fake
 * timers (see signup-page.test.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from "react-router-dom";

import AccountPage from "./account-page";
import LoginPage from "./login-page";
import { PASSWORD_CHANGED_NOTICE } from "../lib/auth-notice";
import { PASSWORD_RULE_HINT } from "../lib/validation/auth-schema";

const CURRENT = "Password1";
const NEXT = "Newpassword1";

type Reply = { status?: number; body?: unknown };

/** Bodies posted to /auth/password, in call order. Its length is the request count. */
let posted: Array<Record<string, unknown>> = [];

function mockChangePassword(reply: Reply = {}) {
  posted = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://test.local");
      if (!url.pathname.endsWith("/auth/password")) {
        throw new Error(`unexpected request to ${url.pathname}`);
      }
      posted.push(JSON.parse(String(init?.body ?? "{}")));
      const status = reply.status ?? 204;
      return Promise.resolve({
        ok: status < 400,
        status,
        json: async () => {
          // A real 204 has no body and this is what fetch does with it. The
          // success path must not read one; if it starts to, this throws rather
          // than quietly handing it undefined.
          if (status === 204) throw new SyntaxError("Unexpected end of JSON input");
          return reply.body;
        },
      } as Response);
    })
  );
}

const renderAccount = () =>
  render(
    <MemoryRouter initialEntries={["/account"]}>
      <Routes>
        <Route path="/account" element={<AccountPage />} />
        <Route path="/login" element={<LoginPage />} />
      </Routes>
    </MemoryRouter>
  );

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const fill = ({ current = CURRENT, next = NEXT, confirm = NEXT } = {}) => {
  type("현재 비밀번호", current);
  type("새 비밀번호", next);
  type("새 비밀번호 확인", confirm);
};

/** Submits and flushes the promises the click sets off. */
const submit = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "비밀번호 변경" }));
  });
};

const onAccountPage = () => screen.queryByLabelText("새 비밀번호 확인") !== null;

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "old-access");
  localStorage.setItem("hymn_refresh_token", "old-refresh");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("비밀번호 변경", () => {
  it("성공하면 토큰을 지우고 로그인 화면으로 보내야 한다", async () => {
    mockChangePassword();
    renderAccount();

    fill();
    await submit();

    // The server revoked every refresh token the account had, this tab's
    // included, so leaving them in storage would only mean the next request
    // discovers that. Clearing them is also what stops LoginRoute from
    // bouncing this navigation straight back home.
    expect(localStorage.getItem("hymn_access_token")).toBeNull();
    expect(localStorage.getItem("hymn_refresh_token")).toBeNull();
    expect(onAccountPage()).toBe(false);
    expect(screen.getByRole("button", { name: "로그인" })).toBeTruthy();
  });

  it("성공하면 로그인 화면에 변경 안내를 보여줘야 한다", async () => {
    mockChangePassword();
    renderAccount();

    fill();
    await submit();

    // Without it the login screen appearing is indistinguishable from a session
    // that simply expired, and the user has no confirmation the change landed.
    expect(screen.getByText(PASSWORD_CHANGED_NOTICE)).toBeTruthy();
  });

  it("변경 전에 로그아웃된다는 것을 미리 알려야 한다", () => {
    mockChangePassword();
    renderAccount();

    // The consequence is not recoverable by going back, so it belongs next to
    // the button rather than in the confirmation afterwards.
    expect(screen.getByText(/모든 기기에서 로그아웃/)).toBeTruthy();
  });

  it("규칙에 어긋나는 새 비밀번호면 요청을 보내지 않아야 한다", async () => {
    mockChangePassword();
    renderAccount();

    // No uppercase. The server would answer 422; catching it here spares the
    // round trip and, on this route, a slot in a 10/minute budget.
    fill({ next: "newpassword1", confirm: "newpassword1" });
    await submit();

    expect(posted).toHaveLength(0);
    expect(screen.getByText("영문 대문자와 소문자를 모두 포함해야 합니다.")).toBeTruthy();
  });

  it("새 비밀번호가 현재 비밀번호와 같으면 요청을 보내지 않아야 한다", async () => {
    mockChangePassword();
    renderAccount();

    fill({ next: CURRENT, confirm: CURRENT });
    await submit();

    expect(posted).toHaveLength(0);
    // Filed under new_password rather than shown as an alert: the server's own
    // copy of this rule is a model validator and arrives with no field, so this
    // placement exists only here.
    expect(screen.getByLabelText("새 비밀번호").getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("새 비밀번호가 현재 비밀번호와 같습니다.")).toBeTruthy();
  });

  it("확인란이 다르면 짝 오류를 표시하고, 한쪽을 고치면 사라져야 한다", async () => {
    mockChangePassword();
    renderAccount();

    fill({ confirm: "Different1" });
    await submit();
    expect(posted).toHaveLength(0);
    expect(screen.getByText("비밀번호가 일치하지 않습니다.")).toBeTruthy();

    // The message is filed under new_password_confirm alone, so editing the
    // *other* half is what FIELDS_SETTLED_TOGETHER has to cover. Fixing it from
    // this side must not leave the error on a field that now matches.
    type("새 비밀번호", "Different1");

    expect(screen.queryByText("비밀번호가 일치하지 않습니다.")).toBeNull();
    expect(screen.getByLabelText("새 비밀번호 확인").getAttribute("aria-invalid")).toBe("false");
  });

  it("현재 비밀번호가 틀리면 화면에 남아 서버 문구를 보여줘야 한다", async () => {
    mockChangePassword({ status: 403, body: { detail: "현재 비밀번호가 올바르지 않습니다." } });
    renderAccount();

    fill();
    await submit();

    expect(screen.getByText("현재 비밀번호가 올바르지 않습니다.")).toBeTruthy();
    // 403 and not 401 is what keeps this true: apiFetch answers a 401 by
    // refreshing, retrying and then clearing storage, so a typo would sign the
    // user out instead of telling them about the typo.
    expect(onAccountPage()).toBe(true);
    expect(localStorage.getItem("hymn_access_token")).toBe("old-access");
  });

  it("실패하면 입력값을 지우지 않아야 한다", async () => {
    mockChangePassword({ status: 403, body: { detail: "현재 비밀번호가 올바르지 않습니다." } });
    renderAccount();

    fill();
    await submit();

    // Only the wrong field needs retyping. Clearing all three on a rejection
    // would make one typo cost the whole form.
    expect((screen.getByLabelText("새 비밀번호") as HTMLInputElement).value).toBe(NEXT);
  });

  it("비밀번호 규칙을 입력 전부터 보여줘야 한다", () => {
    mockChangePassword();
    renderAccount();

    expect(screen.getByText(PASSWORD_RULE_HINT)).toBeTruthy();
  });
});

describe("마이페이지의 탈퇴", () => {
  // AC-28
  it("AC-28 마이페이지에 [탈퇴] 버튼이 보여야 한다", () => {
    mockChangePassword();
    renderAccount();

    expect(screen.getByRole("button", { name: "탈퇴" })).toBeTruthy();
    // The password form is still there next to it.
    expect(screen.getByRole("button", { name: "비밀번호 변경" })).toBeTruthy();
  });

  // AC-28 — the withdraw card loads nothing on its own.
  it("AC-28 마운트만으로는 요청이 0건이어야 한다", () => {
    mockChangePassword();
    renderAccount();

    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(posted).toHaveLength(0);
  });
});

describe("로그인 화면의 변경 안내", () => {
  it("그냥 로그인 화면에 오면 안내가 없어야 한다", () => {
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage />
      </MemoryRouter>
    );

    // It describes how the user got here. Showing it to everyone would tell a
    // visitor their password changed when it did not.
    expect(screen.queryByText(PASSWORD_CHANGED_NOTICE)).toBeNull();
  });
});

describe("마이페이지의 슬롯 순서", () => {
  // AC-20 — the nickname card sits above the teams list, which sits above the password card.
  it("AC-20 닉네임 슬롯 → 팀 슬롯 → 비밀번호 변경 제목 순서여야 한다", () => {
    mockChangePassword();
    render(
      <MemoryRouter initialEntries={["/account"]}>
        <AccountPage
          nicknameSection={<div data-testid="nickname-slot" />}
          teamsSection={<div data-testid="teams-slot" />}
        />
      </MemoryRouter>
    );

    const nodes = [
      screen.getByTestId("nickname-slot"),
      screen.getByTestId("teams-slot"),
      screen.getByRole("heading", { name: "비밀번호 변경" }),
    ];
    for (let index = 1; index < nodes.length; index += 1) {
      const relation = nodes[index - 1].compareDocumentPosition(nodes[index]);
      expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // The slots are filled in, not fetched: rendering them sends nothing.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  // AC-20 — with no slot given, the page renders without one.
  it("AC-20 슬롯 없이 렌더하면 닉네임 카드가 없어야 한다", () => {
    mockChangePassword();
    renderAccount();

    expect(screen.queryByRole("heading", { name: "닉네임" })).toBeNull();
  });
});

/** Where the router is now: pathname plus search. */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

function BackButton() {
  const navigate = useNavigate();
  return (
    <button type="button" onClick={() => navigate(-1)}>
      뒤로
    </button>
  );
}

const POSTS_SLOT = <h2>내 글 슬롯</h2>;

function renderTabs({
  entries = ["/account"],
  postsCount,
}: { entries?: string[]; postsCount?: number | null } = {}) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <Routes>
        <Route
          path="/account"
          element={<AccountPage postsCount={postsCount} postsPanel={POSTS_SLOT} />}
        />
        <Route path="/board" element={<p>게시판 화면</p>} />
      </Routes>
      <LocationProbe />
      <BackButton />
    </MemoryRouter>
  );
}

const tab = (name: string | RegExp) => screen.getByRole("tab", { name });
const accountTab = () => tab("계정");
const postsTab = () => tab(/^내 글/);
const location = () => screen.getByTestId("location").textContent;
const postsSlotVisible = () => screen.queryByRole("heading", { name: "내 글 슬롯" }) !== null;
const passwordVisible = () => screen.queryByRole("heading", { name: "비밀번호 변경" }) !== null;

describe("마이페이지 탭", () => {
  // AC-108
  it("AC-108 /account 로 오면 계정 탭이 선택되고 내 글 슬롯은 접근 트리에 없어야 한다", () => {
    mockChangePassword();
    renderTabs();

    const tablist = screen.getByRole("tablist", { name: "마이페이지" });
    expect(within(tablist).getAllByRole("tab")).toHaveLength(2);
    expect(within(tablist).getByRole("tab", { name: "계정" })).toBeTruthy();
    expect(accountTab().getAttribute("aria-selected")).toBe("true");
    expect(postsTab().getAttribute("aria-selected")).toBe("false");
    expect(passwordVisible()).toBe(true);
    expect(postsSlotVisible()).toBe(false);
    // The visible panel is named by its tab.
    expect(screen.getByRole("tabpanel", { name: "계정" })).toBeTruthy();
  });

  // AC-108 — tab buttons are buttons: a click must not submit the password form.
  it("AC-108 탭은 type=button 이어야 한다", () => {
    mockChangePassword();
    renderTabs();

    expect(accountTab().getAttribute("type")).toBe("button");
    expect(postsTab().getAttribute("type")).toBe("button");
  });

  // AC-109
  it("AC-109 내 글 탭을 누르면 그 탭이 선택되고 슬롯이 보이며 주소가 ?tab=posts 여야 한다", () => {
    mockChangePassword();
    renderTabs();

    fireEvent.click(postsTab());

    expect(postsTab().getAttribute("aria-selected")).toBe("true");
    expect(accountTab().getAttribute("aria-selected")).toBe("false");
    expect(postsSlotVisible()).toBe(true);
    expect(passwordVisible()).toBe(false);
    expect(location()).toBe("/account?tab=posts");
    // Switching tabs sends nothing.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  // AC-109 — both panels stay mounted; the unselected one is hidden.
  it("AC-109 비선택 패널은 언마운트되지 않고 숨겨져 있어야 한다", () => {
    mockChangePassword();
    renderTabs();

    fireEvent.click(postsTab());

    const password = screen.getByRole("heading", { name: "비밀번호 변경", hidden: true });
    expect(password.closest("[hidden]")).not.toBeNull();
    const slot = screen.getByRole("heading", { name: "내 글 슬롯" });
    expect(slot.closest("[hidden]")).toBeNull();
  });

  // AC-109
  it("AC-109 다시 계정 탭을 누르면 주소에서 tab 이 빠지고 입력한 비밀번호가 그대로여야 한다", () => {
    mockChangePassword();
    renderTabs();
    type("현재 비밀번호", CURRENT);

    fireEvent.click(postsTab());
    fireEvent.click(accountTab());

    expect(accountTab().getAttribute("aria-selected")).toBe("true");
    expect(location()).toBe("/account");
    expect(passwordVisible()).toBe(true);
    expect(postsSlotVisible()).toBe(false);
    expect((screen.getByLabelText("현재 비밀번호") as HTMLInputElement).value).toBe(CURRENT);
  });

  // AC-109 — only the tab key changes; anything else on the address stays.
  it("AC-109 탭을 바꿔도 다른 쿼리 키는 남아야 한다", () => {
    mockChangePassword();
    renderTabs({ entries: ["/account?from=board"] });

    fireEvent.click(postsTab());
    const afterPosts = new URLSearchParams(location()?.split("?")[1] ?? "");
    fireEvent.click(accountTab());
    const afterAccount = new URLSearchParams(location()?.split("?")[1] ?? "");

    expect(afterPosts.get("from")).toBe("board");
    expect(afterPosts.get("tab")).toBe("posts");
    expect(afterAccount.get("from")).toBe("board");
    expect(afterAccount.has("tab")).toBe(false);
  });

  // AC-110
  it("AC-110 /account?tab=posts 로 오면 처음부터 내 글 탭이 선택되어야 한다", () => {
    mockChangePassword();
    renderTabs({ entries: ["/account?tab=posts"] });

    expect(postsTab().getAttribute("aria-selected")).toBe("true");
    expect(accountTab().getAttribute("aria-selected")).toBe("false");
    expect(postsSlotVisible()).toBe(true);
    expect(passwordVisible()).toBe(false);
  });

  // AC-110
  it.each(["/account?tab=xyz", "/account?tab=POSTS", "/account?tab="])(
    "AC-110 %s 로 오면 계정 탭이어야 한다",
    (entry) => {
      mockChangePassword();
      renderTabs({ entries: [entry] });

      expect(accountTab().getAttribute("aria-selected")).toBe("true");
      expect(passwordVisible()).toBe(true);
      expect(postsSlotVisible()).toBe(false);
    }
  );

  // AC-111 — tab switches replace the entry, so Back leaves the account page.
  it("AC-111 탭을 여러 번 바꾼 뒤 뒤로 가면 마이페이지 전 화면이어야 한다", () => {
    mockChangePassword();
    renderTabs({ entries: ["/board", "/account"] });

    fireEvent.click(postsTab());
    fireEvent.click(accountTab());
    fireEvent.click(postsTab());
    expect(location()).toBe("/account?tab=posts");
    fireEvent.click(screen.getByRole("button", { name: "뒤로" }));

    expect(location()).toBe("/board");
    expect(screen.getByText("게시판 화면")).toBeTruthy();
  });

  // AC-112
  it("AC-112 postsCount 가 8 이면 내 글 탭 이름에 8 이 있어야 한다", () => {
    mockChangePassword();
    renderTabs({ postsCount: 8 });

    expect(screen.getByRole("tab", { name: /^내 글\s*8$/ })).toBeTruthy();
  });

  // AC-112 — 0 is a number and is shown.
  it("AC-112 postsCount 가 0 이면 내 글 탭 이름에 0 이 있어야 한다", () => {
    mockChangePassword();
    renderTabs({ postsCount: 0 });

    expect(screen.getByRole("tab", { name: /^내 글\s*0$/ })).toBeTruthy();
  });

  // AC-112
  it.each([
    ["null", null],
    ["생략", undefined],
  ])("AC-112 postsCount 가 %s 면 내 글 탭 이름에 숫자가 없어야 한다", (_label, postsCount) => {
    mockChangePassword();
    renderTabs({ postsCount });

    expect(screen.getByRole("tab", { name: /^내 글$/ })).toBeTruthy();
  });

  // AC-113 — nickname → teams → password → withdraw, and no email card.
  it("AC-113 계정 패널은 닉네임 → 팀 → 비밀번호 변경 → 탈퇴 순서이고 이메일 카드가 없어야 한다", () => {
    mockChangePassword();
    render(
      <MemoryRouter initialEntries={["/account"]}>
        <AccountPage
          nicknameSection={<div data-testid="nickname-slot" />}
          teamsSection={<div data-testid="teams-slot" />}
          postsCount={3}
          postsPanel={POSTS_SLOT}
        />
      </MemoryRouter>
    );

    const nodes = [
      screen.getByTestId("nickname-slot"),
      screen.getByTestId("teams-slot"),
      screen.getByRole("heading", { name: "비밀번호 변경" }),
      screen.getByRole("button", { name: "탈퇴" }),
    ];
    for (let index = 1; index < nodes.length; index += 1) {
      const relation = nodes[index - 1].compareDocumentPosition(nodes[index]);
      expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.queryByText(/내 정보/)).toBeNull();
    expect(screen.queryByText(/이메일/)).toBeNull();
    // All four slots filled in, still nothing fetched.
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });
});
