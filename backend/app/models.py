"""ORM models for complaints and their 30-metre duplicate clusters."""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .config import SUBMISSION_CHANNEL
from .database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class ComplaintCluster(Base):
    """A group of complaints about the same physical problem.

    Membership is decided purely geometrically: same category, and within
    ``DUPLICATE_RADIUS_METERS`` (30 m) of the cluster centroid.
    """

    __tablename__ = "complaint_clusters"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    category: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    department: Mapped[str] = mapped_column(String(48), nullable=False)

    # Centroid of the member complaints that carry coordinates.
    centroid_latitude: Mapped[float] = mapped_column(Float, nullable=False)
    centroid_longitude: Mapped[float] = mapped_column(Float, nullable=False)
    radius_meters: Mapped[float] = mapped_column(Float, nullable=False, default=30.0)

    member_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    primary_complaint_id: Mapped[str | None] = mapped_column(String(36), nullable=True)

    # Set once an administrator confirms the members are the same problem.
    merged: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    merged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    merged_by: Mapped[str | None] = mapped_column(String(120), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    complaints: Mapped[list["Complaint"]] = relationship(
        back_populates="cluster", order_by="Complaint.created_at"
    )


class Complaint(Base):
    """One civic ticket raised through the voice intake flow."""

    __tablename__ = "complaints"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    ticket_id: Mapped[str] = mapped_column(String(32), unique=True, nullable=False, index=True)

    # --- Classification (restricted to the three MVP categories) ---
    category: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    department: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    severity: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")

    # --- What the citizen actually said ---
    language: Mapped[str] = mapped_column(String(8), nullable=False, default="en")
    is_code_mixed: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    raw_transcript: Mapped[str] = mapped_column(Text, nullable=False)
    summary_en: Mapped[str] = mapped_column(Text, nullable=False)

    # --- Location.  Nullable on purpose: never invent coordinates. ---
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    location_source: Mapped[str] = mapped_column(String(24), nullable=False, default="unknown")
    # Free text exactly as the citizen described it, never normalised into a
    # landmark the system guessed at.
    location_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    ward: Mapped[str | None] = mapped_column(String(120), nullable=True)

    # --- Lifecycle ---
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="draft_created", index=True)
    status_history: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    submission_channel: Mapped[str] = mapped_column(
        String(120), nullable=False, default=SUBMISSION_CHANNEL
    )

    # --- Duplicate handling ---
    cluster_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("complaint_clusters.id", ondelete="SET NULL"), nullable=True, index=True
    )
    is_duplicate_of: Mapped[str | None] = mapped_column(String(36), nullable=True)

    # --- Provenance of the AI assistance ---
    stt_model: Mapped[str | None] = mapped_column(String(64), nullable=True)
    agent_model: Mapped[str | None] = mapped_column(String(96), nullable=True)
    agent_thinking: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    contact_phone: Mapped[str | None] = mapped_column(String(24), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, index=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    cluster: Mapped[ComplaintCluster | None] = relationship(back_populates="complaints")
    media: Mapped[list["MediaAsset"]] = relationship(
        back_populates="complaint", cascade="all, delete-orphan", order_by="MediaAsset.created_at"
    )


class MediaAsset(Base):
    """A photo or a short video a citizen attached to a ticket.

    The bytes live on disk, not in the database; this row holds what the
    department and the citizen need to see, plus the provenance of any
    coordinates read out of the file.
    """

    __tablename__ = "media_assets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    complaint_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("complaints.id", ondelete="CASCADE"), nullable=False, index=True
    )

    kind: Mapped[str] = mapped_column(String(8), nullable=False)  # image | video
    content_type: Mapped[str] = mapped_column(String(64), nullable=False)
    byte_size: Mapped[int] = mapped_column(Integer, nullable=False)
    original_filename: Mapped[str | None] = mapped_column(String(255), nullable=True)
    # Relative to the media root, so the row survives the directory moving.
    stored_name: Mapped[str] = mapped_column(String(128), nullable=False)
    # Where the bytes actually are: "local" for a disk under the app, "blob"
    # for Vercel Blob. Recorded per file, so a store that is turned on later
    # does not invalidate what came before.
    storage: Mapped[str] = mapped_column(String(8), nullable=False, default="local")
    remote_pathname: Mapped[str | None] = mapped_column(String(255), nullable=True)

    # Coordinates found in the file itself, kept apart from the ticket
    # coordinates: a photo can be taken somewhere other than the problem, so
    # these are shown as a suggestion and never silently adopted.
    exif_latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    exif_longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    captured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )

    complaint: Mapped["Complaint"] = relationship(back_populates="media")


Index("ix_complaints_category_created", Complaint.category, Complaint.created_at)
Index("ix_complaints_lat_lon", Complaint.latitude, Complaint.longitude)
