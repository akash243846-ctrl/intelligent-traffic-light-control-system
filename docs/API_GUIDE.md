# API & WebSocket Documentation

Interactive OpenAPI / Swagger documentation is served directly by FastAPI at:
- **Swagger UI:** `http://127.0.0.1:8000/docs`
- **ReDoc:** `http://127.0.0.1:8000/redoc`
- **OpenAPI Schema:** `http://127.0.0.1:8000/openapi.json`

## Authentication
All operational endpoints (except `/api/v1/auth/login` and `/api/v1/system/health/public`) require a Bearer JWT token:
```http
Authorization: Bearer <access_token>
```

## Key Endpoints (`/api/v1`)

| Group | Method & Path | Purpose |
|---|---|---|
| Auth | `POST /auth/login` | Validate bcrypt credentials, issue HS256 JWT. |
| Auth | `GET /auth/me` | Return authenticated operator/admin profile. |
| Junctions | `GET /junctions` | List junctions, camera configs, and live signal snapshot. |
| Junctions | `POST /junctions` | Create a new modular junction. |
| Junctions | `POST /junctions/{id}/virtual-lane` | Set deterministic traffic counts/preset for an unobserved lane. |
| Monitoring | `POST /monitoring/detect-frame/{id}` | Single-frame YOLO11n + ByteTrack inference + density update. |
| Monitoring | `POST /monitoring/detect-video/{id}` | Multipart traffic video upload inference (deletes temp file after). |
| Monitoring | `POST /monitoring/camera-status/{id}` | Report camera health; auto-switches to `fixed_fallback` on failure. |
| Monitoring | `WS /monitoring/ws/detect/{id}?token=...` | Real-time webcam frame inference WebSocket stream. |
| Signals | `GET /signals/{id}` / `POST /signals/{id}/tick` | Read or step adaptive 4-way N/S/E/W signal state machine. |
| Signals | `POST /signals/{id}/mode` | Switch between `adaptive`, `fixed_fallback`, and `manual`. |
| Signals | `GET /signals/{id}/comparison` | Compare Fixed-Time vs Adaptive delay under live demand. |
| Emergency | `POST /emergency/trigger` / `POST /emergency/{ev}/clear` | Confirm & clear manual/custom emergency green corridor. |
| Pedestrians | `POST /pedestrians/request` | Request exclusive all-red walk & clearance interval. |
| Analytics | `GET /analytics/summary`, `/predict`, `/coordination` | Historical metrics, EWMA statistical forecast, corridor green-wave. |
| Models | `GET /models`, `POST /models/activate` | List & switch YOLO weights versions. |
| Reports | `GET /reports/summary`, `/reports/export/csv` | JSON executive report & CSV density download. |
| System | `GET /system/health`, `GET/PUT /system/settings` | Real OS/GPU/DB health and configurable thresholds/costs. |
