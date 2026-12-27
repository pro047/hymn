/** @vitest-environment jsdom */

/**
 * Where the focus is while a dialog is open: inside it, kept there by Tab, and
 * back on what opened it afterwards. The same for every dialog that covers the
 * page. jsdom moves nothing on Tab, so only the two edges are driven here.
 */
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RemovePostDialog from "./features/account/remove-post-dialog";
import ImportContiDialog from "./features/board/components/import-conti-dialog";
import PostContiDialog from "./features/board/components/post-conti-dialog";
import ReportPostDialog from "./features/board/components/report-post-dialog";
import EditorConfirm from "./features/conti/components/editor-confirm";
import SavedScoresCard from "./features/score/components/saved-scores-card";
import ScoreEditDialog from "./features/score/components/score-edit-dialog";
import ScoreUploadDialog from "./features/score/components/score-upload-dialog";
import ScoreViewerDialog from "./features/score/components/score-viewer-dialog";

const TEAMS = [{ id: "t1", name: "찬양팀", churchId: "c1", churchName: "가교회", role: "leader" }];
const SONG = {
  id: "g1",
  song_id: "g1",
  title: "은혜",
  file_url: "https://cdn.test/g1.png",
  download_url: null,
  use_count: 1,
};
const confirm = (onClose, isNarrow) => (
  <EditorConfirm
    isNarrow={isNarrow}
    label="콘티에서 삭제"
    confirmLabel="삭제"
    cancelLabel="취소"
    onConfirm={() => {}}
    onCancel={onClose}
  />
);

const DIALOGS = [
  [
    "콘티 올리기",
    (onClose) => <PostContiDialog teams={TEAMS} initialWeekOf="2026-12-27" onClose={onClose} />,
  ],
  [
    "콘티 가져오기",
    (onClose) => (
      <ImportContiDialog
        postId="p1"
        teams={TEAMS}
        initialWeekOf="2026-12-27"
        fixed={null}
        onClose={onClose}
      />
    ),
  ],
  ["글 신고", (onClose) => <ReportPostDialog postId="p1" onClose={onClose} />],
  ["글 삭제", (onClose) => <RemovePostDialog post={SONG} onClose={onClose} />],
  ["악보 보기", (onClose) => <ScoreViewerDialog open song={SONG} onClose={onClose} />],
  [
    "콘티에 곡 추가",
    (onClose) => (
      <ScoreUploadDialog open initialMode="library" savedScores={[SONG]} onClose={onClose} />
    ),
  ],
  ["악보 수정", (onClose) => <ScoreEditDialog open score={SONG} onClose={onClose} />],
  ["넓은 화면의 확인 창", (onClose) => confirm(onClose, false)],
];

function Page({ draw }) {
  const [open, setOpen] = useState(false);
  return (
    <MemoryRouter>
      <button type="button" onClick={() => setOpen(true)}>
        열기
      </button>
      {open ? draw(() => setOpen(false)) : null}
      <button type="button">뒤 화면</button>
    </MemoryRouter>
  );
}

const settle = (ms = 20) => act(() => new Promise((resolve) => setTimeout(resolve, ms)));
const press = (name) => {
  const button = screen.getByRole("button", { name });
  act(() => button.focus());
  fireEvent.click(button);
  return button;
};
async function openDialog(draw) {
  render(<Page draw={draw} />);
  const opener = press("열기");
  await settle();
  return { opener, dialog: screen.getByRole("dialog") };
}
const stopsIn = (dialog) =>
  [...dialog.querySelectorAll("button, input, select, a[href]")].filter((stop) => !stop.disabled);
const tab = (shiftKey = false) =>
  fireEvent.keyDown(document.activeElement, { key: "Tab", shiftKey });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 23, 12) });
  localStorage.setItem("hymn_access_token", "token");
  vi.stubGlobal(
    "fetch",
    vi.fn((input) => {
      const path = String(input);
      const body = path.endsWith("/auth/nickname")
        ? { nickname: "찬양" }
        : path.includes("/import-plan/")
          ? { week_of: "2026-12-27", existing: [], songs: [] }
          : [];
      return Promise.resolve({ ok: true, status: 200, json: async () => body });
    })
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe.each(DIALOGS)("%s", (_name, draw) => {
  it("열면 포커스가 안으로 들어가고 Esc 로 닫으면 연 버튼으로 돌아가야 한다", async () => {
    const { opener, dialog } = await openDialog(draw);
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document.activeElement, { key: "Escape" });
    await settle();

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it("Tab 과 Shift+Tab 이 처음과 끝에서 안으로 돌아야 한다", async () => {
    const { dialog } = await openDialog(draw);
    const stops = stopsIn(dialog);

    act(() => stops.at(-1).focus());
    tab();
    expect(document.activeElement).toBe(stops[0]);
    tab(true);
    expect(document.activeElement).toBe(stops.at(-1));
  });

  it("뒤 화면으로 포커스가 나가면 안으로 되돌려야 한다", async () => {
    const { dialog } = await openDialog(draw);

    act(() => screen.getByRole("button", { name: "뒤 화면" }).focus());
    await settle();

    expect(dialog.contains(document.activeElement)).toBe(true);
  });
});

it("좁은 화면의 확인 창도 닫으면 연 버튼으로 돌아가야 한다", async () => {
  const { opener } = await openDialog((onClose) => confirm(onClose, true));

  fireEvent.click(screen.getByRole("button", { name: "취소" }));
  await settle();

  expect(document.activeElement).toBe(opener);
});

it("확인 창은 취소에 포커스가 있어야 한다", async () => {
  await openDialog((onClose) => confirm(onClose, false));

  expect(document.activeElement.textContent).toBe("취소");
});

it("달력은 창 밖에 그려져도 포커스를 뺏기지 않고, Esc 는 달력만 닫아야 한다", async () => {
  await openDialog(DIALOGS[1][1]);

  const trigger = press(/12월 27일/);
  await settle();
  const calendar = screen.getByRole("grid").closest('[role="dialog"]');
  expect(calendar.contains(document.activeElement)).toBe(true);
  act(() =>
    within(calendar)
      .getByRole("button", { name: /12월 28일/ })
      .focus()
  );
  expect(document.activeElement.textContent).toBe("28");

  fireEvent.keyDown(document.activeElement, { key: "Escape" });
  await settle();
  expect(screen.queryByRole("grid")).toBeNull();
  expect(screen.getByRole("dialog", { name: "콘티 가져오기" })).toBeTruthy();
  expect(document.activeElement).toBe(trigger);
});

it("곡 메뉴에서 연 수정 창은 닫으면 그 메뉴 버튼으로 돌아가야 한다", async () => {
  function Library() {
    const [editing, setEditing] = useState(null);
    return (
      <>
        <SavedScoresCard scores={[SONG]} onViewRequest={() => {}} onEditRequest={setEditing} />
        <ScoreEditDialog
          key={editing ? "open" : "none"}
          open={editing !== null}
          score={editing}
          onClose={() => setEditing(null)}
        />
      </>
    );
  }
  render(<Library />);
  const trigger = press("은혜 메뉴");
  await settle();

  press("은혜 수정");
  await settle();
  const dialog = screen.getByRole("dialog", { name: "악보 수정" });
  expect(dialog.contains(document.activeElement)).toBe(true);
  fireEvent.click(within(dialog).getByRole("button", { name: "취소" }));
  await settle();

  expect(document.activeElement).toBe(trigger);
});
