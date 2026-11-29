"""Strict Pydantic v2 schemas.

``extra="forbid"`` everywhere: a request carrying a field NammaVoice does not
understand is rejected rather than silently half-applied. Enums pin the three
MVP categories, the four languages and the five verified statuses.
"""

from __future__ import annotations

from datetime import datetime
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .config import CATEGORY_DEPARTMENT


class Category(StrEnum):
    pothole_road_damage = "pothole_road_damage"
    garbage_overflow = "garbage_overflow"
    streetlight_failure = "streetlight_failure"


class Department(StrEnum):
    road_infrastructure = "road_infrastructure"
    sanitation = "sanitation"
    electrical = "electrical"


class Language(StrEnum):
    kn = "kn"
    te = "te"
    hi = "hi"
    en = "en"


class Status(StrEnum):
    draft_created = "draft_created"
    submitted_successfully = "submitted_successfully"
    acknowledgement_received = "acknowledgement_received"
    under_review = "under_review"
    resolved = "resolved"


class Severity(StrEnum):
    low = "low"
    medium = "medium"
    high = "high"


class LocationSource(StrEnum):
    """Where a coordinate came from. ``unknown`` means there is none."""

    device_gps = "device_gps"
    citizen_entered = "citizen_entered"
    seeded_demo_data = "seeded_demo_data"
    unknown = "unknown"


Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


# ----------------------------------------------------------------------
# Voice
# ----------------------------------------------------------------------
class TranscriptionResult(Strict):
    transcript: str
    language: Language
    is_code_mixed: bool = False
    duration_seconds: float | None = None
    model: str
    provider: Literal["bodhan-indic-transcribe", "client-web-speech"] = "bodhan-indic-transcribe"


class ThinkingStep(Strict):
    """One visible step of agent reasoning or tool use."""

    step: int = Field(ge=1)
    kind: Literal["reasoning", "tool_call", "tool_result", "answer", "error"]
    label: str
    detail: str = ""


class DraftComplaint(Strict):
    """What the agent proposes. Anything it was not told stays ``None``."""

    category: Category | None = None
    department: Department | None = None
    severity: Severity = Severity.medium
    summary_en: str = ""
    location_text: str | None = None
    language: Language = Language.en
    is_code_mixed: bool = False
    missing_fields: list[str] = Field(default_factory=list)
    confidence: float = Field(default=0.0, ge=0.0, le=1.0)

    @model_validator(mode="after")
    def _department_follows_category(self) -> "DraftComplaint":
        if self.category is not None:
            self.department = Department(CATEGORY_DEPARTMENT[self.category.value])
        return self


class VoiceChatRequest(Strict):
    transcript: str = Field(min_length=1, max_length=4000)
    language: Language | None = None
    latitude: Latitude | None = None
    longitude: Longitude | None = None
    location_source: LocationSource = LocationSource.unknown
    contact_phone: str | None = Field(default=None, max_length=24)
    auto_create: bool = True

    @model_validator(mode="after")
    def _coordinates_need_a_source(self) -> "VoiceChatRequest":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together")
        has_coords = self.latitude is not None
        if has_coords and self.location_source is LocationSource.unknown:
            raise ValueError(
                "location_source must say where the coordinates came from: "
                "device_gps or citizen_entered"
            )
        if not has_coords and self.location_source is not LocationSource.unknown:
            raise ValueError("location_source was given without coordinates")
        return self


class DuplicateMatch(Strict):
    complaint_id: str
    ticket_id: str
    distance_meters: float
    status: Status
    created_at: datetime
    summary_en: str


class TTSRequest(Strict):
    text: str = Field(min_length=1, max_length=2000)
    language: Language = Language.en
    voice: str | None = None


class TTSResponse(Strict):
    audio_base64: str
    content_type: str
    model: str
    language: Language


# ----------------------------------------------------------------------
# Complaints
# ----------------------------------------------------------------------
class MediaKind(StrEnum):
    image = "image"
    video = "video"


class MediaRead(Strict):
    """A photo or video attached to a ticket. Bytes are served separately."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: str
    complaint_id: str
    kind: MediaKind
    content_type: str
    byte_size: int
    original_filename: str | None
    storage: str
    # Coordinates read out of the file, kept separate from the ticket
    # coordinates: evidence of where the camera was, not a claim about where
    # the problem is.
    exif_latitude: float | None
    exif_longitude: float | None
    captured_at: datetime | None
    created_at: datetime


class VolumePoint(Strict):
    """One month of the report-volume series."""

    month: str  # YYYY-MM
    label: str  # e.g. "Nov"
    total: int
    resolved: int
    open: int


class StatusEvent(Strict):
    status: Status
    at: datetime
    note: str | None = None
    actor: str = "system"


class ComplaintCreate(Strict):
    category: Category
    severity: Severity = Severity.medium
    language: Language = Language.en
    is_code_mixed: bool = False
    raw_transcript: str = Field(min_length=1)
    summary_en: str = Field(min_length=1)
    location_text: str | None = None
    ward: str | None = None
    latitude: Latitude | None = None
    longitude: Longitude | None = None
    location_source: LocationSource = LocationSource.unknown
    contact_phone: str | None = Field(default=None, max_length=24)
    stt_model: str | None = None
    agent_model: str | None = None
    agent_thinking: list[ThinkingStep] = Field(default_factory=list)

    @model_validator(mode="after")
    def _coordinates_consistent(self) -> "ComplaintCreate":
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must be provided together")
        if self.latitude is not None and self.location_source is LocationSource.unknown:
            raise ValueError("coordinates require an explicit location_source")
        return self


class ComplaintStatusUpdate(Strict):
    status: Status
    note: str | None = Field(default=None, max_length=500)
    actor: str = Field(default="admin", max_length=120)


class ComplaintRead(Strict):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: str
    ticket_id: str
    category: Category
    department: Department
    severity: Severity
    language: Language
    is_code_mixed: bool
    raw_transcript: str
    summary_en: str
    latitude: float | None
    longitude: float | None
    location_source: LocationSource
    location_text: str | None
    ward: str | None
    status: Status
    status_history: list[StatusEvent]
    submission_channel: str
    cluster_id: str | None
    is_duplicate_of: str | None
    stt_model: str | None
    agent_model: str | None
    agent_thinking: list[ThinkingStep]
    contact_phone: str | None
    created_at: datetime
    updated_at: datetime
    media: list[MediaRead] = Field(default_factory=list)


class VoiceChatResponse(Strict):
    reply_text: str
    reply_language: Language
    draft: DraftComplaint
    thinking: list[ThinkingStep]
    complaint: ComplaintRead | None = None
    duplicate_cluster_id: str | None = None
    duplicates: list[DuplicateMatch] = Field(default_factory=list)
    needs_more_info: bool = False
    agent_model: str | None = None
    agent_available: bool = True
    notice: str | None = None


class ClusterRead(Strict):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: str
    category: Category
    department: Department
    centroid_latitude: float
    centroid_longitude: float
    radius_meters: float
    member_count: int
    primary_complaint_id: str | None
    merged: bool
    merged_at: datetime | None
    merged_by: str | None
    created_at: datetime


class ClusterDetail(ClusterRead):
    complaints: list[ComplaintRead] = Field(default_factory=list)


class ClusterMergeRequest(Strict):
    primary_complaint_id: str
    actor: str = Field(default="admin", max_length=120)
    note: str | None = Field(default=None, max_length=500)


class DashboardStats(Strict):
    total: int
    by_status: dict[Status, int]
    by_category: dict[Category, int]
    by_department: dict[Department, int]
    open_clusters: int
    merged_clusters: int
    duplicates_suppressed: int
    resolution_rate: float
    submission_channel: str
