# System Architecture — SMARTFLOW AI

## 1. End-to-End Runtime Pipeline

```text
+---------------------------+        WebSocket / REST (JWT)       +----------------------------------+
| React + TypeScript UI     |  ================================>  | FastAPI Backend (Uvicorn)        |
| - navigator.mediaDevices  |   Sampled JPEG Frames + ROI/Line    | - JWT + RBAC Auth Middleware     |
|   .getUserMedia()         |                                     | - VisionEngine (OpenCV + YOLO11n |
| - Canvas Bounding Boxes   |  <================================  |   + ByteTrack + Counting Line)   |
| - 4-Way SVG Intersection  |   Detections, Track IDs, Quality,   | - DensityService (PCU & Wait)    |
| - Recharts Analytics      |   FPS, Latency, Live Signal State   | - SignalControllerManager        |
+---------------------------+                                     +-----------------+----------------+
                                                                                    |
                                                                          SQLAlchemy ORM
                                                                                    |
                                                                    +---------------v----------------+
                                                                    | SQLite (smartflow.db, WAL)     |
                                                                    | Modular URL -> PostgreSQL      |
                                                                    +--------------------------------+
```

## 2. Backend Modules (`backend/app/`)

| Module | Responsibility |
|---|---|
| `core/config.py` | Environment-driven settings (`SMARTFLOW_*`), auto-generated runtime secret (no hardcoded keys). |
| `core/security.py` | `bcrypt` password hashing and `HS256` JWT issuance/validation. |
| `db/models.py` | 11 relational tables: `users`, `junctions`, `camera_configs`, `detection_events`, `density_history`, `signal_events`, `emergency_events`, `pedestrian_events`, `model_versions`, `system_health`, `system_settings`. |
| `services/vision_service.py` | Quality checks (HSV brightness, Laplacian blur, MD5/MAE frozen-frame detection), CLAHE + Gamma enhancement, Ultralytics YOLO11n inference, ByteTrack persistence, ROI polygon filtering, virtual line-crossing deduplication. |
| `services/density_service.py` | Converts class counts to Passenger Car Units (PCU), estimates queue meters, occupancy %, wait time, and `Low/Medium/High/Critical` congestion level. |
| `services/signal_service.py` | Thread-safe 4-way N/S/E/W finite state machine with strict anti-conflict green interlocks, min/max green, amber/all-red clearance, max-wait starvation fairness, pedestrian walk/clearance intervals, emergency preemption, and safe fixed-time fallback. |
| `services/prediction_service.py` | Statistical EWMA ($\alpha=0.35$) + clamped OLS linear slope forecast over `density_history`. |
| `services/coordination_service.py` | Green-wave offset optimization across multiple corridor junctions (`J1-MAIN`, `J2-EAST`, `J3-NORTH`). |
| `services/report_service.py` | SQLite aggregations, Webster-style fixed-time vs adaptive delay benchmark, CSV export. |

## 3. PostgreSQL Migration Readiness

SQLAlchemy models avoid SQLite-specific column extensions. Switching to PostgreSQL only requires installing `psycopg[binary]` and setting:
```env
SMARTFLOW_DATABASE_URL=postgresql+psycopg://user:password@localhost:5432/smartflow
```
