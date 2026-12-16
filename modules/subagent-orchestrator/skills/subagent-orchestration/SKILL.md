---
name: subagent-orchestration
description: >-
  Tri-Model Orchestra v3.0 (Gemini 4 x Claude 5.5 x Codex Plus) playbook and
  executable run_workflow Flow templates (including tri_orchestra_flow.py) for
  orchestrating specialist subagents (crew-scout, crew-builder, crew-verifier,
  crew-critic), Claude 5.5 isolated sub-conversations, and Codex Plus with
  4-tier quota-aware routing, structured Task contracts, JSON Schema outputs,
  3-tier guardrail retry loops, and unified cross-model verification.
---

# Tri-Model Orchestra & Crew Subagent Playbook (v3.0)

This playbook upgrades Antigravity's CrewAI-inspired orchestration (**Role Capability Contracts**, **Structured Tasks**, **3-Tier Guardrails**, **Programmatic Flows**, and **Hierarchical Conductor**) to **Tri-Model Orchestra v3.0**: coordinating **Google Gemini 4**, **Anthropic Claude 5.5**, and **OpenAI Codex Plus** across three independent quota pools with zero extra API billing.

---

## 1. Tri-Model Architecture & Independent Quota Pools

| Engine | Model Slugs / Aliases | Quota Pool & Billing Safety | Best-Fit Orchestra Roles | Dispatch Mechanism |
| :--- | :--- | :--- | :--- | :--- |
| **Gemini 4** | `gemini-4-neon-high` (`neon`), `gemini-4-carbon-high` (`carbon`), `gemini-4-hydrogen-high` (`hydrogen`), `flash`, `flash_lite` | Antigravity Gemini Pool | **Conductor** (main planning & synthesis), fast parallel read-only recon (`crew-scout` / `flash`), browser & multimodal tasks, empirical QA (`crew-verifier`) | Main session, `invoke_subagent`, `run_workflow`, or `sidebar_subagent.ps1 -Engine gemini` |
| **Claude 5.5** | `claude-opus-5-5-high` (`opus`), `claude-opus-5-5-medium`, `claude-sonnet-5-5-high` (`sonnet`), `claude-sonnet-5-5-medium` | **100% Independent** Antigravity Claude Pool | Deep multi-file architecture/coding & complex refactoring (**Opus 5.5**); polished writing, resumes, docs & test suites (**Sonnet 5.5**); **Red-tier Blind-First Review failover** | `sidebar_subagent.ps1 -Action spawn -Engine claude -Model opus\|sonnet` + background `-Action wait` |
| **Codex Plus** | `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6.1-sol` | Local ChatGPT Plus OAuth Pool (**Triple-Lock**: 0 API Key billing, **98% auto circuit-breaker** blocking paid Credits) | **Contract Gate** (interface/state review), **Disjoint Co-Builder** (`workspace-write`), **Blind-First Cross-Model Reviewer** (`codex_review` / `codex_ask`) | `codex-collab-bridge` v3.0 (`codex_ask`, `codex_reply`, `codex_review`, `codex_status`, `codex_set_model`) |

---

## 2. Pre-Dispatch Quota Check & 4-Tier Dynamic Routing

Before spawning multi-agent workloads or calling Codex Plus, read the live unified quota snapshot so routing adapts automatically to all three pools:

```powershell
# Refresh & print unified Gemini 4 + Claude 5.5 + Codex Plus snapshot + orchestra routing mode
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" -Action quota
```

*(Alternatively, read `~\.gemini\config\plugins\plan-and-execute\.state\usage_snapshot.json` directly or call `codex_status`.)*

### 4-Tier Quota-Aware Dynamic Routing Matrix (`usage_aggregator.mjs:computeOrchestraRouting`)

| Tier / Mode | Trigger Condition | Recon & Verify | Heavy Build / Writing | Contract Gate & Blind-First Review |
| :--- | :--- | :--- | :--- | :--- |
| **Green** `green_tri_full` | Codex allowed (`circuit=CLOSED`), `5h ≥ 35%`, `7d ≥ 25%`, Gemini `≥ 25%` | Gemini `flash` (`crew-scout` / `crew-verifier`) | Split across **Claude Opus/Sonnet 5.5** + Gemini 4 Neon (+ optional Codex Disjoint Co-Builder) | **Codex Plus** (`codex_review` / `codex_ask` with `output_schema`) |
| **Yellow** `yellow_codex_throttled` | Codex `5h < 35%` (`15%–35%`) or `7d < 25%` (`10%–25%`) | Gemini `flash` | **Freeze Codex Co-Builder**; route heavy coding/writing to **Claude Opus/Sonnet 5.5** | Reserve **Codex Plus** strictly for **1 final Blind-First Review**; intermediate checks via Claude |
| **Red** `red_codex_protected` | Codex `5h < 15%`, `7d < 10%`, or Triple-Lock `circuit=OPEN` (`≥ 98%` used) | Gemini `flash` (or `sonnet` if Gemini low) | **Claude Sonnet/Opus 5.5** + Gemini 4 (0 Codex calls; 0 paid Credits risk) | **Automatic Failover → Claude Opus 5.5 High** isolated sub-agent (`-Engine claude -Model opus -TaskType review`) |
| **Blue** `blue_gemini_protected` | Codex healthy, Gemini `< 25%`, Claude `≥ 40%` | Lightweight Gemini `flash` / `sonnet-medium` | Offload heavy Builder/Writer/Critic slices to **Claude 5.5** + **Codex Plus** | **Codex Plus** (or Claude Opus 5.5) |

---

## 3. Specialist Crew Roster & Cross-Engine Sub-Agents

### A. Native Specialist Crew (`agents/*.md`, via `invoke_subagent` or `run_workflow`)

| Agent (`TypeName`) | Tools Policy | When to Deploy | Key Guardrail |
| :--- | :--- | :--- | :--- |
| **`crew-scout`** | `read_file`, `search_web` (Read-only) | Parallel subsystem mapping, call-site discovery, competing bug hypotheses (`Model: "flash"`) | Every claim must cite `file:line` or URL |
| **`crew-builder`** | `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task` | Parallel feature/refactor slices against a locked interface | Edits **only** assigned `write_paths`; idempotent on retry |
| **`crew-verifier`** | `read_file`, `edit_file`, `write_file`, `run_command`, `manage_task` | Independent build/test/lint & ownership boundary verification | Never silently patches production code |
| **`crew-critic`** | `read_file`, `search_web` (Read-only) | Parallel orthogonal audits (Security + Concurrency + Compat) | Every finding requires `file:line` + trigger + verification step |

### B. Isolated Cross-Engine Persistent Slot Pool (`sidebar_subagent.ps1` v4.0 — Claude 5.5 & Gemini 4)

Use `sidebar_subagent.ps1 -Action dispatch -Slot "<slot>"` whenever you want **Claude Opus 5.5 / Sonnet 5.5** (independent quota pool) or sidebar-visible isolated sub-conversations. **Persistent Slot Reuse First** (modeled after Claude Code): same-scenario follow-ups automatically resume the warm `IDLE` sub-agent in `.state/subagent_pool.json` (up to `MaxTurns=6` or `MaxTranscriptKB=220`, then auto-rotate with a compact handoff summary), and `PreToolUse` hard-blocks wasteful duplicate `-Action spawn` calls unless `-Fresh` is passed:

```powershell
# 1. Smart Slot Dispatch (Turn 1 spawns & registers slot; Turn 2+ on same -Slot reuses warm context!)
#    Pass -Fresh ONLY for a brand-new unrelated scenario or Blind-First Review (slot="blind-review")
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" `
  -Action dispatch -Slot "core-builder" -Engine claude -Model opus -TaskType build -Role "Core-Builder" -Title "Refactor auth layer" -TaskPrompt "<Task Contract or incremental follow-up>"

# 2. IMMEDIATELY arm non-blocking background auto-wakeup (run_command with WaitMsBeforeAsync: 500, NotificationTimeoutSeconds: 600)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" `
  -Action wait -TargetConversationId "<id1>,<id2>"

# 3. Inspect live warm slots, turn counts, and transcript sizes anytime
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" -Action pool
```

After `-Action wait` backgrounds at 500ms, end your turn with clickable `[<主对话名> ▸ <角色> · <模型徽章>](conversation://<id>)` links. When the isolated sub-agent finishes its turn (verified past the pre-dispatch baseline) and transitions to `IDLE`, the OS `FileSystemWatcher` finishes and wakes you up automatically with every report.

---

## 4. Standard Task & Result Contract

Separate **what to deliver** (`expected_output` / `schema`) from **how acceptance is proven** (`acceptance` / `guardrails`):

### Task Brief Template (for `invoke_subagent`, `sidebar_subagent.ps1`, `codex_ask`, or `run_workflow`)
```markdown
## Task: <task_id> — <short title>
- **Assigned Engine / Model**: <Gemini 4 Flash | Claude Opus 5.5 | Claude Sonnet 5.5 | Codex Plus>
- **Goal**: <1-sentence deliverable>
- **Dependencies / Locked Context**: <interfaces, types, prior findings>
- **Read Scope**: <directories/files to inspect>
- **Write Paths (EXCLUSIVE)**: <exact files allowed to edit, or "NONE (read-only)">
- **Acceptance Criteria**:
  1. <concrete check 1>
  2. <concrete check 2>
- **Retry Budget**: Max 2 targeted fixes if verification fails.
```

### Standard JSON Result Schema (for `run_workflow` `schema=...`)
```python
CREW_RESULT_SCHEMA = {
    "type": "object",
    "required": ["task_id", "status", "summary", "artifacts", "evidence", "blockers"],
    "properties": {
        "task_id": {"type": "string"},
        "status": {"type": "string", "enum": ["done", "failed", "blocked"]},
        "summary": {"type": "string"},
        "artifacts": {"type": "array", "items": {"type": "string"}},
        "evidence": {"type": "array", "items": {"type": "string"}},
        "checks": {
            "type": "array",
            "items": {
                "type": "object",
                "required": ["command", "exit_code", "passed"],
                "properties": {
                    "command": {"type": "string"},
                    "exit_code": {"type": "integer"},
                    "passed": {"type": "boolean"},
                },
            },
        },
        "blockers": {"type": "array", "items": {"type": "string"}},
    },
}
```

---

## 5. Workspace Isolation Semantics (Critical!)

- **`workspace="inherit"` (Default & Most Common)**:
  - Shares the live workspace directly.
  - **Best for**: All read-only `crew-scout` / `crew-critic` runs, AND parallel `crew-builder` / Claude / Codex runs when `write_paths` are **strictly disjoint** and builders avoid workspace-wide mutating commands (`git checkout`, global `rm`/clean, package installs).
  - Edits remain immediately on disk in the user's workspace.
- **`workspace="share"` / `workspace="branch"` (Ephemeral Isolated Worktrees)**:
  - Creates an isolated working copy for concurrent builds/tests that would otherwise collide on shared build artifacts or overlapping files.
  - **CRITICAL**: In `run_workflow` (and when subagents are killed), `share` and `branch` workspaces are **ephemeral and deleted when the agent exits**! Instruct `crew-builder` to commit to a named git branch or return a unified diff/patch in its `finish` payload so the Conductor can integrate before cleanup.

---

## 6. Reusable Crew & Tri-Model Flows (`run_workflow` Templates)

Read `run-workflow` skill before invoking `run_workflow`. Ready-to-adapt Python Flow templates live in `./templates/`:

1. **Flow A — Parallel Recon (`./templates/recon_flow.py`)**:
   - `phase("Parallel Recon")` → `parallel(slices, crew-scout)` with structured JSON evidence → aggregated architectural brief.
2. **Flow B — Build + 3-Tier Guardrail Retry (`./templates/build_verify_flow.py`)**:
   - `phase("Parallel Disjoint Build")` → stateful `crew-builder` handles (`b = agent(...)`) across disjoint slices → `phase("Guardrail Verification")` → checks Schema + `write_paths` ownership + `crew-verifier` test run → targeted retry loop (`max_retries = 2`).
3. **Flow C — Multi-Angle Adversarial Audit (`./templates/review_flow.py`)**:
   - `phase("Parallel Adversarial Critique")` → fans out `crew-critic` across orthogonal lenses (Correctness/Concurrency, Security/Boundaries, Compatibility/Test Gaps) → prioritizes `blocking` / `major` findings.
4. **Flow D — Tri-Model Orchestra End-to-End (`./templates/tri_orchestra_flow.py`)** *(NEW in v3.0)*:
   - Full staged **Quota Preflight → Parallel Recon (`Gemini Flash`) → Tri-Model Disjoint Build (`Gemini + Claude 5.5` isolated bridge) → Empirical Verify & 3-Tier Guardrail Retry (`crew-verifier`) → Quota-Aware Blind-First Cross-Model Review (`Codex Plus` in Green/Yellow, automatic `Claude Opus 5.5` failover in Red)**.
   - Valid standard Python (`py_compile` clean) supporting both CLI `--dry-run` quota plan inspection and `run_workflow` execution (`await run_tri_orchestra(args)`).

---

## 7. Conductor Anti-Patterns to Avoid

1. **Over-staffing**: Never spawn 3 engines or 4 agents for a 20-line single-file change.
2. **Quota blindness**: Never hammer Codex Plus without checking `usage_snapshot.json` / `codex_status` — respect Yellow throttling (`5h < 35%`) and Red failover (`5h < 15%` or tripped `98%` guard).
3. **Context broadcasting**: Pass each specialist *only* its slice, locked contract, and `write_paths`, not the entire chat dump.
4. **Duplicate general reviews**: Do not run `crew-critic` + `codex_review` + Claude Opus review on the exact same general prompt. Pair `crew-verifier` (empirical execution) with **one** primary blind-first reviewer (`Codex Plus` in Green/Yellow, `Claude Opus 5.5` in Red).
5. **Unbounded loops**: Cap builder↔verifier retries at 2; if still failing, escalate or arbitrate empirically.
