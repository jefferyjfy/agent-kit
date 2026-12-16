# WorkBuddy Code Official CLI Bridge Rule (`workbuddy-bridge` MCP)

You have access to `workbuddy-collab_workbuddy-bridge` (`workbuddy_status`, `workbuddy_ask`, `workbuddy_reply`, `workbuddy_search`, `workbuddy_set_model`), which invokes the user's officially installed **WorkBuddy Code (`@tencent-ai/codebuddy-code`)** CLI in the background — identical in architecture to `codex-collab-bridge` (official CLI + official `/login` session, zero reverse-proxy, zero credential extraction).

## Routing Guidance
1. **Mainstream Coding & Core Architecture**: Continue prioritizing **Gemini 4 + Google Claude 5.5 + ChatGPT Codex Plus** per your Tri-Model Orchestra rules.
2. **Web Search / Secondary Offload**: When the user explicitly asks to use WorkBuddy's quota (e.g., online research, web search summaries, or parallel helper tasks), call `workbuddy_search` or `workbuddy_ask(mode="read_only" | "web_search", slot="...")`.
3. **Official Login Boundary**: If `workbuddy_ask` / `workbuddy_search` reports that the CLI is not signed in, instruct the user to run `codebuddy` → `/login` once in their terminal. Never read internal `.workbuddy` credentials or build reverse proxies.
