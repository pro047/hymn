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

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
