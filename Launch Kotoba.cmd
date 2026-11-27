@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.12 or newer first. See README.md.
  pause
  exit /b 1
)
if not exist node_modules (
  echo First-time setup is required: run npm.cmd ci in this folder.
  pause
  exit /b 1
)
call npm.cmd run build
if errorlevel 1 (
  echo Build failed. See the error above.
  pause
  exit /b 1
)
node scripts\serve.mjs --open
if errorlevel 1 pause
