@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title TG-RERA Hyderabad residential — full details + PDFs
echo Data: %TG_DATA_ROOT%
echo Targets: %TG_DATA_ROOT%\lists\approved-2026.json (2026 only — run enrich first)
echo.
if "%1"=="--pilot" (
  echo Pilot mode — 5 projects only
  set WAVE=1
  node scripts\fetch-tg-details.js --pilot=5 --wave=1
  set WAVE=2
  node scripts\fetch-tg-details.js --pilot=5 --wave=2
  goto :eof
)
echo Wave 1 — PrintPreview HTML + details.json
set WAVE=1
node scripts\fetch-tg-details.js
if errorlevel 1 exit /b 1
echo.
echo Wave 2 — all uploaded PDFs
set WAVE=2
node scripts\fetch-tg-details.js
exit /b %ERRORLEVEL%