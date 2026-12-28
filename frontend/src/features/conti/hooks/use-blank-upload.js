import { useState } from "react";

import { apiFetch } from "../../../api/client";
import { API_PATHS } from "../../../api/paths";
import { alertMessageOf, readApiError, UPLOAD_ERROR_MESSAGE } from "../../../lib/api-error";
import { blankUploadTarget } from "../../../lib/blank-score";
import { uploadSizeError } from "../../../lib/upload-size";
import { uploadTypeError } from "../../../lib/upload-type";

async function failFrom(response, fallback) {
  const apiError = await readApiError(response, fallback, []);
  return { ok: false, message: alertMessageOf(apiError) };
}

/**
 * Fills a blank slot from the conti screen: sign, PUT to S3, then PATCH the
 * owner. The PATCH comes last so a failed PUT never leaves a row pointing at an
 * object that was never written.
 */
export function useBlankUpload(teamId) {
  // A list: a second slot can start uploading before the first one is done.
  const [uploadingIds, setUploadingIds] = useState([]);

  const upload = async (item, file) => {
    const target = blankUploadTarget(item);
    if (target === null) return { ok: false, message: "악보를 올릴 수 없는 칸입니다." };
    const fileError = uploadTypeError(file) ?? uploadSizeError(file.size);
    if (fileError) return { ok: false, message: fileError };

    const [signPath, patchPath] =
      target.kind === "song"
        ? [API_PATHS.teamSongFile(teamId, target.songId), API_PATHS.teamSong(teamId, target.songId)]
        : [
            API_PATHS.teamScoreFile(teamId, target.scoreId),
            API_PATHS.teamScore(teamId, target.scoreId),
          ];

    setUploadingIds((ids) => [...ids, item.score_id]);
    try {
      const issued = await apiFetch(signPath, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, content_type: file.type, size: file.size }),
      });
      if (!issued.ok) return await failFrom(issued, "업로드 주소를 받지 못했습니다.");
      const { upload_url: uploadUrl, s3_key: s3Key } = await issued.json();

      const uploaded = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type || "application/octet-stream" },
        body: file,
      });
      if (!uploaded.ok) return { ok: false, message: UPLOAD_ERROR_MESSAGE };

      const patched = await apiFetch(patchPath, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_uri: s3Key }),
      });
      if (!patched.ok) return await failFrom(patched, "악보를 올리지 못했습니다.");
      return { ok: true };
    } catch {
      return { ok: false, message: "네트워크 연결을 확인한 뒤 다시 시도해 주세요." };
    } finally {
      setUploadingIds((ids) => ids.filter((id) => id !== item.score_id));
    }
  };

  return { upload, uploadingId: uploadingIds.at(-1) ?? null, uploadingIds };
}
