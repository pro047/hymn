import { describe, expect, it } from "vitest";

import { keepInBox, zoomAbout } from "./sheet-view";

const BOX = { width: 390, height: 560 };
const SHEET = { width: 100, height: 200 };

describe("zoomAbout", () => {
  it("확대하면 손가락 아래의 점이 그 자리에 남아야 한다", () => {
    const view = { zoom: 2, x: -40, y: -60 };
    const at = { x: 100, y: 150 };

    const next = zoomAbout(view, at, at, 5);

    // The sheet's own point under (100, 150) was (70, 105).
    expect(next.x + 70 * next.zoom).toBe(100);
    expect(next.y + 105 * next.zoom).toBe(150);
  });

  it("배율이 그대로면 손가락이 간 만큼 옮겨야 한다", () => {
    const next = zoomAbout({ zoom: 4, x: -5, y: -10 }, { x: 10, y: 20 }, { x: -20, y: 60 }, 4);

    expect(next).toEqual({ zoom: 4, x: -35, y: 30 });
  });
});

describe("keepInBox", () => {
  it("왼쪽 · 위로 더 끌어도 악보의 가장자리에서 멈춰야 한다", () => {
    expect(keepInBox({ zoom: 5, x: 80, y: 90 }, BOX, SHEET)).toEqual({ zoom: 5, x: 0, y: 0 });
  });

  it("오른쪽 · 아래로 더 끌어도 악보의 가장자리에서 멈춰야 한다", () => {
    expect(keepInBox({ zoom: 5, x: -900, y: -900 }, BOX, SHEET)).toEqual({
      zoom: 5,
      x: 390 - 500,
      y: 560 - 1000,
    });
  });

  it("가장자리 사이에서는 놓은 자리에 있어야 한다", () => {
    const view = { zoom: 5, x: -50, y: -200 };

    expect(keepInBox(view, BOX, SHEET)).toEqual(view);
  });

  it("상자보다 작은 방향으로는 움직이지 않고 가로 가운데 · 위에 있어야 한다", () => {
    expect(keepInBox({ zoom: 2, x: -30, y: 70 }, BOX, SHEET)).toEqual({ zoom: 2, x: 95, y: 0 });
  });
});
