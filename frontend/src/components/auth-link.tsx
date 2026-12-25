import { Link, type LinkProps } from "react-router-dom";

/** A link of the signed-out screens. Below md it is as tall as a finger. */
export default function AuthLink(props: LinkProps) {
  return (
    <Link
      {...props}
      className="font-medium text-ink-2 underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:no-underline"
    />
  );
}
