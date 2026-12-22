@echo off
rem All TG-RERA downloads and lists — default D: (override TG_DATA_ROOT before call)
if not defined TG_DATA_ROOT set "TG_DATA_ROOT=D:\rera-data\hyderabad"
if not defined TG_TMP_DIR set "TG_TMP_DIR=D:\rera-data\tmp"
if not exist "%TG_DATA_ROOT%\lists" mkdir "%TG_DATA_ROOT%\lists"
if not exist "%TG_DATA_ROOT%\projects-2026" mkdir "%TG_DATA_ROOT%\projects-2026"
if not exist "%TG_TMP_DIR%" mkdir "%TG_TMP_DIR%"
set "TEMP=%TG_TMP_DIR%"
set "TMP=%TG_TMP_DIR%"
if not defined TG_CAPTCHA_RETRIES set "TG_CAPTCHA_RETRIES=12"