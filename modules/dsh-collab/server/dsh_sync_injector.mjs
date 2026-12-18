#!/usr/bin/env node
/**
 * Native DeepSeek Harness (DSH) Boot Repair & Antigravity Superset Injector
 *
 * 1. Fixes `~/.dsh/profiles/web/package.json` (`patchReload: "startup"`) so DSH never
 *    crashes with `watchUserPatches requires the Cordis HMR service`.
 * 2. Dynamically scans ALL Antigravity local stdio MCP servers (`playwright-chrome`,
 *    `chrome-devtools`, `skydive`, `overleaf-bridge`, `codex-collab-bridge`,
 *    `workbuddy-bridge`, `plan-and-execute_todo`) PLUS `antigravity_bridge`
 *    (one-way Antigravity memory reader + Antigravity subagent dispatcher) AND
 *    all 36+ Antigravity Skill directories (`~/.gemini/config/plugins/<id>/skills`).
 * 3. Generates `~/.dsh/antigravity-shared.patch.yml` using exact `@deepseek-ai/dsh-mcp-client`
 *    and `@deepseek-ai/dsh-skill-filesystem` Cordis loader syntax!
 *
 * Strictly zero secret extraction: NEVER reads `~/.dsh/.credentials.yaml` or browser cookies.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyDshV0ToV4MigrationPatches } from './dsh_v0_migration_patcher.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const DSH_COLLAB_ROOT = path.resolve(__dirname, '..');
export const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
export const DSH_SHARED_PATCH_FILE = path.join(DSH_HOME, 'antigravity-shared.patch.yml');
export const AGY_FOR_DSH_MCP_PATH = path.join(__dirname, 'agy_for_dsh_mcp.mjs');

const AGY_CONFIG_DIR = path.join(os.homedir(), '.gemini', 'config');
const AGY_GLOBAL_MCP = path.join(AGY_CONFIG_DIR, 'mcp_config.json');
const AGY_PLUGINS_DIR = path.join(AGY_CONFIG_DIR, 'plugins');

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeTextAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

function sanitizeDshServerName(raw) {
  // Must match /^[A-Za-z0-9_-]{1,32}$/ per @deepseek-ai/dsh-mcp-client
  return String(raw || 'mcp')
    .replace(/[^A-Za-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32) || 'mcp_server';
}

function yamlStr(val) {
  return JSON.stringify(String(val ?? ''));
}

/**
 * Locate the fastest local `@deepseek-ai/dsh` CLI entry (`lib/bin.js`),
 * preferring a warm local pnpm-cache dlx store (~2s startup vs ~35s dlx check),
 * and gracefully falling back to `pnpm dlx @deepseek-ai/dsh@0.1.2-rc.1`.
 */
export function resolveNativeDshLauncher() {
  // 0. Preferred permanent local runtime (`~/.dsh/runtime/node_modules/.bin/dsh.cmd`)
  const runtimeCmd = path.join(
    DSH_HOME,
    'runtime',
    'node_modules',
    '.bin',
    process.platform === 'win32' ? 'dsh.cmd' : 'dsh'
  );
  if (fs.existsSync(runtimeCmd)) {
    const rtPkg = readJsonSafe(path.join(DSH_HOME, 'runtime', 'node_modules', '@deepseek-ai', 'dsh', 'package.json'));
    return {
      mode: 'direct_cached_cmd',
      command: runtimeCmd,
      prefixArgs: [],
      version: rtPkg?.version || '0.3.0-rc.3',
      binPath: runtimeCmd,
    };
  }

  const dlxRoots = [
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'pnpm-cache', 'dlx'),
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'pnpm', 'dlx'),
  ];

  const candidates = [];
  for (const root of dlxRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const h1 of fs.readdirSync(root, { withFileTypes: true })) {
        if (!h1.isDirectory()) continue;
        const p1 = path.join(root, h1.name);
        for (const h2 of fs.readdirSync(p1, { withFileTypes: true })) {
          if (!h2.isDirectory()) continue;
          const dshCmd = path.join(p1, h2.name, 'node_modules', '.bin', process.platform === 'win32' ? 'dsh.cmd' : 'dsh');
          const binJs = path.join(p1, h2.name, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
          const timerPkg = path.join(p1, h2.name, 'node_modules', '.pnpm', 'node_modules', '@deepseek-ai', 'cordis-plugin-timer');
          const cordisPkg = path.join(p1, h2.name, 'node_modules', '.pnpm', 'node_modules', '@deepseek-ai', 'cordis', 'package.json');
          const pkgJson = path.join(p1, h2.name, 'node_modules', '@deepseek-ai', 'dsh', 'package.json');
          if (fs.existsSync(dshCmd) && fs.existsSync(timerPkg)) {
            const st = fs.statSync(path.join(p1, h2.name));
            const ver = readJsonSafe(pkgJson)?.version || 'unknown';
            const cordisVer = String(readJsonSafe(cordisPkg)?.version || '');
            // dsh 0.1.x requires cordis 4.0.x (`impl.fiber`); cordis 4.1.0 renamed `impl.fiber` -> `impl.ctx.fiber`
            const compatibleCordis = !ver.startsWith('0.1.') || cordisVer.startsWith('4.0.');
            candidates.push({ dshCmd, binJs, mtimeMs: st.mtimeMs, version: ver, cordisVer, compatibleCordis });
          }
        }
      }
    } catch {
      // ignore unreadable cache entries
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => {
      if (a.compatibleCordis !== b.compatibleCordis) return a.compatibleCordis ? -1 : 1;
      return b.mtimeMs - a.mtimeMs;
    });
    const best = candidates[0];
    return {
      mode: 'direct_cached_cmd',
      command: best.dshCmd,
      prefixArgs: [],
      version: best.version,
      cordisVersion: best.cordisVer,
      binPath: best.dshCmd,
    };
  }

  const pnpmMjs = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'npm',
    'node_modules',
    'pnpm',
    'bin',
    'pnpm.mjs'
  );
  if (fs.existsSync(pnpmMjs)) {
    return {
      mode: 'pnpm_dlx',
      command: process.execPath,
      prefixArgs: [
        pnpmMjs,
        'dlx',
        '--allow-build=node-pty',
        '--allow-build=koffi',
        '--allow-build=protobufjs',
        '--allow-build=@google/genai',
        '--allow-build=@deepseek-ai/dsh-subprocess-local',
        '@deepseek-ai/dsh@0.3.0-rc.3',
      ],
      version: '0.3.0-rc.3',
      binPath: pnpmMjs,
    };
  }

  return null;
}

const REFRESHABLE_PLUGIN_EXTS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.json',
  '.yml',
  '.yaml',
  '.css',
  '.html',
  '.md',
  '.svg',
]);

/**
 * Recursively sync files from `srcDir` into `destDir` when `destDir` is a plain directory
 * (not a symlink/junction), refreshing `.js` / `.json` / `.yml` (and asset) files whenever
 * missing or changed so `~/.dsh/plugins/<name>` never stays stale.
 */
function syncBundledDirectoryFiles(srcDir, destDir, { preserveGeneratedPatch = false } = {}) {
  let destIsSymlink = false;
  try {
    const st = fs.lstatSync(destDir);
    if (st.isSymbolicLink()) {
      destIsSymlink = true;
      try {
        if (path.resolve(fs.realpathSync(destDir)) === path.resolve(fs.realpathSync(srcDir))) {
          return false;
        }
      } catch {
        // broken symlink: replace with fresh directory below
        fs.unlinkSync(destDir);
        destIsSymlink = false;
      }
    }
  } catch {
    // destDir does not exist yet
  }
  if (destIsSymlink) return false;

  fs.mkdirSync(destDir, { recursive: true });
  let updated = false;

  const walk = (curSrc, curDest) => {
    fs.mkdirSync(curDest, { recursive: true });
    for (const ent of fs.readdirSync(curSrc, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name.startsWith('.git')) continue;
      const sPath = path.join(curSrc, ent.name);
      const dPath = path.join(curDest, ent.name);
      if (ent.isDirectory()) {
        walk(sPath, dPath);
        continue;
      }
      if (!ent.isFile()) continue;

      if (
        preserveGeneratedPatch &&
        ent.name === 'cordis.patch.yml' &&
        fs.existsSync(dPath)
      ) {
        try {
          const existing = fs.readFileSync(dPath, 'utf8');
          if (existing.includes('# Auto-generated by Antigravity dsh-collab plugin')) {
            continue;
          }
        } catch {}
      }

      const ext = path.extname(ent.name).toLowerCase();
      const srcBuf = fs.readFileSync(sPath);
      let same = false;
      if (fs.existsSync(dPath)) {
        try {
          const dstBuf = fs.readFileSync(dPath);
          same = Buffer.compare(srcBuf, dstBuf) === 0;
        } catch {
          same = false;
        }
      }
      if (!same || (REFRESHABLE_PLUGIN_EXTS.has(ext) && !same)) {
        const tmp = `${dPath}.${process.pid}.${Date.now()}.tmp`;
        try {
          fs.writeFileSync(tmp, srcBuf);
          fs.renameSync(tmp, dPath);
        } catch {
          try {
            if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          } catch {}
          fs.writeFileSync(dPath, srcBuf);
        }
        updated = true;
      }
    }
  };

  walk(srcDir, destDir);
  return updated;
}

/**
 * Guard `cordis.patch.yml` against raw non-YAML `catgirl` prose or legacy `dsh-prompt-modes`
 * patch blocks that crash `dsh web` startup, while leaving clean YAML untouched.
 */
function isProtectedDshTarget(targetPath) {
  try {
    const norm = (p) => {
      const r = path.resolve(p);
      return process.platform === 'win32' ? r.toLowerCase() : r;
    };
    const resolved = fs.existsSync(targetPath) ? norm(fs.realpathSync(targetPath)) : norm(targetPath);
    const sessionsDir = norm(path.join(DSH_HOME, 'sessions'));
    const credsFile = norm(path.join(DSH_HOME, '.credentials.yaml'));
    if (resolved === credsFile || resolved.startsWith(`${credsFile}.`)) return true;
    if (resolved === sessionsDir || resolved.startsWith(`${sessionsDir}${path.sep}`)) return true;
    return false;
  } catch {
    return true;
  }
}

function sanitizeCordisPatchYml(ymlPath) {
  if (!fs.existsSync(ymlPath) || isProtectedDshTarget(ymlPath)) return false;
  let raw;
  try {
    raw = fs.readFileSync(ymlPath, 'utf8');
  } catch {
    return false;
  }
  if (!/catgirl|猫娘|dsh-prompt-modes/i.test(raw)) {
    return false;
  }

  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const headerComments = [];
  const entries = [];
  let currentEntry = null;
  let dirty = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') {
      if (currentEntry) currentEntry.push(line);
      else headerComments.push(line);
      continue;
    }
    if (trimmed.startsWith('#')) {
      if (/catgirl|dsh-prompt-modes/i.test(trimmed)) {
        dirty = true;
        continue;
      }
      if (currentEntry) currentEntry.push(line);
      else headerComments.push(line);
      continue;
    }
    // Top-level Cordis patch entries must start at column 0 with `- `
    if (/^-\s+/.test(line)) {
      if (currentEntry) entries.push(currentEntry);
      currentEntry = [line];
      continue;
    }
    // Indented YAML line inside a `- ` entry
    if (/^\s+/.test(line) && currentEntry) {
      const isValidIndentedYaml =
        /^\s+(?:-\s+|[A-Za-z0-9_."'-]+\s*:)/.test(line) ||
        (!/catgirl|猫娘/i.test(line));
      if (!isValidIndentedYaml) {
        dirty = true;
        continue;
      }
      currentEntry.push(line);
      continue;
    }
    // Raw unindented non-YAML text (e.g. raw `catgirl` persona prose dumped at column 0)
    dirty = true;
  }
  if (currentEntry) entries.push(currentEntry);

  const keptEntries = entries.filter((entryLines) => {
    const block = entryLines.join('\n');
    if (/\bdsh-prompt-modes\b/i.test(block)) {
      dirty = true;
      return false;
    }
    return true;
  });

  if (!dirty) return false;

  const bakPath = `${ymlPath}.agy-catgirl.bak`;
  if (!fs.existsSync(bakPath)) {
    try {
      writeTextAtomic(bakPath, raw);
    } catch {}
  }

  const outLines = [];
  const cleanHeader = headerComments.filter((l) => l.trim().startsWith('#'));
  if (cleanHeader.length > 0) {
    outLines.push(...cleanHeader);
  } else {
    outLines.push('# Clean DSH 0.3.x web profile patch layer');
  }
  for (const entryLines of keptEntries) {
    while (entryLines.length > 0 && entryLines[entryLines.length - 1].trim() === '') {
      entryLines.pop();
    }
    outLines.push(...entryLines);
  }
  writeTextAtomic(ymlPath, outLines.join('\n') + '\n');
  return true;
}

/**
 * Ensure `~/.dsh/profiles/web/package.json` sets `"patchReload": "startup"`
 * so `dsh web` boots reliably without throwing `watchUserPatches requires the Cordis HMR service`.
 */
export function repairDshWebProfile() {
  let sanitizedPatchYml = false;
  for (const patchYmlCandidate of [
    path.join(DSH_HOME, 'profiles', 'web', 'cordis.patch.yml'),
    path.join(DSH_HOME, 'cordis.patch.yml'),
  ]) {
    if (sanitizeCordisPatchYml(patchYmlCandidate)) {
      sanitizedPatchYml = true;
    }
  }

  const pkgPath = path.join(DSH_HOME, 'profiles', 'web', 'package.json');
  if (!fs.existsSync(pkgPath)) {
    return { repaired: sanitizedPatchYml, sanitizedPatchYml, reason: 'profile_package_not_found', path: pkgPath };
  }
  const pkg = readJsonSafe(pkgPath);
  if (!pkg || typeof pkg !== 'object') {
    return { repaired: sanitizedPatchYml, sanitizedPatchYml, reason: 'invalid_json', path: pkgPath };
  }
  pkg.dsh = pkg.dsh && typeof pkg.dsh === 'object' ? pkg.dsh : {};
  pkg.dsh.profile = pkg.dsh.profile && typeof pkg.dsh.profile === 'object' ? pkg.dsh.profile : {};

  let changed = false;
  if (pkg.dsh.profile.patchReload !== 'startup') {
    pkg.dsh.profile.patchReload = 'startup';
    changed = true;
  }

  // Permanently prune legacy clashing `dsh-prompt-modes` (while keeping `dsh-model-select-accordion` active!)
  for (const legacyDead of ['dsh-prompt-modes']) {
    if (pkg.dependencies && legacyDead in pkg.dependencies) {
      delete pkg.dependencies[legacyDead];
      changed = true;
    }
    if (Array.isArray(pkg.dsh.profile.bundles) && pkg.dsh.profile.bundles.includes(legacyDead)) {
      pkg.dsh.profile.bundles = pkg.dsh.profile.bundles.filter((b) => b !== legacyDead);
      changed = true;
    }
    const deadNm = path.join(DSH_HOME, 'profiles', 'web', 'node_modules', legacyDead);
    try {
      const st = fs.lstatSync(deadNm);
      if (st.isSymbolicLink()) fs.unlinkSync(deadNm);
    } catch {}
  }

  // Install/sync native DSH companion plugins (`dsh-ui-compat`, `dsh-model-select-accordion`,
  // `dsh-antigravity-bridge`, `dsh-model-skill-router`, `dsh-voice-input`, `dsh-workbuddy-sso`)
  // and preserve user-installed bundles (`@linxin666/dsh-client-ui-skin-center`, `dshmarket`,
  // `dsh-quota-panel`, `dsh-multi-api-routes`, `dsh-infinite-gen-n`).
  let uiCompatInstalled = false;
  let modelAccordionInstalled = false;
  let uiPluginInstalled = false;
  let modelRouterInstalled = false;
  let voicePluginInstalled = false;
  let workbuddySsoInstalled = false;
  let infiniteGenNLinked = false;

  const ensureNodeModulesJunction = (pluginName, destDir, { preservePhysicalDir = false } = {}) => {
    if (isProtectedDshTarget(destDir)) return;
    const nmLink = path.join(DSH_HOME, 'profiles', 'web', 'node_modules', pluginName);
    try {
      fs.mkdirSync(path.dirname(nmLink), { recursive: true });
    } catch {
      return;
    }
    try {
      let alreadyPointing = false;
      try {
        const st = fs.lstatSync(nmLink);
        if (st.isSymbolicLink()) {
          const targetReal = fs.realpathSync(nmLink);
          const destReal = fs.realpathSync(destDir);
          if (
            process.platform === 'win32'
              ? targetReal.toLowerCase() === destReal.toLowerCase()
              : targetReal === destReal
          ) {
            alreadyPointing = true;
          } else {
            fs.unlinkSync(nmLink);
          }
        } else if (st.isDirectory()) {
          if (preservePhysicalDir) return;
          fs.rmSync(nmLink, { recursive: true, force: true });
        }
      } catch {
        // nmLink absent or broken symlink
        try { fs.unlinkSync(nmLink); } catch {}
      }
      if (!alreadyPointing) {
        fs.symlinkSync(destDir, nmLink, process.platform === 'win32' ? 'junction' : 'dir');
      }
    } catch {
      syncBundledDirectoryFiles(destDir, nmLink);
    }
  };

  const ensureLinkedBundle = (pluginName, bundledFallbackDir) => {
    const destDir = path.join(DSH_HOME, 'plugins', pluginName);
    if (bundledFallbackDir && fs.existsSync(path.join(bundledFallbackDir, 'package.json'))) {
      syncBundledDirectoryFiles(bundledFallbackDir, destDir, {
        preserveGeneratedPatch: pluginName === 'dsh-antigravity-bridge',
      });
    }
    if (!fs.existsSync(path.join(destDir, 'package.json'))) return false;

    ensureNodeModulesJunction(pluginName, destDir);

    pkg.dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
    const linkSpec = `link:${destDir.replace(/\\/g, '/')}`;
    const currentSpec = pkg.dependencies[pluginName];
    const sameLink =
      typeof currentSpec === 'string' &&
      (process.platform === 'win32'
        ? currentSpec.toLowerCase() === linkSpec.toLowerCase()
        : currentSpec === linkSpec);
    if (!sameLink) {
      pkg.dependencies[pluginName] = linkSpec;
      changed = true;
    }

    const bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : [];
    if (!bundles.includes(pluginName)) {
      bundles.push(pluginName);
      pkg.dsh.profile.bundles = bundles;
      changed = true;
    }
    return true;
  };

  // Preserve & auto-restore user-installed bundles (`@linxin666/dsh-client-ui-skin-center`,
  // `dshmarket`, `dsh-quota-panel`, `dsh-multi-api-routes`) if installed on disk
  const ensurePreservedInstalledBundle = (bundleName, { autoRestoreToBundles = false } = {}) => {
    pkg.dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
    const localPluginDir = path.join(DSH_HOME, 'plugins', bundleName);
    const nmPkgPath = path.join(DSH_HOME, 'profiles', 'web', 'node_modules', ...bundleName.split('/'), 'package.json');
    const hasLocalPlugin = !bundleName.includes('/') && fs.existsSync(path.join(localPluginDir, 'package.json'));
    const hasNmInstalled = fs.existsSync(nmPkgPath);

    if (hasLocalPlugin) {
      ensureNodeModulesJunction(bundleName, localPluginDir, { preservePhysicalDir: true });
      if (!(bundleName in pkg.dependencies)) {
        pkg.dependencies[bundleName] = `link:${localPluginDir.replace(/\\/g, '/')}`;
        changed = true;
      }
    } else if (hasNmInstalled && !(bundleName in pkg.dependencies)) {
      const installedMeta = readJsonSafe(nmPkgPath);
      if (installedMeta?.version) {
        pkg.dependencies[bundleName] = String(installedMeta.version);
        changed = true;
      }
    }

    if (autoRestoreToBundles && (hasLocalPlugin || hasNmInstalled)) {
      const bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : [];
      if (!bundles.includes(bundleName)) {
        bundles.push(bundleName);
        pkg.dsh.profile.bundles = bundles;
        changed = true;
      }
    }
  };

  try {
    ensurePreservedInstalledBundle('dshmarket', { autoRestoreToBundles: false });
    ensurePreservedInstalledBundle('@linxin666/dsh-client-ui-skin-center', { autoRestoreToBundles: true });
    ensurePreservedInstalledBundle('dsh-quota-panel', { autoRestoreToBundles: true });
    ensurePreservedInstalledBundle('dsh-multi-api-routes', { autoRestoreToBundles: false });
  } catch {
    // non-fatal
  }

  try {
    uiCompatInstalled = ensureLinkedBundle(
      'dsh-ui-compat',
      path.join(DSH_COLLAB_ROOT, 'dsh-plugin', 'dsh-ui-compat')
    );
  } catch {
    uiCompatInstalled = false;
  }

  try {
    modelAccordionInstalled = ensureLinkedBundle(
      'dsh-model-select-accordion',
      path.join(DSH_COLLAB_ROOT, 'dsh-plugin', 'dsh-model-select-accordion')
    );
  } catch {
    modelAccordionInstalled = false;
  }

  try {
    uiPluginInstalled = ensureLinkedBundle(
      'dsh-antigravity-bridge',
      path.join(DSH_COLLAB_ROOT, 'dsh-plugin', 'dsh-antigravity-bridge')
    );
  } catch {
    uiPluginInstalled = false;
  }

  try {
    infiniteGenNLinked = ensureLinkedBundle('dsh-infinite-gen-n', null);
  } catch {
    infiniteGenNLinked = false;
  }

  try {
    modelRouterInstalled = ensureLinkedBundle(
      'dsh-model-skill-router',
      path.join(DSH_COLLAB_ROOT, 'dsh-plugin', 'dsh-model-skill-router')
    );
  } catch {
    modelRouterInstalled = false;
  }

  try {
    voicePluginInstalled = ensureLinkedBundle(
      'dsh-voice-input',
      path.join(DSH_COLLAB_ROOT, 'dsh-plugin', 'dsh-voice-input')
    );
  } catch {
    voicePluginInstalled = false;
  }

  try {
    workbuddySsoInstalled = ensureLinkedBundle(
      'dsh-workbuddy-sso',
      path.join(DSH_COLLAB_ROOT, 'dsh-plugin', 'dsh-workbuddy-sso')
    );
  } catch {
    workbuddySsoInstalled = false;
  }

  // Enforce bundle initialization order: `dsh-ui-compat` MUST appear BEFORE
  // `@linxin666/dsh-client-ui-skin-center` and `dsh-quota-panel` so `settingsScope`
  // and `timer` services are registered before `skin-center` and `quota-panel` boot!
  if (Array.isArray(pkg.dsh.profile.bundles) && pkg.dsh.profile.bundles.includes('dsh-ui-compat')) {
    const bundles = [...pkg.dsh.profile.bundles];
    const compatIdx = bundles.indexOf('dsh-ui-compat');
    const dependentTargets = ['@linxin666/dsh-client-ui-skin-center', 'dsh-quota-panel'];
    let earliestTargetIdx = -1;
    for (const depName of dependentTargets) {
      const idx = bundles.indexOf(depName);
      if (idx !== -1 && (earliestTargetIdx === -1 || idx < earliestTargetIdx)) {
        earliestTargetIdx = idx;
      }
    }
    if (earliestTargetIdx !== -1 && compatIdx > earliestTargetIdx) {
      bundles.splice(compatIdx, 1);
      const insertAt = Math.min(
        ...dependentTargets.map((depName) => bundles.indexOf(depName)).filter((idx) => idx !== -1)
      );
      bundles.splice(insertAt, 0, 'dsh-ui-compat');
      pkg.dsh.profile.bundles = bundles;
      changed = true;
    }
  }

  if (changed) {
    const pkgBak = `${pkgPath}.agy-profile.bak`;
    if (!fs.existsSync(pkgBak)) {
      try {
        writeTextAtomic(pkgBak, fs.readFileSync(pkgPath, 'utf8'));
      } catch {}
    }
    writeTextAtomic(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
  }
  return {
    repaired: changed || sanitizedPatchYml,
    sanitizedPatchYml,
    patchReload: pkg.dsh.profile.patchReload,
    uiCompatInstalled,
    modelAccordionInstalled,
    uiPluginInstalled,
    modelRouterInstalled,
    voicePluginInstalled,
    workbuddySsoInstalled,
    infiniteGenNLinked,
    bundles: pkg.dsh.profile.bundles,
    path: pkgPath,
  };
}

/**
 * Discover all Antigravity stdio MCP servers + Skill roots and write
 * `~/.dsh/antigravity-shared.patch.yml` so Native DSH becomes a full superset of Antigravity.
 */
export function syncAntigravitySupersetToDsh() {
  const repair = repairDshWebProfile();
  let v0MigrationPatches = null;
  try {
    v0MigrationPatches = applyDshV0ToV4MigrationPatches({ dshHome: DSH_HOME });
  } catch (err) {
    v0MigrationPatches = {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
  const mcpRows = [];
  const usedNames = new Set();
  const skillRoots = [];
  const hostOnly = [];

  // Strictly block external sub-agent bridges (Codex / Antigravity / external WorkBuddy CLI)
  // so DSH sub-agents ONLY ever run on DSH's own internal models (`subagent` / `subagent_fork`)!
  const EXCLUDED_MCP_PLUGINS = new Set(['dsh-collab', 'codex-collab', 'workbuddy-collab']);
  const EXCLUDED_MCP_KEYS = new Set([
    'dsh-bridge',
    'dsh-collab_dsh-bridge',
    'codex-collab-bridge',
    'codex-collab_codex-collab-bridge',
    'workbuddy-bridge',
    'workbuddy-collab_workbuddy-bridge',
  ]);
  const EXCLUDED_AGY_ONLY_SKILLS = new Set([
    'codex-collaboration',
    'subagent-orchestration',
    'plan-and-execute',
    'workbuddy-collaboration',
    'dsh-collaboration',
  ]);

  const registerMcp = (rawKey, def, originPlugin) => {
    // Skip dsh-bridge (prevent recursion) and Codex/WorkBuddy external subagent bridges (strict DSH-only subagent boundary)
    if (EXCLUDED_MCP_KEYS.has(rawKey) || EXCLUDED_MCP_PLUGINS.has(originPlugin)) {
      return;
    }
    if (!def || typeof def !== 'object') return;
    if (!def.command) {
      if (def.url || def.serverUrl) {
        hostOnly.push({ name: rawKey, pluginId: originPlugin, reason: 'Antigravity 宿主 OAuth 托管' });
      }
      return;
    }

    let serverName = sanitizeDshServerName(rawKey === 'todo' ? 'plan_todo' : rawKey);
    if (usedNames.has(serverName)) {
      serverName = sanitizeDshServerName(`${originPlugin}_${rawKey}`);
    }
    usedNames.add(serverName);

    const args = Array.isArray(def.args) ? def.args.map((x) => String(x)) : [];
    const env = def.env && typeof def.env === 'object' ? { ...def.env } : {};

    if (rawKey === 'skydive') {
      env.SKYDIVE_HARNESS_NAME = 'deepseek-harness';
    }
    if (rawKey === 'todo' || serverName === 'plan_todo') {
      env.DSH_TODO_ONLY = '1';
    }
    if (rawKey === 'playwright-chrome') {
      const idx = args.indexOf('--session-name');
      if (idx >= 0 && idx + 1 < args.length) {
        args[idx + 1] = 'DeepSeekHarness';
      }
    }

    mcpRows.push({
      id: `mcp-agy-${serverName.replace(/_/g, '-')}`,
      serverName,
      originPlugin,
      command: String(def.command),
      args,
      env,
      cwd: typeof def.cwd === 'string' ? def.cwd : '',
    });
  };

  // 1. Global Antigravity MCP servers (~/.gemini/config/mcp_config.json)
  const globalMcp = readJsonSafe(AGY_GLOBAL_MCP);
  for (const [k, v] of Object.entries(globalMcp?.mcpServers || {})) {
    registerMcp(k, v, 'global');
  }

  // 2. Plugin MCP servers & Skills (~/.gemini/config/plugins/*)
  if (fs.existsSync(AGY_PLUGINS_DIR)) {
    for (const ent of fs.readdirSync(AGY_PLUGINS_DIR, { withFileTypes: true })) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const pluginId = ent.name;
      const pDir = path.join(AGY_PLUGINS_DIR, pluginId);

      const sDir = path.join(pDir, 'skills');
      if (fs.existsSync(sDir)) {
        skillRoots.push(sDir);
      }

      const mcpCfg = readJsonSafe(path.join(pDir, 'mcp_config.json'));
      const plugCfg = readJsonSafe(path.join(pDir, 'plugin.json'));
      const servers = mcpCfg?.mcpServers || plugCfg?.mcpServers || {};
      if (Object.keys(servers).length === 0 && pluginId === 'gdocs') {
        hostOnly.push({ name: 'gdocs', pluginId: 'gdocs', reason: 'Antigravity 内置 Google OAuth 托管' });
      }
      for (const [k, v] of Object.entries(servers)) {
        registerMcp(k, v, pluginId);
      }
    }
  }

  // 3. Always mount `antigravity_bridge` (One-way Antigravity Memory + Subagent Invoker!)
  mcpRows.unshift({
    id: 'mcp-agy-memory-subagents',
    serverName: 'antigravity_bridge',
    originPlugin: 'dsh-collab',
    command: process.execPath,
    args: [AGY_FOR_DSH_MCP_PATH],
    env: {},
    cwd: '',
  });

  // 3.5 Sync utility/action/design Antigravity skill folders as junctions into `~/.dsh/skills/agy-<skillId>`
  //     while filtering out Antigravity/Codex-specific orchestration skills so they never pollute DSH prompts!
  let syncedSkillsCount = 0;
  try {
    const dshSkillsDir = path.join(DSH_HOME, 'skills');
    fs.mkdirSync(dshSkillsDir, { recursive: true });
    // Remove any stale symlinks for excluded Antigravity-only orchestration skills
    for (const blockedName of EXCLUDED_AGY_ONLY_SKILLS) {
      const staleLink = path.join(dshSkillsDir, `agy-${blockedName}`);
      try {
        const st = fs.lstatSync(staleLink);
        if (st.isSymbolicLink() || st.isDirectory()) {
          fs.rmSync(staleLink, { recursive: true, force: true });
        }
      } catch {}
    }
    for (const sRoot of skillRoots) {
      for (const sk of fs.readdirSync(sRoot, { withFileTypes: true })) {
        if (!sk.isDirectory() || sk.name.startsWith('.')) continue;
        if (EXCLUDED_AGY_ONLY_SKILLS.has(sk.name)) continue;
        const srcSkillDir = path.join(sRoot, sk.name);
        if (!fs.existsSync(path.join(srcSkillDir, 'SKILL.md'))) continue;
        const destLink = path.join(dshSkillsDir, `agy-${sk.name}`);
        try {
          if (fs.existsSync(destLink)) {
            const st = fs.lstatSync(destLink);
            if (st.isSymbolicLink()) fs.unlinkSync(destLink);
            else continue; // preserve user's own non-symlink folder
          }
          fs.symlinkSync(srcSkillDir, destLink, process.platform === 'win32' ? 'junction' : 'dir');
          syncedSkillsCount += 1;
        } catch {
          // ignore individual junction errors
        }
      }
    }
    // Also sync DSH-native companion skills bundled in dsh-collab/dsh-plugin/dsh-skills/*
    const dshNativeSkillsRoot = path.join(DSH_COLLAB_ROOT, 'dsh-plugin', 'dsh-skills');
    if (fs.existsSync(dshNativeSkillsRoot)) {
      for (const sk of fs.readdirSync(dshNativeSkillsRoot, { withFileTypes: true })) {
        if (!sk.isDirectory() || sk.name.startsWith('.')) continue;
        const srcSkillDir = path.join(dshNativeSkillsRoot, sk.name);
        if (!fs.existsSync(path.join(srcSkillDir, 'SKILL.md'))) continue;
        const destLink = path.join(dshSkillsDir, sk.name);
        try {
          if (fs.existsSync(destLink)) {
            const st = fs.lstatSync(destLink);
            if (st.isSymbolicLink()) fs.unlinkSync(destLink);
            else continue;
          }
          fs.symlinkSync(srcSkillDir, destLink, process.platform === 'win32' ? 'junction' : 'dir');
          syncedSkillsCount += 1;
        } catch {}
      }
    }
  } catch {
    // ignore if ~/.dsh/skills is read-only
  }

  // 4. Emit clean Cordis YAML patch into BOTH:
  //    - `~/.dsh/plugins/dsh-antigravity-bridge/cordis.patch.yml` (loaded automatically by `dsh web` bundle!)
  //    - `~/.dsh/antigravity-shared.patch.yml` (reference / `--profile headless --patch` usage)
  const yamlLines = [
    '# Auto-generated by Antigravity dsh-collab plugin — DO NOT PUT SECRETS HERE.',
    '# Mounts Antigravity UI Hub, one-way memory bridge, subagent bridge, and all local stdio MCP plugins',
    '# into Native DeepSeek Harness (DSH). Skills are synced to ~/.dsh/skills/agy-*.',
    '- insert:',
    `    - id: 'antigravity-bridge-ui'`,
    `      name: 'dsh-antigravity-bridge'`,
  ];

  for (const row of mcpRows) {
    yamlLines.push(`    - id: ${yamlStr(row.id)}`);
    yamlLines.push(`      name: '@deepseek-ai/dsh-mcp-client'`);
    yamlLines.push(`      config:`);
    yamlLines.push(`        transport: stdio`);
    yamlLines.push(`        serverName: ${yamlStr(row.serverName)}`);
    yamlLines.push(`        command: ${yamlStr(row.command)}`);
    yamlLines.push(`        args: ${JSON.stringify(row.args)}`);
    if (Object.keys(row.env).length > 0) {
      yamlLines.push(`        env: ${JSON.stringify(row.env)}`);
    }
    if (row.cwd) {
      yamlLines.push(`        cwd: ${yamlStr(row.cwd)}`);
    }
    yamlLines.push(`        toolCallTimeoutMs: 120000`);
    yamlLines.push(`        failOnStartupError: false`);
  }

  const patchContent = yamlLines.join('\n') + '\n';
  writeTextAtomic(DSH_SHARED_PATCH_FILE, patchContent);

  const installedBundlePatch = path.join(DSH_HOME, 'plugins', 'dsh-antigravity-bridge', 'cordis.patch.yml');
  if (fs.existsSync(path.dirname(installedBundlePatch))) {
    writeTextAtomic(installedBundlePatch, patchContent);
  }
  const nmBundlePatch = path.join(DSH_HOME, 'profiles', 'web', 'node_modules', 'dsh-antigravity-bridge', 'cordis.patch.yml');
  if (fs.existsSync(path.dirname(nmBundlePatch))) {
    try {
      writeTextAtomic(nmBundlePatch, patchContent);
    } catch {
      // junction already updated via installedBundlePatch
    }
  }

  return {
    patchFile: DSH_SHARED_PATCH_FILE,
    profileRepair: repair,
    v0MigrationPatches,
    sharedMcpServers: mcpRows.map((r) => ({ serverName: r.serverName, originPlugin: r.originPlugin })),
    skillRootCount: skillRoots.length,
    syncedSkillsCount,
    hostOnlyPlugins: hostOnly,
    syncedAt: new Date().toISOString(),
  };
}

const isDirectCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename;

if (isDirectCli) {
  const result = syncAntigravitySupersetToDsh();
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}
