"""Database engine and session management.

Production target is PostgreSQL + PostGIS (see ``schema.sql``).  For local
development and demos the app transparently falls back to SQLite, in which
case the 30-metre duplicate search uses a Haversine computation in Python
instead of ``ST_DWithin``.
"""

from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    pass


def _engine_kwargs() -> dict:
    if settings.is_postgres:
        return {"pool_pre_ping": True, "future": True}
    return {
        "connect_args": {"check_same_thread": False},
        "pool_pre_ping": True,
        "future": True,
    }


engine = create_engine(settings.effective_database_url, **_engine_kwargs())

if not settings.is_postgres:

    @event.listens_for(engine, "connect")
    def _sqlite_pragmas(dbapi_connection, _record):  # pragma: no cover - driver hook
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False, future=True)


def postgis_available() -> bool:
    """True only when the live connection really has PostGIS installed."""
    if not settings.is_postgres:
        return False
    from sqlalchemy import text

    try:
        with engine.connect() as conn:
            return bool(conn.execute(text("SELECT PostGIS_Version()")).scalar())
    except Exception:
        return False


def init_db() -> None:
    from . import models  # noqa: F401  (register mappers)

    Base.metadata.create_all(bind=engine)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
