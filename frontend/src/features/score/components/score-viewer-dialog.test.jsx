/** @vitest-environment jsdom */

/**
 * Pins the library's score viewer: a big, uncropped look at one song with
 * three ways out (콘티에 넣기, 수정, 닫기) plus Esc and a press-and-release on
 * the backdrop. The viewer never closes itself; the page owns that state.
 *
 * The viewer is always found by its name: the card's ⋮ menu is a Popover,
 * which is a `dialog` too.
 */

import { readFileSync } from "node:fs";

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import ScoreViewerDialog from "./score-viewer-dialog";

const SIGNED_SONG = {
  song_id: "song-1",
  title: "은혜",
  file_url: "https://files.example.com/a.png",
  download_url: "https://s3.example.com/a.png?sig=1",
  created_at: "2026-10-01T00:00:00Z",
  use_count: 2,
};

const UNSIGNED_SONG = {
  song_id: "song-2",
  title: "주의 사랑",
  file_url: "https://files.example.com/b.png",
  download_url: null,
  created_at: "2026-10-02T00:00:00Z",
  use_count: 0,
};

const LOAD_FAILED = "악보 이미지를 불러오지 못했습니다.";

afterEach(cleanup);

function renderViewer({ open = true, song = SIGNED_SONG } = {}) {
  const handlers = {
    onClose: vi.fn(),
    onPlaceRequest: vi.fn(),
    onEditRequest: vi.fn(),
  };
  const utils = render(<ScoreViewerDialog open={open} song={song} {...handlers} />);
  return { ...utils, ...handlers };
}

const viewerOf = (title) => screen.getByRole("dialog", { name: title });

function pressAndRelease(element) {
  fireEvent.mouseDown(element);
  fireEvent.click(element);
}

// AC-1
it("open 이 false 면 보는 창을 그리지 않아야 한다", () => {
  // Arrange & Act
  renderViewer({ open: false });

  // Assert
  expect(screen.queryByRole("dialog", { name: SIGNED_SONG.title })).toBeNull();
  expect(screen.queryByAltText(SIGNED_SONG.title)).toBeNull();
});

// AC-1
it("open 이어도 곡이 null 이면 아무것도 그리지 않아야 한다", () => {
  // Arrange & Act
  const { container } = renderViewer({ song: null });

  // Assert
  expect(container.innerHTML).toBe("");
});

// AC-1
it("open 이고 곡이 있으면 그 곡 제목을 이름으로 한 dialog 와 제목 heading 이 있어야 한다", () => {
  // Arrange & Act
  renderViewer();

  // Assert
  const viewer = viewerOf(SIGNED_SONG.title);
  expect(viewer.getAttribute("aria-modal")).toBe("true");
  const heading = within(viewer).getByRole("heading", { name: SIGNED_SONG.title });
  expect(heading.textContent).toBe(SIGNED_SONG.title);
  expect(within(viewer).getByText("악보 보기")).toBeTruthy();
});

// AC-2
it("download_url 이 있으면 이미지 src 는 download_url 이고 alt 는 제목이어야 한다", () => {
  // Arrange & Act
  renderViewer({ song: SIGNED_SONG });

  // Assert
  const image = within(viewerOf(SIGNED_SONG.title)).getByRole("img");
  expect(image.getAttribute("src")).toBe("https://s3.example.com/a.png?sig=1");
  expect(image.getAttribute("alt")).toBe("은혜");
});

// AC-2
it("download_url 이 null 이면 이미지 src 는 file_url 이어야 한다", () => {
  // Arrange & Act
  renderViewer({ song: UNSIGNED_SONG });

  // Assert
  const image = within(viewerOf(UNSIGNED_SONG.title)).getByRole("img");
  expect(image.getAttribute("src")).toBe("https://files.example.com/b.png");
  expect(image.getAttribute("alt")).toBe("주의 사랑");
});

// AC-3
it("이미지는 object-contain 이고 object-cover 가 아니어야 한다", () => {
  // Arrange & Act
  renderViewer();

  // Assert — a weak guard; whether nothing is cropped is checked by eye
  const classes = within(viewerOf(SIGNED_SONG.title)).getByRole("img").className.split(/\s+/);
  expect(classes).toContain("object-contain");
  expect(classes).not.toContain("object-cover");
});

// AC-4
it("보는 창 안에 콘티에 넣기·수정·닫기 단추가 정확히 하나씩 있어야 한다", () => {
  // Arrange & Act
  renderViewer();

  // Assert
  const viewer = within(viewerOf(SIGNED_SONG.title));
  for (const name of ["콘티에 넣기", "수정", "닫기"]) {
    const buttons = viewer.getAllByRole("button", { name });
    expect(buttons).toHaveLength(1);
    expect(buttons[0].getAttribute("type")).toBe("button");
  }
  expect(viewer.getAllByRole("button")).toHaveLength(3);
});

// AC-5
it("콘티에 넣기를 누르면 그 곡으로 onPlaceRequest 만 한 번 불러야 한다", () => {
  // Arrange
  const { onPlaceRequest, onEditRequest, onClose } = renderViewer({ song: UNSIGNED_SONG });

  // Act
  fireEvent.click(screen.getByRole("button", { name: "콘티에 넣기" }));

  // Assert
  expect(onPlaceRequest).toHaveBeenCalledTimes(1);
  expect(onPlaceRequest).toHaveBeenCalledWith(UNSIGNED_SONG);
  expect(onEditRequest).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

// AC-6
it("수정을 누르면 그 곡으로 onEditRequest 만 한 번 불러야 한다", () => {
  // Arrange
  const { onPlaceRequest, onEditRequest, onClose } = renderViewer({ song: UNSIGNED_SONG });

  // Act
  fireEvent.click(screen.getByRole("button", { name: "수정" }));

  // Assert
  expect(onEditRequest).toHaveBeenCalledTimes(1);
  expect(onEditRequest).toHaveBeenCalledWith(UNSIGNED_SONG);
  expect(onPlaceRequest).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

// AC-7
it("닫기를 누르면 onClose 를 한 번 부르고 다른 콜백은 부르지 않아야 한다", () => {
  // Arrange
  const { onPlaceRequest, onEditRequest, onClose } = renderViewer();

  // Act
  fireEvent.click(screen.getByRole("button", { name: "닫기" }));

  // Assert
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onPlaceRequest).not.toHaveBeenCalled();
  expect(onEditRequest).not.toHaveBeenCalled();
});

// AC-8
it("열린 채 window 에 Escape 를 보내면 onClose 를 한 번, Enter 는 부르지 않아야 한다", () => {
  // Arrange
  const { onClose } = renderViewer();

  // Act
  fireEvent.keyDown(window, { key: "Enter" });
  const afterEnter = onClose.mock.calls.length;
  fireEvent.keyDown(window, { key: "Escape" });

  // Assert
  expect(afterEnter).toBe(0);
  expect(onClose).toHaveBeenCalledTimes(1);
});

// AC-8
it("open 을 false 로 바꾼 뒤 Escape 를 보내면 onClose 를 더 부르지 않아야 한다", () => {
  // Arrange
  const { onClose, onPlaceRequest, onEditRequest, rerender } = renderViewer();
  rerender(
    <ScoreViewerDialog
      open={false}
      song={SIGNED_SONG}
      onClose={onClose}
      onPlaceRequest={onPlaceRequest}
      onEditRequest={onEditRequest}
    />
  );

  // Act
  fireEvent.keyDown(window, { key: "Escape" });

  // Assert — the listener left with the dialog
  expect(onClose).not.toHaveBeenCalled();
});

// AC-8
it("닫혀 있는 동안 Escape 를 보내면 onClose 를 부르지 않아야 한다", () => {
  // Arrange
  const { onClose } = renderViewer({ open: false });

  // Act
  fireEvent.keyDown(window, { key: "Escape" });

  // Assert
  expect(onClose).not.toHaveBeenCalled();
});

// AC-9
it("덮개에서 누르고 떼면 onClose 를 한 번 불러야 한다", () => {
  // Arrange
  const { onClose } = renderViewer();
  const backdrop = viewerOf(SIGNED_SONG.title).parentElement;

  // Act
  pressAndRelease(backdrop);

  // Assert
  expect(onClose).toHaveBeenCalledTimes(1);
});

// AC-9
it("dialog 판이나 이미지를 누르고 떼면 onClose 를 부르지 않아야 한다", () => {
  // Arrange
  const { onClose } = renderViewer();
  const viewer = viewerOf(SIGNED_SONG.title);

  // Act
  pressAndRelease(viewer);
  pressAndRelease(within(viewer).getByRole("img"));

  // Assert
  expect(onClose).not.toHaveBeenCalled();
});

// AC-9 (#36: a drag that starts inside and ends on the backdrop)
it("dialog 에서 누르고 덮개에서 떼면 onClose 를 부르지 않아야 한다", () => {
  // Arrange
  const { onClose } = renderViewer();
  const viewer = viewerOf(SIGNED_SONG.title);
  const backdrop = viewer.parentElement;

  // Act
  fireEvent.mouseDown(viewer);
  fireEvent.click(backdrop);

  // Assert
  expect(onClose).not.toHaveBeenCalled();
});

// AC-9
it("덮개에서 누른 적 없이 덮개 click 만 오면 onClose 를 부르지 않아야 한다", () => {
  // Arrange
  const { onClose } = renderViewer();
  const viewer = viewerOf(SIGNED_SONG.title);
  const backdrop = viewer.parentElement;

  // Act — a stale press on the backdrop must not carry over to a later click
  pressAndRelease(backdrop);
  fireEvent.click(backdrop);
  fireEvent.mouseDown(backdrop);
  fireEvent.click(viewer);

  // Assert — only the first press-and-release counts
  expect(onClose).toHaveBeenCalledTimes(1);
});

// AC-10
it("이미지를 못 불러오면 이미지 대신 실패 문구를 보이고 단추 셋은 그대로여야 한다", () => {
  // Arrange
  renderViewer();
  const viewer = within(viewerOf(SIGNED_SONG.title));
  expect(viewer.queryByText(LOAD_FAILED)).toBeNull();

  // Act
  fireEvent.error(viewer.getByRole("img"));

  // Assert
  expect(viewer.queryByRole("img")).toBeNull();
  expect(viewer.getByText(LOAD_FAILED)).toBeTruthy();
  for (const name of ["콘티에 넣기", "수정", "닫기"]) {
    expect(viewer.getAllByRole("button", { name })).toHaveLength(1);
  }
});

// AC-11
it("보는 창·카드·보관함 화면 소스에 토큰 밖 색·글자 클래스가 없어야 한다", () => {
  // Arrange
  const sources = [
    "./score-viewer-dialog.jsx",
    "./saved-scores-card.jsx",
    "../../../pages/library-page.jsx",
  ];
  const forbidden = /stone-|text-\[[0-9]|bg-white|text-white|red-[0-9]/;

  // Act
  const offenders = sources.filter((path) =>
    forbidden.test(readFileSync(new URL(path, import.meta.url), "utf8"))
  );

  // Assert
  expect(offenders).toEqual([]);
});

// M9 9.2: a blank song has no sheet — all three file fields null. The viewer
// says so up front rather than trying an <img> and falling to the load error.
const BLANK_SONG = {
  song_id: "song-3",
  title: "빈 곡",
  file_url: null,
  file_uri: null,
  download_url: null,
  created_at: "2026-10-03T00:00:00Z",
  use_count: 1,
};

// AC-25
it("빈 곡을 열면 '악보 없음' 을 보이고 img 가 없으며 수정·콘티에 넣기는 남아야 한다 AC-25", () => {
  // Arrange & Act
  const { onEditRequest } = renderViewer({ song: BLANK_SONG });

  // Assert
  const viewer = within(viewerOf(BLANK_SONG.title));
  expect(viewer.getByText("악보 없음")).toBeTruthy();
  expect(viewer.queryByRole("img")).toBeNull();
  expect(viewer.queryByText(LOAD_FAILED)).toBeNull();
  for (const name of ["콘티에 넣기", "수정", "닫기"]) {
    expect(viewer.getAllByRole("button", { name })).toHaveLength(1);
  }
  // 수정 is the way a blank song gets its sheet.
  fireEvent.click(viewer.getByRole("button", { name: "수정" }));
  expect(onEditRequest).toHaveBeenCalledWith(BLANK_SONG);
});
