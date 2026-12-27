@echo off
cd /d "%~dp0\backend"
if not exist ".venv\Scripts\python.exe" (
    echo Backend .venv missing. Run setup_windows.bat first.
    pause
    exit /b 1
)
echo Starting SMARTFLOW AI FastAPI Backend on http://127.0.0.1:8000 (Swagger at /docs)...
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
