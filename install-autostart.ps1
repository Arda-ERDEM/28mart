param(
  [string]$ExePath = ".\\release\\MoonRoutePlanner-0.1.0.exe"
)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$resolvedExe = Resolve-Path $ExePath -ErrorAction SilentlyContinue
if (-not $resolvedExe) {
  throw "EXE bulunamadi: $ExePath. Once .\\build-exe.ps1 calistirin."
}

$startupDir = Join-Path $env:APPDATA "Microsoft\\Windows\\Start Menu\\Programs\\Startup"
$shortcutPath = Join-Path $startupDir "Moon Route Planner.lnk"

$wshShell = New-Object -ComObject WScript.Shell
$shortcut = $wshShell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $resolvedExe.Path
$shortcut.WorkingDirectory = Split-Path $resolvedExe.Path
$shortcut.Description = "Moon Route Planner (auto start)"
$shortcut.Save()

Write-Host "[install-autostart.ps1] Autostart aktif: $shortcutPath" -ForegroundColor Green
