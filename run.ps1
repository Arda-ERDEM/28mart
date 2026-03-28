param(
  [ValidateSet("moon-sim", "mockup-sandbox", "api-server")]
  [string]$App = "moon-sim",

  [int]$Port = 5173,

  [string]$BasePath = "/",

  [switch]$SkipInstall,

  [switch]$OpenBrowser
)

$ErrorActionPreference = "Stop"

function Assert-Tool {
  param(
    [Parameter(Mandatory = $true)][string]$Name
  )

  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "'$Name' bulunamadi. Lutfen once kurun ve PATH'e ekleyin."
  }
}

function Run-MoonSim {
  param(
    [int]$RunPort,
    [string]$RunBasePath,
    [switch]$ShouldOpenBrowser
  )

  $env:PORT = "$RunPort"
  $env:BASE_PATH = $RunBasePath

  Write-Host "[run.ps1] moon-sim baslatiliyor -> http://localhost:$RunPort/" -ForegroundColor Cyan

  if ($ShouldOpenBrowser) {
    Start-Process "http://localhost:$RunPort/" | Out-Null
  }

  pnpm --filter @workspace/moon-sim run dev
}

function Run-MockupSandbox {
  Write-Host "[run.ps1] mockup-sandbox baslatiliyor" -ForegroundColor Cyan
  pnpm --filter @workspace/mockup-sandbox run dev
}

function Run-ApiServer {
  if (-not $env:NODE_ENV) {
    $env:NODE_ENV = "development"
  }

  Write-Host "[run.ps1] api-server baslatiliyor" -ForegroundColor Cyan
  pnpm --filter @workspace/api-server run dev
}

try {
  Set-Location -Path $PSScriptRoot

  Assert-Tool -Name pnpm

  if (-not $SkipInstall) {
    Write-Host "[run.ps1] Bagimliliklar kontrol ediliyor (pnpm install --ignore-scripts)..." -ForegroundColor Yellow
    pnpm install --ignore-scripts
  }

  switch ($App) {
    "moon-sim" {
      Run-MoonSim -RunPort $Port -RunBasePath $BasePath -ShouldOpenBrowser:$OpenBrowser
      break
    }
    "mockup-sandbox" {
      Run-MockupSandbox
      break
    }
    "api-server" {
      Run-ApiServer
      break
    }
    default {
      throw "Bilinmeyen uygulama: $App"
    }
  }
}
catch {
  Write-Host "[run.ps1] Hata: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
