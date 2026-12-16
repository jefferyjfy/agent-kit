# invariant-guard — Locked User Requirements + Hard Regression Blocker + Verified Git Checkpoints

Hot-pluggable Antigravity plugin that turns user-confirmed requirements into **machine-verifiable invariants**
and blocks any regression **before it touches disk** unless the user explicitly re-confirms it.

```
invariant-guard/
├── plugin.json                 # plugin manifest
├── hooks.json                  # PreToolUse: write_file|edit_file|run_command -> node ./hooks/invariant_guard.mjs pre
├── INVARIANTS.json             # locked registry (INV-001 .. INV-012)
├── hooks/invariant_guard.mjs   # deterministic guard (pure ESM, Node built-ins only)
├── bin/verify_invariants.mjs   # on-disk verifier (exit 0 iff all pass) + git status
├── bin/git_checkpoint.ps1      # verified Git checkpoint CLI (PS 5.1, ASCII-only)
└── rules/AGENTS.md             # agent behaviour rule (STOP -> restate -> ask "确认修改 <INV-ID>")
```

## Locked invariants

| ID | Requirement | File |
| --- | --- | --- |
| INV-001 | Sidebar sub-agents only in the isolated Sub-Agents project (`$Scope = "isolated"`, `Resolve-SubagentProjectId`, never `group` / `$env:ANTIGRAVITY_PROJECT_ID`) | `plan-and-execute\bin\sidebar_subagent.ps1` |
| INV-002 | Overview-style top-right Todo HUD: width 421, Noto Sans SC, FontSize 15, Topmost, NoResize, 1.5 s auto-hide, no `.DragMove(` | `plan-and-execute\bin\todo_hud.ps1` |
| INV-003 | Zero-polling `System.IO.FileSystemWatcher` + `WaitForChanged` auto-wakeup | `plan-and-execute\bin\sidebar_subagent.ps1` |
| INV-004 | `hotplug.ps1` enable/disable/status, no hardcoded `WindowsApps\OpenAI.Codex_` | `plan-and-execute\bin\hotplug.ps1` |
| INV-005 | Codex Plus Triple-Lock in bridge (`forced_login_method`, sanitized env, `allowCreditsFallback = false`) | `codex-collab\server\codex-mcp-server.mjs` |
| INV-006 | `HARD PIPELINE GATE` / `HARD POOL GATE` / `decision: 'deny'` | `plan-and-execute\hooks\pipeline_guard.mjs` |
| INV-007 | `# 全局科研工作规则` research redline | `~\.codex\AGENTS.md` |
| INV-008 | Codex persistent slot reuse (`findWarmSlotSession`, `max_turns = 6`, blind reviews never reused) | `codex-collab\server\codex-mcp-server.mjs` |
| INV-009 | Sidebar slot pool reuse (`subagent_pool.json`, `dispatch`, `DISPATCH_MODE=REUSED`, 220 KB guard) | `plan-and-execute\bin\sidebar_subagent.ps1` |
| INV-010 | Triple-Lock core (strip `OPENAI_API_KEY`/`CODEX_API_KEY`/`OPENAI_BASE_URL`, forced ChatGPT login, 98 % breaker) | `plan-and-execute\bin\usage_aggregator.mjs` |
| INV-011 | Guard self-integrity (override gate, deny path, registry self-protection) | `invariant-guard\hooks\invariant_guard.mjs` |
| INV-012 | Guard hook stays enabled & wired | `invariant-guard\hooks.json` |

Pseudo-IDs used by shell checks: `INV-GIT` (no-verify / hooksPath / pre-commit removal / checkpoint `-Force`),
`INV-REGISTRY` (shell writes to `INVARIANTS.json`).

## How the guard decides

- **edit_file** — reads the file, simulates `Edits[]` or `Target`/`Replacement` with replace-all semantics
  (CRLF/LF and trailing-whitespace tolerant), and checks the simulated content.
- **write_file** — checks `Content` (or existing + `Content` when `Append: true`).
- **Regression semantics** — only rules that pass now and would fail afterwards are blocked (an already-broken
  baseline never locks a file); creating a missing protected file must satisfy every rule.
- **INVARIANTS.json self-protection** — deleting / renaming / duplicating / disabling an `INV-*`, changing its
  `id`/`title`/`severity`/`userStatement`/`file`, or removing any rule (pattern + flags) is a violation of that ID.
  Adding new `INV-*` or extra rules is always allowed.
- **run_command** — blocks `git commit --no-verify|-n|-…n…`, `core.hooksPath` overrides (plugins repo or ambiguous
  target), removal of `.git/hooks/pre-commit`, `git_checkpoint.ps1 -Force`, and direct shell writes to
  `INVARIANTS.json` or protected files. Sidebar `-Action dispatch|spawn|followup` prompts are not treated as writes.
- **Override gate** — `hasUserOverrideInInput(lastUserInput, id)` is true only if the kernel-supplied user prompt
  contains the exact ID **and** an approval phrase (`确认修改|允许修改|同意修改|确认放宽|允许破坏|批准修改|confirm override|approve override|unlock`).
  Sub-agents are never exempt and sub-agent briefs never carry overrides.
- **Failure mode** — internal errors fail **closed** if the payload touches a protected file, otherwise open.

## Usage

```powershell
# Verify all invariants on disk (exit 0 = all pass)
node ~\.gemini\config\plugins\invariant-guard\bin\verify_invariants.mjs [--json] [--quiet] [--no-git]

# Hook CLI (stdin JSON -> stdout {"decision":"allow"} | {"decision":"deny","reason":"..."})
Get-Content payload.json | node ~\.gemini\config\plugins\invariant-guard\hooks\invariant_guard.mjs pre
node ~\.gemini\config\plugins\invariant-guard\hooks\invariant_guard.mjs verify

# Verified Git checkpoints for ~\.gemini\config\plugins
$cp = "~\.gemini\config\plugins\invariant-guard\bin\git_checkpoint.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -File $cp -Action status
powershell -NoProfile -ExecutionPolicy Bypass -File $cp -Action diff [-CommitHash <rev>]
powershell -NoProfile -ExecutionPolicy Bypass -File $cp -Action commit -Message "feat: ..."   # aborts if any INV fails
powershell -NoProfile -ExecutionPolicy Bypass -File $cp -Action log [-Count 20]
powershell -NoProfile -ExecutionPolicy Bypass -File $cp -Action rollback -CommitHash <rev>    # new commit, auto-undo if INV fails
```

## Programmatic API (`hooks/invariant_guard.mjs`)

`loadInvariants()`, `checkTextAgainstInvariant(text, inv)`, `evaluatePreToolUse(payload)`, `verifyAllOnDisk()`,
`hasUserOverrideInInput(lastUserInput, invId)`, plus helpers `simulateEdit`, `validateRegistry`, `parseInvariantsText`.

Payload shape (same as `plan-and-execute/hooks/pipeline_guard.mjs`):
`{ conversationId, lastUserInput, transcriptPath, toolCall: { name, args } }`.

## Adding a new invariant

Append an entry (via `edit_file`) with `id`, `title`, `severity`, `userStatement`, `file` (absolute path),
`mustMatch: [{ pattern, flags?, description }]`, `mustNotMatch: [...]`, then run `verify_invariants.mjs`
to confirm the current baseline passes 100 %.

## Known limits

- Shell writes through variables/indirection (e.g. `$f = ...; Set-Content $f`) cannot be attributed to a file;
  verification at commit time (`git_checkpoint.ps1` / pre-commit) is the backstop.
- Shell-write detection is heuristic: a command that only *reads* `INVARIANTS.json` with a copy verb
  (`Copy-Item INVARIANTS.json backup.json`) is conservatively denied.
