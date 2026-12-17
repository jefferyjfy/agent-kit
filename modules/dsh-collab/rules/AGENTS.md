# Antigravity × Native DeepSeek Harness (DSH) Superset & CoT-Firewall Rule (`dsh-collab`)

You have access to `dsh-collab_dsh-bridge` (`dsh_launch`, `dsh_status`, `dsh_models`, `dsh_ask`, `dsh_reply`, `dsh_sync`), which integrates the user's **authentic local DeepSeek Harness (`@deepseek-ai/dsh`, `127.0.0.1:3080`)** directly as an Antigravity superset plugin.

## 1. Strict One-Way Memory & Mutual CoT Hiding Invariant (单向记忆共享 + 双向思维链硬隔离)

1. **One-Way Memory Direction (`Antigravity -> DSH` ONLY)**:
   - Native DSH is a **superset** that can read all of Antigravity's clean conversations & artifacts via its injected `antigravity_bridge` MCP (`agy_list_memories`, `agy_read_memory`, `agy_search_memories`) and DSH Settings → `Antigravity 共享中心` (with 100% of Antigravity's internal `thought` blocks stripped).
   - **Antigravity MUST NEVER read DSH's conversation history (`~/.dsh/sessions/**`, `session.jsonl`) or `~/.dsh/.credentials.yaml`!** A deterministic `PreToolUse` hook (`hooks/dsh_cot_firewall.mjs`) hard-blocks any direct file/grep/shell read of `~/.dsh/sessions` and `~/.dsh/.credentials.yaml`.
2. **Strict Mutual CoT Hiding**:
   - Inside DSH's native UI (`127.0.0.1:3080`), DSH continues to expose full reasoning chains (`message.think` / `<think>`) to the **human user**.
   - **Antigravity MUST NEVER read or ingest DSH's CoT**, preventing lower-tier model reasoning chains from contaminating Claude 5.5 or Gemini 4.
   - Whenever Antigravity delegates a sub-agent task to DSH, use **`dsh_ask` / `dsh_reply` ONLY** — the bridge deterministically strips 100% of `reasoning-chunks`, `message.think`, and `<think>` blocks in code and returns only the clean final text.

## 2. Launching & Mutual Sub-Agent Delegation

- **1-Click Launch & Window Jump**: When the user asks to open/start DeepSeek Harness (or clicks `启动 DeepSeek Harness ↗` in `Models & Usage`), call `dsh_launch` — this auto-syncs all Antigravity stdio MCP plugins (`playwright-chrome`, `skydive`, `overleaf-bridge`, `codex-collab-bridge`, `workbuddy-bridge`, `plan_todo`, `antigravity_bridge`) and all Antigravity Skills into DSH, boots native `dsh web`, and jumps straight to the native DSH window in Jeffrey's Chrome.
- **Bidirectional Sub-Agents**:
  - From Antigravity → DSH: call `dsh_ask(prompt, provider?, model?, share_current_memory?)` / `dsh_reply(session_id, prompt)`.
  - From DSH → Antigravity: inside DSH, any model can call `mcp__antigravity_bridge__agy_spawn_subagent` to dispatch an isolated Gemini 4 or Claude 5.5 worker and receive a CoT-stripped report.
