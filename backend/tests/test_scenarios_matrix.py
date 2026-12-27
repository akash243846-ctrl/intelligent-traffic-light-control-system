from __future__ import annotations

import base64
import json
import cv2
import numpy as np
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app


def _encode_bgr(img: np.ndarray) -> str:
    ok, buf = cv2.imencode(".jpg", img)
    assert ok
    return "data:image/jpeg;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def test_end_to_end_scenarios_matrix():
    """Executes end-to-end API scenarios: camera disconnect/recovery, low-light/poor camera,
    virtual traffic density levels, emergency priority, pedestrian crossing, multi-junction, and forecasting."""
    with TestClient(app) as client:
        login = client.post(
            "/api/v1/auth/login",
            json={
                "username": settings.bootstrap_admin_username,
                "password": settings.bootstrap_admin_password,
            },
        )
        assert login.status_code == 200
        headers = {"Authorization": f"Bearer {login.json()['access_token']}"}

        # 1. Low/Med/High virtual lanes & density logging (>=3 samples for statistical prediction)
        for preset in ("low", "medium", "high"):
            r = client.post(
                "/api/v1/junctions/1/virtual-lane",
                headers=headers,
                json={"lane_direction": "East", "preset": preset},
            )
            assert r.status_code == 200

        # Statistical forecast works once >=3 samples exist for East lane
        pred = client.get("/api/v1/analytics/predict?junction_id=1&lane_direction=East", headers=headers)
        assert pred.status_code == 200
        assert pred.json()["status"] == "ready"
        assert pred.json()["prediction_type"] == "statistical_forecast"
        assert len(pred.json()["forecasts"]) == 6

        # 2. Low-light & poor camera frame check via detect-frame
        dark_img = np.full((320, 480, 3), 22, dtype=np.uint8)
        df = client.post(
            "/api/v1/monitoring/detect-frame/1",
            headers=headers,
            json={"image_base64": _encode_bgr(dark_img), "lane_direction": "North"},
        )
        assert df.status_code == 200
        assert "low_light_detected" in df.json()["vision"]["quality"]["warnings"]

        # 3. Camera disconnect -> automatic safe fixed-time fallback -> reconnect recovery
        set_adapt = client.post(
            "/api/v1/signals/1/mode",
            headers=headers,
            json={"mode": "adaptive", "reason": "Ensure adaptive baseline before outage test"},
        )
        assert set_adapt.status_code == 200
        disc = client.post(
            "/api/v1/monitoring/camera-status/1",
            headers=headers,
            json={"lane_direction": "North", "is_connected": False, "health_note": "Simulated camera disconnect"},
        )
        assert disc.status_code == 200
        assert disc.json()["signal_state"]["mode"] == "fixed_fallback"

        rec = client.post(
            "/api/v1/monitoring/camera-status/1",
            headers=headers,
            json={"lane_direction": "North", "is_connected": True, "health_note": "Recovered"},
        )
        assert rec.status_code == 200
        assert rec.json()["signal_state"]["mode"] == "adaptive"

        # 4. Emergency preemption & clear
        emg = client.post(
            "/api/v1/emergency/trigger",
            headers=headers,
            json={"junction_id": 1, "lane_direction": "North", "vehicle_type": "Ambulance"},
        )
        assert emg.status_code == 200
        ev_id = emg.json()["event_id"]
        assert emg.json()["signal_state"]["signals"]["North"] == "GREEN"
        assert emg.json()["signal_state"]["signals"]["East"] == "RED"

        clr = client.post(f"/api/v1/emergency/{ev_id}/clear", headers=headers)
        assert clr.status_code == 200

        # 4b. AI auto-clear endpoint once priority vehicle crosses intersection
        emg2 = client.post(
            "/api/v1/emergency/trigger",
            headers=headers,
            json={"junction_id": 1, "lane_direction": "East", "vehicle_type": "Ambulance"},
        )
        assert emg2.status_code == 200
        auto_clr = client.post("/api/v1/emergency/auto-clear/1", headers=headers)
        assert auto_clr.status_code == 200
        assert auto_clr.json()["cleared"] is True
        assert auto_clr.json()["signal_state"]["emergency_active"] is False
        assert auto_clr.json()["signal_state"]["active_phase"] == "ALL_RED_1"

        # 5. Pedestrian request
        ped = client.post(
            "/api/v1/pedestrians/request",
            headers=headers,
            json={"junction_id": 1, "crosswalk_direction": "ALL", "trigger_source": "manual_request"},
        )
        assert ped.status_code == 200
        assert ped.json()["signal_state"]["pedestrian_requested"] is True

        # 6. Multi-junction coordination & offline health
        coord = client.get("/api/v1/analytics/coordination?platoon_speed_kmh=40", headers=headers)
        assert coord.status_code == 200
        assert len(coord.json()["junctions"]) >= 3

        health = client.get("/api/v1/system/health?persist=true", headers=headers)
        assert health.status_code == 200
        assert health.json()["internet_offline_ready"] is True
        assert health.json()["db_status"] == "connected"

        # 7. Reports & CSV export
        rep = client.get("/api/v1/reports/summary?junction_id=1", headers=headers)
        assert rep.status_code == 200
        csv_resp = client.get("/api/v1/reports/export/csv?junction_id=1", headers=headers)
        assert csv_resp.status_code == 200
        assert "lane_direction,data_source,vehicle_count" in csv_resp.text
