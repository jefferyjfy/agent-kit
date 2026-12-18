# Antigravity × Native DeepSeek Harness (DSH) Superset & CoT-Firewall Rule (`dsh-collab`)

You have access to `dsh-collab_dsh-bridge` (`open_deepseek_harness`, `dsh_launch`, `dsh_status`, `dsh_models`, `dsh_ask`, `dsh_reply`, `dsh_sync`, `dsh_list_authorized_results`, `dsh_read_authorized_result`, `dsh_model_profiles`), which integrates the user's **authentic local DeepSeek Harness (`@deepseek-ai/dsh` v0.3.0-rc.3, `127.0.0.1:3080`)** directly into Antigravity's left sidebar (`DeepSeek Harness`, right next to `Models & Usage`).

## 1. Real-Time One-Way Workspace/Memory Containment (`Antigravity ⊆ DSH`) & Mutual CoT Hiding

1. **Automatic Real-Time Workspace & Session Containment (`Antigravity -> DSH`)**:
   - Every Antigravity workspace (`~/.gemini/config/projects/*.json`, `scratch/*`, `plugins`, plus `Antigravity 对话记忆`) and every main conversation (100% CoT-stripped) automatically syncs in real time into Native DSH's left-sidebar `工作区` via the in-process `dsh-antigravity-bridge` watcher (`fs.watch` + 1.8s delta stream + `liveSession.append`) and Antigravity's `Stop` hook (`hooks/dsh_realtime_push.mjs`) — zero manual sync required.
   - **Antigravity MUST NEVER read DSH's conversation history (`~/.dsh/sessions/**`, `session.jsonl`) or `~/.dsh/.credentials.yaml`!** A deterministic `PreToolUse` hook (`hooks/dsh_cot_firewall.mjs`) hard-blocks any direct file/grep/shell read of `~/.dsh/sessions` and `~/.dsh/.credentials.yaml`.
2. **Strict Mutual CoT Hiding & User-Authorized Result Exchange**:
   - Inside DSH's native UI (`127.0.0.1:3080`), DSH continues to expose full reasoning chains (`message.think` / `<think>`) to the **human user**.
   - **Antigravity MUST NEVER read or ingest DSH's CoT**, preventing lower-tier model reasoning chains from contaminating Claude 5.5 or Gemini 4.
   - Clean final deliverables from DSH may only be read by Antigravity via **`dsh_ask` / `dsh_reply`** (for delegated tasks) OR **`dsh_list_authorized_results` / `dsh_read_authorized_result`** after the user explicitly authorizes exporting a CoT-stripped result inside DSH (`agy_export_authorized_result` / `Antigravity 共享中心`).

## 2. Left-Sidebar Entry, Bilingual Voice Sharing & Strict One-Way Sub-Agent Boundary

- **Left-Sidebar `DeepSeek Harness` Entry & 1-Click Launch**: Clicking `DeepSeek Harness` in Antigravity's left sidebar invokes `open_deepseek_harness`, ensuring native `dsh web` is running on `127.0.0.1:3080` with shared utility MCP plugins (`plan_todo`, `playwright-chrome`, `chrome-devtools`, `skydive`, `overleaf-bridge`, `antigravity_bridge`), clean Skills, and Antigravity's bilingual streaming speech recognition engine (`StreamAudioTranscription`). Use `dsh_launch` to jump directly into Jeffrey's Chrome window.
- **Strict Asymmetric Sub-Agent Boundary**:
  - **Antigravity → DSH (Allowed)**: Antigravity may delegate tasks to DSH via `dsh_ask(prompt, provider?, model?, share_current_memory?)` / `dsh_reply(session_id, prompt)` (100% CoT-stripped).
  - **DSH → Internal DSH Models ONLY (Antigravity & Codex Strictly Forbidden)**: Inside DSH, models spawn sub-agents exclusively across **DSH's own internal models** (`subagent` / `subagent_fork` / `list_subagent_models`, e.g., `deepseek-coder`, `deepseek-v4.1-flash`, `deepseek-v4-pro`, `kimi-k3.1-pro`, `glm-5.4`). DSH **MUST NEVER** mount `codex-collab-bridge` or spawn Antigravity/Codex sub-agents.
