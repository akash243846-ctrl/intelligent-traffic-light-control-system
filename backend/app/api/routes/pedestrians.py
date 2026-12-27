from __future__ import annotations

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator_or_admin
from app.db.database import get_db
from app.db.models import Junction, PedestrianEvent, User
from app.services.signal_service import signal_manager


router = APIRouter(prefix="/pedestrians", tags=["Pedestrian Management"])


class PedestrianCrossingRequest(BaseModel):
    junction_id: int
    crosswalk_direction: str = Field(default="ALL", pattern="^(ALL|North|South|East|West)$")
    trigger_source: str = Field(default="manual_request", pattern="^(manual_request|webcam_person_detection)$")
    walk_duration_s: int = Field(default=10, ge=5, le=25)
    clearance_duration_s: int = Field(default=4, ge=3, le=10)


@router.get("", summary="List pedestrian crossing events and live detected pedestrian count")
def list_pedestrian_events(
    junction_id: int = 1,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    events = (
        db.query(PedestrianEvent)
        .filter(PedestrianEvent.junction_id == junction_id)
        .order_by(PedestrianEvent.created_at.desc())
        .limit(40)
        .all()
    )
    sig = signal_manager.serialize(junction_id)
    return {
        "junction_id": junction_id,
        "pedestrian_state": sig["pedestrian_state"],
        "pedestrian_requested": sig["pedestrian_requested"],
        "detected_pedestrians_live": sig["pedestrian_detected_count"],
        "events": [
            {
                "id": e.id,
                "crosswalk_direction": e.crosswalk_direction,
                "trigger_source": e.trigger_source,
                "detected_pedestrians": e.detected_pedestrians,
                "walk_duration_s": e.walk_duration_s,
                "clearance_duration_s": e.clearance_duration_s,
                "status": e.status,
                "created_at": e.created_at.isoformat(),
                "completed_at": e.completed_at.isoformat() if e.completed_at else None,
            }
            for e in events
        ],
    }


@router.post("/request", summary="Request an exclusive pedestrian walk & clearance phase")
def request_crossing(
    payload: PedestrianCrossingRequest,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    j = db.query(Junction).filter(Junction.id == payload.junction_id).first()
    if not j:
        raise HTTPException(status_code=404, detail="Junction not found.")

    rt = signal_manager.request_pedestrian_crossing(payload.junction_id)
    ev = PedestrianEvent(
        junction_id=payload.junction_id,
        crosswalk_direction=payload.crosswalk_direction,
        trigger_source=payload.trigger_source,
        detected_pedestrians=rt.pedestrian_detected_count,
        walk_duration_s=payload.walk_duration_s,
        clearance_duration_s=payload.clearance_duration_s,
        status="requested",
    )
    db.add(ev)
    db.commit()
    db.refresh(ev)
    return {
        "event_id": ev.id,
        "status": ev.status,
        "signal_state": signal_manager.serialize(payload.junction_id),
    }


@router.post("/{event_id}/complete", summary="Mark pedestrian crossing event completed")
def complete_crossing(
    event_id: int,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    ev = db.query(PedestrianEvent).filter(PedestrianEvent.id == event_id).first()
    if not ev:
        raise HTTPException(status_code=404, detail="Pedestrian event not found.")
    ev.status = "completed"
    ev.completed_at = datetime.now(timezone.utc)
    db.commit()
    return {"completed": True, "event_id": ev.id}
