from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any, Dict

import psutil
import torch
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.core.config import BASE_DIR
from app.db.models import CameraConfig, SystemHealth
from app.services.vision_service import vision_engine


def collect_system_health(db: Session, active_ws_clients: int = 0, persist: bool = False) -> Dict[str, Any]:
    """Collect real OS, GPU, SQLite DB, YOLO weights, and camera feed health diagnostics."""
    cpu_pct = float(psutil.cpu_percent(interval=0.1))
    mem = psutil.virtual_memory()
    disk = shutil.disk_usage(BASE_DIR)
    disk_free_gb = round(disk.free / (1024 ** 3), 2)

    cuda_available = bool(torch.cuda.is_available())
    gpu_name = torch.cuda.get_device_name(0) if cuda_available else "CPU Execution (PyTorch CPU build)"

    db_status = "connected"
    try:
        db.execute(text("SELECT 1"))
    except Exception:
        db_status = "error"

    primary_cam = db.query(CameraConfig).filter(CameraConfig.source_type == "webcam").first()
    camera_connected = bool(primary_cam.is_connected) if primary_cam else False

    weights_exists = Path(vision_engine.model_info["weights_path"]).exists()
    model_loaded = vision_engine.is_loaded or weights_exists

    status = "healthy"
    if db_status != "connected" or not weights_exists:
        status = "degraded"

    if persist:
        rec = SystemHealth(
            cpu_pct=cpu_pct,
            memory_pct=float(mem.percent),
            disk_free_gb=disk_free_gb,
            gpu_available=cuda_available,
            gpu_name=gpu_name,
            backend_status=status,
            db_status=db_status,
            model_loaded=vision_engine.is_loaded,
            camera_connected=camera_connected,
            internet_offline_ready=weights_exists,
            active_ws_clients=active_ws_clients,
        )
        db.add(rec)
        db.commit()

    return {
        "backend_status": status,
        "db_status": db_status,
        "cpu_pct": round(cpu_pct, 1),
        "memory_pct": round(float(mem.percent), 1),
        "memory_used_gb": round(mem.used / (1024 ** 3), 2),
        "memory_total_gb": round(mem.total / (1024 ** 3), 2),
        "disk_free_gb": disk_free_gb,
        "gpu_available": cuda_available,
        "gpu_name": gpu_name,
        "model_loaded": vision_engine.is_loaded,
        "weights_cached_locally": weights_exists,
        "internet_offline_ready": weights_exists,
        "camera_connected": camera_connected,
        "active_ws_clients": active_ws_clients,
        "model_info": vision_engine.model_info,
    }
