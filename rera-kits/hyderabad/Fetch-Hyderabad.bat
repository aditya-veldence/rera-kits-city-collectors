@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title TG-RERA Hyderabad listings + 2026 scope
echo.
echo  Data folder: %TG_DATA_ROOT%
echo  TG-RERA - Greater Hyderabad (Hyd + RR + Medchal, Res+Mixed+TGHB)
echo  Rescan from scratch: Fetch-Hyderabad.bat --fresh
echo  Keep 513 and add jobs:  node scripts\pull-tg-rera-listings.js --list-jobs
echo  Listings only:      Fetch-Hyderabad.bat --pull-only
echo.
call npm install
if errorlevel 1 exit /b 1
node scripts\run-tg-pipeline.js %*
pause