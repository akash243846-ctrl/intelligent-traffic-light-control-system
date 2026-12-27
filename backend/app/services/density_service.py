from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List


PCU_WEIGHTS: Dict[str, float] = {
    "car": 1.0,
    "motorcycle": 0.5,
    "bicycle": 0.4,
    "auto-rickshaw": 0.8,
    "bus": 2.5,
    "truck": 2.8,
    "ambulance": 1.5,
}

DEFAULT_THRESHOLDS = {
    "low_max": 25.0,
    "medium_max": 55.0,
    "high_max": 80.0,
    "lane_capacity_pcu": 14.0,
}


@dataclass
class LaneDensitySnapshot:
    lane_direction: str
    data_source: str  # live_webcam | uploaded_video | virtual_lane
    vehicle_count: int
    class_counts: Dict[str, int]
    person_count: int
    pcu_equivalent: float
    queue_estimate_m: float
    occupancy_pct: float
    wait_estimate_s: float
    demand_score: float
    congestion_level: str

    def to_dict(self) -> Dict[str, Any]:
        return {
            "lane_direction": self.lane_direction,
            "data_source": self.data_source,
            "vehicle_count": self.vehicle_count,
            "class_counts": self.class_counts,
            "person_count": self.person_count,
            "pcu_equivalent": self.pcu_equivalent,
            "queue_estimate_m": self.queue_estimate_m,
            "occupancy_pct": self.occupancy_pct,
            "wait_estimate_s": self.wait_estimate_s,
            "demand_score": self.demand_score,
            "congestion_level": self.congestion_level,
        }


def classify_congestion(demand_score: float, thresholds: Dict[str, float] | None = None) -> str:
    cfg = thresholds or DEFAULT_THRESHOLDS
    if demand_score <= cfg["low_max"]:
        return "Low"
    if demand_score <= cfg["medium_max"]:
        return "Medium"
    if demand_score <= cfg["high_max"]:
        return "High"
    return "Critical"


def calculate_lane_density(
    lane_direction: str,
    class_counts: Dict[str, int],
    data_source: str = "live_webcam",
    thresholds: Dict[str, float] | None = None,
    current_wait_s: float = 0.0,
) -> LaneDensitySnapshot:
    """Compute road-wise PCU demand, occupancy %, queue length (m), wait time (s), and congestion class."""
    cfg = thresholds or DEFAULT_THRESHOLDS
    lane_capacity_pcu = max(4.0, float(cfg.get("lane_capacity_pcu", 14.0)))

    normalized_counts = {
        "car": int(class_counts.get("car", 0)),
        "motorcycle": int(class_counts.get("motorcycle", 0)),
        "bus": int(class_counts.get("bus", 0)),
        "truck": int(class_counts.get("truck", 0)),
        "bicycle": int(class_counts.get("bicycle", 0)),
        "auto-rickshaw": int(class_counts.get("auto-rickshaw", 0)),
        "ambulance": int(class_counts.get("ambulance", 0)),
    }
    person_count = int(class_counts.get("person", 0))
    vehicle_count = sum(normalized_counts.values())

    pcu = sum(cnt * PCU_WEIGHTS.get(cls_name, 1.0) for cls_name, cnt in normalized_counts.items())
    occupancy_pct = min(100.0, (pcu / lane_capacity_pcu) * 100.0)
    queue_estimate_m = pcu * 6.0  # ~6 meters average headway per PCU in queued traffic

    # Combine spatial occupancy (75%) with starvation/wait time pressure (25%)
    wait_pressure = min(100.0, (current_wait_s / 90.0) * 100.0)
    demand_score = min(100.0, occupancy_pct * 0.78 + wait_pressure * 0.22)
    wait_estimate_s = round(current_wait_s + pcu * 2.4, 1)

    level = classify_congestion(demand_score, cfg)
    return LaneDensitySnapshot(
        lane_direction=lane_direction,
        data_source=data_source,
        vehicle_count=vehicle_count,
        class_counts=normalized_counts,
        person_count=person_count,
        pcu_equivalent=round(pcu, 2),
        queue_estimate_m=round(queue_estimate_m, 1),
        occupancy_pct=round(occupancy_pct, 1),
        wait_estimate_s=wait_estimate_s,
        demand_score=round(demand_score, 1),
        congestion_level=level,
    )


def build_virtual_profile_counts(profile: str) -> Dict[str, int]:
    """Deterministic configurable traffic presets for unobserved virtual lanes (never disguised as AI detections)."""
    presets: Dict[str, Dict[str, int]] = {
        "empty": {"car": 0, "motorcycle": 0, "bus": 0, "truck": 0, "bicycle": 0, "auto-rickshaw": 0},
        "low": {"car": 2, "motorcycle": 2, "bus": 0, "truck": 0, "bicycle": 1, "auto-rickshaw": 1},
        "medium": {"car": 4, "motorcycle": 3, "bus": 1, "truck": 1, "bicycle": 1, "auto-rickshaw": 2},
        "high": {"car": 6, "motorcycle": 4, "bus": 1, "truck": 1, "bicycle": 1, "auto-rickshaw": 3},
        "critical": {"car": 8, "motorcycle": 5, "bus": 2, "truck": 2, "bicycle": 1, "auto-rickshaw": 3},
    }
    return presets.get(profile.lower(), presets["low"]).copy()
