# Codex Real-Time Collaboration (`codex-collab` v2.0)

Connects Antigravity to your local **OpenAI Codex CLI** via a zero-dependency Node.js MCP server (`codex-collab-bridge`), integrating Codex as a cross-model Architect, Blind-First Reviewer, and Disjoint Co-Builder alongside `subagent-orchestrator` v2.0.

## What's New in v2.0

- **CrewAI-Style Structured Outputs (`output_schema`)**: Pass a JSON Schema to `codex_ask` or `codex_reply` (`codex exec --output-schema`) to receive machine-validated `structured_output` JSON directly in the MCP tool response.
- **Atomic Session Persistence**: Crash-safe atomic `sessions.json` updates across concurrent calls.
- **Blind-First & Empirical Arbitration Protocol**: Coordinated with `subagent-orchestrator` v2.0 to eliminate duplicate reviews, prevent anchoring bias, and resolve cross-model disagreements via concrete tests rather than endless debate.
