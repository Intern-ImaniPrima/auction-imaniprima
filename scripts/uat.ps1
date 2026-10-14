[CmdletBinding()]
param(
  [ValidateSet('Up', 'Seed', 'Smoke', 'Test', 'AuthTest', 'Integration', 'Status', 'Down')]
  [string]$Action = 'Status',
  [switch]$Build
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$composeArgs = @('--env-file', '.env.uat', '-f', 'docker-compose.yml', '-f', 'docker-compose.uat.yml')

function Invoke-UatCompose {
  param([string[]]$CommandArgs)
  & docker compose @composeArgs @CommandArgs
  if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose UAT gagal (exit $LASTEXITCODE)."
  }
}

function Initialize-UatSeed {
  $existingUsers = & docker compose @composeArgs exec -T postgres psql -U auction_uat -d auction_imaniprima_uat -Atc 'SELECT count(*) FROM users'
  if ($LASTEXITCODE -ne 0) {
    throw 'Tidak dapat memeriksa database UAT. Pastikan migration sudah selesai.'
  }
  if ([int]($existingUsers.Trim()) -gt 0) {
    throw 'Database UAT sudah berisi pengguna. Seed ditolak agar data pengujian tidak ditimpa.'
  }
  Invoke-UatCompose -CommandArgs @('--profile', 'tools', 'run', '--rm', 'seed')
}

Push-Location $projectRoot
try {
  if (-not (Test-Path -LiteralPath '.env.uat') -or -not (Test-Path -LiteralPath 'backend/.env.uat')) {
    throw 'Jalankan scripts/prepare-uat.ps1 terlebih dahulu.'
  }
  & node (Join-Path $projectRoot 'backend/scripts/configure-uat-access.js') --prepare
  if ($LASTEXITCODE -ne 0) { throw 'Konfigurasi akses UAT tidak valid; credential tidak akan diganti otomatis.' }
  $configText = & docker compose @composeArgs config --format json
  if ($LASTEXITCODE -ne 0) {
    throw 'Konfigurasi Compose UAT tidak valid.'
  }
  $config = ($configText -join "`n") | ConvertFrom-Json
  if ($config.name -ne 'auction_imaniprima_uat' -or
      $config.services.postgres.environment.POSTGRES_DB -ne 'auction_imaniprima_uat' -or
      $config.services.postgres.environment.POSTGRES_USER -ne 'auction_uat' -or
      $config.services.frontend.ports[0].published -ne '4402') {
    throw 'Project, database, atau port UAT tidak sesuai. Periksa environment shell dan .env.uat.'
  }
  foreach ($volume in $config.volumes.PSObject.Properties) {
    if ($volume.Value.name -ne "auction_imaniprima_uat_$($volume.Name)" -or $volume.Value.external) {
      throw "Volume $($volume.Name) tidak terisolasi untuk UAT."
    }
  }

  switch ($Action) {
    'Up' {
      $upArgs = @('up', '-d')
      if ($Build) { $upArgs += '--build' } else { $upArgs += '--no-build' }
      Invoke-UatCompose -CommandArgs ($upArgs + @('frontend'))
      & (Join-Path $PSScriptRoot 'compose-smoke.ps1') -BaseUrl 'http://127.0.0.1:4402'
    }
    'Seed' { Initialize-UatSeed }
    'Smoke' { & (Join-Path $PSScriptRoot 'compose-smoke.ps1') -BaseUrl 'http://127.0.0.1:4402' }
    'Integration' {
      & node (Join-Path $projectRoot 'backend/scripts/run-uat-integration.js') --runtime
      if ($LASTEXITCODE -ne 0) { throw 'Integration test PostgreSQL UAT gagal.' }
    }
    'AuthTest' {
      & node (Join-Path $projectRoot 'backend/scripts/run-uat-auth.js')
      if ($LASTEXITCODE -ne 0) { throw 'Pengujian auth/SMTP UAT gagal. Periksa backend/test-results/uat-auth.' }
    }
    'Test' {
      & (Join-Path $PSScriptRoot 'compose-smoke.ps1') -BaseUrl 'http://127.0.0.1:4402'
      Push-Location (Join-Path $projectRoot 'frontend')
      try {
        & npx playwright test --config=playwright.uat.config.ts
        if ($LASTEXITCODE -ne 0) { throw 'E2E UAT gagal. Periksa frontend/test-results/uat.' }
      } finally { Pop-Location }
    }
    'Status' { Invoke-UatCompose -CommandArgs @('ps', '-a') }
    'Down' { Invoke-UatCompose -CommandArgs @('down') }
  }
} finally {
  Pop-Location
}
