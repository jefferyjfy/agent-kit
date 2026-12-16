---
name: workbuddy-collaboration
description: Official background collaboration with local WorkBuddy Code CLI (@tencent-ai/codebuddy-code) via workbuddy-bridge MCP (workbuddy_status, workbuddy_ask, workbuddy_reply, workbuddy_search, workbuddy_set_model). Uses the user's official /login session with zero reverse-proxy and zero credential extraction.
---

# WorkBuddy Code Official CLI Bridge

Use `workbuddy-bridge` MCP whenever you want to offload web search, documentation synthesis, or secondary helper sub-tasks to the user's officially logged-in **WorkBuddy Code (`codebuddy`)** membership quota without consuming Gemini 4 / Claude 5.5 / Codex Plus pools.

## Tools
1. **`workbuddy_status`**: Check official `codebuddy` CLI binary path, version, configured default models, and recent sessions.
2. **`workbuddy_search`**: Fast read-only `WebSearch,WebFetch` offload for online lookup and synthesis.
3. **`workbuddy_ask`**: General background task delegation supporting `mode` (`read_only` | `web_search` | `pure_llm` | `workspace_write`), `model` (`fast-model`, `balanced-model`, `deep-model`, `glm-5.3`, `kimi-k3`, `minimax-m3`, `gpt-5.6-sol`, `gemini-3.5-flash`), `effort`, and persistent `slot` session reuse (`--resume`).
4. **`workbuddy_reply`**: Continue an existing WorkBuddy `session_id`.
5. **`workbuddy_set_model`**: Persist preferred `default_model`, `search_model`, and `default_effort`.

## First-Time Login (Official CLI Only)
If any call reports `Authentication required`, ask the user to run `codebuddy` in a terminal and execute `/login` once. Never extract or reverse-proxy internal WorkBuddy tokens.
