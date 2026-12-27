@echo off
title SMARTFLOW AI - 1-Tap Launcher
color 0B
echo ====================================================================
echo   SMARTFLOW AI - Intelligent Traffic Light Control System
echo   1-Tap Setup ^& Auto-Launch
echo ====================================================================
echo.

set "ROOT_DIR=%~dp0"
if "%ROOT_DIR:~-1%"=="\" set "ROOT_DIR=%ROOT_DIR:~0,-1%"

set "APP_DIR="
if exist "%ROOT_DIR%\SMARTFLOW_AI\backend\app\main.py" set "APP_DIR=%ROOT_DIR%\SMARTFLOW_AI"
if "%APP_DIR%"=="" if exist "%ROOT_DIR%\backend\app\main.py" set "APP_DIR=%ROOT_DIR%"
if "%APP_DIR%"=="" goto :need_extract

cd /d "%APP_DIR%"
set "VENV_PY=%APP_DIR%\backend\.venv\Scripts\python.exe"

if exist "%VENV_PY%" goto :check_venv_health
goto :first_time_setup

:check_venv_health
"%VENV_PY%" -c "import fastapi, uvicorn, ultralytics, cv2" >nul 2>&1
if %ERRORLEVEL%==0 goto :launch_server
echo Detected incomplete environment. Completing automatic setup...
goto :first_time_setup

:first_time_setup
echo [1/3] Checking Python 3.10+ installation...
set "SYS_PY="
python -c "import sys; assert sys.version_info >= (3, 10)" >nul 2>&1
if %ERRORLEVEL%==0 set "SYS_PY=python"
if not "%SYS_PY%"=="" goto :found_python
py -3 -c "import sys; assert sys.version_info >= (3, 10)" >nul 2>&1
if %ERRORLEVEL%==0 set "SYS_PY=py -3"
if not "%SYS_PY%"=="" goto :found_python
goto :no_python

:found_python
echo Using Python: %SYS_PY%
echo.
if not exist "%VENV_PY%" (
    echo [2/3] Creating isolated virtual environment ^(first launch only^)...
    %SYS_PY% -m venv "%APP_DIR%\backend\.venv"
    if errorlevel 1 goto :setup_error
) else (
    echo [2/3] Virtual environment ready.
)

echo [3/3] Installing AI ^& backend packages ^(first launch only^)...
"%VENV_PY%" -m pip install --upgrade pip >nul 2>&1
"%VENV_PY%" -m pip install -r "%APP_DIR%\backend\requirements.txt"
if errorlevel 1 goto :setup_error

if not exist "%APP_DIR%\backend\ml\weights\yolo11n.pt" (
    echo Downloading YOLO11n baseline weights...
    "%VENV_PY%" -c "from ultralytics import YOLO; YOLO(r'%APP_DIR%\backend\ml\weights\yolo11n.pt')"
)
goto :launch_server

:launch_server
echo Checking server status on http://127.0.0.1:8000 ...
"%VENV_PY%" -c "import urllib.request; r=urllib.request.urlopen('http://127.0.0.1:8000/api/v1/system/health/public', timeout=2); raise SystemExit(0 if r.status==200 else 1)" >nul 2>&1
if %ERRORLEVEL%==0 goto :already_running

if not exist "%APP_DIR%\frontend\dist\index.html" (
    echo Note: Pre-built UI missing in frontend\dist. Checking npm build...
    where npm >nul 2>&1
    if %ERRORLEVEL%==0 (
        pushd "%APP_DIR%\frontend"
        if not exist "node_modules" call npm install
        call npm run build
        popd
    )
)

echo Starting SMARTFLOW AI Server on http://127.0.0.1:8000 ...
pushd "%APP_DIR%\backend"
start "SMARTFLOW AI Server (Keep Open While Using)" cmd /k .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
popd

echo Waiting for SMARTFLOW AI to become ready...
set /a TRIES=0
:wait_loop
"%VENV_PY%" -c "import urllib.request; r=urllib.request.urlopen('http://127.0.0.1:8000/api/v1/system/health/public', timeout=1); raise SystemExit(0 if r.status==200 else 1)" >nul 2>&1
if %ERRORLEVEL%==0 goto :open_browser
set /a TRIES+=1
if %TRIES% GEQ 30 goto :open_browser
timeout /t 1 /nobreak >nul
goto :wait_loop

:already_running
echo SMARTFLOW AI is already running! Opening browser...

:open_browser
echo.
echo ====================================================================
echo   SMARTFLOW AI is LIVE!
echo   Dashboard URL : http://127.0.0.1:8000
echo   API Docs      : http://127.0.0.1:8000/docs
echo ====================================================================
echo.
start "" "http://127.0.0.1:8000"
timeout /t 2 /nobreak >nul
exit /b 0

:need_extract
color 0E
echo ====================================================================
echo   ZIP FILE KO PEHLE EXTRACT KAREIN ^(Extract Before Opening^)
echo ====================================================================
echo.
echo   Windows ZIP preview ke andar se direct .bat run nahi hota.
echo   Kripya ye 2 simple steps follow karein:
echo.
echo   1. SMARTFLOW_AI_Portable.zip par Right-Click -> "Extract All..." karein
echo   2. Extracted folder ke andar "OPEN_SMARTFLOW_AI.bat" par double-click karein
echo.
pause
exit /b 1

:no_python
color 0C
echo ====================================================================
echo   Python 3.10+ Required
echo ====================================================================
echo   Is laptop par Python 3.10+ install nahi mila.
echo   1. Download karein: https://www.python.org/downloads/
echo   2. Install karte waqt "Add Python to PATH" tick zaroor karein.
echo   3. Uske baad wapas OPEN_SMARTFLOW_AI.bat par double-click karein.
echo ====================================================================
pause
exit /b 1

:setup_error
color 0C
echo.
echo ====================================================================
echo   Setup Error ^(Exit Code %ERRORLEVEL%^)
echo ====================================================================
echo   First-time setup ke liye active internet connection aur Python 3.10+ chahiye.
echo   Check karke dobara OPEN_SMARTFLOW_AI.bat run karein.
echo ====================================================================
pause
exit /b %ERRORLEVEL%
