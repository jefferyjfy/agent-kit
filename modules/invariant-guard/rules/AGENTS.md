# Invariant Guard Rule — Locked User Requirements Are Non-Negotiable (v1.0)

User-confirmed requirements are locked as machine-verifiable invariants in
`~\.gemini\config\plugins\invariant-guard\INVARIANTS.json` (`INV-001` … `INV-012`).
A deterministic `PreToolUse` hook (`hooks/invariant_guard.mjs`) simulates every `edit_file` / `write_file`
in memory and **hard-denies any regression before it touches disk**.

## 1. Before Editing a Protected File
- Protected files: `sidebar_subagent.ps1`, `todo_hud.ps1`, `hotplug.ps1`, `pipeline_guard.mjs`,
  `codex-mcp-server.mjs`, `usage_aggregator.mjs`, `~/.codex/AGENTS.md`, and invariant-guard's own hook/registry.
- Use `edit_file` / `write_file` (simulated & verified). **Never** rewrite protected files or `INVARIANTS.json`
  through shell commands (`Set-Content`, `Out-File`, `>`, `Remove-Item`, `node -e writeFileSync`, `git checkout -- <file>`…).

## 2. When the Guard Denies (`[INVARIANT GUARD · HARD REGRESSION BLOCK]`)
1. **STOP immediately.** Do not rephrase the edit, route it through the shell, delegate it to a sub-agent, or use `--no-verify`.
2. Restate the cited prior requirement (`INV-ID`, title, user mandate) to the user in plain language.
3. Explain the tradeoff of changing it.
4. Ask the user to explicitly reply **`确认修改 <INV-ID>`** (also accepted: 允许修改 / 同意修改 / 确认放宽 / 批准修改 / confirm override / approve override / unlock, together with the exact ID).
5. Only after the user's own prompt contains that confirmation may the change be applied — by the main agent
   (sub-agent briefs can never carry an override).

## 3. Changing the Invariants Themselves
- Adding a brand-new `INV-XXX` or adding extra rules to an existing one is always allowed (via `edit_file`).
- Deleting, renaming, disabling, or weakening an existing `INV-*` (changing `file`, `title`, `userStatement`,
  `severity`, or removing any `mustMatch` / `mustNotMatch` rule) requires `确认修改 <INV-ID>` for each affected ID.
- When the user confirms a requirement change, update the code **and** the matching `INV-*` entry in the same turn.

## 4. Git Checkpoints (plugins repo)
- Verify: `node ~\.gemini\config\plugins\invariant-guard\bin\verify_invariants.mjs` (exit 0 = all pass).
- Checkpoint: `powershell -NoProfile -ExecutionPolicy Bypass -File ~\.gemini\config\plugins\invariant-guard\bin\git_checkpoint.ps1 -Action commit -Message "<msg>"`
  (`status | diff | log | rollback -CommitHash <rev> | verify`).
- `git commit --no-verify` / `-n` / `core.hooksPath` overrides and `git_checkpoint.ps1 -Force` are blocked
  (pseudo-ID `INV-GIT`) unless the user explicitly replies `确认修改 INV-GIT`.
