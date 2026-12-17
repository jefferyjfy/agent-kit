---
name: dsh-collaboration
description: Launch, synchronize, and delegate tasks to the user's native DeepSeek Harness (DSH) via dsh-collab_dsh-bridge while enforcing one-way memory sharing (Antigravity -> DSH), full Antigravity MCP/Skill superset injection, mutual sub-agent calling, and strict zero-CoT contamination firewall.
---

# Native DeepSeek Harness (DSH) Collaboration Skill

Use `dsh-collab_dsh-bridge` whenever the user wants to launch their native DeepSeek Harness (`dsh web` on `127.0.0.1:3080`), verify shared plugins/memories inside DSH, or dispatch a delegated sub-agent task to any model configured inside DSH (`opencode-go`, `b-ai`, `workbuddy-cn`, `gpt-api`, `siliconflow-top10`, `qiniu`, `zcode-cn`).

## Tools
- `dsh_launch({ open_window?: true, app_mode?: false, restart?: false })`: Syncs all Antigravity stdio MCP plugins + Skills + one-way memory bridge into `~/.dsh/antigravity-shared.patch.yml`, starts/reuses native `dsh web`, opens it in the user's desktop Chrome, and renders the interactive DSH control card (`ui://dsh-collab/panel.html`).
- `dsh_status()`: Inspects live `dsh web` health, shared MCP servers, synced Skills count, available Antigravity memories, and CoT firewall status.
- `dsh_models()`: Lists providers and models configured in the user's native `~/.dsh/settings.yaml` (zero secret access).
- `dsh_ask({ prompt, cwd?, provider?, model?, reasoning_effort?, share_current_memory?: true, conversation_id? })`: Creates a real session in native DSH, optionally prepends clean CoT-stripped context from the current Antigravity conversation, runs the turn on DSH's full agent engine, and returns **only** the CoT-stripped final answer + `sessionId` (while the full reasoning chain remains viewable to the user inside DSH's own UI).
- `dsh_reply({ session_id, prompt })`: Continues an existing native DSH session and returns only the CoT-stripped reply.
- `dsh_sync()`: Re-generates `~/.dsh/antigravity-shared.patch.yml` and repairs `~/.dsh/profiles/web/package.json` (`patchReload: "startup"`).

## Non-Negotiable Safety Boundaries
1. **Never** read `~/.dsh/sessions/**` or `~/.dsh/.credentials.yaml` directly (blocked by `hooks/dsh_cot_firewall.mjs`).
2. **Never** ask DSH to return its `<think>` reasoning trace to Antigravity.
