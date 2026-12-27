from __future__ import annotations

import json
from typing import Any, Dict

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator_or_admin
from app.api.routes.monitoring import active_ws_connections
from app.db.database import get_db
from app.db.models import SystemHealth, SystemSetting, User
from app.services.health_service import collect_system_health


router = APIRouter(prefix="/system", tags=["System Health & Settings"])


class SettingUpdateRequest(BaseModel):
    value: Dict[str, Any]


@router.get("/health", summary="Real-time backend, database, CPU/RAM/GPU, camera, and offline readiness status")
def system_health(
    persist: bool = False,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    return collect_system_health(db, active_ws_clients=len(active_ws_connections), persist=persist)


@router.get("/health/public", summary="Lightweight unauthenticated liveness check for startup scripts")
def public_liveness():
    return {"status": "ok", "service": "SMARTFLOW AI Backend"}


@router.get("/health/history", summary="List historical system health records from SQLite")
def system_health_history(
    limit: int = 30,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    rows = db.query(SystemHealth).order_by(SystemHealth.recorded_at.desc()).limit(min(100, limit)).all()
    return [
        {
            "id": r.id,
            "cpu_pct": r.cpu_pct,
            "memory_pct": r.memory_pct,
            "disk_free_gb": r.disk_free_gb,
            "gpu_available": r.gpu_available,
            "gpu_name": r.gpu_name,
            "backend_status": r.backend_status,
            "model_loaded": r.model_loaded,
            "camera_connected": r.camera_connected,
            "recorded_at": r.recorded_at.isoformat(),
        }
        for r in rows
    ]


@router.get("/settings", summary="Retrieve configurable thresholds, privacy defaults, and cost estimator parameters")
def get_settings(
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    rows = db.query(SystemSetting).all()
    out = {}
    for r in rows:
        try:
            out[r.key] = {
                "value": json.loads(r.value_json),
                "description": r.description,
                "updated_at": r.updated_at.isoformat(),
            }
        except Exception:
            pass
    return out


@router.put("/settings/{key}", summary="Update a system configuration key")
def update_setting(
    key: str,
    payload: SettingUpdateRequest,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    row = db.query(SystemSetting).filter(SystemSetting.key == key).first()
    if not row:
        raise HTTPException(status_code=404, detail=f"Setting '{key}' not found.")
    row.value_json = json.dumps(payload.value)
    db.commit()
    return {"updated": True, "key": key, "value": payload.value}
