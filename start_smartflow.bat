@echo off
cd /d "%~dp0"
echo Launching SMARTFLOW AI Control System...
start "SMARTFLOW AI Backend (FastAPI)" cmd /k "%~dp0start_backend.bat"
timeout /t 4 /nobreak >nul
start "SMARTFLOW AI Frontend (Vite)" cmd /k "%~dp0start_frontend.bat"
timeout /t 3 /nobreak >nul
start "" "http://localhost:5173"
echo.
echo Backend Swagger API: http://127.0.0.1:8000/docs
echo Frontend Dashboard : http://localhost:5173
