import { useCallback, useEffect, useState } from "react";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";
import {
  alertMessageOf,
  messageOfThrown,
  readApiError,
  UPLOAD_ERROR_MESSAGE,
} from "../../../lib/api-error";
import { isAuthenticated } from "../../../lib/auth-storage";
import { toStageOrderPayload } from "../../../lib/stage-order";
import { uploadSizeError } from "../../../lib/upload-size";
import { uploadTypeError } from "../../../lib/upload-type";

// canManage defaults to true: the hook does what it is asked, and it is the
// page that knows who is looking (library-page.jsx passes nothing: members never reach it).
export function useScores({ teamId, canManage = true }) {
  const [scores, setScores] = useState([]);
  const [librarySongs, setLibrarySongs] = useState([]);
  // Whether an empty `librarySongs` means an empty library: only when "ready".
  const [libraryStatus, setLibraryStatus] = useState("loading");
  const [error, setError] = useState("");
  const [isUploading, setIsUploading] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isPlacingSong, setIsPlacingSong] = useState(false);
  const [isReordering, setIsReordering] = useState(false);

  // The library's own songs, placed on a Sunday or not. Counting the weekly
  // scores would miss a song never placed and keep one already deleted.
  const totalSongs = librarySongs.length;

  // `keepError` is for a read that runs beside fetchLibrary: whichever answered
  // last would otherwise wipe out the library's failure.
  const fetchScores = useCallback(
    async ({ keepError = false } = {}) => {
      try {
        // apiFetch, not fetch: the list is scoped to the caller's church only
        // when the request carries the token, and anonymous it is the tablets'
        // church whoever is asking.
        const response = await apiFetch(API_PATHS.teamScores(teamId));
        if (!response.ok) {
          throw new Error("악보 목록을 불러오지 못했습니다.");
        }
        const data = await response.json();
        setScores(data);
        if (!keepError) setError("");
        return true;
      } catch (err) {
        setError(messageOfThrown(err));
        return false;
      }
    },
    [teamId]
  );

  const fetchLibrary = useCallback(async () => {
    // The library is the leader's: the server answers 403 to a member, and
    // asking anyway would put "요청 실패" on a screen where nothing failed.
    if (!isAuthenticated() || !canManage) {
      setLibrarySongs([]);
      setLibraryStatus("ready");
      return;
    }
    try {
      const response = await apiFetch(API_PATHS.teamSongs(teamId));
      if (!response.ok) {
        throw new Error("보관함 목록을 불러오지 못했습니다.");
      }
      const data = await response.json();
      setLibrarySongs(data);
      setLibraryStatus("ready");
      setError("");
    } catch (err) {
      setLibraryStatus("error");
      setError(messageOfThrown(err));
    }
  }, [teamId, canManage]);

  // Two effects, not one: fetchLibrary changes identity when canManage settles,
  // and sharing an effect would send the score list a second time with it.
  useEffect(() => {
    fetchScores({ keepError: true });
  }, [fetchScores]);

  useEffect(() => {
    fetchLibrary();
  }, [fetchLibrary]);

  // Uploading files a song in the library and nothing else; a Sunday gets it
  // only through placeSongOnWeek.
  const uploadSong = async ({ title, file }) => {
    if (!isAuthenticated()) {
      setError("로그인이 필요합니다.");
      return { ok: false };
    }

    // Before any request: the server refuses these types and sizes too, so it
    // is better said here without spending a round trip.
    const fileError = uploadTypeError(file) ?? uploadSizeError(file.size);
    if (fileError) {
      setError(fileError);
      return { ok: false, message: fileError };
    }

    setIsUploading(true);
    try {
      const response = await apiFetch(API_PATHS.teamSongs(teamId), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          title,
          filename: file.name,
          content_type: file.type,
          size: file.size,
        }),
      });

      if (!response.ok) {
        // The same-title 409 carries a Korean detail the user needs to see.
        // Read through api-error because a 422's `detail` is an array of items,
        // not a string: passing it to Error() renders "[object Object]" on
        // screen. Unlike updateScore, this path has no client-side length guard,
        // so an over-long title reaches the server and comes back as a 422.
        // `[]` and not omitted: the dialog renders no inline field errors, so
        // every message has to be promoted to the alert or it is never seen.
        const apiError = await readApiError(response, "악보 생성에 실패했습니다.", []);
        throw new Error(alertMessageOf(apiError));
      }

      const data = await response.json();
      const uploadResponse = await fetch(data.upload_url, {
        method: "PUT",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });

      if (!uploadResponse.ok) {
        throw new Error(UPLOAD_ERROR_MESSAGE);
      }

      await fetchLibrary();
      return { ok: true, songId: data.song_id };
    } catch (err) {
      const message = messageOfThrown(err);
      setError(message);
      return { ok: false, message };
    } finally {
      setIsUploading(false);
    }
  };

  // signPath differs per caller (a week's score vs. a library song); the
  // sign-then-PUT sequence is the same for both.
  const uploadReplacementFile = async (signPath, file) => {
    const fileError = uploadTypeError(file) ?? uploadSizeError(file.size);
    if (fileError) {
      throw new Error(fileError);
    }
    const issued = await apiFetch(signPath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename: file.name, content_type: file.type, size: file.size }),
    });
    if (!issued.ok) {
      // The server's reason (e.g. over the size cap) reaches the screen; a fixed
      // sentence would hide the one thing the user can act on.
      const apiError = await readApiError(issued, "업로드 주소를 받지 못했습니다.", []);
      throw new Error(alertMessageOf(apiError));
    }
    const { upload_url: uploadUrl, s3_key: s3Key } = await issued.json();
    const uploaded = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": file.type || "application/octet-stream" },
      body: file,
    });
    if (!uploaded.ok) {
      throw new Error(UPLOAD_ERROR_MESSAGE);
    }
    return s3Key;
  };

  const updateScore = async ({ scoreId, title, file = null }) => {
    if (!isAuthenticated()) {
      setError("로그인이 필요합니다.");
      return { ok: false };
    }
    // The column is varchar(255) and the server answers 422 past it. The dialog
    // caps the field too; this stays because the message is readable and the
    // 422 body is not.
    if (title.length > 255) {
      const message = "제목은 255자 이내로 입력해주세요.";
      setError(message);
      return { ok: false, message };
    }

    setIsUpdating(true);
    try {
      // Upload first, PATCH second. Reversed, a failed PUT would leave the row
      // pointing at an object that was never written — a broken image on the
      // page. This way the score keeps the file it already had.
      const fileUri = file
        ? await uploadReplacementFile(API_PATHS.teamScoreFile(teamId, scoreId), file)
        : null;
      const response = await apiFetch(API_PATHS.teamScore(teamId, scoreId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(fileUri ? { title, file_uri: fileUri } : { title }),
      });
      if (!response.ok) {
        // D8's title-collision 409 carries a Korean detail (rename_song's
        // message); the generic message here used to swallow it. Same array-vs
        // -string reason as uploadSong — the guard above only covers
        // `title`, so a 422 can still arrive from another field.
        const apiError = await readApiError(response, "악보 수정에 실패했습니다.", []);
        throw new Error(alertMessageOf(apiError));
      }
      await fetchScores();
      return { ok: true };
    } catch (err) {
      // Returned as well as pushed to `error`, because the page's alert renders
      // behind the dialog's own fixed backdrop — the caller has to show this
      // itself or the user sees the button stop spinning and nothing else.
      const message = messageOfThrown(err);
      setError(message);
      return { ok: false, message };
    } finally {
      setIsUpdating(false);
    }
  };

  // Edits the library song itself. Weeks hold their own copies, so scores are
  // not re-read: only the library list changes.
  const updateSong = async ({ songId, title, file = null, currentTitle }) => {
    if (!isAuthenticated()) {
      setError("로그인이 필요합니다.");
      return { ok: false };
    }
    if (title.length > 255) {
      const message = "제목은 255자 이내로 입력해주세요.";
      setError(message);
      return { ok: false, message };
    }

    // An unchanged title is left out of the body, not just harmless: the
    // server rejects a body with neither field (422).
    const titleChanged = currentTitle === undefined || title !== currentTitle;

    setIsUpdating(true);
    try {
      // Upload first so a failed PUT never leaves the song pointing at a
      // missing object.
      const fileUri = file
        ? await uploadReplacementFile(API_PATHS.teamSongFile(teamId, songId), file)
        : null;
      const body = {
        ...(titleChanged ? { title } : {}),
        ...(fileUri ? { file_uri: fileUri } : {}),
      };
      if (Object.keys(body).length === 0) {
        return { ok: true };
      }
      const response = await apiFetch(API_PATHS.teamSong(teamId, songId), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const apiError = await readApiError(response, "곡 수정에 실패했습니다.", []);
        throw new Error(alertMessageOf(apiError));
      }
      await fetchLibrary();
      return { ok: true };
    } catch (err) {
      const message = messageOfThrown(err);
      setError(message);
      return { ok: false, message };
    } finally {
      setIsUpdating(false);
    }
  };

  // Hard-deletes the library song. Weeks keep their copies but their song_id
  // turns null, so scores are re-read along with the library.
  const deleteSong = async ({ songId, title }) => {
    if (!isAuthenticated()) {
      setError("로그인이 필요합니다.");
      return { ok: false };
    }
    const confirmed = window.confirm(
      `「${title}」을 보관함에서 삭제할까요? 이미 배치된 날짜에는 그대로 남습니다.`
    );
    if (!confirmed) return { ok: false, cancelled: true };
    try {
      const response = await apiFetch(API_PATHS.teamSong(teamId, songId), { method: "DELETE" });
      if (!response.ok) {
        const apiError = await readApiError(response, "곡 삭제에 실패했습니다.", []);
        throw new Error(alertMessageOf(apiError));
      }
      await Promise.all([fetchLibrary(), fetchScores({ keepError: true })]);
      return { ok: true };
    } catch (err) {
      const message = messageOfThrown(err);
      setError(message);
      return { ok: false, message };
    }
  };

  const deleteScore = async (scoreId) => {
    const confirmed = window.confirm("정말 삭제할까요?");
    if (!confirmed) return;
    try {
      const response = await apiFetch(API_PATHS.teamScore(teamId, scoreId), {
        method: "DELETE",
      });
      if (!response.ok) {
        throw new Error("악보 삭제에 실패했습니다.");
      }
      await fetchScores();
    } catch (err) {
      setError(messageOfThrown(err));
    }
  };

  const placeSongOnWeek = async ({ songId, weekOf }) => {
    if (!isAuthenticated()) {
      setError("로그인이 필요합니다.");
      return { ok: false };
    }
    setIsPlacingSong(true);
    try {
      const response = await apiFetch(API_PATHS.teamSongUsages(teamId, songId), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ week_of: weekOf }),
      });
      if (!response.ok) {
        // The week-clash 409 carries a detail the leader can act on (pick
        // another week); the generic text hid it. Same reader as the upload.
        const apiError = await readApiError(
          response,
          "보관함 악보를 날짜에 반영하지 못했습니다.",
          []
        );
        throw new Error(alertMessageOf(apiError));
      }
      await Promise.all([fetchScores({ keepError: true }), fetchLibrary()]);
      return { ok: true };
    } catch (err) {
      const message = messageOfThrown(err);
      setError(message);
      return { ok: false, message };
    } finally {
      setIsPlacingSong(false);
    }
  };

  // `saved` and `ok` are different questions. fetchScores swallows its own
  // failure, so "the PATCH went through but the re-read did not" is a state
  // the caller has to be told about: the server holds the new order while
  // `scores` still holds the old one.
  const reorderWeek = async ({ weekOf, scoreIds }) => {
    if (!isAuthenticated()) {
      setError("로그인이 필요합니다.");
      return { ok: false, saved: false };
    }
    setIsReordering(true);
    try {
      let message;
      try {
        const response = await apiFetch(API_PATHS.teamWeekContiOrder(teamId, weekOf), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: toStageOrderPayload(scoreIds) }),
        });
        if (response.ok) {
          const refreshed = await fetchScores();
          if (refreshed) return { ok: true, saved: true };
          const staleMessage = "순서는 저장했지만 목록을 다시 불러오지 못했습니다.";
          setError(staleMessage);
          return { ok: false, saved: true, message: staleMessage };
        }
        message = alertMessageOf(await readApiError(response, "순서를 저장하지 못했습니다.", []));
      } catch {
        message = "순서를 저장하지 못했습니다.";
      }
      // Re-read first, report second: a successful fetchScores clears
      // `error`, which would erase the message set before it.
      await fetchScores();
      setError(message);
      return { ok: false, saved: false, message };
    } finally {
      setIsReordering(false);
    }
  };

  const clearError = () => setError("");

  return {
    scores,
    totalSongs,
    librarySongs,
    libraryStatus,
    error,
    clearError,
    isUploading,
    isUpdating,
    isPlacingSong,
    isReordering,
    reorderWeek,
    uploadSong,
    updateScore,
    updateSong,
    deleteSong,
    deleteScore,
    placeSongOnWeek,
  };
}
