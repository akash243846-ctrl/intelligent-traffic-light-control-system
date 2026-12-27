from __future__ import annotations

import os
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app


def test_auth_required_and_jwt_flow():
    with TestClient(app) as client:
        # Public health endpoint works without auth
        pub = client.get("/api/v1/system/health/public")
        assert pub.status_code == 200
        assert pub.json()["status"] == "ok"

        # Protected routes reject unauthenticated access (Mitigation #18)
        assert client.get("/api/v1/junctions").status_code == 401
        assert client.get("/api/v1/analytics/summary").status_code == 401
        assert client.get("/api/v1/system/settings").status_code == 401

        # Invalid password rejected
        bad = client.post(
            "/api/v1/auth/login",
            json={"username": settings.bootstrap_admin_username, "password": "wrong-password"},
        )
        assert bad.status_code == 401

        # Valid login succeeds and grants access
        ok = client.post(
            "/api/v1/auth/login",
            json={
                "username": settings.bootstrap_admin_username,
                "password": settings.bootstrap_admin_password,
            },
        )
        assert ok.status_code == 200
        token = ok.json()["access_token"]

        # Automatic localhost session endpoint also issues valid JWT without password prompt
        auto = client.post("/api/v1/auth/local-session")
        assert auto.status_code == 200
        assert len(auto.json()["access_token"]) > 20
        headers = {"Authorization": f"Bearer {token}"}

        me = client.get("/api/v1/auth/me", headers=headers)
        assert me.status_code == 200
        assert me.json()["username"] == settings.bootstrap_admin_username

        # Swagger OpenAPI JSON available
        openapi = client.get("/openapi.json")
        assert openapi.status_code == 200
        assert "/api/v1/monitoring/detect-frame/{junction_id}" in openapi.json()["paths"]

        # Unknown API paths still return 404 JSON instead of SPA fallback
        missing_api = client.get("/api/v1/nonexistent-endpoint")
        assert missing_api.status_code == 404

        # Root serves built frontend SPA if frontend/dist is present
        root_resp = client.get("/")
        assert root_resp.status_code == 200
        assert "<!doctype html>" in root_resp.text.lower()


def test_input_validation_guards():
    with TestClient(app) as client:
        ok = client.post(
            "/api/v1/auth/login",
            json={
                "username": settings.bootstrap_admin_username,
                "password": settings.bootstrap_admin_password,
            },
        )
        headers = {"Authorization": f"Bearer {ok.json()['access_token']}"}

        # Invalid direction rejected by Pydantic
        r = client.post(
            "/api/v1/junctions/1/virtual-lane",
            headers=headers,
            json={"lane_direction": "Diagonal", "preset": "high"},
        )
        assert r.status_code == 422

        # Invalid base64 frame rejected cleanly with 400
        r2 = client.post(
            "/api/v1/monitoring/detect-frame/1",
            headers=headers,
            json={"image_base64": "not-an-image", "lane_direction": "North"},
        )
        assert r2.status_code == 400
