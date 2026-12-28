import { Plus } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { useInRouterContext } from "react-router-dom";

import ActionMenu from "../components/action-menu";
import BackToClose from "../components/back-to-close";
import DismissibleAlert from "../components/dismissible-alert";
import TopBarPortal from "../components/top-bar-portal";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import HeroSection from "../features/home/sections/hero-section";
import SavedScoresCard from "../features/score/components/saved-scores-card";
import ScoreEditDialog from "../features/score/components/score-edit-dialog";
import ScoreUploadDialog from "../features/score/components/score-upload-dialog";
import ScoreViewerDialog from "../features/score/components/score-viewer-dialog";
import { useScores } from "../features/score/hooks/use-scores";
import { useSongWeeks } from "../features/score/hooks/use-song-weeks";
import { useRefreshTeams } from "../features/team/hooks/refresh-teams-context";
import { useIsNarrow } from "../lib/use-is-narrow";
import { cn } from "../lib/utils";
import { UPLOAD_ACCEPT } from "../lib/upload-type";

// The leader's half of a team's library. Who may open it is team-routes'
// business: this page draws the content and nothing else, so it can be
// tested without a session.
export default function LibraryPage({ teamId }) {
  const isNarrow = useIsNarrow();
  const refreshTeams = useRefreshTeams();
  const hasRouter = useInRouterContext();
  const fileInputRef = useRef(null);
  const [uploadDialogState, setUploadDialogState] = useState({
    open: false,
    mode: null,
    file: null,
    savedScore: null,
    sessionKey: 0,
  });
  const [editingSong, setEditingSong] = useState(null);
  const [viewingSong, setViewingSong] = useState(null);

  const {
    totalSongs,
    librarySongs,
    libraryStatus,
    error,
    clearError,
    isUploading,
    isUpdating,
    isPlacingSong,
    uploadSong,
    updateSong,
    deleteSong,
    placeSongOnWeek,
  } = useScores({ teamId });
  const songWeeks = useSongWeeks({ teamId, songId: viewingSong?.song_id ?? null });

  // A re-read that failed leaves the songs, and their number, on screen.
  const isLibraryKnown = totalSongs > 0 || libraryStatus === "ready";

  // The viewer never shares the screen with another dialog. Its backdrop does not
  // keep a screen reader out of the page behind it, so every opener closes it first.
  const openUploadDialog = ({ mode = null, file = null, savedScore = null } = {}) => {
    setViewingSong(null);
    setUploadDialogState({
      open: true,
      mode,
      file,
      savedScore,
      sessionKey: Date.now(),
    });
  };

  const closeUploadDialog = () => {
    setUploadDialogState({
      open: false,
      mode: null,
      file: null,
      savedScore: null,
      sessionKey: 0,
    });
  };

  const handleEditRequest = (song) => {
    setViewingSong(null);
    setEditingSong(song);
  };

  // Closed before deleting so it cannot go on showing a song that is gone.
  const handleDeleteRequest = (song) => {
    setViewingSong(null);
    return deleteSong({ songId: song.song_id, title: song.title });
  };

  // Ignored rather than replacing the open dialog, which would throw away
  // whatever has been typed into it.
  const handleViewRequest = (song) => {
    if (uploadDialogState.open || editingSong) return;
    setViewingSong(song);
  };

  const handleViewerClose = useCallback(() => setViewingSong(null), []);

  // Placing a song may move the day this team's conti opens on.
  const handlePlaceSong = async (placement) => {
    const result = await placeSongOnWeek(placement);
    if (result?.ok) refreshTeams();
    return result;
  };

  const handlePlaceRequest = (song) => openUploadDialog({ mode: "library", savedScore: song });
  const handleAddToConti = () => openUploadDialog({ mode: "library" });
  const handleUploadFile = (file) => openUploadDialog({ mode: "pc", file });
  const handleFileChange = (event) => {
    const selected = event.target.files?.[0] || null;
    if (selected) handleUploadFile(selected);
    // Cleared so choosing the same file again still fires a change.
    event.target.value = "";
  };

  return (
    <div
      className={cn(
        !isNarrow && "mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8"
      )}
    >
      {isNarrow ? (
        <TopBarPortal>
          <ActionMenu
            label="추가"
            icon={Plus}
            items={[
              { label: "새 악보 올리기", onSelect: () => fileInputRef.current?.click() },
              { label: "콘티에 곡 추가", onSelect: handleAddToConti },
            ]}
          />
        </TopBarPortal>
      ) : (
        <HeroSection totalSongs={isLibraryKnown ? totalSongs : null} onUpload={handleAddToConti} />
      )}

      {error && !isNarrow ? (
        <Alert variant="destructive">
          <AlertTitle>요청 실패</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      {/* Keyed on the team: another team's library starts with its own search. */}
      <SavedScoresCard
        key={teamId}
        scores={librarySongs}
        status={libraryStatus}
        onViewRequest={handleViewRequest}
        onEditRequest={handleEditRequest}
        onDeleteRequest={handleDeleteRequest}
        onPlaceRequest={handlePlaceRequest}
        onQuickUpload={handleUploadFile}
        notice={
          error ? <DismissibleAlert title="요청 실패" message={error} onClose={clearError} /> : null
        }
      />

      {/* Outside the menu and at every width: the menu is gone, and a phone may
          have been turned on its side, by the time a file is chosen. */}
      <input
        ref={fileInputRef}
        type="file"
        accept={UPLOAD_ACCEPT}
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Below md the viewer is the whole screen, so back closes it. */}
      {hasRouter ? (
        <BackToClose open={isNarrow && viewingSong !== null} onClose={handleViewerClose} />
      ) : null}
      <ScoreViewerDialog
        key={viewingSong ? `view:${viewingSong.song_id}` : "view:none"}
        open={Boolean(viewingSong)}
        song={viewingSong}
        songWeeks={songWeeks}
        onClose={handleViewerClose}
        onPlaceRequest={handlePlaceRequest}
        onEditRequest={handleEditRequest}
      />

      {/* The dialog reads `score.id`, and a library song's id is `song_id`, so
          the song is mapped to that shape; submit uses song_id directly. Keyed
          on the song so picking a different row remounts the form instead of
          carrying the previous title and file selection over. */}
      <ScoreEditDialog
        key={editingSong ? `song:${editingSong.song_id}` : "song:none"}
        open={Boolean(editingSong)}
        score={
          editingSong && {
            id: editingSong.song_id,
            title: editingSong.title,
            download_url: editingSong.download_url,
            file_url: editingSong.file_url,
          }
        }
        onClose={() => setEditingSong(null)}
        onSubmit={({ title, file }) =>
          updateSong({
            songId: editingSong.song_id,
            title,
            file,
            currentTitle: editingSong.title,
          })
        }
        loading={isUpdating}
      />

      <ScoreUploadDialog
        key={uploadDialogState.sessionKey}
        open={uploadDialogState.open}
        onClose={closeUploadDialog}
        onUploadSubmit={uploadSong}
        onApplySavedScore={handlePlaceSong}
        savedScores={librarySongs}
        savedScoresStatus={libraryStatus}
        uploadLoading={isUploading}
        applyLoading={isPlacingSong}
        initialMode={uploadDialogState.mode}
        initialFile={uploadDialogState.file}
        initialSavedScore={uploadDialogState.savedScore}
      />
    </div>
  );
}
