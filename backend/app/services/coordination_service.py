from __future__ import annotations

from typing import Any, Dict, List
from sqlalchemy.orm import Session

from app.db.models import Junction
from app.services.signal_service import signal_manager


def compute_corridor_coordination(
    db: Session,
    platoon_speed_kmh: float = 40.0,
) -> Dict[str, Any]:
    """Simulate green-wave corridor coordination across configured junctions using timing offsets."""
    junctions = db.query(Junction).order_by(Junction.id.asc()).all()
    speed_mps = max(5.0, (platoon_speed_kmh * 1000.0) / 3600.0)

    # Known corridor distances relative to J1-MAIN (configurable metadata)
    corridor_distances_m = {0: 0, 1: 350, 2: 620}
    nodes: List[Dict[str, Any]] = []
    alignment_scores: List[float] = []

    for idx, j in enumerate(junctions):
        rt = signal_manager.get_or_init(
            j.id,
            mode=j.mode,
            min_green=j.min_green_seconds,
            max_green=j.max_green_seconds,
            amber_s=j.amber_seconds,
            all_red_s=j.all_red_seconds,
            max_wait_s=j.max_wait_seconds,
            is_primary_webcam=j.is_primary_webcam,
        )
        dist_m = corridor_distances_m.get(idx, idx * 320)
        ideal_offset_s = round(dist_m / speed_mps)
        actual_offset_s = j.offset_seconds
        diff_s = abs(actual_offset_s - ideal_offset_s)
        cycle = max(40, j.cycle_seconds)
        wrapped_diff = min(diff_s % cycle, cycle - (diff_s % cycle))
        green_band_efficiency = max(0.0, round((1.0 - wrapped_diff / (cycle / 2.0)) * 100.0, 1))
        alignment_scores.append(green_band_efficiency)

        serialized = signal_manager.serialize(j.id)
        nodes.append(
            {
                "junction_id": j.id,
                "code": j.code,
                "name": j.name,
                "location": j.location,
                "distance_from_origin_m": dist_m,
                "ideal_offset_s": ideal_offset_s,
                "configured_offset_s": actual_offset_s,
                "offset_error_s": wrapped_diff,
                "green_wave_efficiency_pct": green_band_efficiency,
                "active_phase": serialized["active_phase"],
                "signals": serialized["signals"],
                "remaining_s": serialized["remaining_s"],
                "mode": serialized["mode"],
                "is_primary_webcam": j.is_primary_webcam,
            }
        )

    avg_efficiency = round(sum(alignment_scores) / max(1, len(alignment_scores)), 1)
    return {
        "corridor_name": "Arterial Corridor J1 -> J2 -> J3",
        "platoon_speed_kmh": platoon_speed_kmh,
        "overall_green_wave_efficiency_pct": avg_efficiency,
        "simulation_note": "Software multi-junction coordination simulation using configurable green-wave timing offsets.",
        "junctions": nodes,
    }
