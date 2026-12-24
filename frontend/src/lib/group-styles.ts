// The menu groups of the narrow screens ([마이], the account, the team's
// management): a white box on the grey page, its name in small type above it.

export const GROUP_CLASS =
  "mb-3 divide-y divide-line overflow-hidden rounded-lg border border-line bg-panel";
export const GROUP_HEADING_CLASS = "truncate px-1 pt-2 pb-1.5 text-meta font-normal text-muted";
/** A row that is pressed as a whole. */
export const GROUP_ROW_CLASS =
  "flex h-12 w-full items-center justify-between px-4 text-left text-title focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover disabled:pointer-events-none disabled:text-muted";
/** A form or a text inside a group; nothing from md up. */
export const GROUP_BLOCK_CLASS = "max-md:px-4 max-md:py-3";
