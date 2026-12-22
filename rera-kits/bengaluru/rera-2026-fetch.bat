@echo off
setlocal
cd /d "%~dp0"

echo Building 2026 scope from upcoming.json + phase list...
node scripts\build-rera-2026-scope.js
if errorlevel 1 exit /b 1

set RERA_PROJECTS_DIR=projects-2026
set RERA_FETCH_PROGRESS=lists\rera-2026-fetch-progress.json
set RERA_TARGET_LIST=lists\rera-2026-targets.json
set RERA_TARGET_BUCKET=
set GRADE=

echo.
echo Wave 1 — full projectDetails HTML + details.json
set WAVE=1
node scripts\fetch-details.js
if errorlevel 1 exit /b 1

echo.
echo Wave 2 — all RERA PDFs
set WAVE=2
node scripts\fetch-details.js
exit /b %ERRORLEVEL%