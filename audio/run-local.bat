@echo off
REM Run the whole thing on this machine, with auto stamping, no hosting needed.
REM
REM   run-local.bat              http://localhost:8080, no login
REM   run-local.bat --port 9000
REM
REM First run builds a virtualenv and downloads the models, which takes a while
REM and a few GB. After that it starts in seconds and never touches the network.
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo.
  echo python is not installed or not on PATH.
  echo   winget install Python.Python.3.12
  exit /b 1
)

where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo.
  echo ffmpeg is not on PATH - the aligner cannot read audio without it.
  echo   winget install Gyan.FFmpeg
  exit /b 1
)

if not exist .venv (
  echo.
  echo Creating .venv ^(one time^)...
  python -m venv .venv
)
call .venv\Scripts\activate.bat

if not exist .venv\.requirements-done (
  echo.
  echo Installing the alignment stack ^(several GB the first time^)...
  python -m pip install --upgrade pip >nul
  python -m pip install -r requirements.txt || exit /b 1
  echo done > .venv\.requirements-done
)

REM the Chromium that draws videos on this machine (see stamper_render.py)
if not exist .venv\.chromium-done (
  python -c "import playwright" 2>nul || python -m pip install playwright
  echo.
  echo Fetching the Chromium that draws the videos ^(one time^)...
  python -m playwright install chromium && echo done > .venv\.chromium-done
)

echo.
echo Starting. Open the address below in Chrome.
echo   Stamping, SRT and video export need no server at all - you can also
echo   just double-click stamper.html. This is here for Auto stamp, and to
echo   make the videos with x264 here, the same from any device.
echo.
python stamper_server.py --no-auth --local-admin %*
