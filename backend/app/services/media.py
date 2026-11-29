"""Storage for the photos and videos citizens attach to a ticket.

Two jobs:

1. Keep the bytes somewhere sane. On a normal machine that is
   ``backend/media``; on a serverless runtime, where the bundle is read-only,
   it is the platform temp directory, which is per-instance and short lived.
   ``MEDIA_ROOT`` overrides both.

2. Read the GPS tags out of a JPEG, if there are any. That is done here with
   a small EXIF reader rather than an image library: the app needs six numbers
   out of a header, not a decoder, and a dependency that large would have to
   be installed into every serverless invocation.

Anything found in a file is recorded as coming from the file. A photo can be
taken from across the road, or days later, or carry no tags at all, so an EXIF
fix is offered to the citizen as a suggestion and never written to the ticket
behind their back.
"""

from __future__ import annotations

import logging
import os
import struct
import tempfile
import uuid
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

from ..config import BACKEND_DIR, settings

logger = logging.getLogger("nammavoice.media")

# Deliberately narrow: formats a phone camera actually produces, and that a
# browser can play back without a plugin.
IMAGE_TYPES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/heic": ".heic",
}
VIDEO_TYPES = {
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
}

MAX_IMAGE_BYTES = 12 * 1024 * 1024  # 12 MB
MAX_VIDEO_BYTES = 40 * 1024 * 1024  # 40 MB


class MediaRejected(ValueError):
    """The upload cannot be accepted, with a reason fit to show a citizen."""


@dataclass(slots=True)
class StoredMedia:
    stored_name: str
    kind: str
    content_type: str
    byte_size: int
    storage: str = "local"
    remote_pathname: str | None = None
    exif_latitude: float | None = None
    exif_longitude: float | None = None
    captured_at: datetime | None = None


# ----------------------------------------------------------------------
# Where the bytes go
# ----------------------------------------------------------------------
# Vercel Blob when a token is configured, a local directory otherwise. The
# token is the only switch: nothing else in the app knows the difference.
BLOB_PREFIX = "nammavoice/attachments"


def blob_enabled() -> bool:
    return bool(
        os.environ.get("BLOB_READ_WRITE_TOKEN") or os.environ.get("VERCEL_BLOB_READ_WRITE_TOKEN")
    )


def storage_backend() -> str:
    return "blob" if blob_enabled() else "local"


def media_root() -> Path:
    """Where the bytes live. Created on first use."""
    configured = os.environ.get("MEDIA_ROOT", "").strip()
    if configured:
        root = Path(configured)
    elif settings.read_only_filesystem:
        root = Path(tempfile.gettempdir()) / "nammavoice-media"
    else:
        root = BACKEND_DIR / "media"
    root.mkdir(parents=True, exist_ok=True)
    return root


def classify(content_type: str) -> tuple[str, str]:
    """Return ``(kind, extension)`` for an accepted type, or raise."""
    normalised = (content_type or "").split(";")[0].strip().lower()
    if normalised in IMAGE_TYPES:
        return "image", IMAGE_TYPES[normalised]
    if normalised in VIDEO_TYPES:
        return "video", VIDEO_TYPES[normalised]
    raise MediaRejected(
        f"{normalised or 'that file type'} is not accepted. "
        "Send a JPEG, PNG, WebP or HEIC photo, or an MP4, MOV or WebM video."
    )


def store(data: bytes, *, content_type: str) -> StoredMedia:
    """Validate and write an upload, reading EXIF GPS when it is a JPEG."""
    if not data:
        raise MediaRejected("The file was empty.")

    kind, extension = classify(content_type)
    limit = MAX_IMAGE_BYTES if kind == "image" else MAX_VIDEO_BYTES
    if len(data) > limit:
        raise MediaRejected(
            f"That {kind} is {len(data) // (1024 * 1024)} MB. "
            f"The limit is {limit // (1024 * 1024)} MB."
        )

    latitude = longitude = None
    captured_at = None
    if content_type.lower().startswith("image/jpeg"):
        latitude, longitude, captured_at = read_jpeg_exif(data)

    stored_name = f"{uuid.uuid4().hex}{extension}"
    normalised_type = content_type.split(";")[0].strip().lower()
    storage = "local"
    remote_pathname: str | None = None

    if blob_enabled():
        try:
            from vercel import blob  # imported lazily: optional dependency

            # Private, not public. These are photographs a citizen took of
            # their street, so they are read back through this service rather
            # than left on a URL anyone who guesses it can fetch.
            result = blob.put_blob(
                f"{BLOB_PREFIX}/{stored_name}",
                data,
                access="private",
                content_type=normalised_type,
            )
            remote_pathname = getattr(result, "pathname", f"{BLOB_PREFIX}/{stored_name}")
            storage = "blob"
        except Exception as exc:
            # A storage outage must not lose the citizen their photograph, so
            # fall back to the local directory and record where it went.
            logger.warning("Blob upload failed, storing locally instead: %s", type(exc).__name__)

    if storage == "local":
        (media_root() / stored_name).write_bytes(data)

    return StoredMedia(
        stored_name=stored_name,
        kind=kind,
        content_type=normalised_type,
        byte_size=len(data),
        storage=storage,
        remote_pathname=remote_pathname,
        exif_latitude=latitude,
        exif_longitude=longitude,
        captured_at=captured_at,
    )


def read(*, storage: str, stored_name: str, remote_pathname: str | None) -> bytes | None:
    """Fetch the bytes back, from wherever they were put.

    Returns None when the file is simply not there any more, which is the
    normal case for local storage on a serverless instance that has recycled.
    """
    if storage == "blob" and remote_pathname:
        from vercel import blob

        result = blob.get_blob(remote_pathname, access="private")
        for attribute in ("body", "data", "content", "bytes"):
            payload = getattr(result, attribute, None)
            if isinstance(payload, (bytes, bytearray)):
                return bytes(payload)
        if hasattr(result, "read"):
            return bytes(result.read())
        raise MediaRejected("The storage service returned an unreadable response.")

    path = path_for(stored_name)
    return path.read_bytes() if path.exists() else None


def path_for(stored_name: str) -> Path:
    """Resolve a stored name to a path, refusing anything that escapes."""
    root = media_root().resolve()
    candidate = (root / stored_name).resolve()
    if candidate.parent != root:
        raise MediaRejected("Invalid media reference.")
    return candidate


def delete(*, storage: str, stored_name: str, remote_pathname: str | None) -> None:
    if storage == "blob" and remote_pathname:
        try:
            from vercel import blob

            blob.delete_blob(remote_pathname)
        except Exception as exc:  # pragma: no cover - best effort cleanup
            logger.warning("Blob delete failed: %s", type(exc).__name__)
        return
    try:
        path_for(stored_name).unlink(missing_ok=True)
    except MediaRejected:
        pass


# ----------------------------------------------------------------------
# A very small EXIF reader
# ----------------------------------------------------------------------
# Tag numbers used below, from the EXIF specification.
_GPS_IFD = 0x8825
_EXIF_IFD = 0x8769
_GPS_LAT_REF, _GPS_LAT = 0x0001, 0x0002
_GPS_LON_REF, _GPS_LON = 0x0003, 0x0004
_DATETIME_ORIGINAL = 0x9003

# EXIF type sizes, indexed by the type code stored in each entry.
_TYPE_SIZES = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8}


def read_jpeg_exif(data: bytes) -> tuple[float | None, float | None, datetime | None]:
    """Pull GPS coordinates and capture time out of a JPEG.

    Returns ``(latitude, longitude, captured_at)``, any of which may be None.
    Malformed files return Nones rather than raising: a photo that cannot be
    parsed is still a perfectly good photo of a pothole.
    """
    try:
        payload = _find_exif_segment(data)
        if payload is None:
            return None, None, None

        byte_order = payload[0:2]
        if byte_order == b"II":
            endian = "<"
        elif byte_order == b"MM":
            endian = ">"
        else:
            return None, None, None

        (first_ifd,) = struct.unpack_from(f"{endian}I", payload, 4)
        entries = _read_ifd(payload, first_ifd, endian)

        captured_at = None
        exif_offset = entries.get(_EXIF_IFD)
        if isinstance(exif_offset, int):
            exif_entries = _read_ifd(payload, exif_offset, endian)
            raw = exif_entries.get(_DATETIME_ORIGINAL)
            if isinstance(raw, str):
                captured_at = _parse_exif_datetime(raw)

        gps_offset = entries.get(_GPS_IFD)
        if not isinstance(gps_offset, int):
            return None, None, captured_at

        gps = _read_ifd(payload, gps_offset, endian)
        latitude = _to_degrees(gps.get(_GPS_LAT), gps.get(_GPS_LAT_REF), ("N", "S"))
        longitude = _to_degrees(gps.get(_GPS_LON), gps.get(_GPS_LON_REF), ("E", "W"))
        if latitude is None or longitude is None:
            return None, None, captured_at
        if not (-90 <= latitude <= 90) or not (-180 <= longitude <= 180):
            return None, None, captured_at
        return latitude, longitude, captured_at
    except Exception:
        # Never let a malformed header break an upload.
        return None, None, None


def _find_exif_segment(data: bytes) -> bytes | None:
    """Return the TIFF payload of the APP1/Exif segment, if present."""
    if not data.startswith(b"\xff\xd8"):
        return None
    index = 2
    while index + 4 <= len(data):
        if data[index] != 0xFF:
            return None
        marker = data[index + 1]
        if marker in (0xD8, 0xD9) or 0xD0 <= marker <= 0xD7:
            index += 2
            continue
        (length,) = struct.unpack_from(">H", data, index + 2)
        start, end = index + 4, index + 2 + length
        if marker == 0xE1 and data[start : start + 6] == b"Exif\x00\x00":
            return data[start + 6 : end]
        if marker == 0xDA:  # start of scan: no headers past here
            return None
        index = end
    return None


def _read_ifd(payload: bytes, offset: int, endian: str) -> dict[int, object]:
    """Read one image file directory into {tag: value}."""
    values: dict[int, object] = {}
    if offset <= 0 or offset + 2 > len(payload):
        return values
    (count,) = struct.unpack_from(f"{endian}H", payload, offset)
    for i in range(count):
        entry = offset + 2 + i * 12
        if entry + 12 > len(payload):
            break
        tag, type_code, components = struct.unpack_from(f"{endian}HHI", payload, entry)
        size = _TYPE_SIZES.get(type_code)
        if not size:
            continue
        total = size * components
        if total <= 4:
            data_offset = entry + 8
        else:
            (data_offset,) = struct.unpack_from(f"{endian}I", payload, entry + 8)
        if data_offset + total > len(payload):
            continue
        values[tag] = _read_value(payload, data_offset, type_code, components, endian)
    return values


def _read_value(payload: bytes, offset: int, type_code: int, components: int, endian: str):
    if type_code == 2:  # ASCII
        raw = payload[offset : offset + components]
        return raw.split(b"\x00", 1)[0].decode("ascii", "replace")
    if type_code == 5:  # unsigned rational
        out = []
        for i in range(components):
            numerator, denominator = struct.unpack_from(f"{endian}II", payload, offset + i * 8)
            out.append(numerator / denominator if denominator else 0.0)
        return out
    if type_code == 3:  # short
        return struct.unpack_from(f"{endian}{components}H", payload, offset)[0]
    if type_code == 4:  # long
        return struct.unpack_from(f"{endian}{components}I", payload, offset)[0]
    return None


def _to_degrees(parts: object, reference: object, positives: tuple[str, str]) -> float | None:
    """Convert EXIF degrees/minutes/seconds plus a hemisphere into a float."""
    if not isinstance(parts, list) or len(parts) < 3:
        return None
    degrees, minutes, seconds = parts[0], parts[1], parts[2]
    value = degrees + minutes / 60 + seconds / 3600
    if isinstance(reference, str) and reference.upper().startswith(positives[1]):
        value = -value
    return round(value, 6)


def _parse_exif_datetime(raw: str) -> datetime | None:
    try:
        return datetime.strptime(raw.strip(), "%Y:%m:%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None
