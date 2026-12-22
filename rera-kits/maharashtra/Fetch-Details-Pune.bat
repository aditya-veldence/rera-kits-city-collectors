@echo off
cd /d "%~dp0"
set MAHA_REGION=pune
set MAHA_FETCH_DOC_DELAY_MS=60
echo MahaRERA Pune full capture - approved-2026 scope only.
echo Wave 1: maharerait APIs + page snapshot under pune\projects-2026\*\extract\
echo Wave 2: PDFs into brochure, floor-plans, maps, certificates, legal, escrow, financial, litigation, nocs, promoter, other
echo Progress: pune\lists\maha-details-fetch-progress.json
echo.
echo You will solve CAPTCHA once per wave.
node scripts\fetch-maha-details.js --scope=approved-2026 %*
pause
