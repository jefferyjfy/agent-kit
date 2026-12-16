#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const home = os.homedir();

function extractToken(raw) {
  const trimmed = String(raw || '').trim();
  const m = trimmed.match(/PLAYWRIGHT_MCP_EXTENSION_TOKEN\s*=\s*([A-Za-z0-9_-]{25,120})/);
  if (m) return m[1];
  if (/^[A-Za-z0-9_-]{38,60}$/.test(trimmed)) return trimmed;
  return null;
}

function saveToVault(token) {
  const dirs = [
    path.join(home, '.agent-vault'),
    path.join(home, '.gemini', 'config', '.secrets')
  ];
  for (const dir of dirs) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, 'playwright_extension_token');
    fs.writeFileSync(file, token, { encoding: 'utf8', mode: 0o600 });
    try {
      fs.chmodSync(dir, 0o700);
      fs.chmodSync(file, 0o600);
    } catch (_) {}
  }
}

async function promptHidden(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl._writeToOutput = (str) => {
    if (str.includes(question) || str === '\n' || str === '\r\n') {
      process.stdout.write(str);
    } else {
      process.stdout.write('*');
    }
  };
  return await new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write('\n');
      resolve(answer);
    });
  });
}

async function main() {
  console.log('\n🔒 agent-kit · Chrome Zero-Popup Local Vault Binder');
  console.log('1. Install Playwright Extension from Chrome Web Store:');
  console.log('   https://chromewebstore.google.com/detail/playwright-extension/mmlmfjhmonkocbjadbfplnigmagldckm');
  console.log('2. Click the extension icon -> copy PLAYWRIGHT_MCP_EXTENSION_TOKEN.');
  console.log('3. Paste it below (masked; stored locally in ~/.agent-vault/ with 0600 permissions):\n');

  const input = await promptHidden('Paste token (or PLAYWRIGHT_MCP_EXTENSION_TOKEN=...): ');
  const token = extractToken(input);
  if (!token) {
    console.error('❌ Invalid token format. Aborted.');
    process.exit(1);
  }
  saveToVault(token);
  console.log(`✅ Saved token (len=${token.length}) to ~/.agent-vault/playwright_extension_token`);

  const selftest = path.join(__dirname, 'selftest.cjs');
  if (fs.existsSync(path.join(__dirname, 'node_modules', 'playwright-core'))) {
    try {
      const out = execFileSync(process.execPath, [selftest], { encoding: 'utf8', cwd: __dirname });
      console.log(`✅ Live self-test passed: ${out.trim()}`);
    } catch (err) {
      console.warn('⚠️  Token saved, but live Chrome self-test did not connect yet (make sure Chrome is installed with Playwright Extension).');
    }
  }
}

main();
