from __future__ import annotations

import json
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator_or_admin
from app.core.config import DATASETS_DIR, ML_DIR, WEIGHTS_DIR
from app.db.database import get_db
from app.db.models import ModelVersion, User
from app.services.vision_service import vision_engine


router = APIRouter(prefix="/models", tags=["ML Models & Dataset Pipeline"])


class ActivateModelRequest(BaseModel):
    version_tag: str = Field(..., min_length=2, max_length=64)


@router.get("", summary="List registered YOLO model versions, active weights, and dataset pipeline status")
def list_models(
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    models = db.query(ModelVersion).order_by(ModelVersion.created_at.desc()).all()
    weights_files = [p.name for p in WEIGHTS_DIR.glob("*.pt")] if WEIGHTS_DIR.exists() else []
    dataset_dirs = [p.name for p in DATASETS_DIR.iterdir() if p.is_dir()] if DATASETS_DIR.exists() else []
    eval_report_path = ML_DIR / "evaluation_report.json"
    eval_report = None
    if eval_report_path.exists():
        try:
            eval_report = json.loads(eval_report_path.read_text(encoding="utf-8"))
        except Exception:
            eval_report = None

    return {
        "runtime_model": vision_engine.model_info,
        "available_weight_files": weights_files,
        "available_datasets": dataset_dirs,
        "latest_evaluation_report": eval_report,
        "models": [
            {
                "id": m.id,
                "name": m.name,
                "version_tag": m.version_tag,
                "weights_path": m.weights_path,
                "weights_exist": Path(m.weights_path).exists(),
                "dataset_name": m.dataset_name,
                "classes": json.loads(m.classes_json or "[]"),
                "is_active": m.is_active,
                "is_custom_trained": m.is_custom_trained,
                "precision_val": m.precision_val,
                "recall_val": m.recall_val,
                "map50": m.map50,
                "map50_95": m.map50_95,
                "avg_fps": m.avg_fps,
                "avg_latency_ms": m.avg_latency_ms,
                "counting_error_pct": m.counting_error_pct,
                "notes": m.notes,
                "created_at": m.created_at.isoformat(),
            }
            for m in models
        ],
    }


@router.post("/activate", summary="Switch active YOLO model version used for inference")
def activate_model(
    payload: ActivateModelRequest,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    target = db.query(ModelVersion).filter(ModelVersion.version_tag == payload.version_tag).first()
    if not target:
        raise HTTPException(status_code=404, detail="Model version not found.")
    if not Path(target.weights_path).exists():
        raise HTTPException(status_code=400, detail=f"Weights file missing on disk: {target.weights_path}")

    for m in db.query(ModelVersion).all():
        m.is_active = (m.id == target.id)
    db.commit()

    vision_engine.ensure_loaded(
        weights_path=target.weights_path,
        version_tag=target.version_tag,
        is_custom_trained=target.is_custom_trained,
    )
    return {"activated": target.version_tag, "runtime_model": vision_engine.model_info}
