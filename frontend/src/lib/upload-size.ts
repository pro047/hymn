// Same value as backend utils/s3.py MAX_OBJECT_BYTES. The server refuses
// anything over it too; checking here only saves the round trip and the wait.
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
export const UPLOAD_TOO_LARGE_MESSAGE = "파일은 20MB 이하만 올릴 수 있습니다.";
export const UPLOAD_EMPTY_MESSAGE = "빈 파일은 올릴 수 없습니다.";

/** null when the size may be sent; otherwise the message to show the user. */
export function uploadSizeError(size: number): string | null {
  // NaN and Infinity land here too: a size that is not a real byte count would
  // be signed into the upload URL and could never match what is sent.
  if (!Number.isFinite(size) || size <= 0) return UPLOAD_EMPTY_MESSAGE;
  if (size > MAX_UPLOAD_BYTES) return UPLOAD_TOO_LARGE_MESSAGE;
  return null;
}
