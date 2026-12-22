@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
set "NCR_REGION=up"
title UP-RERA Noida + Ghaziabad (2026 residential)
echo.
echo  Data: %NCR_DATA_ROOT%\up
echo  Pull-only:  Fetch-Noida-Ghaziabad.bat --pull-only
echo  Default: wave 1 registration HTML only (portal PDF host is dead).
echo  Try wave 2: Fetch-Noida-Ghaziabad.bat --wave=2  (after fixing hosts)
echo.
call npm install
if errorlevel 1 exit /b 1
if "%1"=="" (
  node scripts\run-ncr-pipeline.js --region=up --wave1-only %*
) else (
  node scripts\run-ncr-pipeline.js --region=up %*
)
pause