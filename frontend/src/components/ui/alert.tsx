import type { ComponentProps } from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "../../lib/utils";

const alertVariants = cva("relative w-full rounded-lg border p-3 text-body", {
  variants: {
    variant: {
      default: "border-line bg-panel text-ink",
      destructive: "border-danger-line bg-danger-bg text-danger",
    },
  },
  defaultVariants: {
    variant: "default",
  },
});

// VariantProps derives the variant union from the cva config above, so the two
// can never disagree.
type AlertProps = ComponentProps<"div"> & VariantProps<typeof alertVariants>;

function Alert({ className, variant, ...props }: AlertProps) {
  return <div role="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

function AlertTitle({ className, ...props }: ComponentProps<"h5">) {
  return <h5 className={cn("mb-1 font-medium", className)} {...props} />;
}

function AlertDescription({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("text-body", className)} {...props} />;
}

export { Alert, AlertTitle, AlertDescription };
