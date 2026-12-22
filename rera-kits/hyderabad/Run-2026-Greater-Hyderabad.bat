@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title Greater Hyderabad 2026 — listings, scope, details
echo Data: %TG_DATA_ROOT%
echo.
echo  Full pipeline: listings pull if under 1500 rows, enrich 2026, fetch PDFs
echo  Listings only:  Run-2026-Greater-Hyderabad.bat --skip-enrich --skip-details
echo  After pull:      Run-2026-Greater-Hyderabad.bat --skip-pull
echo.
call npm install >nul 2>&1
set TG_FETCH_PROGRESS=tg-details-fetch-progress-2026.json
set PROJECT_CONCURRENCY=1
node scripts\run-greater-hyderabad-2026.js %*
pause