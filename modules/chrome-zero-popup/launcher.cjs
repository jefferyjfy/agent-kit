#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Resolves PLAYWRIGHT_MCP_EXTENSION_TOKEN from local vault files (never stored in Git or mcp_config.json).
 * Search order:
 *   1. ~/.agent-vault/playwright_extension_token (cross-harness vault)
 *   2. ~/.gemini/config/.secrets/playwright_extension_token (Antigravity legacy vault)
 *   3. Existing process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN
 */
function loadVaultToken() {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.agent-vault', 'playwright_extension_token'),
    path.join(home, '.gemini', 'config', '.secrets', 'playwright_extension_token')
  ];

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      let raw = fs.readFileSync(filePath, 'utf8').trim();
      if (raw.startsWith('PLAYWRIGHT_MCP_EXTENSION_TOKEN=')) {
        raw = raw.slice('PLAYWRIGHT_MCP_EXTENSION_TOKEN='.length).trim();
      }
      raw = raw.replace(/^['"]|['"]$/g, '').trim();
      if (raw.length >= 20) {
        return raw;
      }
    } catch (_) {
      // Ignore unreadable candidate and continue to next vault location
    }
  }
  return null;
}

const vaultToken = loadVaultToken();
if (vaultToken) {
  process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = vaultToken;
}

require('./node_modules/@playwright/mcp/cli.js');
