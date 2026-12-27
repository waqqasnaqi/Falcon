@echo off
rem Starts Falcon on Windows. Double-click it, and keep the window open while Falcon is in use.
title Falcon
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Falcon needs Node.js 22.16 or later. Install it from https://nodejs.org, then try again.
  pause
  exit /b 1
)
node --disable-warning=ExperimentalWarning apps\server\dist\main.js
echo.
echo Falcon has stopped.
pause
