# Retention for verified local backups, dot-sourced by backup-local-scheduled.ps1 and its test.
# A backup's scope is the set of databases it can restore (the main database plus any extra
# dumps). Backups are pruned only against newer backups of the same scope, so a run without an
# extra database can never remove the last verified recovery set for that extra database.

function Get-BackupScope {
  param([Parameter(Mandatory)] $Manifest)
  if ($Manifest.PSObject.Properties.Name -contains 'scope' -and $Manifest.scope) { return [string]$Manifest.scope }
  $extra = @($Manifest.files |
      ForEach-Object { [string]$_.name } |
      Where-Object { $_ -match '^postgres-[a-z0-9_]{1,63}\.dump$' } |
      ForEach-Object { $_ -replace '^postgres-', '' -replace '\.dump$', '' } |
      Sort-Object)
  if ($extra.Count -eq 0) { return 'main' }
  return 'main+' + ($extra -join '+')
}

function Select-BackupsToPrune {
  param([Parameter(Mandatory)] [string]$Root, [Parameter(Mandatory)] [int]$Keep)
  $verified = foreach ($folder in Get-ChildItem -LiteralPath $Root -Directory) {
    if ($folder.Name -notmatch '^\d{8}_\d{6}$') { continue }
    $manifestPath = Join-Path $folder.FullName 'manifest.json'
    if (-not (Test-Path -LiteralPath $manifestPath)) { continue }
    try { $manifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json } catch { continue }
    # Only fully verified recovery sets count toward retention; anything else is never touched.
    if ($manifest.restoreVerified -ne $true) { continue }
    [pscustomobject]@{ Name = $folder.Name; FullName = $folder.FullName; Scope = (Get-BackupScope -Manifest $manifest) }
  }
  $prune = @()
  foreach ($group in @($verified | Group-Object Scope)) {
    $prune += @($group.Group | Sort-Object Name -Descending | Select-Object -Skip $Keep)
  }
  return $prune
}
