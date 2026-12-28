/** @vitest-environment jsdom */

/**
 * One box of the conti preview when the row is a blank slot (M9 9.2 · 2-10).
 *
 * A blank slot is a song placed in the week with no sheet yet. It must still
 * read as that song — title, up/down, drag — but draw no image and offer no
 * editor (there is nothing to draw on). Instead it offers [악보 올리기], which
 * hands the chosen file to onUpload; the page decides where it goes.
 */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ContiSlot from "./conti-slot";

const BLANK = {
  score_id: "s-blank",
  title: "주의 은혜라",
  starts_new_page: false,
  image_url: null,
  song_id: "g1",
  is_blank: true,
};

const FILLED = {
  score_id: "s-filled",
  title: "은혜",
  starts_new_page: false,
  image_url: "https://cdn.test/a.png",
  song_id: "g2",
  is_blank: false,
};

afterEach(cleanup);

function renderSlot(item, props = {}) {
  const handlers = {
    onMoveUp: vi.fn(),
    onMoveDown: vi.fn(),
    onEdit: vi.fn(),
    onDragStart: vi.fn(),
    onDragOver: vi.fn(),
    onDrop: vi.fn(),
    onDragEnd: vi.fn(),
  };
  const utils = render(
    <ContiSlot
      item={item}
      isFirst={false}
      isLast={false}
      disabled={false}
      slotRatio={0.75}
      {...handlers}
      {...props}
    />
  );
  return { ...utils, ...handlers };
}

const slotOf = (title) => screen.getByRole("group", { name: title });
const uploadButtonOf = (title) => screen.queryByRole("button", { name: `${title} 악보 올리기` });

describe("빈 자리 칸", () => {
  // AC-22
  it("is_blank 항목을 주면 제목과 '악보 없음' 이 보이고 img·편집이 없어야 한다 AC-22", () => {
    // Arrange & Act
    renderSlot(BLANK);

    // Assert
    const slot = within(slotOf(BLANK.title));
    expect(slot.getByText(BLANK.title)).toBeTruthy();
    expect(slot.getByText("악보 없음")).toBeTruthy();
    expect(slot.queryByRole("img")).toBeNull();
    expect(slot.queryByRole("button", { name: `${BLANK.title} 편집` })).toBeNull();
    // The old "no file" sentence is for a song whose file is missing, not for
    // a slot that was placed blank on purpose.
    expect(slot.queryByText("악보 파일이 없습니다.")).toBeNull();
  });

  // AC-22
  it("is_blank 항목이어도 위로·아래로가 살아 있고 끌 수 있어야 한다 AC-22", () => {
    // Arrange
    const { onMoveUp, onMoveDown } = renderSlot(BLANK);

    // Act
    fireEvent.click(screen.getByRole("button", { name: `${BLANK.title} 위로` }));
    fireEvent.click(screen.getByRole("button", { name: `${BLANK.title} 아래로` }));

    // Assert
    expect(onMoveUp).toHaveBeenCalledTimes(1);
    expect(onMoveDown).toHaveBeenCalledTimes(1);
    expect(slotOf(BLANK.title).getAttribute("draggable")).toBe("true");
  });

  // AC-22: the blank box keeps the slot ratio, so the preview does not reflow.
  it("is_blank 항목도 응답의 칸 비율을 그대로 써야 한다 AC-22", () => {
    // Arrange & Act
    renderSlot(BLANK);

    // Assert
    expect(slotOf(BLANK.title).style.getPropertyValue("--conti-slot-ratio")).toBe("0.75");
  });
});

describe("악보 올리기 버튼", () => {
  // AC-36
  it("빈 자리이고 onUpload 를 주면 '<제목> 악보 올리기' 버튼이 하나 있어야 한다 AC-36", () => {
    // Arrange & Act
    renderSlot(BLANK, { onUpload: vi.fn() });

    // Assert
    const buttons = screen.getAllByRole("button", { name: `${BLANK.title} 악보 올리기` });
    expect(buttons).toHaveLength(1);
    expect(buttons[0].textContent).toBe("악보 올리기");
    expect(buttons[0].disabled).toBe(false);
    const input = slotOf(BLANK.title).querySelector('input[type="file"]');
    expect(input).not.toBeNull();
    expect(input.getAttribute("accept")).toBe(
      "image/jpeg,image/png,image/gif,image/webp,.jpg,.jpeg,.jfif,.png,.gif,.webp"
    );
  });

  // AC-36: no target means the page has no route to send the file to.
  it("빈 자리여도 onUpload 가 없으면 올리기 버튼도 파일 입력도 없어야 한다 AC-36", () => {
    // Arrange & Act
    renderSlot(BLANK);

    // Assert
    expect(uploadButtonOf(BLANK.title)).toBeNull();
    expect(slotOf(BLANK.title).querySelector('input[type="file"]')).toBeNull();
  });

  // AC-36
  it("빈 자리가 아니면 onUpload 를 줘도 올리기 버튼이 없어야 한다 AC-36", () => {
    // Arrange & Act
    renderSlot(FILLED, { onUpload: vi.fn() });

    // Assert
    expect(uploadButtonOf(FILLED.title)).toBeNull();
    expect(slotOf(FILLED.title).querySelector('input[type="file"]')).toBeNull();
    expect(within(slotOf(FILLED.title)).getByRole("img").getAttribute("src")).toBe(
      "https://cdn.test/a.png"
    );
  });

  // AC-36
  it("올리기 버튼을 누르면 숨긴 파일 입력을 열어야 한다 AC-36", () => {
    // Arrange
    renderSlot(BLANK, { onUpload: vi.fn() });
    const input = slotOf(BLANK.title).querySelector('input[type="file"]');
    const clickSpy = vi.spyOn(input, "click");

    // Act
    fireEvent.click(uploadButtonOf(BLANK.title));

    // Assert
    expect(clickSpy).toHaveBeenCalledTimes(1);
  });

  // AC-36
  it("파일을 고르면 그 파일 하나로 onUpload 를 한 번 불러야 한다 AC-36", () => {
    // Arrange
    const onUpload = vi.fn();
    renderSlot(BLANK, { onUpload });
    const input = slotOf(BLANK.title).querySelector('input[type="file"]');
    const file = new File(["png-bytes"], "sheet.png", { type: "image/png" });

    // Act
    fireEvent.change(input, { target: { files: [file] } });

    // Assert
    expect(onUpload).toHaveBeenCalledTimes(1);
    expect(onUpload.mock.calls[0]).toEqual([file]);
    expect(onUpload.mock.calls[0][0].name).toBe("sheet.png");
  });

  // AC-36: a cancelled picker fires change with no file; that is not an upload.
  it("파일 없이 change 가 오면 onUpload 를 부르지 않아야 한다 AC-36", () => {
    // Arrange
    const onUpload = vi.fn();
    renderSlot(BLANK, { onUpload });
    const input = slotOf(BLANK.title).querySelector('input[type="file"]');

    // Act
    fireEvent.change(input, { target: { files: [] } });

    // Assert
    expect(onUpload).not.toHaveBeenCalled();
  });

  // AC-38
  it("isUploading 이면 올리기 버튼이 잠겨야 한다 AC-38", () => {
    // Arrange & Act
    renderSlot(BLANK, { onUpload: vi.fn(), isUploading: true });

    // Assert
    expect(uploadButtonOf(BLANK.title).disabled).toBe(true);
  });

  // AC-38: a reorder in flight locks every control of the slot, this one too.
  it("disabled 이면 올리기 버튼이 잠겨야 한다 AC-38", () => {
    // Arrange & Act
    renderSlot(BLANK, { onUpload: vi.fn(), disabled: true });

    // Assert
    expect(uploadButtonOf(BLANK.title).disabled).toBe(true);
  });
});
