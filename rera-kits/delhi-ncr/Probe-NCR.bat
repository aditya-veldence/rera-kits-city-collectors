@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title NCR RERA probe
echo Data root: %NCR_DATA_ROOT%
call npm install
if errorlevel 1 exit /b 1
node scripts\probe-up.js
node scripts\probe-haryana.js
node scripts\probe-delhi.js
pause