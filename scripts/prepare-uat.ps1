[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$composePath = Join-Path $projectRoot '.env.uat'
$backendPath = Join-Path $projectRoot 'backend/.env.uat'

if ((Test-Path -LiteralPath $composePath) -or (Test-Path -LiteralPath $backendPath)) {
  throw 'Konfigurasi UAT sudah ada. Periksa file tersebut; kredensial tidak diganti otomatis.'
}

function New-UatSecret {
  $bytes = New-Object byte[] 32
  $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $generator.GetBytes($bytes)
    return ([BitConverter]::ToString($bytes)).Replace('-', '').ToLowerInvariant()
  } finally {
    $generator.Dispose()
  }
}

$backendContent = Get-Content -LiteralPath (Join-Path $projectRoot 'backend/staging.env.example') -Raw
$backendContent = $backendContent.Replace('replace_with_at_least_32_random_characters', (New-UatSecret))
$backendContent = $backendContent.Replace('replace_with_a_different_32_character_secret', (New-UatSecret))
$backendContent = $backendContent.Replace('replace_with_a_separate_32_character_secret', (New-UatSecret))

$composeContent = @"
COMPOSE_PROJECT_NAME=auction_imaniprima_uat
POSTGRES_DB=auction_imaniprima_uat
POSTGRES_USER=auction_uat
POSTGRES_PASSWORD=$(New-UatSecret)
POSTGRES_PORT=5435
MINIO_ROOT_USER=auction_uat_storage
MINIO_ROOT_PASSWORD=$(New-UatSecret)
MINIO_API_PORT=9100
MINIO_CONSOLE_PORT=9101
S3_BUCKET=auction-imaniprima-uat
S3_REGION=us-east-1
S3_PUBLIC_ENDPOINT=http://127.0.0.1:9100
MAILPIT_WEB_PORT=8125
BACKEND_ENV_FILE=./backend/.env.uat
BACKEND_PORT=3301
FRONTEND_PORT=4402
FRONTEND_BASE_URL=http://127.0.0.1:4402
"@

$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllText($backendPath, $backendContent, $utf8)
[System.IO.File]::WriteAllText($composePath, $composeContent, $utf8)
& node (Join-Path $projectRoot 'backend/scripts/configure-uat-access.js') --prepare
if ($LASTEXITCODE -ne 0) { throw 'Persiapan credential runtime UAT gagal; periksa konfigurasi lokal.' }
Write-Output 'Konfigurasi UAT dibuat dengan kredensial acak di .env.uat dan backend/.env.uat.'
Write-Output 'Jalankan: docker compose --env-file .env.uat -f docker-compose.yml -f docker-compose.uat.yml up -d frontend'
