# ⚡ agent-kit — Cross-Harness One-Click AI Agent Toolkit

> **One GitHub repo. Zero secrets. Zero hardcoded paths. One command to restore your entire AI Agent stack (MCP servers, Skills, Rules, Hooks, and Local Vaults) on any fresh PC or any AI Harness.**

[中文文档 (README.zh-CN.md)](./README.zh-CN.md)

[![CI](https://github.com/jefferyjfy/agent-kit/actions/workflows/ci.yml/badge.svg)](https://github.com/jefferyjfy/agent-kit/actions/workflows/ci.yml)

---

## Why `agent-kit`?

As your collection of custom MCP servers, Agent Skills (`SKILL.md`), Rules (`AGENTS.md`), and PreToolUse guards grows, setting up a new computer—or switching between **Google Antigravity**, **ChatGPT Codex**, **Pi (`pi-coding-agent`)**, **Claude Code**, and **Cursor**—becomes painful and error-prone.

**`agent-kit`** uses a **Golden Hybrid Architecture**:
1. **Universal Core (`modules/`)**: Every MCP server, Skill, and Rule lives once in a clean, parameterized, zero-secret format (`{{HOME}}`, `{{MODULE_DIR}}`, `{{PLUGINS_DIR}}`).
2. **Thin Cross-Harness Adapters (`install.mjs`)**: Auto-detects installed harnesses and renders native configs idempotently (`mcp_config.json`, `~/.codex/config.toml`, `~/.pi/agent/mcp.json`, `~/.claude.json`, `~/.cursor/mcp.json`, plus marker-fenced `AGENTS.md` / `CLAUDE.md` and `skills/`).
3. **Physical Secret Vault Isolation (`~/.agent-vault/`)**: Zero secrets ever enter Git or `mcp_config.json`. Machine-bound credentials (like the Chrome Playwright Extension token) stay locked to your OS user account and are bound via a local zero-chat-exposure helper.
4. **Hard Zero-Leak Guard (`scripts/sanitize_audit.mjs` + `.githooks/pre-commit`)**: Blocks any commit containing personal usernames, hardcoded OS paths, `.state/` runtime caches, or secret tokens.

---

## Quick Start (One-Click Install on Any New Machine)

### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/jefferyjfy/agent-kit/main/bootstrap.ps1 | iex
```

### macOS / Linux
```bash
curl -fsSL https://raw.githubusercontent.com/jefferyjfy/agent-kit/main/bootstrap.sh | bash
```

### Targeted / Selective Install (Node.js >= 20)
```bash
git clone https://github.com/jefferyjfy/agent-kit.git ~/.agent-kit-repo
cd ~/.agent-kit-repo

# Auto-detect installed harnesses & install all modules
node install.mjs

# Install into all 5 harnesses (Antigravity + Codex + Pi + Claude Code + Cursor)
node install.mjs --all

# Install only for ChatGPT Codex & Pi coding agent
node install.mjs --target codex,pi

# Install specific modules & immediately bind local Chrome vault token
node install.mjs --modules chrome-zero-popup,overleaf-bridge-mcp --bind-vault

# Inspect status / dry-run / clean uninstall
node install.mjs --status
node install.mjs --dry-run
node install.mjs --uninstall --target pi
```

---

## Included Modules (Golden Hybrid Ecosystem)

| Module | Category | Harnesses | Standalone Upstream | What It Does |
| :--- | :--- | :--- | :--- | :--- |
| **`chrome-zero-popup`** | MCP + Skill + Vault | Antigravity, Codex, Pi, Claude, Cursor | Bundled | Zero-popup desktop Chrome control via official Chrome Web Store Playwright Extension + local ACL-locked vault (survives daily PC reboots) |
| **`overleaf-bridge-mcp`** | MCP + MV3 Ext + Skill | Antigravity, Codex, Pi, Claude, Cursor | [overleaf-bridge-mcp](https://github.com/jefferyjfy/overleaf-bridge-mcp) | Read, diff-edit, recompile, and read logs directly in signed-in Overleaf browser tabs |
| **`codex-collab`** | MCP + Skill + Rules | Antigravity, Claude, Pi, Cursor | [codex-guard-mcp](https://github.com/jefferyjfy/codex-guard-mcp) | Real-time Codex Plus collaboration enforcing Triple-Lock zero-API-billing & 98% subscription circuit breaker |
| **`workbuddy-collab`** | MCP + Skill + Rules | Antigravity, Codex, Pi, Claude, Cursor | Bundled | Official WorkBuddy Code CLI background bridge (`stdin` fast-path, live credit ledger & deterministic CoT isolation) |
| **`dsh-collab`** | Plugin + MCP + DSH Bundles | Antigravity, DSH | Bundled | 1-click Native DeepSeek Harness superset bridge: real-time one-way workspace/conversation mirror (`Antigravity -> DSH`), mutual CoT firewall, authorized result handoff, and Per-Model Forced Plugin & Skill Library (`dsh-model-skill-router`) |
| **`plan-and-execute`** | Plugin + MCP + HUD | Antigravity, Codex, Pi, Claude | Bundled | Top-right live strikethrough Todo HUD, Models & Usage MCP App, Tri-Model Quota HUD, and isolated sub-agent slot pool |
| **`subagent-orchestrator`** | Plugin + Agents + Flows | Antigravity, Codex, Pi, Claude | Bundled | Tri-Model Orchestra specialist crew (`crew-scout`, `crew-builder`, `crew-verifier`, `crew-critic`) & Python flows |
| **`invariant-guard`** | PreToolUse Hook | Antigravity, Claude | [invariant-guard](https://github.com/jefferyjfy/invariant-guard) | Deterministic PreToolUse hook that hard-blocks regressions against locked requirements (`INVARIANTS.json`) |
| **`explain-like-a-human`** | Skill + Rules | All 5 Harnesses | [explain-like-a-human](https://github.com/jefferyjfy/explain-like-a-human) | 6-pillar visual, human-first technical teaching protocol |
| **`multi-platform-scout`** | Skill + Rules | All 5 Harnesses | Bundled | Curated multi-platform web search router across dev, academic, and community ecosystems |
| **`research-protocol`** | Rules | Codex, Pi, Claude, Antigravity | Bundled | Rigorous proof-first scientific research, literature verification & empirical validation protocol |

---

## Long-Term Maintenance Workflow

### 1. Add a Brand-New Skill, MCP Server, or Plugin in 1 Second
```bash
node scripts/scaffold.mjs --name my-new-skill --kind skill --desc "Automated code review checklist"
node scripts/scaffold.mjs --name my-mcp-tool  --kind mcp   --desc "Custom local MCP server"
node scripts/scaffold.mjs --name my-full-pack --kind plugin --desc "Full multi-harness plugin"
```

### 2. Pull Local Plugin Improvements Back Into `agent-kit` (Auto-Sanitized)
Whenever you iterate on plugins locally inside Antigravity or `~/.codex/AGENTS.md`:
```bash
npm run sync   # Pulls changes, strips .state/.secrets/sessions, parameterizes paths & runs zero-leak audit
npm test       # Runs cross-harness sandbox install + idempotency + uninstall E2E tests
git add -A && git commit -m "feat: update modules" && git push
```

### 3. Security Guarantee
- Every `git commit` triggers `.githooks/pre-commit` -> `node scripts/sanitize_audit.mjs --staged`.
- GitHub Actions runs `sanitize_audit.mjs --all` and `test_e2e.mjs` across **Windows, Ubuntu, and macOS** on every push.
- Local secrets live strictly in `~/.agent-vault/` (POSIX `0600` / Windows `icacls` current-user-only) and are never written into `mcp_config.json` or Git.

## Acknowledgments & Third-Party Ecosystem Integration

- **`dsh-model-skill-router`** (`modules/dsh-collab/dsh-plugin/dsh-model-skill-router`) integrates dynamically with locally installed **[无限N代 (`dsh-infinite-gen-n`)](https://github.com/Minglink/dsh-infinite-gen-n)** · Author: **Minglink** (无限一代至四代原作者) · Forum: [https://openorigin.link/](https://openorigin.link/) (open-source non-commercial research engine; installed locally in `~/.dsh/plugins/dsh-infinite-gen-n` under its original license, not redistributed in this repository).

---

## License

[MIT](./LICENSE) © jefferyjfy
