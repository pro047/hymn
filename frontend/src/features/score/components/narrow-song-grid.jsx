import ActionMenu from "../../../components/action-menu";
import { lastSungLabel } from "../../../lib/song-recall";
import ScoreThumbnail from "./score-thumbnail";

function SongTile({ song, thisYear, onView, onPlace, onEdit, onDelete }) {
  return (
    <li className="min-w-0">
      <button
        type="button"
        aria-label={`${song.title} 악보 보기`}
        onClick={() => onView(song)}
        className="block w-full rounded-md focus-visible:outline-2 focus-visible:outline-accent"
      >
        {/* A box of its own: a button centres what it holds, and the sheet has to
            start at the top. */}
        <span className="block aspect-square overflow-hidden rounded-md border border-line-2 bg-panel-2">
          <ScoreThumbnail score={song} />
        </span>
      </button>
      <div className="-mr-2 flex items-center">
        <div className="min-w-0 flex-1">
          <p className="truncate text-title font-medium text-ink">{song.title}</p>
          <p className="truncate text-body text-muted">{lastSungLabel(song, thisYear)}</p>
        </div>
        <ActionMenu
          label={`${song.title} 메뉴`}
          title={song.title}
          items={[
            { label: "콘티에 넣기", onSelect: () => onPlace(song) },
            { label: "수정", onSelect: () => onEdit(song) },
            { label: "삭제", danger: true, onSelect: () => onDelete(song) },
          ]}
        />
      </div>
    </li>
  );
}

/** The library's songs below md, two to a row. */
export default function NarrowSongGrid({ songs, thisYear, onView, onPlace, onEdit, onDelete }) {
  return (
    <ul aria-label="곡" className="grid grid-cols-2 gap-x-3 gap-y-4 px-4 pb-4">
      {songs.map((song) => (
        <SongTile
          key={song.song_id}
          song={song}
          thisYear={thisYear}
          onView={onView}
          onPlace={onPlace}
          onEdit={onEdit}
          onDelete={onDelete}
        />
      ))}
    </ul>
  );
}
