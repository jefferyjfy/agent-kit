#!/usr/bin/env node
/**
 * Antigravity x Native DeepSeek Harness (DSH) Superset MCP Bridge Server
 *
 * Launches, manages, syncs, and delegates tasks to the user's REAL Native
 * DeepSeek Harness (`dsh web` on `127.0.0.1:3080`) while enforcing:
 *   1. Full Antigravity MCP + Skill superset injection (`~/.dsh/antigravity-shared.patch.yml`).
 *   2. Strictly ONE-WAY memory sharing (`Antigravity -> DSH`), 100% CoT-stripped.
 *   3. Strictly ZERO CoT ingestion back into Antigravity (`dsh_ask` / `dsh_reply`
 *      extract ONLY `assistant/message` `type === "text"` blocks and run
 *      deterministic `stripAllCotFromText`, never reading reasoning chunks or
 *      DSH local history/credential files).
 *   4. Interactive MCP App control panel (`ui://dsh-collab/panel.html`).
 */

import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  listAntigravityMemories,
  readAntigravityMemory,
  stripAllCotFromText,
} from './agy_memory_reader.mjs';
import {
  DSH_COLLAB_ROOT,
  DSH_HOME,
  DSH_SHARED_PATCH_FILE,
  repairDshWebProfile,
  resolveNativeDshLauncher,
  syncAntigravitySupersetToDsh,
} from './dsh_sync_injector.mjs';
import {
  listAuthorizedDshHandoffs,
  readAuthorizedDshHandoff,
  syncAntigravityWorkspacesAndSessionsToDsh,
} from './dsh_workspace_sync.mjs';
import {
  listAvailableSkillsCatalog,
  loadProfilesRegistry,
  resolveMatchedRules,
  saveProfilesRegistry,
} from '../dsh-plugin/dsh-model-skill-router/lib/index.js';
import { persistEphemeralLsBridgeFromEnv } from '../dsh-plugin/dsh-voice-input/lib/agy-stt.js';

persistEphemeralLsBridgeFromEnv();
// Keep `~/.agent-vault/agy_ls_ephemeral.json` fresh so it never hits the 24h TTL while this MCP server stays up.
setInterval(() => {
  try {
    persistEphemeralLsBridgeFromEnv();
  } catch {}
}, 15 * 60 * 1000).unref();

const execFileAsync = promisify(execFile);

const DSH_HOST = '127.0.0.1';
const DSH_PORT = 3080;
const DSH_BASE_URL = `http://${DSH_HOST}:${DSH_PORT}`;

const PANEL_RESOURCE_URI = 'ui://dsh-collab/panel.html';
const MCP_APP_MIME = 'text/html;profile=mcp-app';
const PANEL_HTML_PATH = path.join(DSH_COLLAB_ROOT, 'ui', 'dsh_panel.html');

const STATE_DIR = path.join(DSH_COLLAB_ROOT, '.state');
fs.mkdirSync(STATE_DIR, { recursive: true });

const RUNTIME_FILE = path.join(STATE_DIR, 'dsh_runtime.json');
const WEB_LOG_FILE = path.join(STATE_DIR, 'dsh_web.log');
const BOOT_CMD_FILE = path.join(STATE_DIR, 'boot_dsh_web.cmd');
const EXTERNAL_LAUNCHER_LOG = path.join(DSH_HOME, 'launchers', 'dsh.log');
const DSH_SETTINGS_YAML = path.join(DSH_HOME, 'settings.yaml');
const FIREWALL_HOOK_PATH = path.join(DSH_COLLAB_ROOT, 'hooks', 'dsh_cot_firewall.mjs');

const TOKEN_URL_GLOBAL_RE = /dsh web:\s+http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/g;

let clientKind = 'antigravity';
let bootInFlight = null;
let lastSyncReport = null;
let lastWorkspaceSyncReport = null;
let recentDispatches = [];

// ---------------------------------------------------------------------------
// JSON & File Utilities
// ---------------------------------------------------------------------------

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function loadRuntimeState() {
  return readJsonSafe(RUNTIME_FILE) || {};
}

function saveRuntimeState(patch) {
  const prev = loadRuntimeState();
  const next = {
    ...prev,
    ...patch,
    port: DSH_PORT,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(RUNTIME_FILE, next);
  return next;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// Safe Non-Secret Model Catalog Reader (`settings.yaml` + Live RPC)
// ---------------------------------------------------------------------------

/**
 * Safely parse ONLY provider IDs, display names, `agent-default-model`, and
 * model IDs/names from `~/.dsh/settings.yaml`.
 * Never reads any secret store, environment variable values, headers, or keys.
 */
export function parseSettingsYamlCatalogSafe() {
  const fallback = {
    source: 'settings_yaml',
    default: {
      provider: 'opencode-go',
      model: 'deepseek-v4-pro',
      reasoningEffort: 'high',
    },
    routableProviders: [],
    groups: [],
  };

  if (!fs.existsSync(DSH_SETTINGS_YAML)) return fallback;

  let raw = '';
  try {
    raw = fs.readFileSync(DSH_SETTINGS_YAML, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return fallback;
  }

  const lines = raw.split(/\r?\n/);
  const providersMap = new Map();
  let topSection = '';
  let inProviders = false;
  let currentProv = null;
  let inModels = false;
  let currentModel = null;
  let inReasoningEfforts = false;

  const stripYamlScalar = (val) => {
    const t = String(val ?? '').trim();
    if (!t) return '';
    if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
      return t.slice(1, -1);
    }
    return t;
  };

  for (const rawLine of lines) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.match(/^(\s*)/)?.[1]?.length ?? 0;
    const trimmed = rawLine.trim();

    if (indent === 0) {
      const mTop = trimmed.match(/^([A-Za-z0-9_.-]+):\s*(.*)$/);
      if (mTop) {
        topSection = mTop[1];
        inProviders = false;
        currentProv = null;
        inModels = false;
        currentModel = null;
        inReasoningEfforts = false;
      }
      continue;
    }

    if (topSection === 'agent-default-model' && indent === 2) {
      const mKv = trimmed.match(/^(provider|model|reasoningEffort):\s*(.+)$/);
      if (mKv) {
        const val = stripYamlScalar(mKv[2]);
        if (val) fallback.default[mKv[1]] = val;
      }
      continue;
    }

    if (topSection === 'llm-pi-ai') {
      if (indent === 2) {
        inProviders = trimmed === 'providers:';
        currentProv = null;
        inModels = false;
        currentModel = null;
        inReasoningEfforts = false;
        continue;
      }

      if (!inProviders) continue;

      if (indent === 4) {
        const mProv = trimmed.match(/^([A-Za-z0-9_.-]+):\s*(\{\})?$/);
        if (mProv) {
          const provId = mProv[1];
          currentProv = {
            id: provId,
            name: provId,
            models: [],
          };
          providersMap.set(provId, currentProv);
          inModels = false;
          currentModel = null;
          inReasoningEfforts = false;
        }
        continue;
      }

      if (!currentProv) continue;

      if (indent === 6) {
        inReasoningEfforts = false;
        currentModel = null;
        if (trimmed === 'models:') {
          inModels = true;
          continue;
        }
        inModels = false;
        const mDisp = trimmed.match(/^displayName:\s*(.+)$/);
        if (mDisp) {
          const dName = stripYamlScalar(mDisp[1]);
          if (dName) currentProv.name = dName;
        }
        continue;
      }

      if (inModels && indent === 8) {
        inReasoningEfforts = false;
        const mItem = trimmed.match(/^-\s*id:\s*(.+)$/);
        if (mItem) {
          const mId = stripYamlScalar(mItem[1]);
          if (mId) {
            currentModel = { id: mId, name: mId, efforts: [] };
            currentProv.models.push(currentModel);
          }
        }
        continue;
      }

      if (inModels && currentModel && indent === 10) {
        if (trimmed === 'reasoningEfforts:') {
          inReasoningEfforts = true;
          continue;
        }
        inReasoningEfforts = false;
        const mName = trimmed.match(/^name:\s*(.+)$/);
        if (mName) {
          const label = stripYamlScalar(mName[1]);
          if (label) currentModel.name = label;
        }
        continue;
      }

      if (inModels && currentModel && inReasoningEfforts && indent === 12) {
        const mEff = trimmed.match(/^([A-Za-z0-9_.-]+):/);
        if (mEff && mEff[1] !== 'off') {
          currentModel.efforts.push(mEff[1]);
        }
      }
    }
  }

  const groups = [...providersMap.values()].map((g) => ({
    id: g.id,
    name: g.name || g.id,
    models: g.models.map((m) => ({
      id: m.id,
      name: m.name || m.id,
      ...(m.efforts.length > 0
        ? { reasoning: { efforts: m.efforts.map((id) => ({ id, name: id })) } }
        : {}),
    })),
  }));

  return {
    source: 'settings_yaml',
    default: fallback.default,
    routableProviders: groups.map((g) => g.id),
    groups,
    failures: [],
  };
}

// ---------------------------------------------------------------------------
// Launch Token Discovery & Persistent Cookie Exchange
// ---------------------------------------------------------------------------

function extractLatestTokenFromLog(logFile, targetPort = DSH_PORT) {
  try {
    if (!fs.existsSync(logFile)) return null;
    const raw = fs.readFileSync(logFile, 'utf8');
    let latestToken = null;
    let match;
    TOKEN_URL_GLOBAL_RE.lastIndex = 0;
    while ((match = TOKEN_URL_GLOBAL_RE.exec(raw)) !== null) {
      const port = Number(match[1]);
      const tok = match[2];
      if (port === targetPort && tok) {
        latestToken = tok;
      }
    }
    return latestToken;
  } catch {
    return null;
  }
}

function collectCandidateTokens() {
  const candidates = [];
  const pushUnique = (tok) => {
    if (typeof tok === 'string' && tok.trim() && !candidates.includes(tok.trim())) {
      candidates.push(tok.trim());
    }
  };
  pushUnique(extractLatestTokenFromLog(WEB_LOG_FILE, DSH_PORT));
  pushUnique(loadRuntimeState().token);
  pushUnique(extractLatestTokenFromLog(EXTERNAL_LAUNCHER_LOG, DSH_PORT));
  return candidates;
}

async function exchangeTokenForCookie(token, port = DSH_PORT) {
  if (!token) return null;
  const url = `http://${DSH_HOST}:${port}/?token=${encodeURIComponent(token)}`;
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });

    const rawCookies =
      typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [res.headers.get('set-cookie')].filter(Boolean);

    for (const c of rawCookies) {
      const m = String(c || '').match(/(dsh-auth-[A-Za-z0-9_-]+=[^;\r\n]+)/);
      if (m && m[1]) {
        return m[1].trim();
      }
    }
    return null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Native DSH Backend RPC Client (`POST /api/<ns>/<method>`)
// ---------------------------------------------------------------------------

function unwrapDshEnvelope(json) {
  if (!json || typeof json !== 'object') {
    return { ok: false, error: { code: 'invalid-json', message: 'Empty RPC response' } };
  }
  // Standard DSH 0.1.2-rc.1 envelope: { type: 'server-response', rpcId, result: { ok: true, value } }
  const inner = json.result ?? json.payload ?? json;
  if (inner && typeof inner === 'object') {
    if (inner.ok === false) {
      return {
        ok: false,
        error: inner.error || { code: 'rpc-error', message: JSON.stringify(inner) },
      };
    }
    if (inner.ok === true && 'value' in inner) {
      return { ok: true, value: inner.value };
    }
    if ('value' in inner && inner.error === undefined) {
      return { ok: true, value: inner.value };
    }
  }
  return { ok: true, value: inner };
}

async function rawPostDshRpc(endpoint, argsObj, authCookie, timeoutMs = 15000) {
  const url = `${DSH_BASE_URL}/api/${endpoint}`;
  const headers = {
    'Content-Type': 'application/json',
    Origin: DSH_BASE_URL,
  };
  if (authCookie) {
    headers.Cookie = authCookie;
  }
  const body = JSON.stringify({
    type: 'client-request',
    rpcId: crypto.randomUUID(),
    method: endpoint,
    payload: {
      args: argsObj ?? {},
    },
  });

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (res.status === 401 || res.status === 403) {
    return { httpStatus: res.status, authRejected: true, ok: false };
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    return {
      httpStatus: res.status,
      ok: false,
      error: { code: `http-${res.status}`, message: txt.slice(0, 400) || `HTTP ${res.status}` },
    };
  }

  const json = await res.json();
  return { httpStatus: res.status, ...unwrapDshEnvelope(json) };
}

async function refreshDshAuthCookie() {
  for (const tok of collectCandidateTokens()) {
    const cookie = await exchangeTokenForCookie(tok, DSH_PORT);
    if (cookie) {
      saveRuntimeState({ token: tok, authCookie: cookie });
      return { token: tok, authCookie: cookie };
    }
  }
  return null;
}

async function callDshRpc(endpoint, argsObj = {}, { timeoutMs = 15000 } = {}) {
  let state = loadRuntimeState();
  let cookie = state.authCookie || '';

  if (!cookie) {
    const refreshed = await refreshDshAuthCookie();
    if (refreshed) cookie = refreshed.authCookie;
  }

  let res = await rawPostDshRpc(endpoint, argsObj, cookie, timeoutMs);
  if (res.authRejected) {
    const refreshed = await refreshDshAuthCookie();
    if (refreshed && refreshed.authCookie !== cookie) {
      res = await rawPostDshRpc(endpoint, argsObj, refreshed.authCookie, timeoutMs);
    }
  }
  return res;
}

async function fetchDshModelCatalogRpc(timeoutMs = 3500) {
  let rpc = await callDshRpc('models/catalog', {}, { timeoutMs });
  if (!rpc.ok && rpc.httpStatus === 404) {
    rpc = await callDshRpc('session/modelCatalog', {}, { timeoutMs });
  }
  return rpc;
}

async function probeDshHealth() {
  try {
    const rpc = await fetchDshModelCatalogRpc(3500);
    if (rpc.ok && rpc.value) {
      const st = loadRuntimeState();
      return {
        running: true,
        authenticated: true,
        port: DSH_PORT,
        url: `${DSH_BASE_URL}/`,
        pid: st.pid || null,
        token: st.token || extractLatestTokenFromLog(WEB_LOG_FILE) || extractLatestTokenFromLog(EXTERNAL_LAUNCHER_LOG) || null,
        startedAt: st.startedAt || null,
        liveCatalog: rpc.value,
      };
    }
    if (rpc.authRejected) {
      return {
        running: true,
        authenticated: false,
        port: DSH_PORT,
        url: `${DSH_BASE_URL}/`,
        pid: loadRuntimeState().pid || null,
        token: null,
        error: '端口 3080 已在运行，但当前未获取到对应的启动鉴权 Token（可传 restart=true 由桥接器托管重启）。',
      };
    }
  } catch {
    // Port 3080 not listening
  }
  return {
    running: false,
    authenticated: false,
    port: DSH_PORT,
    url: `${DSH_BASE_URL}/`,
    pid: null,
    token: null,
  };
}

// ---------------------------------------------------------------------------
// Native `dsh web` Lifecycle Management & Hidden WMI Launch
// ---------------------------------------------------------------------------

async function stopExistingDshOnPort3080() {
  const st = loadRuntimeState();
  const psScript = `
    $ErrorActionPreference = 'SilentlyContinue'
    $killed = @()
    $conns = Get-NetTCPConnection -LocalPort ${DSH_PORT} -State Listen
    foreach ($c in $conns) {
      if ($c.OwningProcess -gt 4) {
        $p = Get-Process -Id $c.OwningProcess
        if ($p -and ($p.ProcessName -match 'node')) {
          Stop-Process -Id $p.Id -Force
          $killed += $p.Id
        }
      }
    }
    ${st.pid ? `if (${Number(st.pid)} -gt 4) { $p2 = Get-Process -Id ${Number(st.pid)}; if ($p2 -and $p2.ProcessName -match 'node') { Stop-Process -Id $p2.Id -Force; $killed += $p2.Id } }` : ''}
    Write-Output ($killed -join ',')
  `;
  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', psScript],
      { encoding: 'utf8', timeout: 8000, windowsHide: true }
    );
  } catch {
    // ignore if nothing listening
  }

  for (let i = 0; i < 10; i++) {
    const probe = await probeDshHealth();
    if (!probe.running) break;
    await sleep(300);
  }
}

async function spawnHiddenDshWebProcess(launcher) {
  try {
    fs.writeFileSync(WEB_LOG_FILE, '', 'utf8');
  } catch {
    // ignore if locked
  }

  const cmdQuote = (s) => `"${String(s).replace(/"/g, '""')}"`;
  // Note: `dsh web` forbids `--patch` on the CLI; all shared MCPs, Skills, and UI Hub
  // are loaded automatically via the `dsh-antigravity-bridge` profile bundle!
  const allArgs = [
    ...launcher.prefixArgs,
    'web',
    '--port',
    String(DSH_PORT),
    '--no-open',
  ];
  const isCmdScript = /\.cmd$/i.test(launcher.command);
  const invokeLine = isCmdScript
    ? `call ${cmdQuote(launcher.command)} ${allArgs.map(cmdQuote).join(' ')} > ${cmdQuote(WEB_LOG_FILE)} 2>&1`
    : `${cmdQuote(launcher.command)} ${allArgs.map(cmdQuote).join(' ')} > ${cmdQuote(WEB_LOG_FILE)} 2>&1`;
  const cmdLineBody = [
    '@echo off',
    'chcp 65001 >nul',
    invokeLine,
  ].join('\r\n');
  fs.writeFileSync(BOOT_CMD_FILE, cmdLineBody + '\r\n', 'utf8');

  // Prefer WMI Win32_Process.Create with ShowWindow=0 so dsh web escapes any
  // parent MCP stdio Job Object and shows zero console window flash.
  const escapedCmdFile = BOOT_CMD_FILE.replace(/'/g, "''");
  const escapedHome = os.homedir().replace(/'/g, "''");
  const wmiPs = `
    $startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()
    $startup.ShowWindow = [uint16]0
    $cmd = 'cmd.exe /d /s /c "' + '${escapedCmdFile}' + '"'
    $res = ([wmiclass]'Win32_Process').Create($cmd, '${escapedHome}', $startup)
    if ($res.ReturnValue -eq 0 -and $res.ProcessId) {
      Write-Output ("PID=" + $res.ProcessId)
    } else {
      Write-Error ("WMI ReturnValue=" + $res.ReturnValue)
      exit 1
    }
  `;

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', wmiPs],
      { encoding: 'utf8', timeout: 10000, windowsHide: true }
    );
    const m = String(stdout || '').match(/PID=(\d+)/);
    if (m) {
      return { pid: Number(m[1]), spawnMode: 'wmi_hidden' };
    }
  } catch {
    // Fallback to detached Node spawn
  }

  const outFd = fs.openSync(WEB_LOG_FILE, 'a');
  try {
    const child = spawn(launcher.command, allArgs, {
      cwd: os.homedir(),
      detached: true,
      windowsHide: true,
      stdio: ['ignore', outFd, outFd],
    });
    child.unref();
    return { pid: child.pid || null, spawnMode: 'detached_spawn' };
  } finally {
    try {
      fs.closeSync(outFd);
    } catch {
      // ignore
    }
  }
}

function findJeffreyChromeExe() {
  const candidates = [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(
      process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)',
      'Google',
      'Chrome',
      'Application',
      'chrome.exe'
    ),
    path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
      'Google',
      'Chrome',
      'Application',
      'chrome.exe'
    ),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

/**
 * Open Native DSH in Jeffrey's running default Google Chrome profile.
 * Strictly respects `jeffrey-chrome-only`: NEVER passes `--user-data-dir`.
 */
function openDshInJeffreyChrome({ token, appMode = false } = {}) {
  const chromeExe = findJeffreyChromeExe();
  const targetUrl = token
    ? `${DSH_BASE_URL}/?token=${encodeURIComponent(token)}`
    : `${DSH_BASE_URL}/`;

  if (!chromeExe) {
    return {
      opened: false,
      url: targetUrl,
      reason: '未在默认路径检测到 Google Chrome 可执行文件，请在已有 Chrome 中访问 ' + targetUrl,
    };
  }

  const chromeArgs = appMode ? [`--app=${targetUrl}`] : [targetUrl];
  const child = spawn(chromeExe, chromeArgs, {
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();

  return {
    opened: true,
    appMode: Boolean(appMode),
    chromeExe,
    url: `${DSH_BASE_URL}/`,
  };
}

async function runLatestSyncInjector() {
  try {
    const injectorPath = path.join(DSH_COLLAB_ROOT, 'server', 'dsh_sync_injector.mjs');
    const st = fs.statSync(injectorPath);
    const mod = await import(`${pathToFileURL(injectorPath).href}?v=${Math.trunc(st.mtimeMs)}`);
    if (typeof mod.syncAntigravitySupersetToDsh === 'function') {
      return mod.syncAntigravitySupersetToDsh();
    }
  } catch {
    // fallback to static import
  }
  return syncAntigravitySupersetToDsh();
}

async function ensureDshWebRunning({ restart = false, openWindow = false, appMode = false } = {}) {
  // Always keep the Antigravity superset patch + patchReload repair up to date
  lastSyncReport = await runLatestSyncInjector();

  if (!restart) {
    const health = await probeDshHealth();
    if (health.running && health.authenticated) {
      lastWorkspaceSyncReport = await syncAntigravityWorkspacesAndSessionsToDsh({
        callDshRpc,
        dshRunning: true,
      }).catch((e) => ({ ok: false, error: e?.message || String(e) }));
      let windowInfo = null;
      if (openWindow) {
        windowInfo = openDshInJeffreyChrome({ token: health.token, appMode });
      }
      return {
        reused: true,
        ...health,
        syncReport: lastSyncReport,
        workspaceSyncReport: lastWorkspaceSyncReport,
        windowInfo,
      };
    }
    if (health.running && !health.authenticated) {
      await stopExistingDshOnPort3080();
    }
  } else {
    await stopExistingDshOnPort3080();
  }

  // Pre-seed cold workspaces & CoT-stripped `.jsonl.zstd` sessions while DSH is stopped
  lastWorkspaceSyncReport = await syncAntigravityWorkspacesAndSessionsToDsh({
    callDshRpc: null,
    dshRunning: false,
  }).catch((e) => ({ ok: false, error: e?.message || String(e) }));

  if (!bootInFlight) {
    bootInFlight = (async () => {
      const launcher = resolveNativeDshLauncher();
      if (!launcher) {
        throw new Error('未找到本地 @deepseek-ai/dsh 启动器（pnpm 缓存与 pnpm CLI 均不存在）。');
      }

      // Refresh the vault LS bridge (address + CSRF) right before `dsh web` boots, since the detached process lacks our env.
      try {
        persistEphemeralLsBridgeFromEnv();
      } catch {}
      const spawned = await spawnHiddenDshWebProcess(launcher);
      const deadline = Date.now() + 65000;
      let token = null;
      let authCookie = null;

      while (Date.now() < deadline) {
        await sleep(450);
        token = extractLatestTokenFromLog(WEB_LOG_FILE, DSH_PORT);
        if (token) {
          authCookie = await exchangeTokenForCookie(token, DSH_PORT);
          if (authCookie) {
            saveRuntimeState({
              pid: spawned.pid,
              port: DSH_PORT,
              token,
              authCookie,
              startedAt: new Date().toISOString(),
              logFile: WEB_LOG_FILE,
              launcherMode: launcher.mode,
              dshVersion: launcher.version,
              spawnMode: spawned.spawnMode,
            });
            const verify = await probeDshHealth();
            if (verify.running && verify.authenticated) {
              return verify;
            }
          }
        }

        // Fast-fail if log contains an unhandled crash stack
        try {
          if (fs.existsSync(WEB_LOG_FILE)) {
            const logTail = fs.readFileSync(WEB_LOG_FILE, 'utf8').slice(-2000);
            if (/\bError:\s+dsh:/i.test(logTail) || /EADDRINUSE/i.test(logTail)) {
              throw new Error(`dsh web 启动异常: ${logTail.trim().slice(-400)}`);
            }
          }
        } catch (err) {
          if (String(err?.message || '').startsWith('dsh web 启动异常:')) throw err;
        }
      }

      let diag = '';
      try {
        if (fs.existsSync(WEB_LOG_FILE)) {
          diag = fs.readFileSync(WEB_LOG_FILE, 'utf8').trim().slice(-500);
        }
      } catch {
        // ignore
      }
      throw new Error(`等待原生 dsh web (127.0.0.1:3080) 就绪超时 (35s)。日志尾部: ${diag || '(空)'}`);
    })().finally(() => {
      bootInFlight = null;
    });
  }

  const booted = await bootInFlight;
  // Warm live DSH workspace registry + session projection cache right after boot
  lastWorkspaceSyncReport = await syncAntigravityWorkspacesAndSessionsToDsh({
    callDshRpc,
    dshRunning: true,
  }).catch((e) => lastWorkspaceSyncReport || { ok: false, error: e?.message || String(e) });

  let windowInfo = null;
  if (openWindow) {
    windowInfo = openDshInJeffreyChrome({ token: booted.token, appMode });
  }

  return {
    reused: false,
    ...booted,
    syncReport: lastSyncReport,
    workspaceSyncReport: lastWorkspaceSyncReport,
    windowInfo,
  };
}

// ---------------------------------------------------------------------------
// Merged Catalog & Live Snapshot Builder (for Tools + MCP App UI)
// ---------------------------------------------------------------------------

async function getMergedModelCatalog(existingLiveCatalog = null) {
  const yamlCatalog = parseSettingsYamlCatalogSafe();
  let liveCatalog = existingLiveCatalog;

  if (!liveCatalog) {
    const probe = await probeDshHealth();
    if (probe.running && probe.authenticated && probe.liveCatalog) {
      liveCatalog = probe.liveCatalog;
    }
  }

  if (!liveCatalog || !Array.isArray(liveCatalog.groups)) {
    const totalModels = yamlCatalog.groups.reduce((acc, g) => acc + (g.models?.length || 0), 0);
    return {
      ...yamlCatalog,
      totalProviders: yamlCatalog.groups.length,
      totalModels,
    };
  }

  // Merge live catalog (authoritative routable models, including dynamic providers like workbuddy-cn)
  // with any extra configured groups from settings.yaml.
  const mergedGroups = [];
  const seenProv = new Set();

  for (const g of liveCatalog.groups) {
    seenProv.add(g.id);
    mergedGroups.push({
      id: g.id,
      name: g.name || g.id,
      routable: Array.isArray(liveCatalog.routableProviders)
        ? liveCatalog.routableProviders.includes(g.id)
        : true,
      models: Array.isArray(g.models) ? g.models : [],
    });
  }

  for (const yg of yamlCatalog.groups) {
    if (seenProv.has(yg.id)) continue;
    mergedGroups.push({
      id: yg.id,
      name: yg.name || yg.id,
      routable: Array.isArray(liveCatalog.routableProviders)
        ? liveCatalog.routableProviders.includes(yg.id)
        : false,
      models: yg.models || [],
    });
  }

  const totalModels = mergedGroups.reduce((acc, g) => acc + (g.models?.length || 0), 0);
  return {
    source: 'live_dsh_rpc',
    default: liveCatalog.default || yamlCatalog.default,
    routableProviders: liveCatalog.routableProviders || mergedGroups.map((g) => g.id),
    groups: mergedGroups,
    failures: Array.isArray(liveCatalog.failures) ? liveCatalog.failures : [],
    totalProviders: mergedGroups.length,
    totalModels,
  };
}

async function buildPanelSnapshot() {
  if (!lastSyncReport) {
    try {
      if (fs.existsSync(DSH_SHARED_PATCH_FILE)) {
        lastSyncReport = await runLatestSyncInjector();
      } else {
        repairDshWebProfile();
      }
    } catch {
      // ignore
    }
  }

  const health = await probeDshHealth();
  const catalog = await getMergedModelCatalog(health.liveCatalog || null);
  const memories = listAntigravityMemories({ limit: 8, includeSubagents: false });
  const launcher = resolveNativeDshLauncher();
  const firewallActive = fs.existsSync(FIREWALL_HOOK_PATH);

  const sharedMcps = lastSyncReport?.sharedMcpServers || [];
  const skillRootCount = lastSyncReport?.skillRootCount ?? 13;

  return {
    generatedAt: new Date().toISOString(),
    dsh: {
      running: health.running,
      authenticated: health.authenticated,
      port: DSH_PORT,
      url: `${DSH_BASE_URL}/`,
      pid: health.pid || null,
      startedAt: health.startedAt || null,
      version: launcher?.version || loadRuntimeState().dshVersion || '0.3.0-rc.3',
      launcherMode: launcher?.mode || 'direct_cached_bin',
      error: health.error || '',
    },
    superset: {
      patchFile: DSH_SHARED_PATCH_FILE,
      patchExists: fs.existsSync(DSH_SHARED_PATCH_FILE),
      sharedMcpCount: sharedMcps.length || 8,
      sharedMcpServers: sharedMcps,
      skillRootCount,
      hostOnlyPlugins: lastSyncReport?.hostOnlyPlugins || [],
      syncedAt: lastSyncReport?.syncedAt || null,
    },
    memoryBridge: {
      direction: 'Antigravity -> DSH (单向只读)',
      cotStripped: true,
      availableCount: memories.length,
      latestConversation: memories[0] || null,
      recentMemories: memories.slice(0, 5),
    },
    firewall: {
      active: firewallActive,
      mode: 'PreToolUse 确定性双向思维链硬隔离',
      cotStripping: '100% 仅提取 assistant/message text 块',
    },
    catalog,
    recentDispatches: recentDispatches.slice(0, 6),
  };
}

// ---------------------------------------------------------------------------
// Sub-Agent Delegation (`dsh_ask` & `dsh_reply`) + 100% Deterministic CoT Strip
// ---------------------------------------------------------------------------

function buildOneWayMemoryPrefix(conversationId) {
  const mem = readAntigravityMemory(conversationId || 'latest', {
    maxTurns: 12,
    includeArtifacts: true,
  });
  if (!mem.found) return { injected: false, prefix: '', conversationId: '' };

  const lines = [
    `[来自 Antigravity 的单向共享记忆上下文 · 会话 "${mem.title}" (${mem.conversationId}) · CoT 已 100% 剥离]`,
  ];

  let budget = 5500;
  for (const t of mem.turns.slice(-10)) {
    const roleLabel = t.role === 'user' ? 'User' : 'Antigravity';
    const snippet = stripAllCotFromText(t.text).slice(0, 900);
    if (!snippet) continue;
    const entry = `- [${roleLabel}]: ${snippet}`;
    if (budget - entry.length < 0) break;
    lines.push(entry);
    budget -= entry.length;
  }

  if (Array.isArray(mem.artifacts) && mem.artifacts.length > 0 && budget > 600) {
    lines.push('关联产物摘要:');
    for (const art of mem.artifacts.slice(0, 3)) {
      const preview = stripAllCotFromText(art.content).slice(0, 800);
      if (!preview) continue;
      const entry = `  * [${art.name}]: ${preview}`;
      if (budget - entry.length < 0) break;
      lines.push(entry);
      budget -= entry.length;
    }
  }

  lines.push('[/来自 Antigravity 的单向共享记忆上下文]', '');
  return {
    injected: lines.length > 3,
    prefix: lines.length > 3 ? lines.join('\n') : '',
    conversationId: mem.conversationId,
    title: mem.title,
  };
}

/**
 * Determine the exact latest sequence cursor of a DSH session without reading
 * any local session file. Uses DSH's `session/page` cursor bound response.
 */
async function getSessionLatestSeq(sessionId) {
  const probe = await callDshRpc(
    'session/page',
    {
      request: {
        address: { kind: 'session', sessionId },
        throughSeq: 999999999,
        maxMessages: 1,
      },
    },
    { timeoutMs: 8000 }
  );

  if (!probe.ok) {
    const msg = String(probe.error?.message || '');
    const m = msg.match(/(?:past cursor|exceeds)\s+(-?\d+)/i);
    if (m) return Number(m[1]);
    return -1;
  }

  const records = Array.isArray(probe.value?.records) ? probe.value.records : [];
  let maxSeq = -1;
  for (const rec of records) {
    const seq = rec?.event?.seq;
    if (typeof seq === 'number' && seq > maxSeq) maxSeq = seq;
  }
  return maxSeq;
}

/**
 * Deterministically extract ONLY clean visible text from `assistant/message`
 * events belonging to the current turn (`seq > baselineSeq`).
 *
 * STRICT INVARIANT:
 * - Never inspects `record.type === 'chunks'` (`chunkrow/reasoning-chunks`, etc.).
 * - Never inspects `assistant/chunk`, `block.type === 'reasoning'`, `'thinking'`,
 *   `'thought'`, `message.think`, or `message.reasoning_content`.
 * - Runs `stripAllCotFromText(...)` over every `block.type === 'text'`.
 */
function extractCleanAssistantTurnText(records, baselineSeq) {
  if (!Array.isArray(records)) {
    return { sawUserMessage: false, turnEnd: null, cleanText: '', stepCount: 0 };
  }

  let sawUserMessage = false;
  let turnEnd = null;
  const stepTexts = [];
  let finalNonToolText = '';

  for (const rec of records) {
    // Discard all packed chunk rows (`chunkrow/reasoning-chunks`, etc.) immediately
    if (!rec || rec.type !== 'event' || !rec.event) continue;
    const ev = rec.event;
    if (typeof ev.seq !== 'number' || ev.seq <= baselineSeq) continue;

    if (
      ev.type === 'user/message' ||
      ev.type === 'turn/start' ||
      (ev.type === 'agent/inbox/spliced' && Array.isArray(ev.data?.inserted) && ev.data.inserted.length > 0)
    ) {
      sawUserMessage = true;
      continue;
    }

    if (ev.type === 'turn/end') {
      turnEnd = ev.data || { reason: { kind: 'completed' } };
      continue;
    }

    if (ev.type === 'assistant/message') {
      const content = ev.data?.message?.content;
      if (!Array.isArray(content)) continue;

      const textParts = [];
      let hasToolCall = false;

      for (const block of content) {
        if (!block || typeof block !== 'object') continue;
        if (block.type === 'tool-call') {
          hasToolCall = true;
          continue;
        }
        // STRICT ALLOWLIST: ONLY `block.type === 'text'`!
        if (block.type === 'text' && typeof block.text === 'string') {
          const stripped = stripAllCotFromText(block.text);
          if (stripped) textParts.push(stripped);
        }
      }

      if (textParts.length > 0) {
        const joinedStep = textParts.join('\n\n').trim();
        if (joinedStep) {
          stepTexts.push(joinedStep);
          if (!hasToolCall) {
            finalNonToolText = joinedStep;
          }
        }
      }
    }
  }

  const cleanText = stripAllCotFromText(finalNonToolText || stepTexts.join('\n\n'));
  return {
    sawUserMessage,
    turnEnd,
    cleanText,
    stepCount: stepTexts.length,
  };
}

async function executeDshSubagentTurn({
  mode = 'ask',
  sessionId: existingSessionId = '',
  prompt = '',
  cwd = '',
  provider = '',
  model = '',
  reasoningEffort = '',
  shareCurrentMemory = true,
  conversationId = '',
  timeoutSeconds = 240,
} = {}) {
  const cleanUserPrompt = stripAllCotFromText(String(prompt || '').trim());
  if (!cleanUserPrompt) {
    throw new Error('prompt 不能为空');
  }

  const startedMs = Date.now();
  await ensureDshWebRunning({ openWindow: false });

  let sessionId = String(existingSessionId || '').trim();
  let selectedModelInfo = null;

  if (mode === 'ask') {
    const rawCwd =
      typeof cwd === 'string' && cwd.trim() && fs.existsSync(cwd.trim())
        ? path.resolve(cwd.trim())
        : fs.existsSync(path.join(DSH_HOME, 'antigravity-memories'))
          ? path.join(DSH_HOME, 'antigravity-memories')
          : process.cwd();

    let createReq = { cwd: rawCwd };
    const wsRes = await callDshRpc('workspace/create', { request: { path: rawCwd } }).catch(() => ({ ok: false }));
    const liveWsId = wsRes.value?.workspace?.workspaceId || wsRes.value?.workspace?.id || '';
    if (wsRes.ok && liveWsId) {
      createReq = { workspaceId: liveWsId };
    }

    const created = await callDshRpc('session/create', {
      request: createReq,
    });
    if (!created.ok) {
      throw new Error(`创建原生 DSH 会话失败: ${created.error?.message || JSON.stringify(created.error)}`);
    }
    sessionId = String(created.value?.sessionId || created.value?.id || '').trim();
    if (!sessionId) {
      throw new Error(`DSH session/create 未返回有效的 sessionId: ${JSON.stringify(created.value)}`);
    }

    // Best-effort title so the user can easily spot it in Native DSH sidebar
    const shortTitle = `[Antigravity 协同] ${cleanUserPrompt.replace(/\s+/g, ' ').slice(0, 38)}`;
    await callDshRpc('session/rename', {
      request: { sessionId, title: shortTitle },
    }).catch(() => {});
  } else if (!sessionId) {
    throw new Error('dsh_reply 需要提供有效的 session_id');
  }

  let targetProvider = String(provider || '').trim();
  let targetModel = String(model || '').trim();

  // If caller did not specify a model and the saved default provider is not currently routable,
  // automatically pick a live routable provider/model (e.g. workbuddy-cn or deepseek-official).
  if ((!targetProvider || !targetModel) && mode === 'ask') {
    const catRes = await fetchDshModelCatalogRpc(5000).catch(() => ({ ok: false }));
    if (catRes.ok && catRes.value) {
      const routable = Array.isArray(catRes.value.routableProviders) ? catRes.value.routableProviders : [];
      const defProv = catRes.value.default?.provider || '';
      if (routable.length > 0 && (!defProv || !routable.includes(defProv))) {
        const groups = Array.isArray(catRes.value.groups) ? catRes.value.groups : [];
        const preferredGroup =
          groups.find((g) => g.id === 'deepseek-official' && routable.includes(g.id) && g.models?.length) ||
          groups.find((g) => g.id === 'workbuddy-cn' && routable.includes(g.id) && g.models?.length) ||
          groups.find((g) => routable.includes(g.id) && g.models?.length);
        if (preferredGroup) {
          targetProvider = preferredGroup.id;
          const prefModel =
            preferredGroup.models.find((m) => /deepseek-v4(\.1)?-flash/i.test(m.id)) ||
            preferredGroup.models.find((m) => /deepseek-v4-pro/i.test(m.id)) ||
            preferredGroup.models[0];
          targetModel = prefModel.id;
        }
      }
    }
  }

  if (targetProvider && targetModel) {
    const selReq = {
      sessionId,
      provider: targetProvider,
      model: targetModel,
      ...(reasoningEffort ? { reasoningEffort: String(reasoningEffort).trim() } : {}),
    };
    const selRes = await callDshRpc('session/selectModel', { request: selReq });
    if (!selRes.ok) {
      throw new Error(
        `切换原生 DSH 模型 (${targetProvider}/${targetModel}) 失败: ${selRes.error?.message || JSON.stringify(selRes.error)}`
      );
    }
    selectedModelInfo = selRes.value?.selected || selReq;
  }

  let memoryMeta = { injected: false, prefix: '', conversationId: '' };
  if (mode === 'ask' && shareCurrentMemory !== false) {
    memoryMeta = buildOneWayMemoryPrefix(conversationId);
  }

  const fullPrompt = memoryMeta.injected
    ? `${memoryMeta.prefix}[当前委托任务]\n${cleanUserPrompt}`
    : cleanUserPrompt;

  let baselineSeq = await getSessionLatestSeq(sessionId);
  if (baselineSeq < 0 && mode === 'reply') {
    const preList = await callDshRpc('session/list', { _request: {} }, { timeoutMs: 8000 }).catch(() => ({ ok: false }));
    const preRow = (Array.isArray(preList?.value?.items) ? preList.value.items : []).find(
      (it) => it && it.sessionId === sessionId
    );
    if (typeof preRow?.projections?.asOfSeq === 'number') {
      baselineSeq = preRow.projections.asOfSeq;
    }
    if (baselineSeq < 0) {
      throw new Error(`无法确定现有 DSH 会话 (${sessionId}) 的历史游标基线，已中止续聊以防读取旧轮次内容。`);
    }
  }
  const requestId = crypto.randomUUID();

  const promptRes = await callDshRpc('session/prompt', {
    request: {
      sessionId,
      requestId,
      mode: 'queue',
      content: [{ type: 'text', text: fullPrompt }],
    },
  });

  if (!promptRes.ok) {
    throw new Error(`向原生 DSH 发送任务失败: ${promptRes.error?.message || JSON.stringify(promptRes.error)}`);
  }

  const maxWaitMs = Math.max(15, Math.min(600, Number(timeoutSeconds) || 240)) * 1000;
  const deadline = Date.now() + maxWaitMs;
  let idleAfterAssistantPolls = 0;
  let lastExtracted = { sawUserMessage: false, turnEnd: null, cleanText: '', stepCount: 0 };

  while (Date.now() < deadline) {
    await sleep(800);

    const [listRes, latestSeq] = await Promise.all([
      callDshRpc('session/list', { _request: {} }, { timeoutMs: 8000 }).catch(() => ({ ok: false })),
      getSessionLatestSeq(sessionId).catch(() => baselineSeq),
    ]);

    const items = Array.isArray(listRes?.value?.items) ? listRes.value.items : [];
    const summaryRow = items.find((it) => it && it.sessionId === sessionId);
    const isRunning = summaryRow ? Boolean(summaryRow.running) : null;
    const effectiveSeq =
      typeof summaryRow?.projections?.asOfSeq === 'number'
        ? Math.max(latestSeq, summaryRow.projections.asOfSeq)
        : latestSeq;

    if (effectiveSeq > baselineSeq) {
      const pageRes = await callDshRpc(
        'session/page',
        {
          request: {
            address: { kind: 'session', sessionId },
            throughSeq: effectiveSeq,
            maxMessages: 30,
          },
        },
        { timeoutMs: 10000 }
      );

      if (pageRes.ok && pageRes.value) {
        lastExtracted = extractCleanAssistantTurnText(pageRes.value.records, baselineSeq);

        if (lastExtracted.sawUserMessage && lastExtracted.turnEnd && isRunning !== true) {
          break;
        }

        if (lastExtracted.sawUserMessage && lastExtracted.stepCount > 0 && isRunning === false) {
          idleAfterAssistantPolls += 1;
          if (idleAfterAssistantPolls >= 2) break;
        } else {
          idleAfterAssistantPolls = 0;
        }
      }
    }
  }

  const latencyMs = Date.now() - startedMs;
  const endReason = lastExtracted.turnEnd?.reason;
  const turnError =
    endReason?.kind === 'error'
      ? String(endReason.error?.message || '原生 DSH 模型调用返回错误')
      : !lastExtracted.turnEnd && !lastExtracted.cleanText
        ? `等待原生 DSH 任务完成超时 (${Math.round(maxWaitMs / 1000)}s)，可前往 ${DSH_BASE_URL}/ 查看实时进度。`
        : '';

  const resultRecord = {
    ok: !turnError || Boolean(lastExtracted.cleanText),
    sessionId,
    dshUrl: `${DSH_BASE_URL}/`,
    provider: selectedModelInfo?.provider || provider || '',
    model: selectedModelInfo?.model || model || '',
    reasoningEffort: selectedModelInfo?.reasoningEffort || reasoningEffort || '',
    cotStripped: true,
    memoryShared: Boolean(memoryMeta.injected),
    sharedConversationId: memoryMeta.conversationId || '',
    latencyMs,
    promptPreview: cleanUserPrompt.slice(0, 120),
    text: lastExtracted.cleanText,
    error: turnError,
    completedAt: new Date().toISOString(),
  };

  recentDispatches = [
    {
      sessionId: resultRecord.sessionId,
      provider: resultRecord.provider || 'default',
      model: resultRecord.model || 'default',
      promptPreview: resultRecord.promptPreview,
      textPreview: resultRecord.text.slice(0, 240),
      cotStripped: true,
      memoryShared: resultRecord.memoryShared,
      latencyMs: resultRecord.latencyMs,
      ok: resultRecord.ok,
      error: resultRecord.error,
      completedAt: resultRecord.completedAt,
    },
    ...recentDispatches.filter((x) => x.sessionId !== resultRecord.sessionId),
  ].slice(0, 8);

  return resultRecord;
}

// ---------------------------------------------------------------------------
// MCP Resources & Tools Definition
// ---------------------------------------------------------------------------

const PANEL_RESOURCE = {
  uri: PANEL_RESOURCE_URI,
  name: 'deepseek-harness-console',
  title: 'DeepSeek Harness',
  description:
    'Left-sidebar global entry & interactive console for Native DeepSeek Harness (127.0.0.1:3080), shared Antigravity MCPs/Skills, Antigravity bilingual voice recognition bridge, one-way memory, and DSH-internal-only sub-agents.',
  mimeType: MCP_APP_MIME,
  _meta: { ui: { prefersBorder: false } },
};

const APP_ONLY_META = { ui: { visibility: ['app'] } };

const TOOLS = [
  {
    name: 'open_deepseek_harness',
    title: 'DeepSeek Harness',
    description:
      'Open the Native DeepSeek Harness entry console (also mounted in the left sidebar next to Models & Usage). Automatically ensures `dsh web` is live on 127.0.0.1:3080 with synced Antigravity MCP tools, Skills, bilingual voice engine bridge, and one-way CoT-stripped memory. All arguments are optional.',
    inputSchema: {
      type: 'object',
      properties: {
        open_window: {
          type: 'boolean',
          description: 'Also jump directly to Native DSH (127.0.0.1:3080) in Jeffrey desktop Google Chrome (default false on sidebar open).',
        },
        restart: {
          type: 'boolean',
          description: 'Force restart `dsh web` to reload profile bundles (default false).',
        },
      },
    },
    _meta: {
      ui: { resourceUri: PANEL_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'DeepSeek Harness' },
          { type: 'aux_pane', title: 'DeepSeek Harness', hideFloatingComposer: true },
        ],
      },
    },
  },
  {
    name: 'dsh_launch',
    title: '启动并打开原生 DeepSeek Harness',
    description:
      'Sync all Antigravity stdio MCP servers, 13+ Skill roots, and the one-way CoT-stripped memory bridge into Native DeepSeek Harness (~/.dsh/antigravity-shared.patch.yml), start or reuse `dsh web` on 127.0.0.1:3080, open it in Jeffrey desktop Google Chrome, and render the interactive DSH control panel.',
    inputSchema: {
      type: 'object',
      properties: {
        open_window: {
          type: 'boolean',
          description: 'Open Native DSH (127.0.0.1:3080) in Jeffrey desktop Google Chrome (default true).',
        },
        app_mode: {
          type: 'boolean',
          description: 'Open as a standalone Chrome --app window instead of a browser tab (default false).',
        },
        restart: {
          type: 'boolean',
          description: 'Restart `dsh web` on port 3080 so newly synced MCP/Skill patches reload cleanly (default false).',
        },
      },
    },
    _meta: {
      ui: { resourceUri: PANEL_RESOURCE_URI },
    },
  },
  {
    name: 'dsh_status',
    title: '查看原生 DeepSeek Harness 状态与防火墙',
    description:
      'Check live Native DeepSeek Harness (`127.0.0.1:3080`) health, shared Antigravity MCP plugins & Skill roots, one-way Antigravity memory count, and bidirectional CoT firewall status.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'dsh_models',
    title: '列出原生 DeepSeek Harness 可用模型目录',
    description:
      'List all providers and models configured in the user Native DeepSeek Harness (`opencode-go`, `b-ai`, `workbuddy-cn`, `gpt-api`, `siliconflow-top10`, `qiniu`, `zcode-cn`, etc.) with zero secret access.',
    inputSchema: {
      type: 'object',
      properties: {
        provider: {
          type: 'string',
          description: 'Optional provider ID filter (e.g. "opencode-go", "b-ai", "siliconflow-top10").',
        },
      },
    },
  },
  {
    name: 'dsh_ask',
    title: '委派子任务到原生 DeepSeek Harness 执行 (100% 剥离 CoT)',
    description:
      'Create a real session inside Native DeepSeek Harness (`127.0.0.1:3080`), optionally inject clean one-way context from the current Antigravity conversation, run the task on DSH full agent engine, and return ONLY the 100% CoT-stripped final answer + `sessionId`.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Task instructions to execute in Native DSH (never include raw thinking traces).',
        },
        cwd: {
          type: 'string',
          description: 'Optional working directory for the DSH agent session (defaults to current workspace).',
        },
        provider: {
          type: 'string',
          description: 'Optional DSH provider ID override (e.g. "opencode-go", "b-ai", "siliconflow-top10", "qiniu", "zcode-cn").',
        },
        model: {
          type: 'string',
          description: 'Optional DSH model ID override (e.g. "deepseek-v4-pro", "deepseek-v4-flash", "glm-5.3", "kimi-k3").',
        },
        reasoning_effort: {
          type: 'string',
          description: 'Optional reasoning effort ("low", "medium", "high", "max").',
        },
        share_current_memory: {
          type: 'boolean',
          description: 'Prepend clean CoT-stripped one-way context from the latest/specified Antigravity conversation (default true).',
        },
        conversation_id: {
          type: 'string',
          description: 'Optional Antigravity conversation ID for one-way memory sharing (defaults to "latest").',
        },
        timeout_seconds: {
          type: 'number',
          description: 'Maximum seconds to wait for DSH turn completion (default 240).',
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'dsh_reply',
    title: '继续原生 DeepSeek Harness 已有会话 (100% 剥离 CoT)',
    description:
      'Send a follow-up prompt to an existing Native DeepSeek Harness `session_id` and return ONLY the 100% CoT-stripped final answer.',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: {
          type: 'string',
          description: 'Existing DSH `sessionId` returned by `dsh_ask`.',
        },
        prompt: {
          type: 'string',
          description: 'Follow-up instruction for the DSH session.',
        },
        provider: {
          type: 'string',
          description: 'Optional provider override.',
        },
        model: {
          type: 'string',
          description: 'Optional model override.',
        },
        reasoning_effort: {
          type: 'string',
          description: 'Optional reasoning effort override.',
        },
        timeout_seconds: {
          type: 'number',
          description: 'Maximum seconds to wait for completion (default 240).',
        },
      },
      required: ['session_id', 'prompt'],
    },
  },
  {
    name: 'dsh_sync',
    title: '同步 Antigravity 全量工作区、历史会话与插件至原生 DSH',
    description:
      'Sync all Antigravity workspaces, CoT-stripped main conversation histories (into DSH left-sidebar 工作区), stdio MCP plugins, and Skill directories into Native DeepSeek Harness.',
    inputSchema: {
      type: 'object',
      properties: {
        max_conversations: {
          type: 'number',
          description: 'Maximum recent Antigravity main conversations to mirror into DSH workspaces (default 25).',
        },
      },
    },
  },
  {
    name: 'dsh_list_authorized_results',
    title: '列出经用户显式授权的 DSH 回传结果 (100% 零 CoT)',
    description:
      'List clean final results/deliverables that the user explicitly authorized inside DeepSeek Harness to share back with Antigravity. Raw DSH working memory and CoT remain strictly isolated.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Max authorized handoff items to list (default 15).' },
      },
    },
  },
  {
    name: 'dsh_read_authorized_result',
    title: '读取经用户显式授权的 DSH 回传结果详情 (100% 零 CoT)',
    description:
      'Read a specific (or "latest") user-authorized result exported from DeepSeek Harness (`dsh-collab/.state/authorized_handoffs.json`), guaranteed 100% CoT-stripped.',
    inputSchema: {
      type: 'object',
      properties: {
        handoff_id: {
          type: 'string',
          description: 'Authorized handoff ID (or "latest").',
        },
      },
    },
  },
  {
    name: 'dsh_model_profiles',
    title: '管理 DSH 模型专属插件 & Skill 绑定库',
    description:
      'Manage DeepSeek Harness per-model forced plugin (e.g. dsh-infinite-gen-n for DeepSeek V4/V4.1-Flash 1214) and SKILL.md bindings (`~/.dsh/model-skill-profiles.json`). Changes hot-reload inside DSH immediately.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'upsert', 'delete', 'test'],
          description: 'Operation to perform (default: "list").',
        },
        rule_id: { type: 'string', description: 'Rule ID for upsert/delete.' },
        name: { type: 'string', description: 'Human-friendly rule title.' },
        provider_pattern: { type: 'string', description: 'Provider wildcard pattern (default "*").' },
        model_pattern: {
          type: 'string',
          description: 'Model wildcard pattern (e.g. "deepseek-v4-flash*,*1214*" or "kimi-k3*").',
        },
        force_infinite_gen_n: {
          type: 'boolean',
          description: 'Forcibly route matching models through dsh-infinite-gen-n.',
        },
        bound_skills: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of SKILL.md IDs to bind exclusively to matching models.',
        },
        max_tokens_floor: { type: 'number', description: 'Minimum maxTokens floor (e.g. 32768 for 1214 Flash).' },
        reasoning_effort: {
          type: 'string',
          enum: ['auto', 'off', 'low', 'medium', 'high', 'max'],
          description: 'Optional forced reasoning effort.',
        },
        custom_system_prompt: { type: 'string', description: 'Optional model-specific custom system prompt.' },
        enabled: { type: 'boolean', description: 'Whether the rule is active (default true).' },
      },
    },
  },
  {
    name: 'dsh_ui_action',
    title: 'DSH Panel Interactive Action (app-only)',
    description: 'App-only interactive handler for ui://dsh-collab/panel.html buttons and task dispatcher.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['snapshot', 'launch_tab', 'launch_app', 'restart', 'sync', 'ask', 'reply', 'open_window'],
        },
        prompt: { type: 'string' },
        session_id: { type: 'string' },
        provider: { type: 'string' },
        model: { type: 'string' },
        reasoning_effort: { type: 'string' },
        share_current_memory: { type: 'boolean' },
        cwd: { type: 'string' },
      },
      required: ['action'],
    },
    _meta: APP_ONLY_META,
  },
];

function isAppOnlyTool(tool) {
  const vis = tool?._meta?.ui?.visibility;
  return Array.isArray(vis) && vis.length > 0 && !vis.includes('model');
}

function listToolsForClient() {
  return clientKind === 'codex' ? TOOLS.filter((t) => !isAppOnlyTool(t)) : TOOLS;
}

function toolResult(text, structuredContent = null, isError = false) {
  const out = {
    content: [{ type: 'text', text }],
    isError: Boolean(isError),
  };
  if (structuredContent && typeof structuredContent === 'object') {
    out.structuredContent = structuredContent;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Tool Execution Handlers
// ---------------------------------------------------------------------------

async function handleToolCall(name, args = {}) {
  try {
    if (name === 'open_deepseek_harness') {
      const openWin = args.open_window === true;
      const restart = args.restart === true;
      const launched = await ensureDshWebRunning({
        restart,
        openWindow: openWin,
        appMode: false,
      });
      const snap = await buildPanelSnapshot();
      const didOpenWin = Boolean(launched.windowInfo?.opened);
      const winNote = openWin
        ? didOpenWin
          ? ' · 已跳转 Chrome'
          : ` · Chrome 跳转未触发 (${launched.windowInfo?.reason || '可在面板内点击一键跳转'})`
        : '';
      const summary = [
        `DeepSeek Harness 进入界面已就绪 (${DSH_BASE_URL}/ · ${launched.reused ? '在线复用' : '已自动拉起'}${winNote})。`,
        `- 共享工具链: ${snap.superset.sharedMcpCount} 个 MCP 服务 + ${snap.superset.skillRootCount} 个 Skill 目录（严格隔离 Codex/Antigravity 子代理）`,
        `- 单向记忆桥: Antigravity -> DSH (${snap.memoryBridge.availableCount} 条主会话可读 · CoT 已 100% 物理剥离)`,
      ].join('\n');
      return toolResult(summary, {
        ...snap,
        openedFromEntrypoint: true,
        lastAction: {
          type: 'open_deepseek_harness',
          ok: true,
          reused: launched.reused,
          openedWindow: Boolean(launched.windowInfo?.opened),
        },
      });
    }

    if (name === 'dsh_launch') {
      const openWin = args.open_window !== false;
      const appMode = args.app_mode === true;
      const restart = args.restart === true;
      const launched = await ensureDshWebRunning({
        restart,
        openWindow: openWin,
        appMode,
      });
      const snap = await buildPanelSnapshot();
      const modeLabel = launched.reused ? '已复用在线实例' : '已全新拉起';
      const winLabel = openWin
        ? launched.windowInfo?.opened
          ? appMode
            ? '并在 Jeffrey Chrome 独立 App 窗口打开'
            : '并在 Jeffrey Chrome 标签页打开'
          : `（${launched.windowInfo?.reason || '请手动打开浏览器'}）`
        : '（后台静默就绪）';

      const summary = [
        `原生 DeepSeek Harness (${DSH_BASE_URL}/) ${modeLabel}${winLabel}。`,
        `- 超集注入: ${snap.superset.sharedMcpCount} 个共享 MCP 服务 + ${snap.superset.skillRootCount} 个 Antigravity Skill 目录`,
        `- 单向记忆桥: Antigravity -> DSH (${snap.memoryBridge.availableCount} 条干净主会话可读 · CoT 已剥离)`,
        `- 双向 CoT 防火墙: ${snap.firewall.active ? 'ON (物理硬隔离)' : '未就绪'}`,
      ].join('\n');

      return toolResult(summary, {
        ...snap,
        lastAction: {
          type: 'dsh_launch',
          ok: true,
          reused: launched.reused,
          openedWindow: Boolean(launched.windowInfo?.opened),
          appMode,
        },
      });
    }

    if (name === 'dsh_status') {
      const snap = await buildPanelSnapshot();
      const lines = [
        `# Native DeepSeek Harness 状态`,
        `- 运行状态: ${snap.dsh.running ? `运行中 (${snap.dsh.url} · PID ${snap.dsh.pid || 'external'})` : '未启动 (调用 dsh_launch 一键拉起)'}`,
        `- 鉴权状态: ${snap.dsh.authenticated ? '已建立持久签名 Cookie 鉴权' : '待启动鉴权'}`,
        `- 超集补丁: ${snap.superset.patchFile} (${snap.superset.sharedMcpCount} MCP + ${snap.superset.skillRootCount} Skill 目录)`,
        `- 单向记忆共享: ${snap.memoryBridge.direction} · 当前可读 ${snap.memoryBridge.availableCount} 条主会话`,
        `- CoT 物理防火墙: ${snap.firewall.active ? 'ON' : 'OFF'} (${snap.firewall.cotStripping})`,
        `- 可用模型池: ${snap.catalog.totalProviders} 个厂商路由 / ${snap.catalog.totalModels} 款模型 (默认: ${snap.catalog.default.provider}/${snap.catalog.default.model})`,
      ];
      return toolResult(lines.join('\n'), snap);
    }

    if (name === 'dsh_models') {
      const catalog = await getMergedModelCatalog();
      const filterProv = typeof args.provider === 'string' ? args.provider.trim().toLowerCase() : '';
      const groups = filterProv
        ? catalog.groups.filter(
            (g) => g.id.toLowerCase().includes(filterProv) || g.name.toLowerCase().includes(filterProv)
          )
        : catalog.groups;

      const lines = [
        `原生 DSH 模型目录（数据源: ${catalog.source === 'live_dsh_rpc' ? '实时 DSH RPC' : 'settings.yaml 安全只读'} · 默认: ${catalog.default.provider}/${catalog.default.model}${catalog.default.reasoningEffort ? ` [${catalog.default.reasoningEffort}]` : ''}）：`,
      ];
      for (const g of groups) {
        const preview = g.models
          .slice(0, 10)
          .map((m) => m.id)
          .join(', ');
        const more = g.models.length > 10 ? ` … 共 ${g.models.length} 款` : ` (${g.models.length} 款)`;
        lines.push(`- **${g.name}** (\`${g.id}\`)${more}: ${preview || '(动态加载 — 启动 dsh web 后可见)'}`);
      }
      return toolResult(lines.join('\n'), {
        default: catalog.default,
        source: catalog.source,
        totalProviders: groups.length,
        groups,
      });
    }

    if (name === 'dsh_sync') {
      lastSyncReport = await runLatestSyncInjector();
      const health = await probeDshHealth();
      lastWorkspaceSyncReport = await syncAntigravityWorkspacesAndSessionsToDsh({
        callDshRpc: health.running && health.authenticated ? callDshRpc : null,
        dshRunning: Boolean(health.running && health.authenticated),
        maxConversations: Number(args.max_conversations) || 25,
      });
      const snap = await buildPanelSnapshot();
      const mcpNames = lastSyncReport.sharedMcpServers.map((s) => s.serverName).join(', ');
      const wsTitles = (lastWorkspaceSyncReport.discoveredWorkspaces || []).map((w) => w.title).join(', ');
      const text = [
        `已成功同步 Antigravity 超集（工作区 + 会话记忆 + 插件 + Skills）至原生 DeepSeek Harness：`,
        `- 左侧工作区同步 (${lastWorkspaceSyncReport.discoveredWorkspaces?.length || 0} 个 · 模式=${lastWorkspaceSyncReport.mode}): ${wsTitles}`,
        `- 历史主会话镜像: ${lastWorkspaceSyncReport.mirroredSessionCount || 0} 条（已挂载至对应工作区 · 100% 物理剥离 CoT）`,
        `- 补丁文件: ${lastSyncReport.patchFile} (patchReload="${lastSyncReport.profileRepair.patchReload}")`,
        `- 共享 MCP (${lastSyncReport.sharedMcpServers.length}): ${mcpNames}`,
        `- 共享 Skill 根目录数: ${lastSyncReport.skillRootCount}`,
      ].join('\n');
      return toolResult(text, {
        ...snap,
        workspaceSync: lastWorkspaceSyncReport,
        lastAction: { type: 'dsh_sync', ok: true, syncReport: lastSyncReport, workspaceSyncReport: lastWorkspaceSyncReport },
      });
    }

    if (name === 'dsh_list_authorized_results') {
      const items = listAuthorizedDshHandoffs({ limit: args.limit ?? 15 });
      if (items.length === 0) {
        return toolResult(
          '当前尚无经用户授权回传的 DSH 结果。（DSH 内部记忆与思维链默认对 Antigravity 严格隔离；用户可在 DSH 内说“把结论授权回传给 Antigravity”或在设置 → Antigravity 共享中心点击授权回传。）',
          { items: [], cotStripped: true }
        );
      }
      const lines = [`共有 ${items.length} 条经用户显式授权的 DSH 回传结果（100% 剥离 CoT）：`];
      for (const it of items) {
        lines.push(`- [${it.id}] **${it.title}** · ${it.createdAt}${it.workspacePath ? ` · 工作区: ${it.workspacePath}` : ''}`);
      }
      return toolResult(lines.join('\n'), { items, cotStripped: true });
    }

    if (name === 'dsh_read_authorized_result') {
      const found = readAuthorizedDshHandoff(args.handoff_id || 'latest');
      if (!found.found) {
        return toolResult(found.error, found, true);
      }
      const h = found.handoff;
      const lines = [
        `# [用户已授权 DSH 回传结果] ${h.title} (${h.id})`,
        `> 时间: ${h.createdAt} · 来源: ${h.sourceLabel} · CoT 思维链已 100% 物理剥离`,
        h.workspacePath ? `> 关联工作区: \`${h.workspacePath}\`` : '',
        '',
        '## 核心结论摘要',
        h.summary || '(无)',
      ];
      if (h.deliverables) {
        lines.push('', '## 交付详情', h.deliverables);
      }
      if (Array.isArray(h.files) && h.files.length > 0) {
        lines.push('', '## 关联产物文件', ...h.files.map((f) => `- \`${f}\``));
      }
      return toolResult(lines.filter((x) => x !== null).join('\n'), found);
    }

    if (name === 'dsh_model_profiles') {
      const act = String(args.action || 'list').toLowerCase();
      if (act === 'list') {
        const reg = loadProfilesRegistry();
        const skills = listAvailableSkillsCatalog();
        const lines = [
          `# DSH 模型专属插件 & Skill 绑定库 (${reg.rules.length} 条规则 · 可绑定 Skills ${skills.length} 个)`,
        ];
        for (const r of reg.rules) {
          lines.push(
            `- **${r.name}** (\`${r.id}\`) · ${r.enabled !== false ? '启用' : '暂停'} · 模型: \`${r.providerPattern || '*'}/${r.modelPattern}\`${r.forceInfiniteGenN ? ' · **强制走无限N代**' : ''}${r.maxTokensFloor ? ` · maxTokens≥${r.maxTokensFloor}` : ''}${r.boundSkills?.length ? ` · Skills: [${r.boundSkills.join(', ')}]` : ''}`
          );
        }
        return toolResult(lines.join('\n'), { registry: reg, availableSkillsCount: skills.length });
      }
      if (act === 'test') {
        const prov = String(args.provider_pattern || '*').trim();
        const mod = String(args.model_pattern || '').trim();
        const matched = resolveMatchedRules(prov, mod);
        return toolResult(
          `测试模型 \`${prov}/${mod}\` -> 命中 ${matched.length} 条规则 · 强制走无限N代: ${matched.some((r) => r.forceInfiniteGenN)} · Skills: [${[...new Set(matched.flatMap((r) => r.boundSkills || []))].join(', ')}]`,
          { provider: prov, model: mod, matched }
        );
      }
      if (act === 'delete') {
        const reg = loadProfilesRegistry();
        reg.rules = reg.rules.filter((r) => r.id !== args.rule_id);
        const saved = saveProfilesRegistry(reg);
        return toolResult(`已删除规则 ${args.rule_id}（DSH 内即时热生效）。`, saved);
      }
      if (act === 'upsert') {
        const reg = loadProfilesRegistry();
        const pat = String(args.model_pattern || '').trim();
        if (!pat) return toolResult('model_pattern 不能为空', null, true);
        const id = String(args.rule_id || `rule-${Date.now().toString(36)}`).trim();
        const nextRule = {
          id,
          name: String(args.name || `${pat} 专属规则`).trim(),
          enabled: args.enabled !== false,
          priority: 30,
          providerPattern: String(args.provider_pattern || '*').trim() || '*',
          modelPattern: pat,
          forceInfiniteGenN: Boolean(args.force_infinite_gen_n),
          boundSkills: Array.isArray(args.bound_skills) ? args.bound_skills.map(String) : [],
          maxTokensFloor: Math.max(0, Number(args.max_tokens_floor) || 0),
          reasoningEffort: args.reasoning_effort || 'auto',
          customSystemPrompt: String(args.custom_system_prompt || ''),
          description: '',
        };
        const idx = reg.rules.findIndex((r) => r.id === id);
        if (idx >= 0) reg.rules[idx] = nextRule;
        else reg.rules.push(nextRule);
        const saved = saveProfilesRegistry(reg);
        return toolResult(`已保存模型专属规则《${nextRule.name}》（DSH 内即时热生效）。`, saved);
      }
      return toolResult(`未知 action: ${act}`, null, true);
    }

    if (name === 'dsh_ask') {
      const res = await executeDshSubagentTurn({
        mode: 'ask',
        prompt: args.prompt,
        cwd: args.cwd,
        provider: args.provider,
        model: args.model,
        reasoningEffort: args.reasoning_effort,
        shareCurrentMemory: args.share_current_memory !== false,
        conversationId: args.conversation_id,
        timeoutSeconds: args.timeout_seconds,
      });
      const header = `[Native DSH Sub-Agent · session=${res.sessionId}${res.provider ? ` · ${res.provider}/${res.model}` : ''} · CoT已100%物理剥离 · ${res.latencyMs}ms]`;
      const body = res.text || (res.error ? `（未生成正文：${res.error}）` : '（任务已执行完毕，无文本输出）');
      const footer = `\n\n> 原生 DSH 完整推理轨迹与工具过程保留在: ${res.dshUrl} (会话 ID: \`${res.sessionId}\`)`;
      return toolResult(`${header}\n\n${body}${footer}`, res, !res.ok);
    }

    if (name === 'dsh_reply') {
      const res = await executeDshSubagentTurn({
        mode: 'reply',
        sessionId: args.session_id,
        prompt: args.prompt,
        provider: args.provider,
        model: args.model,
        reasoningEffort: args.reasoning_effort,
        timeoutSeconds: args.timeout_seconds,
      });
      const header = `[Native DSH Sub-Agent 续接 · session=${res.sessionId} · CoT已100%物理剥离 · ${res.latencyMs}ms]`;
      const body = res.text || (res.error ? `（未生成正文：${res.error}）` : '（任务已执行完毕，无文本输出）');
      return toolResult(`${header}\n\n${body}`, res, !res.ok);
    }

    if (name === 'dsh_ui_action') {
      const act = String(args.action || 'snapshot');

      if (act === 'snapshot') {
        const snap = await buildPanelSnapshot();
        return toolResult('状态已刷新', { ...snap, lastAction: { type: 'snapshot', ok: true } });
      }

      if (act === 'launch_tab' || act === 'launch_app' || act === 'open_window') {
        const appMode = act === 'launch_app';
        const launched = await ensureDshWebRunning({
          restart: false,
          openWindow: true,
          appMode,
        });
        const snap = await buildPanelSnapshot();
        return toolResult(
          appMode ? '已在 Chrome 独立窗口打开原生 DSH' : '已在 Jeffrey Chrome 打开原生 DSH',
          {
            ...snap,
            lastAction: {
              type: act,
              ok: true,
              reused: launched.reused,
              windowInfo: launched.windowInfo,
            },
          }
        );
      }

      if (act === 'restart') {
        await ensureDshWebRunning({ restart: true, openWindow: false });
        const snap = await buildPanelSnapshot();
        return toolResult('原生 DSH 已重启并加载最新超集补丁', {
          ...snap,
          lastAction: { type: 'restart', ok: true },
        });
      }

      if (act === 'sync') {
        lastSyncReport = await runLatestSyncInjector();
        const snap = await buildPanelSnapshot();
        return toolResult('共享 MCP、Skills 与单向记忆桥已重新同步', {
          ...snap,
          lastAction: { type: 'sync', ok: true, syncReport: lastSyncReport },
        });
      }

      if (act === 'ask' || act === 'reply') {
        const taskRes = await executeDshSubagentTurn({
          mode: act,
          sessionId: args.session_id || '',
          prompt: args.prompt || '',
          cwd: args.cwd || '',
          provider: args.provider || '',
          model: args.model || '',
          reasoningEffort: args.reasoning_effort || '',
          shareCurrentMemory: args.share_current_memory !== false,
        });
        const snap = await buildPanelSnapshot();
        return toolResult(
          taskRes.ok ? '原生 DSH 任务执行完成（CoT 已剥离）' : `DSH 执行异常: ${taskRes.error}`,
          {
            ...snap,
            lastTaskResult: taskRes,
            lastAction: { type: act, ok: taskRes.ok, sessionId: taskRes.sessionId },
          },
          !taskRes.ok
        );
      }

      return toolResult(`未知 UI 动作: ${act}`, null, true);
    }

    return toolResult(`未知工具: ${name}`, null, true);
  } catch (err) {
    const snap = await buildPanelSnapshot().catch(() => null);
    return toolResult(
      `${name} 执行失败: ${err?.message || String(err)}`,
      snap ? { ...snap, lastAction: { type: name, ok: false, error: err?.message || String(err) } } : null,
      true
    );
  }
}

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 Stdio Server Loop
// ---------------------------------------------------------------------------

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleRequest(req) {
  if (!req || typeof req !== 'object') return;
  const { id, method, params } = req;
  if (id === undefined || id === null) return;

  try {
    if (method === 'initialize') {
      const cName = String(params?.clientInfo?.name || '').toLowerCase();
      if (cName.includes('codex') || process.env.CODEX_HOME || process.env.CODEX_THREAD_ID) {
        clientKind = 'codex';
      } else {
        clientKind = 'antigravity';
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2025-03-26',
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: 'dsh-collab-bridge',
            version: '1.0.0',
          },
        },
      });
      return;
    }

    if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'resources/list') {
      send({ jsonrpc: '2.0', id, result: { resources: [PANEL_RESOURCE] } });
      return;
    }

    if (method === 'resources/templates/list') {
      send({ jsonrpc: '2.0', id, result: { resourceTemplates: [] } });
      return;
    }

    if (method === 'resources/read') {
      const uri = String(params?.uri || '');
      if (uri !== PANEL_RESOURCE_URI) {
        send({
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        });
        return;
      }
      let html = '';
      try {
        html = fs.readFileSync(PANEL_HTML_PATH, 'utf8').replace(/^\uFEFF/, '');
      } catch (err) {
        send({
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: `Failed to read ${PANEL_HTML_PATH}: ${err.message}` },
        });
        return;
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: PANEL_RESOURCE_URI,
              mimeType: MCP_APP_MIME,
              text: html,
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        },
      });
      return;
    }

    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: listToolsForClient() } });
      return;
    }

    if (method === 'tools/call') {
      const result = await handleToolCall(params?.name, params?.arguments || {});
      send({ jsonrpc: '2.0', id, result });
      return;
    }

    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  } catch (err) {
    send({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err?.message || 'Internal error' },
    });
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

let requestQueue = Promise.resolve();

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    process.stderr.write(`[dsh-collab-bridge] JSON parse error: ${err.message}\n`);
    return;
  }
  requestQueue = requestQueue
    .then(() => handleRequest(parsed))
    .catch((err) => {
      process.stderr.write(`[dsh-collab-bridge] Request error: ${err.message}\n`);
    });
});

rl.on('close', () => {
  requestQueue.finally(() => {
    process.exitCode = 0;
    setTimeout(() => process.exit(0), 2000).unref();
  });
});
