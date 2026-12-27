/** @vitest-environment jsdom */

/**
 * Pins the upload dialog's submit gate and payload.
 *
 * This dialog had no tests, which is why "does the upload button work" could
 * only be answered by opening a browser. Removing the church-name field
 * touched both the gate and the payload, so both are fixed here.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ScoreUploadDialog from "./score-upload-dialog";

// The real DatePicker is a Radix popover wrapped around react-day-picker.
// Driving that in jsdom exercises those libraries rather than this dialog, so
// it is replaced with the smallest thing that can hand a date back.
// The stub also renders whatever `disabled` it was handed, so a test can check
// the restriction actually reaches the calendar. The original bug was that no
// restriction was passed at all, and a mock that swallowed the prop would hide
// a return to exactly that.
vi.mock("../../../components/DatePicker", () => ({
  default: ({ onChange, disabled }) => (
    <>
      <button type="button" onClick={() => onChange(new Date(2026, 7, 2))}>
        주차 고르기
      </button>
      <span data-testid="week-disabled">
        {disabled?.before ? disabled.before.toISOString() : "제한없음"}
      </span>
    </>
  ),
}));

const PDF = () => new File(["x"], "score.pdf", { type: "application/pdf" });

function renderDialog(overrides = {}) {
  const onUploadSubmit = vi.fn().mockResolvedValue({ ok: true });
  const props = {
    open: true,
    onClose: vi.fn(),
    onUploadSubmit,
    onApplySavedScore: vi.fn(),
    savedScores: [],
    uploadLoading: false,
    applyLoading: false,
    ...overrides,
  };
  render(<ScoreUploadDialog {...props} />);
  return { onUploadSubmit, props };
}

const submitButton = () => screen.getByRole("button", { name: "업로드" });

function fillTitleAndFile(title = "은혜") {
  fireEvent.change(screen.getByLabelText("악보 제목"), { target: { value: title } });
  fireEvent.change(screen.getByLabelText("이미지 파일"), {
    target: { files: [PDF()] },
  });
}

beforeEach(() => {
  vi.spyOn(window, "alert").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("교회 이름 입력칸", () => {
  it("없어야 한다", () => {
    renderDialog();

    // The church now comes from the caller's token, so a field for it could
    // only ever be ignored — and the server no longer accepts one.
    expect(screen.queryByLabelText("교회 이름")).toBeNull();
  });
});

const placeNowBox = () => screen.getByLabelText("업로드 후 바로 날짜에 배치");

describe("제출 게이트", () => {
  it("제목과 파일만 있으면 주차 없이도 제출할 수 있어야 한다", () => {
    renderDialog();

    fillTitleAndFile();

    // Uploading files the song in the library; no Sunday is involved.
    expect(submitButton().disabled).toBe(false);
  });

  it("바로 배치를 켜면 주차를 고르기 전까지 비활성이어야 한다", () => {
    renderDialog();

    fillTitleAndFile();
    fireEvent.click(placeNowBox());

    expect(submitButton().disabled).toBe(true);
  });

  it("바로 배치를 켜고 주차를 고르면 활성이어야 한다", () => {
    renderDialog();

    fillTitleAndFile();
    fireEvent.click(placeNowBox());
    fireEvent.click(screen.getByRole("button", { name: "주차 고르기" }));

    expect(submitButton().disabled).toBe(false);
  });

  it("바로 배치를 켜지 않으면 주차 선택기를 보여주지 않아야 한다", () => {
    renderDialog();

    expect(screen.queryByRole("button", { name: "주차 고르기" })).toBeNull();
  });
});

describe("제출 payload", () => {
  it("업로드에는 제목과 파일만 넘겨야 한다", async () => {
    const { onUploadSubmit } = renderDialog();

    fillTitleAndFile("주 은혜임을");
    fireEvent.click(submitButton());

    await vi.waitFor(() => expect(onUploadSubmit).toHaveBeenCalledTimes(1));
    const payload = onUploadSubmit.mock.calls[0][0];
    expect(payload.title).toBe("주 은혜임을");
    expect(payload.file.name).toBe("score.pdf");
    // The upload no longer knows about Sundays, and the church comes from the
    // caller's token; either key would look like it still did something.
    expect(Object.keys(payload).sort()).toEqual(["file", "title"]);
  });

  it("바로 배치를 켜고 주차를 고르지 않았으면 제출해도 호출되지 않아야 한다", () => {
    const { onUploadSubmit } = renderDialog();

    fillTitleAndFile();
    fireEvent.click(placeNowBox());
    fireEvent.submit(submitButton().closest("form"));

    // The button is disabled, but the form can still be submitted by other
    // means; handleSubmit has its own copy of the gate and must keep it.
    expect(onUploadSubmit).not.toHaveBeenCalled();
  });
});

describe("모드", () => {
  it("보관함과 PC 업로드를 오가는 전환 버튼이 없어야 한다", () => {
    renderDialog({ initialMode: "library" });

    // The caller decides: placing opens on the library, uploading on the file
    // form. A switch here was a second way to upload that skipped the library.
    expect(screen.queryByRole("button", { name: "PC 업로드" })).toBeNull();
    expect(screen.queryByText("추가 방식")).toBeNull();
  });

  it("보관함에서 고르면 콘티에 추가로 읽혀야 한다", () => {
    renderDialog({ initialMode: "library" });

    expect(screen.getByText("보관함에서 곡을 골라 콘티에 추가하세요")).toBeTruthy();
    expect(screen.getByRole("button", { name: "콘티에 추가" })).toBeTruthy();
  });

  it("찾는 곡이 없으면 검색어를 제목으로 채워 업로드로 넘어가야 한다", () => {
    renderDialog({
      initialMode: "library",
      savedScores: [
        { song_id: "s1", title: "은혜", use_count: 1, last_week_of: null, download_url: null },
      ],
    });

    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "새 노래" } });
    fireEvent.click(screen.getByRole("button", { name: "보관함에 새 악보 올리기" }));

    expect(screen.getByText("보관함에 새 악보를 추가하세요")).toBeTruthy();
    expect(screen.getByLabelText("악보 제목").value).toBe("새 노래");
  });
});

describe("업로드 결과 처리", () => {
  it("바로 배치를 켜면 올린 곡을 고른 주차에 배치해야 한다", async () => {
    // Arrange
    const onApplySavedScore = vi.fn().mockResolvedValue({ ok: true });
    const { props } = renderDialog({
      onUploadSubmit: vi.fn().mockResolvedValue({ ok: true, songId: "song-9" }),
      onApplySavedScore,
    });

    // Act
    fillTitleAndFile();
    fireEvent.click(placeNowBox());
    fireEvent.click(screen.getByRole("button", { name: "주차 고르기" }));
    fireEvent.click(submitButton());

    // Assert — upload first, then the library's own placement
    await vi.waitFor(() =>
      expect(onApplySavedScore).toHaveBeenCalledWith({ songId: "song-9", weekOf: "2026-08-02" })
    );
    expect(props.onUploadSubmit.mock.invocationCallOrder[0]).toBeLessThan(
      onApplySavedScore.mock.invocationCallOrder[0]
    );
    expect(window.alert).toHaveBeenCalledWith("보관함에 올리고 날짜에 배치했습니다.");
    expect(props.onClose).toHaveBeenCalled();
  });

  it("바로 배치를 끄면 배치를 부르지 않아야 한다", async () => {
    // Arrange
    const { props } = renderDialog({
      onUploadSubmit: vi.fn().mockResolvedValue({ ok: true, songId: "song-9" }),
    });

    // Act
    fillTitleAndFile();
    fireEvent.click(submitButton());

    // Assert
    await vi.waitFor(() => expect(window.alert).toHaveBeenCalledWith("보관함에 업로드되었습니다."));
    expect(props.onApplySavedScore).not.toHaveBeenCalled();
  });

  it("배치만 실패하면 보관함에는 올라갔다고 알리고 닫아야 한다", async () => {
    // Arrange — the song exists now, so keeping the form for a retry would only
    // hit the same-title 409
    const { props } = renderDialog({
      onUploadSubmit: vi.fn().mockResolvedValue({ ok: true, songId: "song-9" }),
      onApplySavedScore: vi.fn().mockResolvedValue({ ok: false, message: "네트워크 오류" }),
    });

    // Act
    fillTitleAndFile();
    fireEvent.click(placeNowBox());
    fireEvent.click(screen.getByRole("button", { name: "주차 고르기" }));
    fireEvent.click(submitButton());

    // Assert
    await vi.waitFor(() => expect(props.onClose).toHaveBeenCalled());
    expect(window.alert.mock.calls[0][0]).toContain("보관함에는 올렸지만");
    expect(window.alert.mock.calls[0][0]).toContain("네트워크 오류");
  });

  it("409 detail을 그대로 보여주고 다이얼로그를 닫지 않아야 한다", async () => {
    // Arrange — the message is server-authored; the dialog must not invent its
    // own, and must keep the form so the user can fix the title.
    const detail = "이미 보관함에 있는 곡입니다. 보관함에서 골라 배치해 주세요.";
    const { props } = renderDialog({
      onUploadSubmit: vi.fn().mockResolvedValue({ ok: false, message: detail }),
    });

    // Act
    fillTitleAndFile();
    fireEvent.click(submitButton());

    // Assert
    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toBe(detail));
    expect(props.onClose).not.toHaveBeenCalled();
    expect(props.onApplySavedScore).not.toHaveBeenCalled();
    // The form survives for a retry — closing would throw the input away.
    expect(screen.getByLabelText("악보 제목").value).toBe("은혜");
    expect(window.alert).not.toHaveBeenCalled();
  });
});

describe("주차 달력 제한", () => {
  it("보관함에서 고를 때도 오늘 이전 날짜를 비활성화해야 한다", () => {
    renderDialog({ initialMode: "library" });

    const passed = screen.getByTestId("week-disabled").textContent;
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    expect(passed).toBe(midnight.toISOString());
  });

  it("오늘 이전 날짜를 비활성화하도록 전달해야 한다", () => {
    renderDialog();
    fireEvent.click(placeNowBox());

    const passed = screen.getByTestId("week-disabled").textContent;
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    expect(passed).toBe(midnight.toISOString());
  });
});

const pending = () => {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
};
const isLocked = () =>
  ["취소", "닫기"].every((name) => screen.getByRole("button", { name }).disabled);

describe("제출 중 잠금", () => {
  it("업로드부터 배치가 끝날 때까지 취소 · 닫기 · 제출 · Esc 가 모두 막혀야 한다", async () => {
    // Arrange — the page's own flags stay false: between the two requests both are.
    const upload = pending();
    const place = pending();
    const { props } = renderDialog({
      onUploadSubmit: vi.fn(() => upload.promise),
      onApplySavedScore: vi.fn(() => place.promise),
    });
    fillTitleAndFile();
    fireEvent.click(placeNowBox());
    fireEvent.click(screen.getByRole("button", { name: "주차 고르기" }));
    expect(isLocked()).toBe(false);

    // Act & Assert
    fireEvent.click(submitButton());
    await vi.waitFor(() => expect(isLocked()).toBe(true));
    upload.release({ ok: true, songId: "song-9" });
    await vi.waitFor(() => expect(props.onApplySavedScore).toHaveBeenCalledTimes(1));
    expect(isLocked()).toBe(true);
    expect(screen.getByRole("button", { name: "업로드 중..." }).disabled).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(props.onClose).not.toHaveBeenCalled();

    place.release({ ok: true });
    await vi.waitFor(() => expect(props.onClose).toHaveBeenCalledTimes(1));
  });

  it("업로드가 실패하면 다시 닫을 수 있어야 한다", async () => {
    renderDialog({ onUploadSubmit: vi.fn().mockResolvedValue({ ok: false, message: "실패" }) });
    fillTitleAndFile();

    fireEvent.click(submitButton());

    await vi.waitFor(() => expect(screen.getByRole("alert").textContent).toBe("실패"));
    await vi.waitFor(() => expect(isLocked()).toBe(false));
  });
});

it("제목이 공백뿐이면 업로드할 수 없어야 한다", () => {
  const { onUploadSubmit } = renderDialog();

  fillTitleAndFile("   ");
  fireEvent.submit(submitButton().closest("form"));

  expect(submitButton().disabled).toBe(true);
  expect(onUploadSubmit).not.toHaveBeenCalled();
});

describe("대화상자", () => {
  it.each([
    ["library", "콘티에 곡 추가"],
    ["pc", "보관함에 업로드"],
  ])("%s 로 열면 '%s' 이름의 모달이고 Esc 로 닫혀야 한다", (initialMode, name) => {
    const { props } = renderDialog({ initialMode });

    expect(screen.getByRole("dialog", { name }).getAttribute("aria-modal")).toBe("true");
    fireEvent.keyDown(window, { key: "Escape" });

    expect(props.onClose).toHaveBeenCalledTimes(1);
  });
});

describe("보관함 목록의 상태", () => {
  const EMPTY = "보관함이 비어 있습니다.";

  it("읽는 중이면 비었다고 하지 않고 불러오는 중이어야 한다", () => {
    renderDialog({ initialMode: "library", savedScoresStatus: "loading" });

    expect(screen.getByText("불러오는 중…")).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
  });

  it("읽지 못했으면 비었다고 하지 않고 실패를 알려야 한다", () => {
    renderDialog({ initialMode: "library", savedScoresStatus: "error" });

    expect(screen.getByText("보관함 목록을 불러오지 못했습니다.")).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
  });
});
