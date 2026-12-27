# PROJECT REPORT

# SMARTFLOW AI — Intelligent Traffic Light Control System

**Project Category:** College Engineering Minor Project (AI/ML, Computer Vision & Full-Stack Systems)  
**Primary Development IDE:** Google Antigravity  
**Operating Platform:** Windows 11 / Localhost Edge Control System  
**Date:** November 2026

---

## 1. Abstract

Urban intersections face severe congestion, fuel wastage, and avoidable delays when operated by static fixed-time traffic controllers that assign equal green durations regardless of real-time vehicle arrival patterns. **SMARTFLOW AI (Intelligent Traffic Light Control System)** is a full-stack computer vision and adaptive traffic control software application built to demonstrate genuine AI-powered traffic monitoring on consumer laptop hardware without external sensors or GPS dependencies.

The system captures live video frames from a built-in laptop webcam (`HP Wide Vision HD Camera`) through the browser `navigator.mediaDevices.getUserMedia()` API (and supports uploaded traffic videos as a fallback/additional lane input), streams frames via WebSocket (`ws://.../ws/detect/{junction_id}`) to a Python **FastAPI** backend, and executes real-time **Ultralytics YOLO11n** (`yolo11n.pt`) object detection combined with **ByteTrack** multi-object tracking (`bytetrack.yaml` + `lapx`) and virtual counting-line logic. Detected vehicles are weighted using Indian mixed-traffic **Passenger Car Unit (PCU)** factors to compute lane occupancy, queue length, estimated delay, demand score (`0–100`), and congestion classification (`Low`, `Medium`, `High`, `Critical`).

An adaptive 4-way (`North`, `South`, `East`, `West`) finite-state signal controller dynamically allocates green durations within configurable safety bounds (`min_green`, `max_green`, `amber`, `all_red`, and `max_wait` starvation limits), enforces strict anti-conflict green interlocks, supports exclusive pedestrian crossing phases, handles AI/corridor-assisted emergency priority with automatic clearance once priority vehicles cross the intersection, simulates multi-junction green-wave coordination, and persists operational telemetry into a modular **SQLite** database (configured for future **PostgreSQL** migration).

---

## 2. Project Objectives & Engineering Transparency

1. **Real Computer Vision on Built-In Webcam:** Capture live browser webcam frames with explicit permission handling, camera selection, ROI polygons, virtual counting lines, FPS/latency telemetry, and real YOLO11n + ByteTrack bounding boxes.
2. **Honest Single-Camera Boundary:** Explicitly distinguish **Live AI Webcam** observations (one physical approach direction), **Uploaded Video AI**, and **Virtual Lanes** for unobserved cross-streets—never claiming single-webcam 4-way outdoor junction coverage.
3. **Mixed-Traffic Density Estimation:** Calculate real PCU-equivalent load, queue meters, occupancy percentages, waiting time estimates, and configurable congestion levels without random fake detections.
4. **Adaptive 4-Way Signal Control (Software Simulation):** Dynamically balance North-South vs East-West green splits, handle emergency corridor preemption (auto-clearing on crossing) and pedestrian safety intervals, and fall back safely to fixed-time control (`fixed_fallback`) on camera/feed failures.
5. **Security, Privacy, Documentation & Testing:** Enforce JWT authentication, bcrypt password hashing, local-only frame processing without raw video recording or ANPR plate capture, interactive Swagger API docs (`/docs`), dataset conversion scripts for **IDD** and **BDD100K**, reproducible training/evaluation scripts, and automated scenario testing.

---

## 3. Complete Technology Stack & Tools Used

### 3.1 Frontend Stack (`frontend/`)
| Technology | Version / Spec | Role in SMARTFLOW AI |
|---|---|---|
| **React** | `^18.3.1` | Component-driven UI, `AuthContext` & `TrafficContext` global state |
| **TypeScript** | `^5.7.2` | Strict static typing for telemetry, WebSocket payloads, and API responses |
| **Vite** | `^6.0.3` (`v6.4.6`) | Fast dev server with HTTP + WebSocket proxy (`/api` -> `127.0.0.1:8000`) and production bundler |
| **Tailwind CSS** | `^3.4.17` | Enterprise dark navy/slate (`#040814`–`#1e315c`) & teal/blue control-room styling |
| **React Router DOM** | `^6.28.0` | Client-side routing across all 15 protected application pages |
| **Recharts** | `^2.15.0` | Interactive bar, area, and line charts for demand, congestion, forecasts, and benchmarks |
| **Lucide React** | `^0.468.0` | Control-room vector iconography |
| **Browser Web APIs** | `getUserMedia()`, Canvas, WebSocket | Live webcam device selection, JPEG frame capture, bounding-box overlay rendering |

### 3.2 Backend, Database & Security Stack (`backend/`)
| Technology | Version / Spec | Role in SMARTFLOW AI |
|---|---|---|
| **Python** | `3.13.14` | Core backend runtime and ML pipeline |
| **FastAPI** | `0.165.0` (`>=0.120.0`) | High-performance REST + WebSocket API server with auto-generated OpenAPI/Swagger (`/docs`) |
| **Uvicorn** | `0.54.0` (`>=0.30.0`) | ASGI server running REST & WebSocket endpoints |
| **WebSockets** | `16.0` (`>=13.0`) | Full-duplex low-latency webcam frame streaming (`/api/v1/monitoring/ws/detect/{id}`) |
| **SQLAlchemy** | `2.0.35` (`>=2.0.30`) | Modular ORM supporting SQLite (WAL mode) locally and PostgreSQL via `SMARTFLOW_DATABASE_URL` |
| **SQLite** | `smartflow.db` (WAL) | Zero-setup relational persistence across 11 operational tables |
| **Pydantic & Pydantic Settings** | `2.12.5` / `2.15.0` | Strict request schema validation and `.env` configuration |
| **PyJWT & bcrypt** | `2.15.1` / `5.0.0` | HS256 JWT token authentication and salted bcrypt password hashing |
| **psutil** | `7.2.2` (`>=6.0.0`) | Real-time OS CPU, RAM, and disk diagnostics |
| **pytest & httpx** | `9.1.1` / `0.28.1` | Automated unit, integration, security, vision, and scenario testing |

### 3.3 Computer Vision & Machine Learning Stack (`backend/ml/`)
| Technology | Version / Spec | Role in SMARTFLOW AI |
|---|---|---|
| **Ultralytics YOLO** | `8.4.161` (`yolo11n.pt`) | Nano object detection architecture (2.6M parameters, 6.4–6.5 GFLOPs) for real-time edge inference |
| **ByteTrack (`lapx`)** | `bytetrack.yaml` + `lapx` | Multi-object tracking with persistent track IDs and linear assignment |
| **OpenCV (`cv2`)** | `4.13.0` (`>=4.10.0`) | Image decoding, HSV brightness, Laplacian blur, LAB-space CLAHE, Gamma LUT, ROI polygon tests, video capture |
| **PyTorch & Torchvision** | `2.14.0+cpu` / `0.29.0` | Deep learning execution & training backend (CUDA-ready on GPU systems) |
| **NumPy, Pillow, PyYAML, SciPy** | `2.1.2`, `12.2.0`, `6.0.3`, `1.17.1` | Tensor transforms, dataset annotation conversion, YAML manifests |

### 3.4 Verified Hardware & Environment
- **CPU:** AMD Ryzen 7 7445HS (12 logical processors)
- **RAM:** 16 GB (15.2 GB usable)
- **GPU Present:** NVIDIA GeForce RTX 2050 (4 GB VRAM, Driver 591.80) — current Python 3.13 environment uses `torch 2.14.0+cpu`; optional `cu126` PyTorch enables GPU acceleration.
- **Camera:** HP Wide Vision HD Camera (built-in laptop webcam)

---

## 4. System Architecture & Data Flow

```text
+-----------------------------------+      WebSocket / REST (JWT)      +----------------------------------------+
| React + TypeScript Frontend       | ===============================> | FastAPI Backend (Uvicorn :8000)          |
| - getUserMedia() Live Webcam      |  Sampled JPEG Frames + ROI/Line  | - JWT + RBAC Security Layer            |
| - Canvas Bounding Box Overlay     |                                  | - VisionEngine (CLAHE + YOLO11n +        |
| - 4-Way Animated Intersection SVG | <=============================== |   ByteTrack + Counting Line)             |
| - Recharts Analytics & Reports    |  Detections, IDs, Quality, FPS,  | - DensityService (PCU, Queue, Wait)      |
+-----------------------------------+  Latency, Updated Signal State   | - SignalControllerManager (N/S/E/W FSM)  |
                                                                       +-------------------+--------------------+
                                                                                           |
                                                                                   SQLAlchemy ORM
                                                                                           |
                                                                       +-------------------v--------------------+
                                                                       | SQLite Database (smartflow.db, WAL)    |
                                                                       | 11 Tables | Modular PostgreSQL URL     |
                                                                       +----------------------------------------+
```

### 4.1 Core Backend Modules (`backend/app/`)
- **`core/config.py`**: Loads environment configuration (`SMARTFLOW_*`) and generates a secure local secret in `.runtime_secret` if `SMARTFLOW_SECRET_KEY` is not set (no hardcoded signing secrets in source code).
- **`core/security.py`**: `hash_password`, `verify_password` (`bcrypt`), `create_access_token`, `decode_access_token` (`HS256` JWT).
- **`core/logging_config.py`**: Rotating file logger (`backend/logs/smartflow.log`, 5 MB x 3 backups).
- **`services/vision_service.py` (`VisionEngine`)**: Thread-safe YOLO11n loader, OpenCV preprocessing & quality analyzer, ByteTrack tracker, ROI polygon filter (`cv2.pointPolygonTest`), and virtual line-crossing deduplicator (`TrackMemory`).
- **`services/density_service.py`**: Computes road-wise PCU, queue length (`m`), occupancy (`%`), wait estimate (`s`), demand score (`0–100`), and congestion class (`Low`, `Medium`, `High`, `Critical`).
- **`services/signal_service.py` (`SignalControllerManager`)**: 4-way state machine (`NS_GREEN`, `NS_AMBER`, `ALL_RED_1`, `EW_GREEN`, `EW_AMBER`, `ALL_RED_2`, `PEDESTRIAN_WALK`, `PEDESTRIAN_CLEAR`, `EMERGENCY_GREEN`) with anti-conflict interlocks and fixed-time fallback.
- **`services/prediction_service.py`**: Statistical EWMA ($\alpha = 0.35$) + clamped OLS linear slope short-term forecasting from stored `density_history` (refuses to fabricate forecasts when `< 3` history records exist).
- **`services/coordination_service.py`**: Green-wave corridor synchronization across `J1-MAIN`, `J2-EAST` (+350 m), and `J3-NORTH` (+620 m).
- **`services/health_service.py` & `services/report_service.py`**: Live OS/DB/model/camera health diagnostics, Webster-style fixed-time vs adaptive delay benchmark, and CSV report generation.

---

## 5. Computer Vision, Density & Signal Control Algorithms

### 5.1 Image Quality Diagnostics & Weather Mitigation
Before running YOLO inference, `VisionEngine.preprocess_frame()` evaluates:
- **Luminance Check (HSV `V` channel):** Flags `low_light_detected` if mean brightness $< 55$ or `overexposed_frame` if $> 225$.
- **Sharpness / Haze Check (Laplacian Variance):** Flags `blurry_or_rain_haze_detected` if variance $< 40.0$.
- **Frozen Feed Watchdog:** Computes MD5 digest and mean absolute pixel difference on downsampled `64x48` grayscale frames; flags `frozen_feed_suspected` after $\ge 8$ identical consecutive frames.
- **Enhancement Pipeline:** Applies configurable Gamma LUT (auto-boosting to `1.35` in low light) and LAB-space CLAHE (`clipLimit=2.0`, `tileGridSize=(8,8)`) to improve contrast in rain, fog, and dim indoor/night lighting.

### 5.2 Supported Classes & Duplicate-Count Prevention
- **Pretrained COCO Baseline (`yolo11n.pt`):** Detects `car`, `motorcycle`, `bus`, `truck`, `bicycle`, and `person` (for pedestrian safety).
- **Custom Indian / Emergency Classes:** `auto-rickshaw` and `ambulance` are enabled **strictly** when loaded model weights expose those labels in `model.names`.
- **ByteTrack + Virtual Counting Line:** Each tracked object retains a persistent `track_id` in `StreamTrackerState.tracks` (pruned after 60 unseen frames). A vehicle increments `crossed_totals` **only once** when its centroid `(cx, cy)` transitions across `counting_line_y_ratio * frame_height`, preventing stopped red-light queues from inflating vehicle counts.

### 5.3 PCU Mixed-Traffic Density Model
Vehicles are weighted into Passenger Car Units (PCU):
- `car`: `1.0` | `motorcycle`: `0.5` | `bicycle`: `0.4` | `auto-rickshaw`: `0.8` | `bus`: `2.5` | `truck`: `2.8` | `ambulance`: `1.5`

Formulas (`calculate_lane_density`):
- $\text{PCU} = \sum (\text{count}_c \times \text{weight}_c)$
- $\text{Occupancy \%} = \min(100, \frac{\text{PCU}}{\text{lane\_capacity\_pcu}} \times 100)$ (default capacity = `14.0 PCU`)
- $\text{Queue Estimate (m)} = \text{PCU} \times 6.0$
- $\text{Demand Score} = \min(100, 0.78 \times \text{Occupancy \%} + 0.22 \times \min(100, \frac{\text{wait}_s}{90} \times 100))$
- **Thresholds (Configurable):** `Low` ($\le 25$), `Medium` ($\le 55$), `High` ($\le 80$), `Critical` ($> 80$).

### 5.4 Adaptive Signal State Machine & AI Emergency Auto-Clear
- **Adaptive Green Calculation:**
  $$\text{Green}_{\text{axis}} = \text{clamp}\left(\text{round}\left(G_{\min} + \frac{D_{\text{axis}}}{D_{\text{NS}} + D_{\text{EW}}} (G_{\max} - G_{\min})\right), G_{\min}, G_{\max}\right)$$
  Defaults: $G_{\min}=12\text{s}$, $G_{\max}=50\text{s}$, Amber $=3\text{s}$, All-Red $=2\text{s}$, Max-Wait Guard $=85\text{s}$.
- **Safety Interlock:** `assert_no_conflicting_greens()` guarantees North/South and East/West can never be `GREEN` simultaneously.
- **Pedestrian Crossing:** Combines webcam `person` detections and manual crosswalk requests to insert an exclusive all-red `PEDESTRIAN_WALK` (`10s`) + `PEDESTRIAN_CLEAR` (`4s`) phase.
- **AI Emergency Priority Auto-Lifecycle:**
  - If custom `ambulance` weights are active (`supports_ambulance=True`), YOLO auto-triggers `EMERGENCY_GREEN` on the detected approach and auto-clears once the ambulance crosses the counting line or clears the view (`>=4` frames).
  - Under pretrained COCO weights, operators confirm the emergency lane (no fake ambulance authentication, zero GPS dependency). Once the priority Ambulance crosses the intersection (via live webcam ByteTrack line-crossing, animated intersection passage completion `progress >= 0.72` calling `POST /api/v1/emergency/auto-clear/{id}`, or backend passage countdown), Emergency Priority automatically turns **OFF**, enters `ALL_RED_1`, closes the SQLite `EmergencyEvent`, and resumes `adaptive` control.

---

## 6. Database Schema (11 SQLite Tables)

| # | Table Name | Key Columns & Purpose |
|---|---|---|
| 1 | `users` | `id`, `username`, `full_name`, `role` (`admin`/`operator`/`viewer`), `hashed_password`, `is_active` |
| 2 | `junctions` | `id`, `code`, `name`, `location`, `mode`, `status`, `offset_seconds`, `min/max_green`, `amber`, `all_red`, `max_wait` |
| 3 | `camera_configs` | `junction_id`, `lane_direction`, `source_type`, `confidence_threshold`, `inference_fps`, `preprocess_clahe`, `preprocess_gamma`, `roi_polygon_json`, `counting_line_json`, `privacy_no_raw_recording`, `is_connected`, `avg_brightness`, `blur_score` |
| 4 | `detection_events` | `junction_id`, `lane_direction`, `source_type`, `frame_index`, `vehicle_class`, `track_id`, `confidence`, `bbox_json`, `counted_crossing`, `inference_ms`, `model_version`, `created_at` |
| 5 | `density_history` | `junction_id`, `lane_direction`, `data_source`, class counts, `queue_estimate_m`, `occupancy_pct`, `wait_estimate_s`, `demand_score`, `congestion_level`, `created_at` |
| 6 | `signal_events` | `junction_id`, `active_phase`, `north/south/east/west_state`, `allocated_green_s`, `remaining_s`, `mode`, `reason`, `ns_demand`, `ew_demand`, `created_at` |
| 7 | `emergency_events` | `junction_id`, `lane_direction`, `vehicle_type`, `detection_source`, `confidence`, `confirmed_by`, `status`, `notes`, `activated_at`, `cleared_at` |
| 8 | `pedestrian_events` | `junction_id`, `crosswalk_direction`, `trigger_source`, `detected_pedestrians`, `walk_duration_s`, `clearance_duration_s`, `status`, `created_at`, `completed_at` |
| 9 | `model_versions` | `name`, `version_tag`, `weights_path`, `dataset_name`, `classes_json`, `is_active`, `is_custom_trained`, `precision_val`, `recall_val`, `map50`, `map50_95`, `avg_fps`, `avg_latency_ms`, `counting_error_pct` |
| 10 | `system_health` | `cpu_pct`, `memory_pct`, `disk_free_gb`, `gpu_available`, `gpu_name`, `backend_status`, `db_status`, `model_loaded`, `camera_connected`, `internet_offline_ready`, `active_ws_clients` |
| 11 | `system_settings` | `key` (`density_thresholds`, `privacy_policy`, `cost_estimator`), `value_json`, `description` |

---

## 7. Frontend Control-Room Interface (15 Pages)

| # | Page / Route | Implemented Capabilities |
|---|---|---|
| 1 | **Login** (`/login`) | JWT authentication form with error handling and role-based session |
| 2 | **Dashboard** (`/`) | Live camera status, 4-way vehicle count, realistic animated 4-way SVG intersection (houses, apartments, corporate tower, hospital helipad, curved curbs, cantilevered signals, moving vehicles), Recharts demand graph, model metrics, backend health |
| 3 | **Live Webcam** (`/webcam`) | `getUserMedia()` camera selector, Start/Stop, WS/HTTP inference, bounding-box/track-ID canvas, FPS/confidence/gamma/CLAHE/ROI/counting-line controls, plus uploaded `.mp4` traffic video AI fallback |
| 4 | **Vehicle Detection** (`/detections`) | SQLite `DetectionEvent` audit table, class filter, ByteTrack IDs, class frequency chart |
| 5 | **Junction Management** (`/junctions`) | Create modular virtual junctions and configure deterministic virtual lane profiles (`empty`–`critical`) |
| 6 | **Traffic Analytics** (`/analytics`) | Historical demand/wait trend area charts and congestion distribution bar charts |
| 7 | **Adaptive Signal Control** (`/signals`) | Mode switcher (`adaptive`, `fixed_fallback`, `manual`), Fixed-Time vs Adaptive delay comparison, transition log |
| 8 | **Emergency Management** (`/emergency`) | Zero-GPS emergency corridor activation, transparency notice, auto-clear on crossing, audit log |
| 9 | **Pedestrian Management** (`/pedestrians`) | Live YOLO `person` count, manual crosswalk pushbutton, exclusive walk/clearance timer & history |
| 10 | **Multi-Junction** (`/coordination`) | Arterial corridor (`J1 -> J2 -> J3`) green-wave efficiency calculator, platoon speed slider, offset calibration |
| 11 | **Traffic Prediction** (`/prediction`) | Statistical EWMA + OLS trend chart with confidence bands (`STATISTICAL FORECAST` badge) |
| 12 | **Model & Training** (`/models`) | Model registry table (`Precision`, `Recall`, `mAP50`, `FPS`), weight activation, IDD/BDD100K workflow docs |
| 13 | **Reports** (`/reports`) | Executive summary, Fixed vs Adaptive comparison, authenticated CSV export download |
| 14 | **System Health** (`/health`) | Real CPU/RAM/disk/GPU diagnostics, SQLite status, offline readiness check, health history |
| 15 | **Settings** (`/settings`) | Editable density thresholds, privacy toggles (no raw video/ANPR), configurable pilot cost estimator |

---

## 8. Mitigations for the 25 Engineering Limitations

1. **Detection Accuracy:** YOLO11n + configurable confidence (`0.15–0.85`), IoU NMS (`0.45`), ROI polygon filtering.
2. **Weather & Lighting:** Brightness/Laplacian blur checks, LAB-space CLAHE, Gamma boost, synthetic rain/fog/low-light training augmentation (`ml/augment_weather.py`).
3. **Camera Dependency:** Friendly `getUserMedia` error states, frozen-frame watchdog, uploaded-video fallback, automatic `fixed_fallback` trigger.
4. **Incorrect Counting:** ByteTrack persistent tracking IDs + virtual counting-line crossing cache (`TrackMemory`).
5. **Signal Timing Errors:** Clamped adaptive formulas, mandatory amber/all-red clearance, max-wait starvation guard, anti-conflict interlocks.
6. **GPS Dependency:** Zero GPS dependency; manual corridor confirmation and local vision triggers.
7. **Internet Failure:** 100% offline-ready local execution using cached `yolo11n.pt` weights, local SQLite, and local React/Vite runtime.
8. **Hardware Failure:** `psutil` + DB health monitoring, rotating logs, and automatic safe fixed-time fallback.
9. **Neighbouring Congestion:** 4-directional demand evaluation + `max_wait_seconds` fairness guard.
10. **Pedestrian Safety:** YOLO `person` count + crosswalk pushbutton + exclusive all-red walk & clearance phase.
11. **Emergency Priority:** Honest separation of generic COCO weights from custom ambulance models; operator confirmation + auto-clear once priority vehicle crosses.
12. **Mixed Traffic:** PCU weights across 7 classes + IDD (`auto-rickshaw`) dataset annotation pipeline.
13. **Traffic Prediction:** Transparent EWMA + linear slope statistical forecasting strictly from SQLite history.
14. **Junction Coordination:** Multi-junction timing offsets & green-wave band efficiency simulation.
15. **Cost:** Uses existing laptop webcam and software simulation (`INR 0` pilot hardware cost).
16. **Maintainability:** Modular `core/db/services/api` layers, rotating logs, model versioning, and maintenance guide.
17. **Privacy:** Local inference only, zero raw frame persistence, immediate temp video deletion, no ANPR plate capture.
18. **Security:** `bcrypt`, JWT auth on REST & WebSocket, Pydantic validation, CORS allowlist, auto-generated `.runtime_secret`.
19. **Scalability:** Junction-scoped schema allowing dynamic creation of additional virtual junctions.
20. **Fake Dashboard Data:** Real webcam/video AI detections with explicit `SourceBadge` labels (`LIVE AI WEBCAM`, `VIDEO AI`, `VIRTUAL LANE`, `CALCULATED`, `STATISTICAL FORECAST`).
21. **Testing Gaps:** Automated `pytest` suite across 10 test suites covering security, vision quality, interlocks, video upload, emergency auto-clear, and scenarios.
22. **Invented Accuracy Metrics:** Real `ultralytics` `model.val()` evaluation stored in SQLite (`evaluate_yolo.py`).
23. **Fabricated Costs:** User-editable cost estimator keeping demo cost at `INR 0` with clearly labeled placeholder hardware items.
24. **Incomplete Docs:** Full `docs/` suite (Architecture, Dataset, API, Test Plan, Maintenance, Limitations, Project Report, PPT Content).
25. **API Gaps:** Auto-generated Swagger UI (`/docs`) and ReDoc (`/redoc`) covering all REST endpoints.

---

## 9. ML Dataset Pipeline & Measured Evaluation Results

### 9.1 Datasets Supported
- **Primary — India Driving Dataset (IDD):** `https://idd.insaan.iiit.ac.in/` — Academic/non-commercial registration required prior to download. `backend/ml/prepare_idd.py` converts `IDD_Detection` XML annotations (`car`, `motorcycle`, `rider->motorcycle`, `bus`, `truck`, `bicycle`, `person`, `auto-rickshaw`) into YOLO `train/val/test` splits (`70/20/10`) and generates `data.yaml`.
- **Secondary — BDD100K:** `https://www.vis.xyz/bdd100k/` — Regents research/educational terms. `backend/ml/prepare_bdd100k.py` converts JSON `box2d` labels and extracts weather/time-of-day distributions.
- **Open Verification Subset:** `backend/ml/prepare_sample_subset.py` uses Ultralytics' open `coco128` sample (`71` traffic-filtered images: `46` train, `14` val, `11` test) plus `24` weather-augmented images (`70` total train images) for reproducible local training & evaluation.

### 9.2 Genuine Measured Model Metrics (`evaluate_yolo.py`)
| Model Version Tag | Dataset Evaluated | Precision | Recall | mAP50 | mAP50-95 | Avg Latency | Avg FPS | Counting Error |
|---|---|---|---|---|---|---|---|---|
| `yolo11n-coco-v1` **(Active)** | COCO-80 Traffic Filter (`imgsz=416`, 14 val / 11 test) | `0.9576` | `0.8087` | `0.8996` | `0.7291` | `45.91 ms` | `21.78` | `55.1%` |
| `yolo11n-traffic-ft-v1` | COCO128 Subset + Weather Aug (`7 epochs`, `imgsz=320`) | `0.0035` | `0.2292` | `0.0617` | `0.0436` | `37.12 ms` | `26.94` | `100.0%` |

*Analysis:* Shrinking `yolo11n.pt`'s 80-class head to a freshly initialized 6-class head requires 2,000+ diverse IDD/BDD100K images and multi-epoch GPU training for full multi-class convergence. Consequently, `yolo11n-coco-v1` (`mAP50 = 0.8996`) remains active for live webcam monitoring while `yolo11n-traffic-ft-v1` demonstrates the reproducible training and evaluation workflow.

---

## 10. Verification, Test Results & Benchmarks

### 10.1 Automated Test Execution
- **Backend Pytest (`pytest -v`):** **`10 passed in 6.11s`** (0 failed, 0 skipped):
  - `test_auth_required_and_jwt_flow` (`401` enforcement, JWT login, OpenAPI check) — **PASS**
  - `test_input_validation_guards` (`422`/`400` validation) — **PASS**
  - `test_density_thresholds_and_pcu_calculation` (PCU monotonicity & classification) — **PASS**
  - `test_signal_safety_interlocks_adaptive_and_fallback` (anti-conflict interlock, fallback, pedestrian walk/clearance, emergency auto-clear on passage) — **PASS**
  - `test_fixed_vs_adaptive_delay_improvement_under_asymmetric_load` — **PASS**
  - `test_end_to_end_scenarios_matrix` (virtual lanes, statistical forecast, low-light detection, camera disconnect/recovery, emergency auto-clear, pedestrian request, 3-junction coordination, offline health, CSV export) — **PASS**
  - `test_roi_filtering_and_counting_line_logic` — **PASS**
  - `test_uploaded_video_endpoint_runs_yolo_and_cleans_temp_file` — **PASS**
  - `test_preprocessing_low_light_blur_and_frozen_detection` — **PASS**
  - `test_real_yolo_detection_on_traffic_photo_if_available` — **PASS**
- **Frontend Production Build (`tsc -b && vite build`):** Passed cleanly in `4.52s` (`2018` modules transformed).
- **Live Server + Vite WebSocket Proxy Verification:** Verified `200 OK` on `/docs`, `/`, `/api/v1/auth/login`, and live WebSocket inference over `ws://127.0.0.1:5173/api/v1/monitoring/ws/detect/1`.

### 10.2 Fixed-Time vs Adaptive Control Benchmark (Webster Delay Model)
| Traffic Load Scenario | Fixed Green (NS/EW) | Adaptive Green (NS/EW) | Fixed Avg Delay | Adaptive Avg Delay | Delay Reduction |
|---|---|---|---|---|---|
| Low Balanced (`15` vs `15`) | `30s / 30s` | `31s / 31s` | `13.10s` | `13.37s` | `-2.1%` (balanced) |
| Medium Asymmetric (`52` vs `18`) | `30s / 30s` | `40s / 22s` | `16.79s` | `13.25s` | **`21.1%`** |
| High Peak Asymmetric (`82` vs `20`) | `30s / 30s` | `43s / 19s` | `33.14s` | `14.72s` | **`55.6%`** |
| Critical Corridor (`95` vs `25`) | `30s / 30s` | `42s / 20s` | `34.25s` | `18.52s` | **`45.9%`** |

---

## 11. Known Limitations & Future Scope

- **Single-Webcam Coverage:** One laptop webcam captures only one physical road approach; full 4-way field deployment requires 4 synchronized IP/RTSP cameras.
- **Custom Indian Class Training:** Recognizing `auto-rickshaw` and `ambulance` autonomously requires downloading the registered IDD dataset (`idd.insaan.iiit.ac.in`) and fine-tuning on GPU (`train_yolo.py`).
- **Software Signal Simulation:** The system outputs visual signal commands in software; real intersection deployment requires interfacing via GPIO/Modbus/NTCIP traffic controller relays.
- **Future Enhancements:** Multi-stream RTSP ingestion, NVIDIA TensorRT edge acceleration, PostgreSQL timescaledb clustering, and hardware controller relay integration.

---

## 12. Setup & Deployment Package

A portable package (`SMARTFLOW_AI_Portable.zip`, `18.65 MB`, `98 files`) is included for deployment on another Windows laptop:
1. Install **Python 3.10+** and **Node.js 18+**.
2. Extract `SMARTFLOW_AI_Portable.zip` and run `setup_windows.bat`.
3. Run `start_smartflow.bat` and open `http://localhost:5173/` (`admin` / `SmartFlow@2026`).
