# Dataset Pipeline & Reproducible YOLO Training Guide

## 1. Inspected Datasets, Formats, and Licensing

### A. Primary Dataset: India Driving Dataset (IDD)
- **Official Portal:** https://idd.insaan.iiit.ac.in/
- **Access & License Terms:** Hosted by IIIT Hyderabad (INSAAN). Requires creating a free account and explicitly accepting academic/non-commercial research license terms before downloading `IDD_Detection` (~22.8 GB). Do **not** bypass portal authentication or store private credentials in code.
- **Format:** Pascal VOC-style XML annotations under `Annotations/` paired with `JPEGImages/`.
- **Indian Traffic Classes Mapped (`ml/prepare_idd.py`):**
  `person`, `bicycle`, `car`, `motorcycle` (plus `rider` mapped cleanly), `bus`, `truck`, `auto-rickshaw` (`autorickshaw`).

### B. Secondary Dataset: BDD100K
- **Official Portal:** https://www.vis.xyz/bdd100k/ (`https://bdd-data.berkeley.edu/`)
- **Access & License Terms:** Copyright The Regents of the University of California. Free for educational, research, and non-profit use; source code repo uses BSD-3-Clause while imagery/labels carry Regents data terms.
- **Format:** JSON (`labels/bdd100k_labels_images_train.json`) containing `box2d` coordinates plus frame `attributes` (`weather`, `scene`, `timeofday`).

### C. Verifiable Open Traffic Subset (`ml/prepare_sample_subset.py`)
- Uses Ultralytics' official open `coco128` sample (~6.7 MB, no authentication required), filters annotations strictly to traffic classes (`person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck`), builds `train/val/test` splits, and verifies the full training + `val()` evaluation pipeline end-to-end.

---

## 2. Reproducible Training & Evaluation Workflow

### Step 1: Convert Dataset Subset to YOLO Format
For user-downloaded IDD Detection:
```powershell
backend\.venv\Scripts\python.exe backend\ml\prepare_idd.py --idd-root "C:\path\to\IDD_Detection" --max-images 2000
```
Or for BDD100K:
```powershell
backend\.venv\Scripts\python.exe backend\ml\prepare_bdd100k.py --labels-json "C:\path\to\bdd100k_labels_images_val.json" --images-dir "C:\path\to\images\100k\val" --max-images 2000
```
Or using the open sample subset:
```powershell
backend\.venv\Scripts\python.exe backend\ml\prepare_sample_subset.py
```

### Step 2: Apply Weather & Low-Light Augmentation
```powershell
backend\.venv\Scripts\python.exe backend\ml\augment_weather.py --dataset-dir backend\ml\datasets\traffic_coco_subset --max-augmented 24
```

### Step 3: Resource-Efficient Training (`ml/train_yolo.py`)
Configured for laptop hardware (CPU fallback or NVIDIA RTX 2050 4 GB VRAM with `imgsz=416`, `batch=4–8`, `workers=0–2`). Note: If PyTorch CPU build is installed (`torch+cpu`), training runs reliably on CPU using reduced image size (`320–416`) and smaller subsets; to enable RTX 2050 CUDA acceleration, install `torch` with `cu126` inside `backend\.venv`.
```powershell
backend\.venv\Scripts\python.exe backend\ml\train_yolo.py --data backend\ml\datasets\traffic_coco_subset\data.yaml --epochs 15 --imgsz 416 --batch 4
```

### Step 4: Evaluate & Register Model Version in SQLite
```powershell
backend\.venv\Scripts\python.exe backend\ml\evaluate_yolo.py --weights backend\ml\weights\smartflow_traffic_nano_best.pt --data backend\ml\datasets\traffic_coco_subset\data.yaml --tag yolo11n-traffic-ft-v1 --custom
```
This executes real Ultralytics `model.val()` and held-out image inference timing to store genuine `Precision`, `Recall`, `mAP50`, `mAP50-95`, `FPS`, `latency_ms`, and `counting_error_pct` in SQLite `model_versions` and `backend/ml/evaluation_report.json`.
