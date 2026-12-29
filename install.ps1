param(
  [string]$VaultPath = (Join-Path $HOME "KB-Loom"),
  [int]$Port = 18765,
  [switch]$SkipDsh,
  [switch]$ForcePip
)

$ErrorActionPreference = "Stop"
$InstallDir = (Resolve-Path $PSScriptRoot).Path -replace "\\", "/"
$EntryPath = "$InstallDir/plugins/karpathy-kb/index.js"
$BaseUrl = "http://127.0.0.1:$Port"

Write-Host "[1/5] Checking Python & Node..." -ForegroundColor Cyan
if (-not (Get-Command python -ErrorAction SilentlyContinue)) { throw "Python 3.11+ not found on PATH." }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Warning "Node.js not found. Required to build frontend (if frontend/dist missing) and to load the dsh JS plugin."
}

Write-Host "[2/5] Checking Python dependencies..." -ForegroundColor Cyan
$DepsReady = $false
if (-not $ForcePip) {
  python -c "import fastapi, uvicorn, pydantic, httpx, pypdf, fitz, yaml" 2>$null
  if ($LASTEXITCODE -eq 0) { $DepsReady = $true }
}
if ($DepsReady) {
  Write-Host "Python dependencies already satisfied (skipping pip install; pass -ForcePip to reinstall)." -ForegroundColor Green
} else {
  Write-Host "Installing Python dependencies..." -ForegroundColor Yellow
  python -m pip install -r (Join-Path $PSScriptRoot "requirements.txt")
}

Write-Host "[3/5] Checking frontend build (frontend/dist)..." -ForegroundColor Cyan
$DistIndex = Join-Path $PSScriptRoot "frontend\dist\index.html"
if (-not (Test-Path $DistIndex)) {
  if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw "frontend/dist is missing and npm is not installed. Install Node.js 18+ and re-run install.ps1."
  }
  Write-Host "Building frontend UI..." -ForegroundColor Yellow
  Push-Location (Join-Path $PSScriptRoot "frontend")
  try {
    if (Test-Path "package-lock.json") { npm ci } else { npm install }
    npm run build
  } finally {
    Pop-Location
  }
} else {
  Write-Host "Pre-built frontend/dist detected (OK)." -ForegroundColor Green
}

Write-Host "[4/5] Initializing isolated user Vault at $VaultPath ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $VaultPath | Out-Null
$ConfigFile = Join-Path $PSScriptRoot "kb-loom.config.json"
@{ vault_path = $VaultPath; port = $Port } | ConvertTo-Json | Set-Content -Path $ConfigFile -Encoding UTF8

if (-not $SkipDsh) {
  $WebPatch = Join-Path $HOME ".dsh\profiles\web\cordis.patch.yml"
  if (Test-Path $WebPatch) {
    Write-Host "[5/5] Mounting dsh-kb-loom into dsh web profile (desktop untouched)..." -ForegroundColor Cyan
    $Backup = "$WebPatch.bak-before-kb-loom"
    if (-not (Test-Path $Backup)) { Copy-Item $WebPatch $Backup }
    $PyPatch = @'
import sys, pathlib, yaml
patch_path = pathlib.Path(sys.argv[1])
entry_path = sys.argv[2]
base_url = sys.argv[3]
raw = patch_path.read_text(encoding="utf-8") if patch_path.is_file() else ""
docs = yaml.safe_load(raw)
if not isinstance(docs, list):
    docs = []

updated = False
for item in docs:
    if not isinstance(item, dict):
        continue
    if item.get("id") == "karpathy-kb":
        item["name"] = entry_path
        cfg = item.get("config") if isinstance(item.get("config"), dict) else {}
        cfg["baseUrl"] = base_url
        item["config"] = cfg
        updated = True
    elif isinstance(item.get("insert"), list):
        for sub in item["insert"]:
            if isinstance(sub, dict) and sub.get("id") == "karpathy-kb":
                sub["name"] = entry_path
                cfg = sub.get("config") if isinstance(sub.get("config"), dict) else {}
                cfg["baseUrl"] = base_url
                sub["config"] = cfg
                updated = True

if not updated:
    docs.append({
        "insert": [{
            "id": "karpathy-kb",
            "name": entry_path,
            "config": {"baseUrl": base_url},
        }]
    })

out_text = yaml.safe_dump(docs, allow_unicode=True, sort_keys=False)
# Double-check serialized YAML parses cleanly back to a list
reparsed = yaml.safe_load(out_text)
if not isinstance(reparsed, list):
    raise SystemExit("Serialized cordis.patch.yml validation failed")
patch_path.write_text(out_text, encoding="utf-8")
print("updated_existing" if updated else "inserted_new")
'@
    $PatchResult = $PyPatch | python - $WebPatch $EntryPath $BaseUrl
    if ($LASTEXITCODE -ne 0) {
      throw "Failed to safely update $WebPatch via PyYAML."
    }
    Write-Host "Plugin mount OK ($PatchResult): $EntryPath -> $BaseUrl" -ForegroundColor Green
    Write-Host "`nDone! Run .\start.ps1 to launch $BaseUrl/ and restart your dsh web session to try /kb library." -ForegroundColor Green
  } else {
    Write-Host "[5/5] ERROR: dsh web profile not found at $WebPatch" -ForegroundColor Red
    Write-Warning "Plugin was NOT mounted (desktop profile is intentionally left untouched)."
    Write-Warning "Create/initialize the dsh web profile first (e.g. run dsh --profile web once), then re-run .\install.ps1, OR pass -SkipDsh for standalone Web UI mode."
    exit 2
  }
} else {
  Write-Host "[5/5] Skipped dsh plugin mount (-SkipDsh)." -ForegroundColor Yellow
  Write-Host "`nDone (standalone mode)! Run .\start.ps1 to launch $BaseUrl/" -ForegroundColor Green
}
