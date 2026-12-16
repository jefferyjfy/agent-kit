#!/usr/bin/env node
/**
 * sync.mjs — One-command local-to-repo sync & auto-sanitizer for long-term maintenance.
 *
 * Pulls the latest code of every declared module from local Antigravity plugins / ~/.codex
 * into ./modules/<id>, strips runtime state/caches/secrets, replaces hardcoded local user
 * paths with portable templates ({{MODULE_DIR}}, {{PLUGINS_DIR}}, {{CODEX_DIR}}, ~/.gemini/...),
 * and immediately runs scripts/sanitize_audit.mjs --all.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const HOME = os.homedir();
const USERNAME = path.basename(HOME);
const PLUGINS_DIR = path.join(HOME, '.gemini', 'config', 'plugins');
const CODEX_DIR = path.join(HOME, '.codex');

const EXCLUDED_DIRS = new Set(['node_modules', '.state', '.secrets', '.git', '__pycache__', '.tmp', 'tmp']);
const EXCLUDED_FILES = new Set([
  'sessions.json',
  'usage_snapshot.json',
  'subagent_pool.json',
  'hud_heartbeat.txt',
  'auth.json',
  '.DS_Store',
  'Thumbs.db'
]);
const EXCLUDED_EXTS = new Set(['.pyc', '.pyo', '.sqlite', '.sqlite-wal', '.sqlite-shm', '.log', '.bak']);
const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.webp', '.woff', '.woff2', '.ttf', '.zip', '.crx', '.exe', '.dll']);

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sanitizeText(content, relPath, moduleId, sourcePluginId) {
  let out = content.replace(/^\uFEFF/, '');
  const srcId = sourcePluginId || moduleId;

  // Normalize JSON template files first, then fall through to generic HOME sanitization
  if (relPath === 'mcp_config.json') {
    const modDirWinDouble = escapeRegExp(path.join(PLUGINS_DIR, srcId).replace(/\\/g, '\\\\'));
    const modDirWinSingle = escapeRegExp(path.join(PLUGINS_DIR, srcId));
    const modDirPosix = escapeRegExp(path.join(PLUGINS_DIR, srcId).replace(/\\/g, '/'));
    out = out.replace(new RegExp(modDirWinDouble, 'gi'), '{{MODULE_DIR_JSON}}');
    out = out.replace(new RegExp(modDirWinSingle, 'gi'), '{{MODULE_DIR_JSON}}');
    out = out.replace(new RegExp(modDirPosix, 'gi'), '{{MODULE_DIR_JSON}}');
    out = out.replace(/\{\{MODULE_DIR_JSON\}\}([^"]*)/g, (_, tail) => '{{MODULE_DIR_JSON}}' + tail.replace(/\\\\|\\/g, '/'));
  }

  if (moduleId === 'invariant-guard' && relPath === 'INVARIANTS.json') {
    const pluginsWinDouble = escapeRegExp(PLUGINS_DIR.replace(/\\/g, '\\\\'));
    const pluginsPosix = escapeRegExp(PLUGINS_DIR.replace(/\\/g, '/'));
    const codexWinDouble = escapeRegExp(CODEX_DIR.replace(/\\/g, '\\\\'));
    const codexPosix = escapeRegExp(CODEX_DIR.replace(/\\/g, '/'));
    out = out.replace(new RegExp(pluginsWinDouble, 'gi'), '{{PLUGINS_DIR_JSON}}');
    out = out.replace(new RegExp(pluginsPosix, 'gi'), '{{PLUGINS_DIR_JSON}}');
    out = out.replace(new RegExp(codexWinDouble, 'gi'), '{{CODEX_DIR_JSON}}');
    out = out.replace(new RegExp(codexPosix, 'gi'), '{{CODEX_DIR_JSON}}');
    out = out.replace(/\{\{(PLUGINS_DIR_JSON|CODEX_DIR_JSON)\}\}([^"]*)/g, (_, key, tail) => `{{${key}}}` + tail.replace(/\\\\|\\/g, '/'));
  }

  // Generic path sanitization for docs, scripts, python templates, and any remaining HOME paths
  const homeWinDouble = escapeRegExp(HOME.replace(/\\/g, '\\\\'));
  const homeWinSingle = escapeRegExp(HOME);
  const homePosix = escapeRegExp(HOME.replace(/\\/g, '/'));

  if (relPath.endsWith('.py')) {
    out = out.replace(new RegExp(`r?"${homeWinSingle}([^"]+)"`, 'gi'), (_, tail) => `os.path.expanduser("~${tail.replace(/\\/g, '/')}")`);
    out = out.replace(new RegExp(`"${homePosix}([^"]+)"`, 'gi'), (_, tail) => `os.path.expanduser("~${tail}")`);
  }

  out = out.replace(new RegExp(homeWinDouble, 'gi'), '~');
  out = out.replace(new RegExp(homeWinSingle, 'gi'), '~');
  out = out.replace(new RegExp(homePosix, 'gi'), '~');

  // Replace personal author name in plugin.json with GitHub handle
  if (relPath === 'plugin.json' && USERNAME) {
    out = out.replace(new RegExp(`"author"\\s*:\\s*"${escapeRegExp(USERNAME)}"`, 'gi'), '"author": "jefferyjfy"');
  }

  return out;
}

function isExcludedFileName(fileName) {
  if (EXCLUDED_FILES.has(fileName)) return true;
  if (/^\.env($|\.(?!example$))/i.test(fileName)) return true;
  if (/token/i.test(fileName) && fileName !== 'token_store.mjs') return true;
  return false;
}

function copyModuleDir(srcRoot, dstRoot, moduleId, sourcePluginId, rel = '') {
  const srcDir = rel ? path.join(srcRoot, rel) : srcRoot;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });

  for (const entry of entries) {
    const entryRel = rel ? path.join(rel, entry.name) : entry.name;
    const normRel = entryRel.replace(/\\/g, '/');

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      copyModuleDir(srcRoot, dstRoot, moduleId, sourcePluginId, entryRel);
      continue;
    }

    if (isExcludedFileName(entry.name)) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (EXCLUDED_EXTS.has(ext)) continue;

    // Template renaming for machine-path-dependent JSON files
    let outRel = entryRel;
    if (normRel === 'mcp_config.json') outRel = 'mcp_config.template.json';
    if (moduleId === 'invariant-guard' && normRel === 'INVARIANTS.json') outRel = 'INVARIANTS.template.json';

    const srcFile = path.join(srcRoot, entryRel);
    const dstFile = path.join(dstRoot, outRel);
    fs.mkdirSync(path.dirname(dstFile), { recursive: true });

    if (BINARY_EXTS.has(ext)) {
      fs.copyFileSync(srcFile, dstFile);
    } else {
      const raw = fs.readFileSync(srcFile, 'utf8');
      const cleaned = sanitizeText(raw, normRel, moduleId, sourcePluginId);
      fs.writeFileSync(dstFile, cleaned, 'utf8');
    }
  }
}

function main() {
  const args = new Set(process.argv.slice(2));
  const skipAudit = args.has('--skip-audit');
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'manifest.json'), 'utf8'));

  let synced = 0;
  for (const mod of manifest.modules) {
    if (!mod.syncFrom) continue;
    const dstRoot = path.join(REPO_ROOT, 'modules', mod.id);

    if (mod.syncFrom.type === 'antigravity-plugin') {
      const srcRoot = path.join(PLUGINS_DIR, mod.syncFrom.pluginId);
      if (!fs.existsSync(srcRoot)) {
        console.warn(`⚠️  Skipping ${mod.id}: local source not found (${srcRoot})`);
        continue;
      }
      fs.rmSync(dstRoot, { recursive: true, force: true });
      fs.mkdirSync(dstRoot, { recursive: true });
      copyModuleDir(srcRoot, dstRoot, mod.id, mod.syncFrom.pluginId);
      console.log(`✅ Synced & sanitized module: ${mod.id}`);
      synced++;
    } else if (mod.syncFrom.type === 'file') {
      const srcFile = mod.syncFrom.source.replace(/^~(?=[\\/]|$)/, HOME);
      if (!fs.existsSync(srcFile)) {
        console.warn(`⚠️  Skipping ${mod.id}: local file not found (${srcFile})`);
        continue;
      }
      fs.mkdirSync(dstRoot, { recursive: true });
      const dstFile = path.join(dstRoot, mod.syncFrom.dest);
      fs.mkdirSync(path.dirname(dstFile), { recursive: true });
      const raw = fs.readFileSync(srcFile, 'utf8');
      fs.writeFileSync(dstFile, sanitizeText(raw, mod.syncFrom.dest, mod.id), 'utf8');
      // Ensure plugin.json exists for Antigravity compatibility
      const pj = path.join(dstRoot, 'plugin.json');
      if (!fs.existsSync(pj)) {
        fs.writeFileSync(
          pj,
          JSON.stringify(
            {
              name: mod.id,
              version: '1.0.0',
              description: mod.description,
              author: 'jefferyjfy'
            },
            null,
            2
          ) + '\n',
          'utf8'
        );
      }
      console.log(`✅ Synced & sanitized file module: ${mod.id}`);
      synced++;
    }
  }

  console.log(`\n📦 Synced ${synced} module(s) into ${path.join(REPO_ROOT, 'modules')}.`);

  if (!skipAudit) {
    console.log('\n🛡️  Running automatic zero-leak sanitization audit...');
    execFileSync(process.execPath, [path.join(__dirname, 'sanitize_audit.mjs'), '--all'], {
      stdio: 'inherit',
      cwd: REPO_ROOT
    });
  }
}

main();
