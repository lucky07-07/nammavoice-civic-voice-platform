"""Seed the database with six demo tickets, two of which form a 30 m cluster.

Run with::

    python -m app.seed          # seed if empty
    python -m app.seed --reset  # drop the rows and seed again

Everything here is demo data and says so: every row carries
``location_source="seeded_demo_data"`` and the standard simulated submission
channel.  None of it is a real citizen report, and none of the coordinates
came from a live device.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone

from .config import CATEGORY_DEPARTMENT, SUBMISSION_CHANNEL
from .database import SessionLocal, init_db
from .models import Complaint, ComplaintCluster
from .services import clustering

# Approximate coordinates for well-known Bengaluru localities, used only as
# demo plot points.  The last two sit about 18 m apart on the same stretch of
# road, which is what produces the duplicate cluster.
SEED_ROWS: list[dict] = [
    {
        "ticket_suffix": "0001",
        "category": "pothole_road_damage",
        "severity": "high",
        "language": "te",
        "is_code_mixed": True,
        "raw_transcript": (
            "Anna, Indiranagar BDA Complex daggara road meeda pedda pothole undi, "
            "water fill ayyindi. Night ki chala danger."
        ),
        "summary_en": (
            "Pothole or road damage reported at: Indiranagar BDA Complex daggara "
            "road meeda. Citizen says it has filled with water and is dangerous at night."
        ),
        "location_text": "Indiranagar BDA Complex daggara road meeda",
        "ward": "Indiranagar",
        "latitude": 12.97116,
        "longitude": 77.64075,
        "status": "under_review",
        "age_hours": 54,
    },
    {
        "ticket_suffix": "0002",
        "category": "garbage_overflow",
        "severity": "medium",
        "language": "kn",
        "is_code_mixed": True,
        "raw_transcript": (
            "ನಮ್ಮ area ನಲ್ಲಿ garbage ತುಂಬಾ ಇದೆ, Jayanagar 4th Block bus stop "
            "ಹತ್ತಿರ, please complaint register ಮಾಡಿ."
        ),
        "summary_en": (
            "Garbage overflow reported at: Jayanagar 4th Block bus stop ಹತ್ತಿರ. "
            "Citizen asks for the bin to be cleared."
        ),
        "location_text": "Jayanagar 4th Block bus stop ಹತ್ತಿರ",
        "ward": "Jayanagar",
        "latitude": 12.92847,
        "longitude": 77.58264,
        "status": "acknowledgement_received",
        "age_hours": 30,
    },
    {
        "ticket_suffix": "0003",
        "category": "streetlight_failure",
        "severity": "high",
        "language": "hi",
        "is_code_mixed": True,
        "raw_transcript": (
            "Bhaiya, HSR Layout Sector 2 ke 17th Main road par street light "
            "teen din se band hai, raat ko poora andhera rehta hai."
        ),
        "summary_en": (
            "Streetlight failure reported at: HSR Layout Sector 2 ke 17th Main "
            "road par. Citizen says the stretch has been dark for three nights."
        ),
        "location_text": "HSR Layout Sector 2 ke 17th Main road par",
        "ward": "HSR Layout",
        "latitude": 12.91214,
        "longitude": 77.64103,
        "status": "submitted_successfully",
        "age_hours": 12,
    },
    {
        "ticket_suffix": "0004",
        "category": "garbage_overflow",
        "severity": "low",
        "language": "en",
        "is_code_mixed": False,
        "raw_transcript": (
            "There is a garbage black spot near the Malleshwaram 8th Cross market "
            "entrance. It has been cleared now but it keeps coming back."
        ),
        "summary_en": (
            "Garbage overflow reported at: near the Malleshwaram 8th Cross market "
            "entrance. Citizen reports a recurring black spot."
        ),
        "location_text": "near the Malleshwaram 8th Cross market entrance",
        "ward": "Malleshwaram",
        "latitude": 13.00532,
        "longitude": 77.56921,
        "status": "resolved",
        "age_hours": 120,
    },
    # --- The 30 m duplicate cluster: two reports of the same pothole ---
    {
        "ticket_suffix": "0005",
        "category": "pothole_road_damage",
        "severity": "high",
        "language": "kn",
        "is_code_mixed": True,
        "raw_transcript": (
            "Whitefield Varthur road ನಲ್ಲಿ Siddapura junction ಹತ್ತಿರ ದೊಡ್ಡ ಗುಂಡಿ "
            "ಇದೆ, bike slip ಆಗುತ್ತಿದೆ."
        ),
        "summary_en": (
            "Pothole or road damage reported at: Whitefield Varthur road ನಲ್ಲಿ "
            "Siddapura junction ಹತ್ತಿರ. Citizen says two-wheelers are slipping."
        ),
        "location_text": "Whitefield Varthur road ನಲ್ಲಿ Siddapura junction ಹತ್ತಿರ",
        "ward": "Whitefield",
        "latitude": 12.94561,
        "longitude": 77.74012,
        "status": "submitted_successfully",
        "age_hours": 20,
    },
    {
        "ticket_suffix": "0006",
        "category": "pothole_road_damage",
        "severity": "medium",
        "language": "te",
        "is_code_mixed": True,
        "raw_transcript": (
            "Varthur road lo Siddapura signal pakkana road damage undi, auto "
            "drivers ki problem avutondi."
        ),
        "summary_en": (
            "Pothole or road damage reported at: Varthur road lo Siddapura signal "
            "pakkana. Citizen says auto drivers are affected."
        ),
        "location_text": "Varthur road lo Siddapura signal pakkana",
        "ward": "Whitefield",
        # About 18 m north-east of ticket 0005, inside the 30 m radius.
        "latitude": 12.94574,
        "longitude": 77.74023,
        "status": "draft_created",
        "age_hours": 3,
    },
]

SEED_ROWS += [
    {
        "ticket_suffix": "0007",
        "category": "streetlight_failure",
        "severity": "medium",
        "language": "en",
        "is_code_mixed": False,
        "raw_transcript": "The street light outside the Basavanagudi Bull Temple gate has been out for a week.",
        "summary_en": (
            "Streetlight failure reported at: outside the Basavanagudi Bull Temple "
            "gate. Citizen reports a week without light."
        ),
        "location_text": "outside the Basavanagudi Bull Temple gate",
        "ward": "Basavanagudi",
        "latitude": 12.94305,
        "longitude": 77.56724,
        "status": "resolved",
        "age_hours": 740,
    },
    {
        "ticket_suffix": "0008",
        "category": "pothole_road_damage",
        "severity": "medium",
        "language": "hi",
        "is_code_mixed": True,
        "raw_transcript": "Rajajinagar 1st Block ke main road par gaddha hai, do mahine se.",
        "summary_en": (
            "Pothole or road damage reported at: Rajajinagar 1st Block ke main road "
            "par. Citizen says it has been there for two months."
        ),
        "location_text": "Rajajinagar 1st Block ke main road par",
        "ward": "Rajajinagar",
        "latitude": 12.99143,
        "longitude": 77.55217,
        "status": "resolved",
        "age_hours": 1450,
    },
    {
        "ticket_suffix": "0009",
        "category": "garbage_overflow",
        "severity": "high",
        "language": "kn",
        "is_code_mixed": True,
        "raw_transcript": "Yelahanka New Town ನಲ್ಲಿ market ಹತ್ತಿರ ಕಸ ತುಂಬಾ ಇದೆ, ವಾಸನೆ ಬರುತ್ತಿದೆ.",
        "summary_en": (
            "Garbage overflow reported at: Yelahanka New Town ನಲ್ಲಿ market ಹತ್ತಿರ. "
            "Citizen reports a smell."
        ),
        "location_text": "Yelahanka New Town ನಲ್ಲಿ market ಹತ್ತಿರ",
        "ward": "Yelahanka",
        "latitude": 13.10073,
        "longitude": 77.59632,
        "status": "resolved",
        "age_hours": 2180,
    },
    {
        "ticket_suffix": "0010",
        "category": "pothole_road_damage",
        "severity": "high",
        "language": "te",
        "is_code_mixed": True,
        "raw_transcript": "Electronic City flyover kinda service road meeda gunta chala pedda ga undi.",
        "summary_en": (
            "Pothole or road damage reported at: Electronic City flyover kinda "
            "service road meeda. Citizen says it is very large."
        ),
        "location_text": "Electronic City flyover kinda service road meeda",
        "ward": "Electronic City",
        "latitude": 12.84521,
        "longitude": 77.66331,
        "status": "under_review",
        "age_hours": 2900,
    },
]

STATUS_PATH = (
    "draft_created",
    "submitted_successfully",
    "acknowledgement_received",
    "under_review",
    "resolved",
)

STATUS_NOTES = {
    "draft_created": "Draft raised from a voice conversation",
    "submitted_successfully": f"Routed to the department through: {SUBMISSION_CHANNEL}",
    "acknowledgement_received": "Simulated administrative acknowledgement recorded in the demo bridge",
    "under_review": "Department marked the ticket as under review",
    "resolved": "Department marked the work complete",
}


def _history(final_status: str, created_at: datetime) -> list[dict]:
    """Build a plausible status trail ending at the final status."""
    trail: list[dict] = []
    stop = STATUS_PATH.index(final_status)
    for index, status in enumerate(STATUS_PATH[: stop + 1]):
        at = created_at + timedelta(hours=index * 2)
        trail.append(
            {
                "status": status,
                "at": at.isoformat(),
                "note": STATUS_NOTES[status],
                "actor": "nammavoice-agent" if index == 0 else "demo-admin",
            }
        )
    return trail


def seed(reset: bool = False) -> dict[str, int]:
    init_db()
    now = datetime.now(timezone.utc)

    with SessionLocal() as db:
        if reset:
            db.query(Complaint).delete()
            db.query(ComplaintCluster).delete()
            db.commit()
        elif db.query(Complaint).count() > 0:
            existing = db.query(Complaint).count()
            clusters = db.query(ComplaintCluster).count()
            print(f"Database already has {existing} complaints; nothing seeded.")
            return {"complaints": existing, "clusters": clusters, "seeded": 0}

        created: list[Complaint] = []

        for row in SEED_ROWS:
            created_at = now - timedelta(hours=row["age_hours"])
            complaint = Complaint(
                ticket_id=f"NV-{created_at.strftime('%Y%m%d')}-{row['ticket_suffix']}",
                category=row["category"],
                department=CATEGORY_DEPARTMENT[row["category"]],
                severity=row["severity"],
                language=row["language"],
                is_code_mixed=row["is_code_mixed"],
                raw_transcript=row["raw_transcript"],
                summary_en=row["summary_en"],
                latitude=row["latitude"],
                longitude=row["longitude"],
                location_source="seeded_demo_data",
                location_text=row["location_text"],
                ward=row["ward"],
                status=row["status"],
                status_history=_history(row["status"], created_at),
                submission_channel=SUBMISSION_CHANNEL,
                stt_model="indic-transcribe",
                agent_model=None,
                agent_thinking=[],
                created_at=created_at,
                updated_at=created_at + timedelta(hours=1),
            )
            db.add(complaint)
            created.append(complaint)

        db.flush()

        # Cluster the rows the same way live intake would, so the demo cluster
        # is produced by the real 30 m rule rather than hand-written.
        for complaint in created:
            clustering.attach_to_cluster(db, complaint)
        db.commit()

        complaints = db.query(Complaint).count()
        clusters = db.query(ComplaintCluster).count()
        clustered = db.query(Complaint).filter(Complaint.cluster_id.is_not(None)).count()

    print(
        f"Seeded {len(created)} complaints. "
        f"Clusters: {clusters} (members: {clustered}). Total complaints: {complaints}."
    )
    return {"complaints": complaints, "clusters": clusters, "seeded": len(created)}


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed NammaVoice demo data.")
    parser.add_argument(
        "--reset", action="store_true", help="Delete existing complaints and clusters first."
    )
    seed(reset=parser.parse_args().reset)


if __name__ == "__main__":
    main()
