<#
.SYNOPSIS
  One-line Windows bootstrapper for jefferyjfy/agent-kit.
  Usage: irm https://raw.githubusercontent.com/jefferyjfy/agent-kit/main/bootstrap.ps1 | iex
#>
$ErrorActionPreference = "Stop"

$repoUrl = "https://github.com/jefferyjfy/agent-kit.git"
$kitDir  = Join-Path $env:USERPROFILE ".agent-kit-repo"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  throw "git is required. Install Git for Windows first: https://git-scm.com/download/win"
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js (>=20) is required. Install from: https://nodejs.org/"
}

if (Test-Path (Join-Path $kitDir ".git")) {
  Write-Host "🔄 Updating existing agent-kit clone at $kitDir ..." -ForegroundColor Cyan
  git -C $kitDir pull --ff-only
  if ($LASTEXITCODE -ne 0) { throw "git pull failed with exit code $LASTEXITCODE" }
} else {
  Write-Host "📦 Cloning $repoUrl -> $kitDir ..." -ForegroundColor Cyan
  git clone --depth 1 $repoUrl $kitDir
  if ($LASTEXITCODE -ne 0) { throw "git clone failed with exit code $LASTEXITCODE" }
}

Write-Host "⚡ Running cross-harness installer..." -ForegroundColor Green
node (Join-Path $kitDir "install.mjs") @args
exit $LASTEXITCODE
