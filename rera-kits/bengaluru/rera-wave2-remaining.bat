@echo off

setlocal

cd /d "%~dp0"

echo Wave 2 — remaining phase-list projects (all grades, docs download)

set WAVE=2

set GRADE=

node scripts\fetch-details.js

pause


