import type { Point } from "./sheet-view";

export type TwoFingerMove = {
  /** The middle of the two fingers, before and after, inside the box. */
  from: Point;
  to: Point;
  /** How much further apart they are now: 2 is twice as far. */
  ratio: number;
};

export type TwoFingerHandlers = {
  /** One finger came down. What it does is not ours — but a second may follow. */
  onPress: () => void;
  /** That finger left without a second one. */
  onRelease: () => void;
  /** The second finger came down: whatever the first one began is off. */
  onStart: () => void;
  onMove: (move: TwoFingerMove) => void;
  /** The last finger left. */
  onEnd: (event: TouchEvent) => void;
};

type Grip = { middle: Point; distance: number };

/**
 * Watches `box` for two fingers and keeps those touches from what is inside it.
 * One finger passes through untouched. Once there have been two, the touch is
 * ours until every finger has left: the one that stays behind must not draw.
 */
export function watchTwoFingers(box: HTMLElement, handlers: TwoFingerHandlers): () => void {
  let isGesture = false;
  let grip: Grip | null = null;

  const touchesIn = (event: TouchEvent) =>
    Array.from(event.touches).filter((touch) => box.contains(touch.target as Node));

  const gripOf = ([a, b]: Touch[]): Grip | null => {
    if (!a || !b) return null;
    const { left, top } = box.getBoundingClientRect();
    return {
      middle: { x: (a.clientX + b.clientX) / 2 - left, y: (a.clientY + b.clientY) / 2 - top },
      // Never 0: it is divided by.
      distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    };
  };

  const claim = (event: TouchEvent) => {
    event.stopPropagation();
    // Also what keeps the browser from zooming the page or going back.
    if (event.cancelable) event.preventDefault();
  };

  const handleStart = (event: TouchEvent) => {
    const touches = touchesIn(event);
    if (!isGesture && touches.length < 2) {
      handlers.onPress();
      return;
    }
    claim(event);
    if (!isGesture) {
      isGesture = true;
      handlers.onStart();
    }
    grip = gripOf(touches);
  };

  const handleMove = (event: TouchEvent) => {
    if (!isGesture) return;
    claim(event);
    const next = gripOf(touchesIn(event));
    if (grip && next) {
      handlers.onMove({
        from: grip.middle,
        to: next.middle,
        ratio: next.distance / grip.distance,
      });
    }
    grip = next;
  };

  const handleEnd = (event: TouchEvent) => {
    const touches = touchesIn(event);
    if (!isGesture) {
      if (touches.length === 0) handlers.onRelease();
      return;
    }
    claim(event);
    // Measured again from the fingers that are left, so lifting one of three
    // does not throw the sheet across the box.
    grip = gripOf(touches);
    if (touches.length > 0) return;
    isGesture = false;
    handlers.onEnd(event);
  };

  // Capture, to be asked before whatever is inside the box.
  const options = { capture: true, passive: false };
  box.addEventListener("touchstart", handleStart, options);
  box.addEventListener("touchmove", handleMove, options);
  box.addEventListener("touchend", handleEnd, options);
  box.addEventListener("touchcancel", handleEnd, options);
  return () => {
    box.removeEventListener("touchstart", handleStart, options);
    box.removeEventListener("touchmove", handleMove, options);
    box.removeEventListener("touchend", handleEnd, options);
    box.removeEventListener("touchcancel", handleEnd, options);
  };
}
