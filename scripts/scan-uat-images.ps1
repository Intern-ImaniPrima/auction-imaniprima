[CmdletBinding()]
param(
  [string]$ScannerImage = 'aquasec/trivy:0.75.0@sha256:af6acf9a6b85dfe389a1941505c0ce9efef52a4719635e1a962f022a3d855daa',
  [ValidateSet('backend', 'frontend', 'migrate', 'postgres', 'minio', 'minio-init', 'mailpit', 'antivirus')]
  [ValidateNotNullOrEmpty()]
  [string[]]$Services = @('backend', 'frontend', 'migrate', 'postgres', 'minio', 'minio-init', 'mailpit', 'antivirus')
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$directory = Join-Path $root ('backend/test-results/container-security/' + (Get-Date -Format 'yyyyMMdd_HHmmss'))
New-Item -ItemType Directory -Path $directory -Force | Out-Null
$scannerId = & docker image inspect --format '{{.Id}}' $ScannerImage
if ($LASTEXITCODE -ne 0 -or $scannerId -notmatch '^sha256:[a-f0-9]{64}$') {
  throw 'Scanner image must already be installed locally. No automatic pull is performed.'
}
$summary = [ordered]@{
  startedAt = (Get-Date).ToUniversalTime().ToString('o')
  scannerImage = $scannerId.Trim()
  scannerReference = $ScannerImage
  project = 'auction_imaniprima_uat'
  services = @($Services | Select-Object -Unique)
  status = 'running'
  images = @()
}
$failed = $false
$blocked = $false

Push-Location $root
try {
  foreach ($service in $summary.services) {
    $entry = [ordered]@{ service = $service; status = 'failed' }
    try {
      $containerId = & docker compose -p auction_imaniprima_uat --env-file .env.uat -f docker-compose.yml -f docker-compose.uat.yml ps -a -q $service
      if ($LASTEXITCODE -ne 0 -or -not $containerId -or @($containerId).Count -ne 1) {
        throw 'Exactly one UAT container is required per service.'
      }
      $inspectionText = & docker inspect $containerId
      if ($LASTEXITCODE -ne 0) { throw 'Cannot inspect UAT container.' }
      $container = @((($inspectionText -join "`n") | ConvertFrom-Json))[0]
      if ($container.Config.Labels.'com.docker.compose.project' -ne 'auction_imaniprima_uat' -or
          $container.Config.Labels.'com.docker.compose.service' -ne $service -or
          $container.Image -notmatch '^sha256:[a-f0-9]{64}$') {
        throw 'Container does not match the dedicated UAT project.'
      }
      $entry.imageId = $container.Image
      $entry.containerId = $container.Id
      $entry.report = "$service.json"
      # Rebuilds may replace an OCI index while leaving its platform manifest unchanged.
      $scanImageId = $null
      try {
        $scanImageId = & docker image inspect --format '{{.Id}}' $container.Image 2>$null
        if ($LASTEXITCODE -ne 0) { $scanImageId = $null }
      } catch { $scanImageId = $null }
      if (-not $scanImageId) {
        $scanImageId = & docker image inspect --format '{{.Id}}' $container.Config.Image
        if ($LASTEXITCODE -ne 0) { throw 'UAT image is no longer available locally.' }
        $platform = $container.ImageManifestDescriptor.platform
        $platformImage = & docker image inspect --platform "$($platform.os)/$($platform.architecture)" --format '{{.Id}}' $scanImageId
        if ($LASTEXITCODE -ne 0 -or $platformImage -ne $container.ImageManifestDescriptor.digest) {
          throw 'Available image differs from the platform manifest used by the UAT container.'
        }
      }
      if ($scanImageId -notmatch '^sha256:[a-f0-9]{64}$') { throw 'Invalid resolved image ID.' }
      $entry.scannedImageId = $scanImageId.Trim()
      $entry.platformManifest = $container.ImageManifestDescriptor.digest
      & docker run --rm --pull=never `
        --mount 'type=bind,source=/var/run/docker.sock,target=/var/run/docker.sock,readonly' `
        --mount 'type=volume,source=auction_imaniprima_trivy_cache,target=/root/.cache/trivy' `
        --mount "type=bind,source=$directory,target=/reports" `
        $scannerId image --image-src docker --timeout 3m --scanners vuln,secret `
        --format json --output "/reports/$service.json" --exit-code 0 $scanImageId
      if ($LASTEXITCODE -ne 0) { throw 'Trivy scan failed; no clean result may be inferred.' }
      $report = Get-Content -LiteralPath (Join-Path $directory "$service.json") -Raw | ConvertFrom-Json
      if ($report.Metadata.ImageID -ne $scanImageId -or -not $report.SchemaVersion) {
        throw 'Report does not identify the requested image.'
      }
      if (-not $report.Metadata.OS -or @($report.Results | Where-Object Class -eq 'os-pkgs').Count -eq 0) {
        throw 'OS package coverage is missing; result cannot be treated as clean.'
      }
      if ($service -eq 'minio-init' -and @($report.Results | Where-Object {
        $_.Class -eq 'lang-pkgs' -and $_.Type -eq 'gobinary' -and $_.Target.EndsWith('/mc')
      }).Count -eq 0) {
        throw 'MinIO client binary coverage is missing; result cannot be treated as clean.'
      }
      $vulnerabilities = @($report.Results | ForEach-Object { $_.Vulnerabilities } | Where-Object { $_ })
      $secrets = @($report.Results | ForEach-Object { $_.Secrets } | Where-Object { $_ })
      $entry.high = @($vulnerabilities | Where-Object Severity -eq 'HIGH').Count
      $entry.critical = @($vulnerabilities | Where-Object Severity -eq 'CRITICAL').Count
      $entry.total = $vulnerabilities.Count
      $entry.secrets = $secrets.Count
      $entry.status = 'scanned'
      if ($entry.high -gt 0 -or $entry.critical -gt 0 -or $entry.secrets -gt 0) { $blocked = $true }
      Write-Output "$service`: high=$($entry.high), critical=$($entry.critical), secrets=$($entry.secrets)"
    } catch {
      $failed = $true
      $entry.failure = 'Inspection or scan did not complete. Review local scanner output; result is not a pass.'
      Write-Warning "$service`: scan incomplete."
    }
    $summary.images += $entry
  }
} finally {
  Pop-Location
  $summary.finishedAt = (Get-Date).ToUniversalTime().ToString('o')
  $summary.status = if ($failed) { 'incomplete' } elseif ($blocked) { 'blocked' } else { 'passed' }
  $summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $directory 'summary.json') -Encoding UTF8
  Write-Output "CONTAINER_SECURITY=$($summary.status.ToUpper())"
  Write-Output "REPORT_DIRECTORY=$directory"
}
if ($failed) { exit 2 }
if ($blocked) { exit 1 }
