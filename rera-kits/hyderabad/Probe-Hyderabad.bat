@echo off
cd /d "%~dp0"
call "%~dp0scripts\set-data-env.bat"
title TG-RERA Hyderabad probe - 1 search page
echo.
echo  Data folder: %TG_DATA_ROOT%
echo  TG-RERA Hyderabad probe (1 page, Residential)
echo  Chrome opens; CAPTCHA is pre-filled like MahaRERA when Tesseract is installed.
echo  Correct the captcha in the browser if needed, then Search runs automatically.
echo.
call npm install
if errorlevel 1 exit /b 1
node scripts\probe-tg-search.js
pause