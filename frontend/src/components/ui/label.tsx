import type { ComponentProps } from "react";

import { cn } from "../../lib/utils";

function Label({ className, ...props }: ComponentProps<"label">) {
  return <label className={cn("text-body font-medium text-ink", className)} {...props} />;
}

export { Label };
