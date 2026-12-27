# Test Plan, Scenarios Matrix & Measured Results

All tests were executed locally on Windows (`Python 3.13.14`, `PyTorch 2.14.0+cpu`, `Ultralytics 8.4.161`, `Vite 6.4.6`) after the final code edit.

## 1. Automated Pytest Suite Summary
Command:
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v
```
**Observed Outcome:** `10 passed in 7.95s` (0 failed, 0 skipped).

| Scenario | Test Case | Expected Result | Observed Result | Status |
|---|---|---|---|---|
| Authentication & Security | `test_auth_required_and_jwt_flow` | Unauthenticated requests return `401`; bad password rejected; valid JWT accesses `/api/v1/junctions` and `/openapi.json`. | `401` enforced on protected routes; JWT issued (`200`); OpenAPI paths verified. | **PASS** |
| Input Validation | `test_input_validation_guards` | Invalid direction returns `422`; malformed base64 image returns `400`. | `422` and `400` returned cleanly without unhandled crashes. | **PASS** |
| Low/Med/High/Critical Density | `test_density_thresholds_and_pcu_calculation` | PCU and demand score increase monotonically across presets; congestion levels match thresholds. | `Low`, `Medium`/`High`, `Critical` thresholds validated cleanly. | **PASS** |
| Adaptive Signal & Interlocks | `test_signal_safety_interlocks_adaptive_and_fallback` | Heavier axis gets longer green; `AMBER` & `ALL_RED` transitions run; N/S and E/W never green simultaneously. | 120-second cycle verified 0 conflicting green phases. | **PASS** |
| Camera Disconnect / Recovery | `test_end_to_end_scenarios_matrix` | Camera disconnect transitions mode to `fixed_fallback`; reconnect restores `adaptive`. | Mode switched to `fixed_fallback` (`25s` green) and recovered to `adaptive`. | **PASS** |
| Low-Light & Blur Quality | `test_preprocessing_low_light_blur_and_frozen_detection` | Dark/uniform frame triggers `low_light_detected` and `blurry_or_rain_haze_detected`; CLAHE applied. | Warnings emitted accurately; generic COCO did not fake Indian classes. | **PASS** |
| Frozen Feed Watchdog | `test_preprocessing_low_light_blur_and_frozen_detection` | Repeating identical frame >=8 times flags `is_frozen=True`. | `is_frozen=True` triggered on 9th identical frame. | **PASS** |
| Real Traffic Detection | `test_real_yolo_detection_on_traffic_photo_if_available` | YOLO11n predicts real bounding boxes on held-out traffic photos (`car`, `person`, etc.). | Real bounding boxes, classes, and confidence scores verified. | **PASS** |
| ROI & Counting Line + Video Upload | `test_roi_filtering_and_counting_line_logic`, `test_uploaded_video_endpoint_runs_yolo_and_cleans_temp_file` | ROI point test excludes out-of-ROI centers; uploaded `.mp4` runs YOLO & deletes temp file. | ROI filtered cleanly; `.mp4` analyzed and temporary file removed. | **PASS** |
| Emergency, Pedestrian, Multi-Junction, Offline | `test_end_to_end_scenarios_matrix` | Emergency forces green on target lane; pedestrian sets `WALK` & `CLEARANCE`; 3 junctions coordinate; offline health passes; CSV downloads. | All end-to-end API steps passed (`200 OK`). | **PASS** |

---

## 2. Real Model Evaluation Metrics (`evaluate_yolo.py`)

Evaluated on the COCO128 traffic-filtered subset (`14 val`, `11 held-out test` images, CPU execution on AMD Ryzen 7 7445HS):

| Model Tag | Dataset | Precision | Recall | mAP50 | mAP50-95 | Avg Latency | Avg FPS | Counting Error |
|---|---|---|---|---|---|---|---|---|
| `yolo11n-coco-v1` **(Active)** | COCO-80 (Traffic Filter Eval, `imgsz=416`) | `0.9576` | `0.8087` | `0.8996` | `0.7291` | `45.91 ms` | `21.78` | `55.1%` |
| `yolo11n-traffic-ft-v1` | COCO128 Traffic Subset + Weather Aug (`7 epochs`, `imgsz=320`) | `0.0035` | `0.2292` | `0.0617` | `0.0436` | `37.12 ms` | `26.94` | `100.0%` |

**Engineering Observation:** Replacing `yolo11n.pt`'s 80-class head with a freshly initialized 6-class head and training only 7 epochs on 70 small images is insufficient for multi-class head convergence (`val` had only 1 car and 1 motorcycle image). Therefore, `yolo11n-coco-v1` (`mAP50 = 0.8996`) remains the active runtime weights while `yolo11n-traffic-ft-v1` demonstrates the reproducible training/evaluation pipeline until full IDD (`2000+` images) training is run.

---

## 3. Fixed-Time vs Adaptive Signal Delay Benchmark

Measured via `compute_fixed_vs_adaptive_comparison()` using Webster uniform + overflow queueing delay from live demand scores:

| Traffic Scenario | Fixed Green (NS/EW) | Adaptive Green (NS/EW) | Fixed Avg Delay | Adaptive Avg Delay | Delay Reduction |
|---|---|---|---|---|---|
| Low Balanced (`15` vs `15`) | `30s / 30s` | `31s / 31s` | `13.10s` | `13.37s` | `-2.1%` (balanced) |
| Medium Asymmetric (`52` vs `18`) | `30s / 30s` | `40s / 22s` | `16.79s` | `13.25s` | **`21.1%`** |
| High Peak Asymmetric (`82` vs `20`) | `30s / 30s` | `43s / 19s` | `33.14s` | `14.72s` | **`55.6%`** |
| Critical Corridor (`95` vs `25`) | `30s / 30s` | `42s / 20s` | `34.25s` | `18.52s` | **`45.9%`** |
