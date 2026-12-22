@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
set "NCR_REGION=haryana"
title HARERA Gurugram (2026 residential)
echo.
echo  Data: %NCR_DATA_ROOT%\haryana
echo  Pilot wave1: Fetch-Gurugram.bat --pilot=3
echo  Listings only: --pull-only
echo.
call npm install
if errorlevel 1 exit /b 1
node scripts\run-ncr-pipeline.js --region=haryana %*
pause