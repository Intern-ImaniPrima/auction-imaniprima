[CmdletBinding()]
param(
  [string]$DestinationRoot = 'D:\Backups\auction_imaniprima'
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$backupRoot = [System.IO.Path]::GetFullPath($DestinationRoot)
$backupPath = Join-Path $backupRoot (Get-Date -Format 'yyyyMMdd_HHmmss')
if (-not $backupPath.StartsWith($backupRoot.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) {
  throw 'Lokasi backup berada di luar direktori tujuan.'
}
if (Test-Path -LiteralPath $backupPath) { throw 'Direktori backup sudah ada; tidak akan ditimpa.' }

function Invoke-DockerChecked {
  param([string[]]$Arguments)
  & docker @Arguments
  if ($LASTEXITCODE -ne 0) { throw "Backup Docker gagal (exit $LASTEXITCODE)." }
}

$postgres = (& docker inspect auction_imaniprima_postgres | ConvertFrom-Json)[0]
if ($LASTEXITCODE -ne 0 -or -not $postgres.State.Running) { throw 'PostgreSQL development tidak berjalan.' }
$minio = (& docker inspect auction_imaniprima_minio | ConvertFrom-Json)[0]
if ($LASTEXITCODE -ne 0) { throw 'Container MinIO development tidak ditemukan.' }
$minioVolume = ($minio.Mounts | Where-Object Destination -eq '/data').Name
if ($minioVolume -ne 'auction_imaniprima_minio_data') { throw 'Volume MinIO tidak sesuai dengan project development.' }
$uploadVolume = 'auction_imaniprima_backend_uploads'
Invoke-DockerChecked -Arguments @('volume', 'inspect', $uploadVolume, '--format', '{{.Name}}')
New-Item -ItemType Directory -Path $backupPath | Out-Null

Invoke-DockerChecked -Arguments @('exec', 'auction_imaniprima_postgres', 'sh', '-c', 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /tmp/auction-backup.dump')
Invoke-DockerChecked -Arguments @('exec', 'auction_imaniprima_postgres', 'pg_restore', '--list', '/tmp/auction-backup.dump') | Out-Null
Invoke-DockerChecked -Arguments @('cp', 'auction_imaniprima_postgres:/tmp/auction-backup.dump', (Join-Path $backupPath 'postgres.dump'))

# MinIO is stopped briefly so its metadata and objects are archived at rest.
$resumeMinio = [bool]$minio.State.Running
try {
  if ($resumeMinio) { Invoke-DockerChecked -Arguments @('stop', '--timeout', '20', 'auction_imaniprima_minio') }
  foreach ($item in @(
    @{ Volume = $minioVolume; File = 'minio-data.tar.gz' },
    @{ Volume = $uploadVolume; File = 'backend-volume-uploads.tar.gz' }
  )) {
    Invoke-DockerChecked -Arguments @('run', '--rm', '--pull=never', '--mount', "type=volume,source=$($item.Volume),target=/source,readonly", '--mount', "type=bind,source=$backupPath,target=/backup", '--entrypoint', 'sh', 'postgres:16-alpine', '-c', "tar -czf /backup/$($item.File) -C /source .")
    & tar -tzf (Join-Path $backupPath $item.File) | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Arsip $($item.File) tidak dapat dibaca." }
  }
} finally {
  if ($resumeMinio) { Invoke-DockerChecked -Arguments @('start', 'auction_imaniprima_minio') }
}

$localUploads = Join-Path $projectRoot 'backend\uploads'
if (Test-Path -LiteralPath $localUploads) {
  & tar -czf (Join-Path $backupPath 'backend-local-uploads.tar.gz') -C (Split-Path -Parent $localUploads) uploads
  if ($LASTEXITCODE -ne 0) { throw 'Backup uploads backend lokal gagal.' }
  & tar -tzf (Join-Path $backupPath 'backend-local-uploads.tar.gz') | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Arsip uploads backend lokal tidak dapat dibaca.' }
}

$files = @(Get-ChildItem -LiteralPath $backupPath -File | ForEach-Object {
  @{ name = $_.Name; sizeBytes = $_.Length; sha256 = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
})
$database = ($postgres.Config.Env | Where-Object { $_.StartsWith('POSTGRES_DB=') }).Substring(12)
$manifest = @{
  createdAt = (Get-Date).ToString('o')
  sourceProject = 'auction_imaniprima'
  database = $database
  postgresFormat = 'custom'
  minioConsistency = 'archived while container stopped'
  localUploadsConsistency = 'development app remained running; no write lock'
  restoreVerified = $false
  files = $files
}
$manifest | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $backupPath 'manifest.json') -Encoding UTF8
Write-Output "BACKUP_PATH=$backupPath"
Write-Output "BACKUP_FILES=$($files.Count)"
Write-Output 'Backup berisi data dan dokumen sensitif. Jangan unggah ke repository.'
