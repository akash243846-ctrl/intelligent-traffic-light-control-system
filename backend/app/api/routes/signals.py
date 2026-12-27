from __future__ import annotations

from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator_or_admin
from app.db.database import get_db
from app.db.models import EmergencyEvent, Junction, SignalEvent, User
from app.services.report_service import compute_fixed_vs_adaptive_comparison
from app.services.signal_service import signal_manager


router = APIRouter(prefix="/signals", tags=["Adaptive Signal Control"])


class SignalModeRequest(BaseModel):
    mode: str = Field(..., pattern="^(adaptive|fixed_fallback|manual)$")
    reason: str = Field(default="", max_length=256)


class SignalTickRequest(BaseModel):
    elapsed_seconds: int = Field(default=1, ge=1, le=60)


@router.get("/{junction_id}", summary="Get current 4-way adaptive traffic signal state and lane densities")
def get_signal_state(
    junction_id: int,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    j = db.query(Junction).filter(Junction.id == junction_id).first()
    if not j:
        raise HTTPException(status_code=404, detail="Junction not found.")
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
    return signal_manager.serialize(j.id)


@router.post("/{junction_id}/tick", summary="Advance signal state machine by elapsed seconds")
def tick_signal_state(
    junction_id: int,
    payload: SignalTickRequest,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    j = db.query(Junction).filter(Junction.id == junction_id).first()
    if not j:
        raise HTTPException(status_code=404, detail="Junction not found.")
    rt = signal_manager.step_second(junction_id, elapsed_s=payload.elapsed_seconds)
    clear_reason = signal_manager.consume_ai_clear_flag(junction_id)
    if clear_reason:
        active_evs = (
            db.query(EmergencyEvent)
            .filter(EmergencyEvent.junction_id == junction_id, EmergencyEvent.status == "active")
            .all()
        )
        now = datetime.now(timezone.utc)
        for ev in active_evs:
            ev.status = "cleared"
            ev.cleared_at = now
            ev.notes = f"{ev.notes} | {clear_reason}".strip(" |")
        j.mode = rt.mode
        db.commit()

    ns_d = max(rt.lanes["North"].demand_score, rt.lanes["South"].demand_score)
    ew_d = max(rt.lanes["East"].demand_score, rt.lanes["West"].demand_score)

    # Persist transition points or periodic snapshots
    last_ev = (
        db.query(SignalEvent)
        .filter(SignalEvent.junction_id == junction_id)
        .order_by(SignalEvent.id.desc())
        .first()
    )
    if not last_ev or last_ev.active_phase != rt.active_phase or last_ev.mode != rt.mode:
        db.add(
            SignalEvent(
                junction_id=junction_id,
                active_phase=rt.active_phase,
                north_state=rt.north_state,
                south_state=rt.south_state,
                east_state=rt.east_state,
                west_state=rt.west_state,
                allocated_green_s=rt.allocated_green_s,
                remaining_s=rt.remaining_s,
                mode=rt.mode,
                reason=rt.reason,
                ns_demand=ns_d,
                ew_demand=ew_d,
            )
        )
        db.commit()

    return signal_manager.serialize(junction_id)


@router.post("/{junction_id}/mode", summary="Switch between adaptive AI timing and safe fixed-time fallback")
def switch_signal_mode(
    junction_id: int,
    payload: SignalModeRequest,
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    j = db.query(Junction).filter(Junction.id == junction_id).first()
    if not j:
        raise HTTPException(status_code=404, detail="Junction not found.")
    rt = signal_manager.set_mode(junction_id, mode=payload.mode, reason=payload.reason)
    j.mode = payload.mode
    db.add(
        SignalEvent(
            junction_id=junction_id,
            active_phase=rt.active_phase,
            north_state=rt.north_state,
            south_state=rt.south_state,
            east_state=rt.east_state,
            west_state=rt.west_state,
            allocated_green_s=rt.allocated_green_s,
            remaining_s=rt.remaining_s,
            mode=rt.mode,
            reason=rt.reason,
            ns_demand=max(rt.lanes["North"].demand_score, rt.lanes["South"].demand_score),
            ew_demand=max(rt.lanes["East"].demand_score, rt.lanes["West"].demand_score),
        )
    )
    db.commit()
    return signal_manager.serialize(junction_id)


@router.get("/{junction_id}/history", summary="Retrieve recent signal timing decisions")
def get_signal_history(
    junction_id: int,
    limit: int = 40,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    rows = (
        db.query(SignalEvent)
        .filter(SignalEvent.junction_id == junction_id)
        .order_by(SignalEvent.created_at.desc())
        .limit(min(200, max(1, limit)))
        .all()
    )
    return [
        {
            "id": r.id,
            "active_phase": r.active_phase,
            "north_state": r.north_state,
            "south_state": r.south_state,
            "east_state": r.east_state,
            "west_state": r.west_state,
            "allocated_green_s": r.allocated_green_s,
            "remaining_s": r.remaining_s,
            "mode": r.mode,
            "reason": r.reason,
            "ns_demand": r.ns_demand,
            "ew_demand": r.ew_demand,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]


@router.get("/{junction_id}/comparison", summary="Compare fixed-time vs adaptive delay using current measured demand")
def compare_fixed_vs_adaptive(
    junction_id: int,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    j = db.query(Junction).filter(Junction.id == junction_id).first()
    if not j:
        raise HTTPException(status_code=404, detail="Junction not found.")
    rt = signal_manager.get_or_init(j.id, is_primary_webcam=j.is_primary_webcam)
    ns_d = max(rt.lanes["North"].demand_score, rt.lanes["South"].demand_score)
    ew_d = max(rt.lanes["East"].demand_score, rt.lanes["West"].demand_score)
    return compute_fixed_vs_adaptive_comparison(
        ns_demand=ns_d,
        ew_demand=ew_d,
        min_green=j.min_green_seconds,
        max_green=j.max_green_seconds,
        amber_s=j.amber_seconds,
        all_red_s=j.all_red_seconds,
    )
