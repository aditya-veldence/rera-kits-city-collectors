@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title TG-RERA Hyderabad - START HERE
color 0A
echo.
echo  ============================================
echo   TG-RERA Hyderabad - save to D: drive
echo   %TG_DATA_ROOT%
echo  ============================================
echo.
echo  1) Chrome will open on the RERA search page
echo  2) If CAPTCHA is wrong, type the correct code and click Search
echo  3) Leave this window open until you see "wrote ... tg-listings.json"
echo.
pause
call npm install
if errorlevel 1 exit /b 1
node scripts\run-tg-pipeline.js %*
echo.
echo  Done. Open: %TG_DATA_ROOT%\lists\
pause