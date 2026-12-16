<#
invariant-guard :: Verified Git checkpoint CLI for the plugins repo (PowerShell 5.1 compatible, ASCII-only)

Usage:
  powershell -NoProfile -ExecutionPolicy Bypass -File git_checkpoint.ps1 -Action status
  powershell -NoProfile -ExecutionPolicy Bypass -File git_checkpoint.ps1 -Action verify
  powershell -NoProfile -ExecutionPolicy Bypass -File git_checkpoint.ps1 -Action diff [-CommitHash <rev>]
  powershell -NoProfile -ExecutionPolicy Bypass -File git_checkpoint.ps1 -Action commit -Message "feat: ..."
  powershell -NoProfile -ExecutionPolicy Bypass -File git_checkpoint.ps1 -Action log [-Count 20]
  powershell -NoProfile -ExecutionPolicy Bypass -File git_checkpoint.ps1 -Action rollback -CommitHash <rev>

Rules:
  - commit   : runs `node verify_invariants.mjs` FIRST and aborts if any invariant fails. Never uses --no-verify.
  - rollback : non-destructive. Stashes uncommitted work, restores the tree of <rev> as a NEW commit
               (history is preserved), verifies invariants and auto-undoes the restore if any fail.
               -Force keeps a failing restored tree UNCOMMITTED (requires explicit user confirmation
               "confirm INV-GIT" / "queren xiugai INV-GIT" in the user's own prompt; enforced by the hook).
#>
[CmdletBinding()]
param(
    [ValidateSet("status", "diff", "commit", "log", "rollback", "verify")]
    [string]$Action = "status",
    [string]$Message = "",
    [string]$CommitHash = "",
    [int]$Count = 15,
    [switch]$Force,
    [string]$RepoRoot = ""
)

$ErrorActionPreference = "Continue"
$pluginRoot = Split-Path -Parent $PSScriptRoot
if (-not $RepoRoot) { $RepoRoot = Split-Path -Parent $pluginRoot }
$verifyScript = Join-Path $PSScriptRoot "verify_invariants.mjs"

function Write-Info([string]$text) { Write-Output "[git_checkpoint] $text" }

function Test-GitRepo {
    $inside = & git -C $RepoRoot rev-parse --is-inside-work-tree 2>$null
    return ($LASTEXITCODE -eq 0 -and "$inside".Trim() -eq "true")
}

function Invoke-Verify {
    param([switch]$Quiet)
    if ($Quiet) {
        & node $verifyScript --quiet --no-git | Out-Host
    } else {
        & node $verifyScript | Out-Host
    }
    return [int]$LASTEXITCODE
}

function Get-PorcelainStatus {
    $lines = & git -C $RepoRoot status --porcelain
    return @($lines | Where-Object { "$_".Trim().Length -gt 0 })
}

if (-not (Get-Command git -ErrorAction SilentlyContinue)) { Write-Info "ERROR: git not found on PATH."; exit 2 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Info "ERROR: node not found on PATH."; exit 2 }
if (-not (Test-GitRepo)) { Write-Info "ERROR: $RepoRoot is not a git work tree."; exit 2 }

switch ($Action) {
    "status" {
        Write-Info "Repo: $RepoRoot"
        & git -C $RepoRoot status --short --branch
        Write-Info "HEAD:"
        & git -C $RepoRoot log --oneline -n 1 --decorate
        exit 0
    }

    "verify" {
        $code = Invoke-Verify
        exit $code
    }

    "diff" {
        if ($CommitHash) {
            & git -C $RepoRoot diff --stat $CommitHash
            & git -C $RepoRoot diff $CommitHash
        } else {
            Write-Info "Unstaged + staged changes vs HEAD:"
            & git -C $RepoRoot diff HEAD --stat
            & git -C $RepoRoot diff HEAD
            $untracked = & git -C $RepoRoot ls-files --others --exclude-standard
            if ($untracked) {
                Write-Info "Untracked files:"
                $untracked | ForEach-Object { Write-Output "  ?? $_" }
            }
        }
        exit 0
    }

    "log" {
        if ($Count -lt 1) { $Count = 15 }
        & git -C $RepoRoot log --oneline --decorate -n $Count
        exit 0
    }

    "commit" {
        Write-Info "Verifying locked invariants before commit..."
        $code = Invoke-Verify -Quiet
        if ($code -ne 0) {
            Write-Info "ABORTED: invariant verification failed (exit $code). Nothing was committed."
            Write-Info "Fix the regression, or ask the user to explicitly confirm the change (confirm INV-xxx) and update the code accordingly."
            exit 1
        }
        if (-not $Message) { $Message = "checkpoint: " + (Get-Date -Format "yyyy-MM-dd HH:mm:ss") }
        & git -C $RepoRoot add -A
        if ($LASTEXITCODE -ne 0) { Write-Info "ERROR: git add failed."; exit 1 }
        & git -C $RepoRoot diff --cached --quiet
        if ($LASTEXITCODE -eq 0) { Write-Info "Nothing to commit (working tree matches HEAD)."; exit 0 }
        & git -C $RepoRoot commit -m $Message
        if ($LASTEXITCODE -ne 0) { Write-Info "ERROR: git commit failed (exit $LASTEXITCODE)."; exit 1 }
        Write-Info "Committed:"
        & git -C $RepoRoot log --oneline -n 1 --decorate
        exit 0
    }

    "rollback" {
        if (-not $CommitHash) { Write-Info "ERROR: -CommitHash is required for rollback."; exit 2 }
        $resolved = & git -C $RepoRoot rev-parse --verify --quiet "$CommitHash^{commit}"
        if ($LASTEXITCODE -ne 0 -or -not $resolved) { Write-Info "ERROR: unknown commit '$CommitHash'."; exit 2 }
        $resolved = "$resolved".Trim()
        $short = $resolved.Substring(0, 7)

        $dirty = Get-PorcelainStatus
        if ($dirty.Count -gt 0) {
            $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
            Write-Info "Working tree is dirty; stashing it first (git stash list -> invariant-guard pre-rollback $stamp)."
            & git -C $RepoRoot stash push -u -m "invariant-guard pre-rollback $stamp"
            if ($LASTEXITCODE -ne 0) { Write-Info "ERROR: git stash failed; rollback aborted."; exit 1 }
        }

        Write-Info "Restoring tree of $short (non-destructive, history preserved)..."
        & git -C $RepoRoot restore "--source=$resolved" --staged --worktree -- .
        if ($LASTEXITCODE -ne 0) { Write-Info "ERROR: git restore failed."; exit 1 }

        Write-Info "Verifying locked invariants on the restored tree..."
        $code = Invoke-Verify -Quiet
        if ($code -ne 0) {
            if ($Force) {
                Write-Info "WARNING: restored tree FAILS invariants; -Force given -> left UNCOMMITTED for manual review."
                exit 1
            }
            Write-Info "ABORTED: restored tree fails invariants. Undoing restore (back to HEAD)..."
            & git -C $RepoRoot restore --source=HEAD --staged --worktree -- .
            if ($dirty.Count -gt 0) { Write-Info "Your previous uncommitted work is in: git stash list (apply with git stash pop)." }
            exit 1
        }

        & git -C $RepoRoot diff --cached --quiet
        if ($LASTEXITCODE -eq 0) { Write-Info "Tree of $short already equals HEAD; nothing to roll back."; exit 0 }
        $rbMsg = $Message
        if (-not $rbMsg) { $rbMsg = "rollback: restore tree of $short" }
        & git -C $RepoRoot commit -m $rbMsg
        if ($LASTEXITCODE -ne 0) { Write-Info "ERROR: rollback commit failed (exit $LASTEXITCODE)."; exit 1 }
        Write-Info "Rolled back to $short as a new commit:"
        & git -C $RepoRoot log --oneline -n 1 --decorate
        if ($dirty.Count -gt 0) { Write-Info "Previous uncommitted work is stashed (git stash list / git stash pop)." }
        exit 0
    }
}
