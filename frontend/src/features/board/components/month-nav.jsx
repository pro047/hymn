import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";

import { Button } from "../../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../../components/ui/popover";
import {
  canGoNextMonth,
  isMonthSelectable,
  pickerYearBounds,
  stepMonth,
  yearMonthLabel,
} from "../../../lib/board";
import { cn } from "../../../lib/utils";

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

export default function MonthNav({
  view,
  today,
  monthsWithPosts,
  yearsWithPosts,
  count,
  onChange,
}) {
  const [open, setOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(view.year);
  const { min, max } = pickerYearBounds(yearsWithPosts, view.year, today.year);

  const handleOpenChange = (nextOpen) => {
    if (nextOpen) setPickerYear(view.year);
    setOpen(nextOpen);
  };
  const handlePickMonth = (month) => {
    onChange({ year: pickerYear, month });
    setOpen(false);
  };

  return (
    <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
      <Button
        variant="ghost"
        size="icon"
        aria-label="지난 달"
        onClick={() => onChange(stepMonth(view, -1))}
      >
        <ChevronLeft strokeWidth={1.5} />
      </Button>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <Button variant="ghost">
            {yearMonthLabel(view)}
            <ChevronDown aria-hidden="true" strokeWidth={1.5} />
          </Button>
        </PopoverTrigger>
        <PopoverContent aria-label="예배일 연·월 선택" align="start" className="w-64">
          <div className="mb-2 flex items-center justify-between">
            <Button
              variant="ghost"
              size="icon"
              aria-label="이전 해"
              disabled={pickerYear <= min}
              onClick={() => setPickerYear(pickerYear - 1)}
            >
              <ChevronLeft strokeWidth={1.5} />
            </Button>
            <span className="font-medium">{pickerYear}년</span>
            <Button
              variant="ghost"
              size="icon"
              aria-label="다음 해"
              disabled={pickerYear >= max}
              onClick={() => setPickerYear(pickerYear + 1)}
            >
              <ChevronRight strokeWidth={1.5} />
            </Button>
          </div>
          <div className="grid grid-cols-4 gap-1">
            {MONTHS.map((month) => {
              // monthsWithPosts answers for the viewed year only, so another
              // year is left unmarked rather than fetched.
              const viewedYear = pickerYear === view.year;
              const current = viewedYear && month === view.month;
              const empty =
                viewedYear && monthsWithPosts !== null && !monthsWithPosts.includes(month);
              return (
                <Button
                  key={month}
                  variant="ghost"
                  size="sm"
                  aria-current={current ? "true" : undefined}
                  data-empty={empty ? "true" : undefined}
                  disabled={!isMonthSelectable({ year: pickerYear, month }, today)}
                  onClick={() => handlePickMonth(month)}
                  className={cn(empty && "opacity-45", current && "bg-side-on text-accent-ink")}
                >
                  {month}월
                </Button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
      <Button
        variant="ghost"
        size="icon"
        aria-label="다음 달"
        disabled={!canGoNextMonth(view, today)}
        onClick={() => onChange(stepMonth(view, 1))}
      >
        <ChevronRight strokeWidth={1.5} />
      </Button>
      <span className="ml-auto pr-2 text-meta text-muted">{count}</span>
    </div>
  );
}
