import crypto from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * On-demand isolated headless Antigravity speech standby + live IDE LS port recovery.
 *
 * Standby = our OWN child `language_server.exe --standalone` (separate `--app_data_dir`, fresh random CSRF
 * token passed ONLY through the child's env, never argv / stdout / disk). It never touches or shares the
 * running IDE's LanguageServer, its data dir, or its host bridge.
 *
 * IMPORTANT (empirically verified on Antigravity 2.41.3 / LS 1.11.0): a standalone LS on a data dir that has
 * never been signed in blocks ALL RPCs and prints an interactive Google OAuth prompt (`standalone_auth.go`).
 * We NEVER bypass that: `ensureStandbyLsRunning()` fails fast with `code: 'standby_auth_required'` and kills the
 * child. A user may complete the one-time sign-in via `beginStandbySignIn()` (returns the consent URL).
 */

const LS_RPC_PREFIX = '/exa.language_server_pb.LanguageServerService/';
const DEFAULT_IDLE_MS = 5 * 60 * 1000;
const BOOT_PORT_TIMEOUT_MS = 15000;
const AUTH_MARKER_GRACE_MS = 1500;
const READY_PROBE_TIMEOUT_MS = 2500;
const AUTH_REQUIRED_NEGATIVE_CACHE_MS = 60 * 1000;
const PORT_LINE_RE = /listening on random port at (\d+) for HTTP(?!S)/g;
const IDE_RUNNING_CACHE_MS = 3000;

let standby = null; // { child, pid, lsAddress, csrfToken, startedAt, idleMs, idleTimer, idleDeadline, authPending }
let bootInFlight = null;
let signInInFlight = null;
let exitHooked = false;
let authRequiredUntil = 0;
let ideRunningCache = { at: 0, value: false };

function standbyAppDataDirName() {
  const v = String(process.env.ANTIGRAVITY_STANDBY_APP_DATA_DIR || '').trim();
  return /^[A-Za-z0-9._-]{1,64}$/.test(v) ? v : 'antigravity-voice-standby';
}

function makeError(code, message) {
  const e = new Error(message || code);
  e.code = code;
  return e;
}

/** Resolve the Antigravity `language_server` binary, or `null` if not installed. */
export function findAntigravityLsBinary() {
  const candidates = [];
  const envBin = String(process.env.ANTIGRAVITY_LS_BIN || '').trim();
  if (envBin) candidates.push(envBin);
  if (process.platform === 'win32') {
    const roots = [
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Antigravity'),
    ].filter(Boolean);
    for (const r of roots) candidates.push(path.join(r, 'resources', 'bin', 'language_server.exe'));
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Antigravity.app/Contents/Resources/bin/language_server',
      path.join(os.homedir(), 'Applications', 'Antigravity.app', 'Contents', 'Resources', 'bin', 'language_server')
    );
  } else {
    candidates.push(
      '/usr/share/antigravity/resources/bin/language_server',
      '/opt/Antigravity/resources/bin/language_server',
      '/opt/antigravity/resources/bin/language_server'
    );
  }
  for (const c of candidates) {
    try {
      if (fs.statSync(c).isFile()) return c;
    } catch {}
  }
  return null;
}

function ideLogPath() {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(base, 'Antigravity', 'logs', 'language_server.log');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Antigravity', 'logs', 'language_server.log');
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'Antigravity', 'logs', 'language_server.log');
}

function lastPortInText(text) {
  let port = 0;
  PORT_LINE_RE.lastIndex = 0;
  for (const m of text.matchAll(PORT_LINE_RE)) port = Number(m[1]);
  return port >= 1 && port <= 65535 ? port : 0;
}

function readLogRange(fd, start, len) {
  const buf = Buffer.alloc(len);
  const n = fs.readSync(fd, buf, 0, len, start);
  return buf.toString('utf8', 0, n);
}

/**
 * Newest IDE `language_server` HTTP port or `null`. Synchronous, ~1ms. Never reads any secret.
 * Source 1: `%APPDATA%/Antigravity/logs/language_server.log` ("listening on random port at N for HTTP"),
 *           scanning the last 8 KB; a head-only (possibly stale) hit is used only if source 2 finds nothing.
 * Source 2: newest `~/.gemini/antigravity/daemon/hub_<port>.json` (FILE NAME + mtime only, content never read).
 * Callers must still verify liveness with their CSRF token (HTTP 401/403 == alive, ECONNREFUSED == dead).
 */
export function discoverLiveIdeLsPort() {
  let logPort = 0;
  let logFromHead = false;
  try {
    const fd = fs.openSync(ideLogPath(), 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const tailStart = Math.max(0, size - 8 * 1024);
      logPort = lastPortInText(readLogRange(fd, tailStart, size - tailStart));
      if (!logPort && tailStart > 0) {
        // The log is very noisy: boot-time port lines usually sit near the head (maybe stale after an IDE LS restart).
        logPort = lastPortInText(readLogRange(fd, 0, 64 * 1024));
        logFromHead = !!logPort;
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {}
  if (logPort && !logFromHead) return logPort;

  let hubPort = 0;
  try {
    const dir = path.join(os.homedir(), '.gemini', 'antigravity', 'daemon');
    let newest = 0;
    for (const name of fs.readdirSync(dir)) {
      const m = /^hub_(\d{1,5})\.json$/.exec(name);
      if (!m) continue;
      const mt = fs.statSync(path.join(dir, name)).mtimeMs;
      if (mt > newest) {
        newest = mt;
        hubPort = Number(m[1]);
      }
    }
  } catch {}
  return hubPort || logPort || null;
}

/** `127.0.0.1:<port>` of the live IDE LS (see {@link discoverLiveIdeLsPort}) or `null`. */
export function discoverLiveIdeLsAddress() {
  const p = discoverLiveIdeLsPort();
  return p ? `127.0.0.1:${p}` : null;
}

function imageRunning(image) {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('tasklist.exe', ['/FI', `IMAGENAME eq ${image}`, '/FO', 'CSV', '/NH'], {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 4000,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const pids = [];
      for (const line of out.split(/\r?\n/)) {
        const m = /^"([^"]+)","(\d+)"/.exec(line.trim());
        if (m && m[1].toLowerCase() === image.toLowerCase()) pids.push(Number(m[2]));
      }
      return pids;
    }
    const out = execFileSync('pgrep', ['-x', image.replace(/\.exe$/i, '')], {
      encoding: 'utf8',
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

/** True if the Antigravity IDE (or an IDE-owned `language_server`, i.e. not our standby) is running. 3s cache. */
export function isIdeAntigravityRunning() {
  const now = Date.now();
  if (now - ideRunningCache.at < IDE_RUNNING_CACHE_MS) return ideRunningCache.value;
  let running = imageRunning(process.platform === 'win32' ? 'Antigravity.exe' : 'Antigravity').length > 0;
  if (!running) {
    const lsImage = process.platform === 'win32' ? 'language_server.exe' : 'language_server';
    running = imageRunning(lsImage).some((pid) => pid !== standby?.pid);
  }
  ideRunningCache = { at: now, value: running };
  return running;
}

function killTreeSync(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
    } else {
      process.kill(pid, 'SIGTERM');
    }
  } catch {}
}

function killTreeAsync(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve();
    if (process.platform === 'win32') {
      execFile('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, timeout: 5000 }, () => resolve());
    } else {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {}
      setTimeout(() => {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {}
        resolve();
      }, 800).unref?.();
    }
  });
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function hookExitOnce() {
  if (exitHooked) return;
  exitHooked = true;
  process.once('exit', () => {
    if (standby?.pid) killTreeSync(standby.pid);
  });
}

function clearIdleTimer(s) {
  if (s?.idleTimer) {
    clearTimeout(s.idleTimer);
    s.idleTimer = null;
  }
}

function armIdleTimer(s, ms) {
  clearIdleTimer(s);
  s.idleMs = ms;
  s.idleDeadline = Date.now() + ms;
  s.idleTimer = setTimeout(() => {
    void stopStandbyLs();
  }, ms);
  s.idleTimer.unref?.();
}

/** Reset the idle auto-shutdown timer (call on every voice session open / audio chunk). */
export function touchStandbyActivity() {
  if (standby && standby.idleMs) armIdleTimer(standby, standby.idleMs);
}

/** Terminate our standby child (never the IDE's LS) and clear all state. Resolves `true` if something was stopped. */
export async function stopStandbyLs() {
  const s = standby;
  standby = null;
  if (!s) return false;
  clearIdleTimer(s);
  await killTreeAsync(s.pid);
  return true;
}

async function probeReady(lsAddress, csrfToken) {
  try {
    const res = await fetch(`http://${lsAddress}${LS_RPC_PREFIX}GetUserStatus`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-codeium-csrf-token': csrfToken,
        'x-antigravity-csrf-token': csrfToken,
      },
      body: '{}',
      redirect: 'error',
      signal: AbortSignal.timeout(READY_PROBE_TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) return 'auth_required';
    if (!res.ok) return 'not_ready';
    const data = await res.json().catch(() => null);
    const us = data?.userStatus || {};
    const errMsg = String(us?.cascadeModelConfigData?.errorMessage || '');
    if (/not logged in|unauthenticated|sign in/i.test(errMsg)) return 'auth_required';
    if (us.email || us.userTier || (Array.isArray(us?.cascadeModelConfigData?.clientModelConfigs) && us.cascadeModelConfigData.clientModelConfigs.length > 0)) {
      return 'ready';
    }
    return 'auth_required';
  } catch {
    return 'not_ready';
  }
}

/**
 * Spawn the standby child. Resolves once its HTTP port is known AND it answers RPCs.
 * `allowAuthPending`: instead of failing on the OAuth prompt, resolve `{ authUrl }` with the child kept alive.
 */
function spawnStandby({ idleMs, allowAuthPending }) {
  const bin = findAntigravityLsBinary();
  if (!bin) return Promise.reject(makeError('standby_binary_missing', 'Antigravity language_server binary not found'));
  const csrfToken = crypto.randomBytes(24).toString('hex');
  const env = { ...process.env, ANTIGRAVITY_SERVER_CSRF_TOKEN: csrfToken };
  delete env.ANTIGRAVITY_CSRF_TOKEN;
  delete env.ANTIGRAVITY_LS_ADDRESS;
  const args = [
    '--standalone',
    '--override_ide_name',
    'antigravity',
    '--https_server_port',
    '0',
    '--http_server_port',
    '0',
    '--app_data_dir',
    standbyAppDataDirName(),
  ];

  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (err) {
      return reject(makeError('standby_spawn_failed', String(err?.message || err)));
    }
    const pid = child.pid;
    const startedAt = Date.now();
    let port = 0;
    let authUrl = '';
    let authSeen = false;
    let settled = false;
    let tail = '';
    const rec = { child, pid, lsAddress: '', csrfToken, startedAt, idleMs, idleTimer: null, idleDeadline: 0, authPending: false };
    standby = rec;
    hookExitOnce();

    const fail = (code, msg) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      clearTimeout(bootTimer);
      if (standby === rec) standby = null;
      clearIdleTimer(rec);
      killTreeSync(pid);
      reject(makeError(code, msg));
    };

    const onData = (d) => {
      tail = (tail + d.toString('utf8')).slice(-8192);
      if (!port) {
        PORT_LINE_RE.lastIndex = 0;
        const m = PORT_LINE_RE.exec(tail);
        if (m) port = Number(m[1]);
      }
      if (/standalone_auth\.go|Please visit the following URL to authorize/.test(tail)) authSeen = true;
      if (authSeen && !authUrl) {
        const u = /https:\/\/accounts\.google\.com\/o\/oauth2\/[^\s"'<>]+/.exec(tail);
        if (u) authUrl = u[0];
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => fail('standby_spawn_failed', String(err?.message || err)));
    child.on('exit', (code) => {
      if (standby === rec) {
        clearIdleTimer(rec);
        standby = null;
      }
      fail('standby_exited', `standby language_server exited early (code ${code})`);
    });

    const bootTimer = setTimeout(() => fail('standby_boot_timeout', 'standby language_server did not report a port'), BOOT_PORT_TIMEOUT_MS);
    let portSeenAt = 0;
    const poll = setInterval(async () => {
      if (settled || !port) return;
      if (!portSeenAt) portSeenAt = Date.now();
      if (authSeen) {
        if (!allowAuthPending) authRequiredUntil = Date.now() + AUTH_REQUIRED_NEGATIVE_CACHE_MS;
        if (allowAuthPending && authUrl) {
          settled = true;
          clearInterval(poll);
          clearTimeout(bootTimer);
          rec.lsAddress = `127.0.0.1:${port}`;
          rec.authPending = true;
          armIdleTimer(rec, idleMs);
          return resolve({ authUrl, pid, authPending: true });
        }
        if (!allowAuthPending) {
          return fail('standby_auth_required', 'Antigravity standby needs a one-time Google sign-in (see beginStandbySignIn)');
        }
        return;
      }
      if (Date.now() - portSeenAt < AUTH_MARKER_GRACE_MS) return;
      clearInterval(poll); // single readiness probe round
      const lsAddress = `127.0.0.1:${port}`;
      const probe = await probeReady(lsAddress, csrfToken);
      if (probe === 'ready') {
        if (settled) return;
        settled = true;
        clearTimeout(bootTimer);
        rec.lsAddress = lsAddress;
        rec.authPending = false;
        armIdleTimer(rec, idleMs);
        resolve(allowAuthPending ? { authPending: false, alreadySignedIn: true, pid } : { ready: true });
      } else if (authSeen || probe === 'auth_required') {
        if (!allowAuthPending) authRequiredUntil = Date.now() + AUTH_REQUIRED_NEGATIVE_CACHE_MS;
        fail('standby_auth_required', 'Antigravity standby needs a one-time Google sign-in (see beginStandbySignIn)');
      } else {
        fail('standby_not_ready', 'standby language_server is not answering RPCs');
      }
    }, 100);
    poll.unref?.();
    bootTimer.unref?.();
  });
}

function publicState(s) {
  return {
    lsAddress: s.lsAddress,
    csrfToken: s.csrfToken,
    source: 'standby_headless',
    pid: s.pid,
    startedAt: s.startedAt,
  };
}

/**
 * Single-flight launcher. Returns `{ lsAddress, csrfToken, source: 'standby_headless', pid, startedAt }`.
 * Rejects with `error.code` in: standby_binary_missing | standby_auth_required | standby_boot_timeout |
 * standby_not_ready | standby_exited | standby_spawn_failed. Never logs the CSRF token.
 */
export async function ensureStandbyLsRunning({ idleTimeoutMs = DEFAULT_IDLE_MS } = {}) {
  const idleMs = Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0 ? idleTimeoutMs : DEFAULT_IDLE_MS;
  if (standby?.lsAddress && pidAlive(standby.pid)) {
    if (standby.authPending) {
      // User may have just completed the browser OAuth flow; probe without killing the waiting child.
      if ((await probeReady(standby.lsAddress, standby.csrfToken)) === 'ready') {
        standby.authPending = false;
        authRequiredUntil = 0;
      } else {
        throw makeError('standby_auth_required', 'Antigravity standby sign-in is still pending in browser');
      }
    }
    standby.idleMs = idleMs;
    armIdleTimer(standby, idleMs);
    return publicState(standby);
  }
  if (bootInFlight) return bootInFlight;
  if (signInInFlight) {
    throw makeError('standby_auth_required', 'Antigravity standby sign-in is in progress');
  }
  if (Date.now() < authRequiredUntil) {
    throw makeError('standby_auth_required', 'Antigravity standby needs a one-time Google sign-in (see beginStandbySignIn)');
  }
  bootInFlight = (async () => {
    if (standby) await stopStandbyLs();
    await spawnStandby({ idleMs, allowAuthPending: false });
    return publicState(standby);
  })().finally(() => {
    bootInFlight = null;
  });
  return bootInFlight;
}

/**
 * One-time, USER-driven sign-in for the standby data dir. Starts the standby and returns the Google consent URL
 * (the user opens it in a browser; the LS's own loopback callback completes it). Child auto-stops after `timeoutMs`.
 */
export async function beginStandbySignIn({ timeoutMs = 5 * 60 * 1000 } = {}) {
  if (signInInFlight) return signInInFlight;
  if (bootInFlight) await bootInFlight.catch(() => {});
  if (standby) await stopStandbyLs();
  authRequiredUntil = 0;
  signInInFlight = spawnStandby({ idleMs: timeoutMs, allowAuthPending: true }).finally(() => {
    signInInFlight = null;
  });
  return signInInFlight;
}

/** Status snapshot. Never includes the CSRF token. */
export function getStandbyStatus() {
  const alive = !!(standby?.lsAddress && pidAlive(standby.pid));
  const authPending = !!(alive && standby.authPending);
  const running = alive && !authPending;
  return {
    running,
    pid: alive ? standby.pid : null,
    lsAddress: running ? standby.lsAddress : null,
    startedAt: alive ? standby.startedAt : null,
    idleRemainingMs: alive && standby.idleDeadline ? Math.max(0, standby.idleDeadline - Date.now()) : 0,
    binaryFound: !!findAntigravityLsBinary(),
    authRequired: authPending || Date.now() < authRequiredUntil,
    authPending,
    appDataDir: standbyAppDataDirName(),
  };
}
