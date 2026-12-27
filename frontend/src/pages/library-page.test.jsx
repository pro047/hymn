/** @vitest-environment jsdom */

/**
 * W11 — a team's library, the leader's half (AC-416).
 *
 * Moved here from home-page.test.jsx when the home page went away: the five
 * leader tests of the library card keep their assertions word for word. The
 * home page reached the card through a "보관함" tab; this page *is* the
 * library, so each test goes straight to the song's ⋮ menu. Who may open the
 * page at all is team-routes' concern (AC-417), not this file's.
 *
 * The hook is replaced so the page is the only thing under test.
 */

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";

import { useScores } from "../features/score/hooks/use-scores";
import LibraryPage from "./library-page";

vi.mock("../features/home/hooks/use-upcoming-sunday", () => ({
  useUpcomingSunday: () => "2026-11-22",
}));

vi.mock("../features/score/hooks/use-scores", () => ({ useScores: vi.fn() }));

// Titled unlike anything else on screen, so a "<title> 수정" button found can
// only be the library card's.
const LIBRARY_SONG = {
  song_id: "lib-1",
  title: "보관함곡",
  file_url: "https://files.example.com/lib.png",
  download_url: "https://s3.example.com/lib.png?sig=1",
  created_at: "2026-10-01T00:00:00Z",
  use_count: 3,
};

const UPLOAD_HEADING = "보관함에서 곡을 골라 콘티에 추가하세요";

let updateSong;
let deleteSong;
let hookValue;

beforeEach(() => {
  updateSong = vi.fn(async () => ({ ok: true }));
  deleteSong = vi.fn(async () => ({ ok: true }));
  hookValue = {
    scores: [],
    totalSongs: 7,
    librarySongs: [LIBRARY_SONG],
    error: "",
    isUploading: false,
    isUpdating: false,
    isPlacingSong: false,
    isReordering: false,
    uploadSong: vi.fn(),
    updateScore: vi.fn(),
    deleteScore: vi.fn(),
    placeSongOnWeek: vi.fn(),
    reorderWeek: vi.fn(),
    updateSong,
    deleteSong,
  };
  useScores.mockReturnValue(hookValue);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderLibrary() {
  return render(
    <MemoryRouter>
      <LibraryPage teamId="t1" />
    </MemoryRouter>
  );
}

async function openLibraryEdit() {
  renderLibrary();
  fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 메뉴` }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 수정` }));
  });
}

// AC-416
it("보관함 화면을 그리면 그 팀 id 로 useScores 를 불러야 한다", () => {
  // Arrange & Act
  renderLibrary();

  // Assert — the team in the address is the one whose library is read
  expect(useScores).toHaveBeenCalled();
  expect(useScores).toHaveBeenCalledWith(expect.objectContaining({ teamId: "t1" }));
});

// AC-416
it("보관함 화면은 총 곡 수와 콘티에 곡 추가 버튼을 보여주고 누르면 보관함 배치 다이얼로그가 열려야 한다", () => {
  // Arrange
  renderLibrary();
  expect(screen.getByText("총 곡 수")).toBeTruthy();
  expect(screen.getByText("7")).toBeTruthy();
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();

  // Act
  fireEvent.click(screen.getByRole("button", { name: "콘티에 곡 추가" }));

  // Assert
  expect(screen.getByText(UPLOAD_HEADING)).toBeTruthy();
});

// AC-416 (was home-page AC-311)
it("인도자가 보관함에서 곡의 수정을 누르면 그 곡 제목으로 수정 다이얼로그가 열려야 한다", async () => {
  // Arrange & Act
  await openLibraryEdit();

  // Assert — the edit form, seeded with the song; not the placement dialog
  expect(screen.getByLabelText("악보 제목").value).toBe(LIBRARY_SONG.title);
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
});

// AC-416 (was home-page AC-312)
it("보관함 수정 다이얼로그에서 제목을 바꿔 저장하면 updateSong 을 곡 id 로 한 번 부르고 닫혀야 한다", async () => {
  // Arrange
  await openLibraryEdit();
  fireEvent.change(screen.getByLabelText("악보 제목"), { target: { value: "새 제목" } });

  // Act
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
  });

  // Assert — song_id, not the dialog's scoreId; the week's updateScore untouched
  expect(updateSong).toHaveBeenCalledTimes(1);
  expect(updateSong).toHaveBeenCalledWith({
    songId: LIBRARY_SONG.song_id,
    title: "새 제목",
    file: null,
    currentTitle: LIBRARY_SONG.title,
  });
  expect(hookValue.updateScore).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("악보 제목")).toBeNull();
});

// AC-416
it("보관함 곡 수정이 실패하면 다이얼로그를 열어 둔 채 서버 문구를 보여야 한다", async () => {
  // Arrange
  updateSong.mockResolvedValue({ ok: false, message: "같은 제목의 곡이 이미 있습니다." });
  await openLibraryEdit();
  fireEvent.change(screen.getByLabelText("악보 제목"), { target: { value: "겹치는 제목" } });

  // Act
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
  });

  // Assert
  expect(screen.getByRole("alert").textContent).toBe("같은 제목의 곡이 이미 있습니다.");
  expect(screen.getByLabelText("악보 제목").value).toBe("겹치는 제목");
});

// AC-416
it("보관함 수정 다이얼로그를 취소하면 updateSong 을 부르지 않고 닫혀야 한다", async () => {
  // Arrange
  await openLibraryEdit();

  // Act
  fireEvent.click(screen.getByRole("button", { name: "취소" }));

  // Assert
  expect(screen.queryByLabelText("악보 제목")).toBeNull();
  expect(updateSong).not.toHaveBeenCalled();
});

// AC-416 (was home-page AC-21)
it("인도자가 보관함에서 곡의 삭제를 누르면 deleteSong 을 곡 id 와 제목으로 한 번 불러야 한다", async () => {
  // Arrange
  renderLibrary();
  fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 메뉴` }));

  // Act
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 삭제` }));
  });

  // Assert — the library song, not a week's score; nothing else fired
  expect(deleteSong).toHaveBeenCalledTimes(1);
  expect(deleteSong).toHaveBeenCalledWith({ songId: "lib-1", title: "보관함곡" });
  expect(hookValue.deleteScore).not.toHaveBeenCalled();
  expect(updateSong).not.toHaveBeenCalled();
  expect(screen.queryByLabelText("악보 제목")).toBeNull();
});

// --- The score viewer (library-viewer) ---
//
// The tile is picked before the viewer opens: the viewer, the edit dialog and
// the upload picker all draw the same alt text. The viewer is always looked up
// by name, because the ⋮ menu is a Popover and that is a `dialog` too.

const SECOND_SONG = {
  song_id: "lib-2",
  title: "둘째곡",
  file_url: "https://files.example.com/lib-2.png",
  download_url: "https://s3.example.com/lib-2.png?sig=2",
  created_at: "2026-10-02T00:00:00Z",
  use_count: 5,
};

const tileOf = (title) => screen.getByAltText(title).closest("button");
const viewerOf = (title) => screen.getByRole("dialog", { name: title });
const queryViewerOf = (title) => screen.queryByRole("dialog", { name: title });

function openViewer(title = LIBRARY_SONG.title) {
  fireEvent.click(tileOf(title));
  return viewerOf(title);
}

// AC-13
it("보관함 타일을 누르면 그 곡의 보는 창이 열리고 배치·수정 다이얼로그는 열리지 않아야 한다", () => {
  // Arrange
  renderLibrary();
  const tile = tileOf(LIBRARY_SONG.title);

  // Act
  fireEvent.click(tile);

  // Assert
  const viewer = viewerOf(LIBRARY_SONG.title);
  expect(within(viewer).getByRole("img").getAttribute("src")).toBe(LIBRARY_SONG.download_url);
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
  expect(screen.queryByLabelText("악보 제목")).toBeNull();
});

// AC-13 (a second tile while the viewer is open shows that song instead)
it("보는 창이 열린 채 다른 곡 타일을 누르면 그 곡 하나만 보여야 한다", () => {
  // Arrange
  hookValue.librarySongs = [LIBRARY_SONG, SECOND_SONG];
  renderLibrary();
  const firstTile = tileOf(LIBRARY_SONG.title);
  const secondTile = tileOf(SECOND_SONG.title);
  fireEvent.click(firstTile);
  expect(viewerOf(LIBRARY_SONG.title)).toBeTruthy();

  // Act
  fireEvent.click(secondTile);

  // Assert
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  const viewer = viewerOf(SECOND_SONG.title);
  expect(within(viewer).getByRole("img").getAttribute("src")).toBe(SECOND_SONG.download_url);
});

// AC-14
it("보는 창에서 콘티에 넣기를 누르면 보는 창이 닫히고 그 곡이 골라진 배치 다이얼로그가 열려야 한다", () => {
  // Arrange — the second song, so a dialog seeded with the first would show
  hookValue.librarySongs = [LIBRARY_SONG, SECOND_SONG];
  renderLibrary();
  const viewer = openViewer(SECOND_SONG.title);

  // Act
  fireEvent.click(within(viewer).getByRole("button", { name: "콘티에 넣기" }));

  // Assert
  expect(queryViewerOf(SECOND_SONG.title)).toBeNull();
  expect(screen.getByText(UPLOAD_HEADING)).toBeTruthy();
  const pressed = screen.getAllByRole("button", { pressed: true });
  expect(pressed).toHaveLength(1);
  expect(pressed[0].textContent).toContain(SECOND_SONG.title);
  expect(pressed[0].textContent).toContain("사용 5회");
  // The dialog's own summary of the picked song, not the picker tile
  const summary = screen.getByText(
    (_, element) =>
      element?.tagName === "DIV" &&
      element.children.length === 0 &&
      /· 사용 5회$/.test(element.textContent ?? "")
  );
  expect(summary).toBeTruthy();
  expect(screen.queryByLabelText("악보 제목")).toBeNull();
});

// AC-14 (the placement dialog closed again leaves the tile working)
it("콘티에 넣기로 연 배치 다이얼로그를 닫은 뒤 타일을 누르면 보는 창이 다시 열려야 한다", () => {
  // Arrange
  renderLibrary();
  const tile = tileOf(LIBRARY_SONG.title);
  fireEvent.click(tile);
  fireEvent.click(
    within(viewerOf(LIBRARY_SONG.title)).getByRole("button", { name: "콘티에 넣기" })
  );
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();

  // Act
  fireEvent.click(tile);

  // Assert
  expect(viewerOf(LIBRARY_SONG.title)).toBeTruthy();
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
});

// AC-15
it("보는 창에서 수정을 누르면 보는 창이 닫히고 그 곡 수정 다이얼로그가 열려 저장하면 updateSong 을 곡 id 로 불러야 한다", async () => {
  // Arrange
  renderLibrary();
  const viewer = openViewer();

  // Act
  await act(async () => {
    fireEvent.click(within(viewer).getByRole("button", { name: "수정" }));
  });

  // Assert — the edit form, seeded with the song; nothing else open
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  expect(screen.getByLabelText("악보 제목").value).toBe(LIBRARY_SONG.title);
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();

  // Act — the edit dialog still saves the library song
  fireEvent.change(screen.getByLabelText("악보 제목"), { target: { value: "새 제목" } });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "저장" }));
  });

  // Assert
  expect(updateSong).toHaveBeenCalledTimes(1);
  expect(updateSong).toHaveBeenCalledWith({
    songId: LIBRARY_SONG.song_id,
    title: "새 제목",
    file: null,
    currentTitle: LIBRARY_SONG.title,
  });
});

// AC-16
it("보는 창에서 Escape 를 누르면 보는 창만 닫히고 다른 다이얼로그는 열리지 않아야 한다", () => {
  // Arrange
  renderLibrary();
  openViewer();

  // Act
  fireEvent.keyDown(window, { key: "Escape" });

  // Assert
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
  expect(screen.queryByLabelText("악보 제목")).toBeNull();
});

// AC-16
it("보는 창의 덮개를 누르고 떼면 보는 창만 닫히고 다시 타일로 열 수 있어야 한다", () => {
  // Arrange
  renderLibrary();
  const tile = tileOf(LIBRARY_SONG.title);
  fireEvent.click(tile);
  const backdrop = viewerOf(LIBRARY_SONG.title).parentElement;

  // Act
  fireEvent.mouseDown(backdrop);
  fireEvent.click(backdrop);

  // Assert
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
  expect(screen.queryByLabelText("악보 제목")).toBeNull();
  fireEvent.click(tile);
  expect(viewerOf(LIBRARY_SONG.title)).toBeTruthy();
});

// AC-17
it("보는 창이 열린 채 배경 메뉴의 수정을 누르면 보는 창이 닫히고 수정 다이얼로그만 열려야 한다", async () => {
  // Arrange
  renderLibrary();
  openViewer();
  fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 메뉴` }));

  // Act
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 수정` }));
  });

  // Assert
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  expect(screen.getByLabelText("악보 제목").value).toBe(LIBRARY_SONG.title);
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
});

// AC-18
it("보는 창이 열린 채 배경 히어로의 콘티에 곡 추가를 누르면 보는 창이 닫히고 배치 다이얼로그만 열려야 한다", () => {
  // Arrange
  renderLibrary();
  openViewer();

  // Act
  fireEvent.click(screen.getByRole("button", { name: "콘티에 곡 추가" }));

  // Assert — the hero's dialog picks nothing in advance
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  expect(screen.getByText(UPLOAD_HEADING)).toBeTruthy();
  expect(screen.queryAllByRole("button", { pressed: true })).toHaveLength(0);
});

// AC-18 (the card's quick upload is the third opener of the upload dialog)
it("보는 창이 열린 채 카드의 업로드로 파일을 고르면 보는 창이 닫히고 업로드 다이얼로그만 열려야 한다", () => {
  // Arrange — jsdom has no object URLs, and the upload dialog previews the file
  const { createObjectURL, revokeObjectURL } = globalThis.URL;
  globalThis.URL.createObjectURL = vi.fn(() => "blob:preview");
  globalThis.URL.revokeObjectURL = vi.fn();
  try {
    const { container } = renderLibrary();
    openViewer();
    const fileInput = container.querySelector('input[type="file"]');
    const file = new File(["x"], "new.png", { type: "image/png" });

    // Act
    fireEvent.change(fileInput, { target: { files: [file] } });

    // Assert
    expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
    expect(screen.getByText("보관함에 새 악보를 추가하세요")).toBeTruthy();
    expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
  } finally {
    cleanup();
    globalThis.URL.createObjectURL = createObjectURL;
    globalThis.URL.revokeObjectURL = revokeObjectURL;
  }
});

// AC-19
it("히어로로 배치 다이얼로그를 연 채 타일을 누르면 보는 창을 열지 않고 다이얼로그를 그대로 둬야 한다", () => {
  // Arrange
  renderLibrary();
  const tile = tileOf(LIBRARY_SONG.title);
  fireEvent.click(screen.getByRole("button", { name: "콘티에 곡 추가" }));
  expect(screen.queryAllByRole("button", { pressed: true })).toHaveLength(0);

  // Act
  fireEvent.click(tile);

  // Assert — ignored: no viewer, and the open dialog was not reseeded with the song
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  expect(screen.getByText(UPLOAD_HEADING)).toBeTruthy();
  expect(screen.queryAllByRole("button", { pressed: true })).toHaveLength(0);
});

// AC-19
it("메뉴의 수정으로 수정 다이얼로그를 연 채 타일을 누르면 보는 창을 열지 않고 수정 다이얼로그만 남아야 한다", async () => {
  // Arrange
  renderLibrary();
  const tile = tileOf(LIBRARY_SONG.title);
  fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 메뉴` }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 수정` }));
  });
  fireEvent.change(screen.getByLabelText("악보 제목"), { target: { value: "쓰던 제목" } });

  // Act
  fireEvent.click(tile);

  // Assert — the half-typed edit survives; no viewer, no placement dialog
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  expect(screen.getByLabelText("악보 제목").value).toBe("쓰던 제목");
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
});

// AC-20
it("보는 창이 열린 채 배경 메뉴의 삭제를 누르면 deleteSong 을 한 번 부르고 보는 창이 닫혀야 한다", async () => {
  // Arrange
  renderLibrary();
  openViewer();
  fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 메뉴` }));

  // Act
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: `${LIBRARY_SONG.title} 삭제` }));
  });

  // Assert
  expect(deleteSong).toHaveBeenCalledTimes(1);
  expect(deleteSong).toHaveBeenCalledWith({ songId: "lib-1", title: "보관함곡" });
  expect(queryViewerOf(LIBRARY_SONG.title)).toBeNull();
  expect(screen.queryByLabelText("악보 제목")).toBeNull();
  expect(screen.queryByText(UPLOAD_HEADING)).toBeNull();
});

describe("보관함 목록의 상태", () => {
  const EMPTY = "아직 올린 악보가 없습니다.";

  it("읽는 중이면 불러오는 중만 보이고 빈 문구와 총 곡 수가 없어야 한다", () => {
    Object.assign(hookValue, { librarySongs: [], totalSongs: 0, libraryStatus: "loading" });

    renderLibrary();

    expect(screen.getByText("불러오는 중…")).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(screen.queryByText("총 곡 수")).toBeNull();
  });

  it("읽지 못하면 오류만 보여야 한다", () => {
    Object.assign(hookValue, {
      librarySongs: [],
      totalSongs: 0,
      libraryStatus: "error",
      error: "보관함 목록을 불러오지 못했습니다.",
    });

    renderLibrary();

    expect(screen.getByRole("alert").textContent).toContain("보관함 목록을 불러오지 못했습니다.");
    expect(screen.queryByText("불러오는 중…")).toBeNull();
    expect(screen.queryByText(EMPTY)).toBeNull();
    expect(screen.queryByText("총 곡 수")).toBeNull();
  });

  it("읽었는데 비었으면 빈 문구와 총 곡 수 0 이어야 한다", () => {
    Object.assign(hookValue, { librarySongs: [], totalSongs: 0, libraryStatus: "ready" });

    renderLibrary();

    expect(screen.getByText(EMPTY)).toBeTruthy();
    expect(screen.getByText("0")).toBeTruthy();
  });
});
