from __future__ import annotations

import json
from typing import Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator_or_admin
from app.db.database import get_db
from app.db.models import CameraConfig, DensityHistory, Junction, SystemSetting, User
from app.services.density_service import DEFAULT_THRESHOLDS
from app.services.signal_service import signal_manager


router = APIRouter(prefix="/junctions", tags=["Junctions & Lanes"])


class JunctionCreate(BaseModel):
    code: str = Field(..., min_length=2, max_length=32)
    name: str = Field(..., min_length=3, max_length=128)
    location: str = Field(..., min_length=3, max_length=256)
    offset_seconds: int = Field(default=0, ge=0, le=180)
    cycle_seconds: int = Field(default=80, ge=40, le=180)
    min_green_seconds: int = Field(default=12, ge=5, le=45)
    max_green_seconds: int = Field(default=50, ge=20, le=120)
    amber_seconds: int = Field(default=3, ge=2, le=6)
    all_red_seconds: int = Field(default=2, ge=1, le=5)
    max_wait_seconds: int = Field(default=85, ge=30, le=180)


class JunctionUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=3, max_length=128)
    location: Optional[str] = Field(default=None, min_length=3, max_length=256)
    offset_seconds: Optional[int] = Field(default=None, ge=0, le=180)
    min_green_seconds: Optional[int] = Field(default=None, ge=5, le=45)
    max_green_seconds: Optional[int] = Field(default=None, ge=20, le=120)
    amber_seconds: Optional[int] = Field(default=None, ge=2, le=6)
    all_red_seconds: Optional[int] = Field(default=None, ge=1, le=5)
    max_wait_seconds: Optional[int] = Field(default=None, ge=30, le=180)


class CameraConfigUpdate(BaseModel):
    source_type: Optional[str] = Field(default=None, pattern="^(webcam|uploaded_video|virtual_lane)$")
    device_label: Optional[str] = Field(default=None, max_length=128)
    confidence_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.95)
    iou_threshold: Optional[float] = Field(default=None, ge=0.1, le=0.95)
    inference_fps: Optional[float] = Field(default=None, ge=0.5, le=30.0)
    preprocess_clahe: Optional[bool] = None
    preprocess_gamma: Optional[float] = Field(default=None, ge=0.4, le=2.5)
    roi_polygon: Optional[List[List[float]]] = None
    counting_line_y_ratio: Optional[float] = Field(default=None, ge=0.1, le=0.9)
    privacy_no_raw_recording: Optional[bool] = None


class VirtualLaneDemandUpdate(BaseModel):
    lane_direction: str = Field(..., pattern="^(North|South|East|West)$")
    preset: Optional[str] = Field(default=None, pattern="^(empty|low|medium|high|critical)$")
    class_counts: Optional[Dict[str, int]] = None


def _get_thresholds(db: Session) -> Dict[str, float]:
    s = db.query(SystemSetting).filter(SystemSetting.key == "density_thresholds").first()
    if s:
        try:
            return json.loads(s.value_json)
        except Exception:
            pass
    return DEFAULT_THRESHOLDS


@router.get("", summary="List all junctions with camera configs and live signal snapshot")
def list_junctions(
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    junctions = db.query(Junction).order_by(Junction.id.asc()).all()
    items = []
    for j in junctions:
        signal_manager.get_or_init(
            j.id,
            mode=j.mode,
            min_green=j.min_green_seconds,
            max_green=j.max_green_seconds,
            amber_s=j.amber_seconds,
            all_red_s=j.all_red_seconds,
            max_wait_s=j.max_wait_seconds,
            is_primary_webcam=j.is_primary_webcam,
        )
        items.append(
            {
                "id": j.id,
                "code": j.code,
                "name": j.name,
                "location": j.location,
                "mode": j.mode,
                "status": j.status,
                "is_primary_webcam": j.is_primary_webcam,
                "offset_seconds": j.offset_seconds,
                "cycle_seconds": j.cycle_seconds,
                "min_green_seconds": j.min_green_seconds,
                "max_green_seconds": j.max_green_seconds,
                "amber_seconds": j.amber_seconds,
                "all_red_seconds": j.all_red_seconds,
                "max_wait_seconds": j.max_wait_seconds,
                "cameras": [
                    {
                        "id": c.id,
                        "lane_direction": c.lane_direction,
                        "source_type": c.source_type,
                        "device_label": c.device_label,
                        "confidence_threshold": c.confidence_threshold,
                        "iou_threshold": c.iou_threshold,
                        "inference_fps": c.inference_fps,
                        "preprocess_clahe": c.preprocess_clahe,
                        "preprocess_gamma": c.preprocess_gamma,
                        "roi_polygon": json.loads(c.roi_polygon_json or "[]"),
                        "counting_line": json.loads(c.counting_line_json or '{"y_ratio": 0.62}'),
                        "privacy_no_raw_recording": c.privacy_no_raw_recording,
                        "is_connected": c.is_connected,
                        "avg_brightness": c.avg_brightness,
                        "blur_score": c.blur_score,
                        "health_note": c.health_note,
                    }
                    for c in j.cameras
                ],
                "live_signal": signal_manager.serialize(j.id),
            }
        )
    return items


@router.post("", status_code=status.HTTP_201_CREATED, summary="Create a new virtual or monitored junction")
def create_junction(
    payload: JunctionCreate,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    if db.query(Junction).filter(Junction.code == payload.code.strip().upper()).first():
        raise HTTPException(status_code=409, detail="Junction code already exists.")
    j = Junction(
        code=payload.code.strip().upper(),
        name=payload.name.strip(),
        location=payload.location.strip(),
        offset_seconds=payload.offset_seconds,
        cycle_seconds=payload.cycle_seconds,
        min_green_seconds=payload.min_green_seconds,
        max_green_seconds=payload.max_green_seconds,
        amber_seconds=payload.amber_seconds,
        all_red_seconds=payload.all_red_seconds,
        max_wait_seconds=payload.max_wait_seconds,
    )
    db.add(j)
    db.flush()
    for direction in ("North", "South", "East", "West"):
        db.add(
            CameraConfig(
                junction_id=j.id,
                lane_direction=direction,
                source_type="virtual_lane",
                device_label=f"Virtual Simulated {direction} Lane",
                health_note="Virtual lane ready",
            )
        )
    db.commit()
    db.refresh(j)
    return {"id": j.id, "code": j.code, "name": j.name}


@router.patch("/{junction_id}", summary="Update junction timing constraints and green-wave offset")
def update_junction(
    junction_id: int,
    payload: JunctionUpdate,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    j = db.query(Junction).filter(Junction.id == junction_id).first()
    if not j:
        raise HTTPException(status_code=404, detail="Junction not found.")
    for field_name, val in payload.model_dump(exclude_none=True).items():
        setattr(j, field_name, val)
    db.commit()
    rt = signal_manager.get_or_init(j.id)
    rt.min_green = j.min_green_seconds
    rt.max_green = j.max_green_seconds
    rt.amber_s = j.amber_seconds
    rt.all_red_s = j.all_red_seconds
    rt.max_wait_s = j.max_wait_seconds
    return {"updated": True, "junction_id": j.id}


@router.patch("/{junction_id}/cameras/{lane_direction}", summary="Update camera, ROI, counting line, and preprocessing settings")
def update_camera_config(
    junction_id: int,
    lane_direction: str,
    payload: CameraConfigUpdate,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    cam = (
        db.query(CameraConfig)
        .filter(CameraConfig.junction_id == junction_id, CameraConfig.lane_direction == lane_direction)
        .first()
    )
    if not cam:
        raise HTTPException(status_code=404, detail="Camera config not found for lane.")

    data = payload.model_dump(exclude_none=True)
    if "roi_polygon" in data:
        cam.roi_polygon_json = json.dumps(data.pop("roi_polygon"))
    if "counting_line_y_ratio" in data:
        cam.counting_line_json = json.dumps({"y_ratio": data.pop("counting_line_y_ratio")})
    for k, v in data.items():
        setattr(cam, k, v)
    db.commit()
    return {"updated": True, "lane_direction": lane_direction}


@router.post("/{junction_id}/virtual-lane", summary="Configure deterministic virtual lane demand for unobserved directions")
def set_virtual_lane_demand(
    junction_id: int,
    payload: VirtualLaneDemandUpdate,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    j = db.query(Junction).filter(Junction.id == junction_id).first()
    if not j:
        raise HTTPException(status_code=404, detail="Junction not found.")
    thresholds = _get_thresholds(db)
    snap = signal_manager.set_virtual_lane_counts(
        junction_id=junction_id,
        lane_direction=payload.lane_direction,
        class_counts=payload.class_counts,
        preset=payload.preset,
        thresholds=thresholds,
    )
    db.add(
        DensityHistory(
            junction_id=junction_id,
            lane_direction=snap.lane_direction,
            data_source="virtual_lane",
            vehicle_count=snap.vehicle_count,
            car_count=snap.class_counts.get("car", 0),
            motorcycle_count=snap.class_counts.get("motorcycle", 0),
            bus_count=snap.class_counts.get("bus", 0),
            truck_count=snap.class_counts.get("truck", 0),
            bicycle_count=snap.class_counts.get("bicycle", 0),
            person_count=snap.person_count,
            autorickshaw_count=snap.class_counts.get("auto-rickshaw", 0),
            ambulance_count=snap.class_counts.get("ambulance", 0),
            queue_estimate_m=snap.queue_estimate_m,
            occupancy_pct=snap.occupancy_pct,
            wait_estimate_s=snap.wait_estimate_s,
            demand_score=snap.demand_score,
            congestion_level=snap.congestion_level,
        )
    )
    db.commit()
    return snap.to_dict()
