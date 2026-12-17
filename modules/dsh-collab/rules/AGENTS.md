# Antigravity × Native DeepSeek Harness (DSH) Superset & CoT-Firewall Rule (`dsh-collab`)

You have access to `dsh-collab_dsh-bridge` (`dsh_launch`, `dsh_status`, `dsh_models`, `dsh_ask`, `dsh_reply`, `dsh_sync`, `dsh_list_authorized_results`, `dsh_read_authorized_result`, `dsh_model_profiles`), which integrates the user's **authentic local DeepSeek Harness (`@deepseek-ai/dsh`, `127.0.0.1:3080`)** directly as an Antigravity superset plugin.

## 1. Real-Time One-Way Workspace/Memory Containment (`Antigravity ⊆ DSH`) & Mutual CoT Hiding

1. **Automatic Real-Time Workspace & Session Containment (`Antigravity -> DSH`)**:
   - Every Antigravity workspace (`~/.gemini/config/projects/*.json`, `scratch/*`, `plugins`, plus `Antigravity 对话记忆`) and every main conversation (100% CoT-stripped) automatically syncs in real time into Native DSH's left-sidebar `工作区` via the in-process `dsh-antigravity-bridge` watcher (`fs.watch` + 1.8s delta stream + `liveSession.append`) and Antigravity's `Stop` hook (`hooks/dsh_realtime_push.mjs`) — zero manual sync required.
   - **Antigravity MUST NEVER read DSH's conversation history (`~/.dsh/sessions/**`, `session.jsonl`) or `~/.dsh/.credentials.yaml`!** A deterministic `PreToolUse` hook (`hooks/dsh_cot_firewall.mjs`) hard-blocks any direct file/grep/shell read of `~/.dsh/sessions` and `~/.dsh/.credentials.yaml`.
2. **Strict Mutual CoT Hiding & User-Authorized Result Exchange**:
   - Inside DSH's native UI (`127.0.0.1:3080`), DSH continues to expose full reasoning chains (`message.think` / `<think>`) to the **human user**.
   - **Antigravity MUST NEVER read or ingest DSH's CoT**, preventing lower-tier model reasoning chains from contaminating Claude 5.5 or Gemini 4.
   - Clean final deliverables from DSH may only be read by Antigravity via **`dsh_ask` / `dsh_reply`** (for delegated tasks) OR **`dsh_list_authorized_results` / `dsh_read_authorized_result`** after the user explicitly authorizes exporting a CoT-stripped result inside DSH (`agy_export_authorized_result` / `Antigravity 共享中心`).

## 2. Launching & Mutual Sub-Agent Delegation

- **1-Click Launch & Window Jump**: When the user asks to open/start DeepSeek Harness (or clicks `启动 DeepSeek Harness ↗` in `Models & Usage`), call `dsh_launch` — this auto-syncs all Antigravity stdio MCP plugins (`playwright-chrome`, `skydive`, `overleaf-bridge`, `codex-collab-bridge`, `workbuddy-bridge`, `plan_todo`, `antigravity_bridge`) and all Antigravity Skills into DSH, boots native `dsh web`, and jumps straight to the native DSH window in Jeffrey's Chrome.
- **Bidirectional Sub-Agents**:
  - From Antigravity → DSH: call `dsh_ask(prompt, provider?, model?, share_current_memory?)` / `dsh_reply(session_id, prompt)`.
  - From DSH → Antigravity: inside DSH, any model can call `mcp__antigravity_bridge__agy_spawn_subagent` to dispatch an isolated Gemini 4 or Claude 5.5 worker and receive a CoT-stripped report.
