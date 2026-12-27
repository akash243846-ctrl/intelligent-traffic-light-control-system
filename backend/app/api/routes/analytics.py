from __future__ import annotations

from typing import Optional
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.database import get_db
from app.db.models import DetectionEvent, User
from app.services.coordination_service import compute_corridor_coordination
from app.services.prediction_service import forecast_lane_demand
from app.services.report_service import build_analytics_summary


router = APIRouter(prefix="/analytics", tags=["Analytics, Prediction & Coordination"])


@router.get("/summary", summary="Get traffic counts, class distribution, wait times, and congestion trends")
def analytics_summary(
    junction_id: Optional[int] = Query(default=None),
    limit: int = Query(default=120, ge=10, le=500),
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    return build_analytics_summary(db, junction_id=junction_id, limit=limit)


@router.get("/detections", summary="List recent real YOLO vehicle detection records from SQLite")
def recent_detections(
    junction_id: Optional[int] = Query(default=None),
    vehicle_class: Optional[str] = Query(default=None),
    limit: int = Query(default=60, ge=1, le=250),
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    q = db.query(DetectionEvent)
    if junction_id is not None:
        q = q.filter(DetectionEvent.junction_id == junction_id)
    if vehicle_class:
        q = q.filter(DetectionEvent.vehicle_class == vehicle_class)
    rows = q.order_by(DetectionEvent.created_at.desc()).limit(limit).all()
    return [
        {
            "id": r.id,
            "junction_id": r.junction_id,
            "lane_direction": r.lane_direction,
            "source_type": r.source_type,
            "frame_index": r.frame_index,
            "vehicle_class": r.vehicle_class,
            "track_id": r.track_id,
            "confidence": r.confidence,
            "counted_crossing": r.counted_crossing,
            "inference_ms": r.inference_ms,
            "model_version": r.model_version,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.get("/predict", summary="Statistical EWMA + Trend traffic demand forecast from stored history")
def predict_traffic(
    junction_id: int = Query(default=1),
    lane_direction: str = Query(default="North", pattern="^(North|South|East|West)$"),
    horizon_steps: int = Query(default=6, ge=1, le=12),
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    return forecast_lane_demand(
        db=db,
        junction_id=junction_id,
        lane_direction=lane_direction,
        horizon_steps=horizon_steps,
    )


@router.get("/coordination", summary="Multi-junction green-wave offset simulation")
def corridor_coordination(
    platoon_speed_kmh: float = Query(default=40.0, ge=15.0, le=80.0),
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    return compute_corridor_coordination(db=db, platoon_speed_kmh=platoon_speed_kmh)
