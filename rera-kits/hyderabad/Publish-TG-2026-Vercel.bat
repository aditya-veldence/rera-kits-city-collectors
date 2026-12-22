@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title Publish TG-RERA 2026 to Vercel (static list)
echo Step 1: refresh list from D: drive
node scripts\write-tg-2026-project-list.js
if errorlevel 1 exit /b 1
echo.
echo Step 2: copy to client-workspace public (deploy with apps\client-workspace on Vercel)
node scripts\publish-tg-2026-to-workspace.js
if errorlevel 1 exit /b 1
echo.
echo Done. After git push + Vercel deploy, open:
echo   https://YOUR-CLIENT-WORKSPACE-DOMAIN/clients/nivasa/tg-rera-2026/
echo.
echo For extracts/PDFs on Blob, run Upload-TG-2026-Blob.bat (needs BLOB_READ_WRITE_TOKEN).
pause