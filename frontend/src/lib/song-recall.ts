import { weekDayLabel } from "./teams";

// Pure helpers for "when was this song sung". Weeks are "YYYY-MM-DD" strings
// from the server, compared and sliced as text: a Date would shift the day by
// the viewer's time zone.

type SungSong = { title: string; use_count: number; last_week_of?: string | null };

export const NEVER_SUNG = "부른 기록 없음";

export const SONG_SORTS = [
  { value: "newest", label: "최근 추가순" },
  { value: "title", label: "이름순" },
  { value: "recent", label: "최근 부른 순" },
  { value: "oldest", label: "오래 안 부른 순" },
  { value: "most", label: "많이 부른 순" },
] as const;

export type SongSort = (typeof SONG_SORTS)[number]["value"];

export const DEFAULT_SONG_SORT: SongSort = "newest";

// A song never sung goes last whichever way the dates run.
function byLastWeek(direction: 1 | -1) {
  return (a: SungSong, b: SungSong) => {
    if (!a.last_week_of || !b.last_week_of) {
      return Number(!a.last_week_of) - Number(!b.last_week_of);
    }
    return direction * a.last_week_of.localeCompare(b.last_week_of);
  };
}

/** Most sung first; the more recently sung breaks a tie. */
export function byMostUsed(a: SungSong, b: SungSong): number {
  return b.use_count - a.use_count || byLastWeek(-1)(a, b);
}

const COMPARE: Record<Exclude<SongSort, "newest">, (a: SungSong, b: SungSong) => number> = {
  title: (a, b) => a.title.localeCompare(b.title, "ko"),
  recent: byLastWeek(-1),
  oldest: byLastWeek(1),
  most: byMostUsed,
};

/** A sorted copy. The server already answers newest first, so that is the list as it came. */
export function sortSongs<S extends SungSong>(songs: S[], sort: SongSort): S[] {
  return sort === "newest" ? [...songs] : [...songs].sort(COMPARE[sort]);
}

/** "12월 6일 · 12회", with the year in front when it is not `thisYear`. */
export function lastSungLabel(song: SungSong, thisYear: number): string {
  if (!song.last_week_of) return NEVER_SUNG;
  const year = Number(song.last_week_of.slice(0, 4));
  const day = weekDayLabel(song.last_week_of);
  return `${year === thisYear ? "" : `${year}년 `}${day} · ${song.use_count}회`;
}

/** Groups weeks by year, keeping the order they came in (newest first). */
export function weeksByYear(weeks: string[]): { year: string; weeks: string[] }[] {
  const groups: { year: string; weeks: string[] }[] = [];
  for (const week of weeks) {
    const year = week.slice(0, 4);
    const last = groups.at(-1);
    if (last?.year === year) last.weeks.push(week);
    else groups.push({ year, weeks: [week] });
  }
  return groups;
}
