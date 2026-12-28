param(
  [int]$Port = 0,
  [string]$VaultPath = ""
)

$ConfigFile = Join-Path $PSScriptRoot "kb-loom.config.json"
if (Test-Path $ConfigFile) {
  $Cfg = Get-Content $ConfigFile -Raw | ConvertFrom-Json
  if (-not $VaultPath -and $Cfg.vault_path) { $VaultPath = $Cfg.vault_path }
  if ($Port -eq 0 -and $Cfg.port) { $Port = [int]$Cfg.port }
}
if (-not $VaultPath) { $VaultPath = Join-Path $HOME "KB-Loom" }
if ($Port -eq 0) { $Port = 18765 }

$env:VAULT_PATH = $VaultPath
New-Item -ItemType Directory -Force -Path $VaultPath | Out-Null
Write-Host "Starting dsh-kb-loom on http://127.0.0.1:$Port/ (Vault: $VaultPath)" -ForegroundColor Cyan
python -m uvicorn backend.main:app --host 127.0.0.1 --port $Port
