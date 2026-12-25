// Three, not a picker: these are marking colours on a printed sheet, and the
// point of the control is to be pressed without thinking about it.
// `value` is what fabric paints with and what ends up in the stored document,
// so it stays a literal — a class name means nothing to a canvas. `swatch` is
// the same colour spelled for the button, keeping the palette in Tailwind
// rather than in an inline style.
export const COLORS = [
  { value: "#dc2626", swatch: "bg-[#dc2626]", label: "빨강" },
  { value: "#2563eb", swatch: "bg-[#2563eb]", label: "파랑" },
  { value: "#1c1917", swatch: "bg-[#1c1917]", label: "검정" },
];

// Three steps for now; a slider may replace them later. `value` is in the
// sheet's own pixels, so a stroke keeps its weight at every zoom. `bar` draws
// the weight on the button. Labels say 선 so they stay distinct once the text
// tool gets sizes of its own.
export const WIDTHS = [
  { value: 1.5, bar: "h-0.5", label: "선 얇게" },
  { value: 3, bar: "h-1", label: "선 보통" },
  { value: 6, bar: "h-2", label: "선 굵게" },
];

// Same three-step shape as the widths, in the sheet's own pixels. `glyph` is
// the size the sample letter is shown at on the button.
export const SIZES = [
  { value: 16, glyph: "text-xs", label: "글자 작게" },
  { value: 24, glyph: "text-sm", label: "글자 보통" },
  { value: 36, glyph: "text-base", label: "글자 크게" },
];

export const MODES = [
  { value: "draw", label: "그리기" },
  { value: "text", label: "글자" },
  { value: "select", label: "고르기" },
  { value: "erase", label: "지우기" },
];
