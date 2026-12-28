/**
 * @vitest-environment jsdom
 *
 * The [탈퇴] card on the account page: the typed confirmation, the refusal
 * that names each team, and the way out to /login on success. fetch is the
 * only fake; apiFetch and the token storage are the real ones.
 *
 * jsdom has no rendering engine: colour (text-danger) stays on the manual list.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import WithdrawSection from "./withdraw-section";

const CONFIRM_LABEL = "확인을 위해 '탈퇴'를 입력해 주세요";
const GUIDE = /혼자 속한 팀은 팀과 그 팀의 곡·악보·콘티까지 함께 지워집니다/;

type Reply = { status: number; body?: unknown };

let fetchMock: Mock<typeof fetch>;

function mockWithdraw(reply: Reply = { status: 204 }) {
  fetchMock = vi.fn<typeof fetch>((input) => {
    const url = new URL(String(input), "http://test.local");
    if (!url.pathname.endsWith("/auth/withdraw")) {
      throw new Error(`unexpected request to ${url.pathname}`);
    }
    return Promise.resolve({
      ok: reply.status >= 200 && reply.status < 300,
      status: reply.status,
      json: async () => {
        if (reply.status === 204 || reply.body === undefined) {
          throw new SyntaxError("Unexpected end of JSON input");
        }
        return reply.body;
      },
    } as Response);
  });
  vi.stubGlobal("fetch", fetchMock);
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

const renderSection = () =>
  render(
    <MemoryRouter initialEntries={["/account"]}>
      <Routes>
        <Route path="/account" element={<WithdrawSection />} />
        <Route path="/login" element={<p>로그인 화면</p>} />
        <Route path="/teams/:teamId/manage" element={<p>팀 관리 화면</p>} />
      </Routes>
      <LocationProbe />
    </MemoryRouter>
  );

const currentPath = () => screen.getByTestId("location").textContent;

const open = () => fireEvent.click(screen.getByRole("button", { name: "탈퇴" }));

const typeConfirm = (value: string) =>
  fireEvent.change(screen.getByLabelText(CONFIRM_LABEL), { target: { value } });

const submitButton = () => screen.getByRole("button", { name: "탈퇴하기" }) as HTMLButtonElement;

const submit = async () => {
  await act(async () => {
    fireEvent.click(submitButton());
  });
};

beforeEach(() => {
  localStorage.setItem("hymn_access_token", "old-access");
  localStorage.setItem("hymn_refresh_token", "old-refresh");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("탈퇴 카드 — 처음 화면", () => {
  // AC-23
  it("AC-23 [탈퇴] 버튼이 보이고 누르기 전에는 입력칸이 없어야 한다", () => {
    mockWithdraw();
    renderSection();

    expect(screen.getByRole("button", { name: "탈퇴" })).toBeTruthy();
    expect(screen.queryByLabelText(CONFIRM_LABEL)).toBeNull();
    expect(screen.queryByRole("button", { name: "탈퇴하기" })).toBeNull();
    expect(screen.queryByText(GUIDE)).toBeNull();
  });

  // AC-23 — mounting alone asks the server nothing.
  it("AC-23 마운트만으로는 요청이 0건이어야 한다", () => {
    mockWithdraw();
    renderSection();

    expect(fetchMock).not.toHaveBeenCalled();
  });

  // AC-23
  it("AC-23 [탈퇴] 를 누르면 안내 문구와 입력칸이 보여야 한다", () => {
    mockWithdraw();
    renderSection();

    open();

    expect(screen.getByText(GUIDE)).toBeTruthy();
    expect(screen.getByText(/되돌릴 수 없습니다/)).toBeTruthy();
    expect(screen.getByText(/먼저 인도자를 넘겨야 합니다/)).toBeTruthy();
    expect(
      screen.getByText(
        "게시판에 올린 콘티는 작성자 이름 없이 남습니다. 지우려면 탈퇴 전에 [내 글]에서 삭제해 주세요."
      )
    ).toBeTruthy();
    expect((screen.getByLabelText(CONFIRM_LABEL) as HTMLInputElement).value).toBe("");
    expect(screen.getByRole("button", { name: "취소" })).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("탈퇴 카드 — 확인 입력", () => {
  // AC-24
  it.each(["", "탈퇴 ", " 탈퇴", "탈퇴하기"])(
    "AC-24 입력이 %j 이면 [탈퇴하기] 가 disabled 여야 한다",
    (value) => {
      mockWithdraw();
      renderSection();
      open();

      typeConfirm(value);

      expect(submitButton().disabled).toBe(true);
    }
  );

  // AC-24
  it("AC-24 '탈퇴' 를 입력하면 [탈퇴하기] 가 enabled 여야 한다", () => {
    mockWithdraw();
    renderSection();
    open();

    typeConfirm("탈퇴");

    expect(submitButton().disabled).toBe(false);
  });

  // AC-24
  it("AC-24 disabled 상태에서 눌러도 요청이 0건이어야 한다", async () => {
    mockWithdraw();
    renderSection();
    open();
    typeConfirm("탈퇴 ");

    await submit();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(currentPath()).toBe("/account");
  });

  // AC-24 — enabling it and then breaking the word disables it again.
  it("AC-24 '탈퇴' 를 입력했다가 고치면 다시 disabled 여야 한다", () => {
    mockWithdraw();
    renderSection();
    open();

    typeConfirm("탈퇴");
    typeConfirm("탈퇴d");

    expect(submitButton().disabled).toBe(true);
  });
});

describe("탈퇴 카드 — 요청 결과", () => {
  // AC-25
  it("AC-25 204 면 /login 으로 이동하고 토큰이 지워져야 한다", async () => {
    mockWithdraw({ status: 204 });
    renderSection();
    open();
    typeConfirm("탈퇴");

    await submit();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({ confirm: "탈퇴" });
    expect(currentPath()).toBe("/login");
    expect(screen.getByText("로그인 화면")).toBeTruthy();
    expect(localStorage.getItem("hymn_access_token")).toBeNull();
    expect(localStorage.getItem("hymn_refresh_token")).toBeNull();
  });

  // AC-26
  it("AC-26 409 leader_handover_required 면 화면에 머물러 문장과 팀 관리 링크를 보여야 한다", async () => {
    mockWithdraw({
      status: 409,
      body: {
        detail: {
          message: "탈퇴하기 전에 정리해야 할 팀이 있습니다.",
          blocking_teams: [
            { id: "t1", name: "찬양팀", church_name: "○○교회", reason: "leader_handover_required" },
          ],
        },
      },
    });
    renderSection();
    open();
    typeConfirm("탈퇴");

    await submit();

    expect(currentPath()).toBe("/account");
    expect(screen.getByText("○○교회 찬양팀의 인도자를 넘긴 뒤 탈퇴할 수 있습니다.")).toBeTruthy();
    const link = screen.getByRole("link", { name: "팀 관리로 가기" });
    expect(link.getAttribute("href")).toBe("/teams/t1/manage");
    expect(localStorage.getItem("hymn_access_token")).toBe("old-access");
  });

  // AC-26
  it("AC-26 409 protected_team 이면 그 문장이 보이고 링크는 없어야 한다", async () => {
    mockWithdraw({
      status: 409,
      body: {
        detail: {
          message: "탈퇴하기 전에 정리해야 할 팀이 있습니다.",
          blocking_teams: [
            { id: "t2", name: "찬양팀", church_name: "우리교회", reason: "protected_team" },
          ],
        },
      },
    });
    renderSection();
    open();
    typeConfirm("탈퇴");

    await submit();

    expect(currentPath()).toBe("/account");
    expect(
      screen.getByText(
        "우리교회 찬양팀은 교회 태블릿이 악보를 보는 팀이라 탈퇴로 지울 수 없습니다."
      )
    ).toBeTruthy();
    expect(screen.queryByRole("link", { name: "팀 관리로 가기" })).toBeNull();
  });

  // AC-26 — two teams: one line each, a link only for the one to hand over.
  it("AC-26 두 팀이 걸리면 팀마다 문장이 있고 링크는 넘기기 팀에만 있어야 한다", async () => {
    mockWithdraw({
      status: 409,
      body: {
        detail: {
          message: "탈퇴하기 전에 정리해야 할 팀이 있습니다.",
          blocking_teams: [
            { id: "t2", name: "찬양팀", church_name: "우리교회", reason: "protected_team" },
            { id: "a/b", name: "청년팀", church_name: "", reason: "leader_handover_required" },
          ],
        },
      },
    });
    renderSection();
    open();
    typeConfirm("탈퇴");

    await submit();

    expect(
      screen.getByText(
        "우리교회 찬양팀은 교회 태블릿이 악보를 보는 팀이라 탈퇴로 지울 수 없습니다."
      )
    ).toBeTruthy();
    expect(screen.getByText("청년팀의 인도자를 넘긴 뒤 탈퇴할 수 있습니다.")).toBeTruthy();
    const links = screen.getAllByRole("link", { name: "팀 관리로 가기" });
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/teams/a%2Fb/manage"]);
  });

  // AC-26 — any other failure shows the server's wording and keeps the session.
  it("AC-26 500 이면 화면에 머물러 서버 문구를 보여야 한다", async () => {
    mockWithdraw({ status: 500, body: { detail: "잠시 후 다시 시도해 주세요." } });
    renderSection();
    open();
    typeConfirm("탈퇴");

    await submit();

    expect(currentPath()).toBe("/account");
    expect(screen.getByRole("alert").textContent).toContain("잠시 후 다시 시도해 주세요.");
    expect(localStorage.getItem("hymn_access_token")).toBe("old-access");
  });
});

describe("탈퇴 카드 — 취소", () => {
  // AC-27
  it("AC-27 [취소] 를 누르면 확인 단계가 닫히고 다시 열면 입력칸이 비어 있어야 한다", () => {
    mockWithdraw();
    renderSection();
    open();
    typeConfirm("탈퇴");

    fireEvent.click(screen.getByRole("button", { name: "취소" }));

    expect(screen.queryByLabelText(CONFIRM_LABEL)).toBeNull();
    expect(screen.queryByRole("button", { name: "탈퇴하기" })).toBeNull();

    open();

    expect((screen.getByLabelText(CONFIRM_LABEL) as HTMLInputElement).value).toBe("");
    expect(submitButton().disabled).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
