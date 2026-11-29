import { useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import HeroSection from "../features/home/sections/hero-section";
import SavedScoresCard from "../features/score/components/saved-scores-card";
import ScoreEditDialog from "../features/score/components/score-edit-dialog";
import ScoreUploadDialog from "../features/score/components/score-upload-dialog";
import { useScores } from "../features/score/hooks/use-scores";

// The leader's half of a team's library. Who may open it is team-routes'
// business: this page draws the content and nothing else, so it can be
// tested without a session.
export default function LibraryPage({ teamId }) {
  const [uploadDialogState, setUploadDialogState] = useState({
    open: false,
    mode: null,
    file: null,
    savedScore: null,
    sessionKey: 0,
  });
  const [editingSong, setEditingSong] = useState(null);

  const {
    totalSongs,
    librarySongs,
    error,
    isUploading,
    isUpdating,
    isPlacingSong,
    uploadSong,
    updateSong,
    deleteSong,
    placeSongOnWeek,
  } = useScores({ teamId });

  const openUploadDialog = ({ mode = null, file = null, savedScore = null } = {}) => {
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

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6 lg:px-8">
      <HeroSection totalSongs={totalSongs} onUpload={() => openUploadDialog({ mode: "library" })} />

      {error ? (
        <Alert variant="destructive">
          <AlertTitle>요청 실패</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}

      <SavedScoresCard
        scores={librarySongs}
        onEditRequest={setEditingSong}
        onDeleteRequest={(song) => deleteSong({ songId: song.song_id, title: song.title })}
        onApplyRequest={(score) => openUploadDialog({ mode: "library", savedScore: score })}
        onQuickUpload={(file) => openUploadDialog({ mode: "pc", file })}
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
        onApplySavedScore={placeSongOnWeek}
        savedScores={librarySongs}
        uploadLoading={isUploading}
        applyLoading={isPlacingSong}
        initialMode={uploadDialogState.mode}
        initialFile={uploadDialogState.file}
        initialSavedScore={uploadDialogState.savedScore}
      />
    </div>
  );
}
