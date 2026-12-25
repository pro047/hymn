import type { ReactNode } from "react";

import { GROUP_CLASS, GROUP_HEADING_CLASS } from "../lib/group-styles";
import { useIsNarrow } from "../lib/use-is-narrow";
import { cn } from "../lib/utils";
import { Card, CardContent } from "./ui/card";

type Props = {
  title: string;
  /** The heading's level from md up. */
  as?: "h1" | "h2";
  /** false leaves the name off below md, where a lone row says it already. */
  namedWhenNarrow?: boolean;
  children: ReactNode;
};

/**
 * One part of a settings screen: a card with its title inside, or below md a
 * menu group with its title above.
 *
 * Both are the same elements in the same places, so crossing 768px keeps the
 * children mounted and what was typed into them.
 */
export default function SettingsSection({
  title,
  as: Heading = "h2",
  namedWhenNarrow = true,
  children,
}: Props) {
  const isNarrow = useIsNarrow();
  return (
    <Card className={isNarrow ? "rounded-none border-0 bg-transparent" : "border-line"}>
      {isNarrow && namedWhenNarrow ? <h2 className={GROUP_HEADING_CLASS}>{title}</h2> : null}
      <CardContent className={isNarrow ? cn(GROUP_CLASS, "p-0") : "space-y-4 pt-6"}>
        {isNarrow ? null : <Heading className="text-title font-medium text-ink-2">{title}</Heading>}
        {children}
      </CardContent>
    </Card>
  );
}
