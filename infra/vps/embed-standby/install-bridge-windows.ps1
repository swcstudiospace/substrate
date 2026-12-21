# KanbanOS EmbedStandby bridge listener (Option A) - Windows install (XPS 15).
#
# Run in PowerShell (admin for the firewall rule):
#   powershell -ExecutionPolicy Bypass -File .\install-bridge-windows.ps1 [-ConfigureServe]
# Token: create %USERPROFILE%\.kanbanos\bridge-token first (43-char pairing
# token; the listener strips whitespace). Muse's bridge dials this listener
# over the tailnet; nothing dials out.
param(
  [string]$StandbyPath = "$env:USERPROFILE\embed-remote\standby.py",
  [int]$Port = 3458,
  [string]$TokenFile = "$env:USERPROFILE\.kanbanos\bridge-token",
  [switch]$ConfigureServe
)
$ErrorActionPreference = "Stop"

if (-not (Test-Path $StandbyPath)) { throw "standby.py not found at $StandbyPath (pass -StandbyPath)" }
if (-not (Test-Path $TokenFile)) {
  Write-Warning "token file missing at $TokenFile - create it or hellos will be refused"
}

# Cross-platform token env name (listener prefers LINK_TOKEN_FILE).
[Environment]::SetEnvironmentVariable("LINK_TOKEN_FILE", $TokenFile, "User")
$env:LINK_TOKEN_FILE = $TokenFile

$python = (Get-Command pythonw.exe -ErrorAction SilentlyContinue) ?? (Get-Command python.exe -ErrorAction Stop)
$workDir = Split-Path $StandbyPath
$action = New-ScheduledTaskAction -Execute $python.Source `
  -Argument "`"$StandbyPath`" --host 127.0.0.1 --port $Port --bridge-only" -WorkingDirectory $workDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
Register-ScheduledTask -TaskName "KanbanOS-EmbedBridge" -Action $action -Trigger $trigger -Settings $settings `
  -Description "KanbanOS EmbedStandby bridge listener (Option A, loopback)" -Force | Out-Null
Start-ScheduledTask -TaskName "KanbanOS-EmbedBridge"
Start-Sleep -Seconds 2

try {
  New-NetFirewallRule -DisplayName "KanbanOS EmbedBridge (tailnet)" -Direction Inbound -Action Allow `
    -Protocol TCP -LocalPort $Port -RemoteAddress "100.64.0.0/10" -Profile Any | Out-Null
} catch {
  Write-Warning "firewall rule needs an admin shell: New-NetFirewallRule TCP $Port from 100.64.0.0/10"
}

if ($ConfigureServe) {
  $ts = (Get-Command tailscale.exe -ErrorAction SilentlyContinue) ?? (Get-Command tailscale -ErrorAction Stop)
  & $ts.Source serve --bg --https=443 --set-path=/bridge http://127.0.0.1:$Port
}

if (Test-Path $TokenFile) {
  $token = (Get-Content $TokenFile -Raw).Trim()
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/bridge/health" `
      -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 5
    Write-Host "health: $($health | ConvertTo-Json -Compress)"
  } catch { Write-Warning "health check failed: $_" }
}
Write-Host "Serve (optional): tailscale serve --bg --https=443 --set-path=/bridge http://127.0.0.1:$Port"
