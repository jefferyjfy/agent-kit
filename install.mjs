#!/usr/bin/env node
/**
 * agent-kit — Cross-Harness One-Click Installer (Antigravity | Codex | Pi | Claude Code | Cursor)
 * Zero external dependencies. Runs identically on Windows, macOS, and Linux (Node >= 20).
 *
 * Examples:
 *   node install.mjs                                 # Auto-detect installed harnesses & install all modules
 *   node install.mjs --all                           # Install into all 5 supported harnesses
 *   node install.mjs --target codex,pi               # Install only for ChatGPT Codex and Pi
 *   node install.mjs --modules chrome-zero-popup     # Install a specific module
 *   node install.mjs --bind-vault                    # Launch local zero-leak secret vault binders after install
 *   node install.mjs --status                        # Inspect harnesses, modules, and vault readiness
 *   node install.mjs --dry-run                       # Preview every write without modifying disk
 *   node install.mjs --uninstall --target pi         # Cleanly remove managed entries for target harness(es)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = __dirname;
const MANIFEST_PATH = path.join(REPO_ROOT, 'manifest.json');
const ALL_HARNESSES = ['antigravity', 'codex', 'pi', 'claude', 'cursor'];
const PRESERVE_ON_COPY = new Set(['node_modules', '.state', '.secrets', 'sessions.json']);

function parseArgs(argv) {
  const opts = {
    all: false,
    targets: null,
    modules: null,
    home: os.homedir(),
    dryRun: false,
    skipNpm: false,
    bindVault: false,
    status: false,
    uninstall: false,
    help: false
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--all') opts.all = true;
    else if (a === '--target' && argv[i + 1]) opts.targets = argv[++i].split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    else if (a === '--modules' && argv[i + 1]) opts.modules = argv[++i].split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--home' && argv[i + 1]) opts.home = path.resolve(argv[++i]);
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--skip-npm') opts.skipNpm = true;
    else if (a === '--bind-vault') opts.bindVault = true;
    else if (a === '--status') opts.status = true;
    else if (a === '--uninstall') opts.uninstall = true;
    else if (a === '-h' || a === '--help') opts.help = true;
  }
  return opts;
}

function printHelp() {
  console.log(`
agent-kit — Golden Hybrid Cross-Harness One-Click Installer

Usage:
  node install.mjs [options]

Options:
  --all                   Target all supported harnesses (${ALL_HARNESSES.join(', ')})
  --target <list>         Comma-separated harnesses: antigravity,codex,pi,claude,cursor
  --modules <list>        Comma-separated module IDs (default: all modules in manifest.json)
  --home <dir>            Override target user home directory (for sandboxes & CI)
  --bind-vault            Launch local secret vault binder(s) for missing local tokens
  --status                Print detected harnesses, installed modules, and vault readiness
  --dry-run               Preview planned changes without writing files
  --skip-npm              Skip npm install for MCP modules with dependencies
  --uninstall             Remove agent-kit managed MCP configs and marker-fenced rules
  -h, --help              Show this help
`);
}

function jsonPathEscape(p) {
  return JSON.stringify(p).slice(1, -1);
}

function tomlString(s) {
  return JSON.stringify(String(s));
}

function ensureDir(dir, dryRun) {
  if (dryRun) return;
  fs.mkdirSync(dir, { recursive: true });
}

function copyTree(src, dst, dryRun) {
  if (dryRun) return;
  fs.mkdirSync(dst, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (PRESERVE_ON_COPY.has(entry.name)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyTree(s, d, dryRun);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

function renderTemplateFile(srcFile, dstFile, vars, dryRun) {
  const raw = fs.readFileSync(srcFile, 'utf8').replace(/^\uFEFF/, '');
  const rendered = raw.replace(
    /\{\{(MODULE_DIR_JSON|PLUGINS_DIR_JSON|CODEX_DIR_JSON|VAULT_DIR_JSON|HOME_JSON)\}\}([^"]*)/g,
    (_, key, tail) => {
      const base = vars[key];
      const relParts = tail.split('/').filter(Boolean);
      const joined = relParts.length ? path.join(base, ...relParts) : base;
      return jsonPathEscape(joined);
    }
  );
  // Validate rendered JSON when target is .json
  if (dstFile.endsWith('.json')) {
    JSON.parse(rendered);
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(dstFile), { recursive: true });
    fs.writeFileSync(dstFile, rendered, 'utf8');
  }
}

function resolveMcpServerSpec(spec, vars) {
  const resolveStr = (v) => {
    if (typeof v !== 'string') return v;
    if (v.startsWith('{{MODULE_DIR}}/')) {
      const rest = v.slice('{{MODULE_DIR}}/'.length).split('/');
      return path.join(vars.MODULE_DIR, ...rest);
    }
    return v
      .replace(/\{\{MODULE_DIR\}\}/g, vars.MODULE_DIR)
      .replace(/\{\{VAULT_DIR\}\}/g, vars.VAULT_DIR)
      .replace(/\{\{HOME\}\}/g, vars.HOME);
  };
  return {
    command: resolveStr(spec.command),
    args: Array.isArray(spec.args) ? spec.args.map(resolveStr) : []
  };
}

function mergeJsonMcpConfig(configPath, serversToSet, managedServerNames, { dryRun, uninstall }) {
  let doc = {};
  const existed = fs.existsSync(configPath);
  if (existed) {
    const raw = fs.readFileSync(configPath, 'utf8').replace(/^\uFEFF/, '');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      throw new Error(
        `Refusing to overwrite invalid JSON config "${configPath}": ${err.message}. Fix the JSON syntax first so existing user settings are never lost.`
      );
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`Refusing to overwrite non-object JSON root in "${configPath}".`);
    }
    doc = parsed;
  }
  if (!doc.mcpServers || typeof doc.mcpServers !== 'object' || Array.isArray(doc.mcpServers)) {
    doc.mcpServers = {};
  }
  if (uninstall) {
    for (const name of managedServerNames) {
      delete doc.mcpServers[name];
    }
  } else {
    for (const [name, spec] of Object.entries(serversToSet)) {
      doc.mcpServers[name] = spec;
    }
  }
  if (!dryRun) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    if (existed) {
      fs.copyFileSync(configPath, `${configPath}.agent-kit.bak`);
    }
    fs.writeFileSync(configPath, JSON.stringify(doc, null, 2) + '\n', 'utf8');
  }
}

function mergeCodexTomlMcp(configPath, serversToSet, { dryRun, uninstall }) {
  const START = '# >>> agent-kit:start >>>';
  const END = '# <<< agent-kit:end <<<';

  let existing = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : '';
  const blockRegex = new RegExp(`${START.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?\\n?`, 'g');
  const stripped = existing.replace(blockRegex, '').trimEnd();

  let next = stripped;
  if (!uninstall && Object.keys(serversToSet).length > 0) {
    const lines = [START, '# Managed by jefferyjfy/agent-kit — re-run install.mjs to update cleanly'];
    for (const [name, spec] of Object.entries(serversToSet)) {
      const safeKey = /^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name);
      lines.push(`[mcp_servers.${safeKey}]`);
      lines.push(`command = ${tomlString(spec.command)}`);
      lines.push(`args = [${spec.args.map(tomlString).join(', ')}]`);
      lines.push('');
    }
    lines.push(END);
    next = (stripped ? stripped + '\n\n' : '') + lines.join('\n') + '\n';
  } else if (stripped) {
    next = stripped + '\n';
  }

  if (!dryRun) {
    fs.mkdirSync(path.dirname(configPath), { recursive: true });
    fs.writeFileSync(configPath, next, 'utf8');
  }
}

function mergeMarkdownRules(filePath, sections, { dryRun, uninstall }) {
  let content = fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '') : '';
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // Pass 1: strip all existing managed blocks cleanly while preserving line breaks between surrounding user paragraphs
  for (const { id } of sections) {
    const startMarker = `<!-- agent-kit:start:${id} -->`;
    const endMarker = `<!-- agent-kit:end:${id} -->`;
    const re = new RegExp(`(?:\\r?\\n)*${esc(startMarker)}[\\s\\S]*?${esc(endMarker)}(?:\\r?\\n)*`, 'g');
    content = content.replace(re, '\n\n');
  }
  content = content.replace(/\n{3,}/g, '\n\n').trim();

  // Pass 2: append managed blocks cleanly in deterministic order
  if (!uninstall) {
    for (const { id, markdown } of sections) {
      if (id === 'research-protocol' && content.includes('# 全局科研工作规则')) {
        continue;
      }
      const startMarker = `<!-- agent-kit:start:${id} -->`;
      const endMarker = `<!-- agent-kit:end:${id} -->`;
      const block = `${startMarker}\n${markdown.trim()}\n${endMarker}`;
      content = content ? `${content}\n\n${block}` : block;
    }
  }

  if (!dryRun) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content ? content + '\n' : '', 'utf8');
  }
}

function maybeNpmInstall(moduleDir, { dryRun, skipNpm }) {
  if (dryRun || skipNpm) return;
  const pkgJson = path.join(moduleDir, 'package.json');
  const nodeMods = path.join(moduleDir, 'node_modules');
  const stampFile = path.join(nodeMods, '.agent-kit-deps-ok');
  if (!fs.existsSync(pkgJson) || fs.existsSync(stampFile)) return;

  const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf8'));
  if (!pkg.dependencies || Object.keys(pkg.dependencies).length === 0) return;

  console.log(`   📦 Installing npm dependencies in ${moduleDir}...`);
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['install', '--omit=dev', '--no-audit', '--no-fund'], {
    cwd: moduleDir,
    stdio: 'inherit',
    shell: process.platform === 'win32'
  });
  if (res.status !== 0) {
    throw new Error(`npm install failed (exit ${res.status}) in ${moduleDir}`);
  }
  if (fs.existsSync(nodeMods)) {
    fs.writeFileSync(stampFile, new Date().toISOString() + '\n', 'utf8');
  }
}

function detectHarnesses(home) {
  const detected = [];
  if (fs.existsSync(path.join(home, '.gemini'))) detected.push('antigravity');
  if (fs.existsSync(path.join(home, '.codex'))) detected.push('codex');
  if (fs.existsSync(path.join(home, '.pi'))) detected.push('pi');
  if (fs.existsSync(path.join(home, '.claude')) || fs.existsSync(path.join(home, '.claude.json'))) detected.push('claude');
  if (fs.existsSync(path.join(home, '.cursor'))) detected.push('cursor');
  return detected.length ? detected : ['antigravity', 'codex', 'pi'];
}

function checkVaultSecret(home, vaultId) {
  const locations = [
    path.join(home, '.agent-vault', vaultId),
    path.join(home, '.gemini', 'config', '.secrets', vaultId)
  ];
  for (const loc of locations) {
    if (!fs.existsSync(loc)) continue;
    let raw = fs.readFileSync(loc, 'utf8').trim();
    if (raw.startsWith('PLAYWRIGHT_MCP_EXTENSION_TOKEN=')) {
      raw = raw.slice('PLAYWRIGHT_MCP_EXTENSION_TOKEN='.length).trim();
    }
    raw = raw.replace(/^['"]|['"]$/g, '').trim();
    if (raw.length >= 20) {
      return loc;
    }
  }
  return null;
}

function configureGitHooksIfInsideRepo(dryRun) {
  if (dryRun) return;
  if (!fs.existsSync(path.join(REPO_ROOT, '.git')) || !fs.existsSync(path.join(REPO_ROOT, '.githooks', 'pre-commit'))) {
    return;
  }
  try {
    execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: REPO_ROOT, stdio: 'ignore' });
  } catch (_) {}
}

function printStatus(manifest, home) {
  const detected = detectHarnesses(home);
  console.log(`\n🧭 agent-kit status (HOME=${home})`);
  console.log(`   Detected harnesses: ${detected.join(', ')}`);
  console.log('\n📦 Modules:');
  for (const mod of manifest.modules) {
    const agyInstalled = fs.existsSync(path.join(home, '.gemini', 'config', 'plugins', mod.id));
    const runtimeInstalled = fs.existsSync(path.join(home, '.agent-kit', 'runtime', mod.id));
    const tag = agyInstalled || runtimeInstalled ? '✅ installed' : '⬜ not installed';
    console.log(`   - ${mod.id.padEnd(24)} ${tag.padEnd(16)} targets=[${mod.targets.join(',')}]`);
    if (mod.needsVault) {
      for (const v of mod.needsVault) {
        const found = checkVaultSecret(home, v.id);
        console.log(`       🔒 vault:${v.id} -> ${found ? 'READY' : 'MISSING (run with --bind-vault)'}`);
      }
    }
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const home = opts.home;

  if (opts.status) {
    printStatus(manifest, home);
    return;
  }

  const targets = opts.all
    ? [...ALL_HARNESSES]
    : (opts.targets ? opts.targets.filter((t) => ALL_HARNESSES.includes(t)) : detectHarnesses(home));

  if (targets.length === 0) {
    console.error(`No valid targets specified. Supported: ${ALL_HARNESSES.join(', ')}`);
    process.exit(1);
  }

  const selectedModules = opts.modules
    ? manifest.modules.filter((m) => opts.modules.includes(m.id))
    : manifest.modules;

  if (selectedModules.length === 0) {
    console.error('No matching modules found in manifest.json.');
    process.exit(1);
  }

  const pluginsDir = path.join(home, '.gemini', 'config', 'plugins');
  const codexDir = path.join(home, '.codex');
  const piDir = path.join(home, '.pi', 'agent');
  const claudeDir = path.join(home, '.claude');
  const cursorDir = path.join(home, '.cursor');
  const runtimeRoot = path.join(home, '.agent-kit', 'runtime');
  const vaultDir = path.join(home, '.agent-vault');

  ensureDir(vaultDir, opts.dryRun);
  configureGitHooksIfInsideRepo(opts.dryRun);

  console.log(`\n🚀 agent-kit ${opts.uninstall ? 'UNINSTALL' : 'INSTALL'}${opts.dryRun ? ' (DRY-RUN)' : ''}`);
  console.log(`   HOME    : ${home}`);
  console.log(`   Targets : ${targets.join(', ')}`);
  console.log(`   Modules : ${selectedModules.map((m) => m.id).join(', ')}\n`);

  const allManagedMcpNames = selectedModules.flatMap((m) => Object.keys(m.mcpServers || {}));

  // 1. ANTIGRAVITY ADAPTER
  if (targets.includes('antigravity')) {
    console.log('🔹 [antigravity] Deploying plugins & MCP configs...');
    const globalMcpToSet = {};
    for (const mod of selectedModules) {
      if (!mod.targets.includes('antigravity')) continue;
      const srcDir = path.join(REPO_ROOT, 'modules', mod.id);
      const dstDir = path.join(pluginsDir, mod.id);

      if (!opts.uninstall) {
        copyTree(srcDir, dstDir, opts.dryRun);
        const templateVars = {
          MODULE_DIR_JSON: dstDir,
          PLUGINS_DIR_JSON: pluginsDir,
          CODEX_DIR_JSON: codexDir,
          VAULT_DIR_JSON: vaultDir,
          HOME_JSON: home
        };
        for (const tpl of mod.templates || []) {
          renderTemplateFile(path.join(srcDir, tpl.from), path.join(dstDir, tpl.to), templateVars, opts.dryRun);
        }
        if (mod.npmInstall) {
          maybeNpmInstall(dstDir, opts);
        }
        if (mod.antigravityGlobalMcp && mod.mcpServers) {
          for (const [sName, sSpec] of Object.entries(mod.mcpServers)) {
            globalMcpToSet[sName] = resolveMcpServerSpec(sSpec, { MODULE_DIR: dstDir, VAULT_DIR: vaultDir, HOME: home });
          }
        }
        console.log(`   ✅ plugin/${mod.id}`);
      } else {
        if (!opts.dryRun && fs.existsSync(dstDir)) {
          fs.rmSync(dstDir, { recursive: true, force: true });
        }
        console.log(`   🧹 removed plugin/${mod.id}`);
      }
    }

    const agyGlobalMcpPath = path.join(home, '.gemini', 'config', 'mcp_config.json');
    const globalManaged = selectedModules.filter((m) => m.antigravityGlobalMcp).flatMap((m) => Object.keys(m.mcpServers || {}));
    if (Object.keys(globalMcpToSet).length > 0 || (opts.uninstall && globalManaged.length > 0)) {
      mergeJsonMcpConfig(agyGlobalMcpPath, globalMcpToSet, globalManaged, opts);
      console.log(`   ✅ Updated ${agyGlobalMcpPath}`);
    }
  }

  // Helper: ensure shared runtime copy for non-Antigravity harnesses
  const needsRuntime = targets.some((t) => t !== 'antigravity');
  const runtimeDirs = new Map();
  if (needsRuntime && !opts.uninstall) {
    for (const mod of selectedModules) {
      if (!mod.mcpServers) continue;
      const applicable = targets.some((t) => t !== 'antigravity' && mod.targets.includes(t));
      if (!applicable) continue;
      const srcDir = path.join(REPO_ROOT, 'modules', mod.id);
      const dstDir = path.join(runtimeRoot, mod.id);
      copyTree(srcDir, dstDir, opts.dryRun);
      if (mod.npmInstall) {
        maybeNpmInstall(dstDir, opts);
      }
      runtimeDirs.set(mod.id, dstDir);
    }
  } else if (needsRuntime && opts.uninstall && !opts.dryRun && (opts.all || targets.filter((t) => t !== 'antigravity').length >= ALL_HARNESSES.length - 1)) {
    for (const mod of selectedModules) {
      const dstDir = path.join(runtimeRoot, mod.id);
      if (fs.existsSync(dstDir)) {
        fs.rmSync(dstDir, { recursive: true, force: true });
      }
    }
  }

  // Helper: deploy skills + collect rules + collect MCP servers for a non-Antigravity harness
  function deployGenericHarness(harnessName, { skillsDir, rulesFile, mcpPath, mcpFormat }) {
    console.log(`🔹 [${harnessName}] ${opts.uninstall ? 'Removing managed skills, rules, and MCP servers...' : 'Deploying skills, rules, and MCP servers...'}`);
    const serversToSet = {};
    const ruleSections = [];

    for (const mod of selectedModules) {
      if (!mod.targets.includes(harnessName)) continue;
      const srcDir = path.join(REPO_ROOT, 'modules', mod.id);

      // Skills
      if (skillsDir) {
        for (const relSkill of mod.skills || []) {
          const skillSrc = path.join(srcDir, relSkill);
          const skillName = path.basename(relSkill);
          const skillDst = path.join(skillsDir, skillName);
          if (opts.uninstall) {
            if (!opts.dryRun && fs.existsSync(skillDst)) {
              fs.rmSync(skillDst, { recursive: true, force: true });
            }
          } else if (fs.existsSync(skillSrc)) {
            copyTree(skillSrc, skillDst, opts.dryRun);
          }
        }
      }

      // Rules
      if (rulesFile) {
        for (const relRule of mod.rules || []) {
          const ruleSrc = path.join(srcDir, relRule);
          if (fs.existsSync(ruleSrc)) {
            ruleSections.push({ id: mod.id, markdown: fs.readFileSync(ruleSrc, 'utf8') });
          }
        }
      }

      // MCP Servers
      if (mod.mcpServers && !opts.uninstall) {
        const modRuntimeDir = runtimeDirs.get(mod.id) || path.join(runtimeRoot, mod.id);
        for (const [sName, sSpec] of Object.entries(mod.mcpServers)) {
          serversToSet[sName] = resolveMcpServerSpec(sSpec, { MODULE_DIR: modRuntimeDir, VAULT_DIR: vaultDir, HOME: home });
        }
      }
    }

    if (rulesFile && ruleSections.length > 0) {
      mergeMarkdownRules(rulesFile, ruleSections, opts);
      console.log(`   ✅ Rules synced -> ${rulesFile}`);
    }
    if (mcpPath && mcpFormat === 'toml') {
      mergeCodexTomlMcp(mcpPath, serversToSet, opts);
      console.log(`   ✅ MCP TOML synced -> ${mcpPath}`);
    } else if (mcpPath && mcpFormat === 'json') {
      mergeJsonMcpConfig(mcpPath, serversToSet, allManagedMcpNames, opts);
      console.log(`   ✅ MCP JSON synced -> ${mcpPath}`);
    }
    if (skillsDir && !opts.uninstall) {
      console.log(`   ✅ Skills synced -> ${skillsDir}`);
    }
  }

  // 2. CODEX ADAPTER
  if (targets.includes('codex')) {
    deployGenericHarness('codex', {
      skillsDir: path.join(codexDir, 'skills'),
      rulesFile: path.join(codexDir, 'AGENTS.md'),
      mcpPath: path.join(codexDir, 'config.toml'),
      mcpFormat: 'toml'
    });
  }

  // 3. PI CODING AGENT ADAPTER
  if (targets.includes('pi')) {
    deployGenericHarness('pi', {
      skillsDir: path.join(piDir, 'skills'),
      rulesFile: path.join(piDir, 'AGENTS.md'),
      mcpPath: path.join(piDir, 'mcp.json'),
      mcpFormat: 'json'
    });
  }

  // 4. CLAUDE CODE ADAPTER
  if (targets.includes('claude')) {
    deployGenericHarness('claude', {
      skillsDir: path.join(claudeDir, 'skills'),
      rulesFile: path.join(claudeDir, 'CLAUDE.md'),
      mcpPath: path.join(home, '.claude.json'),
      mcpFormat: 'json'
    });
  }

  // 5. CURSOR ADAPTER
  if (targets.includes('cursor')) {
    deployGenericHarness('cursor', {
      skillsDir: path.join(cursorDir, 'skills'),
      rulesFile: null,
      mcpPath: path.join(cursorDir, 'mcp.json'),
      mcpFormat: 'json'
    });
  }

  // 6. LOCAL SECRET VAULT CHECK (Zero secrets in Git!)
  if (!opts.uninstall) {
    const missingVaults = [];
    for (const mod of selectedModules) {
      for (const v of mod.needsVault || []) {
        if (!checkVaultSecret(home, v.id)) {
          missingVaults.push({ mod, vault: v });
        }
      }
    }

    if (missingVaults.length > 0) {
      console.log('\n🔒 Local Vault Secrets Needed on This Machine (never stored in Git):');
      for (const { mod, vault } of missingVaults) {
        const modDir = targets.includes('antigravity')
          ? path.join(pluginsDir, mod.id)
          : path.join(runtimeRoot, mod.id);
        console.log(`   - ${vault.id} (${mod.id})`);
        if (vault.extensionUrl) console.log(`     Install Chrome extension: ${vault.extensionUrl}`);
        if (opts.bindVault && !opts.dryRun) {
          if (process.platform === 'win32' && vault.bindScriptWin) {
            spawnSync('powershell', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', path.join(modDir, vault.bindScriptWin)], { stdio: 'inherit' });
          } else if (vault.bindScriptCli) {
            spawnSync(process.execPath, [path.join(modDir, vault.bindScriptCli)], { stdio: 'inherit' });
          }
        } else {
          const cmdHint = process.platform === 'win32' && vault.bindScriptWin
            ? `powershell -NoProfile -STA -ExecutionPolicy Bypass -File "${path.join(modDir, vault.bindScriptWin)}"`
            : `node "${path.join(modDir, vault.bindScriptCli)}"`;
          console.log(`     Bind locally: ${cmdHint}`);
        }
      }
    } else {
      console.log('\n🔒 All required local vault secrets are already present and ready!');
    }
  }

  console.log('\n✨ agent-kit finished cleanly.\n');
}

main();
