type SheetFields = {
  download_url?: string | null;
  file_url?: string | null;
  file_uri?: string | null;
};

/**
 * A row with no sheet at all. All three values, not one: an older row can carry
 * only a signed download_url or only a file_url and is still drawable.
 */
export function isBlankSlot(row: SheetFields): boolean {
  return !row.download_url && !row.file_url && !row.file_uri;
}

export type BlankUploadTarget =
  { kind: "song"; songId: string } | { kind: "score"; scoreId: string };

/**
 * Where a blank slot's sheet is uploaded. Through the song when it still
 * exists, so every blank week of that song fills at once; through the row alone
 * when the song was deleted.
 */
export function blankUploadTarget(item: {
  score_id: string;
  song_id?: string | null;
  is_blank?: boolean;
}): BlankUploadTarget | null {
  if (!item.is_blank) return null;
  if (item.song_id) return { kind: "song", songId: item.song_id };
  return { kind: "score", scoreId: item.score_id };
}
