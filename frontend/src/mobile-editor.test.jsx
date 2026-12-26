/**
 * @vitest-environment jsdom
 * @vitest-environment-options { "resources": "usable" }
 *
 * M11 11.4b: the sheet editor below 768px — its bars, two fingers, back — and
 * the question before closing at every width. Real fabric, and real touch
 * events dispatched on its canvas. Pixels (AC-1, 4, 5, 14, 20) are measured on
 * captures, not here.
 *
 * `resources: usable` for the reason given in pages/conti-page-edit.test.jsx:
 * fabric has to load the sheet. Every URL is a data: URL.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEffect } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";

import ContiPage from "./pages/conti-page";

// Each test opens the page and loads a real canvas; beside the other files on a
// busy machine the default 5 s is not enough.
vi.setConfig({ testTimeout: 15000 });

const canvases = [];

vi.mock("fabric", async (importOriginal) => {
  const actual = await importOriginal();
  class ReachableCanvas extends actual.Canvas {
    constructor(...args) {
      super(...args);
      canvases.push(this);
    }
  }
  return { ...actual, Canvas: ReachableCanvas };
});

// 120x170, portrait like every score.
const SHEET_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHgAAACqCAIAAADp8ByhAAABh0lEQVR4nO3QQQ0AIBDAMMC/Ye6FCvZqDSzZnrmL/07QwOiO0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmJ0xOiI0RGjI0ZHjI4YHTE6YnTE6IjREaMjRkeMjhgdMTpidMToiNERoyNGR4yOGB0xOmL0ajyxCgRBKhPUbwAAAABJRU5ErkJggg==";
const BOX = { width: 390, height: 560 };
// 390/120 against 560/170: the width decides.
const FIT = 3.25;

const CONTI = {
  week_of: "2026-12-27",
  slot_ratio: 0.75,
  pages: [[{ score_id: "a", title: "은혜", starts_new_page: false, image_url: SHEET_PNG }]],
};
const LABEL = { type: "IText", text: "3부", left: 60, top: 80, fontSize: 24, fill: "#dc2626" };
const NO_EDIT = { edited_file_uri: null, edit_doc: null, source_image_url: SHEET_PNG };
const SAVED_EDIT = {
  edited_file_uri: "scores/old.png",
  edit_doc: { version: "6.0.0", objects: [LABEL] },
  source_image_url: SHEET_PNG,
};

let calls;

function fakeServer({ edit = NO_EDIT, save = 200, remove = 200, holdSave = null } = {}) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input, init = {}) => {
      const url = String(input);
      const method = init.method ?? "GET";
      calls.push({ url, method, body: init.body });
      const reply = (status, body = {}) => ({
        ok: status < 400,
        status,
        headers: new Headers(),
        json: async () => body,
        blob: async () => new Blob([]),
      });
      if (url.startsWith("https://s3.test/")) return reply(200);
      if (url.endsWith("/edited-file")) {
        return reply(200, { upload_url: "https://s3.test/put", s3_key: "scores/new.png" });
      }
      if (url.endsWith("/edit")) {
        if (method === "GET") return reply(200, edit);
        if (holdSave) await holdSave;
        const status = method === "DELETE" ? remove : save;
        return reply(status, status < 400 ? {} : { detail: "저장 실패" });
      }
      return reply(200, CONTI);
    })
  );
}

function stubWidth(width, { finger = false } = {}) {
  let current = width;
  const listeners = new Set();
  vi.stubGlobal("matchMedia", (query) => {
    const min = Number(query.match(/min-width: (\d+)rem/)[1]) * 16;
    return {
      get matches() {
        return current >= min && !(finger && query.includes("pointer: fine"));
      },
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
    };
  });
  return async (next) => {
    await act(async () => {
      current = next;
      listeners.forEach((listener) => listener());
    });
  };
}

const browser = { navigate: null };
function Browser() {
  const navigate = useNavigate();
  useEffect(() => {
    browser.navigate = navigate;
  }, [navigate]);
  return null;
}
const browserBack = () => act(async () => browser.navigate(-1));

async function openEditor(options) {
  fakeServer(options);
  render(
    <MemoryRouter initialEntries={["/before", "/teams/t1/conti/2026-12-27"]} initialIndex={1}>
      <Browser />
      <Routes>
        <Route path="/before" element={<p>앞 화면</p>} />
        <Route path="/teams/:teamId/conti/:week" element={<ContiPage />} />
      </Routes>
    </MemoryRouter>
  );
  const edit = await screen.findByRole("button", { name: /^은혜 (편집|메뉴)$/ });
  fireEvent.click(edit);
  if (edit.getAttribute("aria-label") === "은혜 메뉴") {
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /편집/ }));
  }
  await waitFor(() => expect(button("저장").disabled).toBe(false), { timeout: 3000 });
  // The buttons come on a moment before the effect that hands the canvas its
  // tool. On a busy machine a stroke drawn in between is not drawn at all.
  await waitFor(() => expect(canvas().isDrawingMode).toBe(true), { timeout: 3000 });
}

/** The one button of that name. Read off the DOM: getByRole works out the styles
 * of the whole page on every call, which made this file take a minute. */
function buttonIn(root, name) {
  const found = [...root.querySelectorAll("button")].filter(
    (item) => (item.getAttribute("aria-label") ?? item.textContent) === name
  );
  if (found.length !== 1) throw new Error(`"${name}" 버튼이 ${found.length}개다`);
  return found[0];
}
const button = (name) => buttonIn(document, name);
const press = (name) => act(async () => void fireEvent.click(button(name)));
const canvas = () => canvases[canvases.length - 1];
const marks = () => canvas().getObjects();
const isOpen = () => document.querySelector("canvas") !== null;
const dialog = () => document.querySelector('[role="dialog"]');
const answer = (name) => act(async () => void fireEvent.click(buttonIn(dialog(), name)));
const pick = async (name) => {
  await press("편집 메뉴");
  await answer(name);
};
const percent = () => screen.queryByText(/^\d+%$/)?.textContent ?? null;
const view = () => {
  const [zoom, , , , x, y] = canvas().viewportTransform;
  return { zoom, x, y };
};

/** Fingers on the sheet, as { id: [x, y] } inside the box. `lifted` are the ids
 * that just left. Under jsdom fabric reads a point 16px off on each axis (the
 * body margin it cannot see), so that is asked of fabric and cancelled. */
const lastSeen = {};
async function touch(type, fingers, changedIds = Object.keys(fingers)) {
  const target = canvas().upperCanvasEl;
  const at = ([x, y]) => ({ target, clientX: x, clientY: y });
  const touches = Object.entries(fingers).map(([id, point]) => ({
    identifier: Number(id),
    ...at(point),
  }));
  // A finger leaves from where it last was.
  Object.assign(lastSeen, fingers);
  const changed = changedIds.map(
    (id) =>
      touches.find((item) => item.identifier === Number(id)) ?? {
        identifier: Number(id),
        ...at(lastSeen[id]),
      }
  );
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { touches, targetTouches: touches, changedTouches: changed });
  await act(async () => void target.dispatchEvent(event));
  return event;
}
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 30)));

const offset = () => {
  const origin = canvas().getViewportPoint(new MouseEvent("mousedown", { clientX: 0, clientY: 0 }));
  return { x: -origin.x, y: -origin.y };
};
/** Where on screen a point of the sheet is. */
const onScreen = (x, y) => {
  const { zoom, x: left, y: top } = view();
  const { x: dx, y: dy } = offset();
  return [x * zoom + left + dx, y * zoom + top + dy];
};

/** One finger, drawn through points of the sheet. */
async function drag(...points) {
  await touch("touchstart", { 1: onScreen(...points[0]) });
  for (const point of points.slice(1)) await touch("touchmove", { 1: onScreen(...point) });
  await touch("touchend", {}, ["1"]);
  await settle();
}

/** Two fingers from one pair of places to another. */
async function pinch(from, to) {
  await touch("touchstart", { 1: from[0] }, ["1"]);
  await touch("touchstart", { 1: from[0], 2: from[1] }, ["2"]);
  await touch("touchmove", { 1: to[0], 2: to[1] });
  await touch("touchend", { 1: to[0] }, ["2"]);
  await touch("touchend", {}, ["1"]);
  await settle();
}

let setWidth;
let restoreBox;

beforeEach(() => {
  canvases.length = 0;
  setWidth = stubWidth(390);
  const original = ["clientWidth", "clientHeight"].map((name) => [
    name,
    Object.getOwnPropertyDescriptor(Element.prototype, name),
  ]);
  Object.defineProperty(Element.prototype, "clientWidth", {
    configurable: true,
    get: () => BOX.width,
  });
  Object.defineProperty(Element.prototype, "clientHeight", {
    configurable: true,
    get: () => BOX.height,
  });
  restoreBox = () =>
    original.forEach(([name, descriptor]) =>
      Object.defineProperty(Element.prototype, name, descriptor)
    );
});

afterEach(() => {
  cleanup();
  restoreBox();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TOOLS = ["그리기", "글자", "고르기", "지우기"];
const COLORS = ["빨강", "파랑", "검정"];
const WIDTHS = ["선 얇게", "선 보통", "선 굵게"];
const SIZES = ["글자 작게", "글자 보통", "글자 크게"];
const options = () =>
  within(screen.getByTestId("editor-options"))
    .queryAllByRole("button")
    .map((item) => item.getAttribute("aria-label"));
const isPressed = (name) => button(name).getAttribute("aria-pressed") === "true";
/** The names of the editor's buttons, top to bottom. */
const editorButtons = () => {
  const root = document.querySelector("canvas").closest(".fixed");
  return [...root.querySelectorAll("button")].map(
    (item) => item.getAttribute("aria-label") ?? item.textContent
  );
};

describe("화면", () => {
  it("AC-1 AC-2 AC-3 위 줄 · 악보 · 설정 줄 · 도구 줄 순서로 있어야 한다", async () => {
    await openEditor();

    expect(editorButtons()).toEqual([
      "닫기",
      "편집 메뉴",
      "저장",
      ...COLORS,
      ...WIDTHS,
      ...TOOLS,
      "실행 취소",
    ]);
    const sheet = document.querySelector("canvas");
    const follows = (a, b) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(button("저장"), sheet)).toBe(true);
    expect(follows(sheet, button("빨강"))).toBe(true);
    expect(screen.getByRole("heading", { name: "은혜" })).toBeTruthy();
    expect(screen.getByText("이 날짜에만 적용됩니다.")).toBeTruthy();
    expect(screen.queryByText("악보 편집")).toBeNull();
  });

  it("AC-3 지금 도구에만 표시가 있어야 한다", async () => {
    await openEditor();
    expect(TOOLS.filter(isPressed)).toEqual(["그리기"]);

    await press("고르기");

    expect(TOOLS.filter(isPressed)).toEqual(["고르기"]);
    expect(button("실행 취소").disabled).toBe(true);
  });

  it("AC-3 고르기로 고른 것이 있으면 지우기는 그것을 지워야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT });
    await press("고르기");
    act(() => canvas().setActiveObject(marks()[0]));

    await press("지우기");

    expect(marks()).toHaveLength(0);
    expect(TOOLS.filter(isPressed)).toEqual(["고르기"]);
  });

  it("AC-4 설정 줄은 도구에 맞는 것만 보이고 비어도 남아 있어야 한다", async () => {
    await openEditor();
    expect(options()).toEqual([...COLORS, ...WIDTHS]);

    await press("글자");
    expect(options()).toEqual([...COLORS, ...SIZES]);

    await press("고르기");
    expect(options()).toEqual([]);

    await press("지우기");
    expect(options()).toEqual([]);
  });

  it("AC-6 고른 색 · 굵기 · 글자 크기는 도구를 오가도 남아야 한다", async () => {
    await openEditor();
    await press("파랑");
    await press("선 굵게");
    await press("글자");
    await press("글자 크게");

    await press("지우기");
    await press("글자");
    expect([...COLORS, ...SIZES].filter(isPressed)).toEqual(["파랑", "글자 크게"]);
    await press("그리기");
    expect([...COLORS, ...WIDTHS].filter(isPressed)).toEqual(["파랑", "선 굵게"]);
  });
});

describe("두 손가락", () => {
  const APART = [
    [
      [145, 200],
      [245, 200],
    ],
    [
      [95, 200],
      [295, 200],
    ],
  ];

  it("AC-7 벌리면 두 손가락 가운데를 기준으로 커져야 한다", async () => {
    await openEditor();
    expect(view()).toEqual({ zoom: FIT, x: 0, y: 0 });

    await pinch(...APART);

    // Twice as far apart, around (195, 200).
    expect(view()).toEqual({ zoom: FIT * 2, x: -195, y: -200 });
    expect(canvas().width).toBe(BOX.width);
  });

  it("AC-7 배율은 맞춤과 그 네 배 사이여야 한다", async () => {
    await openEditor();

    await pinch(
      [
        [190, 200],
        [200, 200],
      ],
      [
        [0, 200],
        [390, 200],
      ]
    );
    expect(view().zoom).toBe(FIT * 4);

    await pinch(
      [
        [0, 200],
        [390, 200],
      ],
      [
        [190, 200],
        [200, 200],
      ]
    );
    expect(view()).toEqual({ zoom: FIT, x: 0, y: 0 });
  });

  it("AC-8 함께 끌면 옮겨지고 네 끝에서 멈춰야 한다", async () => {
    await openEditor();
    await pinch(...APART);
    const pan = (dx, dy) =>
      pinch(
        [
          [100, 100],
          [200, 100],
        ],
        [
          [100 + dx, 100 + dy],
          [200 + dx, 100 + dy],
        ]
      );

    await pan(30, -40);
    expect(view()).toEqual({ zoom: FIT * 2, x: -165, y: -240 });

    await pan(5000, 5000);
    expect(view()).toMatchObject({ x: 0, y: 0 });

    await pan(-5000, -5000);
    expect(view()).toMatchObject({ x: 390 - 780, y: 560 - 170 * FIT * 2 });
  });

  it("AC-9 그리기에서 둘째 손가락이 뒤따르면 그리던 선이 없던 것이 되어야 한다", async () => {
    await openEditor();

    await touch("touchstart", { 1: [100, 100] });
    await touch("touchmove", { 1: [120, 130] });
    await touch("touchmove", { 1: [140, 160] });
    await touch("touchstart", { 1: [140, 160], 2: [240, 160] }, ["2"]);
    await touch("touchmove", { 1: [100, 160], 2: [280, 160] });
    // One finger stays a while: it must not draw either.
    await touch("touchend", { 1: [100, 160] }, ["2"]);
    await touch("touchmove", { 1: [200, 300] });
    await touch("touchend", {}, ["1"]);
    await settle();

    expect(marks()).toHaveLength(0);
    expect(button("실행 취소").disabled).toBe(true);
    // And the next single finger draws again, one stroke.
    await drag([20, 20], [40, 40], [60, 30]);
    expect(marks()).toHaveLength(1);
  });

  it("AC-9 두 손가락이 한꺼번에 닿아도 바로 앞에 그린 선은 남아야 한다", async () => {
    await openEditor();
    await drag([20, 20], [40, 40], [60, 30]);

    await touch("touchstart", { 1: [100, 100], 2: [200, 100] });
    await touch("touchmove", { 1: [60, 100], 2: [240, 100] });
    await touch("touchend", {}, ["1", "2"]);
    await settle();

    expect(marks()).toHaveLength(1);
    expect(button("실행 취소").disabled).toBe(false);
  });

  it("AC-9 글자에서 둘째 손가락이 뒤따르면 새 글자가 없어야 한다", async () => {
    await openEditor();
    await press("글자");

    await touch("touchstart", { 1: [100, 100] });
    await settle();
    expect(marks()).toHaveLength(1);
    await touch("touchstart", { 1: [100, 100], 2: [200, 100] }, ["2"]);
    await touch("touchend", {}, ["1", "2"]);
    await settle();

    expect(marks()).toHaveLength(0);
    expect(button("실행 취소").disabled).toBe(true);
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("AC-9 쓰던 글자는 두 손가락 뒤에도 이어 쓸 수 있고 한 단계로 남아야 한다", async () => {
    await openEditor();
    await press("글자");
    await touch("touchstart", { 1: [60, 60] });
    await touch("touchend", {}, ["1"]);
    await settle();
    const type = (text) =>
      act(async () => {
        const input = document.querySelector("textarea");
        input.value = text;
        input.setSelectionRange(text.length, text.length);
        fireEvent.input(input);
      });
    await type("3부");

    await pinch(
      [
        [250, 400],
        [350, 400],
      ],
      [
        [200, 400],
        [390, 400],
      ]
    );

    expect(marks().map((mark) => mark.text)).toEqual(["3부"]);
    expect(marks()[0].isEditing).toBe(true);
    expect(button("실행 취소").disabled).toBe(true);
    await type("3부만");
    await press("그리기");
    expect(marks().map((mark) => mark.text)).toEqual(["3부만"]);
    await press("실행 취소");
    await settle();
    expect(marks()).toHaveLength(0);
  });

  it("AC-9 쓰던 글자를 두 손가락 뒤에 그대로 끝내도 실행 취소할 수 있어야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT });
    await press("고르기");
    act(() => {
      canvas().setActiveObject(marks()[0]);
      marks()[0].enterEditing();
      const input = document.querySelector("textarea");
      input.value = "3부만";
      fireEvent.input(input);
    });

    await pinch(
      [
        [20, 500],
        [120, 500],
      ],
      [
        [20, 500],
        [150, 500],
      ]
    );
    await press("그리기");

    expect(marks()[0].text).toBe("3부만");
    expect(button("실행 취소").disabled).toBe(false);
  });

  it("AC-9 고른 글자 위에서 두 손가락을 떼도 글자가 열리지 않아야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT });
    await press("고르기");
    const [label] = marks();
    const center = label.getCenterPoint();
    const spot = onScreen(center.x, center.y);
    await drag([center.x, center.y]);

    await touch("touchstart", { 1: spot });
    await touch("touchstart", { 1: spot, 2: [spot[0] + 100, spot[1]] }, ["2"]);
    await touch("touchend", { 1: spot }, ["2"]);
    await touch("touchend", {}, ["1"]);
    await settle();

    expect(label.isEditing).toBeFalsy();
    expect(canvas().getActiveObject()).toBe(label);
  });

  it("AC-9 지우기에서 닿은 것이 그 자리에 되돌아와야 한다", async () => {
    const second = { ...LABEL, text: "뒤", left: 60, top: 140 };
    await openEditor({
      edit: { ...SAVED_EDIT, edit_doc: { version: "6.0.0", objects: [LABEL, second] } },
    });
    await press("지우기");
    // On the label's own pixels: the eraser goes by them.
    const [first] = marks();
    const spot = onScreen(first.getCenterPoint().x, first.getCenterPoint().y);
    vi.spyOn(canvas(), "isTargetTransparent").mockReturnValue(false);

    await touch("touchstart", { 1: spot });
    expect(marks().map((mark) => mark.text)).toEqual(["뒤"]);
    await touch("touchstart", { 1: spot, 2: [350, 500] }, ["2"]);
    await touch("touchend", {}, ["1", "2"]);
    await settle();

    expect(marks().map((mark) => mark.text)).toEqual(["3부", "뒤"]);
    expect(canvas().getActiveObject()).toBeFalsy();
    expect(button("실행 취소").disabled).toBe(true);
  });

  it("AC-9 고르기에서 끌던 것이 제자리로 돌아오고 고른 것이 남아야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT });
    await press("고르기");
    const [label] = marks();
    const center = label.getCenterPoint();
    const before = { left: label.left, top: label.top };
    const spot = onScreen(center.x, center.y);
    await drag([center.x, center.y]);
    expect(canvas().getActiveObject()).toBe(label);

    await touch("touchstart", { 1: spot });
    await touch("touchmove", { 1: [spot[0] + 40, spot[1] + 60] });
    expect(label.left).not.toBe(before.left);
    await touch("touchstart", { 1: [spot[0] + 40, spot[1] + 60], 2: [350, 500] }, ["2"]);
    await touch("touchend", {}, ["1", "2"]);
    await settle();

    expect({ left: label.left, top: label.top }).toEqual(before);
    expect(canvas().getActiveObject()).toBe(label);
    expect(label.isEditing).toBeFalsy();
    expect(button("실행 취소").disabled).toBe(true);
  });

  it("AC-9 여러 개를 고른 채 빈 곳에서 두 손가락을 써도 고른 것이 남아야 한다", async () => {
    const second = { ...LABEL, text: "뒤", left: 60, top: 120 };
    await openEditor({
      edit: { ...SAVED_EDIT, edit_doc: { version: "6.0.0", objects: [LABEL, second] } },
    });
    await press("고르기");
    const { ActiveSelection } = await import("fabric");
    act(() => canvas().setActiveObject(new ActiveSelection(marks(), { canvas: canvas() })));
    const places = () => marks().map((mark) => mark.getCenterPoint());
    const before = places();

    await pinch(
      [
        [20, 20],
        [120, 20],
      ],
      [
        [20, 20],
        [220, 20],
      ]
    );

    expect(canvas().getActiveObjects()).toHaveLength(2);
    places().forEach((place, index) => {
      expect(place.x).toBeCloseTo(before[index].x);
      expect(place.y).toBeCloseTo(before[index].y);
    });
    expect(button("실행 취소").disabled).toBe(true);
  });

  it("AC-10 확대 · 이동한 상태에서도 손가락이 닿은 자리에 그려야 한다", async () => {
    await openEditor();
    await pinch(...APART);
    const { x: dx, y: dy } = offset();

    await touch("touchstart", { 1: [100 + dx, 100 + dy] });
    await touch("touchmove", { 1: [130 + dx, 100 + dy] });
    await touch("touchmove", { 1: [165 + dx, 100 + dy] });
    await touch("touchend", {}, ["1"]);
    await settle();

    // The view starts at (-195, -200) and a sheet pixel is 6.5 on screen.
    const [, startX, startY] = marks()[0].path[0];
    expect(startX).toBeCloseTo((100 + 195) / 6.5, 1);
    expect(startY).toBeCloseTo((100 + 200) / 6.5, 1);
  });

  it("AC-21 두 손가락 터치는 브라우저가 가져가지 않아야 한다", async () => {
    await openEditor();
    await touch("touchstart", { 1: [100, 100] });

    const start = await touch("touchstart", { 1: [100, 100], 2: [200, 100] }, ["2"]);
    const move = await touch("touchmove", { 1: [90, 100], 2: [210, 100] });

    expect(start.defaultPrevented).toBe(true);
    expect(move.defaultPrevented).toBe(true);
  });

  it("AC-21 글자를 쓰는 입력칸은 처음부터 16px 이어야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT });
    const sizes = [];
    const focus = HTMLTextAreaElement.prototype.focus;
    vi.spyOn(HTMLTextAreaElement.prototype, "focus").mockImplementation(function focused() {
      sizes.push(this.style.fontSize);
      focus.call(this);
    });

    // A label that was saved, and a new one.
    act(() => marks()[0].enterEditing());
    act(() => marks()[0].exitEditing());
    await press("글자");
    await touch("touchstart", { 1: [350, 40] });
    await touch("touchend", {}, ["1"]);
    await settle();

    expect(marks()).toHaveLength(2);
    expect(sizes.length).toBeGreaterThanOrEqual(2);
    expect(new Set(sizes)).toEqual(new Set(["16px"]));
  });
});

describe("편집 메뉴", () => {
  const rows = () =>
    within(dialog())
      .getAllByRole("button")
      .map((row) => row.textContent);

  it("AC-11 저장된 편집이 없으면 세 줄이고 맞춤에서 축소는 누를 수 없어야 한다", async () => {
    await openEditor();

    await press("편집 메뉴");

    expect(rows()).toEqual(["확대", "축소", "화면에 맞춤"]);
    expect(buttonIn(dialog(), "축소").disabled).toBe(true);
    expect(buttonIn(dialog(), "확대").disabled).toBe(false);
  });

  it("AC-11 끝까지 확대하면 확대를 누를 수 없고 화면에 맞춤으로 돌아와야 한다", async () => {
    await openEditor();
    for (let i = 0; i < 7; i += 1) await pick("확대");

    expect(view().zoom).toBe(FIT * 4);
    await press("편집 메뉴");
    expect(buttonIn(dialog(), "확대").disabled).toBe(true);
    await answer("화면에 맞춤");

    expect(view()).toEqual({ zoom: FIT, x: 0, y: 0 });
  });

  it("AC-11 원본으로 되돌리기는 위험 색이고 확인을 거쳐 묻지 않고 닫혀야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT });
    await press("편집 메뉴");
    expect(rows()).toEqual(["확대", "축소", "화면에 맞춤", "원본으로 되돌리기"]);
    expect(buttonIn(dialog(), "원본으로 되돌리기").className).toContain("text-danger");
    await answer("원본으로 되돌리기");
    const deletes = () => calls.filter(({ method }) => method === "DELETE");
    expect(within(dialog()).getByText("이 곡에 그린 편집을 모두 지웁니다.")).toBeTruthy();
    expect(deletes()).toHaveLength(0);

    await answer("모두 지우기");

    await waitFor(() => expect(isOpen()).toBe(false));
    expect(deletes()).toHaveLength(1);
    expect(dialog()).toBeNull();
  });

  it("원본으로 되돌리기가 실패하면 이유가 보이고 편집 창이 남아야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT, remove: 500 });
    await pick("원본으로 되돌리기");

    await answer("모두 지우기");

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(dialog()).toBeNull();
    expect(marks()).toHaveLength(1);
  });

  it("AC-12 확대했을 때만 맞춤을 100% 로 센 배율이 보이고 터치를 막지 않아야 한다", async () => {
    await openEditor();
    expect(percent()).toBeNull();

    await pick("확대");
    expect(percent()).toBe("125%");
    expect(screen.getByText("125%").className).toContain("pointer-events-none");

    await pick("화면에 맞춤");
    expect(percent()).toBeNull();
  });
});

describe("저장", () => {
  it("AC-13 확대 · 이동한 상태에서도 악보 전체를 원래 해상도로 저장해야 한다", async () => {
    await openEditor();
    // A mark in each far corner: only one of them can be on screen at 4x.
    await drag([4, 4], [8, 8], [14, 4]);
    await drag([104, 160], [108, 164], [116, 160]);
    for (let i = 0; i < 7; i += 1) await pick("확대");
    const zoomed = view();

    await press("저장");
    await waitFor(() => expect(isOpen()).toBe(false));

    const { body } = calls.find(({ url }) => url.startsWith("https://s3.test/"));
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = reject;
      const reader = new FileReader();
      reader.onload = () => {
        image.src = reader.result;
      };
      reader.readAsDataURL(body);
    });
    expect([image.naturalWidth, image.naturalHeight]).toEqual([120, 170]);
    const surface = document.createElement("canvas");
    surface.width = 120;
    surface.height = 170;
    const context = surface.getContext("2d");
    context.drawImage(image, 0, 0);
    const reds = (left, top) => {
      const { data } = context.getImageData(left, top, 20, 10);
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 180 && data[i + 1] < 90 && data[i + 2] < 90) count += 1;
      }
      return count;
    };
    expect(zoomed.zoom).toBe(FIT * 4);
    expect(reds(0, 0)).toBeGreaterThan(5);
    expect(reds(100, 158)).toBeGreaterThan(5);
    expect(reds(50, 80)).toBe(0);
  });

  it("저장이 실패하면 위 줄 바로 아래에 이유가 보이고 그림이 남아야 한다", async () => {
    await openEditor({ save: 500 });
    await drag([20, 20], [40, 40], [60, 30]);

    await press("저장");

    const alert = await screen.findByRole("alert");
    expect(alert.previousElementSibling.contains(button("저장"))).toBe(true);
    expect(marks()).toHaveLength(1);
  });
});

describe.each([
  ["좁은 화면", 390],
  ["넓은 화면", 1280],
])("닫을 때 묻기 — %s", (_name, width) => {
  const QUESTION = "저장하지 않고 닫을까요?";

  beforeEach(() => {
    setWidth = stubWidth(width);
  });

  const drawMark = async () => {
    const { Path } = await import("fabric");
    await act(async () => {
      canvas().add(new Path("M 0 10 Q 10 20 20 10", { stroke: "#dc2626", fill: "" }));
    });
  };

  it("AC-15 그린 뒤 닫으면 묻고 닫기를 고르면 버리고 닫아야 한다", async () => {
    await openEditor();
    await drawMark();

    await press("닫기");
    expect(isOpen()).toBe(true);
    expect(within(dialog()).getByText(QUESTION)).toBeTruthy();
    expect(
      within(dialog())
        .getAllByRole("button")
        .map((item) => item.textContent)
    ).toEqual(["닫기", "계속 편집"]);
    await answer("닫기");

    expect(isOpen()).toBe(false);
    expect(dialog()).toBeNull();
    expect(calls.filter(({ method }) => method !== "GET")).toHaveLength(0);
  });

  it("AC-15 계속 편집을 고르면 그림 · 도구 · 배율이 그대로여야 한다", async () => {
    await openEditor();
    await drawMark();
    await press("고르기");
    if (width < 768) await pick("확대");
    else await press("확대");
    const before = { ...view(), percent: percent() };

    await press("닫기");
    await answer("계속 편집");

    expect(dialog()).toBeNull();
    expect(marks()).toHaveLength(1);
    expect(isPressed("고르기")).toBe(true);
    expect({ ...view(), percent: percent() }).toEqual(before);
  });

  it("AC-15 쓰고 있는 글자도 변경이고 계속 편집하면 이어 쓸 수 있어야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT });
    await press("고르기");
    act(() => {
      canvas().setActiveObject(marks()[0]);
      marks()[0].enterEditing();
      const input = document.querySelector("textarea");
      input.value = "3부만";
      fireEvent.input(input);
    });

    await press("닫기");
    expect(within(dialog()).getByText(QUESTION)).toBeTruthy();
    await answer("계속 편집");

    expect(marks()[0].text).toBe("3부만");
    expect(document.activeElement).toBe(document.querySelector("textarea"));
  });

  it("AC-16 변경이 없거나 연 상태까지 되돌렸으면 바로 닫혀야 한다", async () => {
    await openEditor({ edit: SAVED_EDIT });
    await drawMark();
    await press("실행 취소");
    await waitFor(() => expect(marks()).toHaveLength(1));

    await press("닫기");

    expect(dialog()).toBeNull();
    expect(isOpen()).toBe(false);
  });

  it("AC-16 저장에 성공하면 묻지 않고 닫혀야 한다", async () => {
    await openEditor();
    await drawMark();

    await press("저장");

    await waitFor(() => expect(isOpen()).toBe(false));
    expect(dialog()).toBeNull();
  });

  it("AC-17 묻는 동안 Ctrl+Z · Delete 가 그림을 바꾸지 않아야 한다", async () => {
    await openEditor();
    await drawMark();
    await press("고르기");
    act(() => canvas().setActiveObject(marks()[0]));
    await press("닫기");

    await act(async () => {
      fireEvent.keyDown(window, { key: "z", ctrlKey: true });
      fireEvent.keyDown(window, { key: "Delete" });
    });
    await settle();
    expect(marks()).toHaveLength(1);

    // The same keys work again once the question is gone.
    await answer("계속 편집");
    await act(async () => void fireEvent.keyDown(window, { key: "Delete" }));
    expect(marks()).toHaveLength(0);
  });
});

describe("뒤로 가기", () => {
  it("변경이 없으면 편집 창만 닫히고 다음 뒤로 가기는 콘티를 떠나야 한다", async () => {
    await openEditor();

    await browserBack();
    expect(isOpen()).toBe(false);
    expect(screen.queryByText("앞 화면")).toBeNull();

    await browserBack();
    expect(screen.getByText("앞 화면")).toBeTruthy();
  });

  it("변경이 있으면 묻고 계속 편집한 뒤의 뒤로 가기도 다시 물어야 한다", async () => {
    await openEditor();
    await drag([20, 20], [40, 40], [60, 30]);

    await browserBack();
    expect(within(dialog()).getByText("저장하지 않고 닫을까요?")).toBeTruthy();
    await answer("계속 편집");
    expect(marks()).toHaveLength(1);

    await browserBack();
    expect(within(dialog()).getByText("저장하지 않고 닫을까요?")).toBeTruthy();
    await answer("닫기");
    expect(isOpen()).toBe(false);
    expect(screen.queryByText("앞 화면")).toBeNull();

    await browserBack();
    expect(screen.getByText("앞 화면")).toBeTruthy();
  });

  it("묻고 있을 때 뒤로 가면 물음만 닫히고 그림이 남아야 한다", async () => {
    await openEditor();
    await drag([20, 20], [40, 40], [60, 30]);
    await browserBack();

    await browserBack();

    expect(dialog()).toBeNull();
    expect(marks()).toHaveLength(1);
  });

  it("저장하는 중에는 여러 번 뒤로 가도 콘티를 떠나지 않아야 한다", async () => {
    let release;
    const holdSave = new Promise((resolve) => {
      release = resolve;
    });
    await openEditor({ holdSave });
    await press("저장");

    await browserBack();
    await browserBack();
    expect(isOpen()).toBe(true);
    expect(screen.queryByText("앞 화면")).toBeNull();

    release();
    await waitFor(() => expect(isOpen()).toBe(false));
  });
});

describe("폭", () => {
  it("AC-18 넓은 화면은 지금의 버튼이 지금 순서로 있어야 한다", async () => {
    setWidth = stubWidth(1280);
    await openEditor({ edit: SAVED_EDIT });

    expect(editorButtons()).toEqual([
      "닫기",
      ...TOOLS,
      ...COLORS,
      ...WIDTHS,
      ...SIZES,
      "실행 취소",
      "축소",
      "맞춤",
      "확대",
      "원본으로 되돌리기",
      "저장",
    ]);
    expect(screen.getByText("악보 편집")).toBeTruthy();
    // Against the file's own size, as before: fitted it is not 100%.
    expect(percent()).toBe("325%");
    // Enlarged, the canvas outgrows the box: that is what the box scrolls.
    await press("확대");
    expect(canvas().width).toBeCloseTo(120 * FIT * 1.25);
  });

  it.each([
    ["눕힌 휴대폰", 844],
    ["태블릿", 820],
    ["눕힌 태블릿", 1180],
  ])(
    "손가락으로 쓰는 %s 은 넓어도 휴대폰 편집 창이고 두 손가락이 확대여야 한다",
    async (_l, width) => {
      setWidth = stubWidth(width, { finger: true });
      await openEditor();

      expect(button("편집 메뉴")).toBeTruthy();
      expect(screen.getByTestId("editor-options")).toBeTruthy();
      const fitted = view().zoom;
      await pinch(
        [
          [150, 250],
          [240, 250],
        ],
        [
          [105, 250],
          [285, 250],
        ]
      );

      expect(view().zoom / fitted).toBeCloseTo(2);
      expect(marks()).toEqual([]);
      expect(button("실행 취소").disabled).toBe(true);
    }
  );

  it("손가락으로 쓰는 넓은 화면에서도 뒤로 가면 편집 창만 닫혀야 한다", async () => {
    setWidth = stubWidth(844, { finger: true });
    await openEditor();

    await browserBack();

    expect(isOpen()).toBe(false);
    expect(screen.getByRole("group", { name: "은혜" })).toBeTruthy();
  });

  it("AC-19 폭이 768 을 넘나들어도 편집하던 것이 모두 남아야 한다", async () => {
    await openEditor();
    await drag([20, 20], [40, 40], [60, 30]);
    await press("파랑");
    await press("선 굵게");
    await press("글자");
    await press("글자 크게");
    await pick("확대");
    const opened = canvas();
    const kept = () => {
      expect(canvases).toHaveLength(1);
      expect(canvas()).toBe(opened);
      expect(marks()).toHaveLength(1);
      expect(button("실행 취소").disabled).toBe(false);
      expect(["글자", "파랑", "글자 크게"].every(isPressed)).toBe(true);
    };

    await setWidth(1280);
    kept();
    expect(isPressed("선 굵게")).toBe(true);
    expect(view()).toEqual({ zoom: FIT * 1.25, x: 0, y: 0 });
    expect(percent()).toBe("406%");

    await setWidth(390);
    kept();
    expect(percent()).toBe("125%");
    expect(canvas().width).toBe(BOX.width);

    // And back still means the editor, not the page before.
    await browserBack();
    expect(within(dialog()).getByText("저장하지 않고 닫을까요?")).toBeTruthy();
  });
});
