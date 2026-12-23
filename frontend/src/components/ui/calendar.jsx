import * as React from "react";
import { DayPicker } from "react-day-picker";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "../../lib/utils";
import { buttonVariants } from "./button";

function Calendar({ className, classNames, showOutsideDays = true, ...props }) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn("p-3", className)}
      classNames={{
        months: "flex flex-col space-y-4",
        month: "space-y-4",
        month_caption: "flex justify-center pt-1 relative items-center",
        caption_label: "text-body font-medium",
        nav: "space-x-1 flex items-center",
        button_previous: cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "h-7 w-7 bg-transparent p-0 opacity-50 hover:opacity-100"
        ),
        button_next: cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "h-7 w-7 bg-transparent p-0 opacity-50 hover:opacity-100"
        ),
        month_grid: "w-full border-collapse space-y-1",
        weekdays: "flex",
        weekday: "text-muted rounded-md w-9 max-md:w-11 font-normal text-meta",
        week: "flex w-full mt-2",
        cell: "h-9 w-9 max-md:h-11 max-md:w-11 text-center text-body p-0 relative [&:has([aria-selected].day-range-end)]:rounded-r-md [&:has([aria-selected].day-outside)]:bg-hover [&:has([aria-selected])]:bg-accent [&:has([aria-selected])]:text-on-accent",
        day: "h-9 w-9 max-md:h-11 max-md:w-11 p-0 text-center text-body",
        day_button: cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "h-9 w-9 p-0 font-normal aria-selected:opacity-100"
        ),
        day_selected:
          "bg-accent text-on-accent hover:bg-accent hover:text-on-accent focus:bg-accent focus:text-on-accent",
        day_today: "bg-panel-2 text-ink",
        day_outside:
          "day-outside text-faint opacity-50 aria-selected:bg-accent aria-selected:text-on-accent aria-selected:opacity-30",
        day_disabled: "text-faint opacity-50",
        day_range_middle: "aria-selected:bg-accent aria-selected:text-on-accent",
        day_hidden: "invisible",
        ...classNames,
      }}
      components={{
        IconLeft: () => <ChevronLeft className="h-4 w-4" />,
        IconRight: () => <ChevronRight className="h-4 w-4" />,
      }}
      {...props}
    />
  );
}

export { Calendar };
