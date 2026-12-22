@echo off
setlocal
cd /d "%~dp0"
echo Wave 1 — details only, 90s timeout
set WAVE=1
node scripts\fetch-details.js
pause
