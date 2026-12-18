import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// Namespace import: a missing/renamed export in agy-standby.js can never break module linking.
import * as standby from './agy-standby.js';

const EPHEMERAL_LS_FILE = path.join(os.homedir(), '.agent-vault', 'agy_ls_ephemeral.json');
const RPC_BASE = '/exa.language_server_pb.LanguageServerService';
const ENGINE_ID = 'antigravity-bilingual-ls';

const MAX_ACTIVE_SESSIONS = 8;
const SESSION_TTL_MS = 10 * 60 * 1000;
const PROBE_TIMEOUT_MS = 1200;
const READY_TIMEOUT_MS = 5000;
const FINAL_WAIT_MS = 5000;
const EXHAUSTED_RETRY_DELAY_MS = 180;
const SUPERSEDE_FINAL_GRACE_MS = 1500;
const SEND_CHAIN_DRAIN_MAX_MS = 15000;
const COALESCE_MIN_BYTES = 6400; // 200 ms of PCM16 @ 16 kHz
const COALESCE_MAX_BYTES = 16000; // 500 ms of PCM16 @ 16 kHz
const MAX_PREREADY_QUEUED_BYTES = 4 * 1024 * 1024;
const MAX_WS_FRAME_BYTES = 256 * 1024;
const MAX_WS_PREOPEN_BYTES = 512 * 1024;

const PRE_CURSOR_MAX = 2000;
const POST_CURSOR_MAX = 1000;
const CONTEXT_MAX_ITEMS = 12;
const CONTEXT_ITEM_MAX_CHARS = 600;
const CONTEXT_TARGETS = new Set([
  'current_text_box',
  'cursor_content',
  'dialogue_history/user_query',
  'dialogue_history/agent_response',
  'open_file_names',
]);
const BCP47_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;
const CJK_RE = /[\u2e80-\u9fff\u3000-\u303f\uff00-\uffef]/;

/** Active streaming dictation sessions keyed by `clientSid` */
const activeSessions = new Map();

const noop = () => {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Resolve `true` if `promise` did not settle within `ms`. */
function raceTimeout(promise, ms) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).then(
      () => false,
      () => false
    ),
    new Promise((r) => {
      timer = setTimeout(() => r(true), ms);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * Strictly validate that an LS address targets a trusted loopback host and valid TCP port.
 * Prevents accidental or tampered CSRF header forwarding to non-loopback destinations.
 */
function normalizeTrustedLoopbackLsAddress(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/^(127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/i);
  if (!m) return '';
  const port = Number(m[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return '';
  return `${m[1].toLowerCase()}:${port}`;
}

function portOf(lsAddress) {
  const m = String(lsAddress || '').match(/:(\d{1,5})$/);
  return m ? Number(m[1]) : 0;
}

function lsFetch(lsAddress, endpointPath, init = {}) {
  const safeAddr = normalizeTrustedLoopbackLsAddress(lsAddress);
  if (!safeAddr) {
    return Promise.reject(new Error('invalid_loopback_ls_address'));
  }
  return fetch(`http://${safeAddr}${endpointPath}`, {
    ...init,
    redirect: 'error',
  });
}

async function drainResponse(res) {
  try {
    await res?.arrayBuffer?.();
  } catch {}
}

function applyUserOnlyAclBestEffort(filePath) {
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}
  if (process.platform === 'win32') {
    try {
      const user = os.userInfo().username;
      if (user) {
        execFileSync('icacls.exe', [filePath, '/inheritance:r', '/grant:r', `${user}:(F)`], {
          stdio: 'ignore',
          windowsHide: true,
          timeout: 4000,
        });
      }
    } catch {}
  }
}

/** Atomically persist a verified IDE LS endpoint to the user-only vault file (never logs the token). */
function writeVaultEndpoint(lsAddress, csrfToken) {
  const addr = normalizeTrustedLoopbackLsAddress(lsAddress);
  const csrf = String(csrfToken || '').trim();
  if (!addr || !csrf) return false;
  try {
    const dir = path.dirname(EPHEMERAL_LS_FILE);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const tmp = `${EPHEMERAL_LS_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify({ lsAddress: addr, csrfToken: csrf, updatedAt: new Date().toISOString() }, null, 2) + '\n',
      { encoding: 'utf8', mode: 0o600 }
    );
    applyUserOnlyAclBestEffort(tmp);
    fs.renameSync(tmp, EPHEMERAL_LS_FILE);
    applyUserOnlyAclBestEffort(EPHEMERAL_LS_FILE);
    return true;
  } catch {
    return false;
  }
}

function readVaultEndpoint() {
  try {
    if (!fs.existsSync(EPHEMERAL_LS_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(EPHEMERAL_LS_FILE, 'utf8'));
    const addr = normalizeTrustedLoopbackLsAddress(parsed?.lsAddress || '');
    const csrf = String(parsed?.csrfToken || '').trim();
    if (!addr || !csrf) return null;
    const updatedMs = Date.parse(parsed?.updatedAt || '') || 0;
    return {
      lsAddress: addr,
      csrfToken: csrf,
      source: 'vault_ephemeral',
      ageMs: updatedMs > 0 ? Math.max(0, Date.now() - updatedMs) : null,
    };
  } catch {
    return null;
  }
}

export function persistEphemeralLsBridgeFromEnv() {
  const lsAddress = normalizeTrustedLoopbackLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS || '');
  const csrfToken = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!lsAddress || !csrfToken) return false;
  try {
    if (fs.existsSync(EPHEMERAL_LS_FILE)) {
      const prev = JSON.parse(fs.readFileSync(EPHEMERAL_LS_FILE, 'utf8'));
      const prevAge = Date.now() - (Date.parse(prev?.updatedAt || '') || 0);
      if (prev?.lsAddress === lsAddress && prev?.csrfToken === csrfToken && prevAge < 30 * 60 * 1000) {
        return true; // Already up-to-date (0ms fast path!)
      }
    }
  } catch {}
  return writeVaultEndpoint(lsAddress, csrfToken);
}

/**
 * Synchronous, side-effect-free endpoint lookup (env, then vault file — no 24h TTL cliff).
 * Prefer `resolveOrWakeAntigravityLsEndpoint()` which also verifies reachability and recovers.
 */
export function resolveAntigravityLsEndpoint() {
  const envAddr = normalizeTrustedLoopbackLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS || '');
  const envCsrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (envAddr && envCsrf) {
    return { lsAddress: envAddr, csrfToken: envCsrf, source: 'env' };
  }
  const vault = readVaultEndpoint();
  return vault ? { lsAddress: vault.lsAddress, csrfToken: vault.csrfToken, source: vault.source } : null;
}

// ---------------------------------------------------------------------------
// agy-standby.js bridge (defensive wrappers — never throw)
// ---------------------------------------------------------------------------

function safeStandbyStatus() {
  try {
    const st = typeof standby.getStandbyStatus === 'function' ? standby.getStandbyStatus() : null;
    if (!st || typeof st !== 'object') return { running: false, available: false };
    // Strip anything token-like defensively.
    const { csrfToken: _omit, ...rest } = st;
    return rest;
  } catch {
    return { running: false, available: false };
  }
}

function safeTouchStandby() {
  try {
    if (typeof standby.touchStandbyActivity === 'function') standby.touchStandbyActivity();
  } catch {}
}

async function safeStopStandby() {
  try {
    if (typeof standby.stopStandbyLs === 'function') await standby.stopStandbyLs();
  } catch {}
}

function normalizeDiscoveredAddress(r) {
  if (r === null || r === undefined || r === false) return '';
  if (typeof r === 'number') return normalizeTrustedLoopbackLsAddress(`127.0.0.1:${r}`);
  if (typeof r === 'string') {
    const s = r.trim();
    if (/^\d{1,5}$/.test(s)) return normalizeTrustedLoopbackLsAddress(`127.0.0.1:${s}`);
    return normalizeTrustedLoopbackLsAddress(s.replace(/^https?:\/\//i, '').replace(/\/+$/, ''));
  }
  if (typeof r === 'object') {
    if (r.lsAddress) return normalizeDiscoveredAddress(r.lsAddress);
    if (r.httpPort) return normalizeDiscoveredAddress(Number(r.httpPort));
    if (r.port) return normalizeDiscoveredAddress(Number(r.port));
  }
  return '';
}

async function safeDiscoverIdeLsAddress() {
  try {
    if (typeof standby.discoverLiveIdeLsPort !== 'function') return '';
    return normalizeDiscoveredAddress(await standby.discoverLiveIdeLsPort());
  } catch {
    return '';
  }
}

const STANDBY_AUTH_REQUIRED_MSG =
  'Antigravity 编辑器未运行，后台无头语音守护需要一次性 Google 登录。请在「语音设置」中点击「登录后台无头守护」完成授权，或打开 Antigravity 编辑器。';

async function safeEnsureStandby({ throwOnAuthRequired = false } = {}) {
  try {
    if (typeof standby.ensureStandbyLsRunning !== 'function') return null;
    const r = await standby.ensureStandbyLsRunning();
    const addr = normalizeDiscoveredAddress(r?.lsAddress || r?.port || '');
    const csrf = String(r?.csrfToken || '').trim();
    if (!addr || !csrf) return null;
    return { lsAddress: addr, csrfToken: csrf, source: 'standby_headless', pid: r?.pid ?? null };
  } catch (err) {
    if (throwOnAuthRequired && err?.code === 'standby_auth_required') {
      throw err;
    }
    return null;
  }
}

function standbyHasLiveSession() {
  for (const s of activeSessions.values()) {
    if (!s.closed && s.ep?.source === 'standby_headless') return true;
  }
  return false;
}

async function stopRedundantStandbyIfIdle() {
  const st = safeStandbyStatus();
  if (st?.running && !st?.authPending && !standbyHasLiveSession()) {
    await safeStopStandby();
  }
}

/** Any HTTP response at all (200/401/403/404...) proves the LS port is alive. */
async function probeLsReachable(lsAddress) {
  if (!normalizeTrustedLoopbackLsAddress(lsAddress)) return false;
  try {
    const res = await lsFetch(lsAddress, '/', {
      method: 'GET',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    try {
      await res.body?.cancel();
    } catch {}
    return true;
  } catch {
    return false;
  }
}

/**
 * Multi-tier live endpoint resolution:
 *  a) env ANTIGRAVITY_LS_ADDRESS + ANTIGRAVITY_CSRF_TOKEN (verified reachable)
 *  b) ~/.agent-vault/agy_ls_ephemeral.json (any age, verified reachable); on connection refusal,
 *     probe discoverLiveIdeLsPort() with the same CSRF token (IDE LS crash-restart recovery)
 *  c) IDE endpoint reachable => stop any redundant standby child
 *  d) otherwise (allowStandby) => ensureStandbyLsRunning() — same engine, IDE closed (Method 2)
 */
export async function resolveOrWakeAntigravityLsEndpoint({
  allowStandby = true,
  stopRedundantStandby = true,
  throwOnAuthRequired = false,
} = {}) {
  const candidates = [];
  const envAddr = normalizeTrustedLoopbackLsAddress(process.env.ANTIGRAVITY_LS_ADDRESS || '');
  const envCsrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (envAddr && envCsrf) candidates.push({ lsAddress: envAddr, csrfToken: envCsrf, source: 'env' });
  const vault = readVaultEndpoint();
  if (vault && !candidates.some((c) => c.lsAddress === vault.lsAddress && c.csrfToken === vault.csrfToken)) {
    candidates.push(vault);
  }

  const standbyPort = portOf(safeStandbyStatus()?.lsAddress);
  let discovered = null; // lazily computed once per resolution
  const discover = async () => {
    if (discovered === null) discovered = await safeDiscoverIdeLsAddress();
    return discovered;
  };

  for (const c of candidates) {
    const isStandbyPort = standbyPort > 0 && portOf(c.lsAddress) === standbyPort;
    if (!isStandbyPort && (await probeLsReachable(c.lsAddress))) {
      if (stopRedundantStandby) await stopRedundantStandbyIfIdle();
      return { lsAddress: c.lsAddress, csrfToken: c.csrfToken, source: c.source };
    }
    const disc = await discover();
    if (disc && portOf(disc) !== portOf(c.lsAddress) && portOf(disc) !== standbyPort && (await probeLsReachable(disc))) {
      if (stopRedundantStandby) await stopRedundantStandbyIfIdle();
      return { lsAddress: disc, csrfToken: c.csrfToken, source: `${c.source}+log_discovered` };
    }
  }

  if (allowStandby) {
    const sb = await safeEnsureStandby({ throwOnAuthRequired });
    if (sb) return sb;
  }
  return null;
}

/** Re-resolve after HTTP 401/403, connection errors, or ready timeouts. */
async function recoverEndpointAfterFailure(failedEp, { allowStandby = true, throwOnAuthRequired = false } = {}) {
  const failedPort = portOf(failedEp?.lsAddress);
  if (failedEp?.source !== 'standby_headless') {
    const disc = await safeDiscoverIdeLsAddress();
    if (disc && portOf(disc) !== failedPort && (await probeLsReachable(disc))) {
      return { lsAddress: disc, csrfToken: failedEp.csrfToken, source: 'log_discovered' };
    }
    const fresh = readVaultEndpoint();
    if (
      fresh &&
      (fresh.lsAddress !== failedEp?.lsAddress || fresh.csrfToken !== failedEp?.csrfToken) &&
      (await probeLsReachable(fresh.lsAddress))
    ) {
      return { lsAddress: fresh.lsAddress, csrfToken: fresh.csrfToken, source: 'vault_ephemeral' };
    }
  } else {
    // Our own standby misbehaved (dead port / token mismatch): force a clean restart.
    await safeStopStandby();
  }
  if (allowStandby) return safeEnsureStandby({ throwOnAuthRequired });
  return null;
}

export async function probeAntigravityLsAlive() {
  const st = safeStandbyStatus();
  let ep = null;
  try {
    ep = await resolveOrWakeAntigravityLsEndpoint({ allowStandby: false, stopRedundantStandby: false });
  } catch {}
  if (ep) {
    return { available: true, lsAddress: ep.lsAddress, source: ep.source, standby: st };
  }
  if (st?.running && !st?.authPending && st?.lsAddress && (await probeLsReachable(st.lsAddress))) {
    return { available: true, lsAddress: st.lsAddress, source: 'standby_headless', standby: st };
  }
  return {
    available: false,
    lsAddress: null,
    source: null,
    reason: 'no_live_endpoint',
    canWakeStandby: Boolean(st?.binaryFound),
    standby: st,
  };
}

// ---------------------------------------------------------------------------
// Request payload (1:1 with Antigravity's own StreamAudioTranscription request)
// ---------------------------------------------------------------------------

function cleanText(s) {
  return String(s ?? '').replace(/\u0000/g, '');
}

function sanitizeLanguageCodes(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (typeof raw === 'string') list = raw.split(/[,\s]+/);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const tag = item.trim();
    if (!tag || tag.length > 35 || !BCP47_RE.test(tag)) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= 8) break;
  }
  return out;
}

function sanitizeContext(raw, preCursorText, postCursorText) {
  const items = [];
  if (Array.isArray(raw)) {
    for (const it of raw) {
      if (items.length >= CONTEXT_MAX_ITEMS) break;
      if (!it || typeof it !== 'object') continue;
      const target = typeof it.target === 'string' ? it.target.trim() : '';
      if (!CONTEXT_TARGETS.has(target)) continue;
      let text = cleanText(typeof it.text === 'string' ? it.text : '').trim();
      if (!text) continue;
      text = target === 'current_text_box' ? text.slice(-CONTEXT_ITEM_MAX_CHARS) : text.slice(0, CONTEXT_ITEM_MAX_CHARS);
      items.push({ target, text });
    }
  }
  // Antigravity's own vOb(): current_text_box + cursor_content are derived from cursor texts when present.
  const has = (t) => items.some((i) => i.target === t);
  if (items.length < CONTEXT_MAX_ITEMS && !has('current_text_box') && preCursorText.trim()) {
    items.push({ target: 'current_text_box', text: preCursorText.trim().slice(-CONTEXT_ITEM_MAX_CHARS) });
  }
  if (items.length < CONTEXT_MAX_ITEMS && !has('cursor_content') && postCursorText.trim()) {
    items.push({ target: 'cursor_content', text: postCursorText.trim().slice(0, CONTEXT_ITEM_MAX_CHARS) });
  }
  return items;
}

function parseSilenceDurationMs(v) {
  const numeric = typeof v === 'number' || (typeof v === 'string' && v.trim() !== '');
  if (!numeric) return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(Math.floor(n), 10 * 60 * 1000);
}

export function buildStreamRequestPayload(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const preCursorText = typeof opts.preCursorText === 'string' ? cleanText(opts.preCursorText).slice(-PRE_CURSOR_MAX) : '';
  const postCursorText =
    typeof opts.postCursorText === 'string' ? cleanText(opts.postCursorText).slice(0, POST_CURSOR_MAX) : '';
  const languageCodes = sanitizeLanguageCodes(opts.languageCodes);
  const context = sanitizeContext(opts.context, preCursorText, postCursorText);
  const payload = {
    mimeType: 'audio/pcm;rate=16000',
    cascadeId: '',
    continuous: true,
    silenceDurationMs: parseSilenceDurationMs(opts.silenceDurationMs),
    languageCodes,
    languageCodesExplicit: Boolean(opts.languageCodesExplicit && languageCodes.length > 0),
    preCursorText,
    postCursorText,
  };
  if (context.length > 0) payload.context = context;
  return payload;
}

function encodeConnectEnvelope(obj) {
  const jsonBuf = Buffer.from(JSON.stringify(obj), 'utf8');
  const frame = Buffer.alloc(5 + jsonBuf.length);
  frame[0] = 0;
  frame.writeUInt32BE(jsonBuf.length, 1);
  jsonBuf.copy(frame, 5);
  return frame;
}

function makeLsHeaders(csrfToken, contentType) {
  return {
    'Content-Type': contentType,
    'Connect-Protocol-Version': '1',
    'x-codeium-csrf-token': csrfToken,
    'x-antigravity-csrf-token': csrfToken,
  };
}

async function endAudioSessionGlobal(ep) {
  try {
    const r = await lsFetch(ep.lsAddress, `${RPC_BASE}/EndAudioSession`, {
      method: 'POST',
      headers: makeLsHeaders(ep.csrfToken, 'application/json'),
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    await drainResponse(r);
  } catch {}
}

function classifyRpcCode(code) {
  const c = String(code || '').toLowerCase();
  if (c.includes('exhausted')) return 'exhausted';
  if (c === 'unauthenticated' || c === 'permission_denied') return 'auth';
  if (c === 'invalid_argument') return 'invalid_argument';
  if (c === 'unavailable') return 'network';
  return 'rpc';
}

function joinSegments(parts) {
  let out = '';
  for (const p of parts) {
    const t = String(p || '').trim();
    if (!t) continue;
    if (!out) {
      out = t;
      continue;
    }
    const a = out.slice(-1);
    const b = t[0];
    out += CJK_RE.test(a) || CJK_RE.test(b) ? '' : ' ';
    out += t;
  }
  return out;
}

function pruneStaleSessions() {
  const now = Date.now();
  for (const [sid, sess] of activeSessions.entries()) {
    if (sess.closed || now - sess.createdAt > SESSION_TTL_MS) {
      void sess.cleanup('ttl_expired');
      activeSessions.delete(sid);
    }
  }
  while (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldestKey = activeSessions.keys().next().value;
    if (!oldestKey) break;
    void activeSessions.get(oldestKey)?.cleanup('evicted');
    activeSessions.delete(oldestKey);
  }
}

/**
 * LS allows exactly one global audio session. Release every local session (giving an already
 * finalizing one a short grace period to deliver its second-pass `isFinal` result) before opening.
 */
async function supersedeActiveSessions(except) {
  const others = [...activeSessions.values()].filter((s) => s !== except);
  await Promise.all(
    others.map(async (s) => {
      if (s.finalizing && s.endSent && !s.completed && !s.closed) {
        await raceTimeout(s.completePromise, SUPERSEDE_FINAL_GRACE_MS);
      }
      if (!s.closed) {
        s.emit({ type: 'error', code: 'superseded', message: '新的语音会话已开始，旧会话已释放' });
        await raceTimeout(s.cleanup('superseded'), PROBE_TIMEOUT_MS);
      }
    })
  );
}

export function closeAllAntigravitySessions(reason = 'shutdown') {
  const all = [...activeSessions.values()];
  activeSessions.clear();
  return Promise.all(all.map((s) => raceTimeout(s.cleanup(reason), PROBE_TIMEOUT_MS)));
}

// ---------------------------------------------------------------------------
// Upstream session (shared by SSE, WebSocket, and single-shot WAV paths)
// ---------------------------------------------------------------------------

class AntigravityVoiceSession {
  constructor(options = {}, { allowStandby = true, onEvent = null } = {}) {
    this.clientSid = crypto.randomUUID();
    this.options = options && typeof options === 'object' ? options : {};
    this.allowStandby = allowStandby !== false;
    this.onEvent = typeof onEvent === 'function' ? onEvent : noop;
    this.createdAt = Date.now();

    this.ep = null;
    this.ac = null;
    this.attemptSeq = 0;
    this.readyReceived = false;
    this.agySessionId = null;
    this.nextSeq = 0;
    this.endSent = false;
    this.endRequested = false;
    this.closed = false;
    this.completed = false;
    this.finalizing = null;
    this.endPromise = null;
    this.ttlTimer = null;

    this.sendChain = Promise.resolve();
    this.inFlight = 0;
    this.queuedBytes = 0;
    this.coalesceParts = [];
    this.coalesceBytes = 0;
    this.oddByte = null;
    this.chunkErrors = 0;
    this.reorder = null;

    this.finalParts = [];
    this.latestInterim = '';

    this.readyPromise = new Promise((r) => {
      this.readyResolve = r;
    });
    this.completePromise = new Promise((r) => {
      this.completeResolve = r;
    });
  }

  emit(evt) {
    try {
      this.onEvent({ ...evt, sid: this.clientSid });
    } catch {}
  }

  getTranscript() {
    return joinSegments([...this.finalParts, ...(this.latestInterim ? [this.latestInterim] : [])]);
  }

  async open() {
    pruneStaleSessions();
    await supersedeActiveSessions(this);
    if (this.closed) return this._closedResult();
    activeSessions.set(this.clientSid, this);
    this.ttlTimer = setTimeout(() => void this.cleanup('ttl_expired'), SESSION_TTL_MS);
    if (typeof this.ttlTimer?.unref === 'function') this.ttlTimer.unref();

    let ep;
    try {
      ep = await resolveOrWakeAntigravityLsEndpoint({ allowStandby: this.allowStandby, throwOnAuthRequired: true });
    } catch (err) {
      if (err?.code === 'standby_auth_required') {
        void this.cleanup('standby_auth_required');
        return {
          ok: false,
          status: 503,
          error: { code: 'standby_auth_required', message: STANDBY_AUTH_REQUIRED_MSG },
        };
      }
      ep = null;
    }
    if (this.closed) return this._closedResult();
    if (!ep) {
      void this.cleanup('unavailable');
      return {
        ok: false,
        status: 503,
        error: {
          code: 'agy_bilingual_unavailable',
          message: 'Antigravity 双语语音引擎不可用（IDE 未运行且无法唤醒后台待机引擎）',
        },
      };
    }

    let body = buildStreamRequestPayload(this.options);
    const retried = { exhausted: 0, endpoint: false, invalidArg: false };
    let skipPreEnd = false;
    let last = null;
    for (let guard = 0; guard < 7; guard++) {
      // Always release any orphaned global audio slot first (identical to Antigravity's recovery).
      if (!skipPreEnd) await endAudioSessionGlobal(ep);
      skipPreEnd = false;
      if (this.closed) return this._closedResult();

      const r = await this._attemptOpen(ep, body);
      if (r.ok) {
        this.ep = ep;
        if (String(ep.source).includes('log_discovered')) writeVaultEndpoint(ep.lsAddress, ep.csrfToken);
        if (ep.source === 'standby_headless') safeTouchStandby();
        return { ok: true, sid: this.clientSid, source: ep.source, lsAddress: ep.lsAddress };
      }
      if (this.closed) return this._closedResult();
      last = r;

      if (r.kind === 'exhausted' && retried.exhausted < 2) {
        retried.exhausted++;
        await endAudioSessionGlobal(ep);
        await sleep(retried.exhausted === 1 ? EXHAUSTED_RETRY_DELAY_MS : 320);
        skipPreEnd = true;
        continue;
      }
      if ((r.kind === 'auth' || r.kind === 'network' || r.kind === 'timeout') && !retried.endpoint) {
        retried.endpoint = true;
        let next = null;
        try {
          next = await recoverEndpointAfterFailure(ep, {
            allowStandby: this.allowStandby,
            throwOnAuthRequired: true,
          });
        } catch (err) {
          if (err?.code === 'standby_auth_required') {
            void this.cleanup('standby_auth_required');
            return {
              ok: false,
              status: 503,
              error: { code: 'standby_auth_required', message: STANDBY_AUTH_REQUIRED_MSG },
            };
          }
        }
        if (this.closed) return this._closedResult();
        if (next) {
          ep = next;
          continue;
        }
      }
      if (
        r.kind === 'invalid_argument' &&
        !retried.invalidArg &&
        (body.context?.length > 0 || body.languageCodes?.length > 0)
      ) {
        // Older LS builds may reject newer optional fields; retry with the minimal Antigravity payload.
        retried.invalidArg = true;
        const { context: _drop, ...rest } = body;
        body = { ...rest, languageCodes: [], languageCodesExplicit: false };
        continue;
      }
      break;
    }

    void this.cleanup('open_failed');
    return {
      ok: false,
      status: last?.status || 503,
      error: {
        code: last?.code || 'agy_bilingual_unavailable',
        message: last?.message || 'Antigravity 双语语音引擎暂不可用',
      },
    };
  }

  _closedResult() {
    return { ok: false, status: 499, error: { code: 'session_closed', message: '语音会话已关闭' } };
  }

  async _attemptOpen(ep, body) {
    const attemptId = ++this.attemptSeq;
    const isCurrent = () => attemptId === this.attemptSeq && !this.closed;
    try {
      this.ac?.abort();
    } catch {}
    const ac = new AbortController();
    this.ac = ac;

    let firstDone = false;
    let resolveFirst;
    const firstFrame = new Promise((r) => {
      resolveFirst = r;
    });
    const settleFirst = (v) => {
      if (firstDone) return;
      firstDone = true;
      resolveFirst(v);
    };

    let timedOut = false;
    const readyTimer = setTimeout(() => {
      if (firstDone) return;
      timedOut = true;
      settleFirst({ type: 'timeout' });
      try {
        ac.abort();
      } catch {}
    }, READY_TIMEOUT_MS);

    let res;
    try {
      res = await lsFetch(ep.lsAddress, `${RPC_BASE}/StreamAudioTranscription`, {
        method: 'POST',
        headers: makeLsHeaders(ep.csrfToken, 'application/connect+json'),
        body: encodeConnectEnvelope(body),
        signal: ac.signal,
      });
    } catch {
      clearTimeout(readyTimer);
      if (timedOut) {
        return { ok: false, kind: 'timeout', status: 504, code: 'agy_ready_timeout', message: 'Antigravity 语音引擎响应超时' };
      }
      return { ok: false, kind: 'network', status: 503, code: 'agy_ls_unreachable', message: 'Antigravity 语音服务暂不可达' };
    }

    if (!res.ok || !res.body) {
      clearTimeout(readyTimer);
      try {
        await res.body?.cancel();
      } catch {}
      try {
        ac.abort();
      } catch {}
      const status = res.status;
      const kind = status === 401 || status === 403 ? 'auth' : status >= 500 ? 'network' : 'http';
      return {
        ok: false,
        kind,
        status: 502,
        code: `agy_ls_http_${status}`,
        message: `Antigravity 语音服务响应异常 (HTTP ${status})`,
      };
    }

    const onTrailer = (err) => {
      if (!firstDone) {
        settleFirst(err ? { type: 'error', code: String(err.code || 'unknown') } : { type: 'ended' });
        return;
      }
      if (!isCurrent()) return;
      if (err) {
        const code = String(err.code || 'stream_error').toLowerCase();
        this.emit({
          type: 'error',
          code,
          message: code.includes('exhausted') ? '语音通道被占用，会话已结束' : 'Antigravity 语音流异常结束',
        });
      }
      this._finishUpstream('trailer');
    };

    const onMessage = (msg) => {
      if (msg?.ready?.sessionId) {
        if (this.readyReceived || !isCurrent()) return;
        this.readyReceived = true;
        this.agySessionId = String(msg.ready.sessionId);
        settleFirst({ type: 'ready' });
        this.readyResolve(this.agySessionId);
        return;
      }
      if (!this.readyReceived || !isCurrent()) return;
      if (msg?.transcription) {
        const text = String(msg.transcription.text ?? '');
        const isFinal = Boolean(msg.transcription.isFinal);
        const t = text.trim();
        if (isFinal) {
          if (t) this.finalParts.push(t);
          this.latestInterim = '';
        } else {
          this.latestInterim = t;
        }
        this.emit({ type: 'transcription', text, isFinal });
      } else if (msg?.goAway !== undefined) {
        this.emit({ type: 'go_away' });
      } else if (msg?.complete !== undefined) {
        this.completed = true;
        this.endSent = true; // upstream already closed the audio session
        this.emit({ type: 'complete', text: this.getTranscript() });
        this._finishUpstream('complete');
      }
    };

    (async () => {
      let recvBuf = Buffer.alloc(0);
      try {
        for await (const rawChunk of res.body) {
          if (attemptId !== this.attemptSeq) break;
          recvBuf = recvBuf.length ? Buffer.concat([recvBuf, Buffer.from(rawChunk)]) : Buffer.from(rawChunk);
          while (recvBuf.length >= 5) {
            const flags = recvBuf[0];
            const len = recvBuf.readUInt32BE(1);
            if (recvBuf.length < 5 + len) break;
            const payloadStr = recvBuf.subarray(5, 5 + len).toString('utf8');
            recvBuf = recvBuf.subarray(5 + len);
            if ((flags & 0x02) === 0x02) {
              let trailerErr = null;
              try {
                const tr = JSON.parse(payloadStr || '{}');
                if (tr?.error) trailerErr = tr.error;
              } catch {}
              onTrailer(trailerErr);
              return;
            }
            let msg;
            try {
              msg = JSON.parse(payloadStr);
            } catch {
              continue;
            }
            onMessage(msg);
          }
        }
      } catch (err) {
        if (!firstDone) {
          settleFirst({ type: timedOut ? 'timeout' : ac.signal.aborted ? 'aborted' : 'network' });
          return;
        }
        if (isCurrent() && err?.name !== 'AbortError') {
          this.emit({ type: 'error', code: 'upstream_disconnected', message: 'Antigravity 语音流连接中断' });
        }
        if (isCurrent()) this._finishUpstream('disconnected');
        return;
      }
      if (!firstDone) {
        settleFirst({ type: 'ended' });
        return;
      }
      if (isCurrent()) this._finishUpstream('stream_end');
    })();

    const first = await firstFrame;
    clearTimeout(readyTimer);
    if (first.type === 'ready') return { ok: true };

    try {
      ac.abort();
    } catch {}
    if (first.type === 'error') {
      const kind = classifyRpcCode(first.code);
      return {
        ok: false,
        kind,
        status: kind === 'exhausted' ? 429 : 502,
        code: kind === 'exhausted' ? 'resource_exhausted' : String(first.code).toLowerCase(),
        message: kind === 'exhausted' ? '语音通道正忙（单通道已被占用）' : 'Antigravity 语音引擎拒绝了会话请求',
      };
    }
    if (first.type === 'timeout') {
      return { ok: false, kind: 'timeout', status: 504, code: 'agy_ready_timeout', message: 'Antigravity 语音引擎就绪超时' };
    }
    if (first.type === 'aborted') return this._closedResult();
    return { ok: false, kind: 'network', status: 502, code: 'agy_stream_ended', message: 'Antigravity 语音流意外结束' };
  }

  _finishUpstream(reason) {
    this.completeResolve();
    void this.cleanup(reason);
  }

  /** Enqueue PCM16 mono 16 kHz audio; strictly ordered, adaptively coalesced. */
  pushPcm(input) {
    if (this.closed || this.endRequested) {
      return { ok: false, status: 409, error: { code: 'session_closed', message: '语音会话已结束' } };
    }
    if (!input || input.length === 0) return { ok: true, queued: false };
    let buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
    safeTouchStandby();
    if (this.oddByte) {
      buf = Buffer.concat([this.oddByte, buf]);
      this.oddByte = null;
    }
    if (buf.length % 2 === 1) {
      this.oddByte = Buffer.from(buf.subarray(buf.length - 1));
      buf = buf.subarray(0, buf.length - 1);
    }
    if (buf.length === 0) return { ok: true, queued: true };
    if (!this.readyReceived && this.queuedBytes + this.coalesceBytes + buf.length > MAX_PREREADY_QUEUED_BYTES) {
      return { ok: false, status: 429, error: { code: 'queue_full', message: '语音会话尚未就绪，缓冲区已满' } };
    }
    this.coalesceParts.push(buf);
    this.coalesceBytes += buf.length;
    this._maybeFlush(false);
    return { ok: true, queued: true };
  }

  _maybeFlush(force) {
    if (this.coalesceBytes === 0) return;
    if (!force && this.inFlight > 0 && this.coalesceBytes < COALESCE_MIN_BYTES) return;
    const all = this.coalesceParts.length === 1 ? this.coalesceParts[0] : Buffer.concat(this.coalesceParts);
    this.coalesceParts = [];
    this.coalesceBytes = 0;
    for (let off = 0; off < all.length; off += COALESCE_MAX_BYTES) {
      this._enqueue(all.subarray(off, Math.min(off + COALESCE_MAX_BYTES, all.length)));
    }
  }

  _enqueue(chunk) {
    const len = chunk.length;
    this.inFlight++;
    this.queuedBytes += len;
    this.sendChain = this.sendChain
      .then(() => this._sendOne(chunk))
      .catch(noop)
      .then(() => {
        this.inFlight--;
        this.queuedBytes -= len;
        if (!this.closed) this._maybeFlush(false);
      });
  }

  async _sendOne(chunk) {
    // Every chunk (including those queued before `ready`) waits here, so the post-ready flush
    // always completes in order before newer chunks can claim sequence numbers.
    const sid = await this.readyPromise;
    if (!sid || this.closed || this.endSent) return;
    const seq = this.nextSeq++;
    const payload = JSON.stringify({ sessionId: sid, data: chunk.toString('base64'), sequenceNumber: seq });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await lsFetch(this.ep.lsAddress, `${RPC_BASE}/SendAudioChunk`, {
          method: 'POST',
          headers: makeLsHeaders(this.ep.csrfToken, 'application/json'),
          body: payload,
          signal: AbortSignal.timeout(6000),
        });
        await drainResponse(r);
        if (r.ok) return;
        this.chunkErrors++;
        if (r.status < 500) return; // not retryable
      } catch {
        this.chunkErrors++;
      }
      if (this.closed) return;
    }
  }

  async _drainSendChain(maxMs) {
    const deadline = Date.now() + maxMs;
    for (;;) {
      const tail = this.sendChain;
      const remaining = deadline - Date.now();
      if (remaining <= 0) return false;
      if (await raceTimeout(tail, remaining)) return false;
      if (tail === this.sendChain && this.coalesceBytes === 0) return true;
      this._maybeFlush(true);
    }
  }

  _flushReorderBuffer() {
    if (!this.reorder || this.reorder.pending.size === 0) return;
    const keys = [...this.reorder.pending.keys()].sort((a, b) => a - b);
    const wasEnd = this.endRequested;
    this.endRequested = false;
    for (const k of keys) this.pushPcm(this.reorder.pending.get(k));
    this.endRequested = wasEnd;
    this.reorder.pending.clear();
  }

  /**
   * Finalize: await ready, drain every queued/in-flight SendAudioChunk, THEN EndAudioSession with
   * the exact lastSequenceNumber, then wait up to 5 s for the second-pass `isFinal` + `complete`.
   */
  finalize({ waitMs = FINAL_WAIT_MS } = {}) {
    if (this.finalizing) return this.finalizing;
    this._flushReorderBuffer();
    this.endRequested = true;
    this.finalizing = (async () => {
      if (!this.readyReceived && !this.closed) {
        await raceTimeout(this.readyPromise, READY_TIMEOUT_MS);
      }
      if (!this.agySessionId) {
        void this.cleanup('ready_timeout');
        return { ok: false, status: 504, error: { code: 'ready_timeout', message: '语音会话在就绪前已关闭' } };
      }
      this.oddByte = null;
      this._maybeFlush(true);
      await this._drainSendChain(SEND_CHAIN_DRAIN_MAX_MS);

      if (!this.endSent && !this.closed) {
        this.endSent = true;
        try {
          const r = await lsFetch(this.ep.lsAddress, `${RPC_BASE}/EndAudioSession`, {
            method: 'POST',
            headers: makeLsHeaders(this.ep.csrfToken, 'application/json'),
            body: JSON.stringify({
              sessionId: this.agySessionId,
              ...(this.nextSeq > 0 ? { lastSequenceNumber: this.nextSeq - 1 } : {}),
            }),
            signal: AbortSignal.timeout(5000),
          });
          await drainResponse(r);
        } catch {}
      }

      let timedOut = false;
      if (!this.completed && !this.closed) {
        timedOut = await raceTimeout(this.completePromise, Math.max(0, Number(waitMs) || 0));
      }
      const text = this.getTranscript();
      if (timedOut) void this.cleanup('finalize_timeout');
      return {
        ok: true,
        text,
        completed: this.completed,
        timedOut,
        chunks: this.nextSeq,
        chunkErrors: this.chunkErrors,
        source: this.ep?.source || null,
      };
    })();
    return this.finalizing;
  }

  _sendEndOnce() {
    if (this.endSent || !this.agySessionId || !this.ep) return Promise.resolve();
    this.endSent = true;
    const ep = this.ep;
    return lsFetch(ep.lsAddress, `${RPC_BASE}/EndAudioSession`, {
      method: 'POST',
      headers: makeLsHeaders(ep.csrfToken, 'application/json'),
      body: JSON.stringify({
        sessionId: this.agySessionId,
        ...(this.nextSeq > 0 ? { lastSequenceNumber: this.nextSeq - 1 } : {}),
      }),
      signal: AbortSignal.timeout(2500),
    })
      .then(drainResponse)
      .catch(noop);
  }

  cleanup(reason = 'cleanup') {
    if (this.closed) return this.endPromise || Promise.resolve();
    this.closed = true;
    if (this.ttlTimer) {
      clearTimeout(this.ttlTimer);
      this.ttlTimer = null;
    }
    if (activeSessions.get(this.clientSid) === this) activeSessions.delete(this.clientSid);
    this.endPromise = this._sendEndOnce();
    try {
      this.ac?.abort();
    } catch {}
    this.readyResolve(null);
    this.completeResolve();
    this.coalesceParts = [];
    this.coalesceBytes = 0;
    this.emit({ type: 'closed', reason });
    return this.endPromise;
  }
}

export function createAntigravityVoiceSession(options = {}, hooks = {}) {
  return new AntigravityVoiceSession(options, hooks);
}

// ---------------------------------------------------------------------------
// HTTP SSE bridge: /_dsh/voice/agy-stream/{open,chunk,end}
// ---------------------------------------------------------------------------

/**
 * Open a real-time Server-Sent Events (SSE) bridge connected directly to
 * Antigravity LanguageServer's `StreamAudioTranscription` RPC (identical bilingual ASR engine!).
 * SSE headers are only written after the upstream `ready` frame arrived (never a premature 200).
 */
export async function openAntigravitySseStream(req, res, options = {}) {
  let headersWritten = false;
  const buffered = [];
  const writeSse = (obj) => {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    } catch {}
  };

  const session = new AntigravityVoiceSession(options, {
    allowStandby: options?.allowStandby !== false,
    onEvent: (evt) => {
      if (evt.type === 'closed') {
        if (headersWritten) {
          writeSse({ type: 'stream_end', sid: evt.sid });
          try {
            res.end();
          } catch {}
        }
        return;
      }
      if (!headersWritten) {
        buffered.push(evt);
        return;
      }
      writeSse(evt);
    },
  });

  const onClientClose = () => {
    // Let an in-progress finalize deliver its second-pass result via /end even if SSE closed.
    if (session.finalizing) return;
    void session.cleanup('client_closed');
  };
  res.once('close', onClientClose);

  const opened = await session.open();
  if (!opened.ok) {
    res.removeListener('close', onClientClose);
    if (res.destroyed || res.writableEnded) {
      return { ok: false, status: 499, error: { code: 'client_closed', message: '客户端连接已关闭' } };
    }
    return opened;
  }
  if (res.destroyed || res.writableEnded) {
    void session.cleanup('client_closed');
    return { ok: false, status: 499, error: { code: 'client_closed', message: '客户端连接已关闭' } };
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  headersWritten = true;
  writeSse({ type: 'ready', sid: session.clientSid, engine: ENGINE_ID, source: opened.source });
  for (const evt of buffered.splice(0)) writeSse(evt);
  if (session.closed) {
    writeSse({ type: 'stream_end', sid: session.clientSid });
    try {
      res.end();
    } catch {}
  }
  return { ok: true, handledSse: true, sid: session.clientSid };
}

/**
 * Push one PCM16 chunk. When the client supplies a monotonically increasing `clientSeq`
 * (e.g. `x-agy-voice-seq`), concurrent HTTP POSTs are re-ordered before sequencing.
 */
export async function pushAntigravityPcmChunk(clientSid, pcmBuf, clientSeq = null) {
  const sess = activeSessions.get(clientSid);
  if (!sess || sess.closed) {
    return { ok: false, status: 404, error: { code: 'session_not_found', message: 'streaming session expired' } };
  }
  if (!pcmBuf || pcmBuf.length === 0) {
    return { ok: true, queued: false };
  }
  const seqNum = clientSeq === null || clientSeq === undefined || clientSeq === '' ? NaN : Number(clientSeq);
  if (!Number.isInteger(seqNum) || seqNum < 0) {
    const r = sess.pushPcm(pcmBuf);
    return r.ok ? { ok: true, queued: true, ready: sess.readyReceived } : r;
  }
  if (!sess.reorder) sess.reorder = { expected: 0, pending: new Map() };
  const ro = sess.reorder;
  if (seqNum < ro.expected || ro.pending.has(seqNum)) return { ok: true, duplicate: true };
  ro.pending.set(seqNum, pcmBuf);
  while (ro.pending.has(ro.expected)) {
    const b = ro.pending.get(ro.expected);
    ro.pending.delete(ro.expected);
    ro.expected++;
    const r = sess.pushPcm(b);
    if (!r.ok) return r;
  }
  if (ro.pending.size > 64) {
    // A chunk was lost: skip the gap rather than stall forever.
    const keys = [...ro.pending.keys()].sort((a, b) => a - b);
    for (const k of keys) {
      sess.pushPcm(ro.pending.get(k));
      ro.expected = k + 1;
    }
    ro.pending.clear();
  }
  return { ok: true, queued: true, ready: sess.readyReceived };
}

export async function finalizeAntigravityStream(clientSid) {
  const sess = activeSessions.get(clientSid);
  if (!sess) {
    return { ok: true, alreadyClosed: true };
  }
  return sess.finalize();
}

// ---------------------------------------------------------------------------
// Single-shot WAV transcription (/_dsh/voice/stt)
// ---------------------------------------------------------------------------

function extractPcm16kMono(wavBuf) {
  if (!Buffer.isBuffer(wavBuf) || wavBuf.length < 12) return Buffer.alloc(0);
  if (wavBuf.toString('ascii', 0, 4) !== 'RIFF' || wavBuf.toString('ascii', 8, 12) !== 'WAVE') {
    return wavBuf.subarray(0, wavBuf.length - (wavBuf.length % 2)); // assume raw PCM16 16 kHz mono
  }
  let fmt = null;
  let data = null;
  let off = 12;
  while (off + 8 <= wavBuf.length) {
    const id = wavBuf.toString('ascii', off, off + 4);
    const size = wavBuf.readUInt32LE(off + 4);
    const start = off + 8;
    const end = Math.min(start + size, wavBuf.length);
    if (id === 'fmt ' && size >= 16) {
      fmt = {
        format: wavBuf.readUInt16LE(start),
        channels: wavBuf.readUInt16LE(start + 2),
        rate: wavBuf.readUInt32LE(start + 4),
        bits: wavBuf.readUInt16LE(start + 14),
      };
    } else if (id === 'data') {
      data = wavBuf.subarray(start, end);
      break;
    }
    off = start + size + (size % 2);
  }
  if (!data) return Buffer.alloc(0);
  if (!fmt || (fmt.channels === 1 && fmt.rate === 16000 && fmt.bits === 16)) {
    return data.subarray(0, data.length - (data.length % 2));
  }
  if (fmt.bits !== 16 || (fmt.format !== 1 && fmt.format !== 0xfffe) || fmt.channels < 1 || fmt.rate < 8000) {
    const err = new Error('unsupported WAV format (expect PCM16)');
    err.code = 'unsupported_wav_format';
    throw err;
  }
  // Downmix + anti-aliased (boxcar-prefiltered) linear resample to 16 kHz.
  const ch = fmt.channels;
  const frames = Math.floor(data.length / (2 * ch));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let acc = 0;
    for (let c = 0; c < ch; c++) acc += data.readInt16LE((i * ch + c) * 2);
    mono[i] = acc / ch;
  }
  const ratio = fmt.rate / 16000;
  const outLen = Math.floor(frames / ratio);
  const out = Buffer.alloc(outLen * 2);
  const half = ratio > 1 ? ratio / 2 : 0;
  for (let j = 0; j < outLen; j++) {
    const center = j * ratio;
    let v;
    if (half > 0) {
      const a = Math.max(0, Math.floor(center - half));
      const b = Math.min(frames - 1, Math.ceil(center + half));
      let acc = 0;
      for (let k = a; k <= b; k++) acc += mono[k];
      v = acc / (b - a + 1);
    } else {
      const i0 = Math.floor(center);
      const i1 = Math.min(frames - 1, i0 + 1);
      const f = center - i0;
      v = mono[i0] * (1 - f) + mono[i1] * f;
    }
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), j * 2);
  }
  return out;
}

/**
 * Single-shot 16kHz mono WAV transcription through Antigravity's `StreamAudioTranscription`
 * (used when `/_dsh/voice/stt` is called directly). Throws (with `err.code`) on engine failure —
 * never silently returns an empty transcript for an upstream error.
 */
export async function transcribeWavViaAntigravity(wavBuf, options = {}) {
  const pcm = extractPcm16kMono(wavBuf);
  if (pcm.length === 0) return { text: '', engine: ENGINE_ID, source: null };

  let lastError = null;
  const session = new AntigravityVoiceSession(options, {
    allowStandby: options?.allowStandby !== false,
    onEvent: (evt) => {
      if (evt.type === 'error') lastError = evt;
    },
  });
  const opened = await session.open();
  if (!opened.ok) {
    const err = new Error(opened.error?.message || 'Antigravity LS unavailable');
    err.code = opened.error?.code || 'agy_bilingual_unavailable';
    err.status = opened.status;
    throw err;
  }
  const SLICE = 6400;
  for (let off = 0; off < pcm.length; off += SLICE) {
    const r = session.pushPcm(pcm.subarray(off, Math.min(off + SLICE, pcm.length)));
    if (!r.ok) break;
  }
  const fin = await session.finalize();
  if (!fin.ok) {
    const err = new Error(fin.error?.message || 'Antigravity transcription failed');
    err.code = fin.error?.code || 'agy_transcription_failed';
    err.status = fin.status;
    throw err;
  }
  if (!fin.text && lastError) {
    const err = new Error(lastError.message || 'Antigravity transcription failed');
    err.code = lastError.code || 'agy_transcription_failed';
    throw err;
  }
  return { text: fin.text, engine: ENGINE_ID, source: opened.source, timedOut: fin.timedOut };
}

// ---------------------------------------------------------------------------
// Native WebSocket bridge: /_dsh/voice/ws (binary PCM16 frames, strictly ordered)
// ---------------------------------------------------------------------------

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data.map(toBuffer));
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(String(data ?? ''), 'utf8');
}

/**
 * Attach a `ws`-compatible socket (on('message', (data, isBinary)), send, close, readyState).
 * Client -> server: JSON {type:'open', preCursorText, postCursorText, context, silenceDurationMs,
 *   languageCodes, languageCodesExplicit}, binary PCM16 16 kHz mono frames, JSON {type:'end'}.
 * Server -> client: {type:'ready', sid, engine, source}, {type:'transcription', text, isFinal},
 *   {type:'go_away'}, {type:'complete', text}, {type:'error', code, message}.
 */
export function attachAntigravityVoiceWebSocket(ws, req) {
  let session = null;
  let sockClosed = false;
  let lastTouch = 0;
  const preOpen = [];
  let preOpenBytes = 0;
  void req;

  const send = (obj) => {
    if (sockClosed || ws.readyState !== 1) return;
    try {
      ws.send(JSON.stringify(obj));
    } catch {}
  };
  const touch = () => {
    const now = Date.now();
    if (now - lastTouch > 1000) {
      lastTouch = now;
      safeTouchStandby();
    }
  };

  const startSession = async (msg) => {
    const prev = session;
    if (prev && !prev.closed && !prev.finalizing) void prev.cleanup('reopened');
    const state = { completeSent: false };
    const s = new AntigravityVoiceSession(
      {
        preCursorText: msg.preCursorText,
        postCursorText: msg.postCursorText,
        context: msg.context,
        silenceDurationMs: msg.silenceDurationMs,
        languageCodes: msg.languageCodes,
        languageCodesExplicit: msg.languageCodesExplicit,
      },
      {
        allowStandby: msg.allowStandby !== false,
        onEvent: (evt) => {
          switch (evt.type) {
            case 'transcription':
              send({ type: 'transcription', text: evt.text, isFinal: evt.isFinal, sid: evt.sid });
              break;
            case 'go_away':
              send({ type: 'go_away', sid: evt.sid });
              break;
            case 'complete':
              if (!state.completeSent) {
                state.completeSent = true;
                send({ type: 'complete', text: evt.text || '', sid: evt.sid });
              }
              break;
            case 'error':
              send({ type: 'error', code: evt.code, message: evt.message, sid: evt.sid });
              break;
            default:
              break;
          }
        },
      }
    );
    s.wsState = state;
    session = s;
    for (const b of preOpen.splice(0)) s.pushPcm(b);
    preOpenBytes = 0;
    const opened = await s.open();
    if (!opened.ok) {
      if (session === s) session = null;
      if (opened.error?.code !== 'session_closed' || session === null) {
        send({ type: 'error', code: opened.error?.code || 'open_failed', message: opened.error?.message || '', status: opened.status });
      }
      return;
    }
    if (session !== s || s.closed) return;
    send({ type: 'ready', sid: s.clientSid, engine: ENGINE_ID, source: opened.source });
  };

  const endSession = async () => {
    const s = session;
    if (!s) {
      send({ type: 'complete', text: '', empty: true });
      return;
    }
    const fin = await s.finalize();
    if (!fin.ok) send({ type: 'error', code: fin.error?.code || 'finalize_failed', message: fin.error?.message || '', sid: s.clientSid });
    if (!s.wsState.completeSent) {
      s.wsState.completeSent = true;
      send({ type: 'complete', text: fin.text || '', timedOut: Boolean(fin.timedOut), sid: s.clientSid });
    }
  };

  ws.on('message', (data, isBinary) => {
    const binary = typeof isBinary === 'boolean' ? isBinary : typeof data !== 'string';
    if (binary) {
      const buf = toBuffer(data);
      if (buf.length === 0) return;
      if (buf.length > MAX_WS_FRAME_BYTES) {
        send({ type: 'error', code: 'frame_too_large', message: '音频帧过大' });
        return;
      }
      touch();
      if (session && !session.closed) {
        const r = session.pushPcm(buf);
        if (!r.ok && r.error?.code === 'queue_full') send({ type: 'error', code: 'queue_full', message: r.error.message });
        return;
      }
      if (!session && preOpenBytes + buf.length <= MAX_WS_PREOPEN_BYTES) {
        preOpen.push(Buffer.from(buf));
        preOpenBytes += buf.length;
      }
      return;
    }
    let msg;
    try {
      msg = JSON.parse(toBuffer(data).toString('utf8'));
    } catch {
      send({ type: 'error', code: 'bad_json', message: '无效的控制消息' });
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    touch();
    switch (msg.type) {
      case 'open':
        void startSession(msg).catch(() => send({ type: 'error', code: 'internal_error', message: '语音会话启动失败' }));
        break;
      case 'end':
        void endSession().catch(() => send({ type: 'error', code: 'internal_error', message: '语音会话结束失败' }));
        break;
      case 'cancel':
      case 'abort':
        if (session) void session.cleanup('client_cancel');
        session = null;
        break;
      case 'ping':
        send({ type: 'pong', t: msg.t ?? Date.now() });
        break;
      default:
        break;
    }
  });

  const onSockClose = () => {
    if (sockClosed) return;
    sockClosed = true;
    preOpen.length = 0;
    const s = session;
    session = null;
    if (s && !s.closed && !s.finalizing) void s.cleanup('client_closed');
  };
  ws.on('close', onSockClose);
  ws.on('error', onSockClose);
}
