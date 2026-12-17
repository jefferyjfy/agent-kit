[CmdletBinding()]
param(
    [ValidateSet('install', 'status', 'run', 'uninstall')]
    [string]$Action = 'status',
    [string]$DailyTime = '09:05',
    [int]$LogonDelaySeconds = 60
)

$ErrorActionPreference = 'Stop'

try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {}

$TaskName = 'WorkBuddy-Daily-AutoCheckin'
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$CheckinScriptPath = Join-Path $ScriptDir 'workbuddy_auto_checkin.ps1'

$LogonDelaySeconds = [Math]::Max(5, [Math]::Min(3600, $LogonDelaySeconds))

function Format-TaskDateTime {
    param([object]$Value)
    if ($null -eq $Value) { return $null }
    try {
        $dt = [DateTime]$Value
        # Windows Task Scheduler returns 1999-11-30 or Year <= 2000 for unset run times
        if ($dt.Year -le 2000) { return $null }
        return $dt.ToString('o')
    } catch {
        return $null
    }
}

function Get-CheckinTaskStatus {
    $task = $null
    try {
        $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    } catch {
        $task = $null
    }

    if (-not $task) {
        return [ordered]@{
            installed      = $false
            taskName       = $TaskName
            state          = 'NotInstalled'
            lastRunTime    = $null
            nextRunTime    = $null
            lastTaskResult = $null
            scriptPath     = $CheckinScriptPath
            scriptExists   = (Test-Path -LiteralPath $CheckinScriptPath)
        }
    }

    $info = $null
    try {
        $info = Get-ScheduledTaskInfo -TaskName $TaskName -ErrorAction SilentlyContinue
    } catch {
        $info = $null
    }

    return [ordered]@{
        installed      = $true
        taskName       = $TaskName
        state          = [string]$task.State
        lastRunTime    = if ($info) { Format-TaskDateTime -Value $info.LastRunTime } else { $null }
        nextRunTime    = if ($info) { Format-TaskDateTime -Value $info.NextRunTime } else { $null }
        lastTaskResult = if ($info) { [int]$info.LastTaskResult } else { $null }
        scriptPath     = $CheckinScriptPath
        scriptExists   = (Test-Path -LiteralPath $CheckinScriptPath)
    }
}

if ($Action -eq 'status') {
    $statusObj = Get-CheckinTaskStatus
    Write-Output (ConvertTo-Json -InputObject $statusObj -Depth 6)
    exit 0
}

if ($Action -eq 'run') {
    if (-not (Test-Path -LiteralPath $CheckinScriptPath)) {
        $errObj = [ordered]@{
            ok         = $false
            error      = "Check-in script not found: $CheckinScriptPath"
            scriptPath = $CheckinScriptPath
        }
        Write-Output (ConvertTo-Json -InputObject $errObj -Depth 4)
        exit 1
    }
    & $CheckinScriptPath
    exit $LASTEXITCODE
}

if ($Action -eq 'uninstall') {
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    $existed = [bool]$existing
    if ($existed) {
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    }
    $outObj = [ordered]@{
        ok          = $true
        action      = 'uninstall'
        taskName    = $TaskName
        existed     = $existed
        uninstalled = $true
        scriptPath  = $CheckinScriptPath
    }
    Write-Output (ConvertTo-Json -InputObject $outObj -Depth 4)
    exit 0
}

if ($Action -eq 'install') {
    if (-not (Test-Path -LiteralPath $CheckinScriptPath)) {
        $errObj = [ordered]@{
            ok         = $false
            action     = 'install'
            error      = "Check-in script not found: $CheckinScriptPath"
            scriptPath = $CheckinScriptPath
        }
        Write-Output (ConvertTo-Json -InputObject $errObj -Depth 4)
        exit 1
    }

    if ($DailyTime -notmatch '^\d{1,2}:\d{2}$') {
        throw "Invalid -DailyTime format '$DailyTime'. Expected HH:mm (e.g. 09:05)."
    }

    $currentUser = $env:USERNAME
    $triggerLogon = New-ScheduledTaskTrigger -AtLogOn -User $currentUser
    $triggerLogon.Delay = "PT${LogonDelaySeconds}S"

    $triggerDaily = New-ScheduledTaskTrigger -Daily -At $DailyTime

    $psArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$CheckinScriptPath`""
    $taskAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $psArgs

    $principal = New-ScheduledTaskPrincipal `
        -UserId $currentUser `
        -LogonType Interactive `
        -RunLevel Limited

    $settings = New-ScheduledTaskSettingsSet `
        -AllowStartIfOnBatteries `
        -DontStopIfGoingOnBatteries `
        -StartWhenAvailable `
        -ExecutionTimeLimit (New-TimeSpan -Minutes 3) `
        -MultipleInstances IgnoreNew

    $description = 'Runs WorkBuddy Desktop daily check-in via official Windows UI Automation on logon and daily catch-up, then closes WorkBuddy if it was not previously open.'

    Register-ScheduledTask `
        -TaskName $TaskName `
        -Trigger @($triggerLogon, $triggerDaily) `
        -Action $taskAction `
        -Principal $principal `
        -Settings $settings `
        -Description $description `
        -Force | Out-Null

    $after = Get-CheckinTaskStatus
    $after['ok'] = $true
    $after['action'] = 'install'
    $after['dailyTime'] = $DailyTime
    $after['logonDelaySeconds'] = $LogonDelaySeconds
    Write-Output (ConvertTo-Json -InputObject $after -Depth 6)
    exit 0
}
