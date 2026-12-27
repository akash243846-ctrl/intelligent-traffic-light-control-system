# Maintenance & Troubleshooting Guide

## 1. Operational Logs
Rotating application logs are written to `backend/logs/smartflow.log` (5 MB max, 3 backups).

## 2. Database Backup & Reset
- Active SQLite file: `backend/smartflow.db` (WAL mode).
- Back up safely while stopped by copying `backend/smartflow.db`.
- To reset demo state cleanly, stop the backend, delete `backend/smartflow.db`, and restart—`seed_database()` recreates initial users, 3 corridor junctions, settings, and model registry automatically.

## 3. Common Webcam & Runtime Issues
- **Permission Denied (`NotAllowedError`):** Allow camera access in browser site settings for `http://localhost:5173`, then click Refresh & Start Webcam.
- **No Camera Detected (`NotFoundError`):** Verify Windows Privacy -> Camera permissions allow desktop/browser apps, or use the **Uploaded Traffic Video AI** tool on the Live Webcam page.
- **Camera Busy (`NotReadableError`):** Close other apps holding the webcam (Zoom, Teams, Windows Camera) and retry.
- **Low-Light / Blur Warning:** Enable **CLAHE Weather/Low-Light Enhancement** and adjust the **Low-Light Gamma Boost** slider on the Live Webcam page.
- **Model Versioning:** Use the **Model & Training** page to inspect validation metrics and switch active `.pt` weights without restarting the server.
