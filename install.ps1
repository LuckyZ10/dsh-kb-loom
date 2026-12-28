param(
  [string]$VaultPath = (Join-Path $HOME "KB-Loom"),
  [int]$Port = 18765,
  [switch]$SkipDsh
)

$ErrorActionPreference = "Stop"
$InstallDir = (Resolve-Path $PSScriptRoot).Path -replace "\\", "/"

Write-Host "[1/4] Checking Python & Node..." -ForegroundColor Cyan
if (-not (Get-Command python -ErrorAction SilentlyContinue)) { throw "Python 3.11+ not found on PATH." }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Warning "Node.js not found (needed only if rebuilding frontend or loading dsh plugin)." }

Write-Host "[2/4] Installing Python dependencies..." -ForegroundColor Cyan
python -m pip install -r (Join-Path $PSScriptRoot "requirements.txt")

Write-Host "[3/4] Initializing isolated user Vault at $VaultPath ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $VaultPath | Out-Null
$ConfigFile = Join-Path $PSScriptRoot "kb-loom.config.json"
@{ vault_path = $VaultPath; port = $Port } | ConvertTo-Json | Set-Content -Path $ConfigFile -Encoding UTF8

if (-not $SkipDsh) {
  $WebPatch = Join-Path $HOME ".dsh\profiles\web\cordis.patch.yml"
  if (Test-Path $WebPatch) {
    Write-Host "[4/4] Mounting dsh-kb-loom into dsh web profile (desktop untouched)..." -ForegroundColor Cyan
    $Backup = "$WebPatch.bak-before-kb-loom"
    if (-not (Test-Path $Backup)) { Copy-Item $WebPatch $Backup }
    $Raw = Get-Content $WebPatch -Raw
    if ($Raw -notmatch "id:\s*karpathy-kb") {
      $Block = "`n- insert:`n    - id: karpathy-kb`n      name: `"$InstallDir/plugins/karpathy-kb`"`n      config:`n        baseUrl: `"http://127.0.0.1:$Port`"`n"
      Add-Content -Path $WebPatch -Value $Block -Encoding UTF8
      Write-Host "Mounted! Restart your dsh web session to try /kb library." -ForegroundColor Green
    } else {
      Write-Host "dsh web profile already contains karpathy-kb entry." -ForegroundColor Yellow
    }
  } else {
    Write-Host "[4/4] dsh web profile not found; skipped plugin mount." -ForegroundColor Yellow
  }
} else {
  Write-Host "[4/4] Skipped dsh plugin mount (-SkipDsh)." -ForegroundColor Yellow
}

Write-Host "`nDone! Run .\\start.ps1 to launch http://127.0.0.1:$Port/" -ForegroundColor Green
