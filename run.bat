@echo off
setlocal
cd /d "%~dp0"

echo ==================================================
echo   Intelligent Modernization Platform - Launcher
echo ==================================================

if not exist ".venv\Scripts\uvicorn.exe" (
    echo [ERROR] Python virtual environment not found at .venv\Scripts\uvicorn.exe
    echo Run: python -m venv .venv ^&^& .venv\Scripts\pip install -r requirements.txt
    pause
    exit /b 1
)

if not exist "frontend\node_modules" (
    echo [INFO] Installing frontend dependencies...
    pushd frontend
    call npm install
    popd
)

echo [1/2] Starting FastAPI Backend on http://localhost:8000 ...
start "IMP Backend (FastAPI)" cmd /k "cd /d "%~dp0" && .venv\Scripts\uvicorn.exe backend.main:app --reload --port 8000"

timeout /t 2 /nobreak >nul

echo [2/2] Starting Next.js Frontend on http://localhost:3000 ...
start "IMP Frontend (Next.js)" cmd /k "cd /d "%~dp0frontend" && npm run dev"

echo.
echo Both services are starting in separate windows:
echo   Frontend : http://localhost:3000
echo   Backend  : http://localhost:8000/docs
echo.
endlocal
