from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional

from app.services.density_service import LaneDensitySnapshot, build_virtual_profile_counts, calculate_lane_density


VALID_DIRECTIONS = ("North", "South", "East", "West")


@dataclass
class JunctionSignalRuntime:
    junction_id: int
    mode: str = "adaptive"  # adaptive | fixed_fallback | emergency | manual
    active_phase: str = "NS_GREEN"
    north_state: str = "GREEN"
    south_state: str = "GREEN"
    east_state: str = "RED"
    west_state: str = "RED"
    pedestrian_state: str = "DONT_WALK"  # DONT_WALK | WALK | CLEARANCE
    allocated_green_s: int = 20
    remaining_s: int = 20
    reason: str = "Adaptive baseline initialization"
    ns_wait_s: float = 0.0
    ew_wait_s: float = 0.0
    pedestrian_requested: bool = False
    pedestrian_detected_count: int = 0
    emergency_active: bool = False
    emergency_lane: Optional[str] = None
    emergency_auto_clear: bool = True
    emergency_elapsed_s: int = 0
    emergency_absence_frames: int = 0
    emergency_cleared_by_ai: bool = False
    emergency_clear_reason: Optional[str] = None
    camera_healthy: bool = True
    min_green: int = 12
    max_green: int = 50
    amber_s: int = 3
    all_red_s: int = 2
    max_wait_s: int = 85
    last_tick_ts: float = field(default_factory=time.time)
    lanes: Dict[str, LaneDensitySnapshot] = field(default_factory=dict)
    virtual_presets: Dict[str, str] = field(
        default_factory=lambda: {"North": "medium", "South": "medium", "East": "high", "West": "medium"}
    )

    def assert_no_conflicting_greens(self) -> None:
        ns_green = self.north_state == "GREEN" or self.south_state == "GREEN"
        ew_green = self.east_state == "GREEN" or self.west_state == "GREEN"
        if ns_green and ew_green:
            # Fail-safe all-red lock if invariant ever threatened
            self.north_state = self.south_state = self.east_state = self.west_state = "RED"
            self.active_phase = "ALL_RED_SAFETY"
            raise RuntimeError("Signal safety interlock triggered: conflicting green directions blocked.")


class SignalControllerManager:
    """In-memory real-time adaptive signal state machine synchronized with SQLite logs."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._states: Dict[int, JunctionSignalRuntime] = {}

    def get_or_init(
        self,
        junction_id: int,
        mode: str = "adaptive",
        min_green: int = 12,
        max_green: int = 50,
        amber_s: int = 3,
        all_red_s: int = 2,
        max_wait_s: int = 85,
        is_primary_webcam: bool = False,
    ) -> JunctionSignalRuntime:
        with self._lock:
            if junction_id not in self._states:
                rt = JunctionSignalRuntime(
                    junction_id=junction_id,
                    mode=mode,
                    min_green=min_green,
                    max_green=max_green,
                    amber_s=amber_s,
                    all_red_s=all_red_s,
                    max_wait_s=max_wait_s,
                )
                for d in VALID_DIRECTIONS:
                    counts = build_virtual_profile_counts(rt.virtual_presets[d])
                    rt.lanes[d] = calculate_lane_density(d, counts, data_source="virtual_lane")
                self._states[junction_id] = rt
            return self._states[junction_id]

    def update_lane_density(self, junction_id: int, snapshot: LaneDensitySnapshot) -> None:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)
            rt.lanes[snapshot.lane_direction] = snapshot
            if snapshot.lane_direction == "North" and snapshot.person_count > 0:
                rt.pedestrian_detected_count = snapshot.person_count

    def set_virtual_lane_counts(
        self,
        junction_id: int,
        lane_direction: str,
        class_counts: Optional[Dict[str, int]] = None,
        preset: Optional[str] = None,
        thresholds: Optional[Dict[str, float]] = None,
    ) -> LaneDensitySnapshot:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)
            if preset:
                rt.virtual_presets[lane_direction] = preset
                counts = build_virtual_profile_counts(preset)
            else:
                counts = class_counts or {}
            wait_s = rt.ns_wait_s if lane_direction in ("North", "South") else rt.ew_wait_s
            snap = calculate_lane_density(
                lane_direction=lane_direction,
                class_counts=counts,
                data_source="virtual_lane",
                thresholds=thresholds,
                current_wait_s=wait_s,
            )
            rt.lanes[lane_direction] = snap
            return snap

    def set_camera_health(self, junction_id: int, healthy: bool, note: str = "") -> JunctionSignalRuntime:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)
            rt.camera_healthy = healthy
            if not healthy and rt.mode == "adaptive":
                rt.mode = "fixed_fallback"
                rt.reason = f"Auto fallback to safe fixed-time control: {note or 'camera feed unavailable'}"
            elif healthy and rt.mode == "fixed_fallback" and not rt.emergency_active:
                rt.mode = "adaptive"
                rt.reason = "Camera healthy; adaptive AI control resumed"
            return rt

    def set_mode(self, junction_id: int, mode: str, reason: str = "") -> JunctionSignalRuntime:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)
            rt.mode = mode
            rt.reason = reason or f"Operator switched signal mode to {mode}"
            return rt

    def trigger_emergency(
        self,
        junction_id: int,
        lane_direction: str,
        note: str = "",
        auto_clear_seconds: int = 12,
        auto_clear: bool = True,
    ) -> JunctionSignalRuntime:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)
            rt.emergency_active = True
            rt.emergency_lane = lane_direction
            rt.emergency_auto_clear = auto_clear
            rt.emergency_elapsed_s = 0
            rt.emergency_absence_frames = 0
            rt.emergency_cleared_by_ai = False
            rt.emergency_clear_reason = None
            rt.mode = "emergency"
            rt.active_phase = "EMERGENCY_GREEN"
            rt.pedestrian_state = "DONT_WALK"
            if lane_direction in ("North", "South"):
                rt.north_state = "GREEN" if lane_direction == "North" else "RED"
                rt.south_state = "GREEN" if lane_direction == "South" else "RED"
                rt.east_state = "RED"
                rt.west_state = "RED"
            else:
                rt.north_state = "RED"
                rt.south_state = "RED"
                rt.east_state = "GREEN" if lane_direction == "East" else "RED"
                rt.west_state = "GREEN" if lane_direction == "West" else "RED"
            rt.allocated_green_s = max(6, auto_clear_seconds)
            rt.remaining_s = max(6, auto_clear_seconds)
            rt.reason = note or f"Emergency preemption confirmed for {lane_direction} corridor (auto-clears after vehicle crosses)"
            rt.assert_no_conflicting_greens()
            return rt

    @staticmethod
    def _clear_emergency_locked(rt: JunctionSignalRuntime, reason: str, by_ai: bool = False) -> None:
        rt.emergency_active = False
        rt.emergency_lane = None
        rt.emergency_elapsed_s = 0
        rt.emergency_absence_frames = 0
        rt.emergency_cleared_by_ai = by_ai
        rt.emergency_clear_reason = reason
        rt.mode = "adaptive" if rt.camera_healthy else "fixed_fallback"
        rt.active_phase = "ALL_RED_1"
        rt.north_state = rt.south_state = rt.east_state = rt.west_state = "RED"
        rt.remaining_s = rt.all_red_s
        rt.reason = reason

    def clear_emergency(
        self,
        junction_id: int,
        reason: str = "Emergency cleared -> entering all-red safety clearance before adaptive cycle",
        by_ai: bool = False,
    ) -> JunctionSignalRuntime:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)
            self._clear_emergency_locked(rt, reason=reason, by_ai=by_ai)
            return rt

    def consume_ai_clear_flag(self, junction_id: int) -> Optional[str]:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt and rt.emergency_cleared_by_ai:
                rt.emergency_cleared_by_ai = False
                return rt.emergency_clear_reason or "Auto-cleared after priority vehicle crossed intersection"
            return None

    def request_pedestrian_crossing(self, junction_id: int) -> JunctionSignalRuntime:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)
            rt.pedestrian_requested = True
            return rt

    def compute_adaptive_green(self, rt: JunctionSignalRuntime, target_axis: str) -> int:
        if rt.mode == "fixed_fallback":
            return 25
        ns_demand = max(
            rt.lanes.get("North", calculate_lane_density("North", {})).demand_score,
            rt.lanes.get("South", calculate_lane_density("South", {})).demand_score,
        )
        ew_demand = max(
            rt.lanes.get("East", calculate_lane_density("East", {})).demand_score,
            rt.lanes.get("West", calculate_lane_density("West", {})).demand_score,
        )
        total = ns_demand + ew_demand
        if total <= 1.0:
            return rt.min_green
        share = (ns_demand / total) if target_axis == "NS" else (ew_demand / total)
        span = rt.max_green - rt.min_green
        green = round(rt.min_green + share * span)
        return max(rt.min_green, min(rt.max_green, green))

    def step_second(self, junction_id: int, elapsed_s: int = 1) -> JunctionSignalRuntime:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)

            for _ in range(max(1, elapsed_s)):
                # Track waiting times for red directions
                if rt.north_state == "RED" and rt.south_state == "RED":
                    rt.ns_wait_s += 1.0
                else:
                    rt.ns_wait_s = 0.0
                if rt.east_state == "RED" and rt.west_state == "RED":
                    rt.ew_wait_s += 1.0
                else:
                    rt.ew_wait_s = 0.0

                if rt.active_phase == "EMERGENCY_GREEN":
                    rt.emergency_elapsed_s += 1
                rt.remaining_s -= 1

                # Starvation fairness guard: shorten active green if opposing axis approaches max_wait
                if rt.active_phase == "NS_GREEN" and rt.ew_wait_s >= rt.max_wait_s and rt.remaining_s > 2:
                    rt.remaining_s = 0
                    rt.reason = f"Fairness max-wait guard ({rt.max_wait_s}s) triggered for East-West"
                elif rt.active_phase == "EW_GREEN" and rt.ns_wait_s >= rt.max_wait_s and rt.remaining_s > 2:
                    rt.remaining_s = 0
                    rt.reason = f"Fairness max-wait guard ({rt.max_wait_s}s) triggered for North-South"

                if rt.remaining_s > 0:
                    continue

                # Phase transition state machine
                if rt.active_phase == "EMERGENCY_GREEN":
                    if rt.emergency_auto_clear:
                        self._clear_emergency_locked(
                            rt,
                            reason=f"Priority vehicle cleared {rt.emergency_lane} corridor -> restoring adaptive signals",
                            by_ai=True,
                        )
                    else:
                        rt.remaining_s = 10
                        rt.reason = f"Holding emergency corridor green ({rt.emergency_lane})"
                elif rt.active_phase == "NS_GREEN":
                    rt.active_phase = "NS_AMBER"
                    rt.north_state = rt.south_state = "AMBER"
                    rt.east_state = rt.west_state = "RED"
                    rt.remaining_s = rt.amber_s
                    rt.reason = "North-South amber clearance"
                elif rt.active_phase == "NS_AMBER":
                    rt.active_phase = "ALL_RED_1"
                    rt.north_state = rt.south_state = rt.east_state = rt.west_state = "RED"
                    rt.remaining_s = rt.all_red_s
                    rt.reason = "All-red intersection clearance"
                elif rt.active_phase == "ALL_RED_1":
                    if rt.pedestrian_requested:
                        rt.active_phase = "PEDESTRIAN_WALK"
                        rt.pedestrian_state = "WALK"
                        rt.pedestrian_requested = False
                        rt.remaining_s = 10
                        rt.reason = "Exclusive pedestrian scramble walk phase"
                    else:
                        self._enter_ew_green(rt)
                elif rt.active_phase == "PEDESTRIAN_WALK":
                    rt.active_phase = "PEDESTRIAN_CLEAR"
                    rt.pedestrian_state = "CLEARANCE"
                    rt.remaining_s = 4
                    rt.reason = "Pedestrian flashing clearance interval"
                elif rt.active_phase == "PEDESTRIAN_CLEAR":
                    rt.pedestrian_state = "DONT_WALK"
                    self._enter_ew_green(rt)
                elif rt.active_phase == "EW_GREEN":
                    rt.active_phase = "EW_AMBER"
                    rt.north_state = rt.south_state = "RED"
                    rt.east_state = rt.west_state = "AMBER"
                    rt.remaining_s = rt.amber_s
                    rt.reason = "East-West amber clearance"
                elif rt.active_phase == "EW_AMBER":
                    rt.active_phase = "ALL_RED_2"
                    rt.north_state = rt.south_state = rt.east_state = rt.west_state = "RED"
                    rt.remaining_s = rt.all_red_s
                    rt.reason = "All-red intersection clearance"
                elif rt.active_phase in ("ALL_RED_2", "ALL_RED_SAFETY"):
                    self._enter_ns_green(rt)

            rt.assert_no_conflicting_greens()
            rt.last_tick_ts = time.time()
            return rt

    def _enter_ns_green(self, rt: JunctionSignalRuntime) -> None:
        green_s = self.compute_adaptive_green(rt, "NS")
        rt.active_phase = "NS_GREEN"
        rt.north_state = rt.south_state = "GREEN"
        rt.east_state = rt.west_state = "RED"
        rt.pedestrian_state = "DONT_WALK"
        rt.allocated_green_s = green_s
        rt.remaining_s = green_s
        ns_d = max(rt.lanes["North"].demand_score, rt.lanes["South"].demand_score)
        rt.reason = (
            f"Fixed fallback NS green ({green_s}s)"
            if rt.mode == "fixed_fallback"
            else f"Adaptive NS green ({green_s}s) based on NS demand {ns_d:.1f}"
        )

    def _enter_ew_green(self, rt: JunctionSignalRuntime) -> None:
        green_s = self.compute_adaptive_green(rt, "EW")
        rt.active_phase = "EW_GREEN"
        rt.north_state = rt.south_state = "RED"
        rt.east_state = rt.west_state = "GREEN"
        rt.pedestrian_state = "DONT_WALK"
        rt.allocated_green_s = green_s
        rt.remaining_s = green_s
        ew_d = max(rt.lanes["East"].demand_score, rt.lanes["West"].demand_score)
        rt.reason = (
            f"Fixed fallback EW green ({green_s}s)"
            if rt.mode == "fixed_fallback"
            else f"Adaptive EW green ({green_s}s) based on EW demand {ew_d:.1f}"
        )

    def serialize(self, junction_id: int) -> Dict[str, Any]:
        with self._lock:
            rt = self._states.get(junction_id)
            if rt is None:
                rt = self.get_or_init(junction_id)
            return {
                "junction_id": rt.junction_id,
                "mode": rt.mode,
                "active_phase": rt.active_phase,
                "signals": {
                    "North": rt.north_state,
                    "South": rt.south_state,
                    "East": rt.east_state,
                    "West": rt.west_state,
                },
                "pedestrian_state": rt.pedestrian_state,
                "pedestrian_requested": rt.pedestrian_requested,
                "pedestrian_detected_count": rt.pedestrian_detected_count,
                "allocated_green_s": rt.allocated_green_s,
                "remaining_s": rt.remaining_s,
                "reason": rt.reason,
                "ns_wait_s": round(rt.ns_wait_s, 1),
                "ew_wait_s": round(rt.ew_wait_s, 1),
                "emergency_active": rt.emergency_active,
                "emergency_lane": rt.emergency_lane,
                "camera_healthy": rt.camera_healthy,
                "constraints": {
                    "min_green": rt.min_green,
                    "max_green": rt.max_green,
                    "amber_s": rt.amber_s,
                    "all_red_s": rt.all_red_s,
                    "max_wait_s": rt.max_wait_s,
                },
                "lanes": {d: snap.to_dict() for d, snap in rt.lanes.items()},
                "simulation_disclaimer": "Software adaptive signal simulation (no physical traffic controller hardware attached).",
            }


signal_manager = SignalControllerManager()
