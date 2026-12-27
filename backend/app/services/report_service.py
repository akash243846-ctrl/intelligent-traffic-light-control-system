from __future__ import annotations

import csv
import io
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List

from sqlalchemy.orm import Session

from app.db.models import DensityHistory, DetectionEvent, EmergencyEvent, Junction, PedestrianEvent, SignalEvent
from app.services.signal_service import signal_manager


def build_analytics_summary(db: Session, junction_id: int | None = None, limit: int = 120) -> Dict[str, Any]:
    """Aggregate real SQLite records for Traffic Analytics and Reports."""
    det_q = db.query(DetectionEvent)
    den_q = db.query(DensityHistory)
    sig_q = db.query(SignalEvent)
    emg_q = db.query(EmergencyEvent)
    ped_q = db.query(PedestrianEvent)

    if junction_id is not None:
        det_q = det_q.filter(DetectionEvent.junction_id == junction_id)
        den_q = den_q.filter(DensityHistory.junction_id == junction_id)
        sig_q = sig_q.filter(SignalEvent.junction_id == junction_id)
        emg_q = emg_q.filter(EmergencyEvent.junction_id == junction_id)
        ped_q = ped_q.filter(PedestrianEvent.junction_id == junction_id)

    recent_density = den_q.order_by(DensityHistory.created_at.desc()).limit(limit).all()
    recent_density_asc = list(reversed(recent_density))

    # Class distribution from real DetectionEvent table
    detections = det_q.order_by(DetectionEvent.created_at.desc()).limit(1000).all()
    class_breakdown: Dict[str, int] = {}
    latency_vals: List[float] = []
    source_breakdown: Dict[str, int] = {}
    for d in detections:
        class_breakdown[d.vehicle_class] = class_breakdown.get(d.vehicle_class, 0) + 1
        source_breakdown[d.source_type] = source_breakdown.get(d.source_type, 0) + 1
        if d.inference_ms > 0:
            latency_vals.append(d.inference_ms)

    congestion_dist = {"Low": 0, "Medium": 0, "High": 0, "Critical": 0}
    hourly_buckets: Dict[str, Dict[str, Any]] = {}
    wait_times: List[float] = []

    for row in recent_density_asc:
        congestion_dist[row.congestion_level] = congestion_dist.get(row.congestion_level, 0) + 1
        wait_times.append(row.wait_estimate_s)
        hour_key = row.created_at.strftime("%H:00")
        bucket = hourly_buckets.setdefault(
            hour_key,
            {"hour": hour_key, "samples": 0, "avg_vehicles": 0.0, "avg_demand": 0.0, "_veh_sum": 0.0, "_dem_sum": 0.0},
        )
        bucket["samples"] += 1
        bucket["_veh_sum"] += row.vehicle_count
        bucket["_dem_sum"] += row.demand_score

    hourly_series: List[Dict[str, Any]] = []
    for b in hourly_buckets.values():
        hourly_series.append(
            {
                "hour": b["hour"],
                "samples": b["samples"],
                "avg_vehicles": round(b["_veh_sum"] / b["samples"], 1),
                "avg_demand": round(b["_dem_sum"] / b["samples"], 1),
            }
        )

    trend_series = [
        {
            "timestamp": r.created_at.strftime("%H:%M:%S"),
            "lane": r.lane_direction,
            "data_source": r.data_source,
            "vehicle_count": r.vehicle_count,
            "demand_score": r.demand_score,
            "occupancy_pct": r.occupancy_pct,
            "wait_estimate_s": r.wait_estimate_s,
            "congestion_level": r.congestion_level,
        }
        for r in recent_density_asc[-40:]
    ]

    return {
        "total_detection_events": det_q.count(),
        "total_density_records": den_q.count(),
        "total_signal_events": sig_q.count(),
        "total_emergency_events": emg_q.count(),
        "total_pedestrian_events": ped_q.count(),
        "avg_inference_ms": round(sum(latency_vals) / len(latency_vals), 2) if latency_vals else None,
        "avg_wait_estimate_s": round(sum(wait_times) / len(wait_times), 1) if wait_times else 0.0,
        "class_breakdown": class_breakdown,
        "source_breakdown": source_breakdown,
        "congestion_distribution": congestion_dist,
        "hourly_series": hourly_series,
        "trend_series": trend_series,
    }


def compute_fixed_vs_adaptive_comparison(
    ns_demand: float,
    ew_demand: float,
    min_green: int = 12,
    max_green: int = 50,
    fixed_green: int = 30,
    amber_s: int = 3,
    all_red_s: int = 2,
) -> Dict[str, Any]:
    """Analytical queueing delay comparison (Webster-style uniform delay model) between Fixed-Time and Adaptive control.

    Uses actual current measured NS and EW demand scores (0-100) to compare average vehicle delay and green utilization.
    """
    overhead = (amber_s + all_red_s) * 2

    # Fixed-time controller: static 30s NS / 30s EW regardless of asymmetric demand
    fixed_cycle = fixed_green * 2 + overhead
    fixed_ns_ratio = fixed_green / fixed_cycle
    fixed_ew_ratio = fixed_green / fixed_cycle

    # Adaptive controller: proportional split + cycle length scaled by real demand intensity
    total_d = max(1.0, ns_demand + ew_demand)
    load_factor = max(0.22, min(1.0, total_d / 75.0))
    effective_span = (max_green - min_green) * load_factor
    adapt_ns_green = max(min_green, min(max_green, round(min_green + (ns_demand / total_d) * effective_span)))
    adapt_ew_green = max(min_green, min(max_green, round(min_green + (ew_demand / total_d) * effective_span)))
    adapt_cycle = adapt_ns_green + adapt_ew_green + overhead
    adapt_ns_ratio = adapt_ns_green / adapt_cycle
    adapt_ew_ratio = adapt_ew_green / adapt_cycle

    def axis_delay(demand: float, green_ratio: float, cycle: int) -> float:
        # Arrival-to-capacity saturation ratio rho derived from demand score (0..100 -> 0.05..0.92)
        arrival_rate = 0.05 + (demand / 100.0) * 0.42
        capacity_share = max(0.15, green_ratio)
        sat = min(0.95, arrival_rate / capacity_share)
        uniform_delay = (0.5 * cycle * ((1.0 - green_ratio) ** 2)) / max(0.1, 1.0 - min(0.9, green_ratio * sat))
        overflow_delay = (sat ** 2) / max(0.2, 2.0 * (1.0 - sat)) * 4.5
        return round(uniform_delay + overflow_delay, 2)

    fixed_ns_delay = axis_delay(ns_demand, fixed_ns_ratio, fixed_cycle)
    fixed_ew_delay = axis_delay(ew_demand, fixed_ew_ratio, fixed_cycle)
    fixed_avg_delay = round((fixed_ns_delay * max(1.0, ns_demand) + fixed_ew_delay * max(1.0, ew_demand)) / max(2.0, ns_demand + ew_demand), 2)

    adapt_ns_delay = axis_delay(ns_demand, adapt_ns_ratio, adapt_cycle)
    adapt_ew_delay = axis_delay(ew_demand, adapt_ew_ratio, adapt_cycle)
    adapt_avg_delay = round((adapt_ns_delay * max(1.0, ns_demand) + adapt_ew_delay * max(1.0, ew_demand)) / max(2.0, ns_demand + ew_demand), 2)

    improvement_pct = round(((fixed_avg_delay - adapt_avg_delay) / max(0.1, fixed_avg_delay)) * 100.0, 1)

    return {
        "input_demands": {"ns_demand": round(ns_demand, 1), "ew_demand": round(ew_demand, 1)},
        "fixed_time": {
            "ns_green_s": fixed_green,
            "ew_green_s": fixed_green,
            "cycle_s": fixed_cycle,
            "ns_delay_s": fixed_ns_delay,
            "ew_delay_s": fixed_ew_delay,
            "weighted_avg_delay_s": fixed_avg_delay,
        },
        "adaptive": {
            "ns_green_s": adapt_ns_green,
            "ew_green_s": adapt_ew_green,
            "cycle_s": adapt_cycle,
            "ns_delay_s": adapt_ns_delay,
            "ew_delay_s": adapt_ew_delay,
            "weighted_avg_delay_s": adapt_avg_delay,
        },
        "delay_reduction_pct": improvement_pct,
        "methodology": "Webster uniform + overflow analytical queueing delay computed from live measured NS/EW demand scores.",
    }


def export_density_csv(db: Session, junction_id: int | None = None) -> str:
    q = db.query(DensityHistory)
    if junction_id is not None:
        q = q.filter(DensityHistory.junction_id == junction_id)
    rows = q.order_by(DensityHistory.created_at.desc()).limit(1000).all()

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "id",
            "junction_id",
            "lane_direction",
            "data_source",
            "vehicle_count",
            "car_count",
            "motorcycle_count",
            "bus_count",
            "truck_count",
            "bicycle_count",
            "person_count",
            "autorickshaw_count",
            "ambulance_count",
            "queue_estimate_m",
            "occupancy_pct",
            "wait_estimate_s",
            "demand_score",
            "congestion_level",
            "created_at",
        ]
    )
    for r in rows:
        writer.writerow(
            [
                r.id,
                r.junction_id,
                r.lane_direction,
                r.data_source,
                r.vehicle_count,
                r.car_count,
                r.motorcycle_count,
                r.bus_count,
                r.truck_count,
                r.bicycle_count,
                r.person_count,
                r.autorickshaw_count,
                r.ambulance_count,
                r.queue_estimate_m,
                r.occupancy_pct,
                r.wait_estimate_s,
                r.demand_score,
                r.congestion_level,
                r.created_at.isoformat(),
            ]
        )
    return buf.getvalue()
