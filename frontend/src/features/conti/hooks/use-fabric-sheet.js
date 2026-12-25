import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { createEditHistory } from "../../../lib/edit-history";
import { centerOf, keepInBox, zoomAbout } from "../../../lib/sheet-view";
import { watchTwoFingers } from "../../../lib/two-finger-gesture";

/** Used only when the box has not been laid out yet.
 *
 * jsdom has no layout at all, so clientWidth is 0 there and every zoom
 * computed from it would be too. A real browser hits this only on the frame
 * before the dialog is measured.
 */
const FALLBACK_BOX = { width: 880, height: 620 };

/** How far in and out the buttons go, and by how much each press moves.
 *
 * Capped rather than open-ended: past 4x a 538px scan is mostly interpolation,
 * and below the fit the sheet is too small to write on. 1 is always reachable
 * because the steps are multiplicative from it.
 */
const ZOOM_STEP = 1.25;
const MIN_SCALE = 1;
const MAX_SCALE = 4;

/** How far off a stroke's pixels the eraser may land and still take it, in
 * screen pixels (fabric measures it in viewport space, so it does not grow
 * with the zoom). Without it a press between the pixels of a thin curve finds
 * nothing.
 *
 * Only inside the stroke's bounding box, though: fabric tests the box first
 * and samples pixels only for a point already in it (SelectableCanvas
 * _checkTarget), so a press just beyond a thin straight line's edge — whose
 * box is barely thicker than the line — still misses (measured). That was
 * equally true before pixel testing; this does not make it worse.
 */
const ERASE_TOLERANCE = 6;

const BRUSH_WIDTH = 3;
const TEXT_SIZE = 24;

/** The canvas as a document, without its background.
 *
 * fabric puts the image's `src` in there, and that src is a presigned URL —
 * storing it would write a fifteen-minute credential into the row and reopen
 * to a broken background once it expired. The server hands back a fresh one.
 *
 * Undo leans on the same omission for a second reason: a document with no
 * background restores none, so the sheet has to be re-attached afterwards —
 * which is cheaper than re-decoding the image on every step back.
 */
function documentOf(canvas) {
  const { backgroundImage: _background, ...doc } = canvas.toJSON();
  return doc;
}

/** An object marked up but never typed into.
 *
 * The text tool adds an empty IText the moment it is clicked and drops it
 * again if the leader walks away, so both events arrive for a label that was
 * never made. Neither is worth a step: an empty IText draws nothing and
 * cannot be selected, so returning to that state looks like 실행 취소 did
 * nothing at all.
 */
function isBlankLabel(object) {
  return object?.type === "i-text" && !object.text?.trim();
}

/** Whether a label is open with something typed that history has not seen: fabric
 * reports a label only when it is closed. */
function hasUnfiledTyping(object) {
  if (!object?.isEditing) return false;
  if (isBlankLabel(object) && !object._textBeforeEdit.trim()) return false;
  return object.text !== object._textBeforeEdit;
}

/** iOS Safari zooms the page into a focused field whose letters are under 16px,
 * and fabric's hidden one is 1px. It is focused as soon as it is made, so the
 * size has to be there by then. */
function keepPageUnzoomed({ target }) {
  if (!target?.initHiddenTextarea) return;
  target.initHiddenTextarea = function initLargeTextarea() {
    Object.getPrototypeOf(this).initHiddenTextarea.call(this);
    this.hiddenTextarea.style.fontSize = "16px";
  };
}

/** What the sheet holds as a finger lands, for the case that a second one
 * follows and the first turns out not to have been drawing. */
function pressOn(canvas, history) {
  const active = canvas.getActiveObject();
  return {
    isCancelled: false,
    objects: canvas.getObjects(),
    active,
    selected: canvas.getActiveObjects(),
    typing: active?.isEditing
      ? {
          textBefore: active._textBeforeEdit,
          selectionStart: active.selectionStart,
          selectionEnd: active.selectionEnd,
        }
      : null,
    rewindHistory: history.checkpoint(),
  };
}

/** Stops what the finger is in the middle of: a stroke, a drag, a rubber band.
 * fabric has no call for this — all three are put down only by a mouse up,
 * which would finish them — so it goes through the fields that hold them. */
function dropGesture(canvas) {
  if (canvas._isCurrentlyDrawing) {
    canvas._isCurrentlyDrawing = false;
    // Left behind, the next stroke's preview would start from this one's end.
    canvas.freeDrawingBrush.oldEnd = undefined;
  }
  const transform = canvas._currentTransform;
  if (transform) {
    const { scaleX, scaleY, skewX, skewY, angle, left, top, flipX, flipY } = transform.original;
    transform.target.set({ scaleX, scaleY, skewX, skewY, angle, left, top, flipX, flipY });
    transform.target.isMoving = false;
    transform.target.setCoords();
    canvas._currentTransform = null;
  }
  canvas._groupSelector = null;
  canvas.clearContext(canvas.contextTop);
}

/** Puts back what the finger already did on landing: the mark it erased, the
 * label it placed or closed, the selection it changed. */
function takeBackPress(canvas, press) {
  const { objects, active, selected, typing } = press;
  const activeNow = canvas.getActiveObject();
  if (activeNow !== active) {
    if (activeNow?.isEditing) activeNow.exitEditing();
    canvas.discardActiveObject();
  }
  canvas.remove(...canvas.getObjects().filter((object) => !objects.includes(object)));
  objects.forEach((object, index) => {
    if (!canvas.contains(object)) canvas.insertAt(index, object);
  });
  if (active && activeNow !== active) {
    // A selection of several is a group that came apart when it was let go.
    canvas.setActiveObject(
      selected.length > 1 ? new active.constructor(selected, { canvas }) : active
    );
  }
  if (typing && !active.isEditing) {
    active.enterEditing();
    active.selectionStart = typing.selectionStart;
    active.selectionEnd = typing.selectionEnd;
    // Opening it again took the letters typed so far for the ones it had, and
    // closing it would then report no change.
    active._textBeforeEdit = typing.textBefore;
  }
}

/** Drives one fabric canvas: the song's sheet as the background, the leader's
 * markings as objects on top.
 *
 * Kept apart from the dialog so the two can be read separately — this file is
 * the only place that knows fabric exists, and the dialog is ordinary React
 * around it.
 *
 * `editDoc` seeds the canvas once, on open. It is deliberately not watched for
 * later changes: the canvas *is* the working copy from then on, and re-seeding
 * from a prop would throw away whatever had been drawn since.
 *
 * `isNarrow` changes how an enlarged sheet is reached. On a wide screen the
 * canvas is as large as the sheet and the box around it scrolls. On a narrow
 * one the canvas never outgrows the box and two fingers move the sheet inside
 * it: a finger draws, so it cannot scroll, and a sheet at 4x on a phone's
 * pixel ratio is past the canvas size iOS allows.
 */
export function useFabricSheet({
  canvasRef,
  containerRef,
  sourceImageUrl,
  editDoc,
  isNarrow = false,
}) {
  const fabricRef = useRef(null);
  const imageRef = useRef(null);
  // The zoom that makes the whole sheet fit the box, and the multiple of it
  // the buttons are currently on. They are kept apart so that "맞춤" is a
  // value to return to rather than a measurement to redo.
  const fitZoomRef = useRef(1);
  // Where the sheet is in the box, and the box that was measured for.
  const viewRef = useRef({ zoom: 1, x: 0, y: 0 });
  const boxRef = useRef(FALLBACK_BOX);
  const isNarrowRef = useRef(isNarrow);
  const pressRef = useRef(null);
  const [scale, setScale] = useState(1);
  // Derived from fitZoomRef when it was a computed value, which meant a
  // re-fit that left the scale alone changed nothing React could see: a ref
  // does not re-render, and setScale(sameValue) bails out. Held as state so
  // the label follows the sheet through a window resize.
  const [zoomPercent, setZoomPercent] = useState(100);
  // The observer below needs the current scale but must not be torn down and
  // rebuilt every time it changes — a resubscribe on each zoom press would
  // fire an extra measurement mid-gesture.
  const scaleRef = useRef(1);
  const [isReady, setIsReady] = useState(false);
  const [mode, setMode] = useState("draw");
  const [color, setColor] = useState("#dc2626");
  const [brushWidth, setBrushWidth] = useState(BRUSH_WIDTH);
  const [textSize, setTextSize] = useState(TEXT_SIZE);
  // What the text tool's click reads. A ref rather than a dependency of the
  // mode effect for the same reason width has an effect of its own: a size
  // change must not run that effect's cleanup, which closes the open label.
  const textSizeRef = useRef(TEXT_SIZE);
  const [loadFailed, setLoadFailed] = useState(false);
  const [canUndo, setCanUndo] = useState(false);

  // The states this sheet has been in. A ref because the fabric listeners
  // below are attached once and would otherwise keep writing into whichever
  // history existed on the render that created them.
  const historyRef = useRef(createEditHistory());
  // Set while the code itself is changing the canvas, so those changes are not
  // read as the leader's: undo replays a document, and loadFromJSON fires
  // object:removed for every object it clears and object:added for every one
  // it restores (measured). Recording those would push the restored state
  // straight back on, and undo could never reach the bottom.
  const suspendHistoryRef = useRef(false);
  // Held apart from the flag above because it answers a different question:
  // that one says "ignore what is happening", this one says "a step back is
  // already under way".
  const undoingRef = useRef(false);

  // The seed is read once per canvas, so it is held in a ref rather than
  // listed as a dependency: putting editDoc in the effect below would rebuild
  // the canvas — and lose the current drawing — every time the parent
  // re-rendered with a new object identity for the same document.
  const seedRef = useRef(editDoc);
  useEffect(() => {
    seedRef.current = editDoc;
  }, [editDoc]);

  /** The drawing area's size right now, or a stand-in before it has one. */
  const boxSize = useCallback(() => {
    const box = containerRef?.current;
    // clientWidth counts padding, which the sheet cannot be drawn in, so the
    // measured element carries none — see the dialog. Subtracting a computed
    // padding instead would be a second place for the two to disagree, and
    // one that no test can see: jsdom loads no stylesheet, so every computed
    // padding there is the empty string.
    return {
      width: box?.clientWidth || FALLBACK_BOX.width,
      height: box?.clientHeight || FALLBACK_BOX.height,
    };
  }, [containerRef]);

  /** The zoom at which the whole sheet fits the box, for the box's size now.
   *
   * Recomputed rather than remembered because the box changes size — the
   * window resizes, and on the first frames it may not have been laid out at
   * all. A fit measured once, at whatever moment the image happened to
   * finish loading, is wrong for every size but that one.
   */
  const fitZoomFor = useCallback(
    (image) => {
      const box = boxSize();
      return Math.min(box.width / image.width, box.height / image.height);
    },
    [boxSize]
  );

  /** Shows the sheet at `view`, without rebuilding the canvas.
   *
   * Both the element's size and the viewport transform, because they answer
   * different questions: the element decides how much of the sheet is on
   * screen, the transform decides where a touch lands in the image.
   */
  const showView = useCallback(
    (canvas, view, nextScale) => {
      const image = imageRef.current;
      if (!canvas || !image) return;
      const box = boxSize();
      const { zoom } = view;
      const shown = isNarrowRef.current ? keepInBox(view, box, image) : { zoom, x: 0, y: 0 };
      const sheet = { width: image.width * zoom, height: image.height * zoom };
      const size = isNarrowRef.current
        ? {
            width: Math.min(sheet.width, box.width),
            height: Math.min(sheet.height, box.height),
          }
        : sheet;
      if (canvas.width !== size.width || canvas.height !== size.height) canvas.setDimensions(size);
      // A sheet narrower than the box is centred by the page, not in here.
      canvas.setViewportTransform([zoom, 0, 0, zoom, Math.min(shown.x, 0), Math.min(shown.y, 0)]);
      const active = canvas.getActiveObject();
      if (active?.isEditing) {
        // The caret is drawn on a layer of its own and stays where it was.
        canvas.clearContext(canvas.contextTop);
        active.renderCursorOrSelection();
      }
      canvas.requestRenderAll();
      viewRef.current = shown;
      boxRef.current = box;
      scaleRef.current = nextScale;
      setScale(nextScale);
      setZoomPercent(Math.round((isNarrowRef.current ? nextScale : zoom) * 100));
    },
    [boxSize]
  );

  /** Zooms to `fit x next`, keeping what is under `from` under `to`. */
  const zoomTo = useCallback(
    (next, from = centerOf(boxRef.current), to = from) => {
      showView(
        fabricRef.current,
        zoomAbout(viewRef.current, from, to, fitZoomRef.current * next),
        next
      );
    },
    [showView]
  );

  /** Fits the sheet to the box as it is now. The leader's own zoom is kept, and
   * the middle of what they were looking at: a resize should move the sheet
   * with the box, not undo the enlarging they just did. */
  const refit = useCallback(() => {
    const image = imageRef.current;
    if (!fabricRef.current || !image) return;
    fitZoomRef.current = fitZoomFor(image);
    zoomTo(scaleRef.current, centerOf(boxRef.current), centerOf(boxSize()));
  }, [fitZoomFor, boxSize, zoomTo]);

  // Before paint, so the sheet is never seen placed for the other layout.
  useLayoutEffect(() => {
    isNarrowRef.current = isNarrow;
    refit();
  }, [isNarrow, refit]);

  useEffect(() => {
    const element = canvasRef.current;
    if (!element || !sourceImageUrl) return undefined;

    let cancelled = false;
    let canvas = null;
    setIsReady(false);
    setLoadFailed(false);

    // Imported here rather than at module scope so fabric's ~300KB is fetched
    // when a leader opens the editor, not on every page of the app.
    import("fabric")
      .then(async ({ Canvas, FabricImage, PencilBrush }) => {
        // crossOrigin, and it has to be set before the request goes out: the
        // sheet comes from S3 on another origin, and a canvas that has drawn
        // an image fetched without CORS is tainted — toDataURL on it throws a
        // SecurityError, which is the last step of saving. The bucket allows
        // this origin already (infra/modules/s3_bucket, allowed_origins).
        // originX/originY, and they are not the default: fabric 7 places every
        // object by its *centre*, so a background at left:0 top:0 hangs half
        // off the top and half off the left — the canvas then shows only the
        // sheet's bottom-right quarter, at the correct scale, which reads as
        // "the image is cropped" rather than as "the origin is wrong".
        // Three arguments, and the split matters: the second bag is how to
        // *fetch* the image and the third is what the object becomes. Passing
        // originX in the second one is accepted and silently dropped.
        const image = await FabricImage.fromURL(
          sourceImageUrl,
          { crossOrigin: "anonymous" },
          { originX: "left", originY: "top", left: 0, top: 0 }
        );
        if (cancelled) return;

        canvas = new Canvas(element, { selection: true, preserveObjectStacking: true });
        fabricRef.current = canvas;

        imageRef.current = image;
        // Contained, not fitted to the width: scores are portrait, and a sheet
        // sized to the box's width runs several screens tall — which is what
        // the first version did, and why it opened mid-page with no way to
        // reach the rest of it.
        fitZoomRef.current = fitZoomFor(image);
        // The objects keep the image's own coordinates; only the view is
        // scaled. That is what lets a sheet drawn on one screen reopen
        // correctly on another, and what makes the export a plain 1/zoom.
        showView(canvas, { zoom: fitZoomRef.current, x: 0, y: 0 }, 1);
        canvas.on("object:added", keepPageUnzoomed);

        // Replayed before the background is attached, because loadFromJSON
        // replaces the whole canvas — including its background — with what
        // the document says, and the document deliberately does not carry one
        // (a presigned URL expires; see exportSheet below).
        if (seedRef.current) {
          await canvas.loadFromJSON(seedRef.current);
          if (cancelled) return;
        }

        canvas.backgroundImage = image;
        canvas.freeDrawingBrush = new PencilBrush(canvas);
        canvas.requestRenderAll();

        // The bottom of the stack is the sheet as it opened — the saved edit
        // if there was one. Set after the seed has been replayed and the
        // background attached, so the first step back lands on what the
        // leader saw rather than on a blank canvas. The seed's own
        // loadFromJSON above happens before these listeners exist, which is
        // why it needs no suspend.
        historyRef.current.reset(JSON.stringify(documentOf(canvas)));
        setCanUndo(false);

        // added covers a stroke and a pasted label, modified covers a move, a
        // resize and the end of typing, removed covers a deletion. Measured
        // (fabric 7): one freehand stroke is object:added then path:created,
        // so subscribing to path:created as well would record it twice.
        const recordChange = () => {
          if (suspendHistoryRef.current) return;
          historyRef.current.record(JSON.stringify(documentOf(canvas)));
          setCanUndo(historyRef.current.canUndo());
        };

        // The blank-label rule applies to appearing and disappearing only.
        // An empty IText draws nothing, so a sheet with one looks exactly
        // like a sheet without: the text tool's click adds one and walking
        // away drops it again, and filing either would cost a press of
        // 실행 취소 that changes nothing on screen.
        const recordUnlessBlank = (event) => {
          if (isBlankLabel(event?.target)) return;
          recordChange();
        };

        canvas.on("object:added", recordUnlessBlank);
        canvas.on("object:removed", recordUnlessBlank);
        // modified is not filtered, and the difference matters. fabric fires
        // it after text:editing:exited with the label already emptied
        // (ITextBehavior.exitEditing), so a leader who selects "3부" and
        // deletes its letters arrives here with an empty target — but the
        // sheet really did change, and skipping it would leave the history
        // claiming the label is still there. The next 실행 취소 would then
        // restore the state the sheet is already in, look like a dead press,
        // and drop "3부" from the stack for good.
        canvas.on("object:modified", recordChange);

        setIsReady(true);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });

    return () => {
      cancelled = true;
      fabricRef.current = null;
      imageRef.current = null;
      setIsReady(false);
      // StrictMode mounts twice in development, so this runs against a canvas
      // that may still be mid-load; dispose() on an already-disposed canvas
      // rejects rather than throwing synchronously, and there is nothing left
      // to tell the user about at that point.
      canvas?.dispose().catch(() => {});
    };
  }, [canvasRef, sourceImageUrl, fitZoomFor, showView]);

  // Re-fits whenever the box changes size, which is also what corrects a fit
  // computed before the dialog had been laid out. The observer fires once on
  // observe() with the real size, so the sheet lands right even if the
  // measurement above happened too early to be worth anything.
  useEffect(() => {
    const box = containerRef?.current;
    if (!box || !isReady || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => refit());
    observer.observe(box);
    return () => observer.disconnect();
  }, [containerRef, isReady, refit]);

  // Two fingers move and zoom the sheet, whatever the tool. The first of them
  // has usually landed alone and been taken for the tool, so its work is undone
  // when the second arrives.
  useEffect(() => {
    const box = containerRef?.current;
    if (!box || !isReady || !isNarrow) return undefined;

    const handleStart = () => {
      const canvas = fabricRef.current;
      const press = pressRef.current;
      pressRef.current = null;
      if (!canvas) return;
      dropGesture(canvas);
      if (press) {
        press.isCancelled = true;
        const wasSuspended = suspendHistoryRef.current;
        suspendHistoryRef.current = true;
        try {
          takeBackPress(canvas, press);
        } finally {
          suspendHistoryRef.current = wasSuspended;
        }
        press.rewindHistory();
        setCanUndo(historyRef.current.canUndo());
      }
      canvas.requestRenderAll();
    };

    const stopWatching = watchTwoFingers(box, {
      onPress: () => {
        const canvas = fabricRef.current;
        // Not while undo is rebuilding the sheet: its objects are about to go.
        pressRef.current =
          canvas && !undoingRef.current ? pressOn(canvas, historyRef.current) : null;
      },
      onRelease: () => {
        pressRef.current = null;
      },
      onStart: handleStart,
      onMove: ({ from, to, ratio }) => {
        const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scaleRef.current * ratio));
        zoomTo(next, from, to);
      },
      onEnd: (event) => {
        const canvas = fabricRef.current;
        if (!canvas) return;
        // fabric saw the first finger land and waits for it to leave. Told with
        // its target search off, or lifting it over a label would open that.
        canvas.skipTargetFind = true;
        canvas._onTouchEnd(event);
        canvas.skipTargetFind = false;
        const active = canvas.getActiveObject();
        if (active) canvas.textEditingManager.unregister(active);
        if (active?.isEditing) active.initDelayedCursor(true);
      },
    });
    return () => {
      stopWatching();
      pressRef.current = null;
    };
  }, [containerRef, isReady, isNarrow, zoomTo]);

  // Width has an effect of its own rather than a place in the mode effect
  // below. That effect's cleanup closes a label being typed into — right when
  // the tool changes, wrong when only the width does, which would commit a
  // half-typed word the moment the leader reached for 굵게.
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas?.freeDrawingBrush || !isReady) return;
    canvas.freeDrawingBrush.width = brushWidth;
  }, [brushWidth, isReady]);

  // Mode and colour are applied to the live canvas rather than baked in at
  // creation: switching either must not rebuild the canvas, which would drop
  // everything drawn so far.
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas || !isReady) return undefined;

    canvas.isDrawingMode = mode === "draw";
    if (canvas.freeDrawingBrush) canvas.freeDrawingBrush.color = color;
    if (mode !== "select") {
      // Handles left on screen while another tool is active read as "this is
      // still selected", and the next click would move that object instead of
      // drawing.
      canvas.discardActiveObject();
      canvas.requestRenderAll();
    }

    if (mode === "erase") {
      // mouse:down, not down:before. fabric looks the target up once when the
      // press starts and keeps that answer for the whole press
      // (Canvas._cacheTransformEventData), so an object removed at down:before
      // is still selected and set up for dragging a moment later — its handles
      // stay drawn over empty sheet. By mouse:down it is already the active
      // object, and removing the active object makes fabric drop the
      // selection and end the drag itself (SelectableCanvas._onObjectRemoved).
      const eraseTarget = (event) => {
        if (event.target) canvas.remove(event.target);
      };
      const { hoverCursor, perPixelTargetFind, targetFindTolerance } = canvas;
      // No rubber band: a box drawn on empty sheet reads as "these are about
      // to go" and erases nothing.
      canvas.selection = false;
      canvas.hoverCursor = "pointer";
      // By pixels, not by bounding box. fabric's default finds a target by its
      // box, and a stroke's box is mostly empty paper: a press inside a circle
      // took the circle rather than the mark it was aimed at, and a press on
      // blank sheet near a long diagonal took the diagonal. The tolerance goes
      // through its setter — it sizes the canvas fabric samples on.
      canvas.perPixelTargetFind = true;
      canvas.setTargetFindTolerance(ERASE_TOLERANCE);
      canvas.on("mouse:down", eraseTarget);
      return () => {
        canvas.off("mouse:down", eraseTarget);
        // Closing the editor disposes the canvas first (the effect above runs
        // its cleanup before this one), and a disposed canvas has no sampling
        // canvas left for setTargetFindTolerance to size — it throws. Nothing
        // needs restoring on a canvas that is gone.
        if (fabricRef.current !== canvas) return;
        canvas.selection = true;
        canvas.hoverCursor = hoverCursor;
        // Back to boxes for 고르기, where a thin stroke is easier to pick up
        // by its box than by its pixels.
        canvas.perPixelTargetFind = perPixelTargetFind;
        canvas.setTargetFindTolerance(targetFindTolerance);
      };
    }

    if (mode !== "text") return undefined;

    const placeText = async (event) => {
      // A click that landed on something already drawn is a click *on* that
      // thing. Making a new label there would stack an empty one over it —
      // the old label could never be reached again, and clicking away to
      // finish typing would itself drop another empty object onto the sheet.
      if (event.target) return;
      const press = pressRef.current;
      const { IText } = await import("fabric");
      if (press?.isCancelled) return;
      // Scene coordinates, not the raw pointer: the canvas is zoomed, and the
      // two disagree by exactly that factor.
      const point = canvas.getScenePoint(event.e);
      const text = new IText("", {
        left: point.x,
        top: point.y,
        fontSize: textSizeRef.current,
        fill: color,
      });
      canvas.add(text);
      canvas.setActiveObject(text);
      // Straight into editing: a leader who has just placed a label wants to
      // type it, and an empty IText left un-edited is an invisible object
      // nobody can select again.
      text.enterEditing();
      canvas.requestRenderAll();
    };

    // An IText left empty is invisible and unselectable, so it can only be
    // removed by the code that made it. Dropped whenever editing ends rather
    // than only on the text tool's watch: a label can also be emptied later,
    // from the select tool, and it is just as unreachable then.
    const dropEmptyText = (event) => {
      const text = event.target;
      if (text && !text.text?.trim()) canvas.remove(text);
    };

    canvas.on("mouse:down", placeText);
    canvas.on("text:editing:exited", dropEmptyText);
    return () => {
      // Leaving the text tool finishes whatever was being typed. fabric does
      // not do this itself — focus moving to a toolbar button leaves the
      // label open (measured) — and a label still open is a label that never
      // fired object:modified, so history has no record of it: the next
      // 실행 취소 would take back the stroke before it instead. Typing would
      // also keep going into it after another tool was picked.
      //
      // Before the listeners come off, not after: an empty label has to reach
      // dropEmptyText, which is removed on the next two lines.
      const editing = canvas.getActiveObject();
      if (editing?.isEditing) editing.exitEditing();
      canvas.off("mouse:down", placeText);
      canvas.off("text:editing:exited", dropEmptyText);
    };
  }, [mode, color, isReady]);

  const zoomBy = useCallback(
    (factor) => {
      zoomTo(Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale * factor)));
    },
    [scale, zoomTo]
  );

  const zoomIn = useCallback(() => zoomBy(ZOOM_STEP), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(1 / ZOOM_STEP), [zoomBy]);
  const zoomToFit = useCallback(() => zoomTo(1), [zoomTo]);

  /** Gives the keyboard back to a label left open, and answers whether one was.
   *
   * Pressing a button moves focus onto it, and fabric reads keys only from the
   * label's hidden textarea — so the rest of the word would otherwise go
   * nowhere while the caret still showed in the label.
   */
  const resumeTyping = useCallback(() => {
    const editing = fabricRef.current?.getActiveObject();
    if (!editing?.isEditing) return false;
    editing.hiddenTextarea?.focus();
    return true;
  }, []);

  /** Sets the size the next label is placed at. A label already open keeps its
   * size, and gets the keyboard back. */
  const chooseTextSize = useCallback(
    (size) => {
      textSizeRef.current = size;
      setTextSize(size);
      resumeTyping();
    },
    [resumeTyping]
  );

  /** Deletes what 고르기 has selected, as one step, and answers whether it did.
   *
   * Only on 고르기. On the text tool the active object is the label being
   * typed, and a press meant to change tools would take it away. Not while a
   * label is being edited either: its Backspace is a letter, not the label.
   */
  const deleteSelection = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas || mode !== "select") return false;
    if (canvas.getActiveObject()?.isEditing) return false;
    // getActiveObjects, not getActiveObject: a rubber-band selection is one
    // group object, and removing the group would leave its members behind.
    const selected = canvas.getActiveObjects();
    if (selected.length === 0) return false;
    pressRef.current = null;
    // Suspended because each removal fires its own object:removed; filed one
    // by one, a single delete would take several presses of 실행 취소.
    suspendHistoryRef.current = true;
    try {
      selected.forEach((object) => canvas.remove(object));
    } finally {
      suspendHistoryRef.current = false;
    }
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    historyRef.current.record(JSON.stringify(documentOf(canvas)));
    setCanUndo(historyRef.current.canUndo());
    return true;
  }, [mode]);

  /** Puts the sheet back one step.
   *
   * Async because loadFromJSON is: fabric has to rebuild every object from
   * the document, and images among them are fetched. The dialog does not wait
   * on the promise — there is nothing for it to do afterwards.
   */
  const undo = useCallback(async () => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    // One at a time. The restore below is awaited, and a second press landing
    // inside that await would have its own finally clear the flag while the
    // first was still replaying — the very events the flag exists to ignore
    // would then be filed as the leader's. Buttons do get pressed twice.
    if (undoingRef.current) return;
    pressRef.current = null;

    // A label being typed into has to be closed first, not stepped over.
    // fabric does not end editing when focus leaves the canvas — the hidden
    // textarea's blur only stops the caret animation (measured: isEditing is
    // still true afterwards) — so a leader who reaches for 실행 취소 mid-word
    // would otherwise press an enabled button and watch nothing happen.
    // Closing it fires object:modified, which files the label as a step, and
    // the undo immediately below then takes that step back: the word they
    // just typed disappears, which is what the press asked for.
    const editing = canvas.getActiveObject();
    if (editing?.isEditing) editing.exitEditing();

    const snapshot = historyRef.current.undo();
    if (snapshot === null) return;

    undoingRef.current = true;
    suspendHistoryRef.current = true;
    try {
      await canvas.loadFromJSON(JSON.parse(snapshot));
      // The dialog can be closed while the document is being rebuilt, and the
      // cleanup disposes the canvas. Touching it after that throws inside a
      // promise nobody awaits.
      if (fabricRef.current !== canvas) return;
      // loadFromJSON drops the background along with everything else
      // (measured), and the document deliberately does not carry one. Same
      // order as the seed path above: load, then attach.
      if (imageRef.current) canvas.backgroundImage = imageRef.current;
      canvas.discardActiveObject();
      canvas.requestRenderAll();
      setCanUndo(historyRef.current.canUndo());
    } catch {
      // The step came off the stack before the replay began, so a replay that
      // failed part way leaves the history describing a sheet that is not on
      // screen — and every later undo would then restore the wrong state.
      // Filed as whatever the canvas actually holds now rather than as what
      // was being restored, because a half-applied document is neither.
      if (fabricRef.current === canvas) {
        historyRef.current.record(JSON.stringify(documentOf(canvas)));
        setCanUndo(historyRef.current.canUndo());
      }
    } finally {
      suspendHistoryRef.current = false;
      undoingRef.current = false;
    }
  }, []);

  /** Whether closing now would lose something. Asked when it matters rather than
   * held as state: a label being typed into changes without telling React. */
  const hasUnsavedChanges = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas) return false;
    return historyRef.current.isChanged() || hasUnfiledTyping(canvas.getActiveObject());
  }, []);

  /** The two shapes the edit is stored in: the flattened sheet, and the
   * objects it was flattened from.
   *
   * The view is put aside for it, so the PNG is the whole sheet at the image's
   * own resolution rather than whatever this screen happened to show.
   *
   * The document has no background — see documentOf.
   */
  const exportSheet = useCallback(() => {
    const canvas = fabricRef.current;
    const image = imageRef.current;
    if (!canvas || !image) return null;
    // toDataURL throws SecurityError on a canvas that has drawn an image
    // fetched without CORS — a bucket rule that changes, or a presigned GET
    // the browser already had cached from a plain <img>. Left to propagate it
    // becomes an unhandled rejection inside an async onClick: no message, no
    // error state, and a save button that looks like it did nothing.
    // Otherwise the active object's outline is painted into the saved sheet.
    canvas.discardActiveObject();
    canvas.requestRenderAll();
    const { viewportTransform } = canvas;
    canvas.viewportTransform = [1, 0, 0, 1, 0, 0];
    try {
      const dataUrl = canvas.toDataURL({
        format: "png",
        multiplier: 1,
        width: image.width,
        height: image.height,
      });
      return { dataUrl, doc: documentOf(canvas) };
    } finally {
      canvas.setViewportTransform(viewportTransform);
    }
  }, []);

  return {
    isReady,
    loadFailed,
    scale,
    // Against the sheet's own pixels, not against the fit: "this is half the
    // size the file is" is the number that says whether reading it will be
    // hard, and it is also the one that makes a wrong fit visible. On a narrow
    // screen it is against the fit, where it only says "enlarged, this much".
    zoomPercent,
    canZoomIn: scale < MAX_SCALE,
    canZoomOut: scale > MIN_SCALE,
    zoomIn,
    zoomOut,
    zoomToFit,
    mode,
    setMode,
    color,
    setColor,
    brushWidth,
    setBrushWidth,
    textSize,
    chooseTextSize,
    deleteSelection,
    canUndo,
    undo,
    resumeTyping,
    hasUnsavedChanges,
    exportSheet,
  };
}
