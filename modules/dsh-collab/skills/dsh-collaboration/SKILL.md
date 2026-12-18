---
name: dsh-collaboration
description: Launch, synchronize, and delegate tasks to the user's native DeepSeek Harness (DSH) via dsh-collab_dsh-bridge (including left-sidebar DeepSeek Harness entry) while enforcing one-way memory sharing (Antigravity -> DSH), shared utility MCP/Skill injection, Antigravity bilingual voice recognition bridge, DSH-internal-only sub-agents, and strict zero-CoT contamination firewall.
---

# Native DeepSeek Harness (DSH) Collaboration Skill

Use `dsh-collab_dsh-bridge` whenever the user wants to open or launch their native DeepSeek Harness (`dsh web` on `127.0.0.1:3080`), verify shared plugins/memories inside DSH, or dispatch a delegated sub-agent task from Antigravity to any model configured inside DSH (`workbuddy-cn`, `deepseek-official`, `opencode-go`, `b-ai`, `gpt-api`, `siliconflow-top10`, `qiniu`, `zcode-cn`).

## Tools
- `open_deepseek_harness({ open_window?: false, restart?: false })`: Left-sidebar `DeepSeek Harness` entry console (mounted right beneath `Models & Usage`). Ensures `dsh web` is running on `127.0.0.1:3080` and renders `ui://dsh-collab/panel.html`.
- `dsh_launch({ open_window?: true, app_mode?: false, restart?: false })`: Syncs shared utility MCP plugins (`plan_todo`, `playwright-chrome`, `chrome-devtools`, `skydive`, `overleaf-bridge`, `antigravity_bridge`) + Skills + one-way memory bridge into `~/.dsh/antigravity-shared.patch.yml`, starts/reuses native `dsh web`, opens it in the user's desktop Chrome, and renders the interactive DSH control card.
- `dsh_status()`: Inspects live `dsh web` health, shared MCP servers, synced Skills count, available Antigravity memories, and CoT firewall status.
- `dsh_models()`: Lists providers and models configured in the user's native `~/.dsh/settings.yaml` (zero secret access).
- `dsh_ask({ prompt, cwd?, provider?, model?, reasoning_effort?, share_current_memory?: true, conversation_id? })`: Creates a real session in native DSH, optionally prepends clean CoT-stripped context from the current Antigravity conversation, runs the turn on DSH's full agent engine, and returns **only** the CoT-stripped final answer + `sessionId`.
- `dsh_reply({ session_id, prompt })`: Continues an existing native DSH session and returns only the CoT-stripped reply.
- `dsh_sync()`: Re-generates `~/.dsh/antigravity-shared.patch.yml` and repairs `~/.dsh/profiles/web/package.json` (`patchReload: "startup"`).

## Non-Negotiable Safety & Sub-Agent Boundaries
1. **Never** read `~/.dsh/sessions/**` or `~/.dsh/.credentials.yaml` directly (blocked by `hooks/dsh_cot_firewall.mjs`).
2. **Never** ask DSH to return its `<think>` reasoning trace to Antigravity.
3. **DSH-Internal-Only Sub-Agents**: DSH sub-agents (`subagent` / `subagent_fork`) may **ONLY** run DSH's own internal models (`deepseek-coder`, `deepseek-v4.1-flash`, `deepseek-v4-pro`, `kimi-k3.1-pro`, `glm-5.4`, etc.) and must never invoke Antigravity or Codex models as sub-agents.
