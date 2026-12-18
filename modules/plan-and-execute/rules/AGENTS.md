# Mandatory Overview-Style Top-Right Todo, Tri-Model Quota HUD & Isolated Auto-Wake Sub-Agents Rule (v3.0)

## 1. Non-Movable `Overview`-Style Top-Right Todo Module & Tri-Model Quota HUD

- **Trigger Scope**: MANDATORY on **every task requiring 2 or more steps/actions**. Exempt ONLY for 1-turn pure Q&A.
- **Live Todo Workflow**: Never print fake static numbered lists in chat prose, and never ask the user to click a link. Drive `plan-and-execute_todo` (`todo_open_box` & `todo_tick`) alongside `update_steps` — this displays the dark `#131317` `Overview`-matched Todo List module fixed right beneath `Overview` in the top-right corner of ONLY the current conversation window, paired with the **Top-Right Tri-Model Real-Time Quota HUD** (`Gemini 4` / `Claude 5.5` / `Codex Plus 5h·7d` live remaining quotas from `.state/usage_snapshot.json`):
  1. **Kickoff**: Call `call_mcp_tool` on `"plan-and-execute_todo"` → `"todo_open_box"` (`title: "Todo List"`, `conversation_id: "<current Conversation ID>"`, `steps` with `step 0 = "in_progress"`, rest `"pending"`) in parallel with `update_steps`.
  2. **Step-by-Step Live Strikethrough**: Immediately as each step $k$ finishes and step $k+1$ starts, call `"todo_tick"` (`done_indices: [0, ..., k]`, `active_index: k + 1`) in parallel with `update_steps` so item $k$ gets crossed out (`~~划掉~~`) in real time.
  3. **Auto-Disappear Closure**: Call `"todo_tick"` with `complete_all: true` (and `update_steps` all `"done"`) before sending your final reply — the top-right Todo List shows all items crossed out for 1.5 seconds and then **fades out and vanishes completely**.
- **Models & Usage Dashboard (`open_models_usage`)**: Whenever the user asks to view/manage model quotas, switch Codex Plus models, or inspect the Triple-Lock zero-API-billing guard, call `call_mcp_tool` on `"plan-and-execute_todo"` → `"open_models_usage"` (`{ refresh: true, focus: "all" | "gemini" | "claude" | "codex" | "guard" }`) — or direct them to the `模型用量 & 三模型看板` sidecar (`sidecar://plan-and-execute/agent_cockpit/`).

## 2. Tri-Model Quota Check & 4-Tier Dynamic Routing (Before Multi-Agent Dispatch)

Before launching parallel sub-agents or heavy Codex/Claude workloads, check live quotas via `sidebar_subagent.ps1 -Action quota` (or read `~\.gemini\config\plugins\plan-and-execute\.state\usage_snapshot.json`):
- **Green** (`Codex 5h ≥ 35%` & `7d ≥ 25%`, `Gemini ≥ 25%`): Full Tri-Model Orchestra — Gemini 4 conducts & runs fast `flash` recon/verify; Claude 5.5 (`Opus`/`Sonnet`, 100% independent pool) handles deep coding/writing; Codex Plus handles Contract Gate, Disjoint Co-Build, and Blind-First Review.
- **Yellow** (`Codex 5h < 35%` or `7d < 25%`): Freeze Codex co-building; reserve Codex strictly for 1 final Blind-First Review and route coding to Claude 5.5 (`-Engine claude -Model opus|sonnet`).
- **Red** (`Codex 5h < 15%`, `7d < 10%`, or 98% Triple-Lock circuit `OPEN`): Pause all Codex calls (0 extra Credits/API billing); seamlessly route Blind-First Review to **Claude Opus 5.5** (`-Engine claude -Model opus -TaskType review`).
- **Blue** (`Gemini < 25%`, `Claude ≥ 40%`): Keep Gemini 4 lightweight and offload heavy Builder/Writer/Critic work to **Claude 5.5** + **Codex Plus**.

## 3. Isolated Tri-Model Sub-Agent Slot Pool v4.0, Anti-Sprawl Restraint & Built-In `Swarm` Harmony

- **ANTI-SPRAWL & BUILT-IN `SWARM` HARMONY**:
  - **Default Solo / Silent MCP First**: Do NOT spawn sidebar sub-agent windows for routine coding, debugging, or <4-file tasks! Prefer solo execution or windowless cross-pool MCP tools (`workbuddy_ask`, `codex_ask`, `dsh_ask`, or headless `invoke_subagent`).
  - **Zero Overlap with Built-In Bee `Swarm` (`/swarm`)**: When the user invokes `/swarm`, Antigravity's built-in `Swarm` plugin (`swarm_board` UI) handles internal multi-agent collaboration; never spawn `sidebar_subagent.ps1` windows inside an active `/swarm`.
  - **Cap Standard Slots**: Only invoke `sidebar_subagent.ps1` when routing to Antigravity's independent **Claude 5.5** pool (or when the user explicitly requests visible sidebar sub-agents), and stick to canonical reusable slot names (`scout`, `builder`, `reviewer`, `verifier` — never invent dozens of one-off slot names).
- **STRICT ISOLATION INVARIANT (`INV-001`) & Persistent Slot Pool v4.0**: NEVER dump ANY sub-agent conversation into the user's main project! ALL sidebar sub-agents MUST run strictly inside the dedicated isolated Sub-Agents project (`[SubAgents]` / `plan-and-execute/agent_cockpit`, `-Scope isolated`), and **never wastefully spawn duplicate sub-agent windows for the same scenario/role!** Always use `sidebar_subagent.ps1 -Action dispatch -Slot "<slot>"` (which carries structured warm handoff context and auto-archives superseded turns inside the isolated Sub-Agents project, while native `invoke_subagent` + `send_message` and `codex_ask(slot=...)` provide direct same-session reuse without touching the user's main project):
  - **Same Scenario → Auto-Reuse (`DISPATCH_MODE=REUSED`)**: Automatically resumes the warm `IDLE` sub-agent in `.state/subagent_pool.json` (`<mainConv>::<slot>`) via `agentapi send-message`, retaining full context without re-explaining.
  - **Context Bloat Guard → Auto-Rotate (`DISPATCH_MODE=ROTATED`)**: Automatically retires and rotates with a compact handoff summary once `turnCount >= 6` or `transcriptKB >= 220`.
  - **Hard `PreToolUse` Anti-Duplicate Gate**: Calling `-Action spawn` when a warm `IDLE` worker for that slot/role already exists is **hard-blocked** by `hooks/pipeline_guard.mjs` unless `-Fresh` is passed (pass `-Fresh` ONLY for a brand-new unrelated scenario or Blind-First Review).
  - **Inspect Slots**: Run `sidebar_subagent.ps1 -Action pool` anytime to view live slot states, turn counts, and transcript sizes.
- **CRITICAL AUTO-WAKEUP RULE (NEVER STALL AFTER SUB-AGENTS FINISH!)**:
  Because isolated Sub-Agents live in a separate `projectId`, Antigravity blocks cross-project `send_message`. Therefore, **EVERY SINGLE TIME** you dispatch/spawn/followup isolated Sub-Agents, you **MUST launch the non-blocking background kernel watcher (`-Action wait`) with `WaitMsBeforeAsync: 500` BEFORE ending your turn**:
  1. **Step A — Smart Slot Dispatch (`-Action dispatch -Slot "<slot>"`, add `-Fresh` only for brand-new scenarios / blind review)**:
     ```powershell
     powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" -Action dispatch -Slot "<slot-id>" -Engine <auto|gemini|claude> -Model <opus|sonnet|neon|flash> -TaskType <general|recon|build|review|verify|writing> -Role "<角色名>" -Title "<简短任务名>" -TaskPrompt "<完整任务契约或增量续接指令>"
     ```
  2. **Step B — Arm Automatic Kernel Wakeup (`WaitMsBeforeAsync: 500`, `NotificationTimeoutSeconds: 600`)**:
     Immediately call `run_command` with `WaitMsBeforeAsync: 500`:
     ```powershell
     powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\.gemini\config\plugins\plan-and-execute\bin\sidebar_subagent.ps1" -Action wait -TargetConversationId "<id1>,<id2>"
     ```
  3. **Step C — Immediate Live Visibility & Auto-Wake Closure**: Right after `wait` backgrounds at 500ms, **immediately end your turn** and present clickable `[<主对话名> ▸ <角色名> · <模型徽章>](conversation://<id>)` links in the isolated Sub-Agents Project so the user can watch live in the sidebar — as soon as each sub-agent completes its turn (tracked beyond pre-dispatch baseline) and enters `IDLE`, the OS `FileSystemWatcher` completes and **automatically wakes you up with all full reports so you NEVER stall!**
- **1-Command Cleanup**: Run `sidebar_subagent.ps1 -Action clean` (current parent) or `-Action clean-all` when asked to clean up sub-agents (also prunes `subagent_pool.json`).
