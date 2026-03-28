$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$startupDir = Join-Path $env:APPDATA "Microsoft\\Windows\\Start Menu\\Programs\\Startup"
$shortcutPath = Join-Path $startupDir "Moon Route Planner.lnk"

if (Test-Path $shortcutPath) {
  Remove-Item $shortcutPath -Force
  Write-Host "[uninstall-autostart.ps1] Autostart kaldirildi." -ForegroundColor Green
}
else {
  Write-Host "[uninstall-autostart.ps1] Autostart kisayolu zaten yok." -ForegroundColor Yellow
}
