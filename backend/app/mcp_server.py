"""The NammaVoice MCP server.

One set of civic tools, exposed twice:

* over stdio as a real MCP server (``python -m app.mcp_server``), so any MCP
  client -- Claude Desktop, Claude Code, an internal ops agent -- can read
  ticket state and raise tickets through the same guarded path;
* in process via :data:`TOOL_IMPLEMENTATIONS` / :data:`TOOL_SCHEMAS`, which the
  OpenRouter agent in ``app.agent`` calls during a citizen conversation.

Every tool is deliberately narrow.  The model cannot write arbitrary fields:
it can only classify into the three MVP categories, look for duplicates within
30 m, create a draft ticket, and read status.  Coordinates are never accepted
from the model -- only from the device or from what the citizen typed -- which
is what stops invented GPS from reaching the database.

This server is for citizen-facing civic data only.  Wispr Flow MCP, the
internal developer calendar connector, is a separate read-only server and is
never wired into a citizen conversation (see ``.mcp.json.example``).
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import Integer, cast, func, text
from sqlalchemy.orm import Session

from .config import CATEGORY_DEPARTMENT, SUBMISSION_CHANNEL, VERIFIED_STATUSES, settings
from .database import SessionLocal
from .models import Complaint, ComplaintCluster
from .services import clustering

# ----------------------------------------------------------------------
# Ticket identifiers.  Generated locally, never borrowed from a government
# portal, and never invented by the model.
# ----------------------------------------------------------------------
TICKET_PREFIX = "NV"


def _next_ticket_id(db: Session, now: datetime) -> str:
    today = now.strftime("%Y%m%d")
    prefix = f"{TICKET_PREFIX}-{today}-"
    # Hold the write lock through the insert so simultaneous reports cannot
    # select the same suffix. Seeded tickets can leave gaps in today's IDs.
    if settings.is_postgres:
        db.execute(
            text("SELECT pg_advisory_xact_lock(:namespace, :day)"),
            {"namespace": 0x4E56, "day": int(today)},
        )
    else:
        db.execute(text("BEGIN IMMEDIATE"))
    highest = (
        db.query(func.max(cast(func.substr(Complaint.ticket_id, len(prefix) + 1), Integer)))
        .filter(Complaint.ticket_id.like(f"{prefix}%"))
        .scalar()
    )
    return f"{prefix}{(highest or 0) + 1:04d}"


CATEGORY_GUIDE: dict[str, dict[str, str]] = {
    "pothole_road_damage": {
        "department": "road_infrastructure",
        "covers": (
            "potholes, broken or sunken road surface, missing manhole covers in "
            "the carriageway, road caved in after digging, water-filled craters"
        ),
    },
    "garbage_overflow": {
        "department": "sanitation",
        "covers": (
            "overflowing bins, uncollected garbage piles, black spots, debris or "
            "waste dumped on a street or empty plot, blocked drains full of waste"
        ),
    },
    "streetlight_failure": {
        "department": "electrical",
        "covers": (
            "streetlights not switching on, flickering or broken lamps, a dark "
            "stretch of road, a pole with exposed or damaged wiring"
        ),
    },
}


# ----------------------------------------------------------------------
# Tool implementations
# ----------------------------------------------------------------------
def list_civic_categories() -> dict[str, Any]:
    """The only categories and departments NammaVoice can file against."""
    return {
        "categories": [
            {"category": name, **info} for name, info in CATEGORY_GUIDE.items()
        ],
        "verified_statuses": list(VERIFIED_STATUSES),
        "submission_channel": SUBMISSION_CHANNEL,
        "rule": (
            "If the problem does not fit one of these three categories, say so "
            "plainly and do not file a ticket."
        ),
    }


def find_duplicate_complaints(
    category: str,
    latitude: float,
    longitude: float,
    radius_meters: float | None = None,
) -> dict[str, Any]:
    """Live complaints of the same category within the radius (default 30 m)."""
    if category not in CATEGORY_DEPARTMENT:
        return {"error": f"Unknown category: {category}", "matches": []}

    radius = radius_meters or settings.duplicate_radius_meters
    with SessionLocal() as db:
        matches = clustering.find_nearby(
            db,
            category=category,
            latitude=latitude,
            longitude=longitude,
            radius_meters=radius,
        )
        return {
            "radius_meters": radius,
            "match_count": len(matches),
            "matches": [
                {
                    "ticket_id": complaint.ticket_id,
                    "complaint_id": complaint.id,
                    "status": complaint.status,
                    "summary_en": complaint.summary_en,
                    "distance_meters": round(distance, 1),
                    "created_at": complaint.created_at.isoformat(),
                    "cluster_id": complaint.cluster_id,
                }
                for complaint, distance in matches
            ],
        }


def create_civic_complaint(
    category: str,
    summary_en: str,
    raw_transcript: str,
    language: str = "en",
    severity: str = "medium",
    location_text: str | None = None,
    ward: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    location_source: str = "unknown",
    contact_phone: str | None = None,
    is_code_mixed: bool = False,
    stt_model: str | None = None,
    agent_model: str | None = None,
    agent_thinking: list[dict] | None = None,
) -> dict[str, Any]:
    """Create a ticket in ``draft_created`` and cluster it if a neighbour exists.

    Coordinates are accepted only with an explicit, non-``unknown``
    ``location_source``, so a guessed latitude cannot be stored.
    """
    if category not in CATEGORY_DEPARTMENT:
        return {"error": f"Unknown category: {category}"}
    if severity not in ("low", "medium", "high"):
        severity = "medium"
    if (latitude is None) != (longitude is None):
        return {"error": "latitude and longitude must be provided together"}
    if latitude is not None and location_source in (None, "", "unknown"):
        return {
            "error": (
                "Coordinates require an explicit location_source "
                "(device_gps, citizen_entered or seeded_demo_data)."
            )
        }
    if latitude is None:
        location_source = "unknown"

    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        complaint = Complaint(
            ticket_id=_next_ticket_id(db, now),
            category=category,
            department=CATEGORY_DEPARTMENT[category],
            severity=severity,
            language=language if language in ("kn", "te", "hi", "en") else "en",
            is_code_mixed=bool(is_code_mixed),
            raw_transcript=raw_transcript,
            summary_en=summary_en,
            latitude=latitude,
            longitude=longitude,
            location_source=location_source,
            location_text=location_text,
            ward=ward,
            status="draft_created",
            status_history=[
                {
                    "status": "draft_created",
                    "at": now.isoformat(),
                    "note": "Draft raised from a voice conversation",
                    "actor": "nammavoice-agent",
                }
            ],
            submission_channel=SUBMISSION_CHANNEL,
            contact_phone=contact_phone,
            stt_model=stt_model,
            agent_model=agent_model,
            agent_thinking=agent_thinking or [],
            created_at=now,
            updated_at=now,
        )
        db.add(complaint)
        db.flush()

        cluster = clustering.attach_to_cluster(db, complaint)
        cluster_id = cluster.id if cluster else None
        cluster_members = cluster.member_count if cluster else 0
        db.commit()

        return {
            "ticket_id": complaint.ticket_id,
            "complaint_id": complaint.id,
            "category": complaint.category,
            "department": complaint.department,
            "status": complaint.status,
            "submission_channel": SUBMISSION_CHANNEL,
            "has_coordinates": complaint.latitude is not None,
            "duplicate_cluster_id": cluster_id,
            "duplicate_cluster_size": cluster_members,
            "note": (
                "Draft created locally. It has not been filed into any government "
                "portal; NammaVoice has no authorised portal API."
            ),
        }


def get_complaint_status(ticket_id: str) -> dict[str, Any]:
    """Read one ticket by its NammaVoice ticket id."""
    with SessionLocal() as db:
        complaint = db.query(Complaint).filter(Complaint.ticket_id == ticket_id).one_or_none()
        if complaint is None:
            return {"found": False, "ticket_id": ticket_id}
        return {
            "found": True,
            "ticket_id": complaint.ticket_id,
            "category": complaint.category,
            "department": complaint.department,
            "status": complaint.status,
            "severity": complaint.severity,
            "summary_en": complaint.summary_en,
            "location_text": complaint.location_text,
            "ward": complaint.ward,
            "submission_channel": complaint.submission_channel,
            "status_history": complaint.status_history,
            "duplicate_of": complaint.is_duplicate_of,
            "created_at": complaint.created_at.isoformat(),
            "updated_at": complaint.updated_at.isoformat(),
        }


def list_recent_complaints(
    category: str | None = None,
    status: str | None = None,
    limit: int = 10,
) -> dict[str, Any]:
    """Recent tickets, newest first.  For dashboards and ops questions."""
    limit = max(1, min(int(limit), 50))
    with SessionLocal() as db:
        query = db.query(Complaint)
        if category:
            query = query.filter(Complaint.category == category)
        if status:
            query = query.filter(Complaint.status == status)
        rows = query.order_by(Complaint.created_at.desc()).limit(limit).all()
        return {
            "count": len(rows),
            "complaints": [
                {
                    "ticket_id": row.ticket_id,
                    "category": row.category,
                    "department": row.department,
                    "status": row.status,
                    "severity": row.severity,
                    "summary_en": row.summary_en,
                    "ward": row.ward,
                    "created_at": row.created_at.isoformat(),
                }
                for row in rows
            ],
        }


def list_duplicate_clusters(only_unmerged: bool = True) -> dict[str, Any]:
    """Clusters of tickets that sit within 30 m of each other."""
    with SessionLocal() as db:
        query = db.query(ComplaintCluster)
        if only_unmerged:
            query = query.filter(ComplaintCluster.merged.is_(False))
        clusters = query.order_by(ComplaintCluster.created_at.desc()).all()
        return {
            "count": len(clusters),
            "clusters": [
                {
                    "cluster_id": cluster.id,
                    "category": cluster.category,
                    "department": cluster.department,
                    "member_count": cluster.member_count,
                    "radius_meters": cluster.radius_meters,
                    "primary_complaint_id": cluster.primary_complaint_id,
                    "merged": cluster.merged,
                }
                for cluster in clusters
            ],
        }


TOOL_IMPLEMENTATIONS = {
    "list_civic_categories": list_civic_categories,
    "find_duplicate_complaints": find_duplicate_complaints,
    "create_civic_complaint": create_civic_complaint,
    "get_complaint_status": get_complaint_status,
    "list_recent_complaints": list_recent_complaints,
    "list_duplicate_clusters": list_duplicate_clusters,
}


# ----------------------------------------------------------------------
# JSON Schemas, shared by the MCP server and the OpenRouter tool loop.
# ----------------------------------------------------------------------
_CATEGORY_ENUM = list(CATEGORY_DEPARTMENT)

TOOL_SCHEMAS: list[dict[str, Any]] = [
    {
        "name": "list_civic_categories",
        "description": (
            "List the three civic categories NammaVoice can file, what each one "
            "covers, and the department that owns it. Call this before classifying."
        ),
        "parameters": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "find_duplicate_complaints",
        "description": (
            "Find live tickets of the same category within a radius (default 30 "
            "metres) of a point. Only call this when real coordinates are known."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "category": {"type": "string", "enum": _CATEGORY_ENUM},
                "latitude": {"type": "number"},
                "longitude": {"type": "number"},
                "radius_meters": {"type": "number"},
            },
            "required": ["category", "latitude", "longitude"],
        },
    },
    {
        "name": "create_civic_complaint",
        "description": (
            "Create a draft civic ticket. Pass only what the citizen actually "
            "said. Never pass latitude or longitude that you inferred: the "
            "server supplies device coordinates itself."
        ),
        "parameters": {
            "type": "object",
            "properties": {
                "category": {"type": "string", "enum": _CATEGORY_ENUM},
                "summary_en": {
                    "type": "string",
                    "description": "One or two factual sentences in English.",
                },
                "raw_transcript": {
                    "type": "string",
                    "description": "The citizen utterance, verbatim.",
                },
                "language": {"type": "string", "enum": ["kn", "te", "hi", "en"]},
                "severity": {"type": "string", "enum": ["low", "medium", "high"]},
                "location_text": {
                    "type": "string",
                    "description": "The place exactly as the citizen described it.",
                },
                "ward": {"type": "string"},
                "contact_phone": {"type": "string"},
                "is_code_mixed": {"type": "boolean"},
            },
            "required": ["category", "summary_en", "raw_transcript"],
        },
    },
    {
        "name": "get_complaint_status",
        "description": "Read one ticket by its NammaVoice ticket id, for example NV-20260101-0003.",
        "parameters": {
            "type": "object",
            "properties": {"ticket_id": {"type": "string"}},
            "required": ["ticket_id"],
        },
    },
    {
        "name": "list_recent_complaints",
        "description": "List recent tickets, newest first, optionally filtered by category or status.",
        "parameters": {
            "type": "object",
            "properties": {
                "category": {"type": "string", "enum": _CATEGORY_ENUM},
                "status": {"type": "string", "enum": list(VERIFIED_STATUSES)},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50},
            },
            "required": [],
        },
    },
    {
        "name": "list_duplicate_clusters",
        "description": "List 30-metre duplicate clusters awaiting an administrator decision.",
        "parameters": {
            "type": "object",
            "properties": {"only_unmerged": {"type": "boolean"}},
            "required": [],
        },
    },
]

# Tools the citizen-facing agent is allowed to call.  Reading other citizens
# tickets wholesale is an administrator action, not a conversational one.
AGENT_TOOL_NAMES = (
    "list_civic_categories",
    "find_duplicate_complaints",
    "create_civic_complaint",
    "get_complaint_status",
)


def openai_tool_specs(names: tuple[str, ...] | None = None) -> list[dict[str, Any]]:
    """TOOL_SCHEMAS in the OpenAI / OpenRouter function-calling shape."""
    allowed = names or tuple(TOOL_IMPLEMENTATIONS)
    return [
        {
            "type": "function",
            "function": {
                "name": spec["name"],
                "description": spec["description"],
                "parameters": spec["parameters"],
            },
        }
        for spec in TOOL_SCHEMAS
        if spec["name"] in allowed
    ]


def call_tool(name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """Run a tool by name with a dict of arguments."""
    implementation = TOOL_IMPLEMENTATIONS.get(name)
    if implementation is None:
        return {"error": f"Unknown tool: {name}"}
    try:
        return implementation(**(arguments or {}))
    except TypeError as exc:
        return {"error": f"Bad arguments for {name}: {exc}"}
    except Exception as exc:  # pragma: no cover - defensive
        return {"error": f"{name} failed: {type(exc).__name__}: {exc}"}


# ----------------------------------------------------------------------
# stdio MCP server
# ----------------------------------------------------------------------
def build_mcp_server():
    """Build the FastMCP server.  Imported lazily so the API never needs MCP."""
    from mcp.server.fastmcp import FastMCP

    mcp = FastMCP(
        "nammavoice",
        instructions=(
            "Civic ticket tools for NammaVoice (Bengaluru voice-first civic "
            "intake). Three categories only: pothole_road_damage, "
            "garbage_overflow, streetlight_failure. Never invent coordinates, "
            "landmarks, ticket ids or portal acknowledgements. Every ticket is "
            f"filed through: {SUBMISSION_CHANNEL}."
        ),
    )

    for spec in TOOL_SCHEMAS:
        implementation = TOOL_IMPLEMENTATIONS[spec["name"]]
        mcp.add_tool(implementation, name=spec["name"], description=spec["description"])

    @mcp.resource("nammavoice://rules")
    def civic_rules() -> str:
        """The guardrails this server enforces, as JSON."""
        return json.dumps(
            {
                "categories": CATEGORY_DEPARTMENT,
                "verified_statuses": list(VERIFIED_STATUSES),
                "submission_channel": SUBMISSION_CHANNEL,
                "duplicate_radius_meters": settings.duplicate_radius_meters,
                "never": [
                    "invent GPS coordinates",
                    "invent landmarks",
                    "invent ticket ids",
                    "claim a government portal acknowledged a ticket",
                ],
            },
            indent=2,
        )

    return mcp


def main() -> None:
    build_mcp_server().run()


if __name__ == "__main__":
    main()
