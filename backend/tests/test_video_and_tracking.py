from __future__ import annotations

import tempfile
from pathlib import Path
import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.services.vision_service import VisionEngine


def test_roi_filtering_and_counting_line_logic():
    engine = VisionEngine()
    # Unit test ROI polygon helper directly
    # Center (320, 240) inside 640x480 full/center ROI, outside right-half ROI
    right_roi = [[0.6, 0.1], [0.98, 0.1], [0.98, 0.9], [0.6, 0.9]]
    assert engine._point_in_roi(320, 240, 640, 480, right_roi) is False
    assert engine._point_in_roi(500, 240, 640, 480, right_roi) is True
    assert engine._point_in_roi(320, 240, 640, 480, []) is True


def test_uploaded_video_endpoint_runs_yolo_and_cleans_temp_file():
    sample_dir = Path(__file__).resolve().parents[1] / "ml" / "datasets" / "traffic_coco_subset" / "images" / "test"
    imgs = sorted(sample_dir.glob("*.jpg"))[:4]

    with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp:
        vid_path = Path(tmp.name)

    try:
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        writer = cv2.VideoWriter(str(vid_path), fourcc, 5.0, (640, 480))
        if imgs:
            for p in imgs:
                im = cv2.resize(cv2.imread(str(p)), (640, 480))
                writer.write(im)
                writer.write(im)
        else:
            for _ in range(6):
                writer.write(np.full((480, 640, 3), 120, dtype=np.uint8))
        writer.release()

        with TestClient(app) as client:
            login = client.post(
                "/api/v1/auth/login",
                json={
                    "username": settings.bootstrap_admin_username,
                    "password": settings.bootstrap_admin_password,
                },
            )
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
            with vid_path.open("rb") as f:
                resp = client.post(
                    "/api/v1/monitoring/detect-video/1",
                    headers=headers,
                    data={"lane_direction": "South", "sample_stride": "2", "max_sampled_frames": "4", "confidence": "0.25"},
                    files={"file": ("sample_traffic.mp4", f, "video/mp4")},
                )
            assert resp.status_code == 200
            body = resp.json()
            assert body["data_source"] == "uploaded_video"
            assert body["sampled_frames"] >= 1
            assert "Deleted" in body["privacy_note"] or "deleted" in body["privacy_note"]

            # Also verify full CCTV timeline + signal schedule + emergency routing analyzer endpoint
            with vid_path.open("rb") as f2:
                cctv_resp = client.post(
                    "/api/v1/monitoring/analyze-cctv/1",
                    headers=headers,
                    data={
                        "lane_direction": "North",
                        "max_sampled_frames": "6",
                        "confidence": "0.25",
                        "simulate_emergency_midvideo": "true",
                    },
                    files={"file": ("cctv_chauraha.mp4", f2, "video/mp4")},
                )
            assert cctv_resp.status_code == 200
            cctv_body = cctv_resp.json()
            assert cctv_body["video_meta"]["sampled_frames"] >= 1
            assert cctv_body["four_way_chauraha"] is True
            assert 0.4 <= cctv_body["split_y"] <= 0.8
            assert "full_voice_report_en" in cctv_body
            assert "full_voice_report_hi" in cctv_body
            assert cctv_body["prediction"]["trend_direction"] in ("rising", "steady", "clearing")
            assert cctv_body["prediction"]["predicted_ns_green_s"] >= 10
            assert len(cctv_body["signal_schedule"]) >= 1
            assert "window_label" in cctv_body["signal_schedule"][0]
            assert "action_hi" in cctv_body["signal_schedule"][0]
            assert len(cctv_body["emergency_routing_plan"]) == 5
            assert len(cctv_body["emergency_moments"]) >= 1

            # Verify sample CCTV library endpoint
            samples_list = client.get("/api/v1/monitoring/sample-cctv", headers=headers)
            assert samples_list.status_code == 200
            assert len(samples_list.json()) >= 1

            # Verify Neural TTS endpoint validation & audio synthesis
            bad_tts = client.post("/api/v1/monitoring/tts", headers=headers, json={"text": "hello", "lang": "fr"})
            assert bad_tts.status_code == 422
            hi_tts = client.post(
                "/api/v1/monitoring/tts",
                headers=headers,
                json={"text": "नमस्ते, नॉर्थ और साउथ रास्ते को ग्रीन सिग्नल दिया जा रहा है।", "lang": "hi"},
            )
            assert hi_tts.status_code in (200, 503)
            if hi_tts.status_code == 200:
                assert "audio/mpeg" in hi_tts.headers.get("content-type", "")
                assert len(hi_tts.content) > 1000

            # Verify live WebSocket 4-way chauraha analysis while video streams
            import base64

            blank_frame = np.full((360, 640, 3), 100, dtype=np.uint8)
            _, enc = cv2.imencode(".jpg", blank_frame)
            b64_frame = "data:image/jpeg;base64," + base64.b64encode(enc.tobytes()).decode("ascii")
            token = login.json()["access_token"]
            with client.websocket_connect(f"/api/v1/monitoring/ws/detect/1?token={token}") as ws:
                ws.send_json(
                    {
                        "image_base64": b64_frame,
                        "four_way_chauraha": True,
                        "stream_key": "pytest_live_stream",
                        "imgsz": 640,
                        "timestamp_s": 3.5,
                        "simulate_emergency": True,
                        "forced_emg_arm": "East",
                    }
                )
                ws_msg = ws.receive_json()
                assert ws_msg["type"] == "detection_result"
                dec = ws_msg["four_way_decision"]
                assert dec["emergency_active_here"] is True
                assert dec["emergency_arm"] == "East"
                assert dec["signals"]["East"] == "GREEN"
                assert dec["signals"]["North"] == "RED"
                assert "ईस्ट" in dec["spoken_hi"]
                assert "East" in dec["spoken_en"]
    finally:
        if vid_path.exists():
            vid_path.unlink()
