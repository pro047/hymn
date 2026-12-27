import { useEffect, useReducer, useRef, useState } from "react";
import { useParams } from "react-router-dom";

import ActionMenu from "../components/action-menu";
import DismissibleAlert from "../components/dismissible-alert";
import TopBarPortal from "../components/top-bar-portal";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import ContiPreview from "../features/conti/components/conti-preview";
import EditorConfirm from "../features/conti/components/editor-confirm";
import NarrowContiPreview from "../features/conti/components/narrow-conti-preview";
import ScoreEditorDialog from "../features/conti/components/score-editor-dialog";
import WeekHeading from "../features/conti/components/week-heading";
import { useBlankUpload } from "../features/conti/hooks/use-blank-upload";
import { useConti } from "../features/conti/hooks/use-conti";
import { useScoreEdit } from "../features/conti/hooks/use-score-edit";
import { TeamDenied } from "../features/team/components/team-notice";
import { useRefreshTeams } from "../features/team/hooks/refresh-teams-context";
import { isBeforeThisWeek } from "../lib/dates";
import { useBackToClose } from "../lib/use-back-to-close";
import { useIsHandheld, useIsNarrow } from "../lib/use-is-narrow";
import { cn } from "../lib/utils";

const PDF_LABEL = "PDF 내려받기";
const NO_DAYS = [];
const PDF_BUSY_LABEL = "PDF 만드는 중…";

/**
 * `guide` and `menuItems` are for the narrow screen only: what goes under the
 * week line, and what follows the PDF in the conti menu. `filedDays` are
 * the team's days with a song, for the links to the contis before and after.
 */
export default function ContiPage({ guide = null, menuItems = [], filedDays = NO_DAYS }) {
  const { teamId, week } = useParams();
  const refreshTeams = useRefreshTeams();
  const isNarrow = useIsNarrow();
  const isHandheld = useIsHandheld();
  const {
    pages,
    slotRatio,
    isLoading,
    isSaving,
    isDownloading,
    error,
    clearError,
    notFound,
    moveSlot,
    splitPage,
    removeSong,
    downloadPdf,
    refreshAfterSave,
  } = useConti(teamId, week, { onSongRemoved: refreshTeams });

  // The whole conti item, not just its id: the dialog needs the title too,
  // and it is already on screen — asking the server for it again would be a
  // round trip for something this component is holding.
  const [editing, setEditing] = useState(null);
  const edit = useScoreEdit(teamId, editing?.score_id ?? null);

  // The song being asked about, not yet deleted.
  const [removing, setRemoving] = useState(null);

  const blank = useBlankUpload(teamId);
  const [uploadError, setUploadError] = useState(null);

  // The page stays mounted across weeks (a remount would drop the focus from
  // the week links), so what belongs to one week is put away here. The editor
  // too: its song is not in the new week.
  const weekKey = `${teamId}|${week}`;
  const [shownWeekKey, setShownWeekKey] = useState(weekKey);
  if (shownWeekKey !== weekKey) {
    setShownWeekKey(weekKey);
    setUploadError(null);
    setEditing(null);
    setRemoving(null);
  }
  // For an upload that answers after the leader has moved on.
  const currentWeekKeyRef = useRef(weekKey);
  useEffect(() => {
    currentWeekKeyRef.current = weekKey;
  }, [weekKey]);

  const handleUpload = async (item, file) => {
    setUploadError(null);
    const result = await blank.upload(item, file);
    if (result.ok) await refreshAfterSave();
    else if (currentWeekKeyRef.current === weekKey) setUploadError(result.message);
  };

  const handleCloseUploadError = () => setUploadError(null);

  const handleEdit = (item) => setEditing(item);
  const handleCloseEditor = () => setEditing(null);

  // Drawn on again after every back, whatever the editor made of it: it may
  // have stayed open to ask, and useBackToClose readies the next back only on a
  // render.
  const editorRef = useRef(null);
  const [, renderAgain] = useReducer((count) => count + 1, 0);
  const handleEditorBack = () => {
    editorRef.current?.goBack();
    renderAgain();
  };
  useBackToClose(isHandheld && editing !== null, handleEditorBack);

  // Refreshed after the dialog closes, not instead of closing it: the preview
  // reads image_url off the conti response, and that URL only changes once the
  // server has been told about the new sheet.
  const handleSaveEdit = async (sheet) => {
    const result = await edit.save(sheet);
    if (result?.ok) await refreshAfterSave();
    return result;
  };

  const handleRemove = () => {
    setRemoving(null);
    removeSong(removing.score_id);
  };
  const handleCancelRemove = () => setRemoving(null);

  const handleClearEdit = async () => {
    const result = await edit.clear();
    if (result?.ok) await refreshAfterSave();
    return result;
  };

  // The PDF endpoint answers 404 for an empty week (routes/conti.py:48-49),
  // so the button is not rendered rather than offered and turned into an
  // error — "no songs" is not a failure (DESIGN.md §4-6).
  const hasSongs = Boolean(pages && pages.length > 0);
  // Same reasoning one step further: build_week_conti_pdf refuses the whole
  // week with a 502 if any song has no file (services/conti.py), and the
  // preview already knows which ones those are. Offering a button that can
  // only fail is worse than saying why it is not there.
  const songsWithoutFile = (pages ?? [])
    .flat()
    // A blank slot prints as an empty bordered box, so it does not block the PDF.
    .filter((item) => !item.image_url && !item.is_blank)
    .map((item) => item.title);
  const canMakePdf = hasSongs && songsWithoutFile.length === 0;

  // The layout already vets the team against GET /teams; this covers the
  // server saying no anyway (membership removed since the list was read).
  if (notFound) return <TeamDenied />;

  const pdfLabel = isDownloading ? PDF_BUSY_LABEL : PDF_LABEL;
  const pdfNotice =
    hasSongs && !canMakePdf
      ? `악보 파일이 없는 곡이 있어 PDF를 만들 수 없습니다: ${songsWithoutFile.join(", ")}`
      : null;
  const contiMenuItems = [
    ...(canMakePdf ? [{ label: pdfLabel, disabled: isDownloading, onSelect: downloadPdf }] : []),
    ...menuItems,
  ];

  // Both widths share this one root, so the editor at the end stays mounted
  // (and its drawing with it) when the width crosses 768px.
  return (
    <div className="min-h-full bg-panel text-ink">
      {isNarrow ? (
        <>
          <WeekHeading teamId={teamId} day={week} filedDays={filedDays} />
          {/* Pinned under the week line (h-12), which is pinned itself: the song
              that failed may be far down the page. */}
          {error || uploadError ? (
            <div className="sticky top-12 z-10 space-y-2 border-b border-line bg-panel px-4 py-2">
              {error ? (
                <DismissibleAlert title="요청 실패" message={error} onClose={clearError} />
              ) : null}
              {uploadError ? (
                <DismissibleAlert
                  title="올리지 못했습니다"
                  message={uploadError}
                  onClose={handleCloseUploadError}
                />
              ) : null}
            </div>
          ) : null}
          {pdfNotice ? (
            <p className="border-b border-line px-4 py-2 text-xs text-muted">{pdfNotice}</p>
          ) : null}
          {guide}
          <TopBarPortal>
            <ActionMenu label="콘티 메뉴" items={contiMenuItems} />
          </TopBarPortal>
        </>
      ) : (
        <header className="border-b border-line bg-panel/95 backdrop-blur">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-2 px-4 py-4 sm:px-6 md:flex-row md:items-center md:justify-between lg:px-8">
            <WeekHeading teamId={teamId} day={week} filedDays={filedDays} />
            {canMakePdf ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isDownloading}
                onClick={downloadPdf}
              >
                {pdfLabel}
              </Button>
            ) : pdfNotice ? (
              <p className="text-xs text-muted">{pdfNotice}</p>
            ) : null}
          </div>
        </header>
      )}

      <div
        className={cn(
          "flex w-full flex-col",
          !isNarrow && "mx-auto max-w-6xl gap-4 px-4 py-8 sm:px-6 lg:px-8"
        )}
      >
        {error && !isNarrow ? (
          <Alert variant="destructive">
            <AlertTitle>요청 실패</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {uploadError && !isNarrow ? (
          <Alert variant="destructive">
            <AlertTitle>올리지 못했습니다</AlertTitle>
            <AlertDescription>{uploadError}</AlertDescription>
          </Alert>
        ) : null}

        {isLoading ? (
          <p className={cn("text-sm text-muted", isNarrow && "p-4")}>콘티를 불러오는 중…</p>
        ) : pages && pages.length === 0 ? (
          <div
            className={cn(
              "rounded-md border border-dashed border-line-2 p-4 text-sm text-muted",
              isNarrow && "m-4"
            )}
          >
            아직 등록된 곡이 없습니다.
          </div>
        ) : isNarrow ? (
          <NarrowContiPreview
            pages={pages ?? []}
            isSaving={isSaving}
            onMove={moveSlot}
            onSplit={splitPage}
            onEdit={handleEdit}
            onUpload={handleUpload}
            onRemove={setRemoving}
            uploadingIds={blank.uploadingIds}
          />
        ) : (
          <ContiPreview
            pages={pages ?? []}
            slotRatio={slotRatio}
            isSaving={isSaving}
            onMove={moveSlot}
            onSplit={splitPage}
            onEdit={handleEdit}
            onUpload={handleUpload}
            onRemove={setRemoving}
            uploadingIds={blank.uploadingIds}
          />
        )}
      </div>

      {removing ? (
        <EditorConfirm
          isNarrow={isNarrow}
          label="콘티에서 삭제"
          message={`「${removing.title}」 곡을 이 날 콘티에서 삭제할까요? 이 날에 그린 표시도 함께 지워집니다.${
            isBeforeThisWeek(week) ? " 지난 날짜라 다시 넣을 수 없습니다." : ""
          }`}
          confirmLabel="삭제"
          cancelLabel="취소"
          onConfirm={handleRemove}
          onCancel={handleCancelRemove}
        />
      ) : null}

      {/* Keyed on the score so switching songs remounts the dialog: the canvas
          is seeded from edit_doc once, on mount, and a reused instance would
          keep the previous song's markings. */}
      {editing ? (
        <ScoreEditorDialog
          key={editing.score_id}
          ref={editorRef}
          title={editing.title}
          sourceImageUrl={edit.sourceImageUrl}
          editDoc={edit.editDoc}
          hasEdit={edit.hasEdit}
          isLoading={edit.isLoading}
          isSaving={edit.isSaving}
          error={edit.error}
          onSave={handleSaveEdit}
          onClear={handleClearEdit}
          onClose={handleCloseEditor}
        />
      ) : null}
    </div>
  );
}
