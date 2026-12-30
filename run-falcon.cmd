@echo off
rem Starts Falcon on the data in the data folder. Keep this window open while Falcon is in use, and close it to stop.
title Falcon
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falcon needs Node.js 22.16 or later. Install it from https://nodejs.org, then try again.
  pause
  exit /b 1
)
if not exist apps\server\dist\main.js (
  echo Falcon has not been built yet. Run "npm run build" first.
  pause
  exit /b 1
)
set DATA_DIR=%~dp0data
set INSECURE_COOKIES=true
set PORT=4000
echo Falcon is starting at http://127.0.0.1:%PORT%
start "" http://127.0.0.1:%PORT%
node --disable-warning=ExperimentalWarning apps\server\dist\main.js
echo.
echo Falcon has stopped.
pause
