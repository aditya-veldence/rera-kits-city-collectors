@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title TG-RERA 2026 - Vercel Blob upload
echo Uploads manifests + extract/ per project (~130 MB without PDFs).
echo Add --pdfs for PDFs. Use --incremental to skip unchanged files (daily sync).
echo Token: apps\client-workspace\.env.local - BLOB_READ_WRITE_TOKEN
echo.
cd /d "%~dp0"
call npm install @vercel/blob >nul 2>&1
node scripts\upload-tg-2026-blob.js %*
pause