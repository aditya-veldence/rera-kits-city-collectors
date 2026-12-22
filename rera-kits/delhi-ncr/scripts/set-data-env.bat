@echo off
rem NCR listings + projects default to D: (override NCR_DATA_ROOT before call)
if not defined NCR_DATA_ROOT set "NCR_DATA_ROOT=D:\rera-data\delhi-ncr"
if not defined NCR_TMP_DIR set "NCR_TMP_DIR=D:\rera-data\tmp"
if not exist "%NCR_DATA_ROOT%\up\lists" mkdir "%NCR_DATA_ROOT%\up\lists"
if not exist "%NCR_DATA_ROOT%\up\projects-2026" mkdir "%NCR_DATA_ROOT%\up\projects-2026"
if not exist "%NCR_DATA_ROOT%\haryana\lists" mkdir "%NCR_DATA_ROOT%\haryana\lists"
if not exist "%NCR_DATA_ROOT%\haryana\projects-2026" mkdir "%NCR_DATA_ROOT%\haryana\projects-2026"
if not exist "%NCR_DATA_ROOT%\delhi\lists" mkdir "%NCR_DATA_ROOT%\delhi\lists"
if not exist "%NCR_DATA_ROOT%\delhi\projects-2026" mkdir "%NCR_DATA_ROOT%\delhi\projects-2026"
if not exist "%NCR_TMP_DIR%" mkdir "%NCR_TMP_DIR%"
set "TEMP=%NCR_TMP_DIR%"
set "TMP=%NCR_TMP_DIR%"