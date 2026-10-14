[CmdletBinding()]
param(
  [string]$DestinationRoot = 'D:\Backups\auction_imaniprima_uat',
  [string]$RestoreImage = 'postgres:16.15-alpine@sha256:721873c34ceb9f8d8fc265984940dc982404c105f19ad51be9fdc5970a6080ea'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backupRoot = [System.IO.Path]::GetFullPath($DestinationRoot)
$backupPath = Join-Path $backupRoot (Get-Date -Format 'yyyyMMdd_HHmmss')
if (-not $backupPath.StartsWith($backupRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase) -or
    (Test-Path -LiteralPath $backupPath)) { throw 'Backup path must be a new directory inside the requested backup root.' }
$compose = @('compose', '-p', 'auction_imaniprima_uat', '--env-file', '.env.uat', '-f', 'docker-compose.yml', '-f', 'docker-compose.uat.yml')
$restoreId = [guid]::NewGuid().ToString('N')
$restoreContainer = "auction-uat-restore-$restoreId"
$restoreCreated = $false
$dumpFile = "/tmp/uat-backup-$restoreId.dump"

function Invoke-Docker {
  param([string[]]$Arguments)
  $output = & docker @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Backup/restore command failed (exit $LASTEXITCODE)." }
  return $output
}

function Get-CoreCounts {
  param([string]$Container, [string]$User, [string]$Database)
  $sql = "SELECT json_build_object('users', (SELECT count(*) FROM users), 'assets', (SELECT count(*) FROM assets), 'rentals', (SELECT count(*) FROM rental_orders), 'orders', (SELECT count(*) FROM orders), 'payments', (SELECT count(*) FROM payments), 'verifications', (SELECT count(*) FROM verification_requests))"
  return ((Invoke-Docker @('exec', $Container, 'psql', '-U', $User, '-d', $Database, '-Atc', $sql)) -join "`n") | ConvertFrom-Json
}

Push-Location $root
try {
  $containers = @{}
  foreach ($service in @('postgres', 'mailpit')) {
    $id = Invoke-Docker ($compose + @('ps', '-q', $service))
    if (-not $id -or @($id).Count -ne 1) { throw 'Required UAT service is not running.' }
    $item = @(((Invoke-Docker @('inspect', $id)) -join "`n") | ConvertFrom-Json)[0]
    if ($item.Config.Labels.'com.docker.compose.project' -ne 'auction_imaniprima_uat' -or
        $item.Config.Labels.'com.docker.compose.service' -ne $service) { throw 'Backup source is not UAT.' }
    $containers[$service] = $item
  }
  $pg = $containers.postgres
  if ($pg.Config.Env -notcontains 'POSTGRES_DB=auction_imaniprima_uat' -or
      $pg.Config.Env -notcontains 'POSTGRES_USER=auction_uat') { throw 'Unexpected UAT database identity.' }
  $mailVolume = @($containers.mailpit.Mounts | Where-Object Destination -eq '/data')[0].Name
  if ($mailVolume -ne 'auction_imaniprima_uat_mailpit_data') { throw 'Unexpected Mailpit volume.' }
  New-Item -ItemType Directory -Path $backupPath | Out-Null
  $counts = Get-CoreCounts $pg.Id 'auction_uat' 'auction_imaniprima_uat'
  Invoke-Docker @('exec', $pg.Id, 'pg_dump', '-U', 'auction_uat', '-d', 'auction_imaniprima_uat', '-Fc', '-f', $dumpFile) | Out-Null
  Invoke-Docker @('cp', "$($pg.Id):$dumpFile", (Join-Path $backupPath 'postgres.dump')) | Out-Null
  Invoke-Docker @('exec', $pg.Id, 'rm', '-f', $dumpFile) | Out-Null
  try {
    Invoke-Docker ($compose + @('stop', '--timeout', '20', 'mailpit')) | Out-Null
    Invoke-Docker @('run', '--rm', '--pull=never', '--network', 'none', '--entrypoint', 'tar',
      '--mount', "type=volume,source=$mailVolume,target=/source,readonly",
      '--mount', "type=bind,source=$backupPath,target=/backup", $RestoreImage,
      '-czf', '/backup/mailpit-data.tar.gz', '-C', '/source', '.') | Out-Null
  } finally { Invoke-Docker ($compose + @('start', 'mailpit')) | Out-Null }

  Invoke-Docker @('run', '-d', '--rm', '--pull=never', '--name', $restoreContainer,
    '--label', "auction.uat-restore=$restoreId", '--network', 'none',
    '--tmpfs', '/var/lib/postgresql/data', '-e', 'POSTGRES_HOST_AUTH_METHOD=trust',
    '-e', 'POSTGRES_DB=verify_uat', $RestoreImage) | Out-Null
  $restoreCreated = $true
  $ready = $false
  for ($attempt = 0; $attempt -lt 40; $attempt++) {
    # The entrypoint's initialization server exposes only a Unix socket; wait for the final TCP server.
    & docker exec $restoreContainer pg_isready -h 127.0.0.1 -U postgres -d verify_uat | Out-Null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 1
  }
  if (-not $ready) { throw 'Restore check database did not become ready.' }
  Invoke-Docker @('cp', (Join-Path $backupPath 'postgres.dump'), "$($restoreContainer):/tmp/restore.dump") | Out-Null
  Invoke-Docker @('exec', $restoreContainer, 'pg_restore', '--exit-on-error', '--no-owner', '--no-acl',
    '-U', 'postgres', '-d', 'verify_uat', '/tmp/restore.dump') | Out-Null
  $restoredCounts = Get-CoreCounts $restoreContainer 'postgres' 'verify_uat'
  foreach ($property in $counts.PSObject.Properties) {
    if ($restoredCounts.($property.Name) -ne $property.Value) { throw 'Restored core counts differ; do not upgrade.' }
  }
  $files = @(Get-ChildItem -LiteralPath $backupPath -File | ForEach-Object {
    @{ name = $_.Name; sizeBytes = $_.Length; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
  })
  @{ sourceProject = 'auction_imaniprima_uat'; createdAt = (Get-Date).ToUniversalTime().ToString('o');
    postgresRestoreVerified = $true; restoreImage = $RestoreImage; coreCounts = $restoredCounts;
    mailpitConsistency = 'archived while stopped'; mailpitRestoreVerified = $false;
    scope = 'UAT database and Mailpit only; not MinIO/uploads'; files = $files } |
    ConvertTo-Json -Depth 6 | Set-Content -LiteralPath (Join-Path $backupPath 'manifest.json') -Encoding UTF8
  Write-Output "UAT_BACKUP=$backupPath"
  Write-Output 'POSTGRES_RESTORE=PASS'
  Write-Output 'Backup contains sensitive data and email tokens. Do not upload it.'
} finally {
  if ($restoreCreated) {
    $item = @(((Invoke-Docker @('inspect', $restoreContainer)) -join "`n") | ConvertFrom-Json)[0]
    if ($item.Config.Labels.'auction.uat-restore' -eq $restoreId -and $item.HostConfig.NetworkMode -eq 'none') {
      Invoke-Docker @('rm', '-f', $restoreContainer) | Out-Null
    } else { throw 'Temporary restore container ownership cannot be verified; not removing it.' }
  }
  Pop-Location
}
