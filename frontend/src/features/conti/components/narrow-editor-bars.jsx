import { Eraser, MousePointer2, Pencil, Type, Undo2, X } from "lucide-react";

import ActionMenu from "../../../components/action-menu";
import { Button } from "../../../components/ui/button";
import { cn } from "../../../lib/utils";
import { COLORS, MODES, SIZES, WIDTHS } from "./editor-tools";

const MODE_ICONS = { draw: Pencil, text: Type, select: MousePointer2, erase: Eraser };

const FOCUS_CLASS =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent";

/** The line on top of the narrow editor: out, whose sheet this is, the rest, 저장. */
export function EditorTopBar({
  title,
  menuItems,
  closeRef,
  isSaving,
  isBusy,
  canSave,
  onClose,
  onSave,
}) {
  return (
    <div className="flex h-[52px] shrink-0 items-center border-b border-line pr-2 pl-1">
      <button
        ref={closeRef}
        type="button"
        aria-label="닫기"
        disabled={isSaving}
        onClick={onClose}
        className={cn(
          "inline-flex size-11 shrink-0 items-center justify-center rounded-md text-ink-2 active:bg-hover disabled:opacity-40",
          FOCUS_CLASS
        )}
      >
        <X aria-hidden="true" className="size-5" strokeWidth={1.5} />
      </button>
      <div className="min-w-0 flex-1 px-1">
        <h2 className="truncate text-title font-medium text-ink">{title}</h2>
        <p className="truncate text-meta text-muted">이 주차에만 적용됩니다.</p>
      </div>
      <ActionMenu label="편집 메뉴" items={menuItems} disabled={isBusy} />
      <Button type="button" disabled={!canSave} onClick={onSave}>
        {isSaving ? "저장하는 중…" : "저장"}
      </Button>
    </div>
  );
}

function OptionButton({ label, isPressed, disabled, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={isPressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-md text-ink disabled:opacity-40",
        FOCUS_CLASS,
        isPressed && "bg-side-on"
      )}
    >
      {children}
    </button>
  );
}

/** What the tool in hand can be set to. The line keeps its height with nothing
 * in it, so the sheet above does not move when the tool changes. */
export function EditorOptionBar({
  mode,
  disabled,
  color,
  onColor,
  brushWidth,
  onBrushWidth,
  textSize,
  onTextSize,
}) {
  const hasOptions = mode === "draw" || mode === "text";
  return (
    <div
      data-testid="editor-options"
      className="flex h-[52px] shrink-0 items-center gap-0.5 border-t border-line px-2"
    >
      {hasOptions ? (
        <>
          {COLORS.map((item) => (
            <OptionButton
              key={item.value}
              label={item.label}
              isPressed={color === item.value}
              disabled={disabled}
              onClick={() => onColor(item.value)}
            >
              <span
                aria-hidden="true"
                className={cn(
                  "size-6 rounded-full border border-line-2",
                  item.swatch,
                  color === item.value && "ring-2 ring-accent ring-offset-2 ring-offset-panel"
                )}
              />
            </OptionButton>
          ))}
          <span aria-hidden="true" className="mx-1 h-5 w-px bg-line-2" />
        </>
      ) : null}
      {mode === "draw"
        ? WIDTHS.map((item) => (
            <OptionButton
              key={item.value}
              label={item.label}
              isPressed={brushWidth === item.value}
              disabled={disabled}
              onClick={() => onBrushWidth(item.value)}
            >
              <span aria-hidden="true" className={cn("w-5 rounded-full bg-ink", item.bar)} />
            </OptionButton>
          ))
        : null}
      {mode === "text"
        ? SIZES.map((item) => (
            <OptionButton
              key={item.value}
              label={item.label}
              isPressed={textSize === item.value}
              disabled={disabled}
              onClick={() => onTextSize(item.value)}
            >
              <span aria-hidden="true" className={cn("font-medium", item.glyph)}>
                가
              </span>
            </OptionButton>
          ))
        : null}
    </div>
  );
}

const TOOL_CLASS =
  "flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-meta text-muted disabled:opacity-40";

/** The tools, at the thumb. */
export function EditorToolBar({ mode, disabled, canUndo, onMode, onUndo }) {
  return (
    <div className="flex h-[57px] shrink-0 border-t border-line">
      {MODES.map((item) => {
        const Icon = MODE_ICONS[item.value];
        const isCurrent = mode === item.value;
        return (
          <button
            key={item.value}
            type="button"
            aria-pressed={isCurrent}
            disabled={disabled}
            onClick={() => onMode(item.value)}
            className={cn(TOOL_CLASS, FOCUS_CLASS, isCurrent && "font-medium text-accent-ink")}
          >
            <Icon aria-hidden="true" className="size-5" strokeWidth={1.5} />
            {item.label}
          </button>
        );
      })}
      <button
        type="button"
        disabled={disabled || !canUndo}
        onClick={onUndo}
        className={cn(TOOL_CLASS, FOCUS_CLASS)}
      >
        <Undo2 aria-hidden="true" className="size-5" strokeWidth={1.5} />
        실행 취소
      </button>
    </div>
  );
}
