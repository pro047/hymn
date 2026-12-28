UPLOAD_TYPE_MESSAGE = "JPG, PNG, GIF, WebP만 올릴 수 있습니다."

# The one server-side list of what may be uploaded: what conti_pdf can turn into
# a page. The first extension names the key when the filename has none.
# image/jpg and image/pjpeg are not registered types, but some clients send them.
_EXTENSIONS_BY_TYPE = {
    "image/jpeg": ("jpg", "jpeg", "jfif"),
    "image/jpg": ("jpg",),
    "image/pjpeg": ("jpg",),
    "image/png": ("png",),
    "image/gif": ("gif",),
    "image/webp": ("webp",),
}
_EXTENSIONS = {ext for extensions in _EXTENSIONS_BY_TYPE.values() for ext in extensions}
# What a client sends when it does not know the type.
_UNKNOWN_TYPES = ("", "application/octet-stream")


def _extension_of(filename: str) -> str:
    stem, _, ext = filename.strip().rpartition(".")
    return ext.lower() if stem else ""


def extension_from_input(filename: str | None, content_type: str | None) -> str:
    """The extension to store an upload under, or ValueError for a type we refuse.

    The filename decides when it has an extension; a content type that names
    something else still refuses it.
    """
    ext = _extension_of(filename or "")
    mime = (content_type or "").split(";")[0].strip().lower()
    if ext and ext not in _EXTENSIONS:
        raise ValueError(UPLOAD_TYPE_MESSAGE)
    if mime in _UNKNOWN_TYPES:
        if not ext:
            raise ValueError(UPLOAD_TYPE_MESSAGE)
        return ext
    if mime not in _EXTENSIONS_BY_TYPE:
        raise ValueError(UPLOAD_TYPE_MESSAGE)
    return ext or _EXTENSIONS_BY_TYPE[mime][0]
