import { CalendarIcon } from "lucide-react";
import { format } from "date-fns";
import { ko } from "date-fns/locale";
import { useState } from "react";

import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Calendar } from "./ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

/** `disabled` is the days that cannot be picked, `locked` the picker as a whole. */
export default function DatePicker({ value, onChange, disabled, locked = false }) {
  const [open, setOpen] = useState(false);

  const handleSelect = (date) => {
    setOpen(false);
    onChange(date);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          disabled={locked}
          className={cn("w-full justify-start text-left font-normal", !value && "text-muted")}
        >
          <CalendarIcon className="mr-2 h-4 w-4" />
          {value ? format(value, "yyyy년 M월 d일(EEEEE)", { locale: ko }) : "날짜 선택"}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        {/* required: pressing the chosen day again keeps it. */}
        <Calendar
          mode="single"
          required
          selected={value}
          defaultMonth={value ?? undefined}
          onSelect={handleSelect}
          disabled={disabled}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}
