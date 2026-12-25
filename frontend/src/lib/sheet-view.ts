export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

/** How a sheet is looked at: its zoom, and where its top-left corner is inside
 * the box, in the box's own pixels. */
export type SheetView = { zoom: number; x: number; y: number };

export const centerOf = (box: Size): Point => ({ x: box.width / 2, y: box.height / 2 });

/** Changes the zoom so that what was under `from` ends up under `to`. */
export function zoomAbout(view: SheetView, from: Point, to: Point, zoom: number): SheetView {
  const ratio = zoom / view.zoom;
  return {
    zoom,
    x: to.x - (from.x - view.x) * ratio,
    y: to.y - (from.y - view.y) * ratio,
  };
}

const slide = (offset: number, box: number, sheet: number) =>
  Math.min(0, Math.max(box - sheet, offset));

/** Stops a sheet larger than the box at its own edges, so no side of it is out
 * of reach and none comes away from the box. A smaller one has nowhere to go:
 * it sits in the middle, at the top. */
export function keepInBox(view: SheetView, box: Size, sheet: Size): SheetView {
  const width = sheet.width * view.zoom;
  const height = sheet.height * view.zoom;
  return {
    zoom: view.zoom,
    x: width > box.width ? slide(view.x, box.width, width) : (box.width - width) / 2,
    y: height > box.height ? slide(view.y, box.height, height) : 0,
  };
}
