import { useEffect, useImperativeHandle, useRef, useState } from "react";

import { Button } from "../../../components/ui/button";
import { useIsHandheld } from "../../../lib/use-is-narrow";
import { cn } from "../../../lib/utils";
import { useFabricSheet } from "../hooks/use-fabric-sheet";
import EditorConfirm from "./editor-confirm";
import { COLORS, MODES, SIZES, WIDTHS } from "./editor-tools";
import { EditorOptionBar, EditorToolBar, EditorTopBar } from "./narrow-editor-bars";

/** The editing surface for one song's sheet, on one week.
 *
 * Everything drawn here belongs to this Sunday. The background is the song's
 * own file, so the sheet a leader marks up is always the current one — and
 * replacing that file, or moving this song to another week, drops the markings
 * rather than carrying them somewhere they were not drawn for.
 *
 * `ref` answers `goBack()`: what the browser's back does here, which only the
 * page can hear.
 */
export default function ScoreEditorDialog({
  ref,
  title,
  sourceImageUrl,
  editDoc,
  hasEdit,
  isLoading,
  isSaving,
  error,
  onSave,
  onClear,
  onClose,
}) {
  // The narrow editor is also the finger's editor, whatever the width.
  const isNarrow = useIsHandheld();
  const canvasRef = useRef(null);
  const containerRef = useRef(null);
  const closeButtonRef = useRef(null);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  // Kept here rather than in the hook: the hook reports what it knows about
  // loading the sheet, and this is the one failure that happens on the way
  // out of it.
  const [exportError, setExportError] = useState("");
  const {
    isReady,
    loadFailed,
    zoomPercent,
    canZoomIn,
    canZoomOut,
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
  } = useFabricSheet({ canvasRef, containerRef, sourceImageUrl, editDoc, isNarrow });

  const busy = isLoading || isSaving;
  // A question that covers the sheet: the keys must not reach past it either.
  // 원본으로 되돌리기 asks beside the sheet on a wide screen and covers nothing.
  const isCovered = confirmingClose || (confirmingClear && isNarrow);

  // The keyboard half of 실행 취소. The button is the other half and is the
  // one that matters on the tablets the churches use, which have no Ctrl key.
  useEffect(() => {
    const handleKeyDown = (event) => {
      // Shift+Z is redo in every editor that has one, so it must not undo
      // here — better to do nothing than the opposite of what was asked.
      if (!(event.metaKey || event.ctrlKey) || event.shiftKey) return;
      if (event.key !== "z" && event.key !== "Z") return;
      // Held back mid-save for the same reason the buttons are: the request
      // carries a sheet that was exported before the key was pressed, so
      // undoing now would store one picture and show another.
      if (busy || isCovered) return;
      // Only once the canvas exists — and only when there is something to
      // take back, so the browser's own undo is left alone on an untouched
      // sheet.
      if (!isReady || !canUndo) return;
      event.preventDefault();
      undo();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [undo, canUndo, isReady, busy, isCovered]);

  // The keyboard way to delete a selection, for the PC this is mostly used
  // on. Same holds as 실행 취소: nothing mid-save, nothing before the canvas
  // exists — and only when something was deleted is the key kept from the
  // browser.
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      if (busy || isCovered || !isReady) return;
      if (deleteSelection()) event.preventDefault();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [deleteSelection, isReady, busy, isCovered]);

  // 지우기 with a selection on 고르기 deletes it and stays on 고르기; with
  // none it is the eraser tool. One button rather than two, so the toolbar
  // stays on one line.
  const handleModeClick = (value) => {
    if (value === "erase" && deleteSelection()) return;
    setMode(value);
  };

  const handleSave = async () => {
    setExportError("");
    let sheet;
    try {
      sheet = exportSheet();
    } catch {
      // SecurityError from a tainted canvas, in practice. The cause is not
      // worth spelling out — nothing the leader can do differs by it — but
      // silence is not an option: the button would look like it did nothing.
      setExportError("악보를 이미지로 만들지 못했습니다. 새로고침한 뒤 다시 시도해주세요.");
      return;
    }
    if (!sheet) return;
    const result = await onSave(sheet);
    if (result?.ok) onClose();
  };

  const handleClear = async () => {
    const result = await onClear();
    if (result?.ok) onClose();
    // The sheet that asked would cover the reason it failed.
    else if (isNarrow) setConfirmingClear(false);
  };

  const handleCloseRequest = () => {
    if (hasUnsavedChanges()) setConfirmingClose(true);
    else onClose();
  };

  const handleKeepEditing = () => {
    setConfirmingClose(false);
    if (!resumeTyping()) closeButtonRef.current?.focus();
  };

  const handleCancelClear = () => {
    if (!busy) setConfirmingClear(false);
  };

  // Back undoes the last thing that opened: a question first, then the editor.
  useImperativeHandle(ref, () => ({
    goBack: () => {
      if (isSaving) return;
      if (confirmingClose) handleKeepEditing();
      else if (confirmingClear) setConfirmingClear(false);
      else handleCloseRequest();
    },
  }));

  const menuItems = [
    { label: "확대", disabled: !isReady || !canZoomIn, onSelect: zoomIn },
    { label: "축소", disabled: !isReady || !canZoomOut, onSelect: zoomOut },
    { label: "화면에 맞춤", disabled: !isReady, onSelect: zoomToFit },
    ...(hasEdit
      ? [{ label: "원본으로 되돌리기", danger: true, onSelect: () => setConfirmingClear(true) }]
      : []),
  ];

  // One tree for both widths, with the parts around the sheet switched on and
  // off in place: fabric has rebuilt the DOM around its canvas, and remounting
  // it when the width crosses 768px would drop the drawing.
  return (
    <div
      className={
        isNarrow
          ? "fixed inset-0 z-50 flex touch-none flex-col bg-panel pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
          : "fixed inset-0 z-50 overflow-y-auto bg-black/40 px-4 py-10 backdrop-blur-sm"
      }
    >
      <div
        className={
          isNarrow
            ? "flex min-h-0 flex-1 flex-col"
            : "mx-auto w-full max-w-5xl rounded-2xl border border-line bg-panel p-6 shadow-xl"
        }
      >
        {isNarrow ? (
          <EditorTopBar
            title={title}
            menuItems={menuItems}
            closeRef={closeButtonRef}
            isSaving={isSaving}
            isBusy={busy}
            canSave={isReady && !busy}
            onClose={handleCloseRequest}
            onSave={handleSave}
          />
        ) : (
          <div className="mb-4 flex items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted">
                악보 편집
              </p>
              <h2 className="mt-1 text-xl font-semibold text-ink">{title}</h2>
              <p className="mt-1 text-xs text-muted">이 주차에만 적용됩니다.</p>
            </div>
            {/* Disabled mid-save for the same reason the score dialog's is: the
              request lives in the page's hook and would finish regardless, so
              an enabled button would read as "cancel" while the sheet saved. */}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              ref={closeButtonRef}
              onClick={handleCloseRequest}
              disabled={isSaving}
            >
              닫기
            </Button>
          </div>
        )}

        {error || exportError ? (
          <p
            role="alert"
            className={cn(
              "text-sm text-danger",
              isNarrow ? "shrink-0 border-b border-line px-4 py-2" : "mb-4"
            )}
          >
            {error || exportError}
          </p>
        ) : null}

        {isNarrow ? null : (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            {MODES.map((item) => (
              <Button
                key={item.value}
                type="button"
                size="sm"
                variant={mode === item.value ? "default" : "outline"}
                aria-pressed={mode === item.value}
                disabled={!isReady || busy}
                onClick={() => handleModeClick(item.value)}
              >
                {item.label}
              </Button>
            ))}

            <span aria-hidden="true" className="h-5 w-px bg-line" />

            {COLORS.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-label={item.label}
                aria-pressed={color === item.value}
                disabled={!isReady || busy}
                onClick={() => setColor(item.value)}
                className={`h-7 w-7 rounded-full border-2 transition-colors disabled:opacity-40 ${
                  item.swatch
                } ${color === item.value ? "border-accent" : "border-line"}`}
              />
            ))}

            <span aria-hidden="true" className="h-5 w-px bg-line" />

            {WIDTHS.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-label={item.label}
                aria-pressed={brushWidth === item.value}
                disabled={!isReady || busy}
                onClick={() => setBrushWidth(item.value)}
                className={`flex h-7 w-8 items-center justify-center rounded-md border-2 transition-colors disabled:opacity-40 ${
                  brushWidth === item.value ? "border-accent" : "border-line"
                }`}
              >
                <span aria-hidden="true" className={`w-4 rounded-full bg-ink ${item.bar}`} />
              </button>
            ))}

            <span aria-hidden="true" className="h-5 w-px bg-line" />

            {SIZES.map((item) => (
              <button
                key={item.value}
                type="button"
                aria-label={item.label}
                aria-pressed={textSize === item.value}
                disabled={!isReady || busy}
                onClick={() => chooseTextSize(item.value)}
                className={`flex h-7 w-8 items-center justify-center rounded-md border-2 font-semibold leading-none text-ink transition-colors disabled:opacity-40 ${
                  item.glyph
                } ${textSize === item.value ? "border-accent" : "border-line"}`}
              >
                <span aria-hidden="true">가</span>
              </button>
            ))}

            <span aria-hidden="true" className="h-5 w-px bg-line" />

            {/* Named 실행 취소, not 되돌리기: the button at the bottom of this
              same dialog is 원본으로 되돌리기, which throws the whole week's
              edit away on the server. Two controls a few centimetres apart
              sharing a word would be read as the same thing at two strengths. */}
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!isReady || !canUndo || busy}
              onClick={undo}
            >
              실행 취소
            </Button>

            {/* Zoom is on the right, away from the tools: it changes what can be
              seen, not what a click does, and grouping it with the brushes
              read as a fourth tool. */}
            <span className="ml-auto flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="축소"
                disabled={!isReady || !canZoomOut || busy}
                onClick={zoomOut}
              >
                −
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!isReady || busy}
                onClick={zoomToFit}
              >
                맞춤
              </Button>
              {/* Against the file's own size, so 100% means "as sharp as this
                scan gets". Most scores are under 600px wide, so the fit on a
                full-height box is well under that. */}
              <span className="w-10 text-right text-xs tabular-nums text-muted">
                {isReady ? `${zoomPercent}%` : ""}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="확대"
                disabled={!isReady || !canZoomIn || busy}
                onClick={zoomIn}
              >
                +
              </Button>
            </span>
          </div>
        )}

        {/* A bounded box, not a section that grows with the sheet. The fit is
            measured against this element, and while a tool is active a drag
            draws rather than scrolls — so if this could grow, an enlarged sheet
            would have no way to be reached at all.
            Centred by the sheet's own margins: centred by the box, a sheet
            wider than it runs off the left, where no scrolling reaches. */}
        <div className={cn("relative", isNarrow && "min-h-0 flex-1")}>
          <div
            ref={containerRef}
            className={cn(
              "flex items-start bg-panel-2 *:mx-auto",
              isNarrow
                ? "h-full touch-none overflow-hidden"
                : "h-[62vh] overflow-auto rounded-xl border border-line"
            )}
          >
            {isLoading ? <p className="p-4 text-sm text-muted">악보를 불러오는 중…</p> : null}
            {loadFailed ? (
              <p className="p-4 text-sm text-danger">악보 이미지를 불러오지 못했습니다.</p>
            ) : null}
            {/* Rendered even while loading: fabric needs the element to exist
                before it can attach, and hiding it behind the spinner would
                leave nothing to attach to. */}
            <canvas ref={canvasRef} aria-label={`${title} 편집 캔버스`} />
          </div>
          {isNarrow && isReady && zoomPercent > 100 ? (
            <span className="pointer-events-none absolute top-3 right-3 rounded-md bg-black/60 px-2.5 py-0.5 text-body text-white tabular-nums">
              {zoomPercent}%
            </span>
          ) : null}
        </div>

        {isNarrow ? (
          <>
            <EditorOptionBar
              mode={mode}
              disabled={!isReady || busy}
              color={color}
              onColor={setColor}
              brushWidth={brushWidth}
              onBrushWidth={setBrushWidth}
              textSize={textSize}
              onTextSize={chooseTextSize}
            />
            <EditorToolBar
              mode={mode}
              disabled={!isReady || busy}
              canUndo={canUndo}
              onMode={handleModeClick}
              onUndo={undo}
            />
          </>
        ) : (
          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <div>
              {hasEdit && !confirmingClear ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => setConfirmingClear(true)}
                >
                  원본으로 되돌리기
                </Button>
              ) : null}
              {/* Confirmed in place rather than through window.confirm: this
                throws away work that cannot be recovered, and a native dialog
                is the one control on this screen that tests cannot press. */}
              {hasEdit && confirmingClear ? (
                <span className="flex items-center gap-2 text-sm text-ink-2">
                  이 곡에 그린 편집을 모두 지웁니다.
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={handleClear}
                  >
                    {/* Not 지우기: that is the eraser tool's name, a few
                      centimetres up, and this one cannot be undone. */}
                    모두 지우기
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => setConfirmingClear(false)}
                  >
                    그만두기
                  </Button>
                </span>
              ) : null}
            </div>

            <Button type="button" disabled={!isReady || busy} onClick={handleSave}>
              {isSaving ? "저장하는 중…" : "저장"}
            </Button>
          </div>
        )}
      </div>

      {isNarrow && confirmingClear ? (
        <EditorConfirm
          isNarrow
          label="원본으로 되돌리기"
          message="이 곡에 그린 편집을 모두 지웁니다."
          confirmLabel="모두 지우기"
          cancelLabel="그만두기"
          disabled={busy}
          onConfirm={handleClear}
          onCancel={handleCancelClear}
        />
      ) : null}
      {confirmingClose ? (
        <EditorConfirm
          isNarrow={isNarrow}
          label="저장하지 않고 닫을까요?"
          confirmLabel="닫기"
          cancelLabel="계속 편집"
          onConfirm={onClose}
          onCancel={handleKeepEditing}
        />
      ) : null}
    </div>
  );
}
