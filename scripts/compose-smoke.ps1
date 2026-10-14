[CmdletBinding()]
param(
  [string]$BaseUrl = 'http://127.0.0.1:4200',
  [int]$TimeoutSeconds = 120,
  [int]$RetryIntervalSeconds = 3
)

$ErrorActionPreference = 'Stop'
$baseUri = $BaseUrl.TrimEnd('/')

function Wait-HttpResponse {
  param(
    [Parameter(Mandatory)]
    [string]$Uri
  )

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $lastError = $null

  do {
    try {
      return Invoke-WebRequest -Uri $Uri -UseBasicParsing -TimeoutSec 10
    } catch {
      $lastError = $_.Exception.Message
      Start-Sleep -Seconds $RetryIntervalSeconds
    }
  } while ((Get-Date) -lt $deadline)

  throw "Endpoint $Uri belum siap setelah $TimeoutSeconds detik. Error terakhir: $lastError"
}

function Assert-Equal {
  param(
    [Parameter(Mandatory)]
    [object]$Actual,
    [Parameter(Mandatory)]
    [object]$Expected,
    [Parameter(Mandatory)]
    [string]$Label
  )

  if ($Actual -ne $Expected) {
    throw "$Label tidak sesuai. Expected: $Expected. Actual: $Actual."
  }
}

Write-Output "Menunggu frontend: $baseUri"
$frontendHealth = Wait-HttpResponse -Uri "$baseUri/healthz"
Assert-Equal -Actual $frontendHealth.StatusCode -Expected 200 -Label 'Frontend health status'
Assert-Equal -Actual $frontendHealth.Content.Trim() -Expected 'ok' -Label 'Frontend health body'

$spa = Wait-HttpResponse -Uri "$baseUri/auth"
Assert-Equal -Actual $spa.StatusCode -Expected 200 -Label 'SPA fallback status'
if ($spa.Content -notmatch '<app-root') {
  throw 'SPA fallback tidak mengembalikan Angular application shell.'
}

$apiResponse = Wait-HttpResponse -Uri "$baseUri/api/v1/health/ready"
$api = $apiResponse.Content | ConvertFrom-Json
Assert-Equal -Actual $api.success -Expected $true -Label 'Backend success flag'
Assert-Equal -Actual $api.data.status -Expected 'ready' -Label 'Backend readiness'
Assert-Equal -Actual $api.data.checks.database.status -Expected 'ok' -Label 'Database readiness'
Assert-Equal -Actual $api.data.checks.storage.status -Expected 'ok' -Label 'Storage readiness'
Assert-Equal -Actual $api.data.checks.authEmail.status -Expected 'ok' -Label 'Email readiness'
Assert-Equal -Actual $api.data.checks.authEmailOutbox.status -Expected 'ok' -Label 'Email outbox readiness'

Write-Output 'COMPOSE_SMOKE=PASS'
Write-Output "FRONTEND_STATUS=$($frontendHealth.StatusCode)"
Write-Output "BACKEND_STATUS=$($api.data.status)"
Write-Output "DATABASE_STATUS=$($api.data.checks.database.status)"
Write-Output "STORAGE_STATUS=$($api.data.checks.storage.status)"
