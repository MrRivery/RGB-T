param(
    [string]$Version = "v1.0.0",
    [string]$Registry = "ghcr.io/susansoucia",
    [switch]$Push,
    [switch]$Cpu
)

# 构建 release 镜像并打上 GHCR 标签。
# 用法：
#   .\scripts\build-release.ps1                       # 本地构建 GPU 版（不推送）
#   .\scripts\build-release.ps1 -Push                 # 构建并推 GHCR
#   .\scripts\build-release.ps1 -Cpu                  # CPU 版（仅兼容/无 GPU 测试）
# 推送前：echo $env:GH_TOKEN | docker login ghcr.io -u <github-user> --password-stdin
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$torchIndex = if ($Cpu) { "cpu" } else { "cu126" }
$apiTag = "$Registry/rgb-t-api:$Version"
$webTag = "$Registry/rgb-t-web:$Version"

Write-Host "[release] build API ($torchIndex) -> $apiTag"
docker build -f docker/backend.Dockerfile --target release --build-arg TORCH_INDEX=$torchIndex -t $apiTag .
if ($LASTEXITCODE -ne 0) { throw "API image build failed" }

Write-Host "[release] build web -> $webTag"
docker build -f docker/web.release.Dockerfile -t $webTag .
if ($LASTEXITCODE -ne 0) { throw "Web image build failed" }

Write-Host "[release] built:"
Write-Host "  $apiTag"
Write-Host "  $webTag"

if ($Push) {
    Write-Host "[release] pushing to registry..."
    docker push $apiTag
    if ($LASTEXITCODE -ne 0) { throw "API image push failed" }
    docker push $webTag
    if ($LASTEXITCODE -ne 0) { throw "Web image push failed" }
    Write-Host "[release] pushed. Next: create GitHub Release with tag $Version, attach docker-compose.release.yml and .env.release.example."
} else {
    Write-Host "[release] local only. Use start-release.ps1 -ApiImage $apiTag -WebImage $webTag to run."
}
