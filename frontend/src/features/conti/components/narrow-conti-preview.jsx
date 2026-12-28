import { useRef } from "react";

import ActionMenu from "../../../components/action-menu";
import { blankUploadTarget } from "../../../lib/blank-score";
import { SLOTS_PER_PAGE, songPositions } from "../../../lib/conti-order";
import NarrowSong from "./narrow-song";
import { UPLOAD_ACCEPT } from "../../../lib/upload-type";

function LeaderSong({ item, number, actions, onUpload, disabled }) {
  const fileInputRef = useRef(null);
  const canUpload = blankUploadTarget(item) !== null;

  const handleFileChange = (event) => {
    const selected = event.target.files?.[0] || null;
    if (selected) onUpload(item, selected);
    // Cleared so choosing the same file again still fires a change.
    event.target.value = "";
  };

  const { onEdit, onMoveUp, onMoveDown, onSplit, onJoin, onRemove } = actions;
  const items = [
    { label: "편집", onSelect: onEdit },
    { label: "악보 올리기", onSelect: canUpload ? () => fileInputRef.current?.click() : null },
    { label: "위로", onSelect: onMoveUp },
    { label: "아래로", onSelect: onMoveDown },
    { label: "이 곡 앞에서 쪽 나누기", onSelect: onSplit },
    { label: "앞 쪽에 붙이기", onSelect: onJoin },
    { label: "삭제", danger: true, onSelect: onRemove },
  ];

  return (
    <>
      <NarrowSong
        number={number}
        title={item.title}
        imageUrl={item.image_url}
        isBlank={item.is_blank}
        menu={
          <ActionMenu
            label={`${item.title} 메뉴`}
            title={item.title}
            items={items}
            disabled={disabled}
          />
        }
      />
      {/* Outside the menu: the menu is gone by the time a file is chosen. */}
      {canUpload ? (
        <input
          ref={fileInputRef}
          type="file"
          accept={UPLOAD_ACCEPT}
          className="hidden"
          onChange={handleFileChange}
        />
      ) : null}
    </>
  );
}

/**
 * The leader's conti below md. The same edits as ContiPreview, minus dragging:
 * every one is a menu item that calls the same handler with the same positions.
 */
export default function NarrowContiPreview({
  pages,
  isSaving,
  onMove,
  onSplit,
  onEdit,
  onUpload,
  onRemove,
  uploadingIds,
}) {
  const positions = songPositions(pages);

  const actionsFor = (item, position, songIndex) => {
    const previousPage = pages[position.page - 1];
    const canJoin =
      position.slot === 0 && previousPage !== undefined && previousPage.length < SLOTS_PER_PAGE;
    // What dropping the song on the previous page's empty box asks for.
    const emptyBox = canJoin ? { page: position.page - 1, slot: previousPage.length } : null;
    const before = positions[songIndex - 1];
    const after = positions[songIndex + 1];
    return {
      onEdit: item.image_url ? () => onEdit(item) : null,
      onMoveUp: before ? () => onMove(position, before) : null,
      onMoveDown: after ? () => onMove(position, after) : null,
      onSplit: position.slot > 0 ? () => onSplit(position) : null,
      onJoin: emptyBox ? () => onMove(position, emptyBox) : null,
      onRemove: () => onRemove(item),
    };
  };

  return (
    <div>
      {pages.map((page, pageIndex) => (
        <section key={pageIndex} aria-label={`${pageIndex + 1}쪽`}>
          <p className="bg-bg px-4 py-1.5 text-body text-muted">{pageIndex + 1}쪽</p>
          <ol className="divide-y divide-line">
            {page.map((item, slot) => {
              const songIndex = positions.findIndex(
                (position) => position.page === pageIndex && position.slot === slot
              );
              return (
                <li key={item.score_id}>
                  <LeaderSong
                    item={item}
                    number={songIndex + 1}
                    actions={actionsFor(item, positions[songIndex], songIndex)}
                    onUpload={onUpload}
                    disabled={isSaving || uploadingIds.includes(item.score_id)}
                  />
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
