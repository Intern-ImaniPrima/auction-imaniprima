[CmdletBinding()]
param(
  [string]$DestinationRoot = 'D:\Backups\auction_imaniprima',
  [ValidateRange(1, 90)]
  [int]$Keep = 7,
  # Extra databases in the same development PostgreSQL container, dumped next to the main backup.
  [string[]]$ExtraDatabases = @()
)

# Scheduled wrapper around backup-local.ps1 and verify-local-backup.ps1: one verified backup per
# run, optional extra database dumps listed in the same manifest, and retention of the newest
# $Keep verified backup folders. Only folders this tooling created (timestamp name + manifest)
# are ever pruned. Every run appends one JSON line to backup-log.jsonl.

$ErrorActionPreference = 'Stop'
$scripts = $PSScriptRoot
$root = [System.IO.Path]::GetFullPath($DestinationRoot)
New-Item -ItemType Directory -Path $root -Force | Out-Null
$logPath = Join-Path $root 'backup-log.jsonl'
$entry = [ordered]@{ startedAt = (Get-Date).ToString('o'); status = 'FAIL'; backupPath = $null; extraDatabases = @(); pruned = @() }

try {
  $output = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $scripts 'backup-local.ps1') -DestinationRoot $root 2>&1
  if ($LASTEXITCODE -ne 0) { throw "backup-local.ps1 gagal: $($output | Select-Object -Last 3)" }
  $backupPath = (($output | Where-Object { "$_" -like 'BACKUP_PATH=*' }) -replace 'BACKUP_PATH=', '').Trim()
  if (-not $backupPath -or -not (Test-Path -LiteralPath (Join-Path $backupPath 'manifest.json'))) { throw 'Lokasi backup tidak ditemukan.' }
  $entry.backupPath = $backupPath

  $manifestPath = Join-Path $backupPath 'manifest.json'
  $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
  foreach ($database in $ExtraDatabases) {
    if ($database -notmatch '^[a-z0-9_]{1,63}$') { throw "Nama database tidak valid: $database" }
    $file = "postgres-$database.dump"
    & docker exec auction_imaniprima_postgres sh -c "pg_dump -U `"`$POSTGRES_USER`" -d $database -Fc -f /tmp/$file"
    if ($LASTEXITCODE -ne 0) { throw "pg_dump $database gagal." }
    & docker exec auction_imaniprima_postgres pg_restore --list "/tmp/$file" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Dump $database tidak dapat dibaca." }
    & docker cp "auction_imaniprima_postgres:/tmp/$file" (Join-Path $backupPath $file)
    if ($LASTEXITCODE -ne 0) { throw "Salin dump $database gagal." }
    & docker exec auction_imaniprima_postgres rm -f "/tmp/$file" | Out-Null
    $item = Get-Item -LiteralPath (Join-Path $backupPath $file)
    $manifest.files += [pscustomobject]@{ name = $file; sizeBytes = $item.Length; sha256 = (Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
    $entry.extraDatabases += $database
  }
  $scope = if ($entry.extraDatabases.Count) { 'main+' + (($entry.extraDatabases | Sort-Object) -join '+') } else { 'main' }
  $manifest | Add-Member -NotePropertyName scope -NotePropertyValue $scope -Force
  $manifest | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath $manifestPath -Encoding UTF8

  # verify-local-backup.ps1 restores postgres.dump and every extra dump into a disposable
  # container; it marks the backup verified only when all of them restore.
  $verify = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $scripts 'verify-local-backup.ps1') -BackupPath $backupPath 2>&1
  if ($LASTEXITCODE -ne 0 -or -not ($verify -match 'POSTGRES_RESTORE=PASS')) { throw "Verifikasi restore gagal: $($verify | Select-Object -Last 3)" }
  foreach ($database in $entry.extraDatabases) {
    if (-not ($verify -match "^EXTRA_RESTORE=PASS $database$")) { throw "Restore database tambahan $database belum terbukti." }
  }
  $entry.restore = (($verify | Where-Object { "$_" -like '{*' }) | Select-Object -First 1)

  # Retention per recovery scope (see backup-retention.ps1); unverified or foreign folders stay.
  . (Join-Path $scripts 'backup-retention.ps1')
  foreach ($old in @(Select-BackupsToPrune -Root $root -Keep $Keep)) {
    Remove-Item -LiteralPath $old.FullName -Recurse -Force
    $entry.pruned += $old.Name
  }
  $entry.status = 'PASS'
} catch {
  $entry.error = $_.Exception.Message
} finally {
  $entry.finishedAt = (Get-Date).ToString('o')
  ($entry | ConvertTo-Json -Compress -Depth 5) | Add-Content -LiteralPath $logPath -Encoding UTF8
}
Write-Output "BACKUP_STATUS=$($entry.status)"
if ($entry.status -ne 'PASS') { exit 1 }
