import * as React from "react";
import { DayPicker } from "react-day-picker";
import { ko } from "react-day-picker/locale/ko";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "../../lib/utils";
import { buttonVariants } from "./button";

function CalendarChevron({ orientation }) {
  const Icon = orientation === "left" ? ChevronLeft : ChevronRight;
  return <Icon className="h-4 w-4" />;
}

// The state classes (selected, today, outside) land on the day's cell; what is
// drawn is the button in it.
function Calendar({ className, classNames, showOutsideDays = true, ...props }) {
  return (
    <DayPicker
      locale={ko}
      showOutsideDays={showOutsideDays}
      className={cn("p-3", className)}
      classNames={{
        months: "relative flex flex-col space-y-4",
        month: "space-y-4",
        month_caption: "flex h-7 max-md:h-11 justify-center items-center",
        caption_label: "text-body font-medium",
        nav: "absolute inset-x-0 top-0 flex items-center justify-between",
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
        day: "h-9 w-9 max-md:h-11 max-md:w-11 p-0 text-center text-body",
        day_button: cn(
          buttonVariants({ variant: "ghost", size: "icon" }),
          "h-9 w-9 p-0 font-normal"
        ),
        selected:
          "[&>button]:bg-accent [&>button]:text-on-accent [&>button]:hover:bg-accent [&>button]:hover:text-on-accent",
        today: "[&>button]:border [&>button]:border-accent",
        outside: "[&:not([aria-selected])>button]:text-muted",
        // The button dims itself.
        disabled: "",
        hidden: "invisible",
        ...classNames,
      }}
      components={{ Chevron: CalendarChevron }}
      {...props}
    />
  );
}

export { Calendar };
