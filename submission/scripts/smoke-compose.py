"""Smoke-test a fresh, key-free NammaVoice Compose instance."""

import argparse
import io
import json
import re
import wave
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen


def request(base, path, *, expected=200, payload=None, body=None, content_type=None):
    if payload is not None:
        body = json.dumps(payload).encode()
        content_type = "application/json"
    headers = {"Content-Type": content_type} if content_type else {}
    request = Request(base + path, data=body, headers=headers)
    try:
        response = urlopen(request, timeout=20)
    except HTTPError as error:
        response = error
    with response:
        assert response.status == expected, f"{path}: HTTP {response.status}, expected {expected}"
        data = response.read()
        if response.headers.get_content_type() == "application/json":
            return json.loads(data)
        return data


def multipart(field, name, content_type, data):
    boundary = "NammaVoiceSmokeTest"
    header = (
        f'--{boundary}\r\nContent-Disposition: form-data; name="{field}"; '
        f'filename="{name}"\r\nContent-Type: {content_type}\r\n\r\n'
    ).encode()
    return header + data + f"\r\n--{boundary}--\r\n".encode(), f"multipart/form-data; boundary={boundary}"


def check(base):
    html = request(base, "/").decode()
    assert "<title>NammaVoice" in html, "Port 3000 did not serve NammaVoice"
    bundle = re.search(r'<script type="module"[^>]*src="([^"]+)"', html)
    assert bundle, "The built app has no JavaScript entry point"
    bundle_path = urlsplit(urljoin(base + "/", bundle.group(1))).path
    assert b"NammaVoice" in request(base, bundle_path), "The app bundle did not load"

    health = request(base, "/api/health")
    assert health["status"] == "ok" and health["database"] == {"backend": "sqlite", "ephemeral": False}
    assert health["media_storage"] == "local"
    assert all(not health[key]["enabled"] for key in ("stt", "tts", "agent"))
    assert "/api/openapi.json" in request(base, "/api/docs").decode()
    assert "/voice/chat" in request(base, "/api/openapi.json")["paths"]

    stats = request(base, "/api/complaints/stats")
    assert stats["total"] == 10 and stats["open_clusters"] >= 1
    clusters = request(base, "/api/clusters?merged=false")
    assert any(cluster["category"] == "pothole_road_damage" and cluster["member_count"] >= 2 for cluster in clusters)

    with io.BytesIO() as sample:
        with wave.open(sample, "wb") as wav:
            wav.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
            wav.writeframes(b"\x00" * 1600)
        audio = sample.getvalue()
    body, header = multipart("file", "silence.wav", "audio/wav", audio)
    error = request(base, "/api/voice/transcribe", expected=503, body=body, content_type=header)
    assert "key" in error["detail"].lower()
    error = request(base, "/api/voice/respond", expected=503, payload={"text": "Hello", "language": "en"})
    assert "key" in error["detail"].lower()

    seeded_ids = [row["ticket_id"] for row in request(base, "/api/complaints")]
    payload = {"transcript": "There is a pothole near Indiranagar BDA Complex", "language": "en"}
    with ThreadPoolExecutor(max_workers=4) as pool:
        runs = [pool.submit(request, base, "/api/voice/chat", payload=payload) for _ in range(4)]
        results = [run.result() for run in runs]
    tickets = [result["complaint"] for result in results]
    assert all(result["agent_available"] is False and result["notice"] for result in results)
    assert len({ticket["ticket_id"] for ticket in tickets}) == len(tickets)
    for ticket in tickets:
        ticket_id = ticket["ticket_id"]
        prefix, suffix = ticket_id.rsplit("-", 1)
        seeded_suffixes = [int(known.rsplit("-", 1)[1]) for known in seeded_ids if known.startswith(prefix + "-")]
        assert int(suffix) > max(seeded_suffixes, default=0), "Ticket reused a gapped sequence"
        assert ticket["department"] == "road_infrastructure"
        assert "Simulated Administrative Updates" in ticket["submission_channel"]
        assert request(base, f"/api/complaints/ticket/{ticket_id}")["id"] == ticket["id"]
    return tickets[0]["ticket_id"]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://localhost:3000")
    parser.add_argument("--ticket", help="Check a previously created ticket after a Compose restart")
    args = parser.parse_args()
    base = args.url.rstrip("/")
    if args.ticket:
        assert request(base, f"/api/complaints/ticket/{args.ticket}")["ticket_id"] == args.ticket
        print(f"Persisted ticket {args.ticket}")
    else:
        print(f"Key-free Compose smoke test passed. Ticket {check(base)}")
