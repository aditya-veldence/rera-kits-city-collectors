@echo off
setlocal EnableExtensions
title MahaRERA Mumbai - listings, registration dates, certificates
cd /d "%~dp0"

set MAHA_REGION=mumbai

echo.
echo  MahaRERA - Mumbai City + Mumbai Suburban
echo  Phase 1 listings (skipped if already complete), Phase 2 CAPTCHA once, Phase 3 certificates.
echo  Rescan the portal from scratch: Fetch-Mumbai.bat --fresh-listings
echo.
pause

node scripts\run-maha-pipeline.js %*
set ERR=%ERRORLEVEL%
echo.
if %ERR% NEQ 0 (echo  Finished with errors. Check the messages above.) else (echo  Done.)
pause
exit /b %ERR%
