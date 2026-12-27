from __future__ import annotations

from app.services.density_service import build_virtual_profile_counts, calculate_lane_density, classify_congestion
from app.services.report_service import compute_fixed_vs_adaptive_comparison
from app.services.signal_service import SignalControllerManager


def test_density_thresholds_and_pcu_calculation():
    low = calculate_lane_density("North", build_virtual_profile_counts("low"), data_source="virtual_lane")
    med = calculate_lane_density("North", build_virtual_profile_counts("medium"), data_source="virtual_lane")
    high = calculate_lane_density("North", build_virtual_profile_counts("high"), data_source="virtual_lane")
    crit = calculate_lane_density("North", build_virtual_profile_counts("critical"), data_source="virtual_lane")

    assert low.congestion_level == "Low"
    assert med.congestion_level in ("Medium", "High")
    assert high.demand_score > med.demand_score
    assert crit.congestion_level in ("High", "Critical")
    assert crit.pcu_equivalent > high.pcu_equivalent > low.pcu_equivalent
    assert classify_congestion(15.0) == "Low"
    assert classify_congestion(40.0) == "Medium"
    assert classify_congestion(70.0) == "High"
    assert classify_congestion(90.0) == "Critical"


def test_signal_safety_interlocks_adaptive_and_fallback():
    mgr = SignalControllerManager()
    rt = mgr.get_or_init(99, mode="adaptive", min_green=12, max_green=50, amber_s=3, all_red_s=2, max_wait_s=60)

    # Heavy NS demand vs low EW demand -> adaptive green allocates longer NS green
    mgr.set_virtual_lane_counts(99, "North", preset="critical")
    mgr.set_virtual_lane_counts(99, "South", preset="high")
    mgr.set_virtual_lane_counts(99, "East", preset="empty")
    mgr.set_virtual_lane_counts(99, "West", preset="empty")

    ns_green = mgr.compute_adaptive_green(rt, "NS")
    ew_green = mgr.compute_adaptive_green(rt, "EW")
    assert ns_green > ew_green
    assert 12 <= ns_green <= 50
    assert 12 <= ew_green <= 50

    # Step through full cycle verifying no conflicting greens ever occur
    phases_seen = set()
    for _ in range(120):
        rt = mgr.step_second(99, 1)
        phases_seen.add(rt.active_phase)
        ns_g = rt.north_state == "GREEN" or rt.south_state == "GREEN"
        ew_g = rt.east_state == "GREEN" or rt.west_state == "GREEN"
        assert not (ns_g and ew_g), "Conflicting green signals occurred!"
    assert "NS_AMBER" in phases_seen
    assert "ALL_RED_1" in phases_seen
    assert "EW_GREEN" in phases_seen

    # Camera failure triggers safe fixed-time fallback
    mgr.set_camera_health(99, healthy=False, note="Webcam disconnected")
    assert rt.mode == "fixed_fallback"
    assert mgr.compute_adaptive_green(rt, "NS") == 25

    # Pedestrian crossing phase enters WALK and CLEARANCE safely
    mgr.set_camera_health(99, healthy=True)
    mgr.request_pedestrian_crossing(99)
    ped_seen = set()
    for _ in range(100):
        rt = mgr.step_second(99, 1)
        ped_seen.add(rt.pedestrian_state)
        if rt.pedestrian_state in ("WALK", "CLEARANCE"):
            assert rt.north_state == rt.south_state == rt.east_state == rt.west_state == "RED"
    assert "WALK" in ped_seen
    assert "CLEARANCE" in ped_seen

    # Emergency preemption forces green on requested lane only and auto-clears once crossed
    rt = mgr.trigger_emergency(99, "East", note="Ambulance corridor test", auto_clear_seconds=6, auto_clear=True)
    assert rt.mode == "emergency"
    assert rt.east_state == "GREEN"
    assert rt.north_state == rt.south_state == rt.west_state == "RED"

    # Stepping 6 seconds simulates priority vehicle crossing -> auto-clears to ALL_RED_1
    rt = mgr.step_second(99, 6)
    assert rt.emergency_active is False
    assert rt.active_phase == "ALL_RED_1"
    assert mgr.consume_ai_clear_flag(99) is not None


def test_fixed_vs_adaptive_delay_improvement_under_asymmetric_load():
    # Heavily asymmetric corridor (NS=85, EW=12)
    cmp_res = compute_fixed_vs_adaptive_comparison(ns_demand=85.0, ew_demand=12.0)
    assert cmp_res["adaptive"]["ns_green_s"] > cmp_res["adaptive"]["ew_green_s"]
    assert cmp_res["adaptive"]["weighted_avg_delay_s"] < cmp_res["fixed_time"]["weighted_avg_delay_s"]
    assert cmp_res["delay_reduction_pct"] > 0
