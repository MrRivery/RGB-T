param(
    [string]$EnvFile = ".env.release",
    [string]$ApiImage = "",
    [string]$WebImage = ""
)

# 启动 release 编排：
#   .\scripts\start-release.ps1
# 首次运行若没有 .env.release，会从示例生成并自动填入随机密钥/密码；
# 管理员密码会打印出来，请保存。已有 .env.release 则原样使用。
# 本地自建镜像：.\scripts\start-release.ps1 -ApiImage rgb-t-api:v1.0.0 -WebImage rgb-t-web:v1.0.0
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$envPath = Join-Path $root $EnvFile
if (-not (Test-Path $envPath)) {
    Copy-Item ".env.release.example" $envPath
    $secret = ((New-Guid).ToString("N") + (New-Guid).ToString("N"))
    $dbPw = (New-Guid).ToString("N").Substring(0, 24)
    $adminPw = (New-Guid).ToString("N").Substring(0, 16)
    $text = Get-Content -Raw -Encoding UTF8 $envPath
    $text = $text -replace "(?m)^SECRET_KEY=.*$", "SECRET_KEY=$secret"
    $text = $text -replace "(?m)^POSTGRES_PASSWORD=.*$", "POSTGRES_PASSWORD=$dbPw"
    $text = $text -replace "(?m)^SEED_ADMIN_PASSWORD=.*$", "SEED_ADMIN_PASSWORD=$adminPw"
    # 用 UTF-8 无 BOM 写回，兼容 Windows PowerShell 5.1 的 Set-Content（默认会加 BOM）
    [System.IO.File]::WriteAllText($envPath, $text, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "[release] generated $EnvFile with random secrets."
    Write-Host "[release] admin username: admin"
    Write-Host "[release] admin password: $adminPw   <-- save this"
}

$envText = Get-Content -Raw -Encoding UTF8 $envPath
if ($envText -match 'change-me-') {
    Write-Host "[release] ERROR: $EnvFile 还是示例占位值（change-me-...），不能直接启动。" -ForegroundColor Red
    Write-Host "  请删除 $EnvFile 后重新运行本脚本（会自动生成随机密钥/密码），或手动修改所有 change-me-*。"
    Write-Host "  若已用占位值启动过，先重置：docker compose -f docker-compose.release.yml --env-file $EnvFile down -v"
    exit 1
}

if ($ApiImage) { $env:API_IMAGE = $ApiImage }
if ($WebImage) { $env:WEB_IMAGE = $WebImage }

Write-Host "[release] starting containers..."
docker compose -f docker-compose.release.yml --env-file $EnvFile up -d
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed" }

Write-Host "[release] status:"
docker compose -f docker-compose.release.yml --env-file $EnvFile ps
Write-Host ""
Write-Host "[release] API:  http://localhost:17800  (docs: http://localhost:17800/docs)"
Write-Host "[release] Web:  http://localhost:17880"
Write-Host "[release] Logs: docker compose -f docker-compose.release.yml --env-file $EnvFile logs -f api"
