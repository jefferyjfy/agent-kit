'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const playwright = require('playwright-core');

function loadVaultToken() {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.agent-vault', 'playwright_extension_token'),
    path.join(home, '.gemini', 'config', '.secrets', 'playwright_extension_token')
  ];
  for (const secretFile of candidates) {
    if (!fs.existsSync(secretFile)) continue;
    let token = fs.readFileSync(secretFile, 'utf8').trim();
    if (token.startsWith('PLAYWRIGHT_MCP_EXTENSION_TOKEN=')) {
      token = token.slice('PLAYWRIGHT_MCP_EXTENSION_TOKEN='.length).trim();
    }
    token = token.replace(/^['"]|['"]$/g, '').trim();
    if (token.length >= 20) return token;
  }
  return process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN || '';
}

async function main() {
  const profileName = process.env.PLAYWRIGHT_MCP_PROFILE_DIR_NAME || 'Default';
  const token = loadVaultToken();
  if (!token || token.length < 20) {
    console.error('MISSING_OR_INVALID_VAULT_TOKEN');
    process.exit(2);
  }

  const browser = await playwright.chromium.connectOverCDP(`extension://chrome/${profileName}`, {
    headers: {
      'x-playwright-extension-client-name': 'agent-kit',
      'x-playwright-extension-token': token,
      'x-playwright-extension-tab-group-title': 'Antigravity',
      'x-playwright-extension-tab-group-color': 'blue',
      'x-playwright-extension-resume-session': 'true',
      'x-playwright-extension-background': 'true'
    },
    timeout: 15000,
    noDefaults: true
  });

  const contexts = browser.contexts();
  const pagesCount = contexts.reduce((acc, c) => acc + c.pages().length, 0);
  await browser.close();
  console.log(`SELFTEST_CONNECTED_OK profile=${profileName} contexts=${contexts.length} pages=${pagesCount}`);
}

main().catch((err) => {
  const safeMsg = String(err && err.message ? err.message : err).replace(/token=[^&\s]+/gi, 'token=<REDACTED>');
  console.error('SELFTEST_FAILED: ' + safeMsg);
  process.exit(1);
});
