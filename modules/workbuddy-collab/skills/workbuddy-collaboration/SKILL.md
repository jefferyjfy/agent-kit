---
name: workbuddy-collaboration
description: Official background collaboration with local WorkBuddy Code CLI (@tencent-ai/codebuddy-code) via workbuddy-bridge MCP (workbuddy_status, workbuddy_ask, workbuddy_reply, workbuddy_search, workbuddy_set_model). Uses the user's official /login session with zero reverse-proxy and zero credential extraction.
---

# WorkBuddy Code Official CLI Bridge

Use `workbuddy-bridge` MCP whenever you want to offload web search, documentation synthesis, or secondary helper sub-tasks to the user's officially logged-in **WorkBuddy Code (`codebuddy`)** membership quota without consuming Gemini 4 / Claude 5.5 / Codex Plus pools.

## Tools
1. **`workbuddy_status`**: Check official `codebuddy` CLI binary path, version, configured default models, credit ledger status, and recent sessions.
2. **`workbuddy_search`**: Fast read-only `WebSearch,WebFetch` offload for online lookup and synthesis (defaults to credit-efficient `deepseek-v4.1-flash`).
3. **`workbuddy_ask`**: General background task delegation supporting `mode` (`read_only` | `web_search` | `pure_llm` | `workspace_write`), flagship models (`deepseek-v4.1-flash`, `deepseek-v4-pro`, `kimi-k3.1-pro`, `kimi-k3.1-pro-highspeed`, `glm-5.4`, `hy4flash-free`, plus extended catalog), `effort` (`low` | `medium` | `high` | `xhigh` | `max`), and persistent `slot` session reuse (`--resume`).
4. **`workbuddy_reply`**: Continue an existing WorkBuddy `session_id`.
5. **`workbuddy_set_model`**: Persist preferred `default_model`, `search_model`, and `default_effort`.

## Anti-CoT-Contamination Guarantee (`cotIsolation: true`)
All cross-model WorkBuddy delegations enforce **Chain-of-Thought Isolation (`cotIsolation: true`)**:
- Internal reasoning traces / `<think>` blocks produced by external WorkBuddy models are stripped at the bridge boundary and **never injected** into the host Antigravity orchestrator's reasoning context.
- Only final verified answers, source URLs, or structured JSON outputs (`json_schema`) cross back to the caller.
- This prevents stylistic drift, reasoning-trace bloat, and cognitive anchoring during independent Blind-First Reviews or multi-model arbitration.

## Monthly Credit Ledger & Calibration
WorkBuddy credit consumption and daily check-in bonuses are tracked locally under `$HOME\.gemini\config\plugins\workbuddy-collab\.state\`:
- **`workbuddy_quota.json`**:
  - Tracks monthly allowance/usage keyed by `monthKey` (`YYYY-MM`) with automatic month-boundary rollover.
  - Accumulates `checkinBonus` from daily check-ins, guarded by `lastCheckinBonusDate` (`YYYY-MM-DD`) so re-runs never double-count the same day's bonus.
  - Supports manual remaining-credit calibration (reconciling local estimates with the official WorkBuddy Desktop credit balance).
- **Credit-Aware Model Selection**:
  - `hy4flash-free` (`0x`, official limited-time free): lightweight daily tasks.
  - `deepseek-v4.1-flash` (`~0.11x`): default for `workbuddy_search`, quick summaries, and drafting.
  - `deepseek-v4-pro` (`~0.5x`): deep reasoning and complex coding delegation.
  - `glm-5.4` (`~0.7–1.0x`): Chinese writing and structured engineering.
  - `kimi-k3.1-pro` (`~1.2–1.6x`): long-context multi-document synthesis.

## Daily Auto-Checkin & Windows Task Scheduler
An official, zero-credential Windows UI Automation helper keeps daily check-in credits claimed automatically without stealing the mouse cursor or leaving extra windows behind:

- **Compliance & Safety**:
  - Uses **only** official WorkBuddy Desktop executable discovery (Registry Uninstall / standard install paths / Start Menu shortcuts), Windows `UIAutomationClient` (`InvokePattern` / `ExpandCollapsePattern`), and non-secret `[Checkin]` status lines from `WorkBuddy\logs\main.log` (strictly filtering out any `password|token|secret|cookie|auth|Bearer` lines).
  - Never reads `.workbuddy` / `.codebuddy` auth/token/cookie files and never calls undocumented private APIs.
  - Never bypasses login screens or CAPTCHAs: if a login/QR/CAPTCHA prompt is detected, it stops cleanly and records `lastStatus: "needs_user_action"`.
  - **Auto-Close**: If WorkBuddy Desktop was not running before check-in started, the script gracefully closes the processes it launched once check-in completes (unless `-KeepOpen` is passed).
  - Updates `.state/workbuddy_checkin.json` (last 30 history entries + fast-path cache for `<100ms` repeat checks) and applies newly earned credits to `.state/workbuddy_quota.json`.

### Script Usage (`workbuddy_auto_checkin.ps1`)
```powershell
# Safe diagnostic dry-run (discovers WorkBuddy.exe & inspects today's state without launching)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\workbuddy-collab\scripts\workbuddy_auto_checkin.ps1" -DryRun

# Normal run (skips immediately if already claimed today; auto-closes if not previously open)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\workbuddy-collab\scripts\workbuddy_auto_checkin.ps1"

# Force re-check and keep WorkBuddy window open
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\workbuddy-collab\scripts\workbuddy_auto_checkin.ps1" -Force -KeepOpen -TimeoutSeconds 45
```

### Windows Task Scheduler Installer (`install_checkin_task.ps1`)
Registers `WorkBuddy-Daily-AutoCheckin` under the current user (`LogonType Interactive`, `RunLevel Limited` — **no admin/UAC prompt required**) with two triggers: **AtLogOn** (default 60s delay so Wi-Fi/network settles) + **Daily catch-up** (default `09:05`).

```powershell
# Install scheduled task (AtLogOn +60s & Daily 09:05)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\workbuddy-collab\scripts\install_checkin_task.ps1" -Action install -DailyTime "09:05" -LogonDelaySeconds 60

# Inspect scheduled task status (JSON output)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\workbuddy-collab\scripts\install_checkin_task.ps1" -Action status

# Run check-in immediately via installer wrapper
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\workbuddy-collab\scripts\install_checkin_task.ps1" -Action run

# Remove scheduled task cleanly
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\workbuddy-collab\scripts\install_checkin_task.ps1" -Action uninstall
```

## First-Time Login (Official CLI Only)
If any call reports `Authentication required`, ask the user to run `codebuddy` in a terminal and execute `/login` once. Never extract or reverse-proxy internal WorkBuddy tokens.
