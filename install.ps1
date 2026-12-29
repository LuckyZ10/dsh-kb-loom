param(
  [string]$VaultPath = (Join-Path $HOME "KB-Loom"),
  [ValidateRange(1024,65535)][int]$Port = 18765,
  [switch]$SkipDsh,
  [switch]$ForcePip
)
$ErrorActionPreference = "Stop"
$Check = "import fastapi, uvicorn, pydantic, httpx, multipart, pypdf, fitz, yaml, PIL, pdfplumber, numpy, aiofiles"
if (-not $ForcePip) { python -c $Check 2>$null }
if ($ForcePip -or $LASTEXITCODE -ne 0) {
  python -m pip install -r (Join-Path $PSScriptRoot "requirements.txt")
  if ($LASTEXITCODE -ne 0) { throw "Python dependency installation failed." }
}
python -c $Check
if ($LASTEXITCODE -ne 0) { throw "Python dependency check failed." }
if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'frontend/dist/index.html'))) {
  throw "Missing frontend/dist. Run npm ci and npm run build in frontend first."
}
$config = Join-Path $PSScriptRoot "kb-loom.config.json"
if (-not (Test-Path -LiteralPath $config) -or $PSBoundParameters.ContainsKey("VaultPath") -or $PSBoundParameters.ContainsKey("Port")) {
  $data = @{ vault_path = $VaultPath; port = $Port } | ConvertTo-Json
  [System.IO.File]::WriteAllText($config, $data, [System.Text.UTF8Encoding]::new($false))
}
Write-Host "Ready. Standalone: .\start.ps1"
if (-not $SkipDsh) {
  Write-Host "DSH Desktop: Plugins > Discover > Add index > Install and enable KB Loom."
  Write-Host "https://raw.githubusercontent.com/LuckyZ10/dsh-kb-loom/main/index.json?v=0.3.0"
}
