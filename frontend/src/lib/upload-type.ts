// Same rule as backend utils/files.py: what the server can turn into a PDF page.
// The server refuses the rest too; checking here only saves the round trip.
const EXTENSIONS = ["jpg", "jpeg", "jfif", "png", "gif", "webp"];
const MIME_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
// Unregistered names some clients use for a JPEG.
const MIME_ALIASES = ["image/jpg", "image/pjpeg"];
// What a browser sends when it does not know the type.
const UNKNOWN_TYPES = ["", "application/octet-stream"];

export const UPLOAD_TYPE_MESSAGE = "JPG, PNG, GIF, WebP만 올릴 수 있습니다.";

/** For a file input's `accept`. */
export const UPLOAD_ACCEPT = [...MIME_TYPES, ...EXTENSIONS.map((ext) => `.${ext}`)].join(",");

function extensionOf(filename: string): string {
  const name = filename.trim();
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** null when the file's type may be sent; otherwise the message to show the user. */
export function uploadTypeError(file: { name: string; type: string }): string | null {
  const ext = extensionOf(file.name);
  const mime = file.type.split(";")[0].trim().toLowerCase();
  if (ext && !EXTENSIONS.includes(ext)) return UPLOAD_TYPE_MESSAGE;
  if (UNKNOWN_TYPES.includes(mime)) return ext ? null : UPLOAD_TYPE_MESSAGE;
  return [...MIME_TYPES, ...MIME_ALIASES].includes(mime) ? null : UPLOAD_TYPE_MESSAGE;
}
