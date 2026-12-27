# SMARTFLOW AI — College Engineering Minor Project PPT Content

## Slide 1: Title Slide
- **Title:** SMARTFLOW AI — Intelligent Traffic Light Control System
- **Subtitle:** Real-Time Computer Vision, Adaptive Signal Control & Multi-Junction Analytics
- **Stack:** React + TypeScript + FastAPI + Ultralytics YOLO11n + ByteTrack + SQLite

## Slide 2: Problem Statement
- Fixed-time traffic signals waste green capacity on empty approaches while heavily loaded corridors accumulate long queues.
- Existing hardware loops/inductive sensors require costly road excavation and maintenance.
- Unstructured mixed traffic (cars, motorcycles, buses, trucks, bicycles, auto-rickshaws, pedestrians) creates uneven Passenger Car Unit (PCU) demand.

## Slide 3: Project Objectives
- Build an end-to-end software prototype using a **built-in laptop webcam** (`getUserMedia`) for genuine AI vehicle detection.
- Compute road-wise **PCU density**, queue length, wait estimates, and congestion classes (`Low`, `Medium`, `High`, `Critical`).
- Dynamically adapt 4-way (`N/S/E/W`) traffic signal green times with strict safety interlocks and fallback guarantees.
- Address 25 technical, traffic, cost/security, and validation challenges transparently.

## Slide 4: Honest Scope & Engineering Transparency
- Single webcam covers **one visible approach** at a time; remaining junction legs use **uploaded traffic videos** or explicitly labeled **Virtual Lanes**.
- Generic COCO weights detect `car`, `motorcycle`, `bus`, `truck`, `bicycle`, `person`. `auto-rickshaw` and `ambulance` require custom-trained weights (`IDD` / custom dataset).
- Signal hardware control is a **software simulation** with hard anti-conflict green interlocks.

## Slide 5: System Architecture
- **Frontend:** 15-page React + Vite + Tailwind + Recharts control-room dashboard.
- **Streaming:** Browser Canvas JPEG frames -> WebSocket (`ws/detect/{id}`) -> FastAPI.
- **Vision Engine:** OpenCV quality diagnostics + CLAHE/Gamma -> YOLO11n + ByteTrack -> Virtual counting-line deduplication.
- **Persistence:** SQLite (11 tables, WAL mode) via SQLAlchemy ORM, portable to PostgreSQL.

## Slide 6: Computer Vision & Tracking Mitigations
- **Low-Light / Weather:** HSV brightness & Laplacian blur telemetry + LAB-CLAHE + Gamma LUT + synthetic rain/fog/low-light training augmentation.
- **Duplicate Counting Prevention:** ByteTrack persistent track IDs + virtual counting-line crossing cache.
- **Camera Failure Resilience:** Frozen-frame watchdog + automatic transition to safe fixed-time fallback (`fixed_fallback`).

## Slide 7: Density Calculation & Adaptive Signal Algorithm
- **PCU Weights:** Car `1.0`, Motorcycle `0.5`, Bicycle `0.4`, Auto-rickshaw `0.8`, Bus `2.5`, Truck `2.8`.
- **Adaptive Formula:** Green duration scaled proportionally to `NS` vs `EW` demand within `[min_green, max_green]`, guarded by `amber`, `all-red`, `max_wait` starvation limits, exclusive `PEDESTRIAN_WALK`/`CLEARANCE`, and emergency preemption.

## Slide 8: Dataset Integration (IDD & BDD100K) & Training
- **Primary:** India Driving Dataset (`idd.insaan.iiit.ac.in`) XML/JSON converter (`prepare_idd.py`).
- **Secondary:** BDD100K (`vis.xyz/bdd100k`) JSON + weather metadata converter (`prepare_bdd100k.py`).
- **Reproducible Pipeline:** Open traffic subset builder -> weather augmentation -> YOLO11n fine-tuning (`train_yolo.py`) -> real `val()` evaluation (`evaluate_yolo.py`).

## Slide 9: Security, Privacy & Cost Efficiency
- **Privacy:** Local-only inference by default; no raw video stored; no ANPR license plate capture.
- **Security:** `bcrypt` password hashing, JWT Bearer auth across REST & WebSocket, CORS allowlist, no hardcoded secrets.
- **Cost:** `INR 0` demo hardware using existing laptop webcam, plus configurable field cost parameters.

## Slide 10: Test Scenarios & Results Summary
- Tested across 11+ operational & failure scenarios (low/med/high density, low-light/blur, frozen feed, camera disconnect/recovery, emergency, pedestrian, multi-junction, offline readiness) + Fixed-Time vs Adaptive delay comparison.
- *(Insert measured metrics from `docs/TEST_PLAN_AND_RESULTS.md` and `backend/ml/evaluation_report.json`.)*

## Slide 11: Known Limitations & Future Scope
- Single laptop webcam cannot physically cover a 4-way outdoor intersection simultaneously.
- Custom Indian class (`auto-rickshaw`, `ambulance`) deployment requires full registered IDD training on multi-GPU hardware.
- Future: Multi-camera RTSP ingestion, edge GPU deployment (Jetson/RTX), PostgreSQL production scaling, and field signal controller hardware relay integration.
