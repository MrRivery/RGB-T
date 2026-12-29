param(
    [string]$EnvFile = ".env.release",
    [string]$ApiImage = "",
    [string]$WebImage = "",
    [switch]$NoBrowser,
    [switch]$SkipGpuCheck
)

# One-click release starter (Windows wrapper: ..\start.cmd).
# - checks Docker / Docker Compose / NVIDIA GPU / ports
# - first run: creates .env.release with random SECRET_KEY, DB password and admin password
# - starts db + api + web, waits for API health, prints URLs, opens browser
# - safe to run again: if release is already running, just opens the UI
# Local images: .\scripts\start-release.ps1 -ApiImage rgb-t-api:v1.0.0 -WebImage rgb-t-web:v1.0.0
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Fail([string]$message) {
    Write-Host ""
    Write-Host "[release] ERROR: $message" -ForegroundColor Red
    Write-Host ""
    exit 1
}

function Get-EnvValue([string]$path, [string]$key, [string]$fallback) {
    $line = Get-Content -Encoding UTF8 $path | Where-Object { $_ -match ("^" + [regex]::Escape($key) + "=") } | Select-Object -First 1
    if ($line) { return (($line -replace ("^" + [regex]::Escape($key) + "="), "")).Trim() }
    return $fallback
}

function Open-Web([string]$url) {
    if ($NoBrowser) { return }
    try { Start-Process $url | Out-Null } catch { }
}

Write-Host "============================================================"
Write-Host " RGB-T UAV Alert System - Release starter"
Write-Host "============================================================"

# ---------- 1. Docker / Compose preflight ----------
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Fail "Docker was not found. Install and start Docker Desktop first (WSL2 backend recommended)."
}
$oldEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& docker ps -q 2>$null | Out-Null
$dockerCode = $LASTEXITCODE
$ErrorActionPreference = $oldEap
if ($dockerCode -ne 0) {
    Fail "Docker daemon is not running. Start Docker Desktop, wait until it says 'Engine running', then run start.cmd again."
}
Write-Host "[release] Docker daemon: OK"

$oldEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$composeVersion = (& docker compose version 2>$null | Out-String).Trim()
$composeCode = $LASTEXITCODE
$ErrorActionPreference = $oldEap
if ($composeCode -ne 0 -or -not $composeVersion) {
    Fail "Docker Compose v2 was not found. Update Docker Desktop (it includes 'docker compose')."
}
Write-Host "[release] $composeVersion"

# ---------- 2. NVIDIA GPU preflight ----------
if (-not $SkipGpuCheck) {
    if (-not (Get-Command nvidia-smi -ErrorAction SilentlyContinue)) {
        Fail "NVIDIA GPU was not detected (nvidia-smi not found). This release needs an NVIDIA GPU + driver + Docker GPU support. For a CPU-only functional test, use -SkipGpuCheck and set DETECT_DEVICE=cpu / DETECT_HALF=false manually (slow)."
    }
    Write-Host "[release] NVIDIA GPU detected; Docker Desktop must expose it (WSL2 + NVIDIA driver)."
}

# ---------- 3. .env.release (create on first run / reject placeholders) ----------
$envPath = Join-Path $root $EnvFile
if (-not (Test-Path $envPath)) {
    if (-not (Test-Path ".env.release.example")) { Fail ".env.release.example is missing; run start.cmd from the extracted release folder." }
    Copy-Item ".env.release.example" $envPath
    $secret = ((New-Guid).ToString("N") + (New-Guid).ToString("N"))
    $dbPw = (New-Guid).ToString("N").Substring(0, 24)
    $adminPw = (New-Guid).ToString("N").Substring(0, 16)
    $text = Get-Content -Raw -Encoding UTF8 $envPath
    $text = $text -replace "(?m)^SECRET_KEY=.*$", "SECRET_KEY=$secret"
    $text = $text -replace "(?m)^POSTGRES_PASSWORD=.*$", "POSTGRES_PASSWORD=$dbPw"
    $text = $text -replace "(?m)^SEED_ADMIN_PASSWORD=.*$", "SEED_ADMIN_PASSWORD=$adminPw"
    # UTF-8 without BOM (Windows PowerShell 5.1 Set-Content adds a BOM by default)
    [System.IO.File]::WriteAllText($envPath, $text, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "[release] generated $EnvFile with random secrets."
    Write-Host ""
    Write-Host "  admin username: admin" -ForegroundColor Yellow
    Write-Host "  admin password: $adminPw   <-- save this for first login" -ForegroundColor Yellow
    Write-Host ""
}

$envText = Get-Content -Raw -Encoding UTF8 $envPath
if ($envText -match 'change-me-') {
    Write-Host "[release] ERROR: $EnvFile still contains change-me-* example placeholders." -ForegroundColor Red
    Write-Host "  Delete $EnvFile and run start.cmd again (it will create random secrets), or edit all placeholders."
    Write-Host "  If you already started once with placeholders, reset the release test data first:"
    Write-Host "    docker compose -f docker-compose.release.yml --env-file $EnvFile down -v"
    exit 1
}

if ($ApiImage) { $env:API_IMAGE = $ApiImage }
if ($WebImage) { $env:WEB_IMAGE = $WebImage }
$apiPort = Get-EnvValue $envPath "API_PORT" "17800"
$webPort = Get-EnvValue $envPath "WEB_PORT" "17880"
$apiUrl = "http://localhost:$apiPort"
$webUrl = "http://localhost:$webPort"

# ---------- 4. already running? just open it ----------
$oldEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
$runningServices = ((& docker compose -f docker-compose.release.yml --env-file $EnvFile ps --status running --services 2>$null) -join " ")
$ErrorActionPreference = $oldEap
if (($runningServices -match 'api') -and ($runningServices -match 'web')) {
    Write-Host "[release] release is already running."
    Write-Host "  Web: $webUrl"
    Write-Host "  API: $apiUrl/health   docs: $apiUrl/docs"
    Write-Host "  Stop it with stop.cmd (or: docker compose -f docker-compose.release.yml --env-file $EnvFile down)"
    Open-Web $webUrl
    exit 0
}

# ---------- 5. ports preflight (unless our own release is already running) ----------
foreach ($pair in @(@("API", $apiPort), @("Web", $webPort))) {
    $name = $pair[0]
    $port = [int]$pair[1]
    $used = $false
    try {
        $listeners = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue
        if ($listeners) { $used = $true }
    } catch { $used = $false }
    if ($used) {
        Write-Host "[release] ERROR: port $port ($name) is already in use." -ForegroundColor Red
        Write-Host "  If the dev stack is running, stop it first:  docker compose stop api web"
        Write-Host "  Check the listener:  netstat -ano | findstr :$port"
        exit 1
    }
}

# ---------- 6. start ----------
Write-Host "[release] starting containers (first run pulls the API image ~13GB; this can take a while)..." -ForegroundColor Cyan
$oldEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& docker compose -f docker-compose.release.yml --env-file $EnvFile up -d
$upCode = $LASTEXITCODE
$ErrorActionPreference = $oldEap
if ($upCode -ne 0) {
    Fail "docker compose up failed. Read the error above. If images cannot be pulled, check that the GHCR packages are Public or run 'docker login ghcr.io'."
}

Write-Host "[release] waiting for API health (model warmup takes tens of seconds on first start)..."
$healthy = $false
$deadline = (Get-Date).AddSeconds(150)
do {
    Start-Sleep -Seconds 2
    try {
        $h = Invoke-RestMethod -Uri "$apiUrl/health" -TimeoutSec 2
        if ($h.status -eq "ok") { $healthy = $true; break }
    } catch { }
} while ((Get-Date) -lt $deadline)

Write-Host ""
if ($healthy) {
    Write-Host "[release] READY" -ForegroundColor Green
} else {
    Write-Host "[release] API is still starting (health not OK after 150s). Check logs:" -ForegroundColor Yellow
    Write-Host "  docker compose -f docker-compose.release.yml --env-file $EnvFile logs -f api"
}
Write-Host "  Web:  $webUrl"
Write-Host "  API:  $apiUrl/health   docs: $apiUrl/docs"
Write-Host "  Logs: docker compose -f docker-compose.release.yml --env-file $EnvFile logs -f api"
Write-Host "  Stop: stop.cmd   (keeps data)   Reset data (DESTRUCTIVE): docker compose -f docker-compose.release.yml --env-file $EnvFile down -v"
Write-Host ""
if ($healthy) { Open-Web $webUrl }
