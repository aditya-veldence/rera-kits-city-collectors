@echo off
setlocal EnableExtensions
title MahaRERA Pune - listings, registration dates, certificates
cd /d "%~dp0"

set MAHA_REGION=pune

echo.
echo  MahaRERA - Pune district (data lives under pune\)
echo  Phase 1 listings (skipped if already complete), Phase 2 CAPTCHA once, Phase 3 certificates.
echo  Rescan the portal from scratch: Fetch-Pune.bat --fresh-listings
echo.
pause

node scripts\run-maha-pipeline.js %*
set ERR=%ERRORLEVEL%
echo.
if %ERR% NEQ 0 (echo  Finished with errors. Check the messages above.) else (echo  Done.)
pause
exit /b %ERR%
