"""Application settings for NammaVoice.

Secrets come from ``backend/.env`` (never committed).  The settings object
exposes *detection* helpers so the rest of the app can degrade gracefully when
a key is absent: the API keeps working and clearly reports which capability is
offline instead of inventing results.
"""

from __future__ import annotations

import os
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field, computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict

# The single public, non-negotiable description of how NammaVoice reaches a
# municipal body.  Every ticket carries it verbatim.
SUBMISSION_CHANNEL = "NammaVoice Verified Demo Bridge (Simulated Administrative Updates)"

# Paths are resolved from this file, not from the shell working directory, so
# the app behaves the same whether it is started from backend/, from the repo
# root, or by a process manager.
BACKEND_DIR = Path(__file__).resolve().parents[1]

# The three MVP civic categories and the department that owns each one.
CATEGORY_DEPARTMENT: dict[str, str] = {
    "pothole_road_damage": "road_infrastructure",
    "garbage_overflow": "sanitation",
    "streetlight_failure": "electrical",
}

SUPPORTED_LANGUAGES: tuple[str, ...] = ("kn", "te", "hi", "en")

VERIFIED_STATUSES: tuple[str, ...] = (
    "draft_created",
    "submitted_successfully",
    "acknowledgement_received",
    "under_review",
    "resolved",
)


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: Literal["development", "staging", "production"] = "development"
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # --- Bodhan AI speech ---
    bodhan_base_url: str = "https://api.bodhan.ai/v1"
    bodhan_api_key: str = ""
    bodhan_stt_api_key: str = ""
    bodhan_tts_api_key: str = ""
    bodhan_stt_model: str = "indic-transcribe"
    bodhan_tts_model: str = "indic-speak"
    # A Bodhan key can be scoped to a subset of models.  When the key in use is
    # not allowed to reach indic-speak, set this to false: the UI then speaks
    # replies with the browser voice instead of calling an endpoint that will
    # refuse, and /health reports the real state.
    bodhan_tts_enabled: bool = True

    # --- OpenRouter reasoning agent ---
    openrouter_base_url: str = "https://openrouter.ai/api/v1"
    openrouter_api_key: str = ""
    openrouter_model: str = "google/gemma-4-31b-it"
    openrouter_thinking: bool = True

    # --- Storage ---
    database_url: str = ""

    # --- Civic rules ---
    duplicate_radius_meters: float = Field(default=30.0, gt=0)

    # ------------------------------------------------------------------
    # Key detection: resolve a per-service key, falling back to the shared one.
    # ------------------------------------------------------------------
    @computed_field  # type: ignore[prop-decorator]
    @property
    def stt_key(self) -> str:
        return (self.bodhan_stt_api_key or self.bodhan_api_key).strip()

    @computed_field  # type: ignore[prop-decorator]
    @property
    def tts_key(self) -> str:
        return (self.bodhan_tts_api_key or self.bodhan_api_key).strip()

    @property
    def stt_enabled(self) -> bool:
        return bool(self.stt_key)

    @property
    def tts_enabled(self) -> bool:
        return bool(self.tts_key) and self.bodhan_tts_enabled

    @property
    def agent_enabled(self) -> bool:
        return bool(self.openrouter_api_key.strip())

    @property
    def cors_origin_list(self) -> list[str]:
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def effective_database_url(self) -> str:
        """PostgreSQL when configured, otherwise a local SQLite file."""
        if self.database_url.strip():
            return self.database_url.strip()
        if self.read_only_filesystem:
            # Serverless platforms ship a read-only bundle with a writable
            # /tmp. The database is therefore per-instance and short-lived,
            # which is fine for a public demo and wrong for real tickets: set
            # DATABASE_URL to a PostgreSQL + PostGIS instance for that.
            tmp = Path(tempfile.gettempdir()) / "nammavoice.db"
            return f"sqlite+pysqlite:///{tmp.as_posix()}"
        return f"sqlite+pysqlite:///{(BACKEND_DIR / 'nammavoice.db').as_posix()}"

    @property
    def read_only_filesystem(self) -> bool:
        """True on Vercel and similar serverless runtimes."""
        return bool(os.environ.get("VERCEL") or os.environ.get("AWS_LAMBDA_FUNCTION_NAME"))

    @property
    def ephemeral_storage(self) -> bool:
        """True when the data will not survive the instance."""
        return self.read_only_filesystem and not self.database_url.strip()

    @property
    def is_postgres(self) -> bool:
        return self.effective_database_url.startswith(("postgresql", "postgres"))

    def capability_report(self) -> dict[str, object]:
        """Safe-to-log capability summary.  Never contains key material."""
        return {
            "stt": {"enabled": self.stt_enabled, "model": self.bodhan_stt_model},
            "tts": {"enabled": self.tts_enabled, "model": self.bodhan_tts_model},
            "agent": {
                "enabled": self.agent_enabled,
                "model": self.openrouter_model,
                "thinking": self.openrouter_thinking,
            },
            "database": {
                "backend": "postgresql+postgis" if self.is_postgres else "sqlite",
                "ephemeral": self.ephemeral_storage,
            },
            "submission_channel": SUBMISSION_CHANNEL,
            "duplicate_radius_meters": self.duplicate_radius_meters,
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
