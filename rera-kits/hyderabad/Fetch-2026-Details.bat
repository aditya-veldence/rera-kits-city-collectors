@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title TG-RERA 2026 projects — details + PDFs
echo Scope: lists\approved-2026.json (Approved Date in 2026 only)
echo Output: %TG_DATA_ROOT%\projects-2026\<MM-month>\<YYYY-MM-DD>\<id>-<slug>\
echo.
call npm install >nul 2>&1
set TG_FETCH_PROGRESS=tg-details-fetch-progress-2026.json
set PROJECT_CONCURRENCY=1
node scripts\rebuild-approved-from-enrich.js
node scripts\fetch-tg-details.js --wave=1
if errorlevel 1 exit /b 1
node scripts\fetch-tg-details.js --wave=2
node scripts\organize-projects-2026-folders.js
node scripts\build-projects-2026-index.js
node scripts\write-tg-2026-project-list.js
echo.
echo Done. See projects-2026\README.md
pause