[CmdletBinding()]
param(
  [Parameter(Mandatory)]
  [string]$BackupPath
)

$ErrorActionPreference = 'Stop'
$resolvedBackup = (Resolve-Path -LiteralPath $BackupPath).Path
$manifestPath = Join-Path $resolvedBackup 'manifest.json'
$manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json
foreach ($file in $manifest.files) {
  if ([System.IO.Path]::GetFileName($file.name) -ne $file.name) { throw 'Nama file manifest tidak valid.' }
  $filePath = Join-Path $resolvedBackup $file.name
  if ((Get-FileHash -LiteralPath $filePath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $file.sha256) {
    throw "Checksum $($file.name) tidak sesuai."
  }
}

$container = 'auction-backup-verify-' + [Guid]::NewGuid().ToString('N').Substring(0, 12)
function Invoke-DockerChecked {
  param([string[]]$Arguments)
  $output = & docker @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Verifikasi backup gagal (exit $LASTEXITCODE)." }
  return $output
}

$created = $false
try {
  # Trust authentication is confined to this disposable, network-less container.
  Invoke-DockerChecked -Arguments @('run', '-d', '--rm', '--pull=never', '--name', $container, '--network', 'none', '--tmpfs', '/var/lib/postgresql/data:rw,size=256m', '--mount', "type=bind,source=$resolvedBackup,target=/backup,readonly", '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=restore_check', 'postgres:16-alpine') | Out-Null
  $created = $true
  $deadline = (Get-Date).AddSeconds(60)
  do {
    & docker exec $container pg_isready -U postgres -d restore_check *> $null
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 1
  } while ((Get-Date) -lt $deadline)
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL pemeriksaan restore tidak siap.' }
  Invoke-DockerChecked -Arguments @('exec', $container, 'pg_restore', '-U', 'postgres', '-d', 'restore_check', '--no-owner', '--no-acl', '--exit-on-error', '/backup/postgres.dump') | Out-Null
  $countsJson = Invoke-DockerChecked -Arguments @('exec', $container, 'psql', '-U', 'postgres', '-d', 'restore_check', '-Atc', "SELECT json_build_object('users',(SELECT count(*) FROM users),'assets',(SELECT count(*) FROM assets),'rentals',(SELECT count(*) FROM rental_orders),'orders',(SELECT count(*) FROM orders),'payments',(SELECT count(*) FROM payments),'verifications',(SELECT count(*) FROM verification_requests))")
  $counts = ($countsJson -join '') | ConvertFrom-Json
  if ($counts.users -lt 1 -or $counts.assets -lt 1) { throw 'Hasil restore tidak memiliki data inti.' }
  $manifest.restoreVerified = $true
  $manifest | Add-Member -NotePropertyName restoreVerification -NotePropertyValue @{
    checkedAt = (Get-Date).ToString('o')
    postgres = 'restore completed in disposable container without network or published ports'
    counts = $counts
    objectStorage = $(if ($manifest.minioRestoreVerification.status -eq 'PASS') { 'MinIO restore verified separately; see minioRestoreVerification' } else { 'archive readability and SHA256 checked; full MinIO restore not yet exercised' })
  } -Force
  $manifest | ConvertTo-Json -Depth 7 | Set-Content -LiteralPath $manifestPath -Encoding UTF8
  Write-Output 'POSTGRES_RESTORE=PASS'
  Write-Output ($counts | ConvertTo-Json -Compress)
  if ($manifest.minioRestoreVerification.status -eq 'PASS') {
    Write-Output 'Semua checksum cocok. Restore MinIO sudah diverifikasi terpisah.'
  } else {
    Write-Output 'Semua checksum cocok. Restore MinIO penuh belum diuji.'
  }
} finally {
  if ($created) { Invoke-DockerChecked -Arguments @('stop', '--timeout', '10', $container) | Out-Null }
}
