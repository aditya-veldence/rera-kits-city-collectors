# Registers Windows Task Scheduler job: daily TG sync + email, run ASAP if PC was off.
param(
  [string]$Time = "02:00",
  [string]$TaskName = "TG-RERA-2026-Daily-Sync"
)

$KitRoot = Split-Path -Parent $PSScriptRoot
$Bat = Join-Path $KitRoot "Daily-TG-2026-Sync.bat"
if (-not (Test-Path $Bat)) {
  Write-Error "Missing $Bat"
  exit 1
}

$Action = New-ScheduledTaskAction -Execute $Bat -WorkingDirectory $KitRoot
$Trigger = New-ScheduledTaskTrigger -Daily -At $Time
$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 8) `
  -MultipleInstances IgnoreNew

$Principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $Action -Trigger $Trigger -Settings $Settings -Principal $Principal -Force | Out-Null

Write-Host "Registered '$TaskName' daily at $Time"
Write-Host "  Run: $Bat"
Write-Host "  StartWhenAvailable: if laptop was off, runs soon after login/boot."
Write-Host "  Set TG_SYNC_EMAIL_TO + SMTP_* in apps\client-workspace\.env.local before first run."