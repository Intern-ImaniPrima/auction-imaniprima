[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$image = 'semgrep/semgrep:1.164.0@sha256:207983631beecdbe7fa29196c7f4a7a5f29033933cdb76c687ce4a672e07618d'
$repositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$containerName = "auction-semgrep-$([Guid]::NewGuid().ToString('N'))"

function Invoke-Docker {
  param([Parameter(Mandatory)][string[]]$Arguments)

  & docker @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Docker command failed: docker $($Arguments -join ' ')"
  }
}

& docker image inspect $image *> $null
if ($LASTEXITCODE -ne 0) {
  Invoke-Docker -Arguments @('pull', $image)
}

try {
  Invoke-Docker -Arguments @(
    'create',
    '--name',
    $containerName,
    '--workdir',
    '/src',
    $image,
    'sleep',
    '600'
  ) | Out-Null
  Invoke-Docker -Arguments @('start', $containerName) | Out-Null
  Invoke-Docker -Arguments @('exec', $containerName, 'mkdir', '-p', '/src/backend', '/src/frontend', '/src/security')
  Invoke-Docker -Arguments @(
    'cp',
    (Join-Path $repositoryRoot 'security\semgrep'),
    "${containerName}:/src/security/semgrep"
  )
  Invoke-Docker -Arguments @(
    'cp',
    (Join-Path $repositoryRoot 'backend\src'),
    "${containerName}:/src/backend/src"
  )
  Invoke-Docker -Arguments @(
    'cp',
    (Join-Path $repositoryRoot 'frontend\src'),
    "${containerName}:/src/frontend/src"
  )
  Invoke-Docker -Arguments @(
    'cp',
    (Join-Path $repositoryRoot '.semgrepignore'),
    "${containerName}:/src/.semgrepignore"
  )

  Invoke-Docker -Arguments @(
    'exec',
    $containerName,
    'semgrep',
    'test',
    '--strict',
    'security/semgrep'
  )
  Invoke-Docker -Arguments @(
    'exec',
    $containerName,
    'semgrep',
    'scan',
    '--config',
    'security/semgrep/security.yml',
    '--metrics=off',
    '--disable-version-check',
    '--strict',
    '--error',
    '--jobs',
    '2',
    '--timeout',
    '10',
    '--timeout-threshold',
    '1',
    '--exclude',
    '**/__tests__/**',
    '--exclude',
    '**/*.spec.ts',
    'backend/src',
    'frontend/src'
  )
} finally {
  & docker rm -f $containerName *> $null
}
