/**
 * @vitest-environment jsdom
 *
 * The "내 글" tab's content, given a state. It asks nothing on its own: the
 * list comes from useMyPosts in AccountScreen. Opening the remove dialog sends
 * nothing either, so fetch is stubbed to throw on any call.
 *
 * jsdom has no rendering engine: the season dot's colour and the row layout
 * stay on the manual list.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";

import MyPostsPanel from "./my-posts-panel";
import type { BoardListItem } from "../../api/board";
import { toFormError } from "../../lib/api-error";
import type { MyPostsState } from "../../lib/my-posts";

const NEWER: BoardListItem = {
  id: "p-1220",
  title: "대림절 넷째 주일",
  worshipDate: "2026-12-20",
  season: "christmas",
  authorNickname: "찬양인도자",
  songCount: 5,
  firstSongTitles: ["오 베들레헴 작은 골", "내 영혼이 은총 입어", "십자가를 질 수 있나"],
  isMine: true,
};

const OLDER: BoardListItem = {
  id: "p-0405",
  title: "부활 주일",
  worshipDate: "2026-04-05",
  season: null,
  authorNickname: "찬양인도자",
  songCount: 2,
  firstSongTitles: ["살아계신 주", "무덤에 머물러"],
  isMine: true,
};

function BoardProbe() {
  const location = useLocation();
  return <output data-testid="board-state">{JSON.stringify(location.state)}</output>;
}

function renderPanel(state: MyPostsState, onDrop = vi.fn()) {
  const view = render(
    <MemoryRouter initialEntries={["/account?tab=posts"]}>
      <Routes>
        <Route path="/account" element={<MyPostsPanel state={state} onDrop={onDrop} />} />
        <Route path="/board" element={<BoardProbe />} />
      </Routes>
    </MemoryRouter>
  );
  return { ...view, onDrop };
}

const rows = () => within(screen.getByRole("list", { name: "내 글" })).getAllByRole("listitem");

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("MyPostsPanel must not send a request on its own");
    })
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("내 글 목록", () => {
  // AC-114 — the server's order, not re-sorted.
  it("AC-114 ready 면 행을 받은 순서대로 그려야 한다", () => {
    renderPanel({ status: "ready", posts: [NEWER, OLDER] });

    const items = rows();
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain("대림절 넷째 주일");
    expect(items[1].textContent).toContain("부활 주일");
  });

  // AC-114 · AC-126 — every row has a button named exactly 삭제.
  it("AC-114 행마다 제목·곡 미리보기·곡 수·예배일·삭제를 보여주고 작성자는 없어야 한다", () => {
    renderPanel({ status: "ready", posts: [NEWER, OLDER] });

    const [first, second] = rows();
    expect(within(first).getByRole("link", { name: "대림절 넷째 주일" })).toBeTruthy();
    expect(
      within(first).getByText("오 베들레헴 작은 골 · 내 영혼이 은총 입어 · 십자가를 질 수 있나 …")
    ).toBeTruthy();
    expect(within(first).getByText("5곡")).toBeTruthy();
    expect(within(first).getByText("2026년 12월 20일")).toBeTruthy();
    expect(within(first).getByRole("button", { name: "삭제" })).toBeTruthy();

    expect(within(second).getByRole("link", { name: "부활 주일" })).toBeTruthy();
    // Every title shown: no trailing ellipsis.
    expect(within(second).getByText("살아계신 주 · 무덤에 머물러")).toBeTruthy();
    expect(within(second).getByText("2곡")).toBeTruthy();
    expect(within(second).getByText("2026년 4월 5일")).toBeTruthy();

    // Every row is the caller's own: no author column.
    expect(screen.queryByText("찬양인도자")).toBeNull();
  });

  // AC-114 — the season dot is named when there is a season, hidden otherwise.
  it("AC-114 절기 있는 행만 절기 이름의 img 가 있어야 한다", () => {
    renderPanel({ status: "ready", posts: [NEWER, OLDER] });

    const [first, second] = rows();
    expect(within(first).getByRole("img", { name: "성탄절" })).toBeTruthy();
    expect(within(second).queryByRole("img")).toBeNull();
  });

  // AC-114
  it("AC-114 제목 줄에 게시한 콘티 · 글 수 · 예배일 최신순이 이 순서로 있어야 한다", () => {
    const { container } = renderPanel({ status: "ready", posts: [NEWER, OLDER] });

    expect(container.textContent).toMatch(/게시한 콘티\s*2\s*예배일 최신순/);
  });

  // AC-114 — only the title is a link: the row's button must not sit inside one.
  it("AC-114 제목은 /board 링크이고 삭제 버튼은 링크 밖에 있어야 한다", () => {
    renderPanel({ status: "ready", posts: [NEWER, OLDER] });

    const [first] = rows();
    const link = within(first).getByRole("link", { name: "대림절 넷째 주일" });
    expect(link.getAttribute("href")).toBe("/board");
    expect(within(first).getAllByRole("link")).toHaveLength(1);
    expect(within(first).getByRole("button", { name: "삭제" }).closest("a")).toBeNull();
  });

  // AC-114 — the board reads this state to open that month and select that post.
  it("AC-114 제목을 누르면 /board 로 가고 state 가 posted {id, worshipDate} 여야 한다", () => {
    renderPanel({ status: "ready", posts: [NEWER, OLDER] });

    fireEvent.click(screen.getByRole("link", { name: "대림절 넷째 주일" }));

    expect(JSON.parse(screen.getByTestId("board-state").textContent ?? "null")).toEqual({
      posted: { id: "p-1220", worshipDate: "2026-12-20" },
    });
  });

  // AC-114
  it("AC-114 두 번째 행 제목을 누르면 그 글의 id·예배일이 state 로 가야 한다", () => {
    renderPanel({ status: "ready", posts: [NEWER, OLDER] });

    fireEvent.click(screen.getByRole("link", { name: "부활 주일" }));

    expect(JSON.parse(screen.getByTestId("board-state").textContent ?? "null")).toEqual({
      posted: { id: "p-0405", worshipDate: "2026-04-05" },
    });
  });
});

describe("내 글 빈 목록", () => {
  // AC-115 · AC-126 — no rows, no 삭제 button.
  it("AC-115 0개면 올린 콘티 없음과 게시판 링크, 글 수 0 을 보여줘야 한다", () => {
    const { container } = renderPanel({ status: "ready", posts: [] });

    expect(screen.getByText("올린 콘티 없음")).toBeTruthy();
    const link = screen.getByRole("link", { name: "게시판에 콘티 올리기" });
    expect(link.getAttribute("href")).toBe("/board");
    expect(container.textContent).toMatch(/게시한 콘티\s*0/);
    expect(screen.queryByRole("button", { name: "삭제" })).toBeNull();
  });
});

describe("내 글 불러오는 중 · 실패", () => {
  // AC-116
  it("AC-116 loading 이면 불러오는 중…만 있고 빈 목록 문구·글 수가 없어야 한다", () => {
    const { container } = renderPanel({ status: "loading" });

    expect(screen.getByText("불러오는 중…")).toBeTruthy();
    expect(screen.queryByText("올린 콘티 없음")).toBeNull();
    expect(container.textContent).not.toMatch(/게시한 콘티\s*\d/);
    expect(screen.queryByRole("list", { name: "내 글" })).toBeNull();
  });

  // AC-116
  it("AC-116 failed 면 오류 문구만 있고 빈 목록 문구·글 수가 없어야 한다", () => {
    const { container } = renderPanel({
      status: "failed",
      error: toFormError("내 글을 불러오지 못했습니다."),
    });

    expect(screen.getByRole("alert").textContent).toContain("내 글을 불러오지 못했습니다.");
    expect(screen.queryByText("올린 콘티 없음")).toBeNull();
    expect(screen.queryByText("불러오는 중…")).toBeNull();
    expect(container.textContent).not.toMatch(/게시한 콘티\s*\d/);
  });
});

describe("삭제 열기", () => {
  // AC-117 · AC-126 · AC-127 · AC-128 — opening the dialog is local: no request, no drop.
  it("AC-117 행의 삭제를 누르면 그 글 제목의 대화상자가 열리고 요청·onDrop 이 0건이어야 한다", () => {
    const { onDrop } = renderPanel({ status: "ready", posts: [NEWER, OLDER] });

    fireEvent.click(within(rows()[1]).getByRole("button", { name: "삭제" }));

    const dialog = screen.getByRole("dialog", { name: "삭제" });
    expect(within(dialog).getByText("‘부활 주일’을 게시판에서 삭제합니다.")).toBeTruthy();
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(onDrop).not.toHaveBeenCalled();
  });

  // AC-117
  it("AC-117 대화상자에서 취소하면 닫히고 행이 그대로여야 한다", () => {
    const { onDrop } = renderPanel({ status: "ready", posts: [NEWER, OLDER] });
    fireEvent.click(within(rows()[0]).getByRole("button", { name: "삭제" }));

    fireEvent.click(
      within(screen.getByRole("dialog", { name: "삭제" })).getByRole("button", {
        name: "취소",
      })
    );

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(rows()).toHaveLength(2);
    expect(onDrop).not.toHaveBeenCalled();
  });
});
