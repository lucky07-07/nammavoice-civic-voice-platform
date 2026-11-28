"""Bodhan AI speech services.

Speech to text uses the ``indic-transcribe`` family, text to speech uses
``indic-speak``.  Both are reached over the OpenAI-compatible audio routes that
Bodhan exposes at ``https://api.bodhan.ai/v1``:

* ``POST /audio/transcriptions``  (multipart: ``file``, ``model``, ``language``)
* ``POST /audio/speech``          (JSON: ``model``, ``input``, ``voice``)

Two rules shape this module:

1. If a key is missing or the provider fails, raise ``SpeechUnavailable``.  The
   caller surfaces that honestly and the UI falls back to the browser Web
   Speech API or typed text.  Nothing is ever fabricated.
2. Key material never reaches a log line or an error message.
"""

from __future__ import annotations

import base64
import json
import re
from dataclasses import dataclass

import httpx

from ..config import settings

# Language hints Bodhan accepts for the Indic models.
LANGUAGE_NAMES = {"kn": "kannada", "te": "telugu", "hi": "hindi", "en": "english"}

# Devanagari, Kannada and Telugu blocks.
_INDIC_SCRIPT = re.compile(r"[ऀ-ॿಀ-೿ఀ-౿]")
_LATIN_WORD = re.compile(r"[A-Za-z]{2,}")

_SCRIPT_RANGES = {
    "kn": re.compile(r"[ಀ-೿]"),
    "te": re.compile(r"[ఀ-౿]"),
    "hi": re.compile(r"[ऀ-ॿ]"),
}

TIMEOUT = httpx.Timeout(connect=10.0, read=120.0, write=60.0, pool=10.0)


class SpeechUnavailable(RuntimeError):
    """Raised when STT or TTS cannot be performed. Carries no key material."""


@dataclass(slots=True)
class Transcription:
    transcript: str
    language: str
    is_code_mixed: bool
    model: str
    duration_seconds: float | None = None


def detect_language(textual: str, fallback: str = "en") -> str:
    """Pick a language code from the script actually present in the text."""
    counts = {code: len(pattern.findall(textual)) for code, pattern in _SCRIPT_RANGES.items()}
    best = max(counts, key=lambda code: counts[code])
    if counts[best] > 0:
        return best
    if _LATIN_WORD.search(textual):
        return fallback if fallback in LANGUAGE_NAMES else "en"
    return fallback


def is_code_mixed(textual: str) -> bool:
    """True when an Indic script and Latin words appear in the same utterance."""
    return bool(_INDIC_SCRIPT.search(textual)) and bool(_LATIN_WORD.search(textual))


def _extract_transcript(payload: object) -> str:
    """Read the transcript out of whichever response shape came back."""
    if isinstance(payload, str):
        return payload.strip()
    if isinstance(payload, dict):
        for key in ("text", "transcript", "transcription", "output_text", "result"):
            value = payload.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
            if isinstance(value, dict):
                nested = _extract_transcript(value)
                if nested:
                    return nested
        for key in ("segments", "results", "data", "choices"):
            value = payload.get(key)
            if isinstance(value, list):
                parts = [_extract_transcript(item) for item in value]
                joined = " ".join(part for part in parts if part).strip()
                if joined:
                    return joined
    if isinstance(payload, list):
        parts = [_extract_transcript(item) for item in payload]
        return " ".join(part for part in parts if part).strip()
    return ""


def _extract_audio(payload: object) -> tuple[str, str] | None:
    """Return ``(base64_audio, content_type)`` from a JSON TTS response."""
    if isinstance(payload, dict):
        for key in ("audio_base64", "audio", "audio_content", "data", "b64_audio"):
            value = payload.get(key)
            if isinstance(value, str) and len(value) > 32:
                content_type = str(payload.get("content_type") or "audio/mpeg")
                return value, content_type
            if isinstance(value, (dict, list)):
                nested = _extract_audio(value)
                if nested:
                    return nested
    if isinstance(payload, list):
        for item in payload:
            nested = _extract_audio(item)
            if nested:
                return nested
    return None


async def transcribe(
    audio_bytes: bytes,
    *,
    filename: str = "speech.webm",
    content_type: str = "audio/webm",
    language_hint: str | None = None,
) -> Transcription:
    """Send audio to Bodhan indic-transcribe and return the transcript."""
    if not settings.stt_enabled:
        raise SpeechUnavailable(
            "Speech to text is not configured. Set BODHAN_STT_API_KEY or BODHAN_API_KEY."
        )
    if not audio_bytes:
        raise SpeechUnavailable("No audio was received.")

    # Only ``model``, ``file`` and ``language`` are accepted by the Bodhan
    # transcription route; it rejects extras such as ``prompt`` with HTTP 422.
    data: dict[str, str] = {"model": settings.bodhan_stt_model}
    if language_hint and language_hint in LANGUAGE_NAMES:
        # Code-mixed speech is common, so the hint stays a hint: the model
        # transcribes verbatim rather than translating into one language.
        data["language"] = language_hint

    url = f"{settings.bodhan_base_url.rstrip('/')}/audio/transcriptions"
    headers = {"Authorization": f"Bearer {settings.stt_key}"}

    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            response = await client.post(
                url,
                headers=headers,
                data=data,
                files={"file": (filename, audio_bytes, content_type)},
            )
    except httpx.HTTPError as exc:
        raise SpeechUnavailable(f"Could not reach the speech service: {type(exc).__name__}") from exc

    if response.status_code >= 400:
        raise SpeechUnavailable(
            f"Speech to text failed with HTTP {response.status_code}: "
            f"{_safe_error(response.text)}"
        )

    try:
        payload = response.json()
    except json.JSONDecodeError:
        payload = response.text

    transcript = _extract_transcript(payload)
    if not transcript:
        raise SpeechUnavailable("The speech service returned no transcript.")

    duration = None
    if isinstance(payload, dict):
        for key in ("duration", "duration_seconds", "audio_duration"):
            value = payload.get(key)
            if isinstance(value, (int, float)):
                duration = float(value)
                break

    return Transcription(
        transcript=transcript,
        language=detect_language(transcript, fallback=language_hint or "en"),
        is_code_mixed=is_code_mixed(transcript),
        model=settings.bodhan_stt_model,
        duration_seconds=duration,
    )


async def synthesize(
    textual: str, *, language: str = "en", voice: str | None = None
) -> tuple[str, str]:
    """Send text to Bodhan indic-speak.  Returns ``(base64_audio, mime)``."""
    if not settings.tts_enabled:
        if settings.tts_key:
            # A key exists but the operator turned TTS off, which is what you do
            # when the key is scoped to indic-transcribe only.
            raise SpeechUnavailable(
                "Text to speech is turned off for this deployment "
                "(BODHAN_TTS_ENABLED=false), usually because the Bodhan key is "
                "not allowed to reach indic-speak. Replies are spoken by the "
                "browser voice instead."
            )
        raise SpeechUnavailable(
            "Text to speech is not configured. Set BODHAN_TTS_API_KEY or BODHAN_API_KEY."
        )

    url = f"{settings.bodhan_base_url.rstrip('/')}/audio/speech"
    headers = {"Authorization": f"Bearer {settings.tts_key}"}
    body: dict[str, object] = {
        "model": settings.bodhan_tts_model,
        "input": textual,
        "language": language,
    }
    if voice:
        body["voice"] = voice

    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            response = await client.post(url, headers=headers, json=body)
    except httpx.HTTPError as exc:
        raise SpeechUnavailable(f"Could not reach the speech service: {type(exc).__name__}") from exc

    if response.status_code >= 400:
        raise SpeechUnavailable(
            f"Text to speech failed with HTTP {response.status_code}: {_safe_error(response.text)}"
        )

    media_type = response.headers.get("content-type", "")
    if media_type.startswith("audio/"):
        return base64.b64encode(response.content).decode("ascii"), media_type

    try:
        payload = response.json()
    except json.JSONDecodeError as exc:
        raise SpeechUnavailable("The speech service returned an unreadable response.") from exc

    extracted = _extract_audio(payload)
    if not extracted:
        raise SpeechUnavailable("The speech service returned no audio.")
    return extracted


def _safe_error(body: str, limit: int = 300) -> str:
    """Trim a provider error body and strip anything key-shaped."""
    cleaned = re.sub(r"(sk-|key-)[A-Za-z0-9_\-]{8,}", "<redacted>", body or "")
    cleaned = " ".join(cleaned.split())
    return cleaned[:limit]
