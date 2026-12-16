---
name: plan-and-execute
description: >-
  Drives the Plan & Execute v3.0 Tri-Model Orchestra UI & lifecycle suite:
  Overview-style Top-Right Live Strikethrough Todo Box (todo_open_box & todo_tick),
  the Models & Usage dashboard MCP App (open_models_usage) & Top-Right Tri-Model
  Real-Time Quota HUD, the live Sidecar Cockpit (sidecar://plan-and-execute/agent_cockpit/),
  and Gemini 4 / Claude 5.5 isolated auto-wake sub-agent orchestration via sidebar_subagent.ps1.
---

# Plan & Execute v3.0 (`plan-and-execute`)

Tri-Model Orchestra v3.0 control plane combining:
1. **Top-Right `Overview`-Matched Live Todo Box** (`todo_open_box` & `todo_tick`)
2. **Models & Usage Dashboard (`open_models_usage`) & Top-Right Tri-Model Real-Time Quota HUD**
3. **Isolated Cross-Engine Sub-Agent Orchestration & Kernel Auto-Wakeup** (`sidebar_subagent.ps1` v3.0 — Gemini 4 & Claude 5.5)
4. **Live Tri-Model Sidecar Cockpit** (`sidecar://plan-and-execute/agent_cockpit/`)

---

## 1. Driving the Live `Overview`-Style Top-Right Todo Box (`plan-and-execute_todo`)

Never substitute static plain-text numbered plans for the live Todo widget:

1. **Kickoff Once at Task Start**:
   Call `call_mcp_tool`:
   - `ServerName`: `"plan-and-execute_todo"`
   - `ToolName`: `"todo_open_box"`
   - `Arguments`:
     ```json
     {
       "title": "Todo List",
       "conversation_id": "<current Conversation ID>",
       "steps": [
         { "title": "勘察模块入口与实时配额", "status": "in_progress" },
         { "title": "多引擎并行实现核心改动", "status": "pending" },
         { "title": "实测验收与跨模型盲审", "status": "pending" }
       ]
     }
     ```
2. **Live Strikethrough on Every Step Boundary**:
   Call `todo_tick` (`{ "conversation_id": "<id>", "done_indices": [0], "active_index": 1 }`) alongside `update_steps`. Completed items cross out (`~~划掉~~`) in real time in the top-right HUD pinned directly beneath `Overview` (per-window/per-conversation isolated).
3. **Auto-Disappear Closure**:
   Call `todo_tick` with `{ "conversation_id": "<id>", "complete_all": true, "active_index": -1 }` before your final reply. All items display crossed out for 1.5s and then **fade out and vanish cleanly**.

---

## 2. Models & Usage Dashboard (`open_models_usage`) & Top-Right Tri-Model Quota HUD

### A. Opening the `Models & Usage` Panel (`open_models_usage`)
Call `call_mcp_tool` whenever the user asks to inspect quotas, verify zero-API-billing protection, or tune Codex Plus models:
- `ServerName`: `"plan-and-execute_todo"`
- `ToolName`: `"open_models_usage"`
- `Arguments` (all optional):
  ```json
  {
    "refresh": true,
    "focus": "all"
  }
  ```
  - `focus`: `"all"` | `"gemini"` | `"claude"` | `"codex"` | `"guard"`.
  - Surfaces live remaining % and reset countdowns across all **three independent quota pools**:
    1. **Google Gemini 4** (`Neon / Carbon / Hydrogen / Orchestrator`, Antigravity Gemini pool)
    2. **Anthropic Claude 5.5** (`Opus 5.5 / Sonnet 5.5`, 100% independent Antigravity Claude pool)
    3. **OpenAI Codex Plus** (`GPT-6.2-Sol / Astra / GPT-6.1-Terra / Sol`, local ChatGPT Plus OAuth 5h & 7d windows + **Triple-Lock 98% Zero-Credits Circuit Breaker**)
  - Displays the active **4-Tier Dynamic Routing Lamp** (绿灯 / 黄灯 / 红灯 / 蓝灯) and supports interactive one-click Codex default model/reasoning switching (`codex_set_default_model` / `/api/codex/model`), Triple-Lock guard threshold updates, `config.toml` auto-repair (`codex_update_plus_lock` / `/api/codex/plus-lock`), and HUD usage visibility toggle (`alwaysShowHudUsage`).

### B. Top-Right Tri-Model Real-Time Quota HUD & Unified Snapshot
- `usage_aggregator.mjs` aggregates live telemetry into `~\.gemini\config\plugins\plan-and-execute\.state\usage_snapshot.json` (kept fresh automatically by the `agent_cockpit` sidecar every 8s, by `codex-collab-bridge` post-turn, and by `sidebar_subagent.ps1`).
- The top-right WPF HUD (`todo_hud.ps1`) and sidecar top capsule strip (`✦ Gemini 4` | `◆ Claude 5.5` | `◈ Codex Plus`) render real-time remaining quotas so you can see all three pools at a glance (`hud_prefs.json` → `alwaysShowUsageBar`).

---

## 3. Tri-Model Orchestra v3.0 Isolated Sub-Agents & Auto-Wakeup (`sidebar_subagent.ps1`)

### Pre-Dispatch Quota Check & 4-Tier Dynamic Routing
Before fanning out sub-agents, check live pool health:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" -Action quota
```

| Lamp / Mode | Threshold | Routing Behavior |
| :--- | :--- | :--- |
| **绿灯 `green_tri_full`** | Codex `5h ≥ 35%`, `7d ≥ 25%`, `circuit=CLOSED`, Gemini `≥ 25%` | Full Tri-Model: Gemini 4 (Conductor / `flash` Scout / Verifier) + Claude 5.5 (Build / Writing) + Codex Plus (Contract Gate / Co-Build / Blind Review) |
| **黄灯 `yellow_codex_throttled`** | Codex `5h < 35%` (`15%–35%`) or `7d < 25%` | Freeze Codex co-building; save Codex strictly for final Blind Review; route coding to **Claude Opus/Sonnet 5.5** |
| **红灯 `red_codex_protected`** | Codex `5h < 15%`, `7d < 10%`, or 98% circuit `OPEN` | Pause Codex (0 paid Credits risk); **auto-failover Blind-First Review to Claude Opus 5.5** (`-Engine claude -Model opus -TaskType review`) |
| **蓝灯 `blue_gemini_protected`** | Gemini `< 25%` and Claude `≥ 40%` | Keep Gemini lightweight; offload heavy Builder/Writer/Critic tasks to **Claude 5.5** + **Codex Plus** |

### Supported `-Engine`, `-Model`, and `-TaskType` Values
- **`-Engine`**: `auto` (quota-aware routing by `-TaskType`) | `gemini` | `claude`
- **`-TaskType`**: `general` | `recon` | `build` | `review` | `verify` | `writing`
- **`-Model` aliases**:
  - **Claude 5.5 Pool**: `opus` (`claude-opus-5-5-high`), `opus-medium`, `opus-low`, `sonnet` (`claude-sonnet-5-5-high`), `sonnet-medium`, `sonnet-low`
  - **Gemini 4 Pool**: `neon` (`gemini-4-neon-high`), `neon-xhigh`, `neon-medium`, `carbon`, `hydrogen`, `flash`, `flash_lite`, `pro`

### Mandatory 3-Step Spawn → Background `wait` → Auto-Wakeup Loop
Because isolated sub-agents reside in a separate project (`[SubAgents]` / `plan-and-execute/agent_cockpit`), cross-project `send_message` is blocked by the host. Always pair `spawn` (or `followup`) with a non-blocking background `-Action wait`:

```powershell
# Step A: Spawn isolated Claude 5.5 or Gemini 4 sub-conversation(s)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" `
  -Action spawn -Engine claude -Model opus -TaskType build `
  -Role "Core-Builder" -Title "实现模块重构" -TaskPrompt "<完整任务契约与专属 write_paths>"

# Step B: Immediately arm background kernel auto-wakeup (call run_command with WaitMsBeforeAsync: 500, NotificationTimeoutSeconds: 600)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" `
  -Action wait -TargetConversationId "<id1>,<id2>"
```

- **Step C — Immediate Live Visibility**: Once `-Action wait` backgrounds at `500ms`, end your turn immediately and share clickable `[<主对话名> ▸ <角色名> · <模型徽章>](conversation://<id>)` links so the user can open and watch each sub-agent live in the sidebar.
- **Automatic Wakeup**: Each sub-agent writes its summary to its assigned `$reportPath` (`brain/<mainConv>/scratch/sub_reports/report-*.md`) and transitions to `IDLE`. The background `wait` process exits and automatically wakes the Main Agent with all collected reports!

### Follow-Up, Manual Collect, and Cleanup Commands
```powershell
# Send a targeted follow-up turn (pair with background -Action wait afterwards!)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" `
  -Action followup -TargetConversationId "<id>" -TaskPrompt "<追加指令或定向修复诊断>"

# Collect current report/transcript output without waiting
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" `
  -Action collect -TargetConversationId "<id1>,<id2>"

# Clean up sub-agent conversations for current parent (or -Action clean-all for all peer-subagent conversations)
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" `
  -Action clean
```

---

## 4. Tri-Model Sidecar Cockpit (`sidecar://plan-and-execute/agent_cockpit/`)

The upgraded **`模型用量 & 三模型看板`** sidecar displays:
- **Top Live Quota Capsule Strip**: `✦ Gemini 4` | `◆ Claude 5.5` | `◈ Codex Plus` (click any capsule to jump to `模型与额度`).
- **Real-Time Strikethrough Todo Card**: Mirrors the active Todo board progress live.
- **3 Integrated Tabs**:
  1. **`子对话窗口`**: Lists Main Coordinator + every isolated sub-agent with engine/model badge (`Gemini 4` / `Claude Opus 5.5` / `Sonnet 5.5`), live status dot, current activity, and one-click `点开对话 ↗` / `↩ 回主对话`.
  2. **`模型与额度 (Models & Usage)`**: Full tri-pool usage breakdown, 4-tier routing lamp, one-click Codex Plus model/effort switcher, and Triple-Lock 98% guard controls + `config.toml` repair.
  3. **`派活与交流演变`**: Chronological cross-agent message feed (`主 Agent → 子 Agent`, `followup`, reports, Swarm posts, and recent Codex Plus sessions).
