@echo off
setlocal
cd /d "%~dp0"
echo Pulling Bengaluru Urban + Rural from K-RERA viewAllProjects...
node scripts\pull-k-rera-upcoming.js
exit /b %ERRORLEVEL%
