from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator_or_admin
from app.db.database import get_db
from app.db.models import EmergencyEvent, Junction, User
from app.services.signal_service import signal_manager
from app.services.vision_service import vision_engine


router = APIRouter(prefix="/emergency", tags=["Emergency Priority Management"])


class EmergencyTriggerRequest(BaseModel):
    junction_id: int
    lane_direction: str = Field(..., pattern="^(North|South|East|West)$")
    vehicle_type: str = Field(default="Ambulance", max_length=64)
    detection_source: str = Field(default="manual_operator", pattern="^(manual_operator|custom_model_candidate)$")
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    notes: str = Field(default="", max_length=256)


@router.get("", summary="List emergency preemption events and custom-model capability status")
def list_emergency_events(
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    events = db.query(EmergencyEvent).order_by(EmergencyEvent.activated_at.desc()).limit(50).all()
    model_info = vision_engine.model_info
    return {
        "custom_ambulance_model_active": model_info["supports_ambulance"],
        "gps_dependency": False,
        "safety_policy": (
            "Generic pretrained COCO weights do NOT identify or authenticate ambulances. "
            "Emergency green preemption uses manual operator selection/confirmation or custom-trained ambulance weights when active."
        ),
        "events": [
            {
                "id": e.id,
                "junction_id": e.junction_id,
                "lane_direction": e.lane_direction,
                "vehicle_type": e.vehicle_type,
                "detection_source": e.detection_source,
                "confidence": e.confidence,
                "requires_manual_confirmation": e.requires_manual_confirmation,
                "confirmed_by": e.confirmed_by,
                "status": e.status,
                "notes": e.notes,
                "activated_at": e.activated_at.isoformat(),
                "cleared_at": e.cleared_at.isoformat() if e.cleared_at else None,
            }
            for e in events
        ],
    }


@router.post("/trigger", summary="Activate manual or confirmed emergency green corridor (no GPS dependency)")
def trigger_emergency(
    payload: EmergencyTriggerRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_operator_or_admin),
):
    j = db.query(Junction).filter(Junction.id == payload.junction_id).first()
    if not j:
        raise HTTPException(status_code=404, detail="Junction not found.")
    if payload.detection_source == "custom_model_candidate" and not vision_engine.model_info["supports_ambulance"]:
        raise HTTPException(
            status_code=400,
            detail="Active model weights do not contain a custom-trained 'ambulance' class. Use manual_operator confirmation instead.",
        )

    ev = EmergencyEvent(
        junction_id=payload.junction_id,
        lane_direction=payload.lane_direction,
        vehicle_type=payload.vehicle_type,
        detection_source=payload.detection_source,
        confidence=payload.confidence,
        requires_manual_confirmation=True,
        confirmed_by=current_user.username,
        status="active",
        notes=payload.notes or f"Manual emergency corridor confirmed by {current_user.username}",
    )
    db.add(ev)
    j.mode = "emergency"
    signal_manager.trigger_emergency(payload.junction_id, payload.lane_direction, note=ev.notes)
    db.commit()
    db.refresh(ev)
    return {
        "event_id": ev.id,
        "status": ev.status,
        "signal_state": signal_manager.serialize(payload.junction_id),
    }


@router.post("/{event_id}/clear", summary="Clear active emergency preemption and restore safe clearance phase")
def clear_emergency(
    event_id: int,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    ev = db.query(EmergencyEvent).filter(EmergencyEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Emergency event not found.")
    ev.status = "cleared"
    ev.cleared_at = datetime.now(timezone.utc)
    rt = signal_manager.clear_emergency(ev.junction_id)
    j = db.query(Junction).filter(Junction.id == ev.junction_id).first()
    if j:
        j.mode = rt.mode
    db.commit()
    return {"cleared": True, "event_id": ev.id, "signal_state": signal_manager.serialize(ev.junction_id)}


@router.post("/auto-clear/{junction_id}", summary="Automatically turn off emergency priority once priority vehicle crosses intersection")
def auto_clear_after_crossing(
    junction_id: int,
    reason: str = "Priority vehicle crossed intersection -> AI corridor controller restored adaptive timing",
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    rt = signal_manager.get_or_init(junction_id)
    if not rt.emergency_active:
        return {"cleared": False, "already_clear": True, "signal_state": signal_manager.serialize(junction_id)}

    rt = signal_manager.clear_emergency(junction_id, reason=reason, by_ai=False)
    active_events = (
        db.query(EmergencyEvent)
        .filter(EmergencyEvent.junction_id == junction_id, EmergencyEvent.status == "active")
        .all()
    )
    now = datetime.now(timezone.utc)
    for ev in active_events:
        ev.status = "cleared"
        ev.cleared_at = now
        ev.notes = f"{ev.notes} | {reason}".strip(" |")
    j = db.query(Junction).filter(Junction.id == junction_id).first()
    if j:
        j.mode = rt.mode
    db.commit()
    return {"cleared": True, "signal_state": signal_manager.serialize(junction_id)}
