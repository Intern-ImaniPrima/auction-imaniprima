# Self-checking test for backup-retention.ps1 (review finding P2). No backups are touched: it
# builds fake backup folders in a temporary directory and only asks which ones would be pruned.
$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path -Parent $PSScriptRoot) 'backup-retention.ps1')

$root = Join-Path ([System.IO.Path]::GetTempPath()) ('retention-test-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
function New-FakeBackup([string]$Name, [bool]$Verified, [string[]]$Extra = @(), [bool]$WithScope = $true) {
  $folder = Join-Path $root $Name
  New-Item -ItemType Directory -Path $folder | Out-Null
  $files = @(@{ name = 'postgres.dump' }) + @($Extra | ForEach-Object { @{ name = "postgres-$_.dump" } })
  $manifest = [ordered]@{ restoreVerified = $Verified; files = $files }
  if ($WithScope) { $manifest.scope = if ($Extra.Count) { 'main+' + (($Extra | Sort-Object) -join '+') } else { 'main' } }
  $manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $folder 'manifest.json') -Encoding UTF8
}

$failures = @()
try {
  # Older backup with the assessment database, then only main-database backups (the reported case).
  New-FakeBackup '20261101_020000' $true @('auction_imaniprima_assessment')
  New-FakeBackup '20261102_020000' $true
  New-FakeBackup '20261103_020000' $true
  New-FakeBackup '20261104_020000' $true
  New-FakeBackup '20261105_020000' $false            # unverified: never pruned, never counted
  New-FakeBackup '20261100_020000' $true @('legacy_db') $false   # old manifest without scope
  New-Item -ItemType Directory -Path (Join-Path $root 'notes') | Out-Null   # foreign folder

  $prune = @(Select-BackupsToPrune -Root $root -Keep 2 | ForEach-Object { $_.Name } | Sort-Object)
  if (($prune -join ',') -ne '20261102_020000') { $failures += "expected only 20261102_020000 pruned, got: $($prune -join ',')" }

  # A newer assessment backup lets the older assessment backup go once Keep is reached.
  New-FakeBackup '20261106_020000' $true @('auction_imaniprima_assessment')
  New-FakeBackup '20261107_020000' $true @('auction_imaniprima_assessment')
  $prune = @(Select-BackupsToPrune -Root $root -Keep 2 | ForEach-Object { $_.Name } | Sort-Object)
  if (($prune -join ',') -ne '20261101_020000,20261102_020000') { $failures += "expected 20261101_020000,20261102_020000, got: $($prune -join ',')" }

  $legacy = Get-BackupScope -Manifest (Get-Content -LiteralPath (Join-Path $root '20261100_020000\manifest.json') -Raw | ConvertFrom-Json)
  if ($legacy -ne 'main+legacy_db') { $failures += "legacy scope derived as '$legacy'" }
} finally {
  Remove-Item -LiteralPath $root -Recurse -Force
}

if ($failures.Count) { $failures | ForEach-Object { Write-Output "FAIL: $_" }; exit 1 }
Write-Output 'RETENTION_TEST=PASS (3 checks)'
