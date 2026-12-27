from __future__ import annotations

import math
from typing import Any, Dict, List

from sqlalchemy.orm import Session

from app.db.models import DensityHistory


def forecast_lane_demand(
    db: Session,
    junction_id: int,
    lane_direction: str = "North",
    horizon_steps: int = 6,
    step_minutes: int = 5,
) -> Dict[str, Any]:
    """Statistical EWMA + linear trend forecast from stored SQLite density_history.

    Clearly marks results as statistical forecasts and refuses to fabricate predictions when history < 3 points.
    """
    rows = (
        db.query(DensityHistory)
        .filter(
            DensityHistory.junction_id == junction_id,
            DensityHistory.lane_direction == lane_direction,
        )
        .order_by(DensityHistory.created_at.desc())
        .limit(60)
        .all()
    )
    rows = list(reversed(rows))

    if len(rows) < 3:
        return {
            "status": "insufficient_history",
            "prediction_type": "statistical_forecast",
            "junction_id": junction_id,
            "lane_direction": lane_direction,
            "history_count": len(rows),
            "message": "Need at least 3 stored density snapshots (via live webcam, uploaded video, or signal cycle logs) to compute a statistical EWMA forecast.",
            "history": [
                {
                    "timestamp": r.created_at.isoformat(),
                    "demand_score": r.demand_score,
                    "vehicle_count": r.vehicle_count,
                    "data_source": r.data_source,
                }
                for r in rows
            ],
            "forecasts": [],
        }

    values = [float(r.demand_score) for r in rows]
    vehicles = [float(r.vehicle_count) for r in rows]

    # Exponentially Weighted Moving Average (alpha=0.35) + clamped linear slope
    alpha = 0.35
    ewma = values[0]
    ewma_veh = vehicles[0]
    for v, vc in zip(values[1:], vehicles[1:]):
        ewma = alpha * v + (1.0 - alpha) * ewma
        ewma_veh = alpha * vc + (1.0 - alpha) * ewma_veh

    recent = values[-min(10, len(values)) :]
    n = len(recent)
    xs = list(range(n))
    mean_x = sum(xs) / n
    mean_y = sum(recent) / n
    denom = sum((x - mean_x) ** 2 for x in xs) or 1.0
    slope = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, recent)) / denom
    slope = max(-4.0, min(4.0, slope))

    variance = sum((y - mean_y) ** 2 for y in recent) / max(1, n - 1)
    std_dev = math.sqrt(variance)

    forecasts: List[Dict[str, Any]] = []
    for k in range(1, horizon_steps + 1):
        pred = max(0.0, min(100.0, ewma + slope * k * 0.7))
        band = min(25.0, std_dev * (1.0 + 0.12 * k))
        pred_veh = max(0.0, round(ewma_veh * (pred / max(1.0, ewma)), 1)) if ewma > 1.0 else round(ewma_veh, 1)
        forecasts.append(
            {
                "horizon_label": f"+{k * step_minutes}m",
                "predicted_demand_score": round(pred, 1),
                "lower_bound": round(max(0.0, pred - band), 1),
                "upper_bound": round(min(100.0, pred + band), 1),
                "predicted_vehicle_count": pred_veh,
                "label": "Statistical Forecast (EWMA + Trend)",
            }
        )

    return {
        "status": "ready",
        "prediction_type": "statistical_forecast",
        "method": "EWMA (alpha=0.35) + Clamped OLS Linear Slope",
        "junction_id": junction_id,
        "lane_direction": lane_direction,
        "history_count": len(rows),
        "current_ewma_demand": round(ewma, 1),
        "trend_slope": round(slope, 3),
        "history": [
            {
                "timestamp": r.created_at.isoformat(),
                "demand_score": r.demand_score,
                "vehicle_count": r.vehicle_count,
                "data_source": r.data_source,
            }
            for r in rows[-20:]
        ],
        "forecasts": forecasts,
    }
