param([int]$Port=0, [string]$VaultPath="")
Push-Location -LiteralPath $PSScriptRoot
try {
  $options = @("-m","backend.launcher")
  if ($Port) { $options += @("--port",$Port) }
  if ($VaultPath) { $options += @("--vault",$VaultPath) }
  python @options
} finally { Pop-Location }
