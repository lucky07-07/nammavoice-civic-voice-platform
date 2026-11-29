"""Complaint and cluster endpoints: read, create, advance status, merge duplicates."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile
from fastapi import Response
from sqlalchemy import func
from sqlalchemy.orm import Session

from ..config import SUBMISSION_CHANNEL, VERIFIED_STATUSES
from ..database import get_db
from ..mcp_server import create_civic_complaint
from ..models import Complaint, ComplaintCluster, MediaAsset
from ..schemas import (
    Category,
    ClusterDetail,
    ClusterMergeRequest,
    ClusterRead,
    ComplaintCreate,
    ComplaintRead,
    ComplaintStatusUpdate,
    DashboardStats,
    Department,
    MediaRead,
    Status,
    VolumePoint,
)
from ..services import clustering, media

router = APIRouter(prefix="/complaints", tags=["complaints"])
clusters_router = APIRouter(prefix="/clusters", tags=["duplicate clusters"])

# A ticket moves forward through the five verified statuses.  It never jumps
# backwards, because a citizen who was told "resolved" must not later be shown
# "under_review" with no explanation.
STATUS_ORDER = {name: index for index, name in enumerate(VERIFIED_STATUSES)}

MONTH_LABELS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

# Enough to show a problem from two angles; not an album.
MAX_ATTACHMENTS = 4


def _get_complaint(db: Session, complaint_id: str) -> Complaint:
    complaint = db.get(Complaint, complaint_id)
    if complaint is None:
        raise HTTPException(status_code=404, detail=f"No complaint with id {complaint_id}")
    return complaint


@router.get("", response_model=list[ComplaintRead])
def list_complaints(
    db: Annotated[Session, Depends(get_db)],
    category: Category | None = None,
    status: Status | None = None,
    department: Department | None = None,
    cluster_id: str | None = None,
    duplicates_only: bool = False,
    exclude_duplicates: bool = False,
    search: Annotated[str | None, Query(max_length=120)] = None,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[Complaint]:
    """Tickets, newest first, with the filters the dashboard needs."""
    query = db.query(Complaint)
    if category:
        query = query.filter(Complaint.category == category.value)
    if status:
        query = query.filter(Complaint.status == status.value)
    if department:
        query = query.filter(Complaint.department == department.value)
    if cluster_id:
        query = query.filter(Complaint.cluster_id == cluster_id)
    if duplicates_only:
        query = query.filter(Complaint.is_duplicate_of.is_not(None))
    if exclude_duplicates:
        query = query.filter(Complaint.is_duplicate_of.is_(None))
    if search:
        pattern = f"%{search.lower()}%"
        query = query.filter(
            func.lower(Complaint.summary_en).like(pattern)
            | func.lower(Complaint.raw_transcript).like(pattern)
            | func.lower(Complaint.ticket_id).like(pattern)
            | func.lower(func.coalesce(Complaint.location_text, "")).like(pattern)
            | func.lower(func.coalesce(Complaint.ward, "")).like(pattern)
        )
    return (
        query.order_by(Complaint.created_at.desc()).offset(offset).limit(limit).all()
    )


@router.post("", response_model=ComplaintRead, status_code=201)
def create_complaint(
    payload: ComplaintCreate, db: Annotated[Session, Depends(get_db)]
) -> Complaint:
    """Create a ticket directly, bypassing the voice flow.

    Same guarded path as the agent uses, so the clustering, the channel label
    and the ticket id are produced identically.
    """
    result = create_civic_complaint(
        category=payload.category.value,
        summary_en=payload.summary_en,
        raw_transcript=payload.raw_transcript,
        language=payload.language.value,
        severity=payload.severity.value,
        location_text=payload.location_text,
        ward=payload.ward,
        latitude=payload.latitude,
        longitude=payload.longitude,
        location_source=payload.location_source.value,
        contact_phone=payload.contact_phone,
        is_code_mixed=payload.is_code_mixed,
        stt_model=payload.stt_model,
        agent_model=payload.agent_model,
        agent_thinking=[step.model_dump(mode="json") for step in payload.agent_thinking],
    )
    if "error" in result:
        raise HTTPException(status_code=422, detail=result["error"])
    db.expire_all()
    return _get_complaint(db, result["complaint_id"])


@router.get("/stats", response_model=DashboardStats)
def dashboard_stats(db: Annotated[Session, Depends(get_db)]) -> DashboardStats:
    """Counts for the admin KPI row."""
    total = db.query(func.count(Complaint.id)).scalar() or 0

    by_status = {status: 0 for status in Status}
    for value, count in db.query(Complaint.status, func.count(Complaint.id)).group_by(
        Complaint.status
    ):
        by_status[Status(value)] = count

    by_category = {category: 0 for category in Category}
    for value, count in db.query(Complaint.category, func.count(Complaint.id)).group_by(
        Complaint.category
    ):
        by_category[Category(value)] = count

    by_department = {department: 0 for department in Department}
    for value, count in db.query(Complaint.department, func.count(Complaint.id)).group_by(
        Complaint.department
    ):
        by_department[Department(value)] = count

    open_clusters = (
        db.query(func.count(ComplaintCluster.id))
        .filter(ComplaintCluster.merged.is_(False))
        .scalar()
        or 0
    )
    merged_clusters = (
        db.query(func.count(ComplaintCluster.id))
        .filter(ComplaintCluster.merged.is_(True))
        .scalar()
        or 0
    )
    duplicates_suppressed = (
        db.query(func.count(Complaint.id)).filter(Complaint.is_duplicate_of.is_not(None)).scalar()
        or 0
    )

    resolved = by_status[Status.resolved]
    return DashboardStats(
        total=total,
        by_status=by_status,
        by_category=by_category,
        by_department=by_department,
        open_clusters=open_clusters,
        merged_clusters=merged_clusters,
        duplicates_suppressed=duplicates_suppressed,
        resolution_rate=round(resolved / total, 3) if total else 0.0,
        submission_channel=SUBMISSION_CHANNEL,
    )


@router.get("/stats/volume", response_model=list[VolumePoint])
def report_volume(
    db: Annotated[Session, Depends(get_db)],
    months: Annotated[int, Query(ge=1, le=24)] = 8,
) -> list[VolumePoint]:
    """Reports per month for the last ``months`` months, newest last.

    Grouped in Python rather than SQL so the shape is identical on SQLite and
    PostgreSQL, and so months with no reports still appear: a gap in the bar
    chart is information, an absent bar is a mystery.
    """
    now = datetime.now(timezone.utc)
    buckets: dict[str, dict[str, int]] = {}
    labels: dict[str, str] = {}
    year, month = now.year, now.month
    for _ in range(months):
        key = f"{year:04d}-{month:02d}"
        buckets[key] = {"total": 0, "resolved": 0}
        labels[key] = MONTH_LABELS[month - 1]
        month -= 1
        if month == 0:
            month, year = 12, year - 1

    oldest = min(buckets)
    for complaint in db.query(Complaint).all():
        created = complaint.created_at
        key = f"{created.year:04d}-{created.month:02d}"
        if key < oldest or key not in buckets:
            continue
        buckets[key]["total"] += 1
        if complaint.status == "resolved":
            buckets[key]["resolved"] += 1

    return [
        VolumePoint(
            month=key,
            label=labels[key],
            total=counts["total"],
            resolved=counts["resolved"],
            open=counts["total"] - counts["resolved"],
        )
        for key, counts in sorted(buckets.items())
    ]


@router.get("/media/{media_id}", response_class=Response)
async def get_media(media_id: str, db: Annotated[Session, Depends(get_db)]) -> Response:
    """Serve the bytes of one attachment."""
    asset = db.get(MediaAsset, media_id)
    if asset is None:
        raise HTTPException(status_code=404, detail=f"No media with id {media_id}")
    try:
        payload = await media.read(
            storage=asset.storage,
            stored_name=asset.stored_name,
            remote_pathname=asset.remote_pathname,
        )
    except media.MediaRejected as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=502, detail=f"Storage did not answer: {type(exc).__name__}"
        ) from exc

    if payload is None:
        # Expected on a serverless instance that has recycled while the app is
        # still using local storage, so the message says what to do about it.
        raise HTTPException(
            status_code=410,
            detail=(
                "The file is no longer on this instance. Connect a Vercel Blob "
                "store (BLOB_READ_WRITE_TOKEN) so attachments outlive a restart."
            ),
        )
    return Response(content=payload, media_type=asset.content_type)


@router.post("/{complaint_id}/media", response_model=MediaRead, status_code=201)
async def attach_media(
    complaint_id: str,
    db: Annotated[Session, Depends(get_db)],
    file: Annotated[UploadFile, File(description="A photo or short video of the problem")],
) -> MediaAsset:
    """Attach a photo or video to an existing ticket.

    Any GPS tags in the file are recorded against the attachment, never
    written onto the ticket: where a camera stood is evidence, not a location
    the citizen stated.
    """
    complaint = _get_complaint(db, complaint_id)
    if len(complaint.media) >= MAX_ATTACHMENTS:
        raise HTTPException(
            status_code=409,
            detail=f"A ticket can carry at most {MAX_ATTACHMENTS} attachments.",
        )

    payload = await file.read()
    try:
        stored = await media.store(payload, content_type=file.content_type or "")
    except media.MediaRejected as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    asset = MediaAsset(
        complaint_id=complaint.id,
        kind=stored.kind,
        content_type=stored.content_type,
        byte_size=stored.byte_size,
        original_filename=file.filename,
        stored_name=stored.stored_name,
        storage=stored.storage,
        remote_pathname=stored.remote_pathname,
        exif_latitude=stored.exif_latitude,
        exif_longitude=stored.exif_longitude,
        captured_at=stored.captured_at,
    )
    db.add(asset)
    complaint.updated_at = datetime.now(timezone.utc)
    db.commit()
    db.refresh(asset)
    return asset


@router.get("/ticket/{ticket_id}", response_model=ComplaintRead)
def get_by_ticket_id(ticket_id: str, db: Annotated[Session, Depends(get_db)]) -> Complaint:
    """Look a ticket up the way a citizen would: by the id they were given."""
    complaint = db.query(Complaint).filter(Complaint.ticket_id == ticket_id).one_or_none()
    if complaint is None:
        raise HTTPException(status_code=404, detail=f"No ticket with id {ticket_id}")
    return complaint


@router.get("/{complaint_id}", response_model=ComplaintRead)
def get_complaint(complaint_id: str, db: Annotated[Session, Depends(get_db)]) -> Complaint:
    return _get_complaint(db, complaint_id)


@router.patch("/{complaint_id}/status", response_model=ComplaintRead)
def update_status(
    complaint_id: str,
    payload: ComplaintStatusUpdate,
    db: Annotated[Session, Depends(get_db)],
) -> Complaint:
    """Advance a ticket to one of the five verified statuses."""
    complaint = _get_complaint(db, complaint_id)
    current = STATUS_ORDER[complaint.status]
    target = STATUS_ORDER[payload.status.value]
    if target < current:
        raise HTTPException(
            status_code=409,
            detail=(
                f"A ticket cannot move backwards from {complaint.status} to "
                f"{payload.status.value}."
            ),
        )
    if target == current:
        raise HTTPException(status_code=409, detail=f"Ticket is already {complaint.status}.")

    now = datetime.now(timezone.utc)
    complaint.status = payload.status.value
    history = list(complaint.status_history or [])
    history.append(
        {
            "status": payload.status.value,
            "at": now.isoformat(),
            "note": payload.note,
            "actor": payload.actor,
        }
    )
    complaint.status_history = history
    complaint.updated_at = now
    db.commit()
    db.refresh(complaint)
    return complaint


@router.get("/{complaint_id}/duplicates", response_model=list[ComplaintRead])
def complaint_duplicates(
    complaint_id: str,
    db: Annotated[Session, Depends(get_db)],
    radius_meters: Annotated[float | None, Query(gt=0, le=2000)] = None,
) -> list[Complaint]:
    """Live tickets of the same category within the radius of this one."""
    complaint = _get_complaint(db, complaint_id)
    if complaint.latitude is None or complaint.longitude is None:
        return []
    matches = clustering.find_nearby(
        db,
        category=complaint.category,
        latitude=float(complaint.latitude),
        longitude=float(complaint.longitude),
        radius_meters=radius_meters,
        exclude_complaint_id=complaint.id,
    )
    return [match for match, _distance in matches]


# ----------------------------------------------------------------------
# Clusters
# ----------------------------------------------------------------------
@clusters_router.get("", response_model=list[ClusterRead])
def list_clusters(
    db: Annotated[Session, Depends(get_db)],
    merged: bool | None = None,
    category: Category | None = None,
) -> list[ComplaintCluster]:
    query = db.query(ComplaintCluster)
    if merged is not None:
        query = query.filter(ComplaintCluster.merged.is_(merged))
    if category:
        query = query.filter(ComplaintCluster.category == category.value)
    return query.order_by(ComplaintCluster.created_at.desc()).all()


@clusters_router.get("/{cluster_id}", response_model=ClusterDetail)
def get_cluster(cluster_id: str, db: Annotated[Session, Depends(get_db)]) -> ComplaintCluster:
    cluster = db.get(ComplaintCluster, cluster_id)
    if cluster is None:
        raise HTTPException(status_code=404, detail=f"No cluster with id {cluster_id}")
    return cluster


@clusters_router.post("/{cluster_id}/merge", response_model=ClusterDetail)
def merge(
    cluster_id: str,
    payload: ClusterMergeRequest,
    db: Annotated[Session, Depends(get_db)],
) -> ComplaintCluster:
    """Confirm that the members of a cluster are one physical problem."""
    cluster = db.get(ComplaintCluster, cluster_id)
    if cluster is None:
        raise HTTPException(status_code=404, detail=f"No cluster with id {cluster_id}")
    if cluster.merged:
        raise HTTPException(status_code=409, detail="This cluster has already been merged.")
    try:
        clustering.merge_cluster(
            db,
            cluster,
            primary_complaint_id=payload.primary_complaint_id,
            actor=payload.actor,
            note=payload.note,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.commit()
    db.refresh(cluster)
    return cluster
