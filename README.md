# SMARTFLOW AI — Intelligent Traffic Light Control System

An enterprise-style, full-stack Intelligent Traffic Management System demonstrating **real-time computer vision via the laptop's built-in webcam**, Ultralytics **YOLO Nano + ByteTrack** vehicle detection & tracking, **PCU-weighted traffic density calculation**, **adaptive 4-way signal timing simulation**, **SQLite persistence**, and a **15-page React + TypeScript control-room dashboard**.

> **Honest Engineering Scope & Transparency**
> - **Real AI Inference:** Uses actual `ultralytics` YOLO11n + ByteTrack weights (`yolo11n.pt`) on live browser `getUserMedia()` webcam frames and uploaded traffic videos (`car`, `motorcycle`, `bus`, `truck`, `bicycle`, `person`).
> - **Custom Indian / Emergency Classes:** `auto-rickshaw` and `ambulance` are enabled **only** when custom-trained weights containing those class labels are loaded. Generic COCO weights never pretend to authenticate ambulances.
> - **Single-Webcam Physical Reality:** One laptop webcam only observes one approach direction (default `North`). Remaining intersection approaches use uploaded traffic videos or explicitly labeled **Virtual Lanes**.
> - **Software Signal Simulation:** Adaptive signal timing, emergency preemption, pedestrian scramble, and multi-junction green-wave coordination are software simulations—no physical traffic signal relay hardware is attached.

---

## Tech Stack

- **Frontend:** React 18, TypeScript, Vite, Tailwind CSS, Recharts, Lucide Icons
- **Backend:** Python 3.13, FastAPI, Uvicorn, OpenCV, WebSocket, Pydantic Settings
- **ML & Tracking:** Ultralytics YOLO11n (`yolo11n.pt`), ByteTrack (`lapx`), PyTorch
- **Database:** SQLite (default, WAL mode) via SQLAlchemy ORM — modular `SMARTFLOW_DATABASE_URL` ready for PostgreSQL

---

## Quick Windows 1-Tap Launch & Setup

1. **1-Tap Auto-Setup & Launch** (works out-of-the-box on a new laptop — auto-creates `backend\.venv`, installs Python packages on first run, serves pre-built UI on `http://127.0.0.1:8000`, and opens the browser automatically):
   ```bat
   OPEN_SMARTFLOW_AI.bat
   ```
   *(Node.js is NOT required on another laptop when using the packaged ZIP because `frontend/dist` is pre-built and served directly by FastAPI.)*

2. **Developer Mode (Separate Backend + Vite Hot-Reload)**:
   - First-time dev setup (includes `npm install` + `npm run build`): `setup_windows.bat`
   - Start Backend & Vite Dev Server together: `start_smartflow.bat`
   - Or separately:
     - Backend (`http://127.0.0.1:8000`, Swagger UI at `http://127.0.0.1:8000/docs`): `start_backend.bat`
     - Frontend (`http://localhost:5173`): `start_frontend.bat`

3. **Instant Local Control Panel (No Password Prompt Required):**
   - Opens straight into the SMARTFLOW AI Command Dashboard using passwordless `POST /api/v1/auth/local-session`.
   - Swagger API Docs available at `http://127.0.0.1:8000/docs`.

---

## Cloud Deployment (Vercel Frontend + Render Docker Backend)

> **Why Backend Does Not Deploy Directly to Vercel Serverless (`LAMBDA_SIZE_EXCEEDED`):**
> Vercel Python Serverless Functions enforce a hard **500 MB** bundle size limit and do not support persistent stateful WebSockets (`/api/v1/monitoring/ws/detect/...`) or writable SQLite files. Installing `torch` + `torchvision` + `ultralytics` + `opencv-python` on Linux pulls GPU CUDA binaries (~6 GB total).
>
> **Recommended Split Deployment:**
> 1. **Deploy Backend via Docker on Hugging Face Spaces (Free 16 GB RAM) or Railway / Render Starter (~2 GB RAM)** — uses CPU-only PyTorch wheels via [`backend/Dockerfile`](backend/Dockerfile) and [`render.yaml`](render.yaml) (PyTorch + YOLO11n uses ~785 MB RAM at runtime, so 512 MB free tiers are too small).
> 2. **Deploy Frontend on Vercel:**
>    - Set Vercel **Root Directory** to `frontend` (never `backend`).
>    - Add environment variable: `VITE_API_BASE=https://<your-backend-url>/api/v1`.
>    - [`frontend/vercel.json`](frontend/vercel.json) handles SPA route refreshes automatically, and [`backend/app/core/config.py`](backend/app/core/config.py) already allows `https://*.vercel.app` via `cors_origin_regex`.

---

## Project Structure

```text
├── backend/
│   ├── app/
│   │   ├── api/routes/      # 10 FastAPI REST + WebSocket routers
│   │   ├── core/            # Config, JWT + bcrypt security, rotating logs
│   │   ├── db/              # 11 SQLAlchemy models + idempotent seed
│   │   └── services/        # Vision (YOLO+ByteTrack), Density, Adaptive Signal, Prediction, Coordination, Health, Reports
│   ├── ml/                  # IDD & BDD100K converters, weather augmentation, YOLO training & evaluation
│   └── tests/               # Security, Vision, Signal Interlock, and Scenario Matrix pytests
├── frontend/src/
│   ├── components/          # Control-room Layout, 4-Way SVG Intersection, Webcam Overlay Canvas, Source Badges
│   ├── context/             # AuthContext & TrafficContext (1s synchronized signal clock)
│   └── pages/               # All 15 operational, analytics, ML, report, health, and settings pages
└── docs/                    # Architecture, 25 Limitations Matrix, Dataset Guide, API Docs, Test Report, PPT Content
```

---

## Documentation Index

- [Architecture & Database Schema](docs/ARCHITECTURE.md)
- [25 Limitations & Implemented Mitigations](docs/LIMITATIONS_AND_MITIGATIONS.md)
- [Dataset Integration & Reproducible Training Guide](docs/DATASET_AND_TRAINING.md)
- [API & WebSocket Reference](docs/API_GUIDE.md)
- [Test Plan & Measured Results](docs/TEST_PLAN_AND_RESULTS.md)
- [Maintenance & Troubleshooting Guide](docs/MAINTENANCE_GUIDE.md)
- [College Minor Project PPT Content](docs/PPT_CONTENT.md)
