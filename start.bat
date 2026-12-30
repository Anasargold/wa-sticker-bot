@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org
  pause
  exit /b 1
)
where ffmpeg >nul 2>nul
if errorlevel 1 (
  echo ffmpeg is not installed. Download it from https://www.gyan.dev/ffmpeg/builds/
  echo Unzip it and add its bin folder to PATH.
  pause
  exit /b 1
)
if not exist node_modules (
  echo Installing packages for the first time...
  call npm install --omit=dev
)
node src/index.js
pause
