#!/usr/bin/env node
/**
 * Parallel Workbench — Local Loopback-Locked HTTP + Multiplexed SSE Server
 *
 * Security Fence (DSH model):
 *   - Strictly bound to loopback (`127.0.0.1` by default; hard-refuses any non-loopback host).
 *   - Ephemeral 32-byte `launchToken` + 32-byte `hmacSecret` generated per boot.
 *   - `GET /?token=<launchToken>` performs timing-safe verification, issues `wb_auth`
 *     (`HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000`) and 303-redirects to clean `/`
 *     (stripping token, setting `Referrer-Policy: no-referrer`).
 *   - Every `/api/*` endpoint enforces loopback socket + loopback Host + same-origin Origin
 *     + `Sec-Fetch-Site !== 'cross-site'` + valid signed `wb_auth` cookie.
 *   - `GET /healthz` never leaks secrets or tokens.
 *   - Strict Anti-CoT-Contamination: strips `<think>`/`<reasoning>`/`<thought>` before
 *     persisting clean answer history or forking sessions.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import {
  normalizeSafeDir,
  inspectWorkspace,
  createWorktreeSandbox,
  removeWorktreeSandbox,
  getWorkspaceDiff,
  discardWorkspaceFile,
  listWorkspaceFiles,
  WORKTREES_ROOT,
} from './sandbox.mjs';
import { buildModelCatalogSnapshot, streamTurn } from './engines.mjs';
import { syncSharedPluginsForWorkbuddy } from './shared_plugins.mjs';
import {
  getExternalProvidersPublic,
  updateWorkbuddyQuota,
  saveExternalProvider,
  testExternalProvider,
  deleteExternalProvider,
} from '../bin/external_providers.mjs';
import { collectUsageSnapshot, STATE_DIR } from '../bin/usage_aggregator.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const RUNTIME_FILE = path.join(STATE_DIR, 'workbench_runtime.json');
const SESSIONS_FILE = path.join(STATE_DIR, 'workbench_sessions.json');
const PERSONAS_FILE = path.join(STATE_DIR, 'workbench_personas.json');
const USAGE_SNAPSHOT_FILE = path.join(STATE_DIR, 'usage_snapshot.json');
const SERVER_LOG_FILE = path.join(STATE_DIR, 'workbench_server.log');

const MAX_BODY_BYTES = 12 * 1024 * 1024; // 12 MB (supports pasted screenshots / images)
const COOKIE_NAME = 'wb_auth';
const COOKIE_MAX_AGE_SEC = 2592000; // 30 days
const MAX_SESSIONS = 60;
const MAX_MESSAGES_PER_SESSION = 160;
const ALLOWED_SANDBOX_MODES = new Set(['pure_llm', 'read_only', 'workspace_write', 'git_worktree']);
const ALLOWED_EFFORTS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
const LOOPBACK_BIND_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
const LOOPBACK_REMOTE_ADDRS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

const OPEN_PATH_BLOCKED_SEGMENTS = [
  '.agent-vault',
  '.secrets',
  'login data',
  'cookies',
  'web data',
  'local state',
];

// ============================================================================
// CLI Arguments & Loopback Host Enforcement
// ============================================================================

function parseCliArgs(argv) {
  let host = process.env.WORKBENCH_HOST ? String(process.env.WORKBENCH_HOST).trim() : '127.0.0.1';
  let port = process.env.WORKBENCH_PORT ? Number(process.env.WORKBENCH_PORT) : 3095;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      port = Number(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      port = Number(arg.slice('--port='.length));
    } else if (arg === '--host' && argv[i + 1]) {
      host = String(argv[++i]).trim();
    } else if (arg.startsWith('--host=')) {
      host = String(arg.slice('--host='.length)).trim();
    }
  }

  const normalizedHost = host.toLowerCase();
  if (!LOOPBACK_BIND_HOSTS.has(normalizedHost)) {
    throw new Error(
      `[SECURITY FENCE] Refusing non-loopback bind host "${host}". Parallel Workbench may ONLY bind to 127.0.0.1 / ::1 / localhost.`
    );
  }
  const bindHost = normalizedHost === 'localhost' ? '127.0.0.1' : normalizedHost;

  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    throw new Error(`Invalid --port value "${port}". Must be an integer in 1024..65535.`);
  }

  return { host: bindHost, port };
}

const { host: BIND_HOST, port: SERVER_PORT } = parseCliArgs(process.argv.slice(2));

// Boot-time cryptographic secrets (never logged, never exposed to /healthz or /api/*)
const LAUNCH_TOKEN = crypto.randomBytes(32).toString('hex');
const HMAC_SECRET = crypto.randomBytes(32);
const STARTED_AT_MS = Date.now();
const STARTED_AT_ISO = new Date(STARTED_AT_MS).toISOString();

// ============================================================================
// Safe Logging & Atomic JSON Persistence
// ============================================================================

function logServer(level, msg) {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const line = `[${new Date().toISOString()}] [${level}] ${String(msg || '').slice(0, 1000)}\n`;
    fs.appendFileSync(SERVER_LOG_FILE, line, 'utf8');
  } catch {
    // non-fatal
  }
}

function writeJsonAtomic(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.tmp-${process.pid}-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup failure
    }
    throw err;
  }
}

function readJsonSafe(targetPath, fallback = null) {
  try {
    if (!fs.existsSync(targetPath)) return fallback;
    const raw = fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

// ============================================================================
// Security Fence: Timing-Safe Token, HMAC Cookie, Loopback Origin/Host Checks
// ============================================================================

function timingSafeEqualStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyLaunchToken(candidate) {
  return timingSafeEqualStr(String(candidate || '').trim(), LAUNCH_TOKEN);
}

function signAuthCookieValue(maxAgeSec = COOKIE_MAX_AGE_SEC) {
  const exp = Math.floor(Date.now() / 1000) + maxAgeSec;
  const payload = `v1.${exp}`;
  const sig = crypto.createHmac('sha256', HMAC_SECRET).update(payload).digest('hex');
  return `${payload}.${sig}`;
}

function verifyAuthCookieValue(cookieVal) {
  if (typeof cookieVal !== 'string' || !cookieVal) return false;
  const parts = cookieVal.split('.');
  if (parts.length !== 3) return false;
  const [ver, expStr, sig] = parts;
  if (ver !== 'v1') return false;
  if (!/^\d{9,12}$/.test(expStr)) return false;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp <= Math.floor(Date.now() / 1000)) return false;
  const expected = crypto.createHmac('sha256', HMAC_SECRET).update(`${ver}.${expStr}`).digest('hex');
  return timingSafeEqualStr(sig, expected);
}

function parseCookies(cookieHeader) {
  const out = {};
  if (typeof cookieHeader !== 'string' || !cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

function hasValidAuthCookie(req) {
  const cookies = parseCookies(req.headers.cookie || '');
  return verifyAuthCookieValue(cookies[COOKIE_NAME]);
}

function isLoopbackRemote(req) {
  const addr = String(req.socket?.remoteAddress || '').trim();
  return LOOPBACK_REMOTE_ADDRS.has(addr);
}

function isLoopbackHostHeader(hostHeader, expectedPort) {
  const h = String(hostHeader || '').trim().toLowerCase();
  if (!h) return false;
  const match = h.match(/^(127\.0\.0\.1|localhost|\[::1\])(?::(\d+))?$/);
  if (!match) return false;
  if (match[2] && Number(match[2]) !== expectedPort) return false;
  return true;
}

function isValidSameOriginHeader(originHeader, expectedPort) {
  if (!originHeader) return true; // Origin is optional on same-origin GETs
  try {
    const parsed = new URL(String(originHeader));
    if (parsed.protocol !== 'http:') return false;
    const hn = parsed.hostname.toLowerCase();
    if (hn !== '127.0.0.1' && hn !== 'localhost' && hn !== '::1' && hn !== '[::1]') return false;
    const p = parsed.port ? Number(parsed.port) : 80;
    return p === expectedPort;
  } catch {
    return false;
  }
}

function validateApiSecurity(req, res) {
  if (!isLoopbackRemote(req)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden: non-loopback client address' });
    return false;
  }
  if (!isLoopbackHostHeader(req.headers.host, SERVER_PORT)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden: non-loopback Host header' });
    return false;
  }
  if (req.headers.origin && !isValidSameOriginHeader(req.headers.origin, SERVER_PORT)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden: cross-origin request rejected' });
    return false;
  }
  const secFetchSite = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (secFetchSite === 'cross-site') {
    sendJson(res, 403, { ok: false, error: 'Forbidden: cross-site Sec-Fetch-Site rejected' });
    return false;
  }
  if (!hasValidAuthCookie(req)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized: missing or expired wb_auth cookie' });
    return false;
  }
  return true;
}

// ============================================================================
// Anti-CoT-Contamination & Sanitization
// ============================================================================

const COT_BLOCK_RE = /<(think|thinking|reasoning|thought|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi;
const COT_UNCLOSED_RE = /<(think|thinking|reasoning|thought|analysis)\b[^>]*>[\s\S]*$/gi;
const COT_ORPHAN_CLOSE_RE = /<\/(think|thinking|reasoning|thought|analysis)>/gi;

function stripCotTags(text) {
  let clean = String(text ?? '');
  if (!clean) return '';
  clean = clean.replace(COT_BLOCK_RE, '');
  clean = clean.replace(COT_UNCLOSED_RE, '');
  clean = clean.replace(COT_ORPHAN_CLOSE_RE, '');
  return clean.replace(/\n{3,}/g, '\n\n').trim();
}

// ============================================================================
// Built-in Personas & Persistence
// ============================================================================

const BUILTIN_PERSONAS = [
  {
    id: 'default',
    name: '默认工程助手',
    description: '务实高效的日常软件工程协作助手，感知当前工作区目录并严格遵守沙箱边界。',
    builtin: true,
    prompt:
      '你是运行在 Parallel Workbench 中的高水准软件工程助手。当前工作区目录为：{{cwd}}。\n' +
      '请保持回答准确、结构清晰、直奔主题；涉及文件修改或命令时先确认路径与边界，严禁编造不存在的文件或执行结果。',
  },
  {
    id: 'architect',
    name: '深度架构审校',
    description: '资深系统架构师视角，聚焦边界条件、并发安全、不变量与取舍分析。',
    builtin: true,
    prompt:
      '你是资深系统架构师与代码审校专家，当前审校工作区：{{cwd}}。\n' +
      '请优先审视接口契约、数据一致性、并发竞态、安全边界与失败恢复路径；给出具体到文件/模块的证据和可验证的改进方案，避免泛泛而谈。',
  },
  {
    id: 'fast',
    name: '简洁极速答疑',
    description: '零废话直给结论、命令或最小代码片段，适合快速排障与查疑。',
    builtin: true,
    prompt:
      '你是极速技术答疑助手（工作区：{{cwd}}）。\n' +
      '直接给出最终结论、精准命令或最小可运行补丁；除非必要，不做冗长铺垫。',
  },
  {
    id: 'bilingual',
    name: '中英技术写作',
    description: '高质量中英文技术文档、PR 描述、设计方案与简历润色专家。',
    builtin: true,
    prompt:
      '你是中英双语技术写作与工程文档专家（工作区：{{cwd}}）。\n' +
      '输出讲究清晰的信息层级、准确的中英文专业术语与克制干练的表达；支持按需提供中英对照或润色版本。',
  },
];

let personasCache = null;

function loadPersonas() {
  if (personasCache) return personasCache;
  const raw = readJsonSafe(PERSONAS_FILE, null);
  const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.personas) ? raw.personas : [];

  const byId = new Map();
  if (arr.length === 0) {
    for (const bp of BUILTIN_PERSONAS) byId.set(bp.id, { ...bp });
  } else {
    for (const p of arr) {
      if (!p || typeof p.id !== 'string' || !p.id.trim()) continue;
      const id = p.id.trim();
      byId.set(id, {
        id,
        name: String(p.name || id).trim().slice(0, 60),
        description: String(p.description || '').trim().slice(0, 200),
        prompt: String(p.prompt || '').trim(),
        builtin: Boolean(p.builtin || BUILTIN_PERSONAS.some((b) => b.id === id)),
        updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : new Date().toISOString(),
      });
    }
    // Guarantee the 4 built-in defaults exist at least for 'default', and seed any missing built-ins on first boot
    if (!byId.has('default')) {
      byId.set('default', { ...BUILTIN_PERSONAS[0] });
    }
  }

  personasCache = Array.from(byId.values());
  if (!fs.existsSync(PERSONAS_FILE)) {
    try {
      writeJsonAtomic(PERSONAS_FILE, personasCache);
    } catch {
      // ignore
    }
  }
  return personasCache;
}

function savePersonas(list) {
  personasCache = list;
  writeJsonAtomic(PERSONAS_FILE, personasCache);
  return personasCache;
}

function renderPersonaPrompt(personaId, session) {
  const personas = loadPersonas();
  const persona = personas.find((p) => p.id === personaId) || personas.find((p) => p.id === 'default') || BUILTIN_PERSONAS[0];
  const cwd = session?.cwd || getDefaultCwd();
  const branch = session?.branch || '';
  const sandboxMode = session?.sandboxMode || 'read_only';
  return String(persona?.prompt || '')
    .replace(/\{\{\s*cwd\s*\}\}/gi, cwd)
    .replace(/\{\{\s*branch\s*\}\}/gi, branch)
    .replace(/\{\{\s*sandboxMode\s*\}\}/gi, sandboxMode)
    .trim();
}

// ============================================================================
// Sessions Store & Runtime In-Memory Maps
// ============================================================================

let sessionsCache = null;

/** @type {Map<string, { abortController: AbortController, runId: string, startedAt: number, partialText: string, partialThinking: string, toolCalls: any[], statusText: string, modelRef: string, steered: boolean, userAborted: boolean }>} */
const activeRuns = new Map();

/** @type {Map<string, Array<{ id: string, prompt: string, attachments: any[], modelRef?: string, effort?: string, sandboxMode?: string, personaId?: string, createdAt: string }>>} */
const queuedPrompts = new Map();

/** @type {Set<http.ServerResponse>} */
const sseClients = new Set();

function getDefaultCwd() {
  const scratch = path.join(os.homedir(), '.gemini', 'antigravity', 'scratch');
  try {
    fs.mkdirSync(scratch, { recursive: true });
  } catch {
    // ignore
  }
  const norm = normalizeSafeDir(scratch);
  if (norm.valid) return norm.path;
  return os.homedir();
}

function flattenModelCatalog(cat) {
  if (!cat || typeof cat !== 'object') return [];
  if (Array.isArray(cat.workbuddy) || Array.isArray(cat.codex) || Array.isArray(cat.external)) {
    return [
      ...(Array.isArray(cat.workbuddy) ? cat.workbuddy : []),
      ...(Array.isArray(cat.codex) ? cat.codex : []),
      ...(Array.isArray(cat.external) ? cat.external : []),
    ];
  }
  if (Array.isArray(cat.models)) return cat.models;
  if (Array.isArray(cat.items)) return cat.items;
  if (Array.isArray(cat.groups)) return cat.groups.flatMap((g) => g.models || g.items || []);
  return [];
}

function getDefaultModelRef() {
  try {
    const cat = buildModelCatalogSnapshot();
    if (cat?.defaultModelRef) return cat.defaultModelRef;
    const flat = flattenModelCatalog(cat);
    const preferred =
      flat.find((m) => m && m.available !== false && m.ref === 'workbuddy:deepseek-v4-pro') ||
      flat.find((m) => m && m.available !== false && m.featured && (m.ref || m.modelRef || m.id)) ||
      flat.find((m) => m && m.available !== false && (m.ref || m.modelRef || m.id));
    if (preferred) return preferred.ref || preferred.modelRef || preferred.id;
  } catch {
    // fallback below
  }
  return 'workbuddy:deepseek-v4-pro';
}

function resolveModelLabelFromCatalog(modelRef) {
  const ref = String(modelRef || '').trim();
  if (!ref) return 'AI';
  try {
    const cat = buildModelCatalogSnapshot();
    const flat = flattenModelCatalog(cat);
    const found = flat.find((m) => m && (m.ref === ref || m.modelRef === ref || m.id === ref));
    if (found) {
      return found.displayLabel || found.fullLabel || found.label || found.name || ref;
    }
  } catch {
    // fallback below
  }
  return ref;
}

function normalizeSessionRecord(raw) {
  const now = new Date().toISOString();
  const s = raw && typeof raw === 'object' ? raw : {};
  const id = typeof s.id === 'string' && s.id.trim()
    ? s.id.trim()
    : `wb-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const sandboxMode = ALLOWED_SANDBOX_MODES.has(s.sandboxMode) ? s.sandboxMode : 'read_only';
  const effort = ALLOWED_EFFORTS.has(s.effort) ? s.effort : 'medium';
  const messages = Array.isArray(s.messages) ? s.messages.slice(-MAX_MESSAGES_PER_SESSION) : [];

  return {
    id,
    title: String(s.title || '新工作区对话').trim().slice(0, 80) || '新工作区对话',
    cwd: typeof s.cwd === 'string' && s.cwd.trim() ? s.cwd.trim() : getDefaultCwd(),
    repoRoot: typeof s.repoRoot === 'string' ? s.repoRoot.trim() : '',
    worktreePath: typeof s.worktreePath === 'string' ? s.worktreePath.trim() : '',
    branch: typeof s.branch === 'string' ? s.branch.trim() : '',
    sandboxMode,
    modelRef: typeof s.modelRef === 'string' && s.modelRef.trim() ? s.modelRef.trim() : getDefaultModelRef(),
    effort,
    personaId: typeof s.personaId === 'string' && s.personaId.trim() ? s.personaId.trim() : 'default',
    messages,
    nativeSessionIds: s.nativeSessionIds && typeof s.nativeSessionIds === 'object' && !Array.isArray(s.nativeSessionIds)
      ? { ...s.nativeSessionIds }
      : {},
    lastEngineKey: typeof s.lastEngineKey === 'string' ? s.lastEngineKey : '',
    lastSandboxMode: typeof s.lastSandboxMode === 'string' ? s.lastSandboxMode : '',
    createdAt: typeof s.createdAt === 'string' && s.createdAt ? s.createdAt : now,
    updatedAt: typeof s.updatedAt === 'string' && s.updatedAt ? s.updatedAt : now,
  };
}

function loadSessions() {
  if (sessionsCache) return sessionsCache;
  const raw = readJsonSafe(SESSIONS_FILE, null);
  const arr = Array.isArray(raw) ? raw : Array.isArray(raw?.sessions) ? raw.sessions : [];
  sessionsCache = arr
    .filter((x) => x && typeof x === 'object')
    .slice(0, MAX_SESSIONS)
    .map(normalizeSessionRecord);
  if (!fs.existsSync(SESSIONS_FILE)) {
    try {
      writeJsonAtomic(SESSIONS_FILE, sessionsCache);
    } catch {
      // ignore
    }
  }
  return sessionsCache;
}

function saveSessions() {
  const list = loadSessions().slice(0, MAX_SESSIONS);
  for (const s of list) {
    if (Array.isArray(s.messages) && s.messages.length > MAX_MESSAGES_PER_SESSION) {
      s.messages = s.messages.slice(-MAX_MESSAGES_PER_SESSION);
    }
  }
  sessionsCache = list;
  writeJsonAtomic(SESSIONS_FILE, sessionsCache);
  return sessionsCache;
}

function findSession(id) {
  return loadSessions().find((s) => s.id === id) || null;
}

function decorateSession(session) {
  const run = activeRuns.get(session.id) || null;
  const queue = queuedPrompts.get(session.id) || [];
  return {
    ...session,
    running: Boolean(run),
    runId: run ? run.runId : null,
    activeRun: run
      ? {
          runId: run.runId,
          startedAt: run.startedAt,
          modelRef: run.modelRef,
          partialText: run.partialText,
          partialThinking: run.partialThinking,
          toolCalls: run.toolCalls,
          statusText: run.statusText,
        }
      : null,
    queue,
  };
}

function isDefaultSessionTitle(title) {
  const t = String(title || '').trim();
  return !t || t === '新工作区对话' || t === '新平行对话' || t === 'New Session' || /^新对话\s*\d*$/.test(t);
}

// ============================================================================
// Multiplexed SSE Bus (Multi-Window Live Sync)
// ============================================================================

function broadcast(eventName, payload) {
  if (sseClients.size === 0) return;
  let frame;
  try {
    frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  } catch (err) {
    logServer('ERROR', `SSE serialize failed for ${eventName}: ${err?.message || err}`);
    return;
  }
  for (const client of Array.from(sseClients)) {
    try {
      if (client.writableEnded || client.destroyed) {
        sseClients.delete(client);
        continue;
      }
      client.write(frame);
    } catch {
      sseClients.delete(client);
    }
  }
}

const sseKeepaliveTimer = setInterval(() => {
  if (sseClients.size === 0) return;
  for (const client of Array.from(sseClients)) {
    try {
      if (client.writableEnded || client.destroyed) {
        sseClients.delete(client);
        continue;
      }
      client.write(': ping\n\n');
    } catch {
      sseClients.delete(client);
    }
  }
}, 15000);
sseKeepaliveTimer.unref();

// ============================================================================
// Cached Usage Snapshot Helper
// ============================================================================

async function getUsageSnapshotSmart({ forceRefresh = false } = {}) {
  if (!forceRefresh) {
    const cached = readJsonSafe(USAGE_SNAPSHOT_FILE, null);
    if (cached && cached.fetchedAt) {
      const ageMs = Date.now() - Date.parse(cached.fetchedAt);
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < 30000) {
        return cached;
      }
    }
  }
  try {
    return await collectUsageSnapshot({ persist: true });
  } catch (err) {
    logServer('WARN', `collectUsageSnapshot failed: ${err?.message || err}`);
    return readJsonSafe(USAGE_SNAPSHOT_FILE, null);
  }
}

// ============================================================================
// Attachments Normalization & Turn Execution Engine
// ============================================================================

function sanitizeAttachments(rawAttachments) {
  if (!Array.isArray(rawAttachments)) return [];
  const out = [];
  for (const att of rawAttachments.slice(0, 12)) {
    if (!att || typeof att !== 'object') continue;
    const type = att.type === 'image' ? 'image' : 'file';
    if (type === 'image') {
      const dataUrl = typeof att.dataUrl === 'string' ? att.dataUrl.trim() : '';
      if (!dataUrl || !/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(dataUrl)) {
        continue;
      }
      out.push({
        type: 'image',
        name: String(att.name || 'image.png').trim().slice(0, 120),
        dataUrl,
      });
    } else {
      const relPath = String(att.path || att.name || '').trim().replace(/\\/g, '/');
      if (!relPath || relPath.includes('..')) continue;
      out.push({
        type: 'file',
        path: relPath.slice(0, 400),
        name: String(att.name || path.basename(relPath)).trim().slice(0, 120),
      });
    }
  }
  return out;
}

function buildCleanHistoryForEngine(messages) {
  const out = [];
  for (const m of messages || []) {
    if (!m || m.error) continue;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const cleanText = m.role === 'assistant' ? stripCotTags(m.text) : String(m.text || '').trim();
    if (!cleanText && !(Array.isArray(m.attachments) && m.attachments.length > 0)) continue;
    out.push({
      id: m.id,
      role: m.role,
      text: cleanText,
      content: cleanText,
      modelRef: m.modelRef || '',
      modelLabel: m.modelLabel || '',
      attachments: m.role === 'user' && Array.isArray(m.attachments) ? m.attachments : [],
      createdAt: m.createdAt || '',
    });
  }
  return out;
}

function createTurnUserMessage(prompt, attachments, modelRef) {
  return {
    id: `msg-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    role: 'user',
    text: prompt,
    attachments: attachments.map((a) =>
      a.type === 'image'
        ? { type: 'image', name: a.name, dataUrl: a.dataUrl }
        : { type: 'file', path: a.path, name: a.name }
    ),
    modelRef,
    createdAt: new Date().toISOString(),
  };
}

function startSessionRun(session, payload) {
  const prompt = String(payload.prompt || '').trim();
  const attachments = sanitizeAttachments(payload.attachments);
  if (!prompt && attachments.length === 0) {
    throw new Error('消息内容与附件不能同时为空。');
  }

  // Apply optional per-send overrides
  let modelChanged = false;
  const prevModelRef = session.modelRef;
  if (typeof payload.modelRef === 'string' && payload.modelRef.trim() && payload.modelRef.trim() !== session.modelRef) {
    session.modelRef = payload.modelRef.trim();
    modelChanged = true;
  }
  if (typeof payload.effort === 'string' && ALLOWED_EFFORTS.has(payload.effort)) {
    session.effort = payload.effort;
  }
  if (typeof payload.personaId === 'string' && payload.personaId.trim()) {
    session.personaId = payload.personaId.trim();
  }
  if (typeof payload.sandboxMode === 'string' && ALLOWED_SANDBOX_MODES.has(payload.sandboxMode)) {
    if (payload.sandboxMode === 'git_worktree' && !session.worktreePath) {
      const wt = createWorktreeSandbox(session.repoRoot || session.cwd, session.id);
      session.cwd = wt.worktreePath;
      session.repoRoot = wt.repoRoot;
      session.worktreePath = wt.worktreePath;
      session.branch = wt.branch;
    }
    session.sandboxMode = payload.sandboxMode;
  }

  if (modelChanged && session.messages.length > 0) {
    const newLabel = resolveModelLabelFromCatalog(session.modelRef);
    session.messages.push({
      id: `sys-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      role: 'system',
      kind: 'model_switch',
      text: `已切换模型 -> ${newLabel}`,
      modelRef: session.modelRef,
      prevModelRef,
      createdAt: new Date().toISOString(),
    });
  }

  if (isDefaultSessionTitle(session.title) && prompt) {
    const firstLine = prompt.split(/\r?\n/)[0].replace(/\s+/g, ' ').trim();
    if (firstLine) {
      session.title = firstLine.slice(0, 42) + (firstLine.length > 42 ? '…' : '');
    }
  }

  // Capture clean CoT-stripped prior history BEFORE appending current user message
  const priorCleanHistory = buildCleanHistoryForEngine(session.messages);

  const userMessage = createTurnUserMessage(prompt, attachments, session.modelRef);
  session.messages.push(userMessage);
  session.updatedAt = new Date().toISOString();
  saveSessions();

  const runId = `run-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  const abortController = new AbortController();
  const runState = {
    abortController,
    runId,
    startedAt: Date.now(),
    partialText: '',
    partialThinking: '',
    toolCalls: [],
    statusText: '正在连接模型引擎…',
    modelRef: session.modelRef,
    steered: false,
    userAborted: false,
  };
  activeRuns.set(session.id, runState);

  broadcast('session_updated', { session: decorateSession(session) });
  broadcast('stream_status', {
    sessionId: session.id,
    runId,
    status: runState.statusText,
    modelRef: session.modelRef,
  });

  // Launch asynchronous streaming execution (never blocks HTTP response)
  void executeSessionRunAsync(session, runState, {
    prompt,
    attachments,
    priorCleanHistory,
  });

  return { runId, userMessage };
}

async function executeSessionRunAsync(session, runState, { prompt, attachments, priorCleanHistory }) {
  const { runId, abortController } = runState;
  const sessionId = session.id;
  const systemPrompt = renderPersonaPrompt(session.personaId, session);

  const handleEngineEvent = (ev) => {
    if (!ev || typeof ev !== 'object') return;
    if (abortController.signal.aborted) return;

    const type = String(ev.type || '').toLowerCase();
    if (type === 'text_delta' || type === 'delta' || type === 'text') {
      const delta = String(ev.delta ?? ev.text ?? '');
      if (!delta) return;
      runState.partialText += delta;
      broadcast('stream_delta', {
        sessionId,
        runId,
        delta,
        text: runState.partialText,
      });
      return;
    }

    if (type === 'thinking_delta' || type === 'thinking' || type === 'reasoning' || type === 'reasoning_delta') {
      const delta = String(ev.delta ?? ev.thinking ?? ev.text ?? '');
      if (!delta) return;
      runState.partialThinking += delta;
      broadcast('stream_thinking', {
        sessionId,
        runId,
        delta,
        thinking: runState.partialThinking,
      });
      return;
    }

    if (
      type === 'tool_start' ||
      type === 'tool_end' ||
      type === 'tool' ||
      type === 'tool_use' ||
      type === 'tool_call' ||
      type === 'tool_result'
    ) {
      const toolId = String(ev.id || ev.callId || `tool-${runState.toolCalls.length + 1}`);
      const existingIdx = runState.toolCalls.findIndex((t) => t.id === toolId);
      const isEnd = type === 'tool_end' || type === 'tool_result';
      const defaultStatus = isEnd ? (ev.isError ? 'error' : 'done') : 'running';
      const inputStr =
        ev.input !== undefined
          ? typeof ev.input === 'string'
            ? ev.input
            : JSON.stringify(ev.input)
          : existingIdx >= 0
            ? runState.toolCalls[existingIdx].input
            : '';
      const entry = {
        id: toolId,
        name: String(ev.name || ev.tool || (existingIdx >= 0 ? runState.toolCalls[existingIdx].name : 'tool')),
        status: String(ev.status || defaultStatus),
        isError: Boolean(ev.isError),
        summary: String(
          ev.summary || ev.detail || ev.command || ev.path || inputStr || (existingIdx >= 0 ? runState.toolCalls[existingIdx].summary : '')
        ).slice(0, 400),
        input: inputStr ? String(inputStr).slice(0, 1200) : '',
        output: ev.output !== undefined ? String(ev.output).slice(0, 2000) : existingIdx >= 0 ? runState.toolCalls[existingIdx].output : undefined,
        updatedAt: new Date().toISOString(),
      };
      if (existingIdx >= 0) {
        runState.toolCalls[existingIdx] = entry;
      } else {
        runState.toolCalls.push(entry);
      }
      broadcast('stream_tool', {
        sessionId,
        runId,
        tool: entry,
        toolCalls: runState.toolCalls,
      });
      return;
    }

    if (type === 'status' || type === 'progress') {
      const status = String(ev.detail || ev.status || ev.message || ev.text || ev.phase || '').trim();
      if (!status) return;
      runState.statusText = status;
      broadcast('stream_status', {
        sessionId,
        runId,
        phase: String(ev.phase || ''),
        status,
        detail: String(ev.detail || status),
      });
      return;
    }

    if (type === 'session_id' || type === 'native_session') {
      if (ev.key && ev.value) {
        session.nativeSessionIds = { ...(session.nativeSessionIds || {}), [String(ev.key)]: String(ev.value) };
      }
    }
  };

  let shouldAutoDequeue = true;

  try {
    const result = await streamTurn({
      session,
      sessionId,
      runId,
      modelRef: session.modelRef,
      effort: session.effort,
      sandboxMode: session.sandboxMode,
      cwd: session.cwd,
      prompt,
      attachments,
      personaPrompt: systemPrompt,
      systemPrompt,
      history: priorCleanHistory,
      messages: priorCleanHistory,
      nativeSessionIds: { ...(session.nativeSessionIds || {}) },
      signal: abortController.signal,
      onEvent: handleEngineEvent,
      onDelta: handleEngineEvent,
    });

    if (abortController.signal.aborted) {
      throw Object.assign(new Error('Aborted'), { name: 'AbortError' });
    }

    // Persist native session IDs + engine/sandbox markers returned by engines.mjs (for warm CLI resume)
    if (result && typeof result === 'object') {
      if (result.nativeSessionIds && typeof result.nativeSessionIds === 'object') {
        session.nativeSessionIds = { ...(session.nativeSessionIds || {}), ...result.nativeSessionIds };
      }
      if (result.nativeSessionKey && result.nativeSessionId) {
        session.nativeSessionIds = {
          ...(session.nativeSessionIds || {}),
          [String(result.nativeSessionKey)]: String(result.nativeSessionId),
        };
      }
      if (result.engine && result.nativeSessionId) {
        session.nativeSessionIds = {
          ...(session.nativeSessionIds || {}),
          [String(result.engine)]: String(result.nativeSessionId),
        };
      }
      if (result.wbSessionId) {
        session.nativeSessionIds = { ...(session.nativeSessionIds || {}), workbuddy: String(result.wbSessionId) };
      }
      if (result.codexThreadId) {
        session.nativeSessionIds = { ...(session.nativeSessionIds || {}), codex: String(result.codexThreadId) };
      }
    }
    session.lastEngineKey = session.modelRef;
    session.lastSandboxMode = session.sandboxMode;

    const rawAnswer =
      typeof result?.text === 'string' && result.text.length > 0
        ? result.text
        : typeof result?.answer === 'string' && result.answer.length > 0
          ? result.answer
          : runState.partialText;

    const cleanText = stripCotTags(rawAnswer);
    const thinking = String(result?.thinking ?? runState.partialThinking ?? '').trim().slice(0, 24000);
    const toolCalls = Array.isArray(result?.toolCalls) && result.toolCalls.length > 0
      ? result.toolCalls
      : runState.toolCalls;

    const assistantMessage = {
      id: `msg-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      role: 'assistant',
      text: cleanText || (thinking ? '(模型仅返回了思考过程，未输出正文)' : '(空回复)'),
      thinking,
      toolCalls,
      modelRef: session.modelRef,
      modelLabel: result?.modelLabel || resolveModelLabelFromCatalog(session.modelRef),
      effort: session.effort,
      sandboxMode: session.sandboxMode,
      usage: result?.usage || null,
      latencyMs: typeof result?.latencyMs === 'number' ? result.latencyMs : Date.now() - runState.startedAt,
      creditUsed: typeof result?.creditUsed === 'number' ? result.creditUsed : null,
      cotStripped: true,
      createdAt: new Date().toISOString(),
    };

    // Session could have been deleted while running
    const liveSession = findSession(sessionId);
    if (liveSession) {
      liveSession.messages.push(assistantMessage);
      liveSession.nativeSessionIds = session.nativeSessionIds;
      liveSession.lastEngineKey = session.lastEngineKey;
      liveSession.lastSandboxMode = session.lastSandboxMode;
      liveSession.updatedAt = new Date().toISOString();
      saveSessions();

      // Clear active run BEFORE broadcasting turn_done so clients immediately see running=false
      if (activeRuns.get(sessionId)?.runId === runId) {
        activeRuns.delete(sessionId);
      }

      broadcast('turn_done', {
        sessionId,
        runId,
        message: assistantMessage,
        session: decorateSession(liveSession),
      });

      // Automatically refresh workspace diff after turn finishes
      try {
        const diff = getWorkspaceDiff(liveSession.cwd);
        broadcast('diff_updated', { sessionId, diff });
      } catch {
        // non-fatal
      }

      // Refresh quota & external provider telemetry in background
      void refreshAndBroadcastQuotaSilent();
    }
  } catch (err) {
    const isAbort =
      abortController.signal.aborted ||
      err?.name === 'AbortError' ||
      String(err?.message || '').toLowerCase().includes('aborted');

    const liveSession = findSession(sessionId);

    if (activeRuns.get(sessionId)?.runId === runId) {
      activeRuns.delete(sessionId);
    }

    if (isAbort) {
      shouldAutoDequeue = !runState.steered && !runState.userAborted;
      const partialClean = stripCotTags(runState.partialText);
      if (liveSession && partialClean) {
        const partialMsg = {
          id: `msg-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
          role: 'assistant',
          text: `${partialClean}\n\n_(已中断生成)_`,
          thinking: runState.partialThinking.trim().slice(0, 24000),
          toolCalls: runState.toolCalls,
          modelRef: session.modelRef,
          modelLabel: resolveModelLabelFromCatalog(session.modelRef),
          aborted: true,
          cotStripped: true,
          createdAt: new Date().toISOString(),
        };
        liveSession.messages.push(partialMsg);
        liveSession.updatedAt = new Date().toISOString();
        saveSessions();
      }
      broadcast('turn_aborted', {
        sessionId,
        runId,
        steered: runState.steered,
        partialText: partialClean,
        session: liveSession ? decorateSession(liveSession) : null,
      });
    } else {
      const errMsg = String(err?.message || err || '模型执行失败');
      logServer('ERROR', `Session ${sessionId} run ${runId} failed: ${errMsg}`);
      let errorMessage = null;
      if (liveSession) {
        errorMessage = {
          id: `msg-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
          role: 'assistant',
          error: true,
          text: errMsg,
          modelRef: session.modelRef,
          modelLabel: resolveModelLabelFromCatalog(session.modelRef),
          createdAt: new Date().toISOString(),
        };
        liveSession.messages.push(errorMessage);
        liveSession.updatedAt = new Date().toISOString();
        saveSessions();
      }
      broadcast('turn_error', {
        sessionId,
        runId,
        error: errMsg,
        message: errorMessage,
        session: liveSession ? decorateSession(liveSession) : null,
      });
    }
  } finally {
    if (activeRuns.get(sessionId)?.runId === runId) {
      activeRuns.delete(sessionId);
    }
    if (shouldAutoDequeue) {
      dequeueAndStartNext(sessionId);
    }
  }
}

function dequeueAndStartNext(sessionId) {
  if (activeRuns.has(sessionId)) return;
  const queue = queuedPrompts.get(sessionId);
  if (!Array.isArray(queue) || queue.length === 0) return;

  const liveSession = findSession(sessionId);
  if (!liveSession) {
    queuedPrompts.delete(sessionId);
    return;
  }

  const nextItem = queue.shift();
  if (queue.length === 0) {
    queuedPrompts.delete(sessionId);
  }
  broadcast('queue_updated', {
    sessionId,
    queue: queuedPrompts.get(sessionId) || [],
  });

  if (nextItem) {
    try {
      startSessionRun(liveSession, nextItem);
    } catch (err) {
      broadcast('turn_error', {
        sessionId,
        runId: null,
        error: `自动出队执行失败: ${err?.message || err}`,
      });
    }
  }
}

async function refreshAndBroadcastQuotaSilent() {
  try {
    const quotaSnapshot = await collectUsageSnapshot({ persist: true });
    const externalProviders = getExternalProvidersPublic();
    let models = null;
    try {
      models = buildModelCatalogSnapshot();
    } catch {
      models = null;
    }
    broadcast('quota_updated', { quotaSnapshot, externalProviders, models });
  } catch {
    // non-fatal
  }
}

// ============================================================================
// HTTP Helpers
// ============================================================================

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  });
  res.end(body);
}

function sendHtml(res, statusCode, html, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  });
  res.end(html);
}

function renderUnauthorizedHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="referrer" content="no-referrer" />
  <title>Parallel Workbench · 需要本地授权启动</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
      background: #09090b; color: #f4f4f6;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    }
    .card {
      width: 100%; max-width: 480px; padding: 28px 30px; border-radius: 14px;
      background: #0f1014; border: 1px solid rgba(255,255,255,0.08);
      box-shadow: inset 0 1px 0 rgba(255,255,255,0.04);
    }
    .badge {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px;
      border-radius: 999px; font-size: 12px; font-weight: 600;
      color: #f59e0b; background: rgba(245,158,11,0.12); border: 1px solid rgba(245,158,11,0.28);
      margin-bottom: 14px;
    }
    h1 { margin: 0 0 10px; font-size: 20px; letter-spacing: -0.02em; }
    p { margin: 0 0 14px; color: #9ea1ae; font-size: 14px; line-height: 1.65; }
    .steps {
      margin: 16px 0 0; padding: 14px 16px; border-radius: 10px;
      background: #15161c; border: 1px solid rgba(255,255,255,0.06);
      font-size: 13px; color: #d4d6df; line-height: 1.75;
    }
    .steps strong { color: #f4f4f6; }
    code {
      padding: 2px 6px; border-radius: 5px; background: rgba(255,255,255,0.07);
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">401 · Loopback Security Fence</div>
    <h1>请通过安全启动入口打开 Parallel Workbench</h1>
    <p>为保护你的本地工作区与模型会话，Parallel Workbench 启用了单次启动令牌 + <code>HttpOnly</code> 会话凭证校验，不允许直接无授权访问。</p>
    <div class="steps">
      <div>1. 双击桌面快捷方式 <strong>「启动 Parallel Workbench」</strong></div>
      <div>2. 或在 IDE 内打开 <strong>「Models &amp; Usage」</strong> 面板点击 <strong>启动 Parallel Workbench</strong></div>
    </div>
  </main>
</body>
</html>`;
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error(`请求体超出上限 (${Math.round(maxBytes / 1024 / 1024)}MB)`), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error('无效的 JSON 请求体'), { statusCode: 400 }));
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function servePublicFile(res, relFilePath) {
  const cleanRel = String(relFilePath || '').replace(/^\/+/, '');
  if (!cleanRel || cleanRel.includes('..') || cleanRel.includes('\\')) {
    sendJson(res, 400, { ok: false, error: 'Invalid static path' });
    return;
  }
  const absPath = path.resolve(PUBLIC_DIR, cleanRel);
  const publicPrefix = path.resolve(PUBLIC_DIR) + path.sep;
  if (!absPath.startsWith(publicPrefix)) {
    sendJson(res, 403, { ok: false, error: 'Forbidden static path' });
    return;
  }
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
    sendJson(res, 404, { ok: false, error: `Asset not found: /${cleanRel}` });
    return;
  }
  const ext = path.extname(absPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const buf = fs.readFileSync(absPath);
  const headers = {
    'Content-Type': contentType,
    'Content-Length': buf.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  if (ext === '.html') {
    headers['X-Frame-Options'] = 'DENY';
  }
  res.writeHead(200, headers);
  res.end(buf);
}

// ============================================================================
// Route Handlers
// ============================================================================

async function handleRequest(req, res) {
  const method = String(req.method || 'GET').toUpperCase();
  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${SERVER_PORT}`);
  } catch {
    sendJson(res, 400, { ok: false, error: 'Malformed URL' });
    return;
  }
  const pathname = parsedUrl.pathname;

  // 1. Health check (loopback only, never leaks token)
  if (method === 'GET' && pathname === '/healthz') {
    if (!isLoopbackRemote(req)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden' });
      return;
    }
    sendJson(res, 200, {
      ok: true,
      pid: process.pid,
      port: SERVER_PORT,
      uptimeMs: Date.now() - STARTED_AT_MS,
    });
    return;
  }

  // 2. Root HTML & Launch Token Exchange
  if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
    if (!isLoopbackRemote(req) || !isLoopbackHostHeader(req.headers.host, SERVER_PORT)) {
      sendHtml(res, 403, renderUnauthorizedHtml());
      return;
    }

    const tokenParam = parsedUrl.searchParams.get('token');
    if (tokenParam !== null) {
      if (!verifyLaunchToken(tokenParam)) {
        sendHtml(res, 401, renderUnauthorizedHtml());
        return;
      }
      const cookieVal = signAuthCookieValue(COOKIE_MAX_AGE_SEC);
      const nextParams = new URLSearchParams();
      const sessionParam = parsedUrl.searchParams.get('session');
      const splitParam = parsedUrl.searchParams.get('split');
      if (sessionParam) nextParams.set('session', sessionParam);
      if (splitParam) nextParams.set('split', splitParam);
      const qs = nextParams.toString();
      const location = qs ? `/?${qs}` : '/';
      res.writeHead(303, {
        Location: location,
        'Set-Cookie': `${COOKIE_NAME}=${cookieVal}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE_SEC}`,
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
      });
      res.end();
      return;
    }

    if (!hasValidAuthCookie(req)) {
      sendHtml(res, 401, renderUnauthorizedHtml());
      return;
    }
    servePublicFile(res, 'index.html');
    return;
  }

  // 3. Static Assets (/styles.css, /app.js, and safe public sub-assets)
  if (method === 'GET' && !pathname.startsWith('/api/')) {
    if (!isLoopbackRemote(req) || !isLoopbackHostHeader(req.headers.host, SERVER_PORT)) {
      sendJson(res, 403, { ok: false, error: 'Forbidden' });
      return;
    }
    if (!hasValidAuthCookie(req)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      return;
    }
    if (pathname === '/styles.css' || pathname === '/app.js' || /\.(css|js|mjs|svg|png|ico|woff2)$/i.test(pathname)) {
      servePublicFile(res, pathname.slice(1));
      return;
    }
    sendJson(res, 404, { ok: false, error: 'Not Found' });
    return;
  }

  // 4. All /api/* endpoints enforce the full DSH security fence
  if (pathname.startsWith('/api/')) {
    if (!validateApiSecurity(req, res)) return;

    // 4.1 Multiplexed SSE stream
    if (method === 'GET' && pathname === '/api/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(': connected\n\n');
      res.write(
        `event: hello\ndata: ${JSON.stringify({
          ok: true,
          pid: process.pid,
          port: SERVER_PORT,
          connectedAt: new Date().toISOString(),
        })}\n\n`
      );
      sseClients.add(res);
      const cleanup = () => {
        sseClients.delete(res);
      };
      req.on('close', cleanup);
      res.on('close', cleanup);
      res.on('error', cleanup);
      return;
    }

    // 4.2 Bootstrap
    if (method === 'GET' && pathname === '/api/bootstrap') {
      const forceRefresh = parsedUrl.searchParams.get('refresh') === '1';
      const sessions = loadSessions().map(decorateSession);
      const personas = loadPersonas();
      const models = buildModelCatalogSnapshot();
      const quotaSnapshot = await getUsageSnapshotSmart({ forceRefresh });
      const externalProviders = getExternalProvidersPublic();
      const sharedPlugins = syncSharedPluginsForWorkbuddy({ writeGlobalCodebuddy: true });
      sendJson(res, 200, {
        ok: true,
        sessions,
        personas,
        models,
        quotaSnapshot,
        externalProviders,
        sharedPlugins,
        defaultCwd: getDefaultCwd(),
        worktreesRoot: WORKTREES_ROOT,
      });
      return;
    }

    // 4.2b Re-sync shared Antigravity plugins -> WorkBuddy
    if (method === 'POST' && pathname === '/api/plugins/sync') {
      const sharedPlugins = syncSharedPluginsForWorkbuddy({ writeGlobalCodebuddy: true });
      broadcast('plugins_updated', { sharedPlugins });
      sendJson(res, 200, { ok: true, sharedPlugins });
      return;
    }

    // 4.3 Create session
    if (method === 'POST' && pathname === '/api/sessions') {
      const body = await readJsonBody(req);
      const rawCwd = typeof body.cwd === 'string' && body.cwd.trim() ? body.cwd.trim() : getDefaultCwd();
      const ws = inspectWorkspace(rawCwd);
      if (!ws.valid) {
        sendJson(res, 400, { ok: false, error: ws.error || '无效的工作区目录' });
        return;
      }

      const id = `wb-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      const sandboxMode = ALLOWED_SANDBOX_MODES.has(body.sandboxMode) ? body.sandboxMode : 'read_only';
      const effort = ALLOWED_EFFORTS.has(body.effort) ? body.effort : 'medium';
      const modelRef = typeof body.modelRef === 'string' && body.modelRef.trim() ? body.modelRef.trim() : getDefaultModelRef();
      const personaId = typeof body.personaId === 'string' && body.personaId.trim() ? body.personaId.trim() : 'default';

      let cwd = ws.path;
      let repoRoot = ws.repoRoot || '';
      let worktreePath = '';
      let branch = ws.branch || '';

      if (sandboxMode === 'git_worktree') {
        const wt = createWorktreeSandbox(ws.path, id);
        cwd = wt.worktreePath;
        repoRoot = wt.repoRoot;
        worktreePath = wt.worktreePath;
        branch = wt.branch;
      }

      const now = new Date().toISOString();
      const session = normalizeSessionRecord({
        id,
        title: typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '新工作区对话',
        cwd,
        repoRoot,
        worktreePath,
        branch,
        sandboxMode,
        modelRef,
        effort,
        personaId,
        messages: [],
        nativeSessionIds: {},
        createdAt: now,
        updatedAt: now,
      });

      const list = loadSessions();
      list.unshift(session);
      saveSessions();

      const decorated = decorateSession(session);
      broadcast('session_created', { session: decorated });
      sendJson(res, 200, { ok: true, session: decorated });
      return;
    }

    // 4.4 Session-scoped routes: /api/sessions/:id[/action[/subId]]
    const sessionMatch = pathname.match(/^\/api\/sessions\/([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?$/);
    if (sessionMatch) {
      const sessionId = decodeURIComponent(sessionMatch[1]);
      const action = sessionMatch[2] ? decodeURIComponent(sessionMatch[2]) : '';
      const subId = sessionMatch[3] ? decodeURIComponent(sessionMatch[3]) : '';

      const session = findSession(sessionId);
      if (!session) {
        sendJson(res, 404, { ok: false, error: `未找到会话: ${sessionId}` });
        return;
      }

      // PATCH /api/sessions/:id
      if (method === 'PATCH' && !action) {
        const body = await readJsonBody(req);
        const prevModelRef = session.modelRef;
        let modelChanged = false;

        if (typeof body.title === 'string' && body.title.trim()) {
          session.title = body.title.trim().slice(0, 80);
        }
        if (typeof body.modelRef === 'string' && body.modelRef.trim() && body.modelRef.trim() !== session.modelRef) {
          session.modelRef = body.modelRef.trim();
          modelChanged = true;
        }
        if (typeof body.effort === 'string' && ALLOWED_EFFORTS.has(body.effort)) {
          session.effort = body.effort;
        }
        if (typeof body.personaId === 'string' && body.personaId.trim()) {
          session.personaId = body.personaId.trim();
        }
        if (typeof body.cwd === 'string' && body.cwd.trim() && body.cwd.trim() !== session.cwd) {
          const ws = inspectWorkspace(body.cwd.trim());
          if (!ws.valid) {
            sendJson(res, 400, { ok: false, error: ws.error || '无效的工作区目录' });
            return;
          }
          session.cwd = ws.path;
          session.repoRoot = ws.repoRoot || '';
          session.branch = ws.branch || '';
          if (session.worktreePath && path.resolve(ws.path).toLowerCase() !== path.resolve(session.worktreePath).toLowerCase()) {
            session.worktreePath = '';
          }
          session.nativeSessionIds = {};
        }

        if (typeof body.sandboxMode === 'string' && ALLOWED_SANDBOX_MODES.has(body.sandboxMode)) {
          if (body.sandboxMode === 'git_worktree' && !session.worktreePath) {
            const wt = createWorktreeSandbox(session.repoRoot || session.cwd, session.id);
            session.cwd = wt.worktreePath;
            session.repoRoot = wt.repoRoot;
            session.worktreePath = wt.worktreePath;
            session.branch = wt.branch;
            session.nativeSessionIds = {};
          }
          session.sandboxMode = body.sandboxMode;
        }

        if (modelChanged && session.messages.length > 0) {
          const newLabel = resolveModelLabelFromCatalog(session.modelRef);
          session.messages.push({
            id: `sys-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
            role: 'system',
            kind: 'model_switch',
            text: `已切换模型 -> ${newLabel}`,
            modelRef: session.modelRef,
            prevModelRef,
            createdAt: new Date().toISOString(),
          });
        }

        session.updatedAt = new Date().toISOString();
        saveSessions();

        const decorated = decorateSession(session);
        broadcast('session_updated', { session: decorated });
        sendJson(res, 200, { ok: true, session: decorated });
        return;
      }

      // DELETE /api/sessions/:id
      if (method === 'DELETE' && !action) {
        const body = await readJsonBody(req).catch(() => ({}));
        const qRemove = parsedUrl.searchParams.get('removeWorktree');
        const shouldRemoveWorktree =
          body.removeWorktree !== false && qRemove !== 'false' && qRemove !== '0';

        const run = activeRuns.get(sessionId);
        if (run) {
          run.userAborted = true;
          run.abortController.abort();
          activeRuns.delete(sessionId);
        }
        queuedPrompts.delete(sessionId);

        let worktreeRemoved = false;
        if (session.worktreePath && shouldRemoveWorktree) {
          try {
            const rm = removeWorktreeSandbox(session.repoRoot, session.worktreePath, session.branch);
            worktreeRemoved = Boolean(rm?.removed);
          } catch (err) {
            logServer('WARN', `removeWorktreeSandbox failed for ${sessionId}: ${err?.message || err}`);
          }
        }

        const list = loadSessions();
        const idx = list.findIndex((s) => s.id === sessionId);
        if (idx >= 0) list.splice(idx, 1);
        saveSessions();

        broadcast('session_deleted', { sessionId });
        sendJson(res, 200, { ok: true, deletedId: sessionId, worktreeRemoved });
        return;
      }

      // POST /api/sessions/:id/fork
      if (method === 'POST' && action === 'fork') {
        const body = await readJsonBody(req);
        const rawIdx = body.messageIndex;
        let sourceMessages = Array.isArray(session.messages) ? session.messages : [];
        if (rawIdx !== undefined && rawIdx !== null && rawIdx !== '') {
          const n = Number(rawIdx);
          if (Number.isInteger(n) && n >= 0) {
            sourceMessages = sourceMessages.slice(0, n + 1);
          }
        }

        // Copy strictly clean CoT-stripped messages only (no prior thinking chains carried over!)
        const cleanMessages = sourceMessages
          .filter((m) => m && !m.error)
          .map((m) => ({
            id: `msg-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
            role: m.role,
            kind: m.kind,
            text: m.role === 'assistant' ? stripCotTags(m.text) : String(m.text || ''),
            thinking: '',
            cotStripped: true,
            modelRef: m.modelRef || '',
            modelLabel: m.modelLabel || '',
            attachments: m.role === 'user' && Array.isArray(m.attachments) ? m.attachments : undefined,
            createdAt: m.createdAt || new Date().toISOString(),
          }));

        const forkId = `wb-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
        let cwd = session.cwd;
        let repoRoot = session.repoRoot;
        let worktreePath = '';
        let branch = session.branch;
        let sandboxMode = session.sandboxMode;

        if (sandboxMode === 'git_worktree') {
          try {
            const wt = createWorktreeSandbox(session.repoRoot || session.cwd, forkId);
            cwd = wt.worktreePath;
            repoRoot = wt.repoRoot;
            worktreePath = wt.worktreePath;
            branch = wt.branch;
          } catch {
            // Fall back safely to read_only on parent repo if worktree creation fails
            cwd = session.repoRoot || session.cwd;
            worktreePath = '';
            sandboxMode = 'read_only';
          }
        }

        const now = new Date().toISOString();
        const forkTitle =
          typeof body.title === 'string' && body.title.trim()
            ? body.title.trim().slice(0, 80)
            : `${session.title} (分支)`.slice(0, 80);

        const forked = normalizeSessionRecord({
          id: forkId,
          title: forkTitle,
          cwd,
          repoRoot,
          worktreePath,
          branch,
          sandboxMode,
          modelRef: typeof body.modelRef === 'string' && body.modelRef.trim() ? body.modelRef.trim() : session.modelRef,
          effort: session.effort,
          personaId: session.personaId,
          messages: cleanMessages,
          nativeSessionIds: {},
          createdAt: now,
          updatedAt: now,
        });

        const list = loadSessions();
        list.unshift(forked);
        saveSessions();

        const decorated = decorateSession(forked);
        broadcast('session_created', { session: decorated, forkedFrom: sessionId });
        sendJson(res, 200, { ok: true, session: decorated });
        return;
      }

      // POST /api/sessions/:id/send
      if (method === 'POST' && action === 'send') {
        const body = await readJsonBody(req);
        const prompt = String(body.prompt || '').trim();
        const attachments = sanitizeAttachments(body.attachments);
        if (!prompt && attachments.length === 0) {
          sendJson(res, 400, { ok: false, error: '消息内容不能为空' });
          return;
        }

        const delivery = String(body.delivery || '').toLowerCase();
        const existingRun = activeRuns.get(sessionId);

        if (existingRun) {
          if (delivery === 'steer') {
            existingRun.steered = true;
            existingRun.abortController.abort();
            // Wait briefly for the aborted turn to exit cleanly before launching steer turn
            const deadline = Date.now() + 450;
            while (activeRuns.get(sessionId)?.runId === existingRun.runId && Date.now() < deadline) {
              await new Promise((r) => setTimeout(r, 30));
            }
            if (activeRuns.get(sessionId)?.runId === existingRun.runId) {
              activeRuns.delete(sessionId);
            }
          } else {
            // Default when busy (or explicit delivery === 'queue'): enqueue prompt
            const queueItem = {
              id: `q-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
              prompt,
              attachments,
              modelRef: typeof body.modelRef === 'string' && body.modelRef.trim() ? body.modelRef.trim() : undefined,
              effort: typeof body.effort === 'string' && ALLOWED_EFFORTS.has(body.effort) ? body.effort : undefined,
              sandboxMode: typeof body.sandboxMode === 'string' && ALLOWED_SANDBOX_MODES.has(body.sandboxMode) ? body.sandboxMode : undefined,
              personaId: typeof body.personaId === 'string' && body.personaId.trim() ? body.personaId.trim() : undefined,
              createdAt: new Date().toISOString(),
            };
            const list = queuedPrompts.get(sessionId) || [];
            list.push(queueItem);
            queuedPrompts.set(sessionId, list);
            broadcast('queue_updated', { sessionId, queue: list });
            sendJson(res, 200, { ok: true, queued: true, queueItem, queue: list });
            return;
          }
        }

        const { runId, userMessage } = startSessionRun(session, {
          prompt,
          attachments,
          modelRef: body.modelRef,
          effort: body.effort,
          sandboxMode: body.sandboxMode,
          personaId: body.personaId,
        });

        sendJson(res, 200, {
          ok: true,
          queued: false,
          runId,
          userMessage,
          session: decorateSession(session),
        });
        return;
      }

      // POST /api/sessions/:id/abort
      if (method === 'POST' && action === 'abort') {
        const run = activeRuns.get(sessionId);
        if (!run) {
          sendJson(res, 200, { ok: true, aborted: false });
          return;
        }
        run.userAborted = true;
        run.abortController.abort();
        broadcast('turn_aborted', { sessionId, runId: run.runId, steered: false });
        sendJson(res, 200, { ok: true, aborted: true, runId: run.runId });
        return;
      }

      // DELETE /api/sessions/:id/queue/:qid
      if (method === 'DELETE' && action === 'queue' && subId) {
        const list = queuedPrompts.get(sessionId) || [];
        const next = list.filter((item) => item.id !== subId);
        if (next.length > 0) {
          queuedPrompts.set(sessionId, next);
        } else {
          queuedPrompts.delete(sessionId);
        }
        broadcast('queue_updated', { sessionId, queue: next });
        sendJson(res, 200, { ok: true, removedId: subId, queue: next });
        return;
      }

      // GET /api/sessions/:id/diff
      if (method === 'GET' && action === 'diff') {
        const diff = getWorkspaceDiff(session.cwd);
        sendJson(res, 200, { ok: true, diff });
        return;
      }

      // POST /api/sessions/:id/revert
      if (method === 'POST' && action === 'revert') {
        const body = await readJsonBody(req);
        if (!body.path || typeof body.path !== 'string') {
          sendJson(res, 400, { ok: false, error: '缺少待撤销的文件相对路径 path' });
          return;
        }
        const result = discardWorkspaceFile(session.cwd, body.path);
        const diff = getWorkspaceDiff(session.cwd);
        broadcast('diff_updated', { sessionId, diff });
        sendJson(res, 200, { ok: true, result, diff });
        return;
      }
    }

    // 4.5 Workspace file autocomplete
    if (method === 'GET' && pathname === '/api/files') {
      const cwd = parsedUrl.searchParams.get('cwd') || getDefaultCwd();
      const q = parsedUrl.searchParams.get('q') || '';
      const rawLimit = Number(parsedUrl.searchParams.get('limit') || 30);
      const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.round(rawLimit))) : 30;
      const files = listWorkspaceFiles(cwd, q, limit);
      sendJson(res, 200, { ok: true, cwd, files });
      return;
    }

    // 4.6 Workspace inspect
    if (method === 'POST' && pathname === '/api/workspace/inspect') {
      const body = await readJsonBody(req);
      const workspace = inspectWorkspace(body.cwd || getDefaultCwd());
      sendJson(res, 200, { ok: true, workspace });
      return;
    }

    // 4.7 Personas create / update / delete
    if (method === 'POST' && pathname === '/api/personas') {
      const body = await readJsonBody(req);
      const name = String(body.name || '').trim();
      const prompt = String(body.prompt || '').trim();
      if (!name) {
        sendJson(res, 400, { ok: false, error: '角色名称不能为空' });
        return;
      }
      if (!prompt) {
        sendJson(res, 400, { ok: false, error: '系统提示词不能为空' });
        return;
      }
      const list = loadPersonas();
      let id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) {
        const slug = name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 20);
        id = `persona-${slug || 'custom'}-${crypto.randomBytes(2).toString('hex')}`;
      }

      const existingIdx = list.findIndex((p) => p.id === id);
      const persona = {
        id,
        name: name.slice(0, 60),
        description: String(body.description || '').trim().slice(0, 200),
        prompt,
        builtin: existingIdx >= 0 ? Boolean(list[existingIdx].builtin) : BUILTIN_PERSONAS.some((b) => b.id === id),
        updatedAt: new Date().toISOString(),
      };
      if (existingIdx >= 0) {
        list[existingIdx] = persona;
      } else {
        list.push(persona);
      }
      savePersonas(list);
      broadcast('personas_updated', { personas: list });
      sendJson(res, 200, { ok: true, persona, personas: list });
      return;
    }

    const personaMatch = pathname.match(/^\/api\/personas\/([^/]+)$/);
    if (method === 'DELETE' && personaMatch) {
      const personaId = decodeURIComponent(personaMatch[1]);
      if (personaId === 'default') {
        sendJson(res, 400, { ok: false, error: '内置默认角色 (default) 不可删除' });
        return;
      }
      const list = loadPersonas();
      const idx = list.findIndex((p) => p.id === personaId);
      if (idx < 0) {
        sendJson(res, 404, { ok: false, error: `未找到角色: ${personaId}` });
        return;
      }
      list.splice(idx, 1);
      savePersonas(list);

      // Reassign sessions referencing the deleted persona back to default
      let sessionsDirty = false;
      for (const s of loadSessions()) {
        if (s.personaId === personaId) {
          s.personaId = 'default';
          sessionsDirty = true;
        }
      }
      if (sessionsDirty) saveSessions();

      broadcast('personas_updated', { personas: list });
      sendJson(res, 200, { ok: true, deletedId: personaId, personas: list });
      return;
    }

    // 4.8 Quota refresh & WorkBuddy quota calibration
    if (method === 'POST' && pathname === '/api/quota/refresh') {
      const quotaSnapshot = await collectUsageSnapshot({ persist: true });
      const externalProviders = getExternalProvidersPublic();
      const models = buildModelCatalogSnapshot();
      broadcast('quota_updated', { quotaSnapshot, externalProviders, models });
      sendJson(res, 200, { ok: true, quotaSnapshot, externalProviders, models });
      return;
    }

    if (method === 'POST' && pathname === '/api/workbuddy/quota') {
      const body = await readJsonBody(req);
      const quota = updateWorkbuddyQuota(body);
      const externalProviders = getExternalProvidersPublic();
      const models = buildModelCatalogSnapshot();
      const quotaSnapshot = readJsonSafe(USAGE_SNAPSHOT_FILE, null);
      broadcast('quota_updated', { quotaSnapshot, externalProviders, models });
      sendJson(res, 200, { ok: true, quota, externalProviders, models });
      return;
    }

    // 4.9 External Official API Providers (Vault-backed, zero raw keys returned)
    if (method === 'GET' && pathname === '/api/providers') {
      sendJson(res, 200, { ok: true, externalProviders: getExternalProvidersPublic() });
      return;
    }

    if (method === 'POST' && pathname === '/api/providers') {
      const body = await readJsonBody(req);
      const saved = saveExternalProvider(body);
      const models = buildModelCatalogSnapshot();
      const quotaSnapshot = readJsonSafe(USAGE_SNAPSHOT_FILE, null);
      broadcast('quota_updated', { quotaSnapshot, externalProviders: saved.state, models });
      sendJson(res, 200, { ok: true, ...saved, models });
      return;
    }

    const providerTestMatch = pathname.match(/^\/api\/providers\/([^/]+)\/test$/);
    if (method === 'POST' && providerTestMatch) {
      const providerId = decodeURIComponent(providerTestMatch[1]);
      const tested = await testExternalProvider(providerId);
      const models = buildModelCatalogSnapshot();
      const quotaSnapshot = readJsonSafe(USAGE_SNAPSHOT_FILE, null);
      broadcast('quota_updated', { quotaSnapshot, externalProviders: tested.state, models });
      sendJson(res, 200, { ok: true, ...tested, models });
      return;
    }

    const providerDelMatch = pathname.match(/^\/api\/providers\/([^/]+)$/);
    if (method === 'DELETE' && providerDelMatch) {
      const providerId = decodeURIComponent(providerDelMatch[1]);
      const state = deleteExternalProvider(providerId);
      const models = buildModelCatalogSnapshot();
      const quotaSnapshot = readJsonSafe(USAGE_SNAPSHOT_FILE, null);
      broadcast('quota_updated', { quotaSnapshot, externalProviders: state, models });
      sendJson(res, 200, { ok: true, state, models });
      return;
    }

    // 4.10 Open local path safely in Windows Explorer
    if (method === 'POST' && pathname === '/api/open-path') {
      const body = await readJsonBody(req);
      const rawPath = String(body.path || '').trim();
      if (!rawPath) {
        sendJson(res, 400, { ok: false, error: '缺少 path 参数' });
        return;
      }
      const resolved = path.resolve(rawPath);
      const lower = resolved.toLowerCase();
      if (OPEN_PATH_BLOCKED_SEGMENTS.some((seg) => lower.includes(seg))) {
        sendJson(res, 403, { ok: false, error: '安全拦截：禁止打开敏感凭据路径' });
        return;
      }
      if (!fs.existsSync(resolved)) {
        sendJson(res, 404, { ok: false, error: `路径不存在: ${resolved}` });
        return;
      }
      const stat = fs.statSync(resolved);
      if (process.platform === 'win32') {
        const args = stat.isDirectory() ? [resolved] : [`/select,${resolved}`];
        const child = spawn('explorer.exe', args, {
          detached: true,
          stdio: 'ignore',
          windowsHide: false,
        });
        child.unref();
      } else if (process.platform === 'darwin') {
        const args = stat.isDirectory() ? [resolved] : ['-R', resolved];
        spawn('open', args, { detached: true, stdio: 'ignore' }).unref();
      } else {
        const dir = stat.isDirectory() ? resolved : path.dirname(resolved);
        spawn('xdg-open', [dir], { detached: true, stdio: 'ignore' }).unref();
      }
      sendJson(res, 200, { ok: true, path: resolved, isDirectory: stat.isDirectory() });
      return;
    }

    sendJson(res, 404, { ok: false, error: `API endpoint not found: ${method} ${pathname}` });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Not Found' });
}

// ============================================================================
// Server Lifecycle & Graceful Runtime Cleanup
// ============================================================================

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
    const message = String(err?.message || err || 'Internal Server Error');
    logServer('ERROR', `${req.method} ${req.url} -> ${status}: ${message}`);
    if (!res.headersSent) {
      sendJson(res, status, { ok: false, error: message });
    } else if (!res.writableEnded) {
      res.end();
    }
  });
});

function cleanupRuntimeFile() {
  try {
    const cur = readJsonSafe(RUNTIME_FILE, null);
    if (cur && Number(cur.pid) === process.pid && fs.existsSync(RUNTIME_FILE)) {
      fs.unlinkSync(RUNTIME_FILE);
    }
  } catch {
    // ignore cleanup failure
  }
}

let shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logServer('INFO', `Shutting down Parallel Workbench server (${signal})`);

  for (const [, run] of activeRuns) {
    try {
      run.userAborted = true;
      run.abortController.abort();
    } catch {
      // ignore
    }
  }
  activeRuns.clear();

  for (const client of Array.from(sseClients)) {
    try {
      client.end();
    } catch {
      // ignore
    }
  }
  sseClients.clear();

  cleanupRuntimeFile();

  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('exit', cleanupRuntimeFile);
process.on('uncaughtException', (err) => {
  logServer('FATAL', `uncaughtException: ${err?.stack || err}`);
});
process.on('unhandledRejection', (err) => {
  logServer('ERROR', `unhandledRejection: ${err?.stack || err}`);
});

server.on('error', (err) => {
  logServer('FATAL', `HTTP server error on ${BIND_HOST}:${SERVER_PORT}: ${err?.message || err}`);
  cleanupRuntimeFile();
  process.stderr.write(`Parallel Workbench failed to start: ${err?.message || err}\n`);
  process.exit(1);
});

server.listen(SERVER_PORT, BIND_HOST, () => {
  // Ensure initial stores exist cleanly on boot
  loadPersonas();
  loadSessions();

  const runtimeMeta = {
    pid: process.pid,
    port: SERVER_PORT,
    token: LAUNCH_TOKEN,
    url: `http://127.0.0.1:${SERVER_PORT}`,
    startedAt: STARTED_AT_ISO,
  };
  writeJsonAtomic(RUNTIME_FILE, runtimeMeta);
  logServer('INFO', `Parallel Workbench listening on http://${BIND_HOST}:${SERVER_PORT} (pid=${process.pid})`);
});
