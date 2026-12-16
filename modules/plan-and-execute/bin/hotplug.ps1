<#
.SYNOPSIS
  One-click Hot-Plug manager for the cross-harness Top-Right Todo Box plugin (Antigravity + Codex).
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File hotplug.ps1 -Mode enable
  powershell -ExecutionPolicy Bypass -File hotplug.ps1 -Mode disable
  powershell -ExecutionPolicy Bypass -File hotplug.ps1 -Mode status
#>
param(
    [ValidateSet("enable", "disable", "status")]
    [string]$Mode = "status"
)

$ErrorActionPreference = "Stop"
$pluginRoot  = Split-Path -Parent $PSScriptRoot
$stateDir    = Join-Path $pluginRoot ".state"
$stopFlag    = Join-Path $stateDir "hud_stop.flag"
$serverMjs   = Join-Path $PSScriptRoot "todo_mcp_server.mjs"
$hudScript   = Join-Path $PSScriptRoot "todo_hud.ps1"
$agyMcpJson  = Join-Path $pluginRoot "mcp_config.json"
$codexToml   = Join-Path $env:USERPROFILE ".codex\config.toml"

if (-not (Test-Path $stateDir)) {
    New-Item -ItemType Directory -Force -Path $stateDir | Out-Null
}

function Remove-CodexTodoBlock([string]$raw) {
    # Remove [mcp_servers.plan_and_execute_todo] section cleanly up to next [section] or EOF
    return [regex]::Replace($raw, '(?ms)\r?\n?\[mcp_servers\.plan_and_execute_todo\][^\[]*', '')
}

if ($Mode -eq "enable") {
    if (Test-Path $stopFlag) { Remove-Item $stopFlag -Force }

    # 1. Antigravity mcp_config.json using resolved $serverMjs path (Windows-safe)
    @{
        mcpServers = @{
            todo = @{
                command = "node"
                args    = @($serverMjs)
            }
        }
    } | ConvertTo-Json -Depth 4 | Set-Content -Path $agyMcpJson -Encoding UTF8

    # 2. Idempotently mount into Codex config.toml using system node (zero coupling to WindowsApps version path)
    if (Test-Path $codexToml) {
        $raw = Get-Content $codexToml -Raw -Encoding UTF8
        $cleaned = (Remove-CodexTodoBlock $raw).TrimEnd()
        $escapedPath = $serverMjs
        $block = @"


[mcp_servers.plan_and_execute_todo]
command = "node"
args = ['$escapedPath']
startup_timeout_sec = 15
"@
        Set-Content -Path $codexToml -Value ($cleaned + $block + "`r`n") -Encoding UTF8
    }

    # 3. Launch Top-Right Floating HUD via classic WMI Win32_Process.Create + Win32_ProcessStartup (ShowWindow=0 prevents Windows Terminal flash!)
    $cmd = "powershell.exe -STA -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$hudScript`" -StateDir `"$stateDir`""
    $si = ([wmiclass]"Win32_ProcessStartup").CreateInstance()
    $si.ShowWindow = [uint16]0
    $wmiRes = ([wmiclass]"Win32_Process").Create($cmd, $null, $si)
    Write-Output "[hotplug] HUD Launch ReturnValue=$($wmiRes.ReturnValue) PID=$($wmiRes.ProcessId)"

    Write-Output "[hotplug] ENABLED: Top-Right Todo Box is active on BOTH Antigravity and Codex."
}
elseif ($Mode -eq "disable") {
    # 1. Signal running HUD process to exit cleanly within 250ms
    "stopped $(Get-Date -Format o)" | Set-Content -Path $stopFlag -Encoding UTF8

    # 2. Unmount from Codex config.toml cleanly
    if (Test-Path $codexToml) {
        $raw = Get-Content $codexToml -Raw -Encoding UTF8
        $cleaned = (Remove-CodexTodoBlock $raw).TrimEnd() + "`r`n"
        Set-Content -Path $codexToml -Value $cleaned -Encoding UTF8
    }

    Write-Output "[hotplug] DISABLED: Top-Right HUD stopped cleanly and unmounted from Codex. (Toggle Antigravity side in Customizations -> plan-and-execute)"
}
else {
    $hudStopped = Test-Path $stopFlag
    $codexMounted = (Test-Path $codexToml) -and (Select-String -Path $codexToml -Pattern '\[mcp_servers\.plan_and_execute_todo\]' -Quiet)
    Write-Output "[hotplug] STATUS -> HUD Active Allowed: $(-not $hudStopped) | Mounted in Codex config.toml: $codexMounted | Plugin Root: $pluginRoot"
}
