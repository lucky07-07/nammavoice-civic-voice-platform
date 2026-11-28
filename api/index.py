"""Vercel serverless entry point.

Vercel serves this file for every ``/api/*`` request with the original path
intact, so the FastAPI app is mounted under ``/api`` by an outer Starlette
app. Mounting strips the prefix, which keeps the routes identical to a local
run: ``/api/health`` here is ``/health`` in development.

Storage note: without ``DATABASE_URL`` the app falls back to SQLite in
``/tmp``, which is per-instance and disappears when the instance is recycled.
That is deliberate for a public demo — it reseeds itself on a cold start and
``/api/health`` reports ``"ephemeral": true``. Point ``DATABASE_URL`` at
PostgreSQL + PostGIS for anything that must persist.
"""

from pathlib import Path
import sys

from starlette.applications import Starlette
from starlette.routing import Mount

# The backend package lives beside this file, not on the default path.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

from app.main import app as nammavoice_api, bootstrap  # noqa: E402

# A mounted sub-application never receives lifespan events, and the serverless
# adapter may not emit them at all, so the database is prepared here, at cold
# start, rather than being left to a startup hook that will not fire.
bootstrap()

app = Starlette(routes=[Mount("/api", app=nammavoice_api)])
