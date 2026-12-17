[CmdletBinding()]
param(
    [switch]$Force,
    [switch]$KeepOpen,
    [switch]$DryRun,
    [int]$TimeoutSeconds = 45
)

$ErrorActionPreference = 'Stop'

try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch {
    # Non-fatal if stdout is redirected in a host without a console handle
}

$TimeoutSeconds = [Math]::Max(5, [Math]::Min(300, $TimeoutSeconds))

# Resolve plugin and state paths dynamically (zero hardcoded usernames)
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PluginRoot = Split-Path -Parent $ScriptDir
$StateDir = Join-Path $PluginRoot '.state'
$CheckinStatePath = Join-Path $StateDir 'workbuddy_checkin.json'
$QuotaStatePath = Join-Path $StateDir 'workbuddy_quota.json'

$TodayLocal = (Get-Date).ToString('yyyy-MM-dd')
$CurrentMonthKey = (Get-Date).ToString('yyyy-MM')
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# Sensitive line filter: strictly ignore any log line containing credential/token/cookie keywords
$SensitiveLogPattern = '(?i)(password|token|secret|cookie|auth|Bearer)'

function Ensure-Directory {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        New-Item -ItemType Directory -Path $Path -Force | Out-Null
    }
}

function Read-JsonFileSafe {
    param([string]$Path)
    if (-not (Test-Path -LiteralPath $Path)) {
        return $null
    }
    try {
        $raw = [System.IO.File]::ReadAllText($Path, [System.Text.Encoding]::UTF8)
        if ($raw.Length -gt 0 -and [int]$raw[0] -eq 0xFEFF) {
            $raw = $raw.Substring(1)
        }
        $trimmed = $raw.Trim()
        if (-not $trimmed) { return $null }
        return ($trimmed | ConvertFrom-Json)
    } catch {
        return $null
    }
}

function Write-JsonFileAtomic {
    param(
        [string]$Path,
        [object]$Data
    )
    Ensure-Directory -Path (Split-Path -Parent $Path)
    $json = ConvertTo-Json -InputObject $Data -Depth 8
    $tmpPath = "$Path.tmp.$PID.$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
    try {
        [System.IO.File]::WriteAllText($tmpPath, ($json + "`n"), $Utf8NoBom)
        Move-Item -LiteralPath $tmpPath -Destination $Path -Force
    } catch {
        if (Test-Path -LiteralPath $tmpPath) {
            Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue
        }
        throw
    }
}

function Resolve-ShortcutTarget {
    param([string]$LnkPath)
    if (-not (Test-Path -LiteralPath $LnkPath)) { return $null }
    try {
        $shell = New-Object -ComObject WScript.Shell
        try {
            $sc = $shell.CreateShortcut($LnkPath)
            $target = $sc.TargetPath
            if ($target -and (Test-Path -LiteralPath $target) -and ($target -match '\.exe$')) {
                return $target
            }
        } finally {
            [void][System.Runtime.InteropServices.Marshal]::ReleaseComObject($shell)
        }
    } catch {
        return $null
    }
    return $null
}

function Find-WorkBuddyExecutable {
    # 1. Running process path (most reliable if already open)
    try {
        $running = Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue |
            Where-Object { $_.Path } |
            Select-Object -First 1
        if ($running -and (Test-Path -LiteralPath $running.Path)) {
            return $running.Path
        }
    } catch {}

    # 2. Windows Registry Uninstall keys (DisplayIcon / InstallLocation)
    $regRoots = @(
        'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
        'HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*'
    )
    foreach ($root in $regRoots) {
        try {
            $entries = Get-ItemProperty -Path $root -ErrorAction SilentlyContinue |
                Where-Object { $_.DisplayName -and ($_.DisplayName -match 'WorkBuddy') }
            foreach ($entry in $entries) {
                if ($entry.DisplayIcon) {
                    $candidate = ($entry.DisplayIcon -replace ',\s*-?\d+\s*$', '').Trim().Trim('"')
                    if ($candidate -and ($candidate -match '\.exe$') -and (Test-Path -LiteralPath $candidate)) {
                        return $candidate
                    }
                }
                if ($entry.InstallLocation) {
                    $loc = $entry.InstallLocation.Trim().Trim('"')
                    $candidate = Join-Path $loc 'WorkBuddy.exe'
                    if (Test-Path -LiteralPath $candidate) {
                        return $candidate
                    }
                }
            }
        } catch {}
    }

    # 3. Standard user/system installation locations
    $directCandidates = New-Object System.Collections.Generic.List[string]
    if ($env:LOCALAPPDATA) {
        $directCandidates.Add((Join-Path $env:LOCALAPPDATA 'Programs\WorkBuddy\WorkBuddy.exe'))
        $directCandidates.Add((Join-Path $env:LOCALAPPDATA 'WorkBuddy\WorkBuddy.exe'))
    }
    if ($env:ProgramFiles) {
        $directCandidates.Add((Join-Path $env:ProgramFiles 'WorkBuddy\WorkBuddy.exe'))
    }
    if (${env:ProgramFiles(x86)}) {
        $directCandidates.Add((Join-Path ${env:ProgramFiles(x86)} 'WorkBuddy\WorkBuddy.exe'))
    }
    try {
        $drives = Get-PSDrive -PSProvider FileSystem -ErrorAction SilentlyContinue |
            Where-Object { $_.Root -and (Test-Path -LiteralPath $_.Root) }
        foreach ($d in $drives) {
            $directCandidates.Add((Join-Path $d.Root 'LenovoSoftstore\Install\WorkBuddy\WorkBuddy.exe'))
        }
    } catch {}

    foreach ($cand in $directCandidates) {
        if ($cand -and (Test-Path -LiteralPath $cand)) {
            return $cand
        }
    }

    # 4. Desktop & Start Menu shortcuts (.lnk)
    $shortcutDirs = @(
        ([Environment]::GetFolderPath('Desktop')),
        ([Environment]::GetFolderPath('CommonDesktopDirectory'))
    )
    if ($env:APPDATA) {
        $shortcutDirs += (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')
    }
    if ($env:ProgramData) {
        $shortcutDirs += (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
    }

    foreach ($dir in $shortcutDirs) {
        if (-not $dir -or -not (Test-Path -LiteralPath $dir)) { continue }
        try {
            $lnks = Get-ChildItem -LiteralPath $dir -Filter '*WorkBuddy*.lnk' -Recurse -ErrorAction SilentlyContinue
            foreach ($lnk in $lnks) {
                $target = Resolve-ShortcutTarget -LnkPath $lnk.FullName
                if ($target) { return $target }
            }
        } catch {}
    }

    return $null
}

function Find-WorkBuddyMainLog {
    $candidates = @()
    if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA 'WorkBuddy\logs\main.log') }
    if ($env:APPDATA) { $candidates += (Join-Path $env:APPDATA 'WorkBuddy\logs\main.log') }
    foreach ($p in $candidates) {
        if ($p -and (Test-Path -LiteralPath $p)) { return $p }
    }
    return $null
}

function Read-SafeLogTailLines {
    param(
        [string]$Path,
        [int]$MaxLines = 600
    )
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) {
        return @()
    }
    $lines = New-Object System.Collections.Generic.List[string]
    try {
        $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
        try {
            # Seek near end (up to 512 KB) to stay fast on large logs
            $maxBytes = 512 * 1024
            if ($fs.Length -gt $maxBytes) {
                [void]$fs.Seek(($fs.Length - $maxBytes), [System.IO.SeekOrigin]::Begin)
            }
            $sr = New-Object System.IO.StreamReader($fs, [System.Text.Encoding]::UTF8, $true)
            try {
                if ($fs.Length -gt $maxBytes) {
                    [void]$sr.ReadLine() # discard partial first line
                }
                while (-not $sr.EndOfStream) {
                    $line = $sr.ReadLine()
                    if ($null -ne $line) {
                        $lines.Add($line)
                    }
                }
            } finally {
                $sr.Dispose()
            }
        } finally {
            $fs.Dispose()
        }
    } catch {
        return @()
    }

    if ($lines.Count -le $MaxLines) {
        return $lines.ToArray()
    }
    $start = $lines.Count - $MaxLines
    return ($lines.GetRange($start, $MaxLines)).ToArray()
}

function Get-TodayCheckinLogStatus {
    param(
        [string]$LogPath,
        [string]$TargetLocalDate,
        [Nullable[DateTimeOffset]]$SinceUtc = $null
    )
    $result = [ordered]@{
        foundTodayEntry  = $false
        todayCheckedIn   = $null
        claimedSinceMark = $false
        claimedCredit    = 0
        todayCredit      = 0
        streakDays       = 0
        uiState          = $null
        lastEventAtUtc   = $null
    }

    if (-not $LogPath) { return $result }

    $lines = Read-SafeLogTailLines -Path $LogPath -MaxLines 800
    foreach ($line in $lines) {
        if (-not $line) { continue }
        # Only inspect official [Checkin] status lines
        if ($line.IndexOf('[Checkin]', [System.StringComparison]::Ordinal) -lt 0) { continue }
        # Hard security filter: strictly ignore any sensitive line
        if ($line -match $SensitiveLogPattern) { continue }

        $obj = $null
        try {
            $obj = $line | ConvertFrom-Json
        } catch {
            continue
        }
        if (-not $obj -or -not $obj.timestamp -or -not $obj.message) { continue }

        $ts = $null
        try {
            if ($obj.timestamp -is [DateTime]) {
                $dt = [DateTime]$obj.timestamp
                if ($dt.Kind -eq [DateTimeKind]::Unspecified) {
                    $dt = [DateTime]::SpecifyKind($dt, [DateTimeKind]::Utc)
                }
                $ts = [DateTimeOffset]$dt
            } else {
                $ts = [DateTimeOffset]::Parse([string]$obj.timestamp, [System.Globalization.CultureInfo]::InvariantCulture)
            }
        } catch {
            continue
        }

        $entryLocalDate = $ts.ToLocalTime().ToString('yyyy-MM-dd')
        if ($entryLocalDate -ne $TargetLocalDate) { continue }

        $msgArr = @($obj.message)
        if ($msgArr.Count -lt 1) { continue }
        $tag = [string]$msgArr[0]
        $payload = if ($msgArr.Count -ge 2) { $msgArr[1] } else { $null }

        if ($tag -match 'fetchCheckinStatus success|refreshStatus -> active|claimDailyCheckin success|handleClaim applied local state') {
            $result.foundTodayEntry = $true
            $result.lastEventAtUtc = $ts.ToUniversalTime().ToString('o')
        }

        if ($payload) {
            if ($null -ne $payload.streak_days) {
                $result.streakDays = [int]$payload.streak_days
            }
            if ($null -ne $payload.today_credit) {
                $result.todayCredit = [double]$payload.today_credit
            }
            if ($null -ne $payload.uiState) {
                $result.uiState = [string]$payload.uiState
            }
            if ($null -ne $payload.today_checked_in) {
                $result.todayCheckedIn = [bool]$payload.today_checked_in
            }
            if ($tag -match 'claimDailyCheckin success|handleClaim applied local state') {
                $result.todayCheckedIn = $true
                if ($null -ne $payload.credit) {
                    $result.claimedCredit = [double]$payload.credit
                }
                if ($SinceUtc.HasValue -and ($ts -ge $SinceUtc.Value.AddSeconds(-3))) {
                    $result.claimedSinceMark = $true
                }
            }
        }
    }

    return $result
}

function Save-CheckinState {
    param(
        [object]$PrevState,
        [string]$Status,
        [bool]$TodayClaimed,
        [int]$StreakDays,
        [double]$CreditsAddedToday,
        [string]$Message
    )
    $nowIso = [DateTimeOffset]::UtcNow.ToString('o')

    $historyList = New-Object System.Collections.Generic.List[object]
    $historyList.Add([ordered]@{
        date         = $TodayLocal
        status       = $Status
        creditsAdded = $CreditsAddedToday
        streakDays   = $StreakDays
        at           = $nowIso
    })

    if ($PrevState -and $PrevState.history) {
        foreach ($item in @($PrevState.history)) {
            if ($historyList.Count -ge 30) { break }
            $historyList.Add([ordered]@{
                date         = [string]$item.date
                status       = [string]$item.status
                creditsAdded = if ($null -ne $item.creditsAdded) { [double]$item.creditsAdded } else { 0 }
                streakDays   = if ($null -ne $item.streakDays) { [int]$item.streakDays } else { 0 }
                at           = [string]$item.at
            })
        }
    }

    $stateObj = [ordered]@{
        lastDate          = $TodayLocal
        todayClaimed      = $TodayClaimed
        lastStatus        = $Status
        streakDays        = $StreakDays
        creditsAddedToday = $CreditsAddedToday
        lastRunAt         = $nowIso
        lastMessage       = $Message
        history           = [object[]]$historyList.ToArray()
    }

    Write-JsonFileAtomic -Path $CheckinStatePath -Data $stateObj
    return $stateObj
}

function Update-QuotaCheckinBonus {
    param(
        [double]$CreditsAddedToday
    )
    if ($CreditsAddedToday -le 0) {
        return [ordered]@{ updated = $false; reason = 'no_credits_added' }
    }

    $existing = Read-JsonFileSafe -Path $QuotaStatePath
    $quota = [ordered]@{}

    if ($existing) {
        foreach ($prop in $existing.PSObject.Properties) {
            $quota[$prop.Name] = $prop.Value
        }
    }

    # Auto-rollover if monthKey != current YYYY-MM
    $existingMonth = if ($quota.Contains('monthKey')) { [string]$quota['monthKey'] } else { '' }
    if ($existingMonth -ne $CurrentMonthKey) {
        $quota['monthKey'] = $CurrentMonthKey
        $quota['checkinBonus'] = 0
        $quota['lastCheckinBonusDate'] = ''
        if ($quota.Contains('usedThisMonth')) {
            $quota['usedThisMonth'] = 0
        }
    }

    if (-not $quota.Contains('checkinBonus') -or $null -eq $quota['checkinBonus']) {
        $quota['checkinBonus'] = 0
    }
    if (-not $quota.Contains('lastCheckinBonusDate')) {
        $quota['lastCheckinBonusDate'] = ''
    }

    # Idempotency guard: never double-count bonus on the same calendar day
    if ([string]$quota['lastCheckinBonusDate'] -eq $TodayLocal) {
        return [ordered]@{
            updated      = $false
            reason       = 'already_applied_today'
            checkinBonus = [double]$quota['checkinBonus']
        }
    }

    $newBonus = [Math]::Round(([double]$quota['checkinBonus'] + $CreditsAddedToday), 3)
    $quota['checkinBonus'] = $newBonus
    $quota['lastCheckinBonusDate'] = $TodayLocal
    $quota['updatedAt'] = [DateTimeOffset]::UtcNow.ToString('o')

    Write-JsonFileAtomic -Path $QuotaStatePath -Data $quota
    return [ordered]@{
        updated      = $true
        reason       = 'applied'
        monthKey     = $CurrentMonthKey
        creditsAdded = $CreditsAddedToday
        checkinBonus = $newBonus
    }
}

# Win32 helper for gentle non-activating restore ONLY if Electron minimized window has an empty UIA tree
function Ensure-Win32Helpers {
    if (-not ('WorkBuddyWin32' -as [type])) {
        Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WorkBuddyWin32 {
    [DllImport("user32.dll")]
    public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
}
"@
    }
}

function Initialize-UiaAssemblies {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
}

function Get-WorkBuddyWindowElements {
    $pids = @(Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
    if ($pids.Count -eq 0) { return @() }

    $elements = New-Object System.Collections.Generic.List[System.Windows.Automation.AutomationElement]
    $seenHandles = New-Object System.Collections.Generic.HashSet[long]

    # 1. Direct MainWindowHandle lookup
    $procs = @(Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })
    foreach ($p in $procs) {
        $h = $p.MainWindowHandle.ToInt64()
        if ($seenHandles.Add($h)) {
            try {
                $el = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
                if ($el) { $elements.Add($el) }
            } catch {}
        }
    }

    # 2. Top-level desktop children matching any WorkBuddy PID (catches popups/dialogs)
    try {
        $root = [System.Windows.Automation.AutomationElement]::RootElement
        $children = $root.FindAll([System.Windows.Automation.TreeScope]::Children, [System.Windows.Automation.Condition]::TrueCondition)
        for ($i = 0; $i -lt $children.Count; $i++) {
            $child = $children.Item($i)
            try {
                $pidVal = $child.Current.ProcessId
                if ($pids -contains $pidVal) {
                    $h = [long]$child.Current.NativeWindowHandle
                    if ($h -eq 0 -or $seenHandles.Add($h)) {
                        $elements.Add($child)
                    }
                }
            } catch {}
        }
    } catch {}

    return $elements.ToArray()
}

function Scan-UiaTree {
    param([System.Windows.Automation.AutomationElement[]]$Roots)

    $nodes = New-Object System.Collections.Generic.List[object]
    foreach ($root in $Roots) {
        if (-not $root) { continue }
        try {
            $desc = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
            for ($i = 0; $i -lt $desc.Count; $i++) {
                $el = $desc.Item($i)
                try {
                    $name = [string]$el.Current.Name
                    $help = [string]$el.Current.HelpText
                    $autoId = [string]$el.Current.AutomationId
                    $ctrlType = $el.Current.ControlType.ProgrammaticName
                    if (-not $name -and -not $help -and -not $autoId) { continue }
                    $nodes.Add([PSCustomObject]@{
                        Element     = $el
                        Name        = $name.Trim()
                        HelpText    = $help.Trim()
                        AutomationId = $autoId.Trim()
                        ControlType = $ctrlType
                        IsEnabled   = [bool]$el.Current.IsEnabled
                        IsOffscreen = [bool]$el.Current.IsOffscreen
                    })
                } catch {}
            }
        } catch {}
    }
    return $nodes.ToArray()
}

function Invoke-UiaElementSafely {
    param([System.Windows.Automation.AutomationElement]$Element)
    if (-not $Element) { return $false }

    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $current = $Element
    for ($depth = 0; $depth -lt 5 -and $null -ne $current; $depth++) {
        try {
            $invPattern = $null
            if ($current.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invPattern)) {
                ([System.Windows.Automation.InvokePattern]$invPattern).Invoke()
                return $true
            }
            $expPattern = $null
            if ($current.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$expPattern)) {
                ([System.Windows.Automation.ExpandCollapsePattern]$expPattern).Expand()
                return $true
            }
            $selPattern = $null
            if ($current.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selPattern)) {
                ([System.Windows.Automation.SelectionItemPattern]$selPattern).Select()
                return $true
            }
            $togPattern = $null
            if ($current.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$togPattern)) {
                ([System.Windows.Automation.TogglePattern]$togPattern).Toggle()
                return $true
            }
        } catch {
            # Continue walking up parent chain
        }
        try {
            $current = $walker.GetParent($current)
        } catch {
            break
        }
    }
    return $false
}

function Find-MatchingUiaNode {
    param(
        [object[]]$Nodes,
        [string[]]$Keywords,
        [switch]$PreferInteractive
    )
    foreach ($kw in $Keywords) {
        $matches = @($Nodes | Where-Object {
            ($_.Name -and $_.Name.Contains($kw)) -or
            ($_.HelpText -and $_.HelpText.Contains($kw))
        })
        if ($matches.Count -eq 0) { continue }

        if ($PreferInteractive) {
            $interactive = @($matches | Where-Object {
                $_.IsEnabled -and ($_.ControlType -match 'Button|MenuItem|ListItem|TabItem|Hyperlink|Custom')
            })
            if ($interactive.Count -gt 0) {
                return ($interactive | Sort-Object { $_.Name.Length } | Select-Object -First 1)
            }
        }
        return ($matches | Sort-Object { $_.Name.Length } | Select-Object -First 1)
    }
    return $null
}

function Close-LaunchedWorkBuddyProcesses {
    param([int[]]$PreExistingPids)

    $newProcs = @(Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue | Where-Object { $PreExistingPids -notcontains $_.Id })
    if ($newProcs.Count -eq 0) { return $true }

    foreach ($p in $newProcs) {
        if ($p.MainWindowHandle -ne [IntPtr]::Zero) {
            try { [void]$p.CloseMainWindow() } catch {}
        }
    }

    $deadline = (Get-Date).AddSeconds(3)
    while ((Get-Date) -lt $deadline) {
        $still = @(Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue | Where-Object { $PreExistingPids -notcontains $_.Id })
        if ($still.Count -eq 0) { return $true }
        Start-Sleep -Milliseconds 250
    }

    $lingering = @(Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue | Where-Object { $PreExistingPids -notcontains $_.Id })
    foreach ($p in $lingering) {
        try {
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        } catch {}
    }
    return $true
}

# ============================================================================
# MAIN EXECUTION FLOW
# ============================================================================
$prevState = Read-JsonFileSafe -Path $CheckinStatePath

# Step 1: Ultra-fast cache check (<100ms, zero flicker)
if ((-not $Force) -and (-not $DryRun) -and $prevState -and ($prevState.lastDate -eq $TodayLocal) -and ($prevState.todayClaimed -eq $true)) {
    $fastOut = [ordered]@{
        ok                = $true
        skipped           = $true
        lastDate          = [string]$prevState.lastDate
        todayClaimed      = $true
        lastStatus        = [string]$prevState.lastStatus
        streakDays        = if ($null -ne $prevState.streakDays) { [int]$prevState.streakDays } else { 0 }
        creditsAddedToday = if ($null -ne $prevState.creditsAddedToday) { [double]$prevState.creditsAddedToday } else { 0 }
        lastRunAt         = [string]$prevState.lastRunAt
        lastMessage       = '今日已完成签到（命中本地缓存，跳过启动）。'
    }
    Write-Output (ConvertTo-Json -InputObject $fastOut -Depth 6)
    exit 0
}

# Step 2: Detect whether WorkBuddy Desktop is already running
$existingPids = @(Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$wasRunning = $existingPids.Count -gt 0

# Step 3: Dynamically discover WorkBuddy.exe
$wbExe = Find-WorkBuddyExecutable
$mainLogPath = Find-WorkBuddyMainLog

# Step 4: DryRun diagnostic output (no launches, no file mutations)
if ($DryRun) {
    $logSnapshot = Get-TodayCheckinLogStatus -LogPath $mainLogPath -TargetLocalDate $TodayLocal
    $dryOut = [ordered]@{
        ok                  = $true
        dryRun              = $true
        today               = $TodayLocal
        executableFound     = [bool]$wbExe
        executablePath      = $wbExe
        wasRunning          = $wasRunning
        runningProcessCount = $existingPids.Count
        logPath             = $mainLogPath
        logTodaySummary     = $logSnapshot
        checkinStatePath    = $CheckinStatePath
        quotaStatePath      = $QuotaStatePath
        wouldSkipFastPath   = [bool]((-not $Force) -and $prevState -and ($prevState.lastDate -eq $TodayLocal) -and ($prevState.todayClaimed -eq $true))
        currentState        = $prevState
    }
    Write-Output (ConvertTo-Json -InputObject $dryOut -Depth 8)
    exit 0
}

if (-not $wbExe) {
    $msg = '未找到官方 WorkBuddy Desktop 可执行文件（WorkBuddy.exe），请确认已安装 WorkBuddy 客户端。'
    $saved = Save-CheckinState -PrevState $prevState -Status 'app_not_found' -TodayClaimed $false -StreakDays 0 -CreditsAddedToday 0 -Message $msg
    $outObj = [ordered]@{
        ok                = $false
        lastDate          = $saved.lastDate
        todayClaimed      = $saved.todayClaimed
        lastStatus        = $saved.lastStatus
        streakDays        = $saved.streakDays
        creditsAddedToday = $saved.creditsAddedToday
        lastRunAt         = $saved.lastRunAt
        lastMessage       = $saved.lastMessage
        wasRunning        = $wasRunning
        closedAfterRun    = $false
    }
    Write-Output (ConvertTo-Json -InputObject $outObj -Depth 6)
    exit 0
}

$launchedByUs = $false
$closedAfterRun = $false
$finalStatus = 'error'
$finalClaimed = $false
$finalStreak = if ($prevState -and $null -ne $prevState.streakDays) { [int]$prevState.streakDays } else { 0 }
$finalCredits = 0
$finalMessage = ''
$quotaUpdate = $null

$LoginCaptchaKeywords = @('扫码登录', '请登录', '验证码', '滑块', '安全验证', '人机验证')
$AlreadyClaimedKeywords = @('已签到', '今日已签', '今日已领取', '明日再来')
$ClaimButtonKeywords = @('领取今日礼包', '今日礼包', '立即签到', '签到领积分', '每日签到', '签到')
$MenuEntryKeywords = @('礼包', '福利', '个人中心', '头像')

try {
    Initialize-UiaAssemblies
    Ensure-Win32Helpers

    $runStartUtc = [DateTimeOffset]::UtcNow

    # Pre-check log if WorkBuddy was already running today
    if ($wasRunning -and $mainLogPath) {
        $preLog = Get-TodayCheckinLogStatus -LogPath $mainLogPath -TargetLocalDate $TodayLocal
        if ($preLog.foundTodayEntry -and ($preLog.todayCheckedIn -eq $true)) {
            $finalStatus = 'already_claimed'
            $finalClaimed = $true
            if ($preLog.streakDays -gt 0) { $finalStreak = $preLog.streakDays }
            $finalCredits = 0
            $finalMessage = "今日已签到（连续签到 $finalStreak 天，日志校验通过）。"
        }
    }

    if (-not $finalClaimed) {
        # Step 5: Launch WorkBuddy cleanly if not already running
        if (-not $wasRunning) {
            try {
                Start-Process -FilePath $wbExe -ArgumentList '--force-renderer-accessibility' -WindowStyle Minimized | Out-Null
                $launchedByUs = $true
            } catch {
                Start-Process -FilePath $wbExe -ArgumentList '--force-renderer-accessibility' | Out-Null
                $launchedByUs = $true
            }
        }

        $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
        $uiaNodes = @()
        $latestLog = $null
        $restoredOnce = $false
        $fallbackLaunched = $false

        while ((Get-Date) -lt $deadline) {
            if (-not $mainLogPath) { $mainLogPath = Find-WorkBuddyMainLog }
            if ($mainLogPath) {
                $latestLog = Get-TodayCheckinLogStatus -LogPath $mainLogPath -TargetLocalDate $TodayLocal -SinceUtc $runStartUtc
                if ($latestLog.streakDays -gt 0) { $finalStreak = $latestLog.streakDays }

                if ($latestLog.foundTodayEntry -and ($latestLog.todayCheckedIn -eq $true)) {
                    if ($latestLog.claimedSinceMark) {
                        $finalStatus = 'claimed'
                        $finalClaimed = $true
                        $finalCredits = if ($latestLog.claimedCredit -gt 0) { $latestLog.claimedCredit } elseif ($latestLog.todayCredit -gt 0) { $latestLog.todayCredit } else { 0 }
                        $finalMessage = "每日签到成功，获得 +$finalCredits 积分（连续签到 $finalStreak 天）。"
                    } else {
                        $finalStatus = 'already_claimed'
                        $finalClaimed = $true
                        $finalCredits = 0
                        $finalMessage = "今日已签到（连续签到 $finalStreak 天，日志校验通过）。"
                    }
                    break
                }
            }

            $winRoots = Get-WorkBuddyWindowElements
            if ($winRoots.Count -gt 0) {
                $uiaNodes = Scan-UiaTree -Roots $winRoots
                if ($uiaNodes.Count -gt 5) {
                    # Ready for UIA inspection (give Electron 1s if log hasn't reported today yet)
                    if ($latestLog -and $latestLog.foundTodayEntry) {
                        break
                    }
                    $elapsed = ([DateTimeOffset]::UtcNow - $runStartUtc).TotalSeconds
                    if ($elapsed -ge 6) {
                        break
                    }
                } elseif (-not $restoredOnce -and (([DateTimeOffset]::UtcNow - $runStartUtc).TotalSeconds -ge 6)) {
                    # Minimized Electron window may defer accessibility tree; gently show without stealing focus
                    foreach ($p in @(Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })) {
                        if ([WorkBuddyWin32]::IsIconic($p.MainWindowHandle)) {
                            [void][WorkBuddyWin32]::ShowWindow($p.MainWindowHandle, 4) # SW_SHOWNOACTIVATE
                            $restoredOnce = $true
                        }
                    }
                }
            } elseif ($launchedByUs -and (-not $fallbackLaunched) -and (([DateTimeOffset]::UtcNow - $runStartUtc).TotalSeconds -ge 12)) {
                $curProcs = @(Get-Process -Name 'WorkBuddy' -ErrorAction SilentlyContinue)
                if ($curProcs.Count -eq 0) {
                    Start-Process -FilePath $wbExe -ArgumentList '--force-renderer-accessibility' | Out-Null
                    $fallbackLaunched = $true
                }
            }

            Start-Sleep -Seconds 1
        }

        # Step 6: Inspect UIA Tree if not already settled by log
        if (-not $finalClaimed) {
            if ($uiaNodes.Count -eq 0) {
                $winRoots = Get-WorkBuddyWindowElements
                if ($winRoots.Count -gt 0) {
                    $uiaNodes = Scan-UiaTree -Roots $winRoots
                }
            }

            # 6a. Security compliance check: stop cleanly on Login / QR / CAPTCHA
            $alreadyNode = Find-MatchingUiaNode -Nodes $uiaNodes -Keywords $AlreadyClaimedKeywords
            $claimNode = Find-MatchingUiaNode -Nodes $uiaNodes -Keywords $ClaimButtonKeywords -PreferInteractive
            $loginNode = Find-MatchingUiaNode -Nodes $uiaNodes -Keywords $LoginCaptchaKeywords

            if ($loginNode -and (-not $alreadyNode) -and (-not $claimNode)) {
                $finalStatus = 'needs_user_action'
                $finalClaimed = $false
                $finalCredits = 0
                $finalMessage = "检测到登录或验证界面（$($loginNode.Name)），已安全停止，请手动登录 WorkBuddy 后重试。"
            } elseif ($alreadyNode) {
                $finalStatus = 'already_claimed'
                $finalClaimed = $true
                $finalCredits = 0
                $finalMessage = "今日已签到（界面检测到「$($alreadyNode.Name)」，连续签到 $finalStreak 天）。"
            } else {
                # 6b. If claim button not immediately visible on main canvas, open avatar/profile/gift menu via UIA
                if (-not $claimNode) {
                    $menuNode = Find-MatchingUiaNode -Nodes $uiaNodes -Keywords $MenuEntryKeywords -PreferInteractive
                    if ($menuNode) {
                        $invokedMenu = Invoke-UiaElementSafely -Element $menuNode.Element
                        if ($invokedMenu) {
                            Start-Sleep -Milliseconds 1500
                            $winRoots2 = Get-WorkBuddyWindowElements
                            $uiaNodes2 = Scan-UiaTree -Roots $winRoots2
                            $alreadyNode = Find-MatchingUiaNode -Nodes $uiaNodes2 -Keywords $AlreadyClaimedKeywords
                            $claimNode = Find-MatchingUiaNode -Nodes $uiaNodes2 -Keywords $ClaimButtonKeywords -PreferInteractive
                            if (-not $alreadyNode -and -not $claimNode) {
                                $loginNode2 = Find-MatchingUiaNode -Nodes $uiaNodes2 -Keywords $LoginCaptchaKeywords
                                if ($loginNode2) {
                                    $finalStatus = 'needs_user_action'
                                    $finalClaimed = $false
                                    $finalMessage = "检测到登录或验证界面（$($loginNode2.Name)），已安全停止。"
                                }
                            }
                        }
                    }
                }

                if ($alreadyNode) {
                    $finalStatus = 'already_claimed'
                    $finalClaimed = $true
                    $finalCredits = 0
                    $finalMessage = "今日已签到（菜单检测到「$($alreadyNode.Name)」，连续签到 $finalStreak 天）。"
                } elseif ($claimNode) {
                    $clickUtc = [DateTimeOffset]::UtcNow
                    $invoked = Invoke-UiaElementSafely -Element $claimNode.Element

                    if ($invoked) {
                        # Poll up to 4.5s (minimum 3s verification window) for claim confirmation
                        $verifyDeadline = (Get-Date).AddMilliseconds(4500)
                        $verifiedByLog = $false
                        $verifiedByUi = $false

                        Start-Sleep -Milliseconds 1500
                        while ((Get-Date) -lt $verifyDeadline) {
                            if (-not $mainLogPath) { $mainLogPath = Find-WorkBuddyMainLog }
                            if ($mainLogPath) {
                                $postLog = Get-TodayCheckinLogStatus -LogPath $mainLogPath -TargetLocalDate $TodayLocal -SinceUtc $clickUtc
                                if ($postLog.streakDays -gt 0) { $finalStreak = $postLog.streakDays }
                                if ($postLog.claimedSinceMark) {
                                    $verifiedByLog = $true
                                    $finalCredits = if ($postLog.claimedCredit -gt 0) { $postLog.claimedCredit } elseif ($postLog.todayCredit -gt 0) { $postLog.todayCredit } else { 0 }
                                    break
                                }
                                if ($postLog.foundTodayEntry -and ($postLog.todayCheckedIn -eq $true)) {
                                    $verifiedByLog = $true
                                    if ($postLog.todayCredit -gt 0) { $finalCredits = $postLog.todayCredit }
                                    break
                                }
                            }
                            Start-Sleep -Milliseconds 500
                        }

                        if (-not $verifiedByLog) {
                            $winRootsPost = Get-WorkBuddyWindowElements
                            $uiaNodesPost = Scan-UiaTree -Roots $winRootsPost
                            $postAlready = Find-MatchingUiaNode -Nodes $uiaNodesPost -Keywords $AlreadyClaimedKeywords
                            if ($postAlready) {
                                $verifiedByUi = $true
                                if ($latestLog -and $latestLog.todayCredit -gt 0) {
                                    $finalCredits = $latestLog.todayCredit
                                }
                            }
                        }

                        if ($verifiedByLog -or $verifiedByUi) {
                            $finalStatus = 'claimed'
                            $finalClaimed = $true
                            $creditText = if ($finalCredits -gt 0) { "+$finalCredits 积分" } else { '积分已到账' }
                            $finalMessage = "每日签到成功（$creditText，连续签到 $finalStreak 天）。"
                        } else {
                            $finalStatus = 'launched_no_button'
                            $finalClaimed = $false
                            $finalCredits = 0
                            $finalMessage = "已触发「$($claimNode.Name)」，但未能在超时内确认签到结果，请稍后复查。"
                        }
                    } else {
                        $finalStatus = 'launched_no_button'
                        $finalClaimed = $false
                        $finalCredits = 0
                        $finalMessage = "发现签到元素「$($claimNode.Name)」，但其不支持无鼠标 UIA 调用模式。"
                    }
                } elseif ($finalStatus -ne 'needs_user_action') {
                    # Final log fallback check before declaring launched_no_button
                    if (-not $mainLogPath) { $mainLogPath = Find-WorkBuddyMainLog }
                    $finalLog = Get-TodayCheckinLogStatus -LogPath $mainLogPath -TargetLocalDate $TodayLocal -SinceUtc $runStartUtc
                    if ($finalLog.streakDays -gt 0) { $finalStreak = $finalLog.streakDays }
                    if ($finalLog.foundTodayEntry -and ($finalLog.todayCheckedIn -eq $true)) {
                        if ($finalLog.claimedSinceMark) {
                            $finalStatus = 'claimed'
                            $finalClaimed = $true
                            $finalCredits = if ($finalLog.claimedCredit -gt 0) { $finalLog.claimedCredit } elseif ($finalLog.todayCredit -gt 0) { $finalLog.todayCredit } else { 0 }
                            $finalMessage = "每日签到成功，获得 +$finalCredits 积分（连续签到 $finalStreak 天）。"
                        } else {
                            $finalStatus = 'already_claimed'
                            $finalClaimed = $true
                            $finalCredits = 0
                            $finalMessage = "今日已签到（连续签到 $finalStreak 天，日志校验通过）。"
                        }
                    } else {
                        $finalStatus = 'launched_no_button'
                        $finalClaimed = $false
                        $finalCredits = 0
                        $finalMessage = '已启动 WorkBuddy Desktop，但当前界面未发现可点击的签到按钮。'
                    }
                }
            }
        }
    }

    # Update monthly quota bonus safely when credits were newly earned today
    if ($finalClaimed -and ($finalCredits -gt 0)) {
        $quotaUpdate = Update-QuotaCheckinBonus -CreditsAddedToday $finalCredits
    }
} catch {
    $finalStatus = 'error'
    $finalClaimed = $false
    $finalCredits = 0
    $finalMessage = "自动签到执行异常：$($_.Exception.Message)"
} finally {
    # Step 7: Auto-close WorkBuddy cleanly if it was NOT running beforehand
    if ($launchedByUs -and (-not $wasRunning) -and (-not $KeepOpen)) {
        try {
            $closedAfterRun = Close-LaunchedWorkBuddyProcesses -PreExistingPids $existingPids
        } catch {
            $closedAfterRun = $false
        }
    }
}

$savedState = Save-CheckinState `
    -PrevState $prevState `
    -Status $finalStatus `
    -TodayClaimed $finalClaimed `
    -StreakDays $finalStreak `
    -CreditsAddedToday $finalCredits `
    -Message $finalMessage

$output = [ordered]@{
    ok                = ($finalStatus -in @('claimed', 'already_claimed'))
    skipped           = $false
    lastDate          = $savedState.lastDate
    todayClaimed      = $savedState.todayClaimed
    lastStatus        = $savedState.lastStatus
    streakDays        = $savedState.streakDays
    creditsAddedToday = $savedState.creditsAddedToday
    lastRunAt         = $savedState.lastRunAt
    lastMessage       = $savedState.lastMessage
    wasRunning        = $wasRunning
    closedAfterRun    = $closedAfterRun
    quotaUpdate       = $quotaUpdate
}

Write-Output (ConvertTo-Json -InputObject $output -Depth 6)
exit 0
