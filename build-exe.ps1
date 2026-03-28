param(
  [switch]$SkipInstall
)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

if (-not (Get-Command pnpm -ErrorAction SilentlyContinue)) {
  throw "pnpm bulunamadi. Lutfen pnpm kurup tekrar deneyin."
}

if (-not $SkipInstall) {
  Write-Host "[build-exe.ps1] Bagimliliklar kontrol ediliyor..." -ForegroundColor Yellow
  pnpm install --ignore-scripts
}

Write-Host "[build-exe.ps1] EXE olusturuluyor..." -ForegroundColor Cyan
pnpm --filter @workspace/moon-sim-desktop run dist

Write-Host "[build-exe.ps1] Tamamlandi. EXE cikisi: release/" -ForegroundColor Green
