import { authorLabel, songCountLabel, worshipDayLabel } from "../../../lib/board";
import NarrowPostLines from "./narrow-post-lines";

/** The posts below md, three lines each. No row is marked: opening one leaves the list. */
export default function NarrowPostList({ posts, onSelect }) {
  return (
    <ul aria-label="게시글">
      {posts.map((post) => (
        <li key={post.id} className="border-b border-line">
          <button
            type="button"
            onClick={() => onSelect(post.id)}
            className="block w-full px-4 py-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent active:bg-hover"
          >
            <NarrowPostLines
              post={post}
              isMarkedMine={post.isMine}
              facts={[
                worshipDayLabel(post.worshipDate),
                songCountLabel(post.songCount),
                authorLabel(post.authorNickname),
              ]}
            />
          </button>
        </li>
      ))}
    </ul>
  );
}
