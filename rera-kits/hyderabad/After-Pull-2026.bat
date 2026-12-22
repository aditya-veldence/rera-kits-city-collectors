@echo off
cd /d "%~dp0"
call scripts\set-data-env.bat
title After listing pull — enrich 2026 + download details
echo Run this AFTER the Greater Hyderabad listing pull finishes.
echo.
set TG_FETCH_PROGRESS=tg-details-fetch-progress-2026.json
set PROJECT_CONCURRENCY=1
node scripts\after-pull-enrich-and-fetch-2026.js
pause