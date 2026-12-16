<div align="center">

# Overleaf Bridge MCP

**Bridge AI coding assistants directly to your signed-in Overleaf browser tabs — zero dependencies, zero cookies extracted, zero Chrome debug popups.**

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Chrome MV3](https://img.shields.io/badge/Chrome-MV3%20(%3E%3D120)-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](#architecture)
[![MCP](https://img.shields.io/badge/Protocol-MCP%202024--11--05-6366f1)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

**English** | [简体中文](./README.zh-CN.md)

</div>

---

## Why Overleaf Bridge MCP?

Most AI + Overleaf workarounds force you to either pay for Git sync, copy-paste `.tex` files manually, attach Chrome DevTools Protocol (triggering intrusive remote-debugging prompts), or hand over your Overleaf session cookies.

**Overleaf Bridge MCP** takes a cleaner, local-first path:

- **Direct CodeMirror 6 Editing**: Dispatches minimal prefix/suffix diff transactions straight into Overleaf's live editor — preserving `Ctrl+Z` undo history, cursor context, and real-time Overleaf collaboration, guarded by SHA-256 optimistic locking, a synchronous pre-dispatch concurrency re-check (`CONCURRENT_EDIT_CONFLICT`), and exact readback verification.
- **Zero External Dependencies**: Both the stdio MCP server and RFC 6455 WebSocket hub run on pure Node.js (`>= 18`) standard libraries (`npm install` not even required).
- **Mutual HMAC-SHA256 Challenge-Response**: The raw 256-bit pairing token is **never transmitted over WebSocket** and **never exposed to LLM tool output** — both the local MCP server and the Chrome extension mutually prove possession of the shared secret (`clientProof` & `serverProof`) before any RPC runs.
- **Concurrent Multi-IDE Support**: Connect **Antigravity**, **Cursor**, **Claude Code**, and **OpenAI Codex CLI** simultaneously across `127.0.0.1:27123–27127` from a single Chrome browser.
- **One-Time Pairing, Survives Reboots**: Pair once locally via `npm run token` (stored at `~/.overleaf-bridge-mcp/pairing.json`, `0600`). Reconnects automatically after browser restarts or OS reboots.
- **Strict Local-Only Privacy**: Zero Overleaf cookies, zero passwords, zero cloud relay, zero `"cookies"` / `"debugger"` / `"externally_connectable"` permissions, and strict URL filtering so non-Overleaf tabs are never inspected.

---

## Architecture

```mermaid
flowchart LR
    AI["AI Clients (Concurrent)<br/>Antigravity / Cursor / Claude Code / Codex"]
    MCP["Local MCP Server(s)<br/>server/index.mjs (stdio JSON-RPC)"]
    WS["Authenticated WS Hub(s)<br/>127.0.0.1:27123–27127<br/>(Mutual HMAC-SHA256 + Origin Gate)"]
    SW["Chrome MV3 Extension<br/>background.js (Multi-Port Map SW)"]
    ISO["ISOLATED Content Script<br/>isolated.js + Closed Shadow Badge"]
    MAIN["MAIN World Script (IIFE)<br/>main.js (CodeMirror 6 EditorView)"]
    OL["Your Signed-In Overleaf Tab<br/>overleaf.com/project/..."]

    AI <-->|"JSON-RPC 2.0 (stdio)"| MCP
    MCP <--> WS
    WS <-->|"ws://127.0.0.1 + Challenge/HMAC + 20s Ping"| SW
    SW <-->|"chrome.tabs.sendMessage"| ISO
    ISO <-->|"Per-Session Nonce-Filtered postMessage"| MAIN
    MAIN <-->|"Sync Re-Check + Minimal CM6 Diff + Readback"| OL
```

---

## 3-Step Quick Start

### Step 1: Clone the repository & generate your local setup config

```bash
git clone https://github.com/jefferyjfy/overleaf-bridge-mcp.git
cd overleaf-bridge-mcp
npm run setup
```

`npm run setup` (zero `npm install` needed!) automatically generates your personal 256-bit pairing token at `~/.overleaf-bridge-mcp/pairing.json` (`0600`) and prints ready-to-paste configs for every AI client plus the exact `extension/` folder path.

> Local CLI token helpers (run strictly in your own terminal — raw tokens are never sent into LLM context):
> - `npm run token` — Print your current 256-bit pairing token locally
> - `npm run rotate-token` — Generate and persist a brand-new pairing token

### Step 2: Load the Chrome MV3 Extension (One-Time)

1. Open `chrome://extensions` in your signed-in Chrome browser (Chrome 120+).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` folder inside this repository.
4. Run `npm run token` in your terminal, click the **Overleaf Bridge MCP** toolbar icon, paste your pairing token, and click **Pair & Connect**.

### Step 3: Register the MCP Server in Your AI Client(s)

You can register `overleaf-bridge-mcp` in **multiple AI clients at once** — each client binds the next available localhost port (`27123–27127`) and the Chrome extension maintains authenticated connections to all of them concurrently.

#### Antigravity (Plugin or `mcp_config.json`)
- **As a Plugin**: Place or symlink this repo inside your Antigravity plugins directory — `plugin.json`, portable `mcp_config.json` (requires `PLUGIN_ROOT` and fails fast to `stderr` if missing), `skills/overleaf-bridge/SKILL.md`, and `rules/AGENTS.md` load automatically.
- **Manual `mcp_config.json`**:
  ```json
  {
    "mcpServers": {
      "overleaf-bridge": {
        "command": "node",
        "args": ["/absolute/path/to/overleaf-bridge-mcp/server/index.mjs"]
      }
    }
  }
  ```

#### Cursor (`.cursor/mcp.json` or `~/.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "overleaf-bridge": {
      "command": "node",
      "args": ["/absolute/path/to/overleaf-bridge-mcp/server/index.mjs"]
    }
  }
}
```

#### Claude Code (CLI or `.mcp.json`)
```bash
claude mcp add overleaf-bridge -- node "/absolute/path/to/overleaf-bridge-mcp/server/index.mjs"
```

#### OpenAI Codex CLI (`~/.codex/config.toml`)
```toml
[mcp_servers.overleaf-bridge]
command = "node"
args = ["/absolute/path/to/overleaf-bridge-mcp/server/index.mjs"]
```

Open any Overleaf project in Chrome (`https://www.overleaf.com/project/...`). The tiny bottom-right pill badge turns **green (`已连接 IDE`)**, and your AI assistant can immediately read, edit, compile, and debug your LaTeX!

---

## MCP Tool Reference (9 Tools)

All page-level tools optionally accept `tab_id` (Chrome tab ID) or `project_id` (Overleaf project ID) to disambiguate when multiple projects are open; otherwise they automatically target your active or most recently used Overleaf tab.

| # | Tool Name | Purpose | Key Parameters |
| :-: | :--- | :--- | :--- |
| 1 | `overleaf_get_pairing_info` | Return local WS port, fallback ports, live connection status, token file path, cached tabs, and local `npm run token` instructions (never exposes raw secret to LLM context). | *(none)* |
| 2 | `overleaf_list_tabs` | List all open Overleaf project tabs with project title, project ID, active file, page count, and stalled status. | *(none)* |
| 3 | `overleaf_get_status` | Inspect live editor readiness, active file, line count, compile state, PDF page info, and error/warning counts. | `tab_id?`, `project_id?` |
| 4 | `overleaf_list_files` | List files and folders visible in the Overleaf project's file tree with full relative paths. | `tab_id?`, `project_id?` |
| 5 | `overleaf_switch_file` | Click and switch the active editor tab to another file in the project tree (waits until active). | `filename` *(required)*, `tab_id?`, `project_id?` |
| 6 | `overleaf_read_file` | Read file content and its `sha256` digest, optionally switching files or slicing by 1-based inclusive line numbers. | `filename?`, `start_line?`, `end_line?`, `tab_id?`, `project_id?` |
| 7 | `overleaf_apply_diff` | Apply atomic exact-match `edits: [{ target, replacement }]` (or full `content`) via minimal CM6 diff with optional `expected_sha256` lock, synchronous pre-dispatch concurrency re-check (`CONCURRENT_EDIT_CONFLICT`), exact readback verification, and optional recompile. | `edits?` \| `content?`, `filename?`, `expected_sha256?`, `auto_recompile?`, `tab_id?`, `project_id?` |
| 8 | `overleaf_recompile` | Click Overleaf's Recompile button and optionally wait for compilation to complete, returning `pageInfo` & error counts. | `wait?` *(default `true`)*, `timeout_ms?` *(default `30000`)*, `tab_id?`, `project_id?` |
| 9 | `overleaf_read_logs` | Open (if collapsed) and extract structured LaTeX errors, warnings, file/line hints, and raw logs from the Logs pane. | `tab_id?`, `project_id?` |

---

## Security Architecture

| Attack Surface / Risk | Mitigation Implemented |
| :--- | :--- |
| **Remote / LAN exposure** | WebSocket server binds strictly to `127.0.0.1` (`27123–27127`) and rejects non-localhost `Host` headers (`403 Forbidden`). |
| **Cross-site WebSocket hijacking (CSWSH)** | Upgrade gate strictly enforces `Origin: chrome-extension://<id>` (plus optional `OVERLEAF_BRIDGE_EXTENSION_ID` allowlist). Regular websites cannot connect. |
| **Rogue local port / token sniffing** | **Mutual HMAC-SHA256 Challenge-Response**: Server sends random `serverNonce`; extension generates 16-byte `clientNonce` and sends `clientProof = HMAC-SHA256(token, "client|" + serverNonce + "|" + clientNonce)` (raw token is **never** sent on the wire). Extension cryptographically verifies `serverProof = HMAC-SHA256(token, "server|" + serverNonce + "|" + clientNonce)` in constant time before trusting the port or accepting any RPC (closes with `4003` on mismatch). |
| **LLM prompt / transcript secret leakage** | The 256-bit pairing token is stored owner-only (`0600`) in `~/.overleaf-bridge-mcp/pairing.json` and retrieved locally via `npm run token` — never returned into LLM tool context. |
| **Browser credential / non-Overleaf tab leakage** | `manifest.json` requests ONLY `["storage", "alarms", "tabs"]` (forbids `"cookies"`, `"debugger"`, `"externally_connectable"`). `background.js` strictly filters URLs to `https://www.overleaf.com/project/*` (or explicitly user-granted specific self-hosted origins) with zero title heuristics — non-Overleaf tabs are never inspected or reported. |
| **Page script isolation & noise filtering** | `main.js` is wrapped in an IIFE with zero string-keyed globals on `window`. The `isolated.js` <-> `main.js` `window.postMessage` bridge uses a per-session random nonce plus `event.source === window` and `event.origin` checks as a channel/sender filter against accidental page-message interference *(note: `main.js` runs in Overleaf's `MAIN` world by design to access CodeMirror 6, so Overleaf's own trusted page context shares the JS realm rather than treating `postMessage` as cryptographic isolation against Overleaf itself)*. |
| **Silent edit corruption / race conditions** | Combines `expected_sha256` optimistic locking, a synchronous pre-dispatch `view.state.doc` re-check (`CONCURRENT_EDIT_CONFLICT`) guarding against concurrent edits during async hashing, missing/ambiguous target rejection, slice-based replacement (LaTeX `$` safe), and exact post-dispatch readback verification. |

### Optional Environment Variables

- `OVERLEAF_BRIDGE_HOME`: Override token storage directory (default: `~/.overleaf-bridge-mcp`).
- `OVERLEAF_BRIDGE_PORTS`: Override WebSocket port list or range (default: `27123-27127`).
- `OVERLEAF_BRIDGE_EXTENSION_ID`: Pin the WebSocket server to a single Chrome extension ID.

---

## FAQ

### Does each user use their own Overleaf account?
**Yes.** Every user runs both the MCP server and the Chrome extension 100% locally on their own machine against their own signed-in Overleaf browser session. There is no hosted backend, no shared account, and no data leaves your computer (except your browser's normal connection to Overleaf).

### Can I use Antigravity, Cursor, and Claude Code at the same time?
**Yes.** Each running IDE starts its own local MCP server on the first free port in `27123–27127`. The Chrome extension maintains a concurrent `Map` of mutually authenticated connections across all active ports simultaneously, and displays all connected ports in the popup badge.

### Does pairing persist after restarting Chrome or rebooting my computer?
**Yes.** Pairing is a **one-time setup**:
- The local MCP server persists your 256-bit token in `~/.overleaf-bridge-mcp/pairing.json` (`0600`).
- The Chrome extension saves it locally in `chrome.storage.local`.
- After a browser restart or system reboot, the MV3 Service Worker automatically wakes via `chrome.runtime.onStartup`, Chrome 120+ 30-second alarms, and Overleaf tab visibility events, reconnecting seamlessly whenever your IDE is running.

### Does it read or store my Overleaf cookies or password?
**No — never.** The Chrome extension does not declare `"cookies"`, `"debugger"`, or `"externally_connectable"` permissions, and never touches browser profile databases (`Cookies`, `Login Data`, `Local State`). It only interacts with the active CodeMirror 6 editor and UI controls inside Overleaf project tabs you are already logged into.

### What if Overleaf shows a stalled / reconnecting state?
Overleaf occasionally stalls its WebSocket connection when a tab sleeps for a long time. `main.js` explicitly detects Overleaf's stalled-network state (`button.compile-button-network-stalled` / `.editor-file-tab.tab-selected.tab-disabled`) and fails fast with an actionable message asking you to refresh the Overleaf tab instead of silently dropping edits.

---

## Development & Tests

Zero dependencies required — run the built-in Node.js test runner directly:

```bash
node --test tests/server.test.mjs
node --test tests/extension.test.mjs
```

---

## License

[MIT](./LICENSE) © 2026 jefferyjfy
