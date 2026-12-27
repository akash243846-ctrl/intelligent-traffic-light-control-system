@echo off
setlocal
echo ============================================================
echo SMARTFLOW AI - Windows Portable Setup Script
echo ============================================================
echo Prerequisites: Python 3.10+ and Node.js 18+ installed on PATH.
echo.

cd /d "%~dp0"

echo [1/4] Checking Python and creating isolated backend virtual environment...
python --version || goto :error
if not exist "backend\.venv\Scripts\python.exe" (
    python -m venv backend\.venv || goto :error
)

echo [2/4] Installing backend Python dependencies...
backend\.venv\Scripts\python.exe -m pip install --upgrade pip
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt || goto :error

echo [3/4] Checking YOLO Nano baseline weights...
if not exist "backend\ml\weights\yolo11n.pt" (
    backend\.venv\Scripts\python.exe -c "from ultralytics import YOLO; YOLO('backend/ml/weights/yolo11n.pt')" || goto :error
)

echo [4/4] Installing frontend npm dependencies and verifying build...
cd /d "%~dp0\frontend"
call npm install || goto :error
call npm run build || goto :error

echo.
echo ============================================================
echo Setup complete! Double-click start_smartflow.bat to launch.
echo Frontend: http://localhost:5173
echo Swagger : http://127.0.0.1:8000/docs
echo ============================================================
pause
exit /b 0

:error
echo.
echo Setup failed with exit code %ERRORLEVEL%.
echo Ensure Python (with pip) and Node.js/npm are installed and try again.
pause
exit /b %ERRORLEVEL%
