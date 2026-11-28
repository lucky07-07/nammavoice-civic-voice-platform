"""Duplicate detection within a 30-metre radius.

Two complaints are candidate duplicates when they share a category and their
coordinates lie within ``DUPLICATE_RADIUS_METERS`` of each other.

On PostgreSQL + PostGIS the search is pushed down to
``ST_DWithin(geography, geography, radius)`` so it uses the GiST index.
On SQLite the same predicate is evaluated with a Haversine distance in Python,
after a cheap bounding-box prefilter.

A complaint with no coordinates is never clustered: NammaVoice does not guess
where a problem is.
"""

from __future__ import annotations

import math
from datetime import datetime, timezone

from sqlalchemy import and_, text
from sqlalchemy.orm import Session

from ..config import CATEGORY_DEPARTMENT, settings
from ..database import postgis_available
from ..models import Complaint, ComplaintCluster

EARTH_RADIUS_METERS = 6_371_008.8

# Statuses that still describe a live problem.  A resolved ticket is history:
# a new report at the same spot is a fresh problem, not a duplicate.
LIVE_STATUSES = (
    "draft_created",
    "submitted_successfully",
    "acknowledgement_received",
    "under_review",
)


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in metres between two WGS84 points."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = phi2 - phi1
    d_lambda = math.radians(lon2 - lon1)
    a = math.sin(d_phi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(d_lambda / 2) ** 2
    return 2 * EARTH_RADIUS_METERS * math.asin(math.sqrt(a))


def _bbox(lat: float, lon: float, radius_m: float) -> tuple[float, float, float, float]:
    """Degree bounding box that fully contains the radius circle."""
    lat_delta = math.degrees(radius_m / EARTH_RADIUS_METERS)
    cos_lat = max(math.cos(math.radians(lat)), 1e-6)
    lon_delta = lat_delta / cos_lat
    return lat - lat_delta, lat + lat_delta, lon - lon_delta, lon + lon_delta


def find_nearby(
    db: Session,
    *,
    category: str,
    latitude: float,
    longitude: float,
    radius_meters: float | None = None,
    exclude_complaint_id: str | None = None,
    live_only: bool = True,
) -> list[tuple[Complaint, float]]:
    """Complaints of the same category within the radius, nearest first."""
    radius = radius_meters or settings.duplicate_radius_meters

    if postgis_available():
        return _find_nearby_postgis(
            db,
            category=category,
            latitude=latitude,
            longitude=longitude,
            radius=radius,
            exclude_complaint_id=exclude_complaint_id,
            live_only=live_only,
        )

    lat_min, lat_max, lon_min, lon_max = _bbox(latitude, longitude, radius)
    conditions = [
        Complaint.category == category,
        Complaint.latitude.is_not(None),
        Complaint.longitude.is_not(None),
        Complaint.latitude.between(lat_min, lat_max),
        Complaint.longitude.between(lon_min, lon_max),
    ]
    if live_only:
        conditions.append(Complaint.status.in_(LIVE_STATUSES))
    if exclude_complaint_id:
        conditions.append(Complaint.id != exclude_complaint_id)

    candidates = db.query(Complaint).filter(and_(*conditions)).all()
    matches: list[tuple[Complaint, float]] = []
    for candidate in candidates:
        distance = haversine_meters(
            latitude, longitude, float(candidate.latitude), float(candidate.longitude)
        )
        if distance <= radius:
            matches.append((candidate, distance))
    matches.sort(key=lambda pair: pair[1])
    return matches


def _find_nearby_postgis(
    db: Session,
    *,
    category: str,
    latitude: float,
    longitude: float,
    radius: float,
    exclude_complaint_id: str | None,
    live_only: bool,
) -> list[tuple[Complaint, float]]:
    sql = """
        SELECT id,
               ST_Distance(
                   ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography,
                   ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography
               ) AS distance_m
        FROM complaints
        WHERE category = :category
          AND latitude IS NOT NULL
          AND longitude IS NOT NULL
          AND (:exclude_id IS NULL OR id <> :exclude_id)
          AND (NOT :live_only OR status = ANY(:live_statuses))
          AND ST_DWithin(
                  ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography,
                  ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography,
                  :radius
              )
        ORDER BY distance_m ASC
    """
    rows = db.execute(
        text(sql),
        {
            "category": category,
            "lat": latitude,
            "lon": longitude,
            "radius": radius,
            "exclude_id": exclude_complaint_id,
            "live_only": live_only,
            "live_statuses": list(LIVE_STATUSES),
        },
    ).all()

    if not rows:
        return []
    by_id = {
        complaint.id: complaint
        for complaint in db.query(Complaint).filter(Complaint.id.in_([r[0] for r in rows])).all()
    }
    return [(by_id[row[0]], float(row[1])) for row in rows if row[0] in by_id]


def _as_utc(value: datetime | None) -> datetime:
    """Normalise a timestamp to aware UTC.

    SQLite hands back naive datetimes even for ``DateTime(timezone=True)``
    columns, while PostgreSQL returns aware ones.  Sorting a mixed list raises,
    so everything is pinned to UTC first.
    """
    if value is None:
        return datetime.now(timezone.utc)
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _recompute_centroid(cluster: ComplaintCluster, members: list[Complaint]) -> None:
    located = [m for m in members if m.latitude is not None and m.longitude is not None]
    if not located:
        return
    cluster.centroid_latitude = sum(float(m.latitude) for m in located) / len(located)
    cluster.centroid_longitude = sum(float(m.longitude) for m in located) / len(located)
    cluster.member_count = len(members)


def attach_to_cluster(db: Session, complaint: Complaint) -> ComplaintCluster | None:
    """Put a freshly created complaint into a cluster if a neighbour exists.

    Returns the cluster when one applies, otherwise ``None``.  The caller is
    responsible for committing.  Nothing is merged automatically: an
    administrator confirms a merge, the system only proposes it.
    """
    if complaint.latitude is None or complaint.longitude is None:
        return None

    neighbours = find_nearby(
        db,
        category=complaint.category,
        latitude=float(complaint.latitude),
        longitude=float(complaint.longitude),
        exclude_complaint_id=complaint.id,
    )
    if not neighbours:
        return None

    # Reuse an existing cluster when any neighbour already belongs to one.
    cluster: ComplaintCluster | None = None
    for neighbour, _distance in neighbours:
        if neighbour.cluster_id:
            cluster = db.get(ComplaintCluster, neighbour.cluster_id)
            if cluster is not None:
                break

    if cluster is None:
        cluster = ComplaintCluster(
            category=complaint.category,
            department=CATEGORY_DEPARTMENT[complaint.category],
            centroid_latitude=float(complaint.latitude),
            centroid_longitude=float(complaint.longitude),
            radius_meters=settings.duplicate_radius_meters,
            primary_complaint_id=neighbours[0][0].id,
        )
        db.add(cluster)
        db.flush()

    members: list[Complaint] = []
    for neighbour, _distance in neighbours:
        if neighbour.cluster_id != cluster.id:
            neighbour.cluster_id = cluster.id
        members.append(neighbour)
    complaint.cluster_id = cluster.id
    members.append(complaint)

    # The oldest live member is the one the department should work from.
    members.sort(key=lambda m: _as_utc(m.created_at))
    cluster.primary_complaint_id = members[0].id
    _recompute_centroid(cluster, members)
    cluster.updated_at = datetime.now(timezone.utc)
    return cluster


def merge_cluster(
    db: Session,
    cluster: ComplaintCluster,
    *,
    primary_complaint_id: str,
    actor: str,
    note: str | None = None,
) -> ComplaintCluster:
    """Confirm that every member of a cluster is the same physical problem.

    The chosen primary keeps its own lifecycle; the others are marked as
    duplicates of it so departments see one job, not five.
    """
    members = db.query(Complaint).filter(Complaint.cluster_id == cluster.id).all()
    member_ids = {m.id for m in members}
    if primary_complaint_id not in member_ids:
        raise ValueError("primary_complaint_id must be a member of this cluster")

    now = datetime.now(timezone.utc)
    for member in members:
        if member.id == primary_complaint_id:
            member.is_duplicate_of = None
            continue
        member.is_duplicate_of = primary_complaint_id
        history = list(member.status_history or [])
        history.append(
            {
                "status": member.status,
                "at": now.isoformat(),
                "note": note or f"Marked duplicate of {primary_complaint_id} after cluster merge",
                "actor": actor,
            }
        )
        member.status_history = history
        member.updated_at = now

    cluster.primary_complaint_id = primary_complaint_id
    cluster.merged = True
    cluster.merged_at = now
    cluster.merged_by = actor
    cluster.member_count = len(members)
    cluster.updated_at = now
    _recompute_centroid(cluster, members)
    return cluster
