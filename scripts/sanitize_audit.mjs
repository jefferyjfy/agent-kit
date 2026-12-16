#!/usr/bin/env node
/**
 * sanitize_audit.mjs — Deterministic Zero-Leak Security & Privacy Gate.
 *
 * Usage:
 *   node scripts/sanitize_audit.mjs --all      (scans entire repository working tree)
 *   node scripts/sanitize_audit.mjs --staged   (scans exact Git index blobs; prevents TOCTOU bypass)
 *
 * Optional local-only personal denylist (never committed to Git):
 *   ~/.agent-vault/audit_denylist.json  ->  { "literalStrings": ["..."], "regexes": ["..."] }
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.woff', '.woff2', '.ttf', '.zip', '.crx', '.exe', '.dll', '.pdf'
]);

const FORBIDDEN_FILE_PATTERNS = [
  { name: 'Secret vault directory', regex: /(^|\/)(\.secrets|\.agent-vault)\//i },
  { name: 'Runtime state directory', regex: /(^|\/)\.state\//i },
  { name: 'Python bytecode cache', regex: /(^|\/)__pycache__\/|\.pyc$/i },
  { name: 'Runtime session/state JSON', regex: /(^|\/)(sessions|usage_snapshot|subagent_pool|auth)\.json$/i },
  { name: 'Environment secret file', regex: /(^|\/)\.env($|\.(?!example$))/i },
  { name: 'SQLite runtime DB', regex: /\.sqlite(-wal|-shm)?$/i },
  { name: 'Playwright raw token file', regex: /playwright_extension_token$/i }
];

const HOME_WIN_RE = new RegExp('C:[\\\\/]+Users[\\\\/]+(?!<USER>|YOUR_USER|example|runneradmin|runner|\\.\\.\\.)[A-Za-z0-9._-]+', 'gi');
const HOME_MAC_RE = new RegExp('/Users/(?!<USER>|YOUR_USER|example|runner)[A-Za-z0-9._-]+(?=[/"\'\\s`]|$)', 'g');
const HOME_LINUX_RE = new RegExp('/home/(?!<USER>|YOUR_USER|example|runner)[A-Za-z0-9._-]+(?=[/"\'\\s`]|$)', 'g');

const CURRENT_USER = path.basename(os.homedir());
const FORBIDDEN_CONTENT_RULES = [
  { name: 'Hardcoded Windows user path', regex: HOME_WIN_RE },
  { name: 'Hardcoded macOS user path', regex: HOME_MAC_RE },
  { name: 'Hardcoded Linux user path', regex: HOME_LINUX_RE },
  { name: 'Playwright extension secret value', regex: new RegExp('PLAYWRIGHT_MCP_EXTENSION_TOKEN["\']?\\s*[:=]\\s*["\']?[A-Za-z0-9_\\-]{25,}', 'g') },
  { name: 'OpenAI / Stripe / generic sk- secret key', regex: new RegExp('\\b' + 'sk-' + '[A-Za-z0-9_-]{24,}\\b', 'g') },
  { name: 'GitHub personal/OAuth token', regex: new RegExp('\\b(' + 'ghp_' + '|' + 'gho_' + '|' + 'github_pat_' + ')[A-Za-z0-9_]{20,}\\b', 'g') },
  { name: 'Google API key', regex: new RegExp('\\b' + 'AIza' + '[0-9A-Za-z\\-_]{30,}\\b', 'g') },
  { name: 'Private cryptographic key block', regex: new RegExp('-----BEGIN [A-Z ]*' + 'PRIVATE KEY' + '-----', 'g') }
];

if (CURRENT_USER && !['runner', 'runneradmin', 'root', 'vscode', 'codespace', 'user'].includes(CURRENT_USER.toLowerCase())) {
  const escUser = CURRENT_USER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  FORBIDDEN_CONTENT_RULES.push({
    name: `Local OS username (${CURRENT_USER})`,
    regex: new RegExp(`\\b${escUser}\\b`, 'gi')
  });
}

// Optional local-only denylist loaded strictly from ~/.agent-vault/audit_denylist.json (never committed to Git)
function loadLocalDenylist() {
  const localFile = path.join(os.homedir(), '.agent-vault', 'audit_denylist.json');
  if (!fs.existsSync(localFile)) return;
  try {
    const cfg = JSON.parse(fs.readFileSync(localFile, 'utf8'));
    for (const s of cfg.literalStrings || []) {
      if (typeof s === 'string' && s.length >= 2) {
        const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        FORBIDDEN_CONTENT_RULES.push({ name: 'Local personal denylist match', regex: new RegExp(esc, 'gi') });
      }
    }
    for (const r of cfg.regexes || []) {
      if (typeof r === 'string' && r.length >= 2) {
        FORBIDDEN_CONTENT_RULES.push({ name: 'Local personal denylist regex', regex: new RegExp(r, 'gi') });
      }
    }
  } catch (err) {
    console.warn(`⚠️  Could not parse local denylist (${localFile}): ${err.message}`);
  }
}

function collectAllFiles(dir, rel = '', acc = []) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    if (e.name === '.git' || e.name === 'node_modules' || e.name === '.tmp-test-home') continue;
    const nextRel = rel ? `${rel}/${e.name}` : e.name;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      collectAllFiles(full, nextRel, acc);
    } else {
      acc.push(nextRel);
    }
  }
  return acc;
}

function getStagedFiles() {
  const out = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACM'], {
    cwd: REPO_ROOT,
    encoding: 'utf8'
  });
  return out
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function readFileBuffer(norm, stagedMode) {
  if (stagedMode) {
    return execFileSync('git', ['show', `:${norm}`], { cwd: REPO_ROOT, maxBuffer: 25 * 1024 * 1024 });
  }
  const fullPath = path.join(REPO_ROOT, norm);
  if (!fs.existsSync(fullPath)) return null;
  return fs.readFileSync(fullPath);
}

function isBinaryBuffer(buf) {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) return true;
  }
  return false;
}

function main() {
  loadLocalDenylist();
  const args = new Set(process.argv.slice(2));
  const stagedMode = args.has('--staged');
  const files = stagedMode ? getStagedFiles() : collectAllFiles(REPO_ROOT);

  let violations = 0;
  for (const rel of files) {
    const norm = rel.replace(/\\/g, '/');

    for (const fRule of FORBIDDEN_FILE_PATTERNS) {
      if (fRule.regex.test(norm)) {
        console.error(`❌ [FORBIDDEN FILE] ${norm} — ${fRule.name}`);
        violations++;
      }
    }

    const ext = path.extname(norm).toLowerCase();
    if (BINARY_EXTS.has(ext)) continue;

    const buf = readFileBuffer(norm, stagedMode);
    if (!buf || isBinaryBuffer(buf)) continue;

    const lines = buf.toString('utf8').split(/\r?\n/);
    for (const rule of FORBIDDEN_CONTENT_RULES) {
      for (let i = 0; i < lines.length; i++) {
        rule.regex.lastIndex = 0;
        if (rule.regex.test(lines[i])) {
          console.error(`❌ [LEAK BLOCK] ${norm}:${i + 1} matched "${rule.name}"`);
          violations++;
          break;
        }
      }
    }
  }

  if (violations > 0) {
    console.error(`\n🛑 Sanitization audit FAILED with ${violations} violation(s). Fix before committing/pushing.`);
    process.exit(1);
  }
  console.log(`✅ Sanitization audit PASSED (${files.length} files scanned [${stagedMode ? 'staged index blobs' : 'working tree'}], 0 leaks, 0 hardcoded user paths).`);
}

main();
