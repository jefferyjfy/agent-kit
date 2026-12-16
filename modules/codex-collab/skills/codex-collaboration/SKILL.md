---
name: codex-collaboration
description: >-
  v3.0 protocols for Tri-Model Orchestra collaboration between Antigravity
  (Gemini 4 + Claude 5.5) and local OpenAI Codex Plus via codex-collab-bridge
  (codex_ask, codex_reply, codex_review, codex_status, codex_set_model),
  enforcing Triple-Lock Zero-API-Billing & 98% Credits circuit-breaker,
  4-tier quota-aware routing with seamless Claude Opus 5.5 failover,
  output_schema JSON contracts, and empirical arbitration.
---

# Antigravity × Codex Plus × Claude 5.5 Playbook (v3.0 — Triple-Lock Edition)

This playbook integrates local OpenAI Codex into **Tri-Model Orchestra v3.0** as a strictly **ChatGPT Plus subscription-locked** cross-model Architect (Contract Gate), Disjoint Co-Builder, and Blind-First Reviewer, paired with automatic **Claude Opus/Sonnet 5.5** failover when Plus quotas tighten.

---

## 1. Triple-Lock Pure ChatGPT Plus Guard (Zero-API-Billing Architecture)

Implemented in `codex-collab/server/codex-mcp-server.mjs` v3.0 + `plan-and-execute/bin/usage_aggregator.mjs`:

1. **Lock 1 — Pre-Flight OAuth & Plan Verification**:
   - Inspects `~/.codex/auth.json` metadata (never logs or leaks tokens).
   - Blocks execution if `auth_mode !== "chatgpt"`, OAuth tokens are missing, `OPENAI_API_KEY` is non-empty, or account plan is outside `plus / pro / team / edu / enterprise`.
2. **Lock 2 — 26-Variable Env Sanitization + Forced CLI Flags**:
   - Strips 26 API/BaseURL/Cloud override env vars (`OPENAI_API_KEY`, `CODEX_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_ORG_ID`, `AWS_*`, etc.) before spawning `codex`.
   - Prepends forced OAuth flags on every invocation:
     ```text
     -c forced_login_method="chatgpt" -c model_provider="openai" -c chatgpt_base_url="https://chatgpt.com/backend-api/" -c service_tier="default"
     ```
3. **Lock 3 — 98% Quota Circuit Breaker & Post-Turn Telemetry**:
   - Reads live 5-hour (`window5h`) and 7-day (`window7d`) Plus `rate_limits` from `~/.codex/sessions/**/rollout-*.jsonl` (never passes `--ephemeral` so telemetry stays accurate).
   - Default guard settings in `plan-and-execute/.state/codex_plus_lock.json`: `maxUsedPercent5h = 98`, `maxUsedPercent7d = 98`, `allowCreditsFallback = false`.
   - Once either window reaches ≥ 98% (or `rate_limit_reached_type` / `spend_control_reached` is flagged), the circuit trips `OPEN` and blocks Codex before any paid Credits spillover can occur.
   - Post-turn, automatically refreshes `.state/usage_snapshot.json` for the Top-Right HUD and Sidecar **Models & Usage** panel.

---

## 2. MCP Tools Reference (`codex-collab-bridge` v3.0)

| Tool | Purpose | Key Arguments | Key Return Telemetry |
| :--- | :--- | :--- | :--- |
| **`codex_status`** | Pre-flight health, Triple-Lock checks, live 5h/7d quotas, available models & 4-tier routing mode | *(none)* | `plus_quota_guard`, `guard_checks`, `available_models`, `tri_orchestra_routing`, `recent_sessions` |
| **`codex_set_model`** | Switch default Plus model, reasoning effort, circuit-breaker thresholds, or repair `config.toml` | `model` (`gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6.1-sol`), `reasoning_effort` (`low`–`ultra`), `max_used_5h_percent`, `max_used_7d_percent`, `repair_config` | `model_updated`, `guard_settings`, `repaired`, `plus_quota_guard`, `tri_orchestra_routing` |
| **`codex_ask`** | Start or auto-reuse a persistent slot session with optional strict JSON `output_schema` | `prompt`, `cwd`, `sandbox` (`read-only` default \| `workspace-write`), `slot` (e.g. `architect`, `co-builder`), `fresh` (`false` default), `max_turns` (`6` default), `output_schema`, `model`, `session_id`, `title`, `timeout_seconds` | `session_id`, `slot`, `dispatch_mode`, `reused`, `turn_count`, `reply`, `structured_output`, `activity`, `usage`, `plus_quota_guard` |
| **`codex_reply`** | Follow-up turn on an existing `session_id` (cap at 1–2 turns) | `session_id`, `prompt`, `cwd`, `output_schema`, `model`, `timeout_seconds` | `session_id`, `reply`, `structured_output`, `plus_quota_guard` |
| **`codex_review`** | Native blind-first `codex exec review` on git diff | `cwd`, `uncommitted` (default `true`), `base`, `commit`, `prompt`, `model`, `timeout_seconds` | `session_id`, `review`, `activity`, `usage`, `plus_quota_guard` |

### Available Codex Plus Model Tiers (from `~/.codex/models_cache.json`)
- **`gpt-6.2-sol`**: Fast go-to model for everyday coding & fast Contract Gate / review (500k context).
- **`gpt-6.2-astra`**: Deep reasoning for complex architecture/concurrency audits (272k context).
- **`gpt-6.1-terra`**: Efficient model strong at visual/UI reasoning and computer-use logic (500k context).
- **`gpt-6.1-sol`**: Reliable workhorse for coding and structured reviews (500k context).

### Switching Model or Repairing `config.toml`
```json
// Example: Switch to gpt-6.2-sol with medium reasoning & repair duplicate headers / rogue base_url
{
  "model": "gpt-6.2-sol",
  "reasoning_effort": "medium",
  "max_used_5h_percent": 98,
  "max_used_7d_percent": 98,
  "repair_config": true
}
```

---

## 3. 4-Tier Quota-Aware Codex Routing & Claude 5.5 Failover

Always inspect `codex_status`, `sidebar_subagent.ps1 -Action quota`, or `.state/usage_snapshot.json` before multi-turn Codex work:

| Mode | Condition | Codex Plus Policy | Fallback / Partner Engine |
| :--- | :--- | :--- | :--- |
| **Green** `green_tri_full` | `5h ≥ 35%`, `7d ≥ 25%`, `circuit=CLOSED`, Gemini `≥ 25%` | Full: Contract Gate + Disjoint Co-Builder + Blind-First Review | Gemini 4 (Recon/Verify) + Claude 5.5 (Deep Build/Writing) |
| **Yellow** `yellow_codex_throttled` | `5h 15%–35%` or `7d 10%–25%` | **Freeze Co-Builder & Q&A**; preserve **1 final Blind-First Review** only | Offload all heavy coding & intermediate review to **Claude Opus/Sonnet 5.5** |
| **Red** `red_codex_protected` | `5h < 15%`, `7d < 10%`, or `circuit=OPEN` (≥ 98%) | **0 Codex calls** (strict zero-overage protection) | **Seamless Failover**: Spawn **Claude Opus 5.5** (`sidebar_subagent.ps1 -Action spawn -Engine claude -Model opus -TaskType review`) + background `-Action wait` |
| **Blue** `blue_gemini_protected` | Gemini `< 25%`, Claude `≥ 40%`, Codex healthy | Active for Contract Gate, Review, and optional Co-Build | Heavy Build/Critic routed to **Claude 5.5** + **Codex Plus** |

---

## 4. Structured Review Schema Example (`output_schema`)

OpenAI/Codex `--output-schema` requires `"additionalProperties": false` and every property listed in `"required"`:

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["decision", "findings", "summary"],
  "properties": {
    "decision": { "type": "string", "enum": ["APPROVE", "CHANGES_REQUESTED"] },
    "summary": { "type": "string" },
    "findings": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["severity", "location", "trigger", "impact", "verification"],
        "properties": {
          "severity": { "type": "string", "enum": ["blocking", "major", "minor"] },
          "location": { "type": "string" },
          "trigger": { "type": "string" },
          "impact": { "type": "string" },
          "verification": { "type": "string" }
        }
      }
    }
  }
}
```

---

## 5. Tri-Model Collaboration Workflows

### Workflow 1: Contract Gate → Tri-Model Parallel Build → Blind-First Review
1. **Quota Preflight**: Check `codex_status` or `sidebar_subagent.ps1 -Action quota`.
2. **Contract Gate**: Draft shared interfaces/types; in Green mode, run 1 turn of `codex_ask(sandbox="read-only")` (in Yellow/Red, use Claude Opus 5.5) to catch spec flaws early.
3. **Parallel Build & Empirical Verify**: Fan out Gemini `crew-builder` and/or Claude 5.5 isolated sub-agents across strictly disjoint `write_paths`, then run `crew-verifier` for empirical test/lint checks.
4. **Blind-First Cross-Model Review**:
   - **Green / Yellow**: Call `codex_review` or `codex_ask(sandbox="read-only", output_schema=...)` passing *only* requirements + modified paths (omit builder rationales).
   - **Red**: Spawn `sidebar_subagent.ps1 -Action spawn -Engine claude -Model opus -TaskType review` + background `-Action wait` with the same blind-first brief.
5. **Targeted Fix & Re-Verify**: Fix confirmed `blocking`/`major` findings, re-run `crew-verifier`, and close with at most 1 `codex_reply` verification turn.

### Workflow 2: Disagreement Arbitration (Experiment Wins)
When Antigravity (Gemini/Claude) and Codex disagree on an invariant, race condition, or root cause:
1. Distill the disagreement into a falsifiable hypothesis (*"Does X fail/deadlock on input Y?"*).
2. Run a minimal reproduction or unit test via `run_command` or `crew-verifier`.
3. Let empirical exit codes settle the decision — never debate more than 1–2 `codex_reply` turns.

### Workflow 3: Disjoint Co-Implementation (Green Mode Only)
1. Confirm Green mode (`5h ≥ 35%`, `7d ≥ 25%`, `circuit=CLOSED`).
2. Lock the shared interface first and assign Codex an explicit, strictly non-overlapping `write_paths` list (`sandbox="workspace-write"`) while Gemini / Claude 5.5 build sibling slices.
3. Audit `git status` / `git diff` file ownership and run full integration verification via `crew-verifier`.
