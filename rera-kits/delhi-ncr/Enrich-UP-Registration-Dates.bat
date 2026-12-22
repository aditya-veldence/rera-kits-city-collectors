@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title UP-RERA Phase D — registration dates (no-suffix RERA numbers)
echo.
echo  Opens Form C certificate per project (~1415 rows, resumable).
echo  Pilot: Enrich-UP-Registration-Dates.bat --pilot=50
echo  Data: %NCR_DATA_ROOT%\up\lists\up-registration-enrich.json
echo.
call npm install
if errorlevel 1 exit /b 1
node scripts\enrich-up-registration-dates.js %*
if not errorlevel 1 node scripts\build-approved-2026.js --region=up
if not errorlevel 1 node scripts\build-approved-2026.js --region=up --profile=all-2026
pause