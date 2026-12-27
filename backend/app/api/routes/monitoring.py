from __future__ import annotations

import base64
import json
import os
import tempfile
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import cv2
import numpy as np
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_operator_or_admin
from app.core.config import BASE_DIR
from app.core.logging_config import logger
from app.core.security import decode_access_token
from app.db.database import SessionLocal, get_db
from app.db.models import CameraConfig, DensityHistory, DetectionEvent, EmergencyEvent, Junction, SystemSetting, User
from app.services.cctv_analyzer_service import analyze_cctv_video_full, evaluate_four_way_frame_decision
from app.services.density_service import DEFAULT_THRESHOLDS, calculate_lane_density
from app.services.signal_service import signal_manager
from app.services.vision_service import vision_engine


router = APIRouter(prefix="/monitoring", tags=["Live Webcam & AI Vision"])

active_ws_connections: set[WebSocket] = set()


class FramePayload(BaseModel):
    image_base64: str
    lane_direction: str = Field(default="North", pattern="^(North|South|East|West)$")
    confidence: Optional[float] = Field(default=None, ge=0.1, le=0.95)
    iou: Optional[float] = Field(default=None, ge=0.1, le=0.95)
    apply_clahe: Optional[bool] = None
    gamma: Optional[float] = Field(default=None, ge=0.4, le=2.5)
    counting_line_y_ratio: Optional[float] = Field(default=None, ge=0.1, le=0.9)
    roi_polygon: Optional[List[List[float]]] = None
    persist_events: bool = True


class CameraHealthReport(BaseModel):
    lane_direction: str = Field(default="North", pattern="^(North|South|East|West)$")
    is_connected: bool
    device_label: Optional[str] = None
    health_note: str = Field(default="OK", max_length=256)


def _decode_base64_image(data_str: str) -> np.ndarray:
    raw = data_str.split(",", 1)[-1] if "," in data_str else data_str
    try:
        img_bytes = base64.b64decode(raw)
        arr = np.frombuffer(img_bytes, dtype=np.uint8)
        frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if frame is None:
            raise ValueError("Decoded frame is None")
        return frame
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image frame payload: {exc}")


def _load_thresholds(db: Session) -> Dict[str, float]:
    s = db.query(SystemSetting).filter(SystemSetting.key == "density_thresholds").first()
    if s:
        try:
            return json.loads(s.value_json)
        except Exception:
            pass
    return DEFAULT_THRESHOLDS


def _close_active_emergency_events(db: Session, junction: Junction, reason: str) -> None:
    rt = signal_manager.clear_emergency(junction.id, reason=reason, by_ai=False)
    active_evs = (
        db.query(EmergencyEvent)
        .filter(EmergencyEvent.junction_id == junction.id, EmergencyEvent.status == "active")
        .all()
    )
    now = datetime.now(timezone.utc)
    for ev in active_evs:
        ev.status = "cleared"
        ev.cleared_at = now
        ev.notes = f"{ev.notes} | {reason}".strip(" |")
    junction.mode = rt.mode
    db.commit()


def _handle_ai_emergency_lifecycle(
    db: Session,
    junction: Junction,
    lane_direction: str,
    vision_out: Dict[str, Any],
) -> None:
    rt = signal_manager.get_or_init(junction.id, is_primary_webcam=junction.is_primary_webcam)
    detections = vision_out.get("detections", [])

    if vision_out.get("supports_ambulance"):
        amb_dets = [d for d in detections if d.get("class") == "ambulance" and d.get("confidence", 0) >= 0.45]
        if amb_dets:
            rt.emergency_absence_frames = 0
            best_conf = max(d["confidence"] for d in amb_dets)
            if not rt.emergency_active:
                note = f"Custom AI model detected ambulance (conf {best_conf:.2f}) on {lane_direction} approach"
                signal_manager.trigger_emergency(
                    junction.id, lane_direction, note=note, auto_clear_seconds=12, auto_clear=True
                )
                junction.mode = "emergency"
                db.add(
                    EmergencyEvent(
                        junction_id=junction.id,
                        lane_direction=lane_direction,
                        vehicle_type="Ambulance (Custom AI)",
                        detection_source="custom_model_candidate",
                        confidence=best_conf,
                        requires_manual_confirmation=False,
                        confirmed_by="ai_vision_engine",
                        status="active",
                        notes=note,
                    )
                )
                db.commit()
            elif rt.emergency_lane == lane_direction and any(d.get("crossed_line") for d in amb_dets):
                _close_active_emergency_events(
                    db,
                    junction,
                    reason=f"Custom AI vision confirmed ambulance crossed {lane_direction} counting line",
                )
        elif rt.emergency_active and rt.emergency_lane == lane_direction:
            rt.emergency_absence_frames += 1
            if rt.emergency_absence_frames >= 4 and rt.emergency_elapsed_s >= 2:
                _close_active_emergency_events(
                    db,
                    junction,
                    reason=f"Custom AI vision confirmed ambulance cleared {lane_direction} view",
                )
    else:
        if (
            rt.emergency_active
            and rt.emergency_lane == lane_direction
            and rt.emergency_elapsed_s >= 3
            and any(d.get("crossed_line") for d in detections)
        ):
            _close_active_emergency_events(
                db,
                junction,
                reason=f"Webcam ByteTrack line-crossing confirmed priority vehicle passed {lane_direction}",
            )


def _record_inference_to_db(
    db: Session,
    junction_id: int,
    lane_direction: str,
    source_label: str,
    density_source: str,
    vision_out: Dict[str, Any],
    density_snap,
    persist_events: bool = True,
) -> None:
    cam = (
        db.query(CameraConfig)
        .filter(CameraConfig.junction_id == junction_id, CameraConfig.lane_direction == lane_direction)
        .first()
    )
    if cam:
        cam.is_connected = True
        cam.last_frame_at = datetime.now(timezone.utc)
        cam.avg_brightness = vision_out["quality"]["avg_brightness"]
        cam.blur_score = vision_out["quality"]["blur_score"]
        warnings = vision_out["quality"]["warnings"]
        cam.health_note = ", ".join(warnings) if warnings else "Healthy AI stream"

    if not persist_events:
        db.commit()
        return

    for det in vision_out["detections"]:
        db.add(
            DetectionEvent(
                junction_id=junction_id,
                lane_direction=lane_direction,
                source_type=source_label,
                frame_index=vision_out["frame_index"],
                vehicle_class=det["class"],
                track_id=det["track_id"],
                confidence=det["confidence"],
                bbox_json=json.dumps(det["bbox"]),
                counted_crossing=det["crossed_line"],
                inference_ms=vision_out["inference_ms"],
                model_version=vision_out["model_version"],
            )
        )

    db.add(
        DensityHistory(
            junction_id=junction_id,
            lane_direction=lane_direction,
            data_source=density_source,
            vehicle_count=density_snap.vehicle_count,
            car_count=density_snap.class_counts.get("car", 0),
            motorcycle_count=density_snap.class_counts.get("motorcycle", 0),
            bus_count=density_snap.class_counts.get("bus", 0),
            truck_count=density_snap.class_counts.get("truck", 0),
            bicycle_count=density_snap.class_counts.get("bicycle", 0),
            person_count=density_snap.person_count,
            autorickshaw_count=density_snap.class_counts.get("auto-rickshaw", 0),
            ambulance_count=density_snap.class_counts.get("ambulance", 0),
            queue_estimate_m=density_snap.queue_estimate_m,
            occupancy_pct=density_snap.occupancy_pct,
            wait_estimate_s=density_snap.wait_estimate_s,
            demand_score=density_snap.demand_score,
            congestion_level=density_snap.congestion_level,
        )
    )
    db.commit()


@router.post("/detect-frame/{junction_id}", summary="Run YOLO Nano + ByteTrack inference on a single webcam frame")
def detect_single_frame(
    junction_id: int,
    payload: FramePayload,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    junction = db.query(Junction).filter(Junction.id == junction_id).first()
    if not junction:
        raise HTTPException(status_code=404, detail="Junction not found.")
    cam = (
        db.query(CameraConfig)
        .filter(CameraConfig.junction_id == junction_id, CameraConfig.lane_direction == payload.lane_direction)
        .first()
    )

    frame = _decode_base64_image(payload.image_base64)
    roi = payload.roi_polygon if payload.roi_polygon is not None else (json.loads(cam.roi_polygon_json) if cam else [])
    line_y = payload.counting_line_y_ratio if payload.counting_line_y_ratio is not None else (
        json.loads(cam.counting_line_json).get("y_ratio", 0.62) if cam else 0.62
    )
    conf = payload.confidence if payload.confidence is not None else (cam.confidence_threshold if cam else 0.35)
    iou = payload.iou if payload.iou is not None else (cam.iou_threshold if cam else 0.45)
    clahe = payload.apply_clahe if payload.apply_clahe is not None else (cam.preprocess_clahe if cam else True)
    gamma = payload.gamma if payload.gamma is not None else (cam.preprocess_gamma if cam else 1.0)

    vision_out = vision_engine.infer_frame(
        frame,
        stream_key=f"j{junction_id}_{payload.lane_direction}",
        confidence=conf,
        iou=iou,
        apply_clahe=clahe,
        gamma=gamma,
        roi_polygon=roi,
        counting_line_y_ratio=line_y,
        imgsz=896,
    )

    thresholds = _load_thresholds(db)
    rt = signal_manager.get_or_init(junction_id, is_primary_webcam=junction.is_primary_webcam)
    wait_s = rt.ns_wait_s if payload.lane_direction in ("North", "South") else rt.ew_wait_s
    density_snap = calculate_lane_density(
        lane_direction=payload.lane_direction,
        class_counts=vision_out["active_counts"],
        data_source="live_webcam",
        thresholds=thresholds,
        current_wait_s=wait_s,
    )
    signal_manager.update_lane_density(junction_id, density_snap)
    signal_manager.set_camera_health(junction_id, healthy=not vision_out["quality"].get("is_frozen", False))
    _handle_ai_emergency_lifecycle(db, junction, payload.lane_direction, vision_out)

    _record_inference_to_db(
        db=db,
        junction_id=junction_id,
        lane_direction=payload.lane_direction,
        source_label="webcam_ai",
        density_source="live_webcam",
        vision_out=vision_out,
        density_snap=density_snap,
        persist_events=payload.persist_events,
    )

    return {
        "data_source": "live_webcam",
        "vision": vision_out,
        "density": density_snap.to_dict(),
        "signal_state": signal_manager.serialize(junction_id),
    }


@router.post("/detect-video/{junction_id}", summary="Run YOLO Nano + ByteTrack inference on an uploaded traffic video")
async def detect_uploaded_video(
    junction_id: int,
    lane_direction: str = Form("North"),
    sample_stride: int = Form(5),
    max_sampled_frames: int = Form(24),
    confidence: float = Form(0.35),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    junction = db.query(Junction).filter(Junction.id == junction_id).first()
    if not junction:
        raise HTTPException(status_code=404, detail="Junction not found.")
    if lane_direction not in ("North", "South", "East", "West"):
        raise HTTPException(status_code=400, detail="Invalid lane_direction.")

    suffix = os.path.splitext(file.filename or "upload.mp4")[1] or ".mp4"
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(await file.read())
            tmp_path = tmp.name

        cap = cv2.VideoCapture(tmp_path)
        if not cap.isOpened():
            raise HTTPException(status_code=400, detail="Unable to open uploaded video file with OpenCV.")

        stream_key = f"j{junction_id}_{lane_direction}_video_{int(time.time())}"
        vision_engine.reset_stream(stream_key)

        thresholds = _load_thresholds(db)
        frame_idx = 0
        sampled = 0
        timeline = []
        last_vision = None
        last_density = None
        peak_counts: Dict[str, int] = {}

        while sampled < max(1, min(60, max_sampled_frames)):
            ok, frame = cap.read()
            if not ok:
                break
            if frame_idx % max(1, sample_stride) == 0:
                vout = vision_engine.infer_frame(
                    frame,
                    stream_key=stream_key,
                    confidence=confidence,
                    apply_clahe=True,
                )
                dsnap = calculate_lane_density(
                    lane_direction=lane_direction,
                    class_counts=vout["active_counts"],
                    data_source="uploaded_video",
                    thresholds=thresholds,
                )
                for k, v in vout["active_counts"].items():
                    peak_counts[k] = max(peak_counts.get(k, 0), v)
                timeline.append(
                    {
                        "video_frame": frame_idx,
                        "vehicle_count": vout["vehicle_count"],
                        "person_count": vout["person_count"],
                        "inference_ms": vout["inference_ms"],
                        "demand_score": dsnap.demand_score,
                        "congestion_level": dsnap.congestion_level,
                        "detections": vout["detections"],
                    }
                )
                last_vision = vout
                last_density = dsnap
                sampled += 1
            frame_idx += 1

        cap.release()
        if sampled == 0 or last_vision is None or last_density is None:
            raise HTTPException(status_code=400, detail="Uploaded video contained zero readable frames.")

        signal_manager.update_lane_density(junction_id, last_density)
        _record_inference_to_db(
            db=db,
            junction_id=junction_id,
            lane_direction=lane_direction,
            source_label="uploaded_video_ai",
            density_source="uploaded_video",
            vision_out=last_vision,
            density_snap=last_density,
            persist_events=True,
        )
        return {
            "data_source": "uploaded_video",
            "filename": file.filename,
            "lane_direction": lane_direction,
            "sampled_frames": sampled,
            "total_crossed_vehicles": last_vision["total_crossed"],
            "crossed_by_class": last_vision["crossed_totals"],
            "peak_class_counts": peak_counts,
            "latest_density": last_density.to_dict(),
            "timeline": timeline,
            "privacy_note": "Temporary video file deleted immediately after inference.",
        }
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


@router.post("/analyze-cctv/{junction_id}", summary="Analyze full 4-way chauraha / traffic video and generate signal + voice AI guidance")
async def analyze_cctv_footage(
    junction_id: int,
    lane_direction: str = Form("North"),
    max_sampled_frames: int = Form(24),
    confidence: float = Form(0.25),
    simulate_emergency_midvideo: bool = Form(False),
    four_way_chauraha: bool = Form(True),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    _user: User = Depends(require_operator_or_admin),
):
    junction = db.query(Junction).filter(Junction.id == junction_id).first()
    if not junction:
        raise HTTPException(status_code=404, detail="Junction not found.")
    if lane_direction not in ("North", "South", "East", "West"):
        raise HTTPException(status_code=400, detail="Invalid lane_direction.")

    suffix = os.path.splitext(file.filename or "cctv.mp4")[1] or ".mp4"
    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
            tmp.write(await file.read())
            tmp_path = tmp.name

        thresholds = _load_thresholds(db)
        result = analyze_cctv_video_full(
            video_path=tmp_path,
            junction=junction,
            lane_direction=lane_direction,
            max_sampled_frames=max_sampled_frames,
            confidence=confidence,
            thresholds=thresholds,
            simulate_emergency_midvideo=simulate_emergency_midvideo,
            four_way_chauraha=four_way_chauraha,
        )
        result["filename"] = file.filename

        # Persist analyzed CCTV snapshots for analytics without overwriting live 4-way dashboard simulation
        arms_to_update = ("North", "South", "East", "West") if four_way_chauraha else (lane_direction,)
        for arm_name in arms_to_update:
            arm_dict = result["latest_four_way"][arm_name]
            snap = calculate_lane_density(
                lane_direction=arm_name,
                class_counts=arm_dict["class_counts"],
                data_source="uploaded_video",
                thresholds=thresholds,
            )
            db.add(
                DensityHistory(
                    junction_id=junction_id,
                    lane_direction=arm_name,
                    data_source="uploaded_video",
                    vehicle_count=snap.vehicle_count,
                    car_count=snap.class_counts.get("car", 0),
                    motorcycle_count=snap.class_counts.get("motorcycle", 0),
                    bus_count=snap.class_counts.get("bus", 0),
                    truck_count=snap.class_counts.get("truck", 0),
                    bicycle_count=snap.class_counts.get("bicycle", 0),
                    person_count=snap.person_count,
                    autorickshaw_count=snap.class_counts.get("auto-rickshaw", 0),
                    ambulance_count=snap.class_counts.get("ambulance", 0),
                    queue_estimate_m=snap.queue_estimate_m,
                    occupancy_pct=snap.occupancy_pct,
                    wait_estimate_s=snap.wait_estimate_s,
                    demand_score=snap.demand_score,
                    congestion_level=snap.congestion_level,
                )
            )
        db.commit()
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    finally:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except OSError:
                pass


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=1200)
    lang: str = Field(default="hi", pattern="^(hi|en)$")


_tts_cache: Dict[str, bytes] = {}


@router.post("/tts", summary="Synthesize fluent human-like neural Hindi/English voice audio")
async def synthesize_neural_tts(
    payload: TtsRequest,
    _user: User = Depends(get_current_user),
):
    voice = "hi-IN-SwaraNeural" if payload.lang == "hi" else "en-IN-NeerjaNeural"
    cache_key = f"{voice}:{payload.text}"
    if cache_key in _tts_cache:
        return Response(content=_tts_cache[cache_key], media_type="audio/mpeg")
    try:
        import edge_tts

        comm = edge_tts.Communicate(payload.text, voice, rate="+2%")
        buf = bytearray()
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                buf.extend(chunk["data"])
        audio_bytes = bytes(buf)
        if not audio_bytes:
            raise RuntimeError("Empty audio returned")
        if len(_tts_cache) > 64:
            _tts_cache.clear()
        _tts_cache[cache_key] = audio_bytes
        return Response(content=audio_bytes, media_type="audio/mpeg")
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Neural TTS unavailable offline ({exc}); use browser speechSynthesis fallback.")


@router.get("/sample-cctv", summary="List built-in standalone downloadable CCTV sample clips")
def list_sample_cctv(_user: User = Depends(get_current_user)):
    sample_dir = BASE_DIR.parent / "sample_cctv"
    if not sample_dir.exists():
        return []
    items = []
    for p in sorted(sample_dir.glob("*.mp4")):
        items.append(
            {
                "filename": p.name,
                "size_mb": round(p.stat().st_size / (1024 * 1024), 2),
                "download_url": f"/api/v1/monitoring/sample-cctv/{p.name}",
            }
        )
    return items


@router.get("/sample-cctv/{filename}", summary="Download or load a realistic sample CCTV traffic video")
def download_sample_cctv(filename: str):
    if "/" in filename or "\\" in filename or ".." in filename or not filename.endswith(".mp4"):
        raise HTTPException(status_code=400, detail="Invalid filename.")
    sample_dir = (BASE_DIR.parent / "sample_cctv").resolve()
    target = (sample_dir / filename).resolve()
    if target.parent != sample_dir or not target.exists():
        raise HTTPException(status_code=404, detail="Sample CCTV file not found.")
    return FileResponse(
        path=str(target),
        media_type="video/mp4",
        filename=filename,
    )


@router.post("/camera-status/{junction_id}", summary="Report webcam connection or failure status (triggers fixed-time fallback on outage)")
def report_camera_status(
    junction_id: int,
    payload: CameraHealthReport,
    db: Session = Depends(get_db),
    _user: User = Depends(get_current_user),
):
    junction = db.query(Junction).filter(Junction.id == junction_id).first()
    if not junction:
        raise HTTPException(status_code=404, detail="Junction not found.")
    cam = (
        db.query(CameraConfig)
        .filter(CameraConfig.junction_id == junction_id, CameraConfig.lane_direction == payload.lane_direction)
        .first()
    )
    if cam:
        cam.is_connected = payload.is_connected
        if payload.device_label:
            cam.device_label = payload.device_label
        cam.health_note = payload.health_note
    rt = signal_manager.set_camera_health(junction_id, healthy=payload.is_connected, note=payload.health_note)
    junction.mode = rt.mode
    junction.status = "online" if payload.is_connected else "degraded"
    db.commit()
    return {"junction_id": junction_id, "camera_connected": payload.is_connected, "signal_state": signal_manager.serialize(junction_id)}


@router.websocket("/ws/detect/{junction_id}")
async def websocket_live_detection(
    websocket: WebSocket,
    junction_id: int,
    token: str = Query(...),
):
    """Real-time WebSocket stream for live browser webcam frames -> YOLO Nano + ByteTrack -> Signal state."""
    payload = decode_access_token(token)
    if not payload or "sub" not in payload:
        await websocket.close(code=4401, reason="Unauthorized WebSocket token")
        return

    await websocket.accept()
    active_ws_connections.add(websocket)
    db = SessionLocal()
    last_db_persist = 0.0

    try:
        junction = db.query(Junction).filter(Junction.id == junction_id).first()
        if not junction:
            await websocket.send_json({"error": "Junction not found"})
            await websocket.close(code=4404)
            return

        thresholds = _load_thresholds(db)
        while True:
            msg_text = await websocket.receive_text()
            msg = json.loads(msg_text)
            if msg.get("type") == "ping":
                await websocket.send_json({"type": "pong", "ts": time.time()})
                continue
            if msg.get("type") == "reset":
                reset_key = str(msg.get("stream_key") or f"j{junction_id}_{msg.get('lane_direction', 'North')}")
                vision_engine.reset_stream(reset_key)
                await websocket.send_json({"type": "reset_ok", "stream_key": reset_key})
                continue

            lane_dir = msg.get("lane_direction", "North")
            img_b64 = msg.get("image_base64")
            if not img_b64:
                await websocket.send_json({"error": "Missing image_base64"})
                continue

            raw = img_b64.split(",", 1)[-1] if "," in img_b64 else img_b64
            arr = np.frombuffer(base64.b64decode(raw), dtype=np.uint8)
            frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
            if frame is None:
                await websocket.send_json({"error": "Unreadable image frame"})
                continue

            cam = (
                db.query(CameraConfig)
                .filter(CameraConfig.junction_id == junction_id, CameraConfig.lane_direction == lane_dir)
                .first()
            )
            roi = msg.get("roi_polygon")
            if roi is None and cam:
                roi = json.loads(cam.roi_polygon_json or "[]")
            line_y = msg.get("counting_line_y_ratio")
            if line_y is None and cam:
                line_y = json.loads(cam.counting_line_json or '{"y_ratio": 0.62}').get("y_ratio", 0.62)

            four_way_mode = bool(msg.get("four_way_chauraha", False))
            stream_key = str(msg.get("stream_key") or f"j{junction_id}_{lane_dir}")
            infer_size = max(320, min(960, int(msg.get("imgsz", 896))))

            vout = vision_engine.infer_frame(
                frame,
                stream_key=stream_key,
                confidence=float(msg.get("confidence", cam.confidence_threshold if cam else 0.35)),
                iou=float(msg.get("iou", cam.iou_threshold if cam else 0.45)),
                apply_clahe=bool(msg.get("apply_clahe", cam.preprocess_clahe if cam else True)),
                gamma=float(msg.get("gamma", cam.preprocess_gamma if cam else 1.0)),
                roi_polygon=roi,
                counting_line_y_ratio=float(line_y or 0.62),
                imgsz=infer_size,
            )

            rt = signal_manager.get_or_init(junction_id, is_primary_webcam=junction.is_primary_webcam)
            four_way_decision = None
            if four_way_mode:
                four_way_decision = evaluate_four_way_frame_decision(
                    junction=junction,
                    vout=vout,
                    thresholds=thresholds,
                    four_way_chauraha=True,
                    lane_direction=lane_dir,
                    timestamp_s=float(msg.get("timestamp_s", 0.0)),
                    simulate_emergency=bool(msg.get("simulate_emergency", False)),
                    forced_emg_arm=str(msg.get("forced_emg_arm", "South")),
                    split_y=float(msg.get("split_y", 0.65)),
                )
                four_way_decision.pop("arm_snaps", None)
                dsnap = calculate_lane_density(
                    lane_direction=lane_dir,
                    class_counts=vout["active_counts"],
                    data_source="uploaded_video",
                    thresholds=thresholds,
                )
            else:
                wait_s = rt.ns_wait_s if lane_dir in ("North", "South") else rt.ew_wait_s
                dsnap = calculate_lane_density(
                    lane_direction=lane_dir,
                    class_counts=vout["active_counts"],
                    data_source="live_webcam",
                    thresholds=thresholds,
                    current_wait_s=wait_s,
                )
                signal_manager.update_lane_density(junction_id, dsnap)
                signal_manager.set_camera_health(junction_id, healthy=not vout["quality"].get("is_frozen", False))
                _handle_ai_emergency_lifecycle(db, junction, lane_dir, vout)

            now = time.time()
            if now - last_db_persist >= 2.0:
                _record_inference_to_db(
                    db=db,
                    junction_id=junction_id,
                    lane_direction=lane_dir,
                    source_label="uploaded_video_ai" if four_way_mode else "webcam_ai",
                    density_source="uploaded_video" if four_way_mode else "live_webcam",
                    vision_out=vout,
                    density_snap=dsnap,
                    persist_events=True,
                )
                last_db_persist = now

            await websocket.send_json(
                {
                    "type": "detection_result",
                    "data_source": "uploaded_video" if four_way_mode else "live_webcam",
                    "vision": vout,
                    "density": dsnap.to_dict(),
                    "four_way_decision": four_way_decision,
                    "signal_state": signal_manager.serialize(junction_id),
                }
            )
    except WebSocketDisconnect:
        logger.info(f"WebSocket disconnected for junction {junction_id}")
    except Exception as exc:
        logger.error(f"WebSocket inference error on junction {junction_id}: {exc}")
        try:
            await websocket.send_json({"error": str(exc)})
        except Exception:
            pass
    finally:
        active_ws_connections.discard(websocket)
        db.close()
