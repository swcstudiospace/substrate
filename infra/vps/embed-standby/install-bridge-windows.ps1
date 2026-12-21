# KanbanOS EmbedStandby bridge listener (Option A) - Windows install (XPS 15).
#
# Run in PowerShell:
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

if ($Port -lt 1 -or $Port -gt 65535) { throw "Port must be 1-65535, got $Port" }
foreach ($pathValue in @($StandbyPath, $TokenFile)) {
  # These paths are interpolated into a generated single-quoted wrapper;
  # newline/control chars would break out of the literal (doubling ''
  # covers ', and $/backtick are inert inside single quotes).
  if ($pathValue -match "[\r\n\x00-\x1f]") { throw "path contains control/newline characters: $pathValue" }
}

if (-not (Test-Path $StandbyPath)) { throw "standby.py not found at $StandbyPath (pass -StandbyPath)" }
if (-not (Test-Path $TokenFile)) {
  Write-Warning "token file missing at $TokenFile - create it or hellos will be refused"
}

# Cross-platform token env name (listener prefers LINK_TOKEN_FILE).
[Environment]::SetEnvironmentVariable("LINK_TOKEN_FILE", $TokenFile, "User")
$env:LINK_TOKEN_FILE = $TokenFile

$python = (Get-Command pythonw.exe -ErrorAction SilentlyContinue) ?? (Get-Command python.exe -ErrorAction Stop)
$workDir = Split-Path $StandbyPath
# Set LINK_TOKEN_FILE explicitly in the task wrapper: a User-level variable
# written mid-logon above is not reliably in the environment block Task
# Scheduler hands a task started in the same logon, so the bridge could
# start tokenless and refuse all hellos on first install until re-logon.
$wrapper = Join-Path $workDir "run-bridge.ps1"
if ($python.Source -match "[\r\n\x00-\x1f]") { throw "python path contains control/newline characters: $($python.Source)" }
# Single-quoted literals: doubling '' is the only escape needed ($ and
# backtick are inert there); Start-Process -ArgumentList array form
# quotes $standbyLiteral correctly when it contains spaces.
$tokenLiteral = $TokenFile -replace "'", "''"
$pythonLiteral = $python.Source -replace "'", "''"
$standbyLiteral = $StandbyPath -replace "'", "''"
$wrapperContent = @"
`$env:LINK_TOKEN_FILE = '$tokenLiteral'
`$p = Start-Process -FilePath '$pythonLiteral' -ArgumentList @('$standbyLiteral', '--host', '127.0.0.1', '--port', '$Port', '--bridge-only') -PassThru -Wait
exit `$p.ExitCode
"@
# Write UTF-8 without BOM: Set-Content -Encoding utf8 emits a BOM on
# Windows PowerShell 5.1, which can corrupt the wrapper's first token.
[System.IO.File]::WriteAllText($wrapper, $wrapperContent, (New-Object System.Text.UTF8Encoding $false))
$powershell = (Get-Command powershell.exe -ErrorAction Stop).Source
$action = New-ScheduledTaskAction -Execute $powershell `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$wrapper`"" -WorkingDirectory $workDir
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -StartWhenAvailable
Register-ScheduledTask -TaskName "KanbanOS-EmbedBridge" -Action $action -Trigger $trigger -Settings $settings `
  -Description "KanbanOS EmbedStandby bridge listener (Option A, loopback)" -Force | Out-Null
Start-ScheduledTask -TaskName "KanbanOS-EmbedBridge"
Start-Sleep -Seconds 2

# No inbound firewall rule: the listener binds loopback only (127.0.0.1) and
# is reached via `tailscale serve` proxying HTTPS to loopback. A tailnet-wide
# rule would be unused now and would expose a future non-loopback --host to
# every tailnet node.

if ($ConfigureServe) {
  $ts = (Get-Command tailscale.exe -ErrorAction SilentlyContinue) ?? (Get-Command tailscale -ErrorAction Stop)
  & $ts.Source serve --bg --https=443 --set-path=/bridge http://127.0.0.1:$Port
}

if (Test-Path $TokenFile) {
  # Strip ALL whitespace (like macOS `tr -d` and the listener), not just
  # the ends, so a wrapped/hand-edited token file cannot desync the Bearer.
  $token = (Get-Content $TokenFile -Raw) -replace '\s', ''
  try {
    $health = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/bridge/health" `
      -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 5
    Write-Host "health: $($health | ConvertTo-Json -Compress)"
  } catch { Write-Warning "health check failed: $_" }
}
Write-Host "Serve (optional): tailscale serve --bg --https=443 --set-path=/bridge http://127.0.0.1:$Port"
