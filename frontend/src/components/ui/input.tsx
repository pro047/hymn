import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";

const Input = ({ className, type, ...props }: ComponentProps<"input">) => {
  return (
    <input
      type={type}
      className={cn(
        "flex h-8 w-full rounded-md border border-line-2 bg-panel px-2.5 text-body text-ink file:border-0 file:bg-transparent file:text-body file:font-medium placeholder:text-muted focus-visible:border-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-50 max-md:h-11 max-md:text-base",
        className
      )}
      {...props}
    />
  );
};

export { Input };
