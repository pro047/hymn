import { isBlankSlot } from "../../../lib/blank-score";
import { cn } from "../../../lib/utils";

/**
 * Fills the width of the box it is put in and runs out of its foot, so what
 * shows is the top of the sheet, where the title is. The box does the cutting.
 */
export default function ScoreThumbnail({ score, className }) {
  if (isBlankSlot(score)) {
    return (
      <span className="flex h-full w-full items-center justify-center text-sm text-muted">
        악보 없음
      </span>
    );
  }
  return (
    <img
      src={score.download_url ?? score.file_url}
      alt={score.title}
      className={cn("block h-auto w-full", className)}
    />
  );
}
