"""Voice endpoints: transcribe, converse, speak.

The citizen flow is three calls:

1. ``POST /voice/transcribe`` -- audio in, transcript out (Bodhan indic-transcribe).
2. ``POST /voice/chat``       -- transcript in; a draft, a reply, a thinking
   trace and, when enough is known, a real ticket out.
3. ``POST /voice/respond``    -- reply text in, spoken audio out (indic-speak).

Step 1 and step 3 degrade honestly: if a Bodhan key is missing or the provider
fails, the endpoint returns 503 with the reason and the browser falls back to
the Web Speech API.  Step 2 always works, because the agent has a
deterministic classifier behind it.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from sqlalchemy.orm import Session

from ..agent import fallback_reply, run_agent
from ..config import settings
from ..database import get_db
from ..mcp_server import create_civic_complaint
from ..models import Complaint
from ..schemas import (
    DraftComplaint,
    DuplicateMatch,
    Language,
    LocationSource,
    ThinkingStep,
    TranscriptionResult,
    TTSRequest,
    TTSResponse,
    VoiceChatRequest,
    VoiceChatResponse,
)
from ..services import clustering
from ..services.bodhan_speech import SpeechUnavailable, synthesize, transcribe

router = APIRouter(prefix="/voice", tags=["voice"])

MAX_AUDIO_BYTES = 25 * 1024 * 1024  # Upload guard. Bodhan enforces a separate 30-second duration limit.


@router.post("/transcribe", response_model=TranscriptionResult)
async def transcribe_audio(
    file: Annotated[UploadFile, File(description="Recorded speech: WAV, FLAC, OGG or MP3. Bodhan accepts up to 30 seconds.")],
    language: Annotated[Language | None, Form()] = None,
) -> TranscriptionResult:
    """Transcribe a recording with Bodhan indic-transcribe."""
    audio_bytes = await file.read()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="The uploaded audio file is empty.")
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Audio is larger than the {MAX_AUDIO_BYTES // (1024 * 1024)} MB limit.",
        )

    try:
        result = await transcribe(
            audio_bytes,
            filename=file.filename or "speech.webm",
            content_type=file.content_type or "audio/webm",
            language_hint=language.value if language else None,
        )
    except SpeechUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    return TranscriptionResult(
        transcript=result.transcript,
        language=Language(result.language),
        is_code_mixed=result.is_code_mixed,
        duration_seconds=result.duration_seconds,
        model=result.model,
        provider="bodhan-indic-transcribe",
    )


@router.post("/chat", response_model=VoiceChatResponse)
async def voice_chat(
    payload: VoiceChatRequest, db: Annotated[Session, Depends(get_db)]
) -> VoiceChatResponse:
    """Turn an utterance into a draft and, when possible, a ticket.

    A ticket is created only when a category and a described place are both
    present.  Otherwise the reply asks one short question: nothing is filled in
    on the citizen behalf.
    """
    has_coordinates = payload.latitude is not None and payload.longitude is not None

    result = await run_agent(
        transcript=payload.transcript,
        language_hint=payload.language.value if payload.language else None,
        has_coordinates=has_coordinates,
        latitude=payload.latitude,
        longitude=payload.longitude,
    )

    draft = DraftComplaint.model_validate(result.draft)
    thinking = [ThinkingStep.model_validate(step) for step in result.thinking]

    # Duplicates are reported whenever coordinates exist and a category is known,
    # whether or not a ticket gets created.
    duplicates: list[DuplicateMatch] = []
    if has_coordinates and draft.category is not None:
        nearby = clustering.find_nearby(
            db,
            category=draft.category.value,
            latitude=float(payload.latitude),
            longitude=float(payload.longitude),
        )
        duplicates = [
            DuplicateMatch(
                complaint_id=match.id,
                ticket_id=match.ticket_id,
                distance_meters=round(distance, 1),
                status=match.status,
                created_at=match.created_at,
                summary_en=match.summary_en,
            )
            for match, distance in nearby
        ]

    complaint_row: Complaint | None = None
    cluster_id: str | None = None

    ready = draft.category is not None and not draft.missing_fields
    if ready and payload.auto_create:
        created = create_civic_complaint(
            category=draft.category.value,
            summary_en=draft.summary_en or payload.transcript[:400],
            raw_transcript=payload.transcript,
            language=draft.language.value,
            severity=draft.severity.value,
            location_text=draft.location_text,
            latitude=payload.latitude,
            longitude=payload.longitude,
            location_source=payload.location_source.value,
            contact_phone=payload.contact_phone,
            is_code_mixed=draft.is_code_mixed,
            agent_model=result.agent_model,
            agent_thinking=[step.model_dump(mode="json") for step in thinking],
        )
        if "error" in created:
            raise HTTPException(status_code=422, detail=created["error"])
        db.expire_all()
        complaint_row = db.get(Complaint, created["complaint_id"])
        cluster_id = created.get("duplicate_cluster_id")

    # The model writes the reply when it is available; otherwise the localised
    # template does, so the citizen always hears something true.
    reply_text = result.reply_text.strip()
    needs_more_info = result.needs_more_info
    if not reply_text:
        reply_text, needs_more_info = fallback_reply(
            transcript=payload.transcript,
            language=draft.language.value,
            category=draft.category.value if draft.category else None,
            place=draft.location_text,
            ticket_id=complaint_row.ticket_id if complaint_row else None,
        )

    return VoiceChatResponse(
        reply_text=reply_text,
        reply_language=draft.language,
        draft=draft,
        thinking=thinking,
        complaint=complaint_row,
        duplicate_cluster_id=cluster_id,
        duplicates=duplicates,
        needs_more_info=needs_more_info,
        agent_model=result.agent_model,
        agent_available=result.agent_available,
        notice=result.notice,
    )


@router.post("/respond", response_model=TTSResponse)
async def speak(payload: TTSRequest) -> TTSResponse:
    """Speak a reply with Bodhan indic-speak."""
    try:
        audio_base64, content_type = await synthesize(
            payload.text, language=payload.language.value, voice=payload.voice
        )
    except SpeechUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc

    return TTSResponse(
        audio_base64=audio_base64,
        content_type=content_type,
        model=settings.bodhan_tts_model,
        language=payload.language,
    )


@router.get("/capabilities")
def capabilities() -> dict[str, object]:
    """What speech and reasoning the server can actually do right now.

    The UI reads this on load so it can show the real state instead of
    pretending every feature is live.
    """
    report = settings.capability_report()
    report["languages"] = ["kn", "te", "hi", "en"]
    report["code_mixed_supported"] = True
    return report
