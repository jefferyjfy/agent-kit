param(
  [int]$Port = 3080,
  [switch]$Restart,
  [switch]$NoOpen,
  [switch]$AppMode
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$env:Path = "$machinePath;$userPath;$env:Path"

$pluginRoot = Split-Path -Parent $PSScriptRoot
$stateDir = Join-Path $pluginRoot '.state'
if (-not (Test-Path -LiteralPath $stateDir)) {
  New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
}

$runtimeFile = Join-Path $stateDir 'dsh_runtime.json'
$logFile = Join-Path $stateDir 'dsh_web.log'
$errFile = Join-Path $stateDir 'dsh_web.err.log'
$injectorMjs = Join-Path $pluginRoot 'server\dsh_sync_injector.mjs'
$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
$sharedPatch = Join-Path $dshHome 'antigravity-shared.patch.yml'
$legacyLauncherLog = Join-Path $dshHome 'launchers\dsh.log'

$nodeExe = (Get-Command node.exe -ErrorAction Stop).Source

# 1. Sync Antigravity superset MCPs + Skills + repair patchReload="startup"
$syncJsonRaw = & $nodeExe --input-type=module -e "const { syncAntigravitySupersetToDsh, resolveNativeDshLauncher } = await import(process.argv[1]); const sync = syncAntigravitySupersetToDsh(); const launcher = resolveNativeDshLauncher(); console.log(JSON.stringify({ sync, launcher }));" ("file:///" + ($injectorMjs -replace '\\','/'))
$syncInfo = $syncJsonRaw | ConvertFrom-Json
if (-not $syncInfo.launcher) {
  throw "未检测到本机 DeepSeek Harness (@deepseek-ai/dsh) 缓存或 pnpm 启动器。"
}

function Get-PortListenerPid([int]$TargetPort) {
  $conn = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($conn) { return [int]$conn.OwningProcess }
  return 0
}

function Extract-TokenFromLogs {
  foreach ($f in @($logFile, $legacyLauncherLog)) {
    if (Test-Path -LiteralPath $f) {
      $txt = Get-Content -LiteralPath $f -Raw -ErrorAction SilentlyContinue
      if ($txt) {
        $matches = [regex]::Matches($txt, "dsh web:\s+http://127\.0\.0\.1:$Port/\?token=([A-Za-z0-9_-]+)")
        if ($matches.Count -gt 0) {
          return $matches[$matches.Count - 1].Groups[1].Value
        }
      }
    }
  }
  if (Test-Path -LiteralPath $runtimeFile) {
    try {
      $rt = Get-Content -LiteralPath $runtimeFile -Raw | ConvertFrom-Json
      if ($rt.token) { return [string]$rt.token }
    } catch {}
  }
  return ""
}

function Test-DshHttp([int]$TargetPort) {
  try {
    $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$TargetPort/" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    return ($resp.StatusCode -ge 200 -and $resp.StatusCode -lt 500)
  } catch {
    $code = 0
    try { $code = [int]$_.Exception.Response.StatusCode } catch {}
    return ($code -eq 401 -or $code -eq 403 -or ($code -ge 200 -and $code -lt 500))
  }
}

function Open-InJeffreyChrome([string]$TargetUrl, [bool]$UseApp) {
  $chromeCandidates = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
  )
  $chromeExe = $chromeCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($chromeExe) {
    if ($UseApp) {
      Start-Process -FilePath $chromeExe -ArgumentList @("--app=$TargetUrl") | Out-Null
    } else {
      Start-Process -FilePath $chromeExe -ArgumentList @($TargetUrl) | Out-Null
    }
  } else {
    Start-Process $TargetUrl | Out-Null
  }
}

$mutex = [Threading.Mutex]::new($false, 'Local\AntigravityNativeDshLauncher')
$hasLock = $false
try {
  try { $hasLock = $mutex.WaitOne(15000) } catch [Threading.AbandonedMutexException] { $hasLock = $true }
  if (-not $hasLock) { throw "另一个 DeepSeek Harness 启动实例正在执行中。" }

  $existingPid = Get-PortListenerPid -TargetPort $Port
  $reused = $false
  $token = ""

  if ($existingPid -gt 0 -and -not $Restart) {
    $token = Extract-TokenFromLogs
    if ($token -and (Test-DshHttp -TargetPort $Port)) {
      $reused = $true
    }
  }

  if (-not $reused) {
    if ($existingPid -gt 0) {
      $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId=$existingPid" -ErrorAction SilentlyContinue
      if ($null -ne $procInfo -and $procInfo.CommandLine -match '(?i)(deepseek-ai|[\\/]\.dsh[\\/]|dsh)') {
        & "$env:SystemRoot\System32\taskkill.exe" /PID $existingPid /T /F 2>$null | Out-Null
        Start-Sleep -Milliseconds 800
      } else {
        throw "端口 $Port 已被其他非 DSH 进程占用 (PID $existingPid)。"
      }
    }

    if (Test-Path -LiteralPath $logFile) { Remove-Item -LiteralPath $logFile -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $errFile) { Remove-Item -LiteralPath $errFile -Force -ErrorAction SilentlyContinue }

    $argList = @()
    foreach ($a in $syncInfo.launcher.prefixArgs) { $argList += ('"{0}"' -f $a) }
    $argList += @('web', '--port', "$Port", '--no-open')
    if (Test-Path -LiteralPath $sharedPatch) {
      $argList += @('--patch', ('"{0}"' -f $sharedPatch))
    }

    $isCmd = $syncInfo.launcher.command -match '\.cmd$'
    if ($isCmd) {
      $cmdLine = ('""{0}" {1}"' -f $syncInfo.launcher.command, ($argList -join ' '))
      $proc = Start-Process -FilePath 'cmd.exe' `
        -ArgumentList @('/d', '/s', '/c', $cmdLine) `
        -RedirectStandardOutput $logFile `
        -RedirectStandardError $errFile `
        -WindowStyle Hidden `
        -PassThru
    } else {
      $proc = Start-Process -FilePath $syncInfo.launcher.command `
        -ArgumentList $argList `
        -RedirectStandardOutput $logFile `
        -RedirectStandardError $errFile `
        -WindowStyle Hidden `
        -PassThru
    }

    $deadline = (Get-Date).AddSeconds(45)
    while ((Get-Date) -lt $deadline) {
      if ($proc.HasExited) {
        $errTail = if (Test-Path -LiteralPath $errFile) { Get-Content -LiteralPath $errFile -Tail 20 | Out-String } else { "" }
        $outTail = if (Test-Path -LiteralPath $logFile) { Get-Content -LiteralPath $logFile -Tail 20 | Out-String } else { "" }
        throw "原生 DeepSeek Harness 启动退出 (code $($proc.ExitCode)): $errTail $outTail"
      }
      $token = Extract-TokenFromLogs
      if ($token -and (Test-DshHttp -TargetPort $Port)) {
        $existingPid = $proc.Id
        break
      }
      Start-Sleep -Milliseconds 400
    }

    if (-not $token) {
      throw "原生 DeepSeek Harness 在 45s 内未输出就绪地址，请检查 $logFile"
    }

    $rtObj = @{
      pid = $existingPid
      port = $Port
      token = $token
      url = "http://127.0.0.1:$Port/"
      startedAt = (Get-Date).ToString("o")
      sharedMcps = $syncInfo.sync.sharedMcpServers.Count
      skillRoots = $syncInfo.sync.skillRootCount
    }
    [System.IO.File]::WriteAllText($runtimeFile, ($rtObj | ConvertTo-Json -Depth 5), [System.Text.UTF8Encoding]::new($false))
  }

  $authUrl = "http://127.0.0.1:$Port/?token=$token"
  if (-not $NoOpen) {
    Open-InJeffreyChrome -TargetUrl $authUrl -UseApp ([bool]$AppMode)
  }

  Write-Output ((@{
    ok = $true
    pid = $existingPid
    port = $Port
    url = "http://127.0.0.1:$Port/"
    reused = $reused
    sharedMcpCount = $syncInfo.sync.sharedMcpServers.Count
    skillRootCount = $syncInfo.sync.skillRootCount
  }) | ConvertTo-Json -Compress)
} finally {
  if ($hasLock) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
