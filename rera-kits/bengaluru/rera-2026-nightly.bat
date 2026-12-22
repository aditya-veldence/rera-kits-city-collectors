@echo off
setlocal
cd /d "%~dp0"

rem Requires Chrome, Playwright, and RERA_DOCS_READ_WRITE_TOKEN in apps\client-workspace\.env.local
rem Logs append to lists\rera-2026-nightly-runs.jsonl

node scripts\run-rera-2026-nightly.js
exit /b %ERRORLEVEL%
