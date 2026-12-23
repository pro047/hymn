import { NEVER_SUNG, weeksByYear } from "../../../lib/song-recall";
import { weekDayLabel } from "../../../lib/teams";

// The Sundays a song was sung on, beside its sheet. Its own failure stays in
// here, so the sheet and the buttons around it keep working.
export default function SongWeeks({ status, weeks }) {
  return (
    <section aria-labelledby="song-weeks-title" className="min-w-0 text-body text-ink">
      <div className="flex items-center justify-between gap-2 pb-2 font-medium">
        <h3 id="song-weeks-title">부른 주</h3>
        {status === "ready" ? <span>{weeks.length}회</span> : null}
      </div>
      {status === "loading" ? <p className="text-muted">불러오는 중…</p> : null}
      {status === "error" ? <p className="text-muted">부른 주를 불러오지 못했습니다.</p> : null}
      {status === "ready" && weeks.length === 0 ? <p className="text-muted">{NEVER_SUNG}</p> : null}
      {status === "ready" && weeks.length > 0 ? (
        <div className="space-y-3 md:max-h-[70vh] md:overflow-y-auto">
          {weeksByYear(weeks).map((group) => (
            <div key={group.year}>
              <h4 className="pb-1 text-meta text-muted">{group.year}년</h4>
              <ul aria-label={`${group.year}년`}>
                {group.weeks.map((week) => (
                  <li key={week} className="border-t border-line py-1.5">
                    {weekDayLabel(week)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
