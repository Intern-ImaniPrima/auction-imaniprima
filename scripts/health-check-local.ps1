[CmdletBinding()]
param(
  # Backends that must be ready; a failure here fails the run.
  [string[]]$RequiredUrls = @(),
  # Backends that may be stopped on purpose; reported, but they do not fail the run.
  [string[]]$OptionalUrls = @('http://127.0.0.1:3009'),
  [string]$BackupRoot = 'D:\Backups\auction_imaniprima',
  [ValidateRange(1, 720)]
  [int]$MaxBackupAgeHours = 26,
  [ValidateRange(1, 1000)]
  [int]$MinFreeGb = 5,
  [string]$LogPath = 'D:\Backups\auction_imaniprima\health-log.jsonl'
)

# Local health check for the development/assessment stack: PostgreSQL container health, backend
# readiness (database, storage, email outbox), age of the newest verified backup and free disk.
# One JSON line per run; exit code 1 when a required check fails, so Task Scheduler history shows it.

$ErrorActionPreference = 'Stop'
$checks = [ordered]@{}
$failed = $false
function Add-Check([string]$Name, [string]$Status, $Detail, [bool]$Required = $true) {
  $script:checks[$Name] = [ordered]@{ status = $Status; detail = $Detail }
  if ($Required -and $Status -ne 'OK') { $script:failed = $true }
}

try {
  $state = (& docker inspect --format '{{.State.Health.Status}}' auction_imaniprima_postgres 2>$null)
  Add-Check 'postgres' ($(if ($state -eq 'healthy') { 'OK' } else { 'FAIL' })) $state
} catch {
  Add-Check 'postgres' 'FAIL' $_.Exception.Message
}

function Test-Backend([string]$Url, [bool]$Required) {
  try {
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $response = Invoke-RestMethod -Uri "$Url/api/v1/health/ready" -TimeoutSec 10
    $watch.Stop()
    $bad = @($response.data.checks.PSObject.Properties | Where-Object { $_.Value.status -notin @('ok', 'disabled') } | ForEach-Object { $_.Name })
    $status = if ($response.data.status -eq 'ready' -and $bad.Count -eq 0) { 'OK' } else { 'FAIL' }
    Add-Check "backend $Url" $status ([ordered]@{ ms = $watch.ElapsedMilliseconds; notOk = $bad }) $Required
  } catch {
    Add-Check "backend $Url" ($(if ($Required) { 'FAIL' } else { 'DOWN' })) $_.Exception.Message $Required
  }
}
foreach ($url in $RequiredUrls) { Test-Backend $url $true }
foreach ($url in $OptionalUrls) { Test-Backend $url $false }

try {
  $newest = Get-ChildItem -LiteralPath $BackupRoot -Directory |
    Where-Object { $_.Name -match '^\d{8}_\d{6}$' -and (Test-Path -LiteralPath (Join-Path $_.FullName 'manifest.json')) } |
    Where-Object { (Get-Content -LiteralPath (Join-Path $_.FullName 'manifest.json') -Raw | ConvertFrom-Json).restoreVerified -eq $true } |
    Sort-Object Name -Descending | Select-Object -First 1
  if (-not $newest) { Add-Check 'backup' 'FAIL' 'no verified backup' }
  else {
    $age = ((Get-Date) - [datetime]::ParseExact($newest.Name, 'yyyyMMdd_HHmmss', $null)).TotalHours
    Add-Check 'backup' ($(if ($age -le $MaxBackupAgeHours) { 'OK' } else { 'FAIL' })) ([ordered]@{ newest = $newest.Name; ageHours = [math]::Round($age, 1) })
  }
  $drive = (Get-Item -LiteralPath $BackupRoot).PSDrive
  $freeGb = [math]::Round($drive.Free / 1GB, 1)
  Add-Check 'disk' ($(if ($freeGb -ge $MinFreeGb) { 'OK' } else { 'FAIL' })) ([ordered]@{ drive = $drive.Name; freeGb = $freeGb })
} catch {
  Add-Check 'backup' 'FAIL' $_.Exception.Message
}

$entry = [ordered]@{ checkedAt = (Get-Date).ToString('o'); status = $(if ($failed) { 'FAIL' } else { 'OK' }); checks = $checks }
New-Item -ItemType Directory -Path (Split-Path -Parent $LogPath) -Force | Out-Null
($entry | ConvertTo-Json -Compress -Depth 6) | Add-Content -LiteralPath $LogPath -Encoding UTF8
Write-Output "HEALTH_STATUS=$($entry.status)"
if ($failed) { exit 1 }
