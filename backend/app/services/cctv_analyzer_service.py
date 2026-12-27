from __future__ import annotations

import time
from collections import defaultdict
from typing import Any, Dict, List

import cv2

from app.db.models import Junction
from app.services.density_service import calculate_lane_density, classify_congestion
from app.services.report_service import compute_fixed_vs_adaptive_comparison
from app.services.signal_service import signal_manager
from app.services.vision_service import vision_engine


ARM_HI = {
    "North": "नॉर्थ",
    "South": "साउथ",
    "East": "ईस्ट",
    "West": "वेस्ट",
}

CLS_HI = {
    "car": "कारें",
    "motorcycle": "मोटरसाइकिलें",
    "bus": "बसें",
    "truck": "ट्रक",
    "bicycle": "साइकिलें",
    "person": "पैदल यात्री",
    "auto-rickshaw": "ऑटो-रिक्शा",
    "ambulance": "एम्बुलेंस",
}


def assign_four_way_arm(cx: float, cy: float, split_y: float = 0.65) -> str:
    """Map normalized (cx, cy) on an overhead or elevated 4-way chauraha frame to North/South/East/West."""
    if cx < 0.5 and cy < split_y:
        return "North"
    if cx >= 0.5 and cy >= split_y:
        return "South"
    if cx >= 0.5 and cy < split_y:
        return "East"
    return "West"


def _compute_adaptive_axis_green(
    ns_demand: float,
    ew_demand: float,
    min_green: int,
    max_green: int,
) -> tuple[int, int]:
    """Scale cycle duration proportionally to load so light traffic uses snappy greens and rush gets capacity."""
    total_d = max(1.0, ns_demand + ew_demand)
    load_factor = max(0.22, min(1.0, total_d / 75.0))
    effective_span = (max_green - min_green) * load_factor
    ns_green_s = max(
        min_green,
        min(max_green, round(min_green + (ns_demand / total_d) * effective_span)),
    )
    ew_green_s = max(
        min_green,
        min(max_green, round(min_green + (ew_demand / total_d) * effective_span)),
    )
    return ns_green_s, ew_green_s


def evaluate_four_way_frame_decision(
    junction: Junction,
    vout: Dict[str, Any],
    thresholds: Dict[str, float] | None = None,
    four_way_chauraha: bool = True,
    lane_direction: str = "North",
    timestamp_s: float = 0.0,
    simulate_emergency: bool = False,
    forced_emg_arm: str = "South",
    split_y: float = 0.65,
) -> Dict[str, Any]:
    """Compute 4-arm densities, GREEN/RED assignment, and Hindi/English control explanation for a frame."""
    arm_class_counts: Dict[str, Dict[str, int]] = {
        "North": defaultdict(int),
        "South": defaultdict(int),
        "East": defaultdict(int),
        "West": defaultdict(int),
    }
    detections_tagged: List[Dict[str, Any]] = []
    for det in vout.get("detections", []):
        x1, y1, x2, y2 = det["bbox"]
        cx = (x1 + x2) / 2.0
        cy = (y1 + y2) / 2.0
        arm = assign_four_way_arm(cx, cy, split_y=split_y) if four_way_chauraha else lane_direction
        det_copy = dict(det)
        det_copy["arm"] = arm
        detections_tagged.append(det_copy)
        arm_class_counts[arm][det["class"]] += 1

    four_way_snaps: Dict[str, Any] = {}
    for arm_name in ("North", "South", "East", "West"):
        four_way_snaps[arm_name] = calculate_lane_density(
            lane_direction=arm_name,
            class_counts=dict(arm_class_counts[arm_name]),
            data_source="uploaded_video",
            thresholds=thresholds,
        )

    if four_way_chauraha:
        ns_demand = max(four_way_snaps["North"].demand_score, four_way_snaps["South"].demand_score)
        ew_demand = max(four_way_snaps["East"].demand_score, four_way_snaps["West"].demand_score)
        ns_veh = four_way_snaps["North"].vehicle_count + four_way_snaps["South"].vehicle_count
        ew_veh = four_way_snaps["East"].vehicle_count + four_way_snaps["West"].vehicle_count
    else:
        focus = four_way_snaps[lane_direction]
        ns_demand = focus.demand_score if lane_direction in ("North", "South") else 18.0
        ew_demand = focus.demand_score if lane_direction in ("East", "West") else 18.0
        ns_veh = focus.vehicle_count if lane_direction in ("North", "South") else 1
        ew_veh = focus.vehicle_count if lane_direction in ("East", "West") else 1

    max_q = max(s.queue_estimate_m for s in four_way_snaps.values())
    real_amb = [d for d in detections_tagged if d["class"] == "ambulance"]
    emg_detected = len(real_amb) > 0 or simulate_emergency
    emg_arm = real_amb[0]["arm"] if real_amb else (forced_emg_arm if four_way_chauraha else lane_direction)

    ns_green_s, ew_green_s = _compute_adaptive_axis_green(
        ns_demand=ns_demand,
        ew_demand=ew_demand,
        min_green=junction.min_green_seconds,
        max_green=junction.max_green_seconds,
    )

    if emg_detected:
        rec_phase = "EMERGENCY_GREEN"
        rec_signals = {a: ("GREEN" if a == emg_arm else "RED") for a in ("North", "South", "East", "West")}
        dur_s = 12
        emg_source = "custom_yolo_ambulance" if real_amb else "scenario_simulation"
        arm_hi = ARM_HI.get(emg_arm, emg_arm)
        reason = (
            f"EMERGENCY ROUTE on {emg_arm} road ({emg_source}): Force {emg_arm} GREEN (12s), lock other 3 roads RED, "
            f"and auto-clear once priority vehicle exits."
        )
        spoken_en = (
            f"Priority alert! Emergency vehicle on the {emg_arm} approach. "
            f"Locking all cross streets red and forcing immediate green on {emg_arm} road."
        )
        spoken_hi = (
            f"इमरजेंसी अलर्ट! {arm_hi} रास्ते पर इमरजेंसी वाहन आया है। "
            f"बाकी तीनों रास्तों को तुरंत रेड करके {arm_hi} रोड को ग्रीन कॉरिडोर दिया जा रहा है।"
        )
    elif vout.get("vehicle_count", 0) == 0 and vout.get("person_count", 0) >= 2:
        rec_phase = "PEDESTRIAN_WALK"
        rec_signals = {"North": "RED", "South": "RED", "East": "RED", "West": "RED"}
        dur_s = 14
        reason = f"PEDESTRIAN CROSSING: {vout['person_count']} pedestrians detected -> hold all 4 roads RED."
        spoken_en = (
            f"{vout['person_count']} pedestrians are crossing with clear roads. "
            f"Holding all four directions red for safe pedestrian passage."
        )
        spoken_hi = (
            f"चौराहे पर {vout['person_count']} पैदल यात्री पार कर रहे हैं। "
            f"सुरक्षा के लिए चारों रास्तों को रेड सिग्नल पर रोका गया है।"
        )
    elif ns_demand >= ew_demand:
        rec_phase = "NS_GREEN"
        rec_signals = {"North": "GREEN", "South": "GREEN", "East": "RED", "West": "RED"}
        dur_s = ns_green_s
        reason = (
            f"NORTH & SOUTH GREEN ({dur_s}s) | EAST & WEST RED: NS {ns_veh} vehicles (Demand {ns_demand:.1f}) "
            f"vs EW {ew_veh} vehicles (Demand {ew_demand:.1f})."
        )
        spoken_en = (
            f"North and South lead demand with {ns_veh} vehicles. Keep North-South green for {dur_s} seconds while East-West waits on red."
        )
        spoken_hi = (
            f"अभी नॉर्थ-साउथ कॉरिडोर पर ज़्यादा दबाव ({ns_veh} गाड़ियाँ) है, इसलिए नॉर्थ-साउथ को {dur_s} सेकंड ग्रीन रखें और ईस्ट-वेस्ट को रेड रखें।"
        )
    else:
        rec_phase = "EW_GREEN"
        rec_signals = {"North": "RED", "South": "RED", "East": "GREEN", "West": "GREEN"}
        dur_s = ew_green_s
        reason = (
            f"EAST & WEST GREEN ({dur_s}s) | NORTH & SOUTH RED: EW {ew_veh} vehicles (Demand {ew_demand:.1f}) "
            f"vs NS {ns_veh} vehicles (Demand {ns_demand:.1f})."
        )
        spoken_en = (
            f"East and West carry heavier load with {ew_veh} vehicles. Switch East-West green for {dur_s} seconds."
        )
        spoken_hi = (
            f"ईस्ट-वेस्ट रास्ते पर {ew_veh} गाड़ियों का दबाव बढ़ गया है, इसलिए अब ईस्ट-वेस्ट को {dur_s} सेकंड का ग्रीन सिग्नल दें।"
        )

    return {
        "timestamp_s": timestamp_s,
        "split_y": round(split_y, 3),
        "detections": detections_tagged,
        "arms": {k: s.to_dict() for k, s in four_way_snaps.items()},
        "arm_snaps": four_way_snaps,
        "ns_demand": round(ns_demand, 1),
        "ew_demand": round(ew_demand, 1),
        "ns_vehicles": ns_veh,
        "ew_vehicles": ew_veh,
        "max_queue_m": round(max_q, 1),
        "active_phase": rec_phase,
        "signals": rec_signals,
        "recommended_green_s": dur_s,
        "emergency_active_here": emg_detected,
        "emergency_arm": emg_arm if emg_detected else None,
        "control_reason": reason,
        "spoken_en": spoken_en,
        "spoken_hi": spoken_hi,
    }


CLS_HI_SINGULAR = {
    "car": "कार",
    "motorcycle": "मोटरसाइकिल",
    "bus": "बस",
    "truck": "ट्रक",
    "bicycle": "साइकिल",
    "person": "पैदल यात्री",
    "auto-rickshaw": "ऑटो-रिक्शा",
    "ambulance": "एम्बुलेंस",
}


def _describe_classes_hi(peak_counts: Dict[str, int]) -> str:
    parts = []
    for cls_name, cnt in peak_counts.items():
        if cnt <= 0:
            continue
        label = CLS_HI_SINGULAR.get(cls_name, cls_name) if cnt == 1 else CLS_HI.get(cls_name, cls_name)
        parts.append(f"{cnt} {label}")
    if not parts:
        return "हल्का वाहन यातायात"
    if len(parts) == 1:
        return parts[0]
    return ", ".join(parts[:-1]) + " और " + parts[-1]


def analyze_cctv_video_full(
    video_path: str,
    junction: Junction,
    lane_direction: str = "North",
    max_sampled_frames: int = 24,
    confidence: float = 0.25,
    thresholds: Dict[str, float] | None = None,
    simulate_emergency_midvideo: bool = False,
    four_way_chauraha: bool = True,
) -> Dict[str, Any]:
    """Deeply analyze an uploaded CCTV video end-to-end: detections, coherent signal plan, trend prediction, and fluent voice report."""
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise ValueError("Unable to open uploaded video file with OpenCV.")

    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 25.0)
    if fps <= 1.0 or fps > 120.0:
        fps = 25.0
    duration_s = round(total_frames / fps, 2) if total_frames > 0 else 0.0

    target_samples = max(6, min(48, max_sampled_frames))
    if total_frames > target_samples:
        step = total_frames / float(target_samples)
        sample_indices = [min(total_frames - 1, int(i * step)) for i in range(target_samples)]
    else:
        sample_indices = list(range(0, max(1, total_frames), max(1, total_frames // target_samples or 1)))[:target_samples]

    stream_key = f"cctv_deep_j{junction.id}_{lane_direction}_{int(time.time())}"
    vision_engine.reset_stream(stream_key)

    # Pass 1: Run pure per-frame YOLO detection (enable_tracking=False prevents sparse-jump track drops)
    raw_frames: List[tuple[int, float, Dict[str, Any]]] = []
    all_cy_values: List[float] = []
    peak_counts: Dict[str, int] = {}

    effective_conf = max(0.18, min(confidence, 0.28))

    for frame_idx in sample_indices:
        if total_frames > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
        ok, frame = cap.read()
        if not ok or frame is None:
            continue
        ts_s = round(frame_idx / fps, 2)
        vout = vision_engine.infer_frame(
            frame,
            stream_key=stream_key,
            confidence=effective_conf,
            apply_clahe=True,
            enable_tracking=False,
            imgsz=640,
        )
        for k, v in vout["active_counts"].items():
            peak_counts[k] = max(peak_counts.get(k, 0), v)
        for d in vout.get("detections", []):
            if d["class"] != "person":
                all_cy_values.append((d["bbox"][1] + d["bbox"][3]) / 2.0)
        raw_frames.append((frame_idx, ts_s, vout))

    cap.release()
    if not raw_frames:
        raise ValueError("Uploaded video contained zero readable frames.")

    # Dynamically align vertical road divider to actual traffic camera horizon
    if all_cy_values:
        sorted_cy = sorted(all_cy_values)
        median_cy = sorted_cy[len(sorted_cy) // 2]
        dynamic_split_y = max(0.46, min(0.75, median_cy))
    else:
        dynamic_split_y = 0.65

    signal_manager.get_or_init(
        junction.id,
        mode=junction.mode,
        min_green=junction.min_green_seconds,
        max_green=junction.max_green_seconds,
        amber_s=junction.amber_seconds,
        all_red_s=junction.all_red_seconds,
        max_wait_s=junction.max_wait_seconds,
        is_primary_webcam=junction.is_primary_webcam,
    )

    timeline: List[Dict[str, Any]] = []
    arm_totals: Dict[str, int] = {"North": 0, "South": 0, "East": 0, "West": 0}
    all_ns_demands: List[float] = []
    all_ew_demands: List[float] = []
    all_queues: List[float] = []
    all_latencies: List[float] = []
    emergency_moments: List[Dict[str, Any]] = []
    last_vision = None
    last_four_way_snaps: Dict[str, Any] = {}

    for sample_idx, (frame_idx, ts_s, vout) in enumerate(raw_frames):
        sim_emg_here = simulate_emergency_midvideo and (
            int(len(raw_frames) * 0.42) <= sample_idx <= int(len(raw_frames) * 0.62)
        )
        dec = evaluate_four_way_frame_decision(
            junction=junction,
            vout=vout,
            thresholds=thresholds,
            four_way_chauraha=four_way_chauraha,
            lane_direction=lane_direction,
            timestamp_s=ts_s,
            simulate_emergency=sim_emg_here,
            split_y=dynamic_split_y,
        )

        for arm_name, snap in dec["arm_snaps"].items():
            arm_totals[arm_name] += snap.vehicle_count

        all_ns_demands.append(dec["ns_demand"])
        all_ew_demands.append(dec["ew_demand"])
        all_queues.append(dec["max_queue_m"])
        all_latencies.append(vout["inference_ms"])

        if dec["emergency_active_here"]:
            emergency_moments.append(
                {
                    "timestamp_s": ts_s,
                    "frame_index": frame_idx,
                    "source": "custom_yolo_ambulance" if any(d["class"] == "ambulance" for d in dec["detections"]) else "scenario_simulation",
                    "lane_direction": dec["emergency_arm"],
                    "action": f"Amber/All-Red -> Force {dec['emergency_arm']} GREEN -> Auto-Clear on Exit",
                }
            )

        timeline.append(
            {
                "timestamp_s": ts_s,
                "video_frame": frame_idx,
                "vehicle_count": vout["vehicle_count"],
                "person_count": vout["person_count"],
                "demand_score": round(max(dec["ns_demand"], dec["ew_demand"]), 1),
                "ns_demand": dec["ns_demand"],
                "ew_demand": dec["ew_demand"],
                "ns_vehicles": dec["ns_vehicles"],
                "ew_vehicles": dec["ew_vehicles"],
                "queue_estimate_m": dec["max_queue_m"],
                "inference_ms": vout["inference_ms"],
                "active_phase": dec["active_phase"],
                "signals": dec["signals"],
                "recommended_green_s": dec["recommended_green_s"],
                "emergency_active_here": dec["emergency_active_here"],
                "emergency_arm": dec["emergency_arm"],
                "control_reason": dec["control_reason"],
                "spoken_en": dec["spoken_en"],
                "spoken_hi": dec["spoken_hi"],
                "arms": dec["arms"],
                "detections": dec["detections"],
                "quality_warnings": vout["quality"]["warnings"],
            }
        )
        last_vision = vout
        last_four_way_snaps = dec["arm_snaps"]

    assert last_vision is not None

    avg_ns = round(sum(all_ns_demands) / len(all_ns_demands), 1)
    avg_ew = round(sum(all_ew_demands) / len(all_ew_demands), 1)
    peak_demand = round(max(max(all_ns_demands), max(all_ew_demands)), 1)
    peak_queue = round(max(all_queues), 1)
    avg_latency = round(sum(all_latencies) / len(all_latencies), 2)

    comparison = compute_fixed_vs_adaptive_comparison(
        ns_demand=avg_ns,
        ew_demand=avg_ew,
        min_green=junction.min_green_seconds,
        max_green=junction.max_green_seconds,
        amber_s=junction.amber_seconds,
        all_red_s=junction.all_red_seconds,
    )

    # Trend & Predictive Forecasting (compare first half vs second half of the uploaded video)
    mid = max(1, len(timeline) // 2)
    early_slice = timeline[:mid]
    late_slice = timeline[mid:] if len(timeline) > 1 else timeline
    early_ns = sum(t["ns_demand"] for t in early_slice) / len(early_slice)
    late_ns = sum(t["ns_demand"] for t in late_slice) / len(late_slice)
    early_ew = sum(t["ew_demand"] for t in early_slice) / len(early_slice)
    late_ew = sum(t["ew_demand"] for t in late_slice) / len(late_slice)

    early_total = early_ns + early_ew
    late_total = late_ns + late_ew
    delta_pct = round(((late_total - early_total) / max(4.0, early_total)) * 100.0, 1)

    if delta_pct > 12.0:
        trend_direction = "rising"
        trend_hi = "आगे ट्रैफ़िक का दबाव बढ़ने वाला है"
        trend_en = "traffic demand is rising across the clip"
    elif delta_pct < -12.0:
        trend_direction = "clearing"
        trend_hi = "ट्रैफ़िक धीरे-धीरे हल्का हो रहा है"
        trend_en = "traffic congestion is gradually clearing"
    else:
        trend_direction = "steady"
        trend_hi = "ट्रैफ़िक दबाव स्थिर बना हुआ है"
        trend_en = "traffic flow remains steady"

    pred_ns = round(max(2.0, min(100.0, avg_ns + (late_ns - early_ns) * 0.65)), 1)
    pred_ew = round(max(2.0, min(100.0, avg_ew + (late_ew - early_ew) * 0.65)), 1)
    pred_ns_green_s, pred_ew_green_s = _compute_adaptive_axis_green(
        ns_demand=pred_ns,
        ew_demand=pred_ew,
        min_green=junction.min_green_seconds,
        max_green=junction.max_green_seconds,
    )
    predicted_congestion = classify_congestion(max(pred_ns, pred_ew))

    # Build Coherent Time-Windowed Signal Control Schedule ("Kab Kaun Sa Signal Dena Chahiye")
    # Partition video into smooth 3..5 operational blocks instead of chaotic frame-by-frame flickering
    num_blocks = min(4, max(2, len(timeline) // 4)) if len(timeline) >= 4 else len(timeline)
    block_size = max(1, len(timeline) // num_blocks)
    signal_schedule: List[Dict[str, Any]] = []
    for b_idx in range(num_blocks):
        start_i = b_idx * block_size
        end_i = len(timeline) if b_idx == num_blocks - 1 else min(len(timeline), (b_idx + 1) * block_size)
        chunk = timeline[start_i:end_i]
        if not chunk:
            continue
        start_s = chunk[0]["timestamp_s"]
        end_s = duration_s if b_idx == num_blocks - 1 and duration_s > chunk[-1]["timestamp_s"] else chunk[-1]["timestamp_s"]
        avg_b_ns = sum(c["ns_demand"] for c in chunk) / len(chunk)
        avg_b_ew = sum(c["ew_demand"] for c in chunk) / len(chunk)
        peak_b_ns_v = max(c["ns_vehicles"] for c in chunk)
        peak_b_ew_v = max(c["ew_vehicles"] for c in chunk)
        peak_peds = max(c["person_count"] for c in chunk)
        chunk_emg = next((c for c in chunk if c["emergency_active_here"]), None)

        b_ns_g, b_ew_g = _compute_adaptive_axis_green(
            ns_demand=avg_b_ns,
            ew_demand=avg_b_ew,
            min_green=junction.min_green_seconds,
            max_green=junction.max_green_seconds,
        )

        if chunk_emg:
            emg_arm = chunk_emg["emergency_arm"] or "South"
            phase = "EMERGENCY_GREEN"
            sigs = {a: ("GREEN" if a == emg_arm else "RED") for a in ("North", "South", "East", "West")}
            dur_rec = 12
            reason = f"Emergency corridor active on {emg_arm} road -> force {emg_arm} GREEN (12s) and hold cross-traffic RED."
            action_hi = f"{start_s:.0f} से {end_s:.0f} सेकंड के बीच {ARM_HI.get(emg_arm, emg_arm)} रोड पर इमरजेंसी वाहन के लिए तुरंत ग्रीन कॉरिडोर दें।"
        elif max(peak_b_ns_v, peak_b_ew_v) == 0 and peak_peds >= 2:
            phase = "PEDESTRIAN_WALK"
            sigs = {"North": "RED", "South": "RED", "East": "RED", "West": "RED"}
            dur_rec = 14
            reason = f"Pedestrian wave ({peak_peds} people) with low vehicular queue -> All-Red WALK phase (14s)."
            action_hi = f"{start_s:.0f} से {end_s:.0f} सेकंड के बीच पैदल यात्रियों के लिए चारों सिग्नल रेड रखें।"
        elif avg_b_ns >= avg_b_ew:
            phase = "NS_GREEN"
            sigs = {"North": "GREEN", "South": "GREEN", "East": "RED", "West": "RED"}
            dur_rec = b_ns_g
            reason = (
                f"Window {start_s:.1f}s-{end_s:.1f}s: Give North & South GREEN ({dur_rec}s), East & West RED "
                f"(NS peak {peak_b_ns_v} veh, demand {avg_b_ns:.1f} vs EW {avg_b_ew:.1f})."
            )
            action_hi = (
                f"{start_s:.0f} से {end_s:.0f} सेकंड तक नॉर्थ-साउथ को {dur_rec} सेकंड ग्रीन दें और ईस्ट-वेस्ट को रेड रखें।"
            )
        else:
            phase = "EW_GREEN"
            sigs = {"North": "RED", "South": "RED", "East": "GREEN", "West": "GREEN"}
            dur_rec = b_ew_g
            reason = (
                f"Window {start_s:.1f}s-{end_s:.1f}s: Switch East & West GREEN ({dur_rec}s), North & South RED "
                f"(EW peak {peak_b_ew_v} veh, demand {avg_b_ew:.1f} vs NS {avg_b_ns:.1f})."
            )
            action_hi = (
                f"{start_s:.0f} से {end_s:.0f} सेकंड तक ईस्ट-वेस्ट को {dur_rec} सेकंड ग्रीन दें और नॉर्थ-साउथ को रेड रखें।"
            )

        entry = {
            "start_time_s": round(start_s, 1),
            "end_time_s": round(end_s, 1),
            "window_label": f"{start_s:.0f}s - {end_s:.0f}s",
            "phase": phase,
            "signals": sigs,
            "recommended_duration_s": dur_rec,
            "ns_vehicles": peak_b_ns_v,
            "ew_vehicles": peak_b_ew_v,
            "demand_score": round(max(avg_b_ns, avg_b_ew), 1),
            "reason": reason,
            "action_hi": action_hi,
        }
        if signal_schedule and signal_schedule[-1]["phase"] == phase:
            prev = signal_schedule[-1]
            prev["end_time_s"] = entry["end_time_s"]
            prev["window_label"] = f"{prev['start_time_s']:.0f}s - {prev['end_time_s']:.0f}s"
            prev["recommended_duration_s"] = max(prev["recommended_duration_s"], dur_rec)
            prev["ns_vehicles"] = max(prev["ns_vehicles"], peak_b_ns_v)
            prev["ew_vehicles"] = max(prev["ew_vehicles"], peak_b_ew_v)
            prev["demand_score"] = max(prev["demand_score"], entry["demand_score"])
            arm_phrase = (
                f"नॉर्थ-साउथ को {prev['recommended_duration_s']} सेकंड ग्रीन दें और ईस्ट-वेस्ट को रेड रखें।"
                if phase == "NS_GREEN"
                else (
                    f"ईस्ट-वेस्ट को {prev['recommended_duration_s']} सेकंड ग्रीन दें और नॉर्थ-साउथ को रेड रखें।"
                    if phase == "EW_GREEN"
                    else prev["action_hi"]
                )
            )
            if phase in ("NS_GREEN", "EW_GREEN"):
                prev["action_hi"] = f"{prev['start_time_s']:.0f} से {prev['end_time_s']:.0f} सेकंड तक {arm_phrase}"
        else:
            signal_schedule.append(entry)

    busiest_arm = max(arm_totals, key=lambda k: arm_totals[k])
    busiest_hi = ARM_HI.get(busiest_arm, busiest_arm)
    total_arm_detections = sum(arm_totals.values())
    cls_str = ", ".join(f"{v} {k}" for k, v in peak_counts.items()) or "light traffic"
    cls_hi_str = _describe_classes_hi(peak_counts)

    adapt_ns_g = comparison["adaptive"]["ns_green_s"]
    adapt_ew_g = comparison["adaptive"]["ew_green_s"]
    savings_pct = comparison["delay_reduction_pct"]

    if avg_ns >= avg_ew:
        first_phase_hi = f"सबसे पहले नॉर्थ और साउथ रास्ते को {adapt_ns_g} सेकंड का ग्रीन सिग्नल दिया जाए, जबकि ईस्ट और वेस्ट को रेड रखा जाए। उसके बाद {junction.amber_seconds} सेकंड येलो और {junction.all_red_seconds} सेकंड ऑल-रेड सेफ्टी गैप देकर ईस्ट और वेस्ट को {adapt_ew_g} सेकंड का ग्रीन सिग्नल चलाएं।"
        first_phase_en = f"First keep North and South GREEN for {adapt_ns_g} seconds while holding East and West RED, then insert {junction.amber_seconds} seconds Amber and {junction.all_red_seconds} seconds All-Red clearance before giving East and West {adapt_ew_g} seconds GREEN."
    else:
        first_phase_hi = f"सबसे पहले ईस्ट और वेस्ट रास्ते को {adapt_ew_g} सेकंड का ग्रीन सिग्नल दिया जाए, जबकि नॉर्थ और साउथ को रेड रखा जाए। उसके बाद {junction.amber_seconds} सेकंड येलो और {junction.all_red_seconds} सेकंड ऑल-रेड सेफ्टी गैप देकर नॉर्थ और साउथ को {adapt_ns_g} सेकंड का ग्रीन सिग्नल चलाएं।"
        first_phase_en = f"First keep East and West GREEN for {adapt_ew_g} seconds while holding North and South RED, then transition safely through {junction.amber_seconds} seconds Amber and {junction.all_red_seconds} seconds All-Red before opening North and South for {adapt_ns_g} seconds."

    savings_hi = (
        f"इस एआई कंट्रोल से आम फिक्स्ड सिग्नल के मुकाबले इंतज़ार का समय {abs(savings_pct)} प्रतिशत कम होगा।"
        if savings_pct >= 0
        else "एआई सिग्नल साइकिल को कम ट्रैफ़िक के हिसाब से छोटा रखकर अनावश्यक इंतज़ार बचाता है।"
    )

    full_voice_report_en = (
        f"Complete AI inspection finished for your {duration_s:.0f}-second video ({cls_str}). "
        f"The heaviest load is on the {busiest_arm} approach, and {trend_en}. "
        f"Recommended traffic control plan: {first_phase_en} "
        f"For the next cycle prediction, we forecast {predicted_congestion} congestion with {pred_ns_green_s} seconds recommended for North-South and {pred_ew_green_s} seconds for East-West, reducing delay by {max(0.0, savings_pct)} percent."
    )

    full_voice_report_hi = (
        f"नमस्ते! मैंने आपकी {duration_s:.0f} सेकंड की पूरी ट्रैफ़िक वीडियो का विश्लेषण कर लिया है। "
        f"इस वीडियो में {cls_hi_str} रिकॉर्ड हुए हैं, और सबसे ज़्यादा दबाव {busiest_hi} रास्ते पर है। "
        f"इस चौराहे का सिग्नल ऐसे कंट्रोल करना चाहिए: {first_phase_hi} "
        f"एआई भविष्यवाणी के अनुसार, वीडियो के ट्रेंड में {trend_hi}, इसलिए अगले साइकिल में नॉर्थ-साउथ को {pred_ns_green_s} सेकंड और ईस्ट-वेस्ट को {pred_ew_green_s} सेकंड देना सबसे सही रहेगा। "
        f"{savings_hi}"
    )

    emergency_routing_plan = [
        {
            "step": 1,
            "time_offset": "T + 0s",
            "title": "4-Way Detection / Corridor Trigger",
            "detail": "AI monitors all 4 chauraha arms; custom ambulance weights or operator confirmation locks onto the priority road.",
        },
        {
            "step": 2,
            "time_offset": "T + 0s to T + 5s",
            "title": "Cross-Street Amber + All-Red Safety Lock",
            "detail": f"Other 3 chauraha directions transition through {junction.amber_seconds}s AMBER and {junction.all_red_seconds}s ALL_RED clearance.",
        },
        {
            "step": 3,
            "time_offset": "T + 5s",
            "title": "Flush Queue & Force Priority GREEN",
            "detail": f"AI forces EMERGENCY_GREEN on the ambulance's road to flush the {peak_queue}m queue and open the chauraha.",
        },
        {
            "step": 4,
            "time_offset": "T + 5s (Corridor)",
            "title": "Multi-Junction Green Wave (J1 -> J2 -> J3)",
            "detail": "Downstream intersections align offsets (+24s, +44s) so the emergency vehicle crosses next chaurahas non-stop.",
        },
        {
            "step": 5,
            "time_offset": "On Crossing Exit",
            "title": "Auto Emergency OFF & Voice Confirmation",
            "detail": "Once ByteTrack confirms exit across the junction, AI switches emergency OFF and restores adaptive timing.",
        },
    ]

    return {
        "data_source": "uploaded_video",
        "four_way_chauraha": four_way_chauraha,
        "lane_direction": lane_direction,
        "split_y": round(dynamic_split_y, 3),
        "video_meta": {
            "total_frames": total_frames,
            "fps": round(fps, 2),
            "duration_s": duration_s,
            "sampled_frames": len(timeline),
        },
        "summary": {
            "total_unique_crossed": last_vision["total_crossed"],
            "crossed_by_class": last_vision["crossed_totals"],
            "peak_class_counts": peak_counts,
            "busiest_arm": busiest_arm,
            "arm_detection_totals": arm_totals,
            "total_arm_observations": total_arm_detections,
            "avg_demand_score": round(max(avg_ns, avg_ew), 1),
            "peak_demand_score": peak_demand,
            "peak_queue_estimate_m": peak_queue,
            "avg_inference_ms": avg_latency,
            "recommended_ns_green_s": adapt_ns_g,
            "recommended_ew_green_s": adapt_ew_g,
            "delay_reduction_vs_fixed_pct": savings_pct,
            "emergency_events_detected": len(emergency_moments),
        },
        "prediction": {
            "trend_direction": trend_direction,
            "demand_change_pct": delta_pct,
            "predicted_ns_demand": pred_ns,
            "predicted_ew_demand": pred_ew,
            "predicted_ns_green_s": pred_ns_green_s,
            "predicted_ew_green_s": pred_ew_green_s,
            "predicted_congestion_level": predicted_congestion,
            "trend_summary_hi": trend_hi,
            "trend_summary_en": trend_en,
        },
        "full_voice_report_en": full_voice_report_en,
        "full_voice_report_hi": full_voice_report_hi,
        "latest_four_way": {k: s.to_dict() for k, s in last_four_way_snaps.items()},
        "latest_density": last_four_way_snaps[lane_direction].to_dict(),
        "fixed_vs_adaptive": comparison,
        "signal_schedule": signal_schedule,
        "emergency_moments": emergency_moments,
        "emergency_routing_plan": emergency_routing_plan,
        "timeline": timeline,
        "privacy_note": "Temporary CCTV video file deleted immediately after AI analysis (privacy-by-design).",
    }
