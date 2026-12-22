@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title TG-RERA 2026 — daily sync (fetch + Blob)
if not exist "%TG_DATA_ROOT%\lists\logs" mkdir "%TG_DATA_ROOT%\lists\logs"
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd"') do set "TODAY=%%i"
set "LOG=%TG_DATA_ROOT%\lists\logs\daily-sync-%TODAY%.log"
set "TG_SYNC_LOG_FILE=%LOG%"
echo Log: %LOG%
echo.
call npm install >nul 2>&1
rem Default: incremental Blob with PDFs + email report. Pass extra args e.g. --skip-fetch --with-pull
node scripts\daily-tg-2026-sync.js --incremental --pdfs %* >> "%LOG%" 2>&1
set ERR=%ERRORLEVEL%
echo Exit %ERR% at %date% %time%>> "%LOG%"
if %ERR% neq 0 (
  echo FAILED — see %LOG%
  exit /b %ERR%
)
echo OK — see %LOG%