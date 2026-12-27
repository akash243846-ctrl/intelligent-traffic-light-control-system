from __future__ import annotations

import os
import secrets
from pathlib import Path
from typing import List, Optional
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parents[2]
ML_DIR = BASE_DIR / "ml"
WEIGHTS_DIR = ML_DIR / "weights"
DATASETS_DIR = ML_DIR / "datasets"
RUNTIME_SECRET_FILE = BASE_DIR / ".runtime_secret"


def _load_or_create_secret() -> str:
    env_secret = os.getenv("SMARTFLOW_SECRET_KEY")
    if env_secret and len(env_secret) >= 32:
        return env_secret
    if RUNTIME_SECRET_FILE.exists():
        stored = RUNTIME_SECRET_FILE.read_text(encoding="utf-8").strip()
        if len(stored) >= 32:
            return stored
    generated = secrets.token_urlsafe(48)
    RUNTIME_SECRET_FILE.write_text(generated, encoding="utf-8")
    return generated


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="SMARTFLOW_",
        env_file=str(BASE_DIR / ".env"),
        extra="ignore",
    )

    app_name: str = "SMARTFLOW AI - Intelligent Traffic Light Control System"
    app_version: str = "1.0.0"
    api_prefix: str = "/api/v1"

    database_url: str = f"sqlite:///{(BASE_DIR / 'smartflow.db').as_posix()}"
    secret_key: str = _load_or_create_secret()
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 720

    cors_origins: List[str] = [
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
        "http://localhost:8000",
        "http://127.0.0.1:8000",
    ]
    cors_origin_regex: Optional[str] = r"https://.*\.vercel\.app"

    default_model_weights: str = str(WEIGHTS_DIR / "yolo11n.pt")
    default_confidence: float = 0.35
    default_iou: float = 0.45
    default_imgsz: int = 416

    # Local-only privacy defaults (Limitation 17)
    store_raw_frames_by_default: bool = False
    offline_mode_supported: bool = True

    # Initial bootstrap credentials for local minor-project evaluation (override via SMARTFLOW_BOOTSTRAP_ADMIN_PASSWORD)
    bootstrap_admin_username: str = "admin"
    bootstrap_admin_password: str = os.getenv("SMARTFLOW_BOOTSTRAP_ADMIN_PASSWORD", "SmartFlow@2026")
    bootstrap_operator_username: str = "operator"
    bootstrap_operator_password: str = os.getenv("SMARTFLOW_BOOTSTRAP_OPERATOR_PASSWORD", "Operator@2026")


settings = Settings()
