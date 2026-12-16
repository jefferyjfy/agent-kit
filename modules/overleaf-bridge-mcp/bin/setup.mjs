#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadOrCreateToken, rotateToken } from "../server/token_store.mjs";
import { DEFAULT_PORTS } from "../server/ws_hub.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");
const SERVER_ENTRY = path.join(REPO_ROOT, "server", "index.mjs");
const EXTENSION_DIR = path.join(REPO_ROOT, "extension");

function printHelp() {
  const lines = [
    "overleaf-bridge-mcp setup CLI",
    "",
    "Usage:",
    "  node bin/setup.mjs [options]",
    "",
    "Options:",
    "  --print-config   Print ready-to-paste MCP client configs (Antigravity, Cursor, Claude Code, Codex)",
    "                   along with the unpacked Chrome extension path and pairing token. (default)",
    "  --print-token    Print the current 256-bit pairing token (creates one if missing).",
    "  --rotate-token   Generate and persist a brand-new 256-bit pairing token.",
    "  --json           Output machine-readable JSON.",
    "  -h, --help       Show this help message.",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

function buildConfigData(tokenInfo) {
  const mcpServerEntry = {
    command: "node",
    args: [SERVER_ENTRY],
  };

  return {
    serverEntry: SERVER_ENTRY,
    extensionDir: EXTENSION_DIR,
    ports: [...DEFAULT_PORTS],
    token: tokenInfo.token,
    tokenPath: tokenInfo.tokenPath,
    createdAt: tokenInfo.createdAt,
    clients: {
      antigravity: {
        file: "mcp_config.json",
        config: {
          mcpServers: {
            "overleaf-bridge": mcpServerEntry,
          },
        },
      },
      cursor: {
        file: ".cursor/mcp.json (or ~/.cursor/mcp.json)",
        config: {
          mcpServers: {
            "overleaf-bridge": mcpServerEntry,
          },
        },
      },
      claudeCode: {
        cli: `claude mcp add overleaf-bridge -- node ${JSON.stringify(SERVER_ENTRY)}`,
        file: ".mcp.json",
        config: {
          mcpServers: {
            "overleaf-bridge": mcpServerEntry,
          },
        },
      },
      codex: {
        file: "~/.codex/config.toml",
        toml: [
          "[mcp_servers.overleaf-bridge]",
          'command = "node"',
          `args = [${JSON.stringify(SERVER_ENTRY)}]`,
        ].join("\n"),
      },
    },
  };
}

function printConfigHuman(data) {
  const sections = [
    "================================================================",
    "  overleaf-bridge-mcp — Local Setup & Pairing Configuration",
    "================================================================",
    "",
    "1. Load the Chrome Extension (one-time):",
    "   - Open chrome://extensions in your signed-in Chrome browser.",
    "   - Enable 'Developer mode' (top right).",
    "   - Click 'Load unpacked' and choose:",
    `     ${data.extensionDir}`,
    "",
    "2. Pair the Extension (one-time):",
    "   - Click the Overleaf Bridge icon in Chrome and paste this 256-bit token:",
    `     ${data.token}`,
    `   - Stored with owner-only (0600) permissions at: ${data.tokenPath}`,
    `   - Localhost WebSocket ports probed: 127.0.0.1:${data.ports.join(", ")}`,
    "",
    "3. Add the MCP Server to your AI client:",
    "",
    "--- Antigravity (`mcp_config.json`) ---",
    JSON.stringify(data.clients.antigravity.config, null, 2),
    "",
    "--- Cursor (`.cursor/mcp.json` or `~/.cursor/mcp.json`) ---",
    JSON.stringify(data.clients.cursor.config, null, 2),
    "",
    "--- Claude Code (CLI or `.mcp.json`) ---",
    data.clients.claudeCode.cli,
    "",
    JSON.stringify(data.clients.claudeCode.config, null, 2),
    "",
    "--- OpenAI Codex CLI (`~/.codex/config.toml`) ---",
    data.clients.codex.toml,
    "",
  ];
  process.stdout.write(`${sections.join("\n")}\n`);
}

function main(argv) {
  const args = new Set(argv);
  const jsonMode = args.has("--json");

  if (args.has("--help") || args.has("-h")) {
    printHelp();
    return 0;
  }

  const knownFlags = new Set([
    "--print-token",
    "--rotate-token",
    "--print-config",
    "--json",
    "--help",
    "-h",
  ]);
  for (const arg of argv) {
    if (!knownFlags.has(arg)) {
      process.stderr.write(`Unknown option: ${arg}\nRun with --help for usage.\n`);
      return 1;
    }
  }

  if (args.has("--rotate-token")) {
    const info = rotateToken();
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
    } else {
      process.stdout.write(`Rotated pairing token: ${info.token}\n`);
      process.stdout.write(`Token file: ${info.tokenPath}\n`);
      process.stdout.write(
        "Paste the new token into the Chrome extension popup and restart active MCP servers.\n"
      );
    }
    return 0;
  }

  if (args.has("--print-token")) {
    const info = loadOrCreateToken();
    if (jsonMode) {
      process.stdout.write(`${JSON.stringify(info, null, 2)}\n`);
    } else {
      process.stdout.write(`${info.token}\n`);
    }
    return 0;
  }

  const info = loadOrCreateToken();
  const data = buildConfigData(info);
  if (jsonMode) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
  } else {
    printConfigHuman(data);
  }
  return 0;
}

const exitCode = main(process.argv.slice(2));
if (exitCode !== 0) {
  process.exit(exitCode);
}
