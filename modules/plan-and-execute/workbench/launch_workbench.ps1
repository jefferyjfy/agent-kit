<#
.SYNOPSIS
    Silent single-instance launcher for Antigravity Parallel Workbench.
.DESCRIPTION
    Ensures the loopback-locked Parallel Workbench Node server (`workbench/server.mjs`)
    is running without flashing any console window, optionally creates the desktop
    shortcut, and opens the authenticated URL inside Jeffrey's existing default
    desktop Google Chrome profile (never `--user-data-dir`).
#>
[CmdletBinding()]
param(
    [int]$Port = 3095,
    [switch]$Restart,
    [switch]$NoOpen,
    [switch]$AppMode,
    [switch]$CreateDesktopShortcut,
    [string]$SessionId = ""
)

$ErrorActionPreference = 'Stop'
try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
} catch {
    # Ignore when stdout is not attached to a console
}

if ($Port -lt 1024 -or $Port -gt 65535) {
    throw "Invalid Port $Port (must be 1024..65535)."
}

$WorkbenchDir = $PSScriptRoot
$PluginRoot = Split-Path -Parent $WorkbenchDir
$StateDir = Join-Path $PluginRoot '.state'
$ServerScript = Join-Path $WorkbenchDir 'server.mjs'
$RuntimeFile = Join-Path $StateDir 'workbench_runtime.json'
$ScriptFullPath = $PSCommandPath

function Find-ChromeExe {
    $candidates = @(
        (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
        (Join-Path $env:LocalAppData 'Google\Chrome\Application\chrome.exe')
    )
    foreach ($c in $candidates) {
        if ($c -and (Test-Path -LiteralPath $c -PathType Leaf)) {
            return $c
        }
    }
    return $null
}

function Find-NodeExe {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd -and $cmd.Source -and (Test-Path -LiteralPath $cmd.Source -PathType Leaf)) {
        return $cmd.Source
    }
    $fallbacks = @(
        (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
        (Join-Path ${env:ProgramFiles(x86)} 'nodejs\node.exe'),
        (Join-Path $env:LocalAppData 'Programs\nodejs\node.exe')
    )
    foreach ($f in $fallbacks) {
        if ($f -and (Test-Path -LiteralPath $f -PathType Leaf)) {
            return $f
        }
    }
    throw "node.exe was not found in PATH or standard installation directories."
}

function Test-WorkbenchHealth {
    param([int]$TargetPort)
    try {
        $uri = "http://127.0.0.1:$TargetPort/healthz"
        $resp = Invoke-RestMethod -Uri $uri -Method Get -TimeoutSec 2 -ErrorAction Stop
        if ($resp -and $resp.ok -eq $true) {
            return $resp
        }
    } catch {
        return $null
    }
    return $null
}

function Read-WorkbenchRuntime {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return $null
    }
    try {
        $raw = Get-Content -LiteralPath $Path -Raw -Encoding UTF8
        if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
        return ($raw | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Stop-WorkbenchServerPid {
    param([int]$TargetPid)
    if ($TargetPid -le 0) { return }
    try {
        $proc = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId = $TargetPid" -ErrorAction SilentlyContinue
        if (-not $proc) { return }
        $cmdLine = [string]$proc.CommandLine
        if ($cmdLine -and ($cmdLine -match 'workbench[\\/]server\.mjs')) {
            & taskkill.exe /PID $TargetPid /T /F 2>$null | Out-Null
            Start-Sleep -Milliseconds 350
        }
    } catch {
        # Best-effort stop
    }
}

function New-WorkbenchDesktopShortcut {
    param(
        [string]$LauncherPath,
        [string]$WorkingDir,
        [string]$ChromeExePath
    )
    $desktopDir = [Environment]::GetFolderPath('Desktop')
    if ([string]::IsNullOrWhiteSpace($desktopDir) -or -not (Test-Path -LiteralPath $desktopDir)) {
        $desktopDir = Join-Path "C:\Users\$env:USERNAME" 'Desktop'
    }
    # Pure ASCII construction of Chinese prefix "启动" (U+542F U+52A8) for PS 5.1 BOM-free safety
    $launchPrefix = ([string][char]0x542F) + ([string][char]0x52A8)
    $shortcutName = "$launchPrefix Parallel Workbench.lnk"
    $shortcutPath = Join-Path $desktopDir $shortcutName

    $psExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $ws = New-Object -ComObject WScript.Shell
    $sc = $ws.CreateShortcut($shortcutPath)
    $sc.TargetPath = $psExe
    $sc.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$LauncherPath`" -AppMode"
    $sc.WorkingDirectory = $WorkingDir
    $sc.WindowStyle = 7
    $descSuffix = ([string][char]0x591A) + ([string][char]0x6A21) + ([string][char]0x578B) + ([string][char]0x5E73) + ([string][char]0x884C) + ([string][char]0x5DE5) + ([string][char]0x4F5C) + ([string][char]0x53F0)
    $sc.Description = "$launchPrefix Antigravity Parallel Workbench ($descSuffix)"
    if ($ChromeExePath -and (Test-Path -LiteralPath $ChromeExePath -PathType Leaf)) {
        $sc.IconLocation = "$ChromeExePath,0"
    } else {
        $sc.IconLocation = "$psExe,0"
    }
    $sc.Save()
    return $shortcutPath
}

function Start-SilentNodeServer {
    param(
        [string]$NodeExePath,
        [string]$ServerScriptPath,
        [int]$TargetPort,
        [string]$WorkingDir
    )
    if (-not (Test-Path -LiteralPath $ServerScriptPath -PathType Leaf)) {
        throw "Workbench server script not found: $ServerScriptPath"
    }
    $startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()
    $startup.ShowWindow = 0
    $cmdLine = "`"$NodeExePath`" `"$ServerScriptPath`" --port $TargetPort"
    $procClass = [wmiclass]'Win32_Process'
    $res = $procClass.Create($cmdLine, $WorkingDir, $startup)
    if (-not $res -or [int]$res.ReturnValue -ne 0) {
        $code = if ($res) { $res.ReturnValue } else { -1 }
        throw "Failed to spawn workbench server silently via WMI (ReturnValue=$code)."
    }
    return [int]$res.ProcessId
}

$chromeExe = Find-ChromeExe
$shortcutPathOut = ""
if ($CreateDesktopShortcut) {
    $shortcutPathOut = New-WorkbenchDesktopShortcut -LauncherPath $ScriptFullPath -WorkingDir $PluginRoot -ChromeExePath $chromeExe
}

$mutexName = 'Local\AntigravityParallelWorkbench'
$mutex = New-Object System.Threading.Mutex($false, $mutexName)
$hasHandle = $false

$serverPid = 0
$token = ""
$reused = $false

try {
    try {
        $hasHandle = $mutex.WaitOne(15000)
    } catch [System.Threading.AbandonedMutexException] {
        $hasHandle = $true
    }
    if (-not $hasHandle) {
        throw "Timed out waiting for Parallel Workbench launcher mutex."
    }

    if (-not (Test-Path -LiteralPath $StateDir)) {
        New-Item -ItemType Directory -Path $StateDir -Force | Out-Null
    }

    $health = Test-WorkbenchHealth -TargetPort $Port
    $runtime = Read-WorkbenchRuntime -Path $RuntimeFile

    $canReuse = (
        (-not $Restart) -and
        ($null -ne $health) -and
        ($null -ne $runtime) -and
        (-not [string]::IsNullOrWhiteSpace([string]$runtime.token)) -and
        ([int]$runtime.port -eq $Port) -and
        ([int]$runtime.pid -eq [int]$health.pid)
    )

    if ($canReuse) {
        $reused = $true
        $serverPid = [int]$health.pid
        $token = [string]$runtime.token
    } else {
        if ($Restart) {
            if ($runtime -and $runtime.pid) {
                Stop-WorkbenchServerPid -TargetPid ([int]$runtime.pid)
            }
            if ($health -and $health.pid -and ([int]$health.pid -ne [int]($runtime.pid))) {
                Stop-WorkbenchServerPid -TargetPid ([int]$health.pid)
            }
        } elseif ($health -and $health.pid) {
            # Server responded on $Port but runtime token file was missing/stale -> only stop if it's our workbench server
            Stop-WorkbenchServerPid -TargetPid ([int]$health.pid)
        }

        $nodeExe = Find-NodeExe
        $spawnedPid = Start-SilentNodeServer -NodeExePath $nodeExe -ServerScriptPath $ServerScript -TargetPort $Port -WorkingDir $PluginRoot

        $deadline = [DateTime]::UtcNow.AddSeconds(15)
        $readyHealth = $null
        $readyRuntime = $null
        while ([DateTime]::UtcNow -lt $deadline) {
            Start-Sleep -Milliseconds 200
            $h = Test-WorkbenchHealth -TargetPort $Port
            if ($h -and $h.ok -eq $true) {
                $rt = Read-WorkbenchRuntime -Path $RuntimeFile
                if ($rt -and (-not [string]::IsNullOrWhiteSpace([string]$rt.token)) -and ([int]$rt.pid -eq [int]$h.pid)) {
                    $readyHealth = $h
                    $readyRuntime = $rt
                    break
                }
            }
        }

        if (-not $readyHealth -or -not $readyRuntime) {
            throw "Parallel Workbench server (spawned pid=$spawnedPid) did not become healthy on 127.0.0.1:$Port within 15s."
        }

        $reused = $false
        $serverPid = [int]$readyHealth.pid
        $token = [string]$readyRuntime.token
    }
} finally {
    if ($hasHandle) {
        try { $mutex.ReleaseMutex() } catch {}
    }
    try { $mutex.Dispose() } catch {}
}

$targetUrl = "http://127.0.0.1:$Port/?token=$token"
if (-not [string]::IsNullOrWhiteSpace($SessionId)) {
    $encodedSid = [System.Uri]::EscapeDataString($SessionId.Trim())
    $targetUrl = "$targetUrl&session=$encodedSid"
}

if (-not $NoOpen) {
    if ($chromeExe) {
        if ($AppMode) {
            Start-Process -FilePath $chromeExe -ArgumentList @("--app=$targetUrl")
        } else {
            Start-Process -FilePath $chromeExe -ArgumentList @($targetUrl)
        }
    } else {
        Start-Process -FilePath $targetUrl
    }
}

# Crisp JSON output to stdout (deliberately omits raw secret launchToken)
$result = [ordered]@{
    ok              = $true
    url             = "http://127.0.0.1:$Port/"
    pid             = $serverPid
    port            = $Port
    reused          = $reused
    shortcutCreated = [bool]$CreateDesktopShortcut
}
if ($shortcutPathOut) {
    $result.shortcutPath = $shortcutPathOut
}
$result | ConvertTo-Json -Compress
