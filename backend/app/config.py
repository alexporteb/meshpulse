"""MeshPulse configuration loaded from environment variables."""
from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    APP_NAME: str = "MeshPulse"
    APP_VERSION: str = "1.0.0"
    DATA_DIR: str = "/data"
    DB_PATH: str = "/data/meshpulse.db"
    NODES_SEED_PATH: str = "/data/nodes.json"

    # Security
    TRUSTED_AUTH_HEADER: str = "X-Token-User-Name"
    REQUIRE_AUTH_HEADER: bool = True
    RATE_LIMIT_PER_MIN: int = 120
    MUTATE_RATE_LIMIT_PER_MIN: int = 30
    ALLOWED_ORIGIN: str = ""

    # SSH defaults
    SSH_KEY_PATH: str = "/run/secrets/ssh_key"
    SSH_DEFAULT_PORT: int = 22132
    SSH_DEFAULT_USER: str = "root"
    SSH_TIMEOUT: int = 10

    # Remnawave API (optional; auto-enriches topology and enables key/profile/host automation)
    REMNAWAVE_API_URL: str = ""
    REMNAWAVE_API_KEY: str = ""

    # Probes
    PROBE_INTERVAL_SEC: int = 20
    PROBE_TIMEOUT_SEC: float = 4.0


settings = Settings()
