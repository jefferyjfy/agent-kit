<#
.SYNOPSIS
  Tri-Model Orchestra v4.0 Sub-Agent Slot Pool, Smart Reuse Dispatcher, Quota Router, Watcher & Cleaner.
  - Persistent per-parent Slot Pool (.state/subagent_pool.json) modeled after Claude Code persistent subagent reuse.
  - `-Action dispatch -Slot <slot>`: Automatically REUSES a warm IDLE sub-agent in the same scenario,
    AUTO-ROTATES with compact handoff summary when context exceeds thresholds (MaxTurns / MaxTranscriptKB),
    or SPAWNS fresh/parallel workers when needed.
  - `-Action pool`: Inspects live slot health, turn counts, and transcript sizes.
  - `-Action wait`: Zero-polling OS FileSystemWatcher with turn-baseline tracking so Turn 2+ reused sessions
    never exit prematurely on stale IDLE status.
#>
param(
    [ValidateSet("dispatch", "spawn", "followup", "pool", "wait", "collect", "quota", "route-check", "clean", "clean-all")]
    [string]$Action = "spawn",
    [string]$Role = "SubAgent",
    [string]$Slot = "",
    [string]$Title = "",
    [string]$TaskPrompt = "",
    [string]$TargetConversationId = "",
    [string]$MainConversationId = "",
    [ValidateSet("auto", "gemini", "claude")]
    [string]$Engine = "auto",
    [ValidateSet("general", "recon", "build", "review", "verify", "writing", "web_search")]
    [string]$TaskType = "general",
    [string]$Model = "",
    [ValidateSet("isolated")]
    [string]$Scope = "isolated",
    [switch]$Fresh,
    [int]$RetryCount = 0,
    [int]$FileCount = 0,
    [int]$MaxTurns = 6,
    [int]$MaxTranscriptKB = 220,
    [int]$TimeoutSeconds = 420
)

$ErrorActionPreference = "Stop"
try { [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false) } catch {}
$addr = $env:ANTIGRAVITY_LS_ADDRESS
$csrf = $env:ANTIGRAVITY_CSRF_TOKEN
$mainConv = if ($MainConversationId) { $MainConversationId } else { $env:ANTIGRAVITY_CONVERSATION_ID }
$agentApiExe = $env:ANTIGRAVITY_AGENTAPI_EXE
$workspaceDir = (Get-Location).Path
$pluginRoot = Split-Path -Parent $PSScriptRoot
$stateDir = Join-Path $pluginRoot ".state"
$poolFile = Join-Path $stateDir "subagent_pool.json"
$regFile = Join-Path $stateDir "pending_subagents.json"
$rolesFile = Join-Path $stateDir "orchestra_roles.json"
$aggregatorMjs = Join-Path $PSScriptRoot "usage_aggregator.mjs"

if (-not (Test-Path $stateDir)) {
    New-Item -ItemType Directory -Path $stateDir -Force | Out-Null
}

if (-not $addr -or -not $csrf) {
    throw "ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN not present in environment."
}

$hdrs = @{
    "Content-Type"             = "application/json; charset=utf-8"
    "Connect-Protocol-Version" = "1"
    "x-antigravity-csrf-token" = "$csrf"
    "x-codeium-csrf-token"     = "$csrf"
}

$utf8NoBom = New-Object System.Text.UTF8Encoding($false)
$chTri = [char]0x25B8     # ▸
$chDot = [char]0x00B7     # ·
$chEllipsis = [char]0x2026 # …

function Invoke-ConvRpc([string]$Method, [hashtable]$BodyObj) {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($BodyObj | ConvertTo-Json -Depth 10))
    return Invoke-RestMethod -Uri "http://$addr/product.v1.ConversationService/$Method" -Method Post -Headers $hdrs -Body $bytes
}

function Write-JsonAtomic([string]$Path, $Obj, [int]$Depth = 10) {
    $tmp = "$Path.tmp-$PID-$([Guid]::NewGuid().ToString('N').Substring(0,6))"
    $json = $Obj | ConvertTo-Json -Depth $Depth
    [System.IO.File]::WriteAllText($tmp, $json, $utf8NoBom)
    Move-Item -Path $tmp -Destination $Path -Force
}

function Get-UsageSnapshotObj {
    if (Test-Path $aggregatorMjs) {
        try {
            $raw = & node $aggregatorMjs 2>$null
            if ($LASTEXITCODE -eq 0 -and $raw) {
                return (($raw -join "`n") | ConvertFrom-Json)
            }
        } catch {}
    }
    return $null
}

$MODEL_ALIASES = @{
    # Claude 5.5 family (Antigravity native independent quota pool)
    "opus"                    = @{ slug = "claude-opus-5-5-high";     engine = "claude"; badge = "Claude Opus 5.5" }
    "opus-high"               = @{ slug = "claude-opus-5-5-high";     engine = "claude"; badge = "Claude Opus 5.5" }
    "opus-medium"             = @{ slug = "claude-opus-5-5-medium";   engine = "claude"; badge = "Claude Opus 5.5 Med" }
    "opus-low"                = @{ slug = "claude-opus-5-5-low";      engine = "claude"; badge = "Claude Opus 5.5 Low" }
    "claude-opus"             = @{ slug = "claude-opus-5-5-high";     engine = "claude"; badge = "Claude Opus 5.5" }
    "claude-opus-5-5"         = @{ slug = "claude-opus-5-5-high";     engine = "claude"; badge = "Claude Opus 5.5" }
    "claude-opus-5-5-high"    = @{ slug = "claude-opus-5-5-high";     engine = "claude"; badge = "Claude Opus 5.5" }
    "claude-opus-5-5-medium"  = @{ slug = "claude-opus-5-5-medium";   engine = "claude"; badge = "Claude Opus 5.5 Med" }
    "claude-opus-5-5-low"     = @{ slug = "claude-opus-5-5-low";      engine = "claude"; badge = "Claude Opus 5.5 Low" }
    "sonnet"                  = @{ slug = "claude-sonnet-5-5-high";   engine = "claude"; badge = "Claude Sonnet 5.5" }
    "sonnet-high"             = @{ slug = "claude-sonnet-5-5-high";   engine = "claude"; badge = "Claude Sonnet 5.5" }
    "sonnet-medium"           = @{ slug = "claude-sonnet-5-5-medium"; engine = "claude"; badge = "Claude Sonnet 5.5 Med" }
    "sonnet-low"              = @{ slug = "claude-sonnet-5-5-low";    engine = "claude"; badge = "Claude Sonnet 5.5 Low" }
    "claude-sonnet"           = @{ slug = "claude-sonnet-5-5-high";   engine = "claude"; badge = "Claude Sonnet 5.5" }
    "claude-sonnet-5-5"       = @{ slug = "claude-sonnet-5-5-high";   engine = "claude"; badge = "Claude Sonnet 5.5" }
    "claude-sonnet-5-5-high"  = @{ slug = "claude-sonnet-5-5-high";   engine = "claude"; badge = "Claude Sonnet 5.5" }
    "claude-sonnet-5-5-medium"= @{ slug = "claude-sonnet-5-5-medium"; engine = "claude"; badge = "Claude Sonnet 5.5 Med" }
    "claude-sonnet-5-5-low"   = @{ slug = "claude-sonnet-5-5-low";    engine = "claude"; badge = "Claude Sonnet 5.5 Low" }
    "claude"                  = @{ slug = "claude-sonnet-5-5-high";   engine = "claude"; badge = "Claude Sonnet 5.5" }
    # Gemini 4 family (Google AI Ultra pool)
    "neon"                    = @{ slug = "gemini-4-neon-high";       engine = "gemini"; badge = "Gemini 4 Neon" }
    "gemini-4-neon"           = @{ slug = "gemini-4-neon-high";       engine = "gemini"; badge = "Gemini 4 Neon" }
    "gemini-4-neon-high"      = @{ slug = "gemini-4-neon-high";       engine = "gemini"; badge = "Gemini 4 Neon High" }
    "neon-xhigh"              = @{ slug = "gemini-4-neon-xhigh";      engine = "gemini"; badge = "Gemini 4 Neon XHigh" }
    "gemini-4-neon-xhigh"     = @{ slug = "gemini-4-neon-xhigh";      engine = "gemini"; badge = "Gemini 4 Neon XHigh" }
    "neon-medium"             = @{ slug = "gemini-4-neon-medium";     engine = "gemini"; badge = "Gemini 4 Neon Med" }
    "gemini-4-neon-medium"    = @{ slug = "gemini-4-neon-medium";     engine = "gemini"; badge = "Gemini 4 Neon Med" }
    "gemini-4-neon-low"       = @{ slug = "gemini-4-neon-low";        engine = "gemini"; badge = "Gemini 4 Neon Low" }
    "carbon"                  = @{ slug = "gemini-4-carbon-high";     engine = "gemini"; badge = "Gemini 4 Carbon" }
    "gemini-4-carbon"         = @{ slug = "gemini-4-carbon-high";     engine = "gemini"; badge = "Gemini 4 Carbon" }
    "gemini-4-carbon-high"    = @{ slug = "gemini-4-carbon-high";     engine = "gemini"; badge = "Gemini 4 Carbon High" }
    "carbon-medium"           = @{ slug = "gemini-4-carbon-medium";   engine = "gemini"; badge = "Gemini 4 Carbon Med" }
    "gemini-4-carbon-medium"  = @{ slug = "gemini-4-carbon-medium";   engine = "gemini"; badge = "Gemini 4 Carbon Med" }
    "gemini-4-carbon-low"     = @{ slug = "gemini-4-carbon-low";      engine = "gemini"; badge = "Gemini 4 Carbon Low" }
    "hydrogen"                = @{ slug = "gemini-4-hydrogen-high";   engine = "gemini"; badge = "Gemini 4 Hydrogen" }
    "gemini-4-hydrogen"       = @{ slug = "gemini-4-hydrogen-high";   engine = "gemini"; badge = "Gemini 4 Hydrogen" }
    "gemini-4-hydrogen-high"  = @{ slug = "gemini-4-hydrogen-high";   engine = "gemini"; badge = "Gemini 4 Hydrogen High" }
    "gemini-4-hydrogen-xhigh" = @{ slug = "gemini-4-hydrogen-xhigh";  engine = "gemini"; badge = "Gemini 4 Hydrogen XHigh" }
    "hydrogen-medium"         = @{ slug = "gemini-4-hydrogen-medium"; engine = "gemini"; badge = "Gemini 4 Hydrogen Med" }
    "gemini-4-hydrogen-medium"= @{ slug = "gemini-4-hydrogen-medium"; engine = "gemini"; badge = "Gemini 4 Hydrogen Med" }
    "gemini-4-hydrogen-low"   = @{ slug = "gemini-4-hydrogen-low";    engine = "gemini"; badge = "Gemini 4 Hydrogen Low" }
    "flash"                   = @{ slug = "flash";                    engine = "gemini"; badge = "Gemini Flash" }
    "flash_lite"              = @{ slug = "flash_lite";               engine = "gemini"; badge = "Gemini Flash Lite" }
    "pro"                     = @{ slug = "pro";                      engine = "gemini"; badge = "Gemini Pro" }
}

function Load-OrchestraRoles {
    $defaults = @{
        light                 = "gemini-4-hydrogen-high"
        primary               = "gemini-4-neon-high"
        escalation            = "claude-opus-5-5-high"
        executor              = "codex-plus"
        webSearch             = "workbuddy:deepseek-v4.1-flash-low"
        autoEscalate          = $true
        escalateFailThreshold = 2
        escalateFileThreshold = 5
    }
    if (Test-Path $rolesFile) {
        try {
            $parsed = [System.IO.File]::ReadAllText($rolesFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            if ($parsed) {
                foreach ($k in @("light", "primary", "escalation", "executor", "webSearch")) {
                    if ($parsed.$k) { $defaults[$k] = [string]$parsed.$k }
                }
                if ($null -ne $parsed.autoEscalate) { $defaults["autoEscalate"] = [bool]$parsed.autoEscalate }
                if ($null -ne $parsed.escalateFailThreshold) { $defaults["escalateFailThreshold"] = [int]$parsed.escalateFailThreshold }
                if ($null -ne $parsed.escalateFileThreshold) { $defaults["escalateFileThreshold"] = [int]$parsed.escalateFileThreshold }
            }
        } catch {}
    }
    return $defaults
}

function Lookup-ModelAlias([string]$slugOrAlias) {
    $raw = ([string]$slugOrAlias).Trim()
    $key = $raw.ToLower()
    if ($key.StartsWith("workbuddy:")) {
        $wbRest = $raw.Substring(10)
        return @{ slug = $raw; engine = "workbuddy"; badge = "WorkBuddy ($wbRest)"; dispatchVia = "workbuddy_mcp" }
    }
    if ($key -eq "codex-plus") {
        return @{ slug = "codex-plus"; engine = "codex"; badge = "Codex Plus"; dispatchVia = "codex_mcp" }
    }
    if ($key -eq "disabled") {
        return @{ slug = "disabled"; engine = "disabled"; badge = "Disabled"; dispatchVia = "none" }
    }
    if ($MODEL_ALIASES.ContainsKey($key)) {
        $base = $MODEL_ALIASES[$key]
        return @{ slug = $base.slug; engine = $base.engine; badge = $base.badge; dispatchVia = "antigravity_sidebar" }
    }
    $inferredEngine = if ($key -imatch "claude|M40[0-5]") { "claude" } else { "gemini" }
    $inferredBadge  = if ($inferredEngine -eq "claude") { "Claude 5.5 ($raw)" } else { "Gemini ($raw)" }
    return @{ slug = $raw; engine = $inferredEngine; badge = $inferredBadge; dispatchVia = "antigravity_sidebar" }
}

function Resolve-EngineAndModel([string]$reqEngine, [string]$reqModel, [string]$reqTaskType, [int]$reqRetries = 0, [int]$reqFiles = 0) {
    if ($reqModel -and $reqModel -ne "auto") {
        $candidate = Lookup-ModelAlias $reqModel
        if ($reqEngine -eq "claude" -and $candidate.engine -ne "claude") {
            $pick = $(if ($reqTaskType -in @("build", "review")) { Lookup-ModelAlias "opus" } else { Lookup-ModelAlias "sonnet" })
            $pick["rule"] = "explicit-engine-claude"
            return $pick
        }
        if ($reqEngine -eq "gemini" -and $candidate.engine -ne "gemini") {
            $pick = $(if ($reqTaskType -in @("recon", "verify")) { Lookup-ModelAlias "hydrogen" } else { Lookup-ModelAlias "neon" })
            $pick["rule"] = "explicit-engine-gemini"
            return $pick
        }
        $candidate["rule"] = "explicit-model"
        return $candidate
    }

    $snap = Get-UsageSnapshotObj
    $gRem = if ($snap -and $null -ne $snap.antigravity.pools.gemini.remainingPercent) { [double]$snap.antigravity.pools.gemini.remainingPercent } else { 80.0 }
    $cRem = if ($snap -and $null -ne $snap.antigravity.pools.claude.remainingPercent) { [double]$snap.antigravity.pools.claude.remainingPercent } else { 100.0 }
    $roles = Load-OrchestraRoles

    if ($reqEngine -eq "claude") {
        $pick = $(if ($reqTaskType -in @("build", "review")) { Lookup-ModelAlias "opus" } else { Lookup-ModelAlias "sonnet" })
        $pick["rule"] = "explicit-engine-claude"
        return $pick
    }
    if ($reqEngine -eq "gemini") {
        $pick = $(if ($reqTaskType -in @("recon", "verify")) { Lookup-ModelAlias "hydrogen" } else { Lookup-ModelAlias "neon" })
        $pick["rule"] = "explicit-engine-gemini"
        return $pick
    }

    # Deterministic 5-Rule Hard Router (reads Models & Usage .state/orchestra_roles.json directly!)
    $autoEsc = [bool]$roles["autoEscalate"]
    $failThr = [int]$roles["escalateFailThreshold"]
    $fileThr = [int]$roles["escalateFileThreshold"]

    # Hard Rule 0: Web Search / Online Lookup -> webSearch slot (default WorkBuddy deepseek-v4.1-flash-low)
    if ($reqTaskType -eq "web_search") {
        $wsPick = Lookup-ModelAlias ([string]$roles["webSearch"])
        $wsPick["rule"] = "webSearch($([string]$roles['webSearch']))"
        return $wsPick
    }

    # Hard Rule 1: Retry/Scope Escalation -> Escalation Tier (default Claude Opus 5.5)
    if ($autoEsc -and ($reqRetries -ge $failThr -or $reqFiles -ge $fileThr)) {
        $escPick = Lookup-ModelAlias ([string]$roles["escalation"])
        if ($escPick.engine -eq "claude" -and $cRem -lt 10) {
            $escPick = Lookup-ModelAlias "gemini-4-neon-xhigh"
            $escPick["rule"] = "escalation-fallback-claude-empty(retries=$reqRetries,files=$reqFiles)"
            return $escPick
        }
        $escPick["rule"] = "escalation(retries=$reqRetries/$failThr,files=$reqFiles/$fileThr)"
        return $escPick
    }

    # Hard Rule 2: Read-Only Search / Verify -> Light Tier (default Gemini 4 Hydrogen)
    if ($reqTaskType -in @("recon", "verify")) {
        $lightPick = Lookup-ModelAlias ([string]$roles["light"])
        if ($lightPick.engine -eq "gemini" -and $gRem -lt 15 -and $cRem -ge 20) {
            $lightPick = Lookup-ModelAlias "claude-sonnet-5-5-medium"
            $lightPick["rule"] = "light-fallback-gemini-low"
            return $lightPick
        }
        $lightPick["rule"] = "light(read-only:$reqTaskType)"
        return $lightPick
    }

    # Hard Rule 3: Review / Fallback when Codex paused -> Executor override or Escalation Tier
    if ($reqTaskType -eq "review") {
        $execPref = [string]$roles["executor"]
        $revSlug = if ($execPref -and $execPref -ne "codex-plus" -and $execPref -ne "disabled") { $execPref } else { [string]$roles["escalation"] }
        $revPick = Lookup-ModelAlias $revSlug
        if ($revPick.engine -eq "claude" -and $cRem -lt 15) {
            $revPick = Lookup-ModelAlias "gemini-4-neon-xhigh"
            $revPick["rule"] = "review-fallback-claude-low"
            return $revPick
        }
        $revPick["rule"] = "review($revSlug)"
        return $revPick
    }

    # Hard Rule 4: Default Write / Edit / Docs -> Primary Tier (default Gemini 4 Neon, Google AI Ultra)
    $priPick = Lookup-ModelAlias ([string]$roles["primary"])
    if ($priPick.engine -eq "gemini" -and $gRem -lt 15 -and $cRem -ge 20) {
        $priPick = Lookup-ModelAlias "claude-sonnet-5-5-high"
        $priPick["rule"] = "primary-fallback-gemini-low"
        return $priPick
    }
    if ($priPick.engine -eq "claude" -and $cRem -lt 15 -and $gRem -ge 15) {
        $priPick = Lookup-ModelAlias "gemini-4-neon-high"
        $priPick["rule"] = "primary-fallback-claude-low"
        return $priPick
    }
    $priPick["rule"] = "primary(default-write:$reqTaskType)"
    return $priPick
}

function Normalize-SlotKey([string]$slotVal, [string]$roleVal) {
    $raw = if ($slotVal -and $slotVal.Trim()) { $slotVal.Trim() } elseif ($roleVal -and $roleVal.Trim()) { $roleVal.Trim() } else { "default" }
    $norm = $raw.ToLower()
    $norm = [regex]::Replace($norm, '[\s/\\:|''"`\[\]\(\)]+', '-')
    $norm = [regex]::Replace($norm, '-{2,}', '-').Trim('-')
    if (-not $norm) { $norm = "default" }
    if ($norm.Length -gt 48) { $norm = $norm.Substring(0, 48).Trim('-') }
    return $norm
}

function Load-SubagentPool {
    $pool = @{ version = 4; slots = @{} }
    if (Test-Path $poolFile) {
        try {
            $parsed = [System.IO.File]::ReadAllText($poolFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            if ($parsed -and $parsed.slots) {
                foreach ($prop in $parsed.slots.PSObject.Properties) {
                    $k = ([string]$prop.Name).ToLower()
                    $v = $prop.Value
                    $entry = @{}
                    foreach ($vp in $v.PSObject.Properties) {
                        $entry[$vp.Name] = $vp.Value
                    }
                    $pool.slots[$k] = $entry
                }
            }
        } catch {}
    }
    return $pool
}

function Save-SubagentPool([hashtable]$pool) {
    $clean = @{ version = 4; updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); slots = @{} }
    foreach ($k in $pool.slots.Keys) {
        $clean.slots[([string]$k).ToLower()] = $pool.slots[$k]
    }
    Write-JsonAtomic -Path $poolFile -Obj $clean -Depth 10
}

function Load-PendingReg {
    $reg = @{ items = @{} }
    if (Test-Path $regFile) {
        try {
            $parsedReg = [System.IO.File]::ReadAllText($regFile, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
            if ($parsedReg -and $parsedReg.items) {
                foreach ($prop in $parsedReg.items.PSObject.Properties) {
                    $entry = @{}
                    foreach ($vp in $prop.Value.PSObject.Properties) {
                        $entry[$vp.Name] = $vp.Value
                    }
                    $reg.items[([string]$prop.Name).ToLower()] = $entry
                }
            }
        } catch {}
    }
    return $reg
}

function Save-PendingReg([hashtable]$reg) {
    $clean = @{ items = @{} }
    foreach ($k in $reg.items.Keys) {
        $clean.items[([string]$k).ToLower()] = $reg.items[$k]
    }
    Write-JsonAtomic -Path $regFile -Obj $clean -Depth 8
}

function Get-TranscriptMetrics([string]$convId) {
    $brainDir = Join-Path $env:USERPROFILE ".gemini\antigravity\brain\$convId\.system_generated\logs"
    $txComp = Join-Path $brainDir "transcript.jsonl"
    $txFull = Join-Path $brainDir "transcript_full.jsonl"
    $sizePath = if (Test-Path $txComp) { $txComp } elseif (Test-Path $txFull) { $txFull } else { $null }
    $readPath = if (Test-Path $txFull) { $txFull } elseif (Test-Path $txComp) { $txComp } else { $null }
    $sizeKB = 0.0
    if ($sizePath) {
        try { $sizeKB = [math]::Round(((Get-Item $sizePath).Length / 1024.0), 1) } catch {}
    }
    $plannerCount = 0
    if ($readPath) {
        try {
            $lines = [System.IO.File]::ReadAllLines($readPath, [System.Text.Encoding]::UTF8)
            for ($i = 0; $i -lt $lines.Count; $i++) {
                $ln = $lines[$i].Trim()
                if (-not $ln.StartsWith("{") -or -not $ln.Contains('"PLANNER_RESPONSE"')) { continue }
                try {
                    $obj = $ln | ConvertFrom-Json
                    if ($obj.type -eq "PLANNER_RESPONSE" -and $obj.content -and ([string]$obj.content).Trim().Length -gt 0) {
                        $plannerCount++
                    }
                } catch {}
            }
        } catch {}
    }
    return @{ sizeKB = $sizeKB; plannerCount = $plannerCount; path = $readPath }
}

function Resolve-SubagentProjectId([string]$mainTitle) {
    $projDir = Join-Path $env:USERPROFILE ".gemini\config\projects"
    $pluginProjId = $null
    $customSubProjId = $null
    if (Test-Path $projDir) {
        foreach ($f in (Get-ChildItem $projDir -Filter "*.json" -ErrorAction SilentlyContinue)) {
            try {
                $p = [System.IO.File]::ReadAllText($f.FullName, [System.Text.Encoding]::UTF8) | ConvertFrom-Json
                if ($mainTitle -and $p.name -eq "[SubAgents] $mainTitle") {
                    return [string]$p.id
                }
                if (-not $customSubProjId -and $p.name -imatch 'sub-?agent') {
                    $customSubProjId = [string]$p.id
                }
                if ($p.name -eq 'plan-and-execute/agent_cockpit') {
                    $pluginProjId = [string]$p.id
                }
            } catch {}
        }
    }
    if ($customSubProjId) { return $customSubProjId }
    if ($pluginProjId)    { return $pluginProjId }
    return "outside-of-project"
}

function Extract-SubagentFinalReport([string]$convId, [string]$reportFile) {
    if ($reportFile -and (Test-Path $reportFile)) {
        try {
            return [System.IO.File]::ReadAllText($reportFile, [System.Text.Encoding]::UTF8)
        } catch {}
    }
    $brainDir = Join-Path $env:USERPROFILE ".gemini\antigravity\brain\$convId\.system_generated\logs"
    $txFull = Join-Path $brainDir "transcript_full.jsonl"
    $txComp = Join-Path $brainDir "transcript.jsonl"
    $txPath = if (Test-Path $txFull) { $txFull } elseif (Test-Path $txComp) { $txComp } else { $null }
    if (-not $txPath) { return "(No transcript found)" }

    $lines = [System.IO.File]::ReadAllLines($txPath, [System.Text.Encoding]::UTF8)
    $lastReply = ""
    for ($i = $lines.Count - 1; $i -ge 0; $i--) {
        $ln = $lines[$i].Trim()
        if (-not $ln.StartsWith("{")) { continue }
        try {
            $obj = $ln | ConvertFrom-Json
            if ($obj.type -eq "PLANNER_RESPONSE" -and $obj.content -and ([string]$obj.content).Trim().Length -gt 0) {
                $lastReply = ([string]$obj.content).Trim()
                break
            }
        } catch {}
    }
    return $(if ($lastReply) { $lastReply } else { "(Subagent finished with empty final message)" })
}

function Invoke-SpawnWorker(
    [string]$slotKey,
    [string]$roleName,
    [string]$titleStr,
    [string]$promptStr,
    [string]$reqEngine,
    [string]$reqModel,
    [string]$reqTaskType,
    [string]$dispatchMode,
    [string]$retiredId = "",
    [bool]$registerInPool = $true
) {
    $resolved = Resolve-EngineAndModel $reqEngine $reqModel $reqTaskType $RetryCount $FileCount
    $targetSlug   = [string]$resolved.slug
    $targetEngine = [string]$resolved.engine
    $targetBadge  = [string]$resolved.badge
    $targetRule   = [string]$resolved.rule

    if ($targetEngine -notin @("gemini", "claude")) {
        throw "Role '$reqTaskType' is routed to external engine '$targetEngine' ($targetSlug) via $($resolved.dispatchVia). Dispatch via workbuddy-bridge (workbuddy_ask/workbuddy_search) or codex-collab-bridge (codex_ask), or pass -Engine gemini|claude to force an Antigravity sidebar sub-agent."
    }

    $mainShort = if ($mainConv -and $mainConv.Length -ge 8) { $mainConv.Substring(0, 8) } else { "main" }
    $mainTitle = "Main-$mainShort"
    try {
        $mc = Invoke-ConvRpc "GetConversation" @{ conversationId = $mainConv }
        if ($mc.annotations.title) { $mainTitle = [string]$mc.annotations.title }
        elseif ($mc.state.summary) {
            $s = [string]$mc.state.summary
            $mainTitle = if ($s.Length -gt 16) { $s.Substring(0, 16) + $chEllipsis } else { $s }
        }
    } catch {}

    # INV-001: STRICT ISOLATED SUB-AGENT PROJECT ONLY — NEVER place sub-agents inside the user's main project!
    $subProjectId = Resolve-SubagentProjectId $mainTitle
    $groupKey = "subagents-$mainShort"
    $displayTitle = "[$mainTitle $chTri $roleName $chDot $targetBadge] $titleStr".Trim()

    $fullPrompt = @"
[Sub-Agent Task Brief | Tri-Model Orchestra v4.0 Persistent Slot]
- Parent Conversation: $mainTitle ($mainConv)
- Workspace Directory: $workspaceDir
- Slot Key: $slotKey | Turn: 1/$MaxTurns
- Assigned Role: $roleName
- Assigned Engine/Model: $targetBadge ($targetSlug)

$promptStr

---
[Collaboration Protocol (Mandatory)]:
1. Output clear progress and a complete, structured final summary directly in this conversation window (the user can view this live in the isolated Sub-Agents sidebar project).
2. Do NOT call cross-project `send_message` and do NOT write into the parent conversation's brain directory. Simply finish your final reply cleanly in this window; the parent agent's OS FileSystemWatcher will auto-wake immediately when you enter IDLE.
3. This sub-agent window belongs to reusable slot `$slotKey` and may receive follow-up turns in the same scenario — keep your final conclusions crisp and structured so future turns build cleanly on your context.
"@

    $tagList = @(
        "peer-subagent",
        "parent:$mainConv",
        "slot:$slotKey",
        "engine:$targetEngine",
        "model:$targetSlug",
        "badge:$targetBadge",
        "role:$roleName"
    )

    $created = Invoke-ConvRpc "CreateConversation" @{
        projectId = $subProjectId
        title     = $displayTitle
        tags      = $tagList
        model     = $targetSlug
        prompt    = @(@{ text = $fullPrompt })
    }
    $newId = [string]$created.conversation.id

    try {
        Invoke-ConvRpc "UpdateConversation" @{
            conversationId = $newId
            annotations    = @{
                title               = $displayTitle
                conversationGroupId = $groupKey
                tags                = $tagList
            }
        } | Out-Null
    } catch {}

    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

    # Register in .state/pending_subagents.json
    try {
        $reg = Load-PendingReg
        $reg.items[$newId.ToLower()] = @{
            parentConversationId = $mainConv
            slotKey              = $slotKey
            role                 = $roleName
            engine               = $targetEngine
            model                = $targetSlug
            status               = "running"
            baselinePlannerCount = 0
            lastDispatchedAt     = $nowMs
            createdAt            = $nowMs
        }
        Save-PendingReg $reg
    } catch {}

    # Register in .state/subagent_pool.json
    if ($registerInPool -and $mainConv) {
        try {
            $pool = Load-SubagentPool
            $poolKey = ($mainConv.ToLower() + "::" + $slotKey.ToLower())
            $pool.slots[$poolKey] = @{
                slotKey              = $slotKey
                parentConversationId = $mainConv
                role                 = $roleName
                roleNorm             = (Normalize-SlotKey "" $roleName)
                engine               = $targetEngine
                modelSlug            = $targetSlug
                modelBadge           = $targetBadge
                conversationId       = $newId
                projectId            = $subProjectId
                scope                = $Scope
                title                = $displayTitle
                status               = "running"
                turnCount            = 1
                maxTurns             = $MaxTurns
                transcriptKB         = 0.0
                baselinePlannerCount = 0
                lastDispatchedAt     = $nowMs
                rotatedFrom          = $retiredId
                createdAt            = $nowMs
                lastUsedAt           = $nowMs
            }
            Save-SubagentPool $pool
        } catch {}
    }

    $null = Get-UsageSnapshotObj

    Write-Output "DISPATCH_MODE=$dispatchMode"
    Write-Output "SPAWNED_SUBAGENT_ID=$newId"
    Write-Output "SUBAGENT_ID=$newId"
    Write-Output "SLOT_KEY=$slotKey"
    Write-Output "TURN_COUNT=1"
    Write-Output "MAX_TURNS=$MaxTurns"
    Write-Output "TRANSCRIPT_KB=0"
    if ($retiredId) { Write-Output "RETIRED_SUBAGENT_ID=$retiredId" }
    Write-Output "ENGINE=$targetEngine"
    Write-Output "MODEL_SLUG=$targetSlug"
    Write-Output "MODEL_BADGE=$targetBadge"
    Write-Output "ROUTE_RULE=$targetRule"
    Write-Output "ISOLATED_PROJECT_ID=$subProjectId"
    Write-Output "CONVERSATION_GROUP_ID=$groupKey"
    Write-Output "TITLE=$displayTitle"
}

function Invoke-SendFollowupToExisting(
    [string]$targetId,
    [string]$slotKey,
    [int]$nextTurn,
    [string]$titleStr,
    [string]$promptStr,
    [string]$roleName,
    [string]$engineName,
    [string]$modelSlug,
    [string]$modelBadge,
    [string]$existingTitle
) {
    if (-not $agentApiExe -or -not (Test-Path $agentApiExe)) {
        throw "ANTIGRAVITY_AGENTAPI_EXE not available for persistent slot reuse."
    }

    $metricsBefore = Get-TranscriptMetrics $targetId
    $baseCount = [int]$metricsBefore.plannerCount
    $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

    # Persist baseline BEFORE dispatching so -Action wait cannot miss fast replies
    try {
        $reg = Load-PendingReg
        $reg.items[$targetId.ToLower()] = @{
            parentConversationId = $mainConv
            slotKey              = $slotKey
            role                 = $roleName
            engine               = $engineName
            model                = $modelSlug
            status               = "running"
            baselinePlannerCount = $baseCount
            lastDispatchedAt     = $nowMs
            createdAt            = $nowMs
        }
        Save-PendingReg $reg
    } catch {}

    if ($mainConv -and $slotKey) {
        try {
            $pool = Load-SubagentPool
            $poolKey = ($mainConv.ToLower() + "::" + $slotKey.ToLower())
            if ($pool.slots.ContainsKey($poolKey)) {
                $e = $pool.slots[$poolKey]
                $e["turnCount"] = $nextTurn
                $e["status"] = "running"
                $e["transcriptKB"] = $metricsBefore.sizeKB
                $e["baselinePlannerCount"] = $baseCount
                $e["lastDispatchedAt"] = $nowMs
                $e["lastUsedAt"] = $nowMs
                $pool.slots[$poolKey] = $e
                Save-SubagentPool $pool
            }
        } catch {}
    }

    $stageHeader = if ($titleStr) { " | Follow-up: $titleStr" } else { "" }
    $wrappedMsg = @"
[Parent Agent Follow-up Dispatch | Slot: $slotKey | Turn: $nextTurn/$MaxTurns$stageHeader]
$promptStr

---
(You are a persistent reused sub-agent for slot `$slotKey` retaining full context from earlier turns. Continue directly using your existing memory and output your complete concise result in this window; do not call cross-project send_message.)
"@

    $msgTitle = "Slot $slotKey Turn $nextTurn"
    $sendOut = & $agentApiExe agentapi send-message "--title=$msgTitle" $targetId $wrappedMsg 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "agentapi send-message failed (exit=$LASTEXITCODE) for $targetId : $($sendOut -join ' ')"
    }

    Write-Output "DISPATCH_MODE=REUSED"
    Write-Output "SPAWNED_SUBAGENT_ID=$targetId"
    Write-Output "SUBAGENT_ID=$targetId"
    Write-Output "SLOT_KEY=$slotKey"
    Write-Output "TURN_COUNT=$nextTurn"
    Write-Output "MAX_TURNS=$MaxTurns"
    Write-Output "TRANSCRIPT_KB=$($metricsBefore.sizeKB)"
    Write-Output "BASELINE_PLANNER_COUNT=$baseCount"
    Write-Output "ENGINE=$engineName"
    Write-Output "MODEL_SLUG=$modelSlug"
    Write-Output "MODEL_BADGE=$modelBadge"
    Write-Output "TITLE=$existingTitle"
}

if ($Action -eq "quota") {
    $snap = Get-UsageSnapshotObj
    if ($snap) {
        Write-Output ($snap | ConvertTo-Json -Depth 10)
    } else {
        throw "Failed to collect usage snapshot via usage_aggregator.mjs"
    }
}
elseif ($Action -eq "route-check") {
    $r = Resolve-EngineAndModel $Engine $Model $TaskType $RetryCount $FileCount
    Write-Output ("ENGINE=" + $r.engine)
    Write-Output ("MODEL_SLUG=" + $r.slug)
    Write-Output ("MODEL_BADGE=" + $r.badge)
    Write-Output ("DISPATCH_VIA=" + $(if ($r.dispatchVia) { $r.dispatchVia } else { "antigravity_sidebar" }))
    Write-Output ("ROUTE_RULE=" + $r.rule)
}
elseif ($Action -eq "pool") {
    $pool = Load-SubagentPool
    $items = @()
    foreach ($k in ($pool.slots.Keys | Sort-Object)) {
        $e = $pool.slots[$k]
        if ([string]$e["status"] -eq "retired") { continue }
        if ($MainConversationId -ne "all" -and $mainConv -and ([string]$e["parentConversationId"]).ToLower() -ne $mainConv.ToLower()) {
            continue
        }
        $cid = [string]$e["conversationId"]
        $liveState = "DELETED"
        if ($cid) {
            try {
                $c = Invoke-ConvRpc "GetConversation" @{ conversationId = $cid }
                $liveState = [string]$c.state.runState
            } catch {}
        }
        $m = if ($cid) { Get-TranscriptMetrics $cid } else { @{ sizeKB = 0; plannerCount = 0 } }
        $items += [PSCustomObject]@{
            slotKey        = [string]$e["slotKey"]
            role           = [string]$e["role"]
            modelBadge     = [string]$e["modelBadge"]
            conversationId = $cid
            liveState      = $liveState
            turns          = "$($e['turnCount'])/$($e['maxTurns'])"
            transcriptKB   = $m.sizeKB
            status         = [string]$e["status"]
        }
    }
    if ($items.Count -eq 0) {
        Write-Output "POOL_EMPTY=true"
    } else {
        Write-Output ($items | ConvertTo-Json -Depth 5)
    }
}
elseif ($Action -eq "dispatch") {
    $slotKey = Normalize-SlotKey $Slot $Role
    $roleNorm = Normalize-SlotKey "" $Role
    $pool = Load-SubagentPool
    $poolKey = if ($mainConv) { ($mainConv.ToLower() + "::" + $slotKey.ToLower()) } else { "" }

    $cand = $null
    $candKey = $null
    if ($poolKey -and $pool.slots.ContainsKey($poolKey)) {
        $cand = $pool.slots[$poolKey]
        $candKey = $poolKey
    } elseif (-not $Slot -and $mainConv) {
        # Fallback match by normalized role within the same parent conversation
        $bestTs = -1
        foreach ($k in $pool.slots.Keys) {
            $v = $pool.slots[$k]
            if (([string]$v["parentConversationId"]).ToLower() -eq $mainConv.ToLower() -and
                [string]$v["status"] -ne "retired" -and
                ([string]$v["roleNorm"] -eq $roleNorm)) {
                $ts = [long]$(if ($v["lastUsedAt"]) { $v["lastUsedAt"] } else { 0 })
                if ($ts -gt $bestTs) {
                    $bestTs = $ts
                    $cand = $v
                    $candKey = $k
                }
            }
        }
    }

    $isBlindSlot = ($slotKey -imatch "blind|independent-review")

    if ($Fresh -or $isBlindSlot) {
        $effectiveSlot = if ($isBlindSlot) { "$slotKey-$([Guid]::NewGuid().ToString('N').Substring(0,6))" } else { $slotKey }
        if ($cand -and -not $isBlindSlot) {
            # Archive old slot before replacing with fresh worker
            $oldCid = [string]$cand["conversationId"]
            $retKey = "$candKey::retired-$(if ($oldCid.Length -ge 8) { $oldCid.Substring(0,8) } else { 'old' })"
            $cand["status"] = "retired"
            $pool.slots[$retKey] = $cand
            $pool.slots.Remove($candKey)
            Save-SubagentPool $pool
        }
        Invoke-SpawnWorker -slotKey $effectiveSlot -roleName $Role -titleStr $Title -promptStr $TaskPrompt `
            -reqEngine $Engine -reqModel $Model -reqTaskType $TaskType `
            -dispatchMode $(if ($Fresh) { "SPAWNED_FRESH" } else { "SPAWNED_BLIND" }) `
            -registerInPool (-not $isBlindSlot)
    }
    elseif ($cand -and [string]$cand["status"] -ne "retired") {
        $candCid = [string]$cand["conversationId"]
        $liveConv = $null
        try {
            $liveConv = Invoke-ConvRpc "GetConversation" @{ conversationId = $candCid }
        } catch {}

        if (-not $liveConv) {
            # Conversation was deleted externally -> spawn clean replacement
            Invoke-SpawnWorker -slotKey $slotKey -roleName $Role -titleStr $Title -promptStr $TaskPrompt `
                -reqEngine $Engine -reqModel $Model -reqTaskType $TaskType -dispatchMode "SPAWNED"
        } else {
            $liveRs = [string]$liveConv.state.runState
            $metrics = Get-TranscriptMetrics $candCid
            $curTurns = [int]$(if ($cand["turnCount"]) { $cand["turnCount"] } else { 1 })
            $candEngine = [string]$cand["engine"]
            $candSlug   = [string]$cand["modelSlug"]
            $candBadge  = [string]$cand["modelBadge"]
            $candTitle  = if ($liveConv.annotations.title) { [string]$liveConv.annotations.title } else { [string]$cand["title"] }

            # Respect explicit engine/model switch if caller explicitly demanded a different engine/model
            $explicitMismatch = $false
            if ($Engine -ne "auto" -and $candEngine -and $candEngine -ne $Engine) { $explicitMismatch = $true }
            if ($Model -and $Model -ne "auto") {
                $reqResolved = Resolve-EngineAndModel $Engine $Model $TaskType
                if ($candSlug -and $reqResolved.slug -ne $candSlug) { $explicitMismatch = $true }
            }

            $candProjectId = if ($liveConv.metadata.projectId) { [string]$liveConv.metadata.projectId } elseif ($cand["projectId"]) { [string]$cand["projectId"] } else { "" }
            $crossProjectBlocked = ($candProjectId -and $env:ANTIGRAVITY_PROJECT_ID -and $candProjectId -ne $env:ANTIGRAVITY_PROJECT_ID)

            if ($explicitMismatch) {
                $altResolved = Resolve-EngineAndModel $Engine $Model $TaskType
                $altSlot = "$slotKey-$($altResolved.engine)"
                Invoke-SpawnWorker -slotKey $altSlot -roleName $Role -titleStr $Title -promptStr $TaskPrompt `
                    -reqEngine $Engine -reqModel $Model -reqTaskType $TaskType -dispatchMode "SPAWNED_ALT_ENGINE"
            }
            elseif ($liveRs -eq "RUN_STATE_RUNNING" -or $liveRs -eq "RUN_STATE_PENDING") {
                # Slot is currently busy -> spawn parallel sibling
                $pIdx = 2
                while ($pool.slots.ContainsKey(($mainConv.ToLower() + "::" + "$slotKey-p$pIdx"))) { $pIdx++ }
                $parSlot = "$slotKey-p$pIdx"
                Invoke-SpawnWorker -slotKey $parSlot -roleName $Role -titleStr $Title -promptStr $TaskPrompt `
                    -reqEngine $Engine -reqModel $Model -reqTaskType $TaskType -dispatchMode "SPAWNED_PARALLEL"
            }
            elseif ($curTurns -ge $MaxTurns -or $metrics.sizeKB -ge $MaxTranscriptKB -or $crossProjectBlocked) {
                # Warm Context Handoff Rotation (keeps INV-001 strict isolated Sub-Agent project while preserving continuity!)
                $lastSummary = Extract-SubagentFinalReport $candCid ""
                if ($lastSummary.Length -gt 3500) {
                    $lastSummary = $lastSummary.Substring(0, 3500) + "`n...(truncated for handoff)"
                }
                $handoffReason = if ($crossProjectBlocked) { "isolated-project warm slot handoff (turn $($curTurns + 1)/$MaxTurns)" } else { "context rotation (turns=$curTurns/$MaxTurns, transcript=$($metrics.sizeKB)KB)" }
                $handoffPrompt = @"
[Warm Slot Handoff from Previous Turn of Slot `$slotKey` ($candCid, $handoffReason)]:
$lastSummary

[Incremental Follow-up Task for Slot `$slotKey`]:
$TaskPrompt
"@
                # Auto-archive superseded conversation in isolated Sub-Agents project so sidebar stays clean
                try {
                    Invoke-ConvRpc "UpdateConversation" @{
                        conversationId = $candCid
                        annotations    = @{ archived = $true }
                    } | Out-Null
                } catch {}

                $retKey = "$candKey::retired-$(if ($candCid.Length -ge 8) { $candCid.Substring(0,8) } else { 'old' })"
                $cand["status"] = "retired"
                $cand["transcriptKB"] = $metrics.sizeKB
                $pool.slots[$retKey] = $cand
                $pool.slots.Remove($candKey)
                Save-SubagentPool $pool

                $nextMode = if ($crossProjectBlocked -and $curTurns -lt $MaxTurns -and $metrics.sizeKB -lt $MaxTranscriptKB) { "REUSED_HANDOFF" } else { "ROTATED" }
                Invoke-SpawnWorker -slotKey $slotKey -roleName $Role -titleStr $Title -promptStr $handoffPrompt `
                    -reqEngine $(if ($Engine -eq "auto") { $candEngine } else { $Engine }) `
                    -reqModel $(if (-not $Model) { $candSlug } else { $Model }) `
                    -reqTaskType $TaskType -dispatchMode $nextMode -retiredId $candCid
            }
            else {
                # Warm IDLE & context-healthy -> REUSE existing sub-agent window!
                Invoke-SendFollowupToExisting -targetId $candCid -slotKey ([string]$cand["slotKey"]) `
                    -nextTurn ($curTurns + 1) -titleStr $Title -promptStr $TaskPrompt `
                    -roleName ([string]$cand["role"]) -engineName $candEngine `
                    -modelSlug $candSlug -modelBadge $candBadge -existingTitle $candTitle
            }
        }
    }
    else {
        Invoke-SpawnWorker -slotKey $slotKey -roleName $Role -titleStr $Title -promptStr $TaskPrompt `
            -reqEngine $Engine -reqModel $Model -reqTaskType $TaskType -dispatchMode "SPAWNED"
    }
}
elseif ($Action -eq "spawn") {
    $slotKey = Normalize-SlotKey $Slot $Role
    Invoke-SpawnWorker -slotKey $slotKey -roleName $Role -titleStr $Title -promptStr $TaskPrompt `
        -reqEngine $Engine -reqModel $Model -reqTaskType $TaskType `
        -dispatchMode $(if ($Fresh) { "SPAWNED_FRESH" } else { "SPAWNED" })
}
elseif ($Action -eq "wait" -or $Action -eq "collect") {
    if (-not $TargetConversationId) { throw "TargetConversationId (comma-separated UUIDs) required for $Action" }
    $ids = @($TargetConversationId -split "," | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)

    # Load baseline planner counts so reused Turn 2+ conversations never exit prematurely on Turn 1's old IDLE state
    $regSnapshot = Load-PendingReg
    $baselines = @{}
    $dispatchedAts = @{}
    foreach ($cid in $ids) {
        $k = $cid.ToLower()
        $bCount = 0
        $dAt = 0L
        if ($regSnapshot.items.ContainsKey($k)) {
            $item = $regSnapshot.items[$k]
            if ($null -ne $item["baselinePlannerCount"]) { $bCount = [int]$item["baselinePlannerCount"] }
            if ($null -ne $item["lastDispatchedAt"])     { $dAt = [long]$item["lastDispatchedAt"] }
        }
        $baselines[$k] = $bCount
        $dispatchedAts[$k] = $dAt
    }

    if ($Action -eq "wait") {
        $watchRoot = Join-Path $env:USERPROFILE ".gemini\antigravity\brain"
        $fsw = New-Object System.IO.FileSystemWatcher($watchRoot)
        $fsw.IncludeSubdirectories = $true
        $fsw.NotifyFilter = [System.IO.NotifyFilters]::LastWrite -bor [System.IO.NotifyFilters]::FileName
        try {
            Start-Sleep -Seconds 1
            while ([DateTime]::UtcNow -lt $deadline) {
                $stillRunning = @()
                $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
                foreach ($cid in $ids) {
                    $k = $cid.ToLower()
                    try {
                        $c = Invoke-ConvRpc "GetConversation" @{ conversationId = $cid }
                        $rs = [string]$c.state.runState
                        if ($rs -eq "RUN_STATE_RUNNING" -or $rs -eq "RUN_STATE_PENDING") {
                            $stillRunning += $cid
                            continue
                        }
                        # Even if runState currently reads IDLE, verify a new PLANNER_RESPONSE landed beyond baseline
                        # (guards against the brief gap right after send-message before server flips IDLE -> RUNNING)
                        $base = $baselines[$k]
                        $dAt  = $dispatchedAts[$k]
                        $m = Get-TranscriptMetrics $cid
                        $elapsedMs = if ($dAt -gt 0) { $nowMs - $dAt } else { 999999 }
                        if ($m.plannerCount -le $base -and $elapsedMs -lt 25000) {
                            $stillRunning += $cid
                        }
                    } catch {}
                }
                if ($stillRunning.Count -eq 0) { break }
                $null = $fsw.WaitForChanged([System.IO.WatcherChangeTypes]::All, 15000)
            }
        } finally {
            $fsw.Dispose()
        }
    }

    $null = Get-UsageSnapshotObj

    # Update pending_subagents.json -> done
    try {
        $reg = Load-PendingReg
        $idsLower = @($ids | ForEach-Object { $_.ToLower() })
        foreach ($k in @($reg.items.Keys)) {
            if ($idsLower -contains $k) {
                $reg.items[$k]["status"] = "done"
            }
        }
        Save-PendingReg $reg
    } catch {}

    # Update subagent_pool.json -> idle + fresh transcriptKB
    try {
        $pool = Load-SubagentPool
        $idsLower = @($ids | ForEach-Object { $_.ToLower() })
        $poolDirty = $false
        $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        foreach ($pk in @($pool.slots.Keys)) {
            $e = $pool.slots[$pk]
            $ecid = ([string]$e["conversationId"]).ToLower()
            if ($idsLower -contains $ecid) {
                $m = Get-TranscriptMetrics ([string]$e["conversationId"])
                $e["status"] = "idle"
                $e["transcriptKB"] = $m.sizeKB
                $e["lastPlannerCount"] = $m.plannerCount
                $e["lastUsedAt"] = $nowMs
                $pool.slots[$pk] = $e
                $poolDirty = $true
            }
        }
        if ($poolDirty) { Save-SubagentPool $pool }
    } catch {}

    foreach ($cid in $ids) {
        $titleStr = $cid
        $rs = "UNKNOWN"
        try {
            $c = Invoke-ConvRpc "GetConversation" @{ conversationId = $cid }
            if ($c.annotations.title) { $titleStr = [string]$c.annotations.title }
            $rs = [string]$c.state.runState
        } catch {}
        $rep = Extract-SubagentFinalReport $cid ""
        Write-Output "=== SUBAGENT_REPORT [$cid] state=$rs title=$titleStr ==="
        Write-Output $rep
        Write-Output "=== END_SUBAGENT_REPORT [$cid] ==="
    }
}
elseif ($Action -eq "followup") {
    if (-not $TargetConversationId) { throw "TargetConversationId required" }
    # Look up pool entry if this target belongs to a tracked slot
    $pool = Load-SubagentPool
    $matchedEntry = $null
    foreach ($pk in $pool.slots.Keys) {
        if (([string]$pool.slots[$pk]["conversationId"]).ToLower() -eq $TargetConversationId.ToLower()) {
            $matchedEntry = $pool.slots[$pk]
            break
        }
    }
    $slotKey = if ($matchedEntry) { [string]$matchedEntry["slotKey"] } else { Normalize-SlotKey $Slot $Role }
    $nextTurn = if ($matchedEntry -and $matchedEntry["turnCount"]) { [int]$matchedEntry["turnCount"] + 1 } else { 2 }
    $rName = if ($matchedEntry) { [string]$matchedEntry["role"] } else { $Role }
    $eName = if ($matchedEntry) { [string]$matchedEntry["engine"] } else { $Engine }
    $mSlug = if ($matchedEntry) { [string]$matchedEntry["modelSlug"] } else { $Model }
    $mBadge = if ($matchedEntry) { [string]$matchedEntry["modelBadge"] } else { $Engine }
    $exTitle = if ($matchedEntry) { [string]$matchedEntry["title"] } else { $Title }

    Invoke-SendFollowupToExisting -targetId $TargetConversationId -slotKey $slotKey -nextTurn $nextTurn `
        -titleStr $Title -promptStr $TaskPrompt -roleName $rName -engineName $eName `
        -modelSlug $mSlug -modelBadge $mBadge -existingTitle $exTitle
}
elseif ($Action -eq "clean" -or $Action -eq "clean-all") {
    $filterTags = if ($Action -eq "clean-all" -or -not $mainConv) {
        @("peer-subagent")
    } else {
        @("peer-subagent", "parent:$mainConv")
    }
    $res = Invoke-ConvRpc "ListConversations" @{
        tags     = $filterTags
        pageSize = 100
    }
    $deleted = 0
    $deletedIds = @()
    foreach ($c in $res.conversations) {
        if ($c.id -and $c.id -ne $mainConv) {
            Invoke-ConvRpc "DeleteConversation" @{ conversationId = $c.id } | Out-Null
            $deletedIds += ([string]$c.id).ToLower()
            $deleted++
        }
    }
    # Prune deleted conversations from subagent_pool.json and pending_subagents.json
    try {
        $pool = Load-SubagentPool
        $keepSlots = @{}
        foreach ($pk in $pool.slots.Keys) {
            $e = $pool.slots[$pk]
            $ecid = ([string]$e["conversationId"]).ToLower()
            $eparent = ([string]$e["parentConversationId"]).ToLower()
            $shouldDrop = ($deletedIds -contains $ecid) -or ($Action -eq "clean-all") -or ($mainConv -and $eparent -eq $mainConv.ToLower())
            if (-not $shouldDrop) { $keepSlots[$pk] = $e }
        }
        $pool.slots = $keepSlots
        Save-SubagentPool $pool
    } catch {}

    try {
        $reg = Load-PendingReg
        foreach ($did in $deletedIds) {
            if ($reg.items.ContainsKey($did)) { $reg.items.Remove($did) }
        }
        Save-PendingReg $reg
    } catch {}

    Write-Output "CLEANED_SUBAGENT_CONVERSATIONS=$deleted"
}
