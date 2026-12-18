#!/usr/bin/env node
/**
 * Hot-Pluggable Cross-Harness Todo Box MCP Server (v3.0)
 * Shared by both Google Antigravity (Gemini) and OpenAI Codex.
 * Drives the Top-Right Native-Matched Todo Module (todo_hud.ps1)
 * with per-window/per-conversation isolation and auto-expire timestamps.
 */

import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const HUD_SCRIPT = path.join(__dirname, 'todo_hud.ps1');

// ---------------------------------------------------------------------------
// Models & Usage MCP App (ui://models-usage/dashboard.html)
// ---------------------------------------------------------------------------
const MODELS_USAGE_URI = 'ui://models-usage/dashboard.html';
const MCP_APP_MIME = 'text/html;profile=mcp-app';
// HTML is re-read on every resources/read so UI edits hot-reload on next view open.
const MODELS_USAGE_HTML = process.env.MODELS_USAGE_APP_HTML
  ? path.resolve(process.env.MODELS_USAGE_APP_HTML)
  : path.join(PLUGIN_ROOT, 'ui', 'models_usage.html');
const AGGREGATOR_PATH = path.join(__dirname, 'usage_aggregator.mjs');
const EXTERNAL_PROVIDERS_PATH = path.join(__dirname, 'external_providers.mjs');
const PARALLEL_CHAT_PATH = path.join(__dirname, 'parallel_chat.mjs');
const SNAPSHOT_CACHE_TTL_MS = 4000;

const STATE_DIR = process.env.TODO_STATE_DIR
  ? path.resolve(process.env.TODO_STATE_DIR)
  : path.join(PLUGIN_ROOT, '.state');
fs.mkdirSync(STATE_DIR, { recursive: true });
const STATE_FILE = path.join(STATE_DIR, 'todo_boards.json');
const STOP_FLAG = path.join(STATE_DIR, 'hud_stop.flag');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let clientKind = 'antigravity'; // 'antigravity' | 'codex'
let hudLaunchAttemptedAt = 0;

function resolveAppDataDir() {
  const candidates = [
    process.env.ANTIGRAVITY_APP_DATA_DIR,
    process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR,
    process.env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR,
    path.join(os.homedir(), '.gemini', 'antigravity'),
  ].filter(Boolean);
  for (const dir of candidates) {
    try {
      if (fs.existsSync(path.join(dir, 'brain'))) return dir;
    } catch {
      // ignore
    }
  }
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

function cleanWindowTitle(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?:\.{3}|…)+\s*$/, '')
    .trim();
}

function normalizePrefix18(raw) {
  return cleanWindowTitle(raw).slice(0, 18).trim();
}

function unquoteArg(val) {
  if (val === undefined || val === null) return '';
  if (typeof val !== 'string') return val;
  const t = val.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith('[') && t.endsWith(']')) ||
    (t.startsWith('{') && t.endsWith('}'))
  ) {
    try {
      return JSON.parse(t);
    } catch {
      return t.replace(/^"|"$/g, '');
    }
  }
  return t;
}

function parsePbtxt(appDataDir, convId) {
  if (!convId) return null;
  const pbtxtPath = path.join(appDataDir, 'annotations', `${convId}.pbtxt`);
  try {
    if (!fs.existsSync(pbtxtPath)) return null;
    const raw = fs.readFileSync(pbtxtPath, 'utf8');
    let title = '';
    const m = raw.match(/\btitle\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (m && m[1]) {
      title = m[1]
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .replace(/\\n/g, ' ')
        .replace(/\\t/g, ' ')
        .trim();
    }
    const isSubagent =
      /tags\s*:\s*"peer-subagent"/i.test(raw) ||
      /tags\s*:\s*"parent:/i.test(raw) ||
      /conversation_group_id\s*:\s*"subagents-/i.test(raw);
    return { title, isSubagent };
  } catch {
    return null;
  }
}

function readProjectsMetadata() {
  const projDir = path.join(os.homedir(), '.gemini', 'config', 'projects');
  const projects = [];
  try {
    if (!fs.existsSync(projDir)) return projects;
    for (const file of fs.readdirSync(projDir)) {
      if (!file.endsWith('.json')) continue;
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(projDir, file), 'utf8'));
        if (parsed && parsed.id) {
          projects.push({
            id: String(parsed.id),
            name: String(parsed.name || ''),
          });
        }
      } catch {
        // ignore invalid project json
      }
    }
  } catch {
    // ignore
  }
  return projects;
}

function isHeadlessNativeSubagent(appDataDir, uuid) {
  if (!uuid) return false;
  const pb = parsePbtxt(appDataDir, uuid);
  if (pb?.isSubagent) return true;
  const txPath = path.join(appDataDir, 'brain', uuid, '.system_generated', 'logs', 'transcript.jsonl');
  try {
    if (!fs.existsSync(txPath)) return false;
    const fd = fs.openSync(txPath, 'r');
    const buf = Buffer.alloc(1536);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const head = buf.subarray(0, bytesRead).toString('utf8');
    if (/【主\s*Agent\s*派发子任务|【主\s*Agent\s*\(|\[Sub-Agent Task Brief/i.test(head)) return true;
    if (/"step_index"\s*:\s*0\b[^]*?"source"\s*:\s*"SYSTEM"\s*,\s*"type"\s*:\s*"SYSTEM_MESSAGE"/.test(head) && !pb?.title) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

function isSubagentConversation(appDataDir, uuid, txPath) {
  if (isHeadlessNativeSubagent(appDataDir, uuid)) return true;
  const pb = parsePbtxt(appDataDir, uuid);
  if (pb?.isSubagent) return true;
  try {
    const fd = fs.openSync(txPath, 'r');
    const buf = Buffer.alloc(1536);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const head = buf.subarray(0, bytesRead).toString('utf8');
    if (/【主\s*Agent\s*派发子任务|【主\s*Agent\s*\(/.test(head)) return true;
    if (/"source"\s*:\s*"SYSTEM"\s*,\s*"type"\s*:\s*"SYSTEM_MESSAGE"/.test(head) && !pb?.title) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

function transcriptTailMatchesTool(txPath, toolName, args, nowMs) {
  try {
    const stat = fs.statSync(txPath);
    const maxBytes = 32768;
    const readLen = Math.min(stat.size, maxBytes);
    if (readLen <= 0) return false;
    const fd = fs.openSync(txPath, 'r');
    const buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, stat.size - readLen);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split(/\r?\n/);
    const expectedTitle = typeof args?.title === 'string' ? args.title.trim() : '';
    const expectedFirstStep =
      Array.isArray(args?.steps) && args.steps.length > 0
        ? String(args.steps[0]?.title || args.steps[0] || '').trim()
        : '';

    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i].trim();
      if (!line.startsWith('{') || !line.includes(toolName)) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry.type !== 'PLANNER_RESPONSE' || !Array.isArray(entry.tool_calls)) continue;
      if (entry.created_at) {
        const ts = Date.parse(entry.created_at);
        if (Number.isFinite(ts) && nowMs - ts > 90000) return false;
      }
      for (const call of entry.tool_calls) {
        const cName = String(call?.name || '');
        if (cName !== toolName && !cName.endsWith(toolName)) continue;
        const cArgs = call?.args || {};
        if (toolName === 'todo_open_box') {
          const cTitle = String(unquoteArg(cArgs.title) || '').trim();
          const cSteps = unquoteArg(cArgs.steps);
          const cFirstStep =
            Array.isArray(cSteps) && cSteps.length > 0
              ? String(cSteps[0]?.title || cSteps[0] || '').trim()
              : '';
          if (expectedTitle && cTitle === expectedTitle) return true;
          if (expectedFirstStep && cFirstStep === expectedFirstStep) return true;
          if (!expectedTitle && !expectedFirstStep) return true;
        } else if (toolName === 'todo_tick') {
          const cBoardId = String(unquoteArg(cArgs.board_id) || '').trim();
          const reqBoardId = typeof args?.board_id === 'string' ? args.board_id.trim() : '';
          if (!reqBoardId || !cBoardId || reqBoardId === cBoardId) return true;
        }
      }
    }
  } catch {
    // ignore
  }
  return false;
}

function scanRecentAntigravityBrain(appDataDir, toolName, args) {
  const brainDir = path.join(appDataDir, 'brain');
  const now = Date.now();
  try {
    if (!fs.existsSync(brainDir)) return null;
    const dirents = fs.readdirSync(brainDir, { withFileTypes: true });
    const candidates = [];
    for (const d of dirents) {
      if (!d.isDirectory() || !UUID_RE.test(d.name)) continue;
      const txPath = path.join(brainDir, d.name, '.system_generated', 'logs', 'transcript.jsonl');
      try {
        const st = fs.statSync(txPath);
        if (now - st.mtimeMs <= 300000) {
          candidates.push({ uuid: d.name, txPath, mtimeMs: st.mtimeMs });
        }
      } catch {
        // ignore missing transcript
      }
    }
    candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);

    const nonSub = [];
    for (const c of candidates.slice(0, 12)) {
      if (!isSubagentConversation(appDataDir, c.uuid, c.txPath)) {
        nonSub.push(c);
      }
    }
    if (nonSub.length === 0) return null;

    // Pass 1: exact tool-call match in transcript tail within last 60s
    for (const c of nonSub) {
      if (now - c.mtimeMs <= 60000 && transcriptTailMatchesTool(c.txPath, toolName, args, now)) {
        const pb = parsePbtxt(appDataDir, c.uuid);
        return {
          conversationId: c.uuid,
          title: pb?.title || '',
          mtimeMs: c.mtimeMs,
          source: 'transcript-match',
        };
      }
    }

    // Pass 2: newest non-subagent conversation updated within last 15s
    const newest = nonSub[0];
    if (now - newest.mtimeMs <= 15000) {
      const pb = parsePbtxt(appDataDir, newest.uuid);
      return {
        conversationId: newest.uuid,
        title: pb?.title || '',
        mtimeMs: newest.mtimeMs,
        source: 'transcript-recent-15s',
      };
    }
  } catch {
    // ignore scan failures
  }
  return null;
}

async function fetchConversationFromLS(convId) {
  const addr = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!addr || !csrf || typeof fetch !== 'function') return null;

  const headers = {
    'Content-Type': 'application/json',
    'Connect-Protocol-Version': '1',
    'x-antigravity-csrf-token': csrf,
  };

  try {
    if (convId) {
      const res = await fetch(`http://${addr}/product.v1.ConversationService/GetConversation`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ conversationId: convId }),
        signal: AbortSignal.timeout(1200),
      });
      if (!res.ok) return null;
      const json = await res.json();
      const tags = Array.isArray(json?.metadata?.tags) ? json.metadata.tags : [];
      const groupId = String(json?.annotations?.conversationGroupId || '');
      const isSubagent =
        tags.includes('peer-subagent') ||
        tags.some((t) => String(t).startsWith('parent:')) ||
        groupId.startsWith('subagents-');
      return {
        conversationId: String(json?.id || convId),
        title: String(json?.annotations?.title || ''),
        isSubagent,
      };
    }

    const res = await fetch(`http://${addr}/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ pageSize: 15 }),
      signal: AbortSignal.timeout(1200),
    });
    if (!res.ok) return null;
    const json = await res.json();
    const convs = Array.isArray(json?.conversations) ? json.conversations : [];
    const active = convs
      .filter((c) => {
        if (!c?.id) return false;
        const tags = Array.isArray(c?.metadata?.tags) ? c.metadata.tags : [];
        const groupId = String(c?.annotations?.conversationGroupId || '');
        const isSub =
          tags.includes('peer-subagent') ||
          tags.some((t) => String(t).startsWith('parent:')) ||
          groupId.startsWith('subagents-');
        return !isSub && c?.state?.runState === 'RUN_STATE_RUNNING';
      })
      .sort((a, b) =>
        String(b?.state?.updateTime || '').localeCompare(String(a?.state?.updateTime || ''))
      );
    if (active.length > 0) {
      return {
        conversationId: String(active[0].id),
        title: String(active[0]?.annotations?.title || ''),
        isSubagent: false,
      };
    }
  } catch {
    // non-fatal
  }
  return null;
}

function captureMainWindowTitle(client) {
  if (process.platform !== 'win32' || process.env.TODO_DISABLE_WIN_PROBE === '1') {
    return '';
  }
  const psScript =
    client === 'codex'
      ? "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $t=(Get-Process -Name Codex,OpenAI.Codex -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1 -ExpandProperty MainWindowTitle); if(-not $t){ $t=(Get-Process -Name ApplicationFrameHost,WindowsTerminal,pwsh,powershell -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -imatch 'Codex' } | Select-Object -First 1 -ExpandProperty MainWindowTitle) }; if($t){ $t }"
      : "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $t=(Get-Process -Name Antigravity -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1 -ExpandProperty MainWindowTitle); if(-not $t){ $t=(Get-Process -Name WindowsTerminal,pwsh,powershell -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -imatch '^(Antigravity|agy\\b)' } | Select-Object -First 1 -ExpandProperty MainWindowTitle) }; if($t){ $t }";
  try {
    const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', psScript], {
      encoding: 'utf8',
      timeout: 1500,
      windowsHide: true,
    });
    return String(out || '').trim();
  } catch {
    return '';
  }
}

async function resolveWindowAndConversation(args, toolName) {
  const explicitConvId = typeof args?.conversation_id === 'string' ? args.conversation_id.trim() : '';
  const explicitConvTitle =
    typeof args?.conversation_title === 'string' ? args.conversation_title.trim() : '';

  if (clientKind === 'codex') {
    const conversationId = explicitConvId || (process.env.CODEX_THREAD_ID || '').trim() || '';
    const rawSnapshot = captureMainWindowTitle('codex');
    const cleanSnapshot = cleanWindowTitle(rawSnapshot);
    const cleanExplicit = cleanWindowTitle(explicitConvTitle);
    const windowTitle =
      cleanExplicit &&
      cleanSnapshot &&
      normalizePrefix18(cleanExplicit).toLowerCase() === normalizePrefix18(cleanSnapshot).toLowerCase()
        ? cleanSnapshot
        : cleanExplicit || cleanSnapshot;
    return {
      conversationId,
      windowTitle,
      prefix18: normalizePrefix18(windowTitle),
    };
  }

  const appDataDir = resolveAppDataDir();
  const envConvId = (process.env.ANTIGRAVITY_CONVERSATION_ID || '').trim();
  const explicitPrefix = explicitConvTitle ? normalizePrefix18(explicitConvTitle).toLowerCase() : '';

  let brainMatch = null;
  if (!explicitConvId && !envConvId) {
    const candidate = scanRecentAntigravityBrain(appDataDir, toolName, args);
    if (candidate) {
      if (!explicitPrefix) {
        brainMatch = candidate;
      } else if (
        candidate.title &&
        normalizePrefix18(candidate.title).toLowerCase() === explicitPrefix
      ) {
        brainMatch = candidate;
      }
    }
  }
  let conversationId = explicitConvId || envConvId || brainMatch?.conversationId || '';

  const lsInfo =
    conversationId || !explicitPrefix ? await fetchConversationFromLS(conversationId) : null;
  if (!conversationId && lsInfo?.conversationId && !lsInfo.isSubagent) {
    if (!explicitPrefix || normalizePrefix18(lsInfo.title).toLowerCase() === explicitPrefix) {
      conversationId = lsInfo.conversationId;
    }
  }

  const pbtxtInfo = conversationId ? parsePbtxt(appDataDir, conversationId) : null;
  const isSubagent =
    Boolean(lsInfo?.isSubagent) ||
    Boolean(pbtxtInfo?.isSubagent) ||
    (conversationId ? isHeadlessNativeSubagent(appDataDir, conversationId) : false);

  if (!conversationId && !explicitConvTitle) {
    // Best-effort projects metadata check when no conversation metadata is present
    readProjectsMetadata();
  }

  // CRITICAL ISOLATION:
  // 1. Authoritative Antigravity title (LS / annotations/<id>.pbtxt / brain scan) ALWAYS wins over
  //    LLM-invented args.conversation_title (which caused HUD mismatches when the LLM passed a custom summary).
  // 2. NEVER call Get-Process -First 1 MainWindowTitle when conversationId is known or for sub-agents:
  //    in multi-window Electron, Get-Process returns an arbitrary other window's title and hijacks finished windows!
  const authoritativeConvTitle = cleanWindowTitle(
    lsInfo?.title || pbtxtInfo?.title || brainMatch?.title || ''
  );

  let windowTitle = '';
  if (isSubagent) {
    // Sidebar sub-agents have their own [Parent > Role] pbtxt title; headless native sub-agents have ""
    windowTitle = authoritativeConvTitle || '';
  } else if (authoritativeConvTitle) {
    windowTitle = authoritativeConvTitle;
  } else if (!conversationId) {
    const rawSnapshot = captureMainWindowTitle('antigravity');
    windowTitle = cleanWindowTitle(explicitConvTitle || rawSnapshot);
  } else {
    // Known main conversation whose .pbtxt title is still being generated on Turn 1:
    // keep windowTitle empty (todo_hud.ps1 resolves .pbtxt live by conversationId as soon as it appears!)
    windowTitle = '';
  }

  return {
    conversationId,
    windowTitle,
    prefix18: normalizePrefix18(windowTitle),
    isSubagent,
  };
}

function isHudHeartbeatFresh(maxAgeMs = 8000) {
  try {
    const hb = path.join(STATE_DIR, 'hud_heartbeat.txt');
    if (!fs.existsSync(hb)) return false;
    const st = fs.statSync(hb);
    return Date.now() - st.mtimeMs < maxAgeMs;
  } catch {
    return false;
  }
}

function ensureTopRightHudRunning() {
  if (process.platform !== 'win32') return;
  if (fs.existsSync(STOP_FLAG)) return;
  if (isHudHeartbeatFresh(8000)) return;
  const now = Date.now();
  if (now - hudLaunchAttemptedAt < 3000) return;
  hudLaunchAttemptedAt = now;
  if (!fs.existsSync(HUD_SCRIPT)) return;
  try {
    // Launch detached via classic WMI Win32_Process.Create with Win32_ProcessStartup(ShowWindow=0) + -STA
    // so Antigravity's Job Object cannot kill todo_hud.ps1 AND Windows 11 never pops up Windows Terminal!
    const psEscape = (s) => String(s).replace(/'/g, "''");
    const innerCmd = `powershell.exe -STA -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${HUD_SCRIPT}" -StateDir "${STATE_DIR}"`;
    const launcher = `$si = ([wmiclass]'Win32_ProcessStartup').CreateInstance(); $si.ShowWindow = [uint16]0; ([wmiclass]'Win32_Process').Create('${psEscape(innerCmd)}', $null, $si) | Out-Null`;
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', launcher],
      { detached: true, stdio: 'ignore', windowsHide: true }
    );
    child.unref();
  } catch {
    // non-fatal
  }
}

function loadStore() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.boards) {
        if (!parsed.latestByClient || typeof parsed.latestByClient !== 'object') {
          parsed.latestByClient = {};
        }
        if (!parsed.byWindowTitle || typeof parsed.byWindowTitle !== 'object') {
          parsed.byWindowTitle = {};
        }
        if (!parsed.byConversationId || typeof parsed.byConversationId !== 'object') {
          parsed.byConversationId = {};
        }
        return parsed;
      }
    }
  } catch {
    // ignore corrupt state
  }
  return {
    latestBoardId: null,
    latestByClient: {},
    byWindowTitle: {},
    byConversationId: {},
    boards: {},
  };
}

function saveStore(store) {
  try {
    if (!store.latestByClient || typeof store.latestByClient !== 'object') {
      store.latestByClient = {};
    }
    if (!store.byWindowTitle || typeof store.byWindowTitle !== 'object') {
      store.byWindowTitle = {};
    }
    if (!store.byConversationId || typeof store.byConversationId !== 'object') {
      store.byConversationId = {};
    }

    // Deduplicate case-colliding keys so Windows PowerShell 5.1 ConvertFrom-Json never throws DuplicateKeysInJsonString
    for (const mk of ['byWindowTitle', 'byConversation', 'byConversationId', 'latestByClient']) {
      if (store[mk] && typeof store[mk] === 'object') {
        const clean = {};
        for (const [k, v] of Object.entries(store[mk])) {
          clean[String(k).toLowerCase()] = v;
        }
        store[mk] = clean;
      }
    }

    const ids = Object.keys(store.boards);
    if (ids.length > 40) {
      ids
        .sort((a, b) => (store.boards[a]?.updatedAt || 0) - (store.boards[b]?.updatedAt || 0))
        .slice(0, ids.length - 40)
        .forEach((oldId) => delete store.boards[oldId]);
    }

    for (const [k, bid] of Object.entries(store.byWindowTitle)) {
      if (!store.boards[bid]) delete store.byWindowTitle[k];
    }
    for (const [k, bid] of Object.entries(store.byConversationId)) {
      if (!store.boards[bid]) delete store.byConversationId[k];
    }

    const tmp = `${STATE_FILE}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
  } catch {
    // best-effort persistence
  }
}

function normalizeSteps(stepsInput) {
  if (!Array.isArray(stepsInput)) return [];
  let hasActive = false;
  const list = stepsInput.map((item, idx) => {
    if (typeof item === 'string') {
      return { title: item.trim(), status: 'pending', note: '' };
    }
    let st = String(item?.status || 'pending').toLowerCase();
    if (st === 'completed') st = 'done';
    if (!['pending', 'in_progress', 'done', 'skipped', 'failed'].includes(st)) {
      st = 'pending';
    }
    if (st === 'in_progress') hasActive = true;
    return {
      title: String(item?.title || item?.step || `任务 ${idx + 1}`).trim(),
      status: st,
      note: item?.note ? String(item.note) : '',
    };
  });
  if (!hasActive && list.length > 0 && list.every((s) => s.status === 'pending')) {
    list[0].status = 'in_progress';
  }
  return list;
}

function updateCompletionState(board, now = Date.now()) {
  const steps = Array.isArray(board.steps) ? board.steps : [];
  const isAllDone =
    steps.length > 0 && steps.every((s) => s.status === 'done' || s.status === 'skipped');
  if (isAllDone) {
    board.allDone = true;
    if (!board.completedAt || typeof board.completedAt !== 'number') {
      board.completedAt = now;
    }
  } else {
    board.allDone = false;
    board.completedAt = null;
  }
  return board;
}

function findMatchingBoardId(store, args, ctx) {
  if (args?.board_id && args.board_id !== 'latest' && store.boards[args.board_id]) {
    return args.board_id;
  }

  const findByConvId = (convId) => {
    if (!convId) return null;
    const mapped = store.byConversationId?.[convId];
    if (mapped && store.boards[mapped]) return mapped;
    let bestId = null;
    let bestTs = -1;
    for (const [bid, b] of Object.entries(store.boards)) {
      if (
        b?.conversationId === convId &&
        (b?.client || clientKind) === clientKind &&
        (b?.updatedAt || 0) > bestTs
      ) {
        bestTs = b.updatedAt || 0;
        bestId = bid;
      }
    }
    return bestId;
  };

  const findByPrefix18 = (prefix18) => {
    if (!prefix18) return null;
    const mapped = store.byWindowTitle?.[prefix18];
    if (mapped && store.boards[mapped] && (store.boards[mapped].client || clientKind) === clientKind) {
      return mapped;
    }
    const targetLower = prefix18.toLowerCase();
    let bestId = null;
    let bestTs = -1;
    for (const [bid, b] of Object.entries(store.boards)) {
      if ((b?.client || clientKind) !== clientKind || !b?.windowTitle) continue;
      if (
        normalizePrefix18(b.windowTitle).toLowerCase() === targetLower &&
        (b?.updatedAt || 0) > bestTs
      ) {
        bestTs = b.updatedAt || 0;
        bestId = bid;
      }
    }
    return bestId;
  };

  const hasExplicitTitleOnly =
    typeof args?.conversation_title === 'string' &&
    args.conversation_title.trim().length > 0 &&
    !(typeof args?.conversation_id === 'string' && args.conversation_id.trim().length > 0);

  if (hasExplicitTitleOnly) {
    return (
      findByPrefix18(ctx.prefix18) ||
      findByConvId(ctx.conversationId) ||
      store.latestByClient?.[clientKind] ||
      store.latestBoardId
    );
  }

  return (
    findByConvId(ctx.conversationId) ||
    findByPrefix18(ctx.prefix18) ||
    store.latestByClient?.[clientKind] ||
    store.latestBoardId
  );
}

function formatSummaryText(board) {
  const done = board.steps.filter((s) => s.status === 'done').length;
  const lines = board.steps.map((s, idx) => {
    const mark =
      s.status === 'done'
        ? '[✓]'
        : s.status === 'in_progress'
          ? '[▶]'
          : s.status === 'skipped'
            ? '[-]'
            : s.status === 'failed'
              ? '[!]'
              : '[ ]';
    return `  ${mark} ${idx}: ${s.title}`;
  });
  return `Top-Right Todo Box [${board.boardId}] (${board.client}) "${board.title}" (${done}/${board.steps.length} done)\n${lines.join('\n')}`;
}

const TOOLS = [
  {
    name: 'todo_open_box',
    title: '右上角固定可折叠 Todo 任务框',
    description:
      'Pin/update the Top-Right Collapsible Floating Todo Box (always fixed at the top-right corner of the conversation window so it never scrolls away, collapsible into a mini pill). Call ONCE at the start of any ≥2-step task, then call todo_tick as each step completes to cross out items in real time.',
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Concise title for the Todo Box header (e.g. "重构鉴权模块并验证测试").',
        },
        steps: {
          type: 'array',
          description: 'Ordered list of 2-12 task items. Mark the first active item "in_progress" and upcoming items "pending".',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short imperative task title (no leading numbers).' },
              status: {
                type: 'string',
                enum: ['pending', 'in_progress', 'done', 'skipped', 'failed'],
              },
              note: { type: 'string', description: 'Optional brief note.' },
            },
            required: ['title'],
          },
        },
        board_id: {
          type: 'string',
          description: 'Optional custom board identifier; auto-generated if omitted.',
        },
        conversation_title: {
          type: 'string',
          description: 'Optional current conversation title or task subject for per-window isolation.',
        },
        conversation_id: {
          type: 'string',
          description: 'Optional current conversation ID for per-window isolation.',
        },
      },
      required: ['steps'],
    },
  },
  {
    name: 'todo_tick',
    title: '实时划掉右上角 Todo 项',
    description:
      'Cross out (strikethrough + checkmark) completed items in the Top-Right Pinned Todo Box in real time. Call immediately after each step finishes. At final closure, pass complete_all=true.',
    inputSchema: {
      type: 'object',
      properties: {
        board_id: {
          type: 'string',
          description: 'Board ID returned by todo_open_box (defaults to current conversation/window latest).',
        },
        done_indices: {
          type: 'array',
          items: { type: 'integer' },
          description: '0-based step indices to mark as "done" (crossed out with strikethrough).',
        },
        active_index: {
          type: 'integer',
          description: '0-based step index currently "in_progress" (pass -1 when all done).',
        },
        complete_all: {
          type: 'boolean',
          description: 'Set true when all remaining steps are finished to cross off every item cleanly.',
        },
        steps: {
          type: 'array',
          description: 'Optional full replacement steps array (use when dynamically inserting/re-planning steps).',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              status: {
                type: 'string',
                enum: ['pending', 'in_progress', 'done', 'skipped', 'failed'],
              },
              note: { type: 'string' },
            },
            required: ['title', 'status'],
          },
        },
        title: {
          type: 'string',
          description: 'Optional updated board title.',
        },
        conversation_title: {
          type: 'string',
          description: 'Optional current conversation title for targeting the window board when board_id is omitted.',
        },
        conversation_id: {
          type: 'string',
          description: 'Optional current conversation ID for targeting the conversation board when board_id is omitted.',
        },
      },
    },
  },
];

const MODELS_USAGE_RESOURCE = {
  uri: MODELS_USAGE_URI,
  name: 'models-usage-dashboard',
  title: 'Models & Usage',
  description:
    'Tri-Model Orchestra Models & Usage dashboard (Gemini 4 / Claude 5.5 / Codex Plus quotas, reset countdowns, Codex default model switcher and Plus zero-billing guard).',
  mimeType: MCP_APP_MIME,
  _meta: { ui: { prefersBorder: false } },
};

const APP_ONLY_META = { ui: { visibility: ['app'] } };

const USAGE_TOOLS = [
  {
    name: 'open_models_usage',
    title: 'Models & Usage',
    description:
      'Open the Tri-Model Orchestra "Models & Usage" dashboard: live remaining quota + reset countdowns for Google Gemini 4 (Neon/Carbon/Hydrogen/Orchestrator), Anthropic Claude 5.5 (Opus/Sonnet) and OpenAI Codex Plus (ChatGPT Plus OAuth, 5h/7d windows), the current dynamic routing recommendation, and the Codex Plus zero-API-billing guard status. All arguments are optional.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: {
          type: 'boolean',
          description: 'Force a fresh aggregation instead of a cached snapshot from the last few seconds (default true).',
        },
        focus: {
          type: 'string',
          enum: ['all', 'gemini', 'claude', 'codex', 'guard'],
          description: 'Optional section to highlight in the dashboard (default "all").',
        },
      },
    },
    _meta: {
      ui: { resourceUri: MODELS_USAGE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Models & Usage' },
          { type: 'aux_pane', title: 'Models & Usage', hideFloatingComposer: true },
        ],
      },
    },
  },
  {
    name: 'usage_get_snapshot',
    title: 'Models & Usage snapshot (app-only)',
    description: 'App-only: return the latest Tri-Model Models & Usage snapshot for the dashboard.',
    inputSchema: {
      type: 'object',
      properties: {
        refresh: { type: 'boolean', description: 'Bypass the short in-memory cache.' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'codex_set_default_model',
    title: 'Set Codex default model (app-only)',
    description:
      'App-only: set top-level `model` (and optional `model_reasoning_effort`) in ~/.codex/config.toml, then return a fresh snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Codex model slug from models_cache.json (e.g. gpt-6.3-astra, gpt-6.2-sol).' },
        reasoning_effort: {
          type: 'string',
          description: 'Optional reasoning effort supported by the model (low/medium/high/xhigh/max/ultra/persistent).',
        },
      },
      required: ['slug'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'codex_update_plus_lock',
    title: 'Update Codex Plus guard (app-only)',
    description:
      'App-only: update the Codex Plus zero-billing guard (enable flag, 5h/7d circuit thresholds, HUD usage pin) and optionally repair ~/.codex/config.toml (backup first). Returns a fresh snapshot.',
    inputSchema: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        maxUsedPercent5h: { type: 'number', minimum: 10, maximum: 100 },
        maxUsedPercent7d: { type: 'number', minimum: 10, maximum: 100 },
        alwaysShowHudUsage: { type: 'boolean' },
        repairConfig: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'orchestra_update_roles',
    title: 'Update Tri-Model Orchestra role routing (app-only)',
    description:
      'App-only: save user hard-rule routing preferences (light, primary, escalation, executor, autoEscalate, escalateFailThreshold, escalateFileThreshold) read directly by sidebar_subagent.ps1.',
    inputSchema: {
      type: 'object',
      properties: {
        light: { type: 'string' },
        primary: { type: 'string' },
        escalation: { type: 'string' },
        executor: { type: 'string' },
        webSearch: { type: 'string' },
        autoEscalate: { type: 'boolean' },
        escalateFailThreshold: { type: 'number', minimum: 1, maximum: 5 },
        escalateFileThreshold: { type: 'number', minimum: 2, maximum: 20 },
        conductor: { type: 'string' },
        scout: { type: 'string' },
        builder: { type: 'string' },
        writer: { type: 'string' },
        reviewer: { type: 'string' },
        codexCoBuild: { type: 'string' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'external_providers_list',
    title: 'List external official API providers (app-only)',
    description:
      'App-only: list built-in official API provider presets (DeepSeek, OpenAI, Anthropic, SiliconFlow, Kimi, Zhipu, DashScope, OpenRouter, Hunyuan) and custom OpenAI-compatible endpoints stored in ~/.agent-vault/external_providers.json (keys masked).',
    inputSchema: { type: 'object', properties: {} },
    _meta: APP_ONLY_META,
  },
  {
    name: 'external_provider_save',
    title: 'Save external API provider config (app-only)',
    description:
      'App-only: save or update an official or custom OpenAI-compatible API provider in ~/.agent-vault/external_providers.json (SID ACL / 0600). Raw API keys are never returned.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        shortName: { type: 'string' },
        tag: { type: 'string' },
        color: { type: 'string' },
        protocol: { type: 'string', enum: ['openai', 'anthropic'] },
        baseUrl: { type: 'string' },
        apiKey: { type: 'string' },
        clearKey: { type: 'boolean' },
        defaultModel: { type: 'string' },
        models: { type: 'array', items: { type: 'string' } },
        enabled: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'external_provider_delete',
    title: 'Reset or delete external API provider (app-only)',
    description: 'App-only: clear saved API key for a built-in provider or delete a custom OpenAI-compatible provider.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'external_provider_test',
    title: 'Test external API provider connectivity & official balance (app-only)',
    description: 'App-only: ping one provider (id) or all configured providers (id="all") to check latency and official account balance.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string' } },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'external_provider_set_route',
    title: 'Set auxiliary external API route (app-only)',
    description: 'App-only: assign an enabled external official API provider as the default auxiliary offload route for external_model_ask.',
    inputSchema: {
      type: 'object',
      properties: { providerId: { type: 'string' } },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'workbuddy_ui_update_config',
    title: 'Update WorkBuddy Code CLI default models (app-only)',
    description: 'App-only: persist WorkBuddy defaultModel, searchModel, and defaultEffort from Models & Usage UI.',
    inputSchema: {
      type: 'object',
      properties: {
        defaultModel: { type: 'string' },
        searchModel: { type: 'string' },
        defaultEffort: { type: 'string' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'workbuddy_ui_ping',
    title: 'Ping official WorkBuddy Code CLI login & latency (app-only)',
    description: 'App-only: run a fast live connectivity test against the official WorkBuddy Code CLI.',
    inputSchema: { type: 'object', properties: {} },
    _meta: APP_ONLY_META,
  },
  {
    name: 'workbuddy_ui_update_quota',
    title: 'Update WorkBuddy monthly credit quota ledger (app-only)',
    description:
      'App-only: update or calibrate WorkBuddy monthly credit quota (planLabel, monthlyBase, checkinBonus, usedBase, remaining, resetMonth) from Models & Usage UI.',
    inputSchema: {
      type: 'object',
      properties: {
        planLabel: { type: 'string' },
        monthlyBase: { type: 'number' },
        checkinBonus: { type: 'number' },
        usedBase: { type: 'number' },
        remaining: { type: 'number' },
        resetMonth: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'workbuddy_ui_checkin_now',
    title: 'Run WorkBuddy daily auto check-in now (app-only)',
    description:
      'App-only: execute WorkBuddy daily credit auto-checkin script immediately and return updated check-in & monthly quota status.',
    inputSchema: {
      type: 'object',
      properties: {
        force: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'parallel_chat_get_state',
    title: 'Get isolated Parallel Chat sessions & catalog (app-only)',
    description: 'App-only: read isolated multi-model parallel chat sessions and model catalog for Models & Usage.',
    inputSchema: { type: 'object', properties: {} },
    _meta: APP_ONLY_META,
  },
  {
    name: 'parallel_chat_new',
    title: 'Create isolated Parallel Chat session (app-only)',
    description: 'App-only: create a new isolated parallel chat session.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        modelRef: { type: 'string' },
        effort: { type: 'string' },
        mode: { type: 'string' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'parallel_chat_delete',
    title: 'Delete isolated Parallel Chat session (app-only)',
    description: 'App-only: delete a parallel chat session by sessionId.',
    inputSchema: {
      type: 'object',
      properties: { sessionId: { type: 'string' } },
      required: ['sessionId'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'parallel_chat_model',
    title: 'Switch Parallel Chat session model/effort/mode (app-only)',
    description: 'App-only: switch modelRef, effort, or mode mid-conversation in an isolated parallel chat session.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        modelRef: { type: 'string' },
        effort: { type: 'string' },
        mode: { type: 'string' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'parallel_chat_send',
    title: 'Send message in isolated Parallel Chat (app-only)',
    description: 'App-only: send a message to WorkBuddy / Official External API / Codex Plus inside the isolated parallel chat workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        sessionId: { type: 'string' },
        prompt: { type: 'string' },
        modelRef: { type: 'string' },
        effort: { type: 'string' },
        mode: { type: 'string' },
      },
      required: ['prompt'],
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'workbench_launch',
    title: 'Launch Parallel Workbench standalone window (app-only)',
    description: 'App-only: start or reuse the loopback Parallel Workbench server (127.0.0.1:3095) and open it in desktop Google Chrome with multi-window, voice input, and Git Worktree sandbox support.',
    inputSchema: {
      type: 'object',
      properties: {
        appMode: { type: 'boolean' },
        sessionId: { type: 'string' },
        restart: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'dsh_native_launch',
    title: 'Launch Native DeepSeek Harness window (app-only)',
    description: 'App-only: sync all Antigravity MCP plugins, Skills, and one-way CoT-stripped memories into Native DeepSeek Harness (127.0.0.1:3080), start/reuse dsh web, and jump to the native DSH window in desktop Chrome.',
    inputSchema: {
      type: 'object',
      properties: {
        appMode: { type: 'boolean' },
        restart: { type: 'boolean' },
      },
    },
    _meta: APP_ONLY_META,
  },
  {
    name: 'external_model_ask',
    title: 'Call configured external official API provider',
    description:
      'Send a prompt to a user-configured official external AI provider (DeepSeek, OpenAI API, Anthropic API, SiliconFlow, Kimi, GLM, Qwen, OpenRouter, Hunyuan, or custom OpenAI-compatible endpoint) stored in ~/.agent-vault/external_providers.json.',
    inputSchema: {
      type: 'object',
      properties: {
        providerId: { type: 'string', description: 'Optional provider ID (defaults to configured auxiliary route or first enabled provider).' },
        model: { type: 'string', description: 'Optional model override.' },
        system: { type: 'string', description: 'Optional system prompt.' },
        prompt: { type: 'string', description: 'User prompt to send.' },
        maxTokens: { type: 'number' },
        temperature: { type: 'number' },
      },
      required: ['prompt'],
    },
  },
];

const USAGE_TOOL_NAMES = new Set(USAGE_TOOLS.map((t) => t.name));

function isAppOnlyTool(tool) {
  const vis = tool?._meta?.ui?.visibility;
  return Array.isArray(vis) && vis.length > 0 && !vis.includes('model');
}

function listToolsForClient() {
  // Inside DeepSeek Harness (`DSH_TODO_ONLY=1`), expose strictly Todo HUD tools (`todo_open_box`, `todo_tick`)
  // and never expose Codex / Antigravity model-management or external_model_ask tools.
  if (process.env.DSH_TODO_ONLY === '1') {
    return [...TOOLS];
  }
  // Codex has no MCP App host: hide app-only tools so its model never sees them.
  const usage = clientKind === 'codex' ? USAGE_TOOLS.filter((t) => !isAppOnlyTool(t)) : USAGE_TOOLS;
  return [...TOOLS, ...usage];
}

let aggregatorPromise = null;
function loadAggregator() {
  if (!aggregatorPromise) {
    aggregatorPromise = import(pathToFileURL(AGGREGATOR_PATH).href).catch((err) => {
      aggregatorPromise = null;
      throw err;
    });
  }
  return aggregatorPromise;
}

let externalProvidersPromise = null;
function loadExternalProviders() {
  if (!externalProvidersPromise) {
    externalProvidersPromise = import(pathToFileURL(EXTERNAL_PROVIDERS_PATH).href).catch((err) => {
      externalProvidersPromise = null;
      throw err;
    });
  }
  return externalProvidersPromise;
}

let parallelChatPromise = null;
function loadParallelChat() {
  if (!parallelChatPromise) {
    parallelChatPromise = import(pathToFileURL(PARALLEL_CHAT_PATH).href).catch((err) => {
      parallelChatPromise = null;
      throw err;
    });
  }
  return parallelChatPromise;
}

let snapshotCache = { at: 0, snapshot: null };

async function getUsageSnapshot({ refresh = false } = {}) {
  const now = Date.now();
  const extMod = await loadExternalProviders().catch(() => null);
  const externalProviders = extMod ? extMod.getExternalProvidersPublic() : null;
  const pcMod = await loadParallelChat().catch(() => null);
  let parallelChat = null;
  if (pcMod) {
    try {
      parallelChat = await Promise.resolve(pcMod.getChatState());
    } catch {
      parallelChat = null;
    }
  }
  if (!refresh && snapshotCache.snapshot && now - snapshotCache.at < SNAPSHOT_CACHE_TTL_MS) {
    return { ...snapshotCache.snapshot, externalProviders, parallelChat };
  }
  const agg = await loadAggregator();
  const snapshot = await agg.collectUsageSnapshot({
    preferredThreadId: (process.env.CODEX_THREAD_ID || '').trim() || null,
    persist: true,
  });
  snapshotCache = { at: Date.now(), snapshot };
  return { ...snapshot, externalProviders, parallelChat };
}

function fmtCountdown(iso) {
  if (!iso) return '未知';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return String(iso);
  const diff = ts - Date.now();
  if (diff <= 0) return `${iso}（已到重置时间）`;
  const mins = Math.round(diff / 60000);
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  const rel = d > 0 ? `${d}天${h}小时` : h > 0 ? `${h}小时${m}分` : `${m}分`;
  return `${iso}（约 ${rel} 后）`;
}

function fmtPct(v) {
  return typeof v === 'number' && Number.isFinite(v) ? `${Math.round(v * 10) / 10}%` : 'n/a';
}

function formatUsageSummary(snap, focus = 'all') {
  const lines = [];
  lines.push(`Models & Usage 快照 @ ${snap?.fetchedAt || 'n/a'}${focus && focus !== 'all' ? `（聚焦: ${focus}）` : ''}`);
  if (snap?.orchestra) {
    lines.push(`• Tri-Model Orchestra 路由: ${snap.orchestra.label}`);
    const r = snap.orchestra.recommended || {};
    lines.push(`  推荐: scout=${r.scout} · builder=${r.builder} · writer=${r.writer} · reviewer=${r.reviewer}`);
  }
  const ag = snap?.antigravity || {};
  const fams = Array.isArray(ag.families) ? ag.families : [];
  if (!ag.available) {
    lines.push('• Antigravity (Gemini 4 / Claude 5.5) 额度: 暂不可用（LanguageServer 未连接且无缓存）');
  } else {
    const src = ag.source === 'cached_snapshot' ? `缓存 @ ${ag.fetchedAt}` : '实时';
    lines.push(`• ${ag.tierName || ag.planName || 'Antigravity'}（${src}）`);
    for (const provider of ['gemini', 'claude']) {
      const pool = ag.pools?.[provider] || {};
      const title = provider === 'gemini' ? 'Google Gemini 4' : 'Anthropic Claude 5.5';
      lines.push(`  ${title}: 剩余 ${fmtPct(pool.remainingPercent)} · 重置 ${fmtCountdown(pool.resetTime)}`);
      for (const f of fams.filter((x) => x.provider === provider)) {
        const active = (f.variants || []).find((v) => v.isActiveDefault);
        lines.push(
          `    - ${f.displayName}: 剩余 ${fmtPct(f.remainingPercent)}${active ? ` [当前默认: ${active.label}]` : ''}`
        );
      }
    }
  }
  const cx = snap?.codex || {};
  const q = cx.quotas || {};
  lines.push(
    `• OpenAI Codex ${String(cx.planType || 'plus').toUpperCase()}（ChatGPT 会员 OAuth · 0 API 扣费）: 默认模型 ${cx.activeModel || 'n/a'} / effort=${cx.reasoningEffort || 'n/a'} · service_tier=${cx.serviceTier || 'n/a'}`
  );
  lines.push(
    `  5h 窗口剩余 ${fmtPct(q.window5h?.remainingPercent)} · 重置 ${fmtCountdown(q.window5h?.resetsAtIso)}`
  );
  lines.push(
    `  7d 周窗口剩余 ${fmtPct(q.window7d?.remainingPercent)} · 重置 ${fmtCountdown(q.window7d?.resetsAtIso)}`
  );
  const pl = cx.plusLock || {};
  const checks = pl.checks || {};
  const total = Object.keys(checks).length;
  const passed = Object.values(checks).filter(Boolean).length;
  lines.push(
    `• 🔒 Plus 防扣费锁: ${pl.enabled ? '已启用' : '未启用'} · 状态=${pl.status || 'n/a'} · 熔断=${pl.circuitState || 'n/a'} · 安全检查 ${passed}/${total} 通过 · 阈值 5h ${pl.settings?.maxUsedPercent5h ?? 'n/a'}% / 7d ${pl.settings?.maxUsedPercent7d ?? 'n/a'}%`
  );
  for (const reason of pl.blockReasons || []) lines.push(`  ⚠ ${reason}`);
  for (const w of pl.warnings || []) lines.push(`  ⚠ ${w}`);
  const wb = snap?.externalProviders?.workbuddy;
  if (wb) {
    const wbModel = wb.defaultModelMeta ? `${wb.defaultModelMeta.label} (${wb.defaultModelMeta.creditRate})` : wb.defaultModel || 'deepseek-v4-pro';
    const wbQ = wb.quota;
    const wbQuotaStr =
      wbQ?.calibrated && wbQ.monthlyTotal !== null
        ? ` · 剩余 ${wbQ.remaining} / 本月总额 ${wbQ.monthlyTotal} · 已用 ${wbQ.usedTotal}`
        : ` · 未校准（待填入真实月度总额，本机已耗 ${wbQ?.trackedUsed ?? 0} 积分）`;
    const wbCotStr = wb.cotIsolation !== false ? ' · CoT隔离=ON' : '';
    const wbCred = wb.telemetry && wb.telemetry.totalCalls > 0 ? ` · 本机桥接已耗 ${wb.telemetry.totalCreditsUsed} 积分 (${wb.telemetry.totalCalls} 次)` : '';
    lines.push(
      `• WorkBuddy 会员积分池（官方 CLI ${wb.installed ? `v${wb.version || 'CLI'}` : '未安装'} · 持久登录${wbCotStr}）: 默认 ${wbModel} / effort=${wb.defaultEffort || 'medium'} · 搜索 ${wb.searchModel || 'deepseek-v4.1-flash'}${wbQuotaStr}${wbCred}`
    );
  }
  return lines.join('\n');
}

function toolResult(text, structuredContent, isError = false) {
  const result = { content: [{ type: 'text', text }], isError };
  if (structuredContent && typeof structuredContent === 'object') {
    result.structuredContent = structuredContent;
  }
  return result;
}

async function handleUsageTool(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  try {
    if (name === 'open_models_usage') {
      const focus = typeof a.focus === 'string' && a.focus ? a.focus : 'all';
      const snap = await getUsageSnapshot({ refresh: a.refresh !== false });
      return toolResult(formatUsageSummary(snap, focus), { ...snap, view: { focus } });
    }

    if (name === 'usage_get_snapshot') {
      const snap = await getUsageSnapshot({ refresh: a.refresh === true });
      return toolResult(formatUsageSummary(snap), snap);
    }

    if (name === 'codex_set_default_model') {
      const slug = typeof a.slug === 'string' ? a.slug.trim() : '';
      if (!slug) return toolResult('codex_set_default_model: 缺少必填参数 slug。', null, true);
      const effort =
        typeof a.reasoning_effort === 'string' && a.reasoning_effort.trim()
          ? a.reasoning_effort.trim()
          : undefined;
      const agg = await loadAggregator();
      const updated = agg.setCodexDefaultModel({ slug, reasoningEffort: effort });
      const snap = await getUsageSnapshot({ refresh: true });
      return toolResult(
        `Codex 默认模型已切换为 ${updated.model}（reasoning_effort=${updated.reasoningEffort}）。`,
        { ...snap, lastAction: { type: 'codex_set_default_model', ok: true, updated } }
      );
    }

    if (name === 'codex_update_plus_lock') {
      const patch = {};
      for (const key of ['enabled', 'alwaysShowHudUsage']) {
        if (typeof a[key] === 'boolean') patch[key] = a[key];
      }
      for (const key of ['maxUsedPercent5h', 'maxUsedPercent7d']) {
        if (a[key] !== undefined && a[key] !== null && a[key] !== '') {
          const n = Number(a[key]);
          if (!Number.isFinite(n)) {
            return toolResult(`codex_update_plus_lock: ${key} 必须是 10-100 之间的数字。`, null, true);
          }
          patch[key] = Math.min(100, Math.max(10, Math.round(n)));
        }
      }
      const agg = await loadAggregator();
      const settings = Object.keys(patch).length > 0 ? agg.updatePlusLockSettings(patch) : null;
      const repair = a.repairConfig === true ? agg.repairCodexConfigToml() : null;
      const snap = await getUsageSnapshot({ refresh: true });
      const parts = [];
      if (settings) parts.push(`Plus 防扣费锁设置已更新: ${JSON.stringify(patch)}`);
      if (repair) {
        parts.push(
          repair.repaired
            ? `config.toml 已修复 ${repair.changes} 处（备份: ${repair.backupPath}）`
            : `config.toml 无需修复${repair.reason ? `（${repair.reason}）` : ''}`
        );
      }
      if (parts.length === 0) parts.push('未提供任何变更参数，已返回最新快照。');
      return toolResult(parts.join('\n'), {
        ...snap,
        lastAction: { type: 'codex_update_plus_lock', ok: true, patch, repair },
      });
    }

    if (name === 'orchestra_update_roles') {
      const agg = await loadAggregator();
      const roles = agg.updateOrchestraRoles(a);
      const snap = await getUsageSnapshot({ refresh: true });
      return toolResult(`AI 协同角色分配已更新: ${JSON.stringify(roles)}`, {
        ...snap,
        lastAction: { type: 'orchestra_update_roles', ok: true, roles },
      });
    }

    if (name === 'external_providers_list') {
      const ext = await loadExternalProviders();
      const externalProviders = ext.getExternalProvidersPublic();
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`已配置 ${externalProviders.configuredCount}/${externalProviders.totalCount} 个外部官方 API 厂商`, {
        ...snap,
        externalProviders,
      });
    }

    if (name === 'external_provider_save') {
      const ext = await loadExternalProviders();
      const res = ext.saveExternalProvider(a);
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`外部 API 厂商「${res.savedId}」已安全保存至本机保险箱。`, {
        ...snap,
        externalProviders: res.state,
        lastAction: { type: 'external_provider_save', ok: true, savedId: res.savedId },
      });
    }

    if (name === 'external_provider_delete') {
      const ext = await loadExternalProviders();
      const state = ext.deleteExternalProvider(a.id);
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`已清理外部 API 厂商「${a.id}」配置。`, {
        ...snap,
        externalProviders: state,
        lastAction: { type: 'external_provider_delete', ok: true, id: a.id },
      });
    }

    if (name === 'external_provider_test') {
      const ext = await loadExternalProviders();
      const res = await ext.testExternalProvider(a.id || 'all');
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`已完成 ${res.tested} 个外部 API 厂商的连通性与官方余额检测。`, {
        ...snap,
        externalProviders: res.state,
        lastAction: { type: 'external_provider_test', ok: true, tested: res.tested },
      });
    }

    if (name === 'external_provider_set_route') {
      const ext = await loadExternalProviders();
      const state = ext.setWebTaskProvider(a.providerId || '');
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(
        state.webTaskProviderId
          ? `已将辅助外部 API 默认路由设为「${state.webTaskProviderId}」。`
          : '已恢复仅使用主力三模型（未设置默认外部 API 路由）。',
        {
          ...snap,
          externalProviders: state,
          lastAction: { type: 'external_provider_set_route', ok: true, providerId: state.webTaskProviderId },
        }
      );
    }

    if (name === 'workbuddy_ui_update_config') {
      const ext = await loadExternalProviders();
      const state = ext.updateWorkbuddyConfig(a);
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`WorkBuddy 默认配置已更新。`, {
        ...snap,
        externalProviders: state,
        lastAction: { type: 'workbuddy_ui_update_config', ok: true },
      });
    }

    if (name === 'workbuddy_ui_ping') {
      const ext = await loadExternalProviders();
      const res = await ext.pingWorkbuddyLive();
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(
        res.ping.ok
          ? `WorkBuddy 后台桥接连通正常（${res.ping.latencyMs}ms）`
          : `WorkBuddy 连通检测未通过：${res.ping.error}`,
        {
          ...snap,
          externalProviders: res.state,
          lastAction: { type: 'workbuddy_ui_ping', ok: res.ping.ok, ping: res.ping },
        },
        false
      );
    }

    if (name === 'workbuddy_ui_update_quota') {
      const ext = await loadExternalProviders();
      const quota = ext.updateWorkbuddyQuota(a);
      const externalProviders = ext.getExternalProvidersPublic();
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(
        `WorkBuddy 本月积分账本已更新：剩余 ${quota.remaining} / 本月总额 ${quota.monthlyTotal} · 已用 ${quota.usedTotal}（${quota.remainingPercent}%）`,
        {
          ...snap,
          externalProviders,
          lastAction: { type: 'workbuddy_ui_update_quota', ok: true, quota },
        },
        false
      );
    }

    if (name === 'workbuddy_ui_checkin_now') {
      const ext = await loadExternalProviders();
      const res = await ext.runWorkbuddyCheckinNow({ force: a.force === true });
      const snap = await getUsageSnapshot({ refresh: false });
      const msg = res.ok
        ? `WorkBuddy 每日签到已完成：${res.checkin?.lastMessage || res.checkin?.lastStatus || 'OK'}`
        : `WorkBuddy 每日签到未通过：${res.error || res.checkin?.lastMessage || '未知错误'}`;
      return toolResult(
        msg,
        {
          ...snap,
          externalProviders: res.state,
          lastAction: {
            type: 'workbuddy_ui_checkin_now',
            ok: Boolean(res.ok),
            checkin: res.checkin,
            quota: res.quota,
            error: res.error || '',
          },
        },
        false
      );
    }

    if (name === 'parallel_chat_get_state') {
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult('平行对话状态已加载', { ...snap, lastAction: { type: 'parallel_chat_get_state', ok: true } });
    }

    if (name === 'parallel_chat_new') {
      const pc = await loadParallelChat();
      const created = pc.createChatSession(a || {});
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`已创建平行对话会话: ${created.session?.title || created.session?.id}`, {
        ...snap,
        lastAction: { type: 'parallel_chat_new', ok: true, sessionId: created.session?.id },
      });
    }

    if (name === 'parallel_chat_delete') {
      const pc = await loadParallelChat();
      pc.deleteChatSession(a.sessionId);
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult('已删除平行对话会话', {
        ...snap,
        lastAction: { type: 'parallel_chat_delete', ok: true },
      });
    }

    if (name === 'parallel_chat_model') {
      const pc = await loadParallelChat();
      const updated = pc.updateChatSessionModel(a || {});
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`平行对话模型已切换为 ${updated.session?.modelRef || ''}`, {
        ...snap,
        lastAction: { type: 'parallel_chat_model', ok: true, modelRef: updated.session?.modelRef },
      });
    }

    if (name === 'parallel_chat_send') {
      const pc = await loadParallelChat();
      const sent = await pc.sendChatMessage(a || {});
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`平行对话回复已生成 (${sent.message?.modelLabel || ''})`, {
        ...snap,
        lastAction: { type: 'parallel_chat_send', ok: true, message: sent.message },
      });
    }

    if (name === 'workbench_launch') {
      const launcherScript = path.join(PLUGIN_ROOT, 'workbench', 'launch_workbench.ps1');
      if (!fs.existsSync(launcherScript)) {
        return toolResult('Parallel Workbench 启动脚本不存在。', null, true);
      }
      const psArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', launcherScript];
      if (a.appMode !== false) psArgs.push('-AppMode');
      if (a.restart === true) psArgs.push('-Restart');
      if (typeof a.sessionId === 'string' && a.sessionId.trim()) {
        psArgs.push('-SessionId', a.sessionId.trim());
      }
      const out = execFileSync('powershell.exe', psArgs, {
        encoding: 'utf8',
        timeout: 25000,
        windowsHide: true,
      });
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult(`Parallel Workbench 独立多窗口工作台已在 Chrome 打开。`, {
        ...snap,
        lastAction: { type: 'workbench_launch', ok: true, output: String(out || '').trim().slice(0, 400) },
      });
    }

    if (name === 'dsh_native_launch') {
      const dshLauncher = path.join(path.resolve(PLUGIN_ROOT, '..'), 'dsh-collab', 'scripts', 'launch_native_dsh.ps1');
      if (!fs.existsSync(dshLauncher)) {
        return toolResult('未找到原生 DeepSeek Harness 启动器脚本。', null, true);
      }
      const psArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', dshLauncher];
      if (a.appMode === true) psArgs.push('-AppMode');
      if (a.restart === true) psArgs.push('-Restart');
      const out = execFileSync('powershell.exe', psArgs, {
        encoding: 'utf8',
        timeout: 55000,
        windowsHide: true,
      });
      const snap = await getUsageSnapshot({ refresh: false });
      return toolResult('原生 DeepSeek Harness (127.0.0.1:3080) 已注入全部共享插件与记忆并在 Chrome 打开。', {
        ...snap,
        lastAction: { type: 'dsh_native_launch', ok: true, output: String(out || '').trim().slice(0, 400) },
      });
    }

    if (name === 'external_model_ask') {
      const ext = await loadExternalProviders();
      const res = await ext.invokeExternalModel({
        providerId: a.providerId,
        model: a.model,
        system: a.system,
        prompt: a.prompt,
        maxTokens: a.maxTokens,
        temperature: a.temperature,
      });
      return toolResult(
        `[${res.providerName} · ${res.model} · ${res.latencyMs}ms]\n\n${res.text}`,
        res
      );
    }
  } catch (err) {
    return toolResult(`${name} 执行失败: ${err?.message || String(err)}`, null, true);
  }
  return null;
}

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
      const clientProto = params?.protocolVersion || '2025-03-26';
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: clientProto,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: 'plan-and-execute-todo',
            version: '3.1.0',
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
      send({ jsonrpc: '2.0', id, result: { resources: [MODELS_USAGE_RESOURCE] } });
      return;
    }

    if (method === 'resources/read') {
      const uri = String(params?.uri || '');
      if (uri !== MODELS_USAGE_URI) {
        send({ jsonrpc: '2.0', id, error: { code: -32002, message: `Resource not found: ${uri}` } });
        return;
      }
      let html;
      try {
        html = fs.readFileSync(MODELS_USAGE_HTML, 'utf8').replace(/^\uFEFF/, '');
      } catch (err) {
        send({
          jsonrpc: '2.0',
          id,
          error: { code: -32603, message: `Failed to read ${MODELS_USAGE_HTML}: ${err.message}` },
        });
        return;
      }
      send({
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: MODELS_USAGE_URI,
              mimeType: MCP_APP_MIME,
              text: html,
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        },
      });
      return;
    }

    if (method === 'resources/templates/list') {
      send({ jsonrpc: '2.0', id, result: { resourceTemplates: [] } });
      return;
    }

    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: listToolsForClient() } });
      return;
    }

    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments || {};

      if (process.env.DSH_TODO_ONLY === '1' && name !== 'todo_open_box' && name !== 'todo_tick') {
        send({
          jsonrpc: '2.0',
          id,
          result: toolResult(
            `安全隔离拦截：DeepSeek Harness 环境下 plan_todo 仅开放 todo_open_box 与 todo_tick（拒绝调用 ${String(name || '')}）。`,
            null,
            true
          ),
        });
        return;
      }

      if (USAGE_TOOL_NAMES.has(name)) {
        const usageResult = await handleUsageTool(name, args);
        send({ jsonrpc: '2.0', id, result: usageResult });
        return;
      }

      ensureTopRightHudRunning();

      if (name === 'todo_open_box') {
        const ctx = await resolveWindowAndConversation(args, 'todo_open_box');
        const store = loadStore();
        const now = Date.now();
        const boardId =
          typeof args.board_id === 'string' && args.board_id.trim()
            ? args.board_id.trim()
            : `${clientKind}-${now.toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
        const existing = store.boards[boardId];
        const isSubBoard = Boolean(ctx.isSubagent || existing?.isSubagent);
        const resolvedCid = ctx.conversationId || existing?.conversationId || '';

        // Auto-dismiss any older unfinished boards belonging to this exact same conversationId
        // so superseded boards never linger in todo_boards.json
        if (resolvedCid) {
          for (const [oldId, oldB] of Object.entries(store.boards)) {
            if (oldId !== boardId && oldB && oldB.conversationId === resolvedCid && !oldB.allDone) {
              oldB.dismissed = true;
            }
          }
        }

        const board = {
          boardId,
          client: clientKind,
          conversationId: resolvedCid,
          windowTitle: isSubBoard ? ctx.windowTitle || '' : ctx.windowTitle || existing?.windowTitle || '',
          isSubagent: isSubBoard,
          title:
            typeof args.title === 'string' && args.title.trim()
              ? args.title.trim()
              : 'Todo List',
          steps: normalizeSteps(args.steps || []),
          allDone: false,
          completedAt: existing?.completedAt || null,
          dismissed: false,
          createdAt: existing?.createdAt || now,
          updatedAt: now,
        };
        updateCompletionState(board, now);

        store.boards[boardId] = board;
        if (!isSubBoard) {
          store.latestBoardId = boardId;
          store.latestByClient[clientKind] = boardId;
          const winPrefix = normalizePrefix18(board.windowTitle);
          if (winPrefix) {
            store.byWindowTitle[winPrefix] = boardId;
          }
        }
        if (board.conversationId) {
          store.byConversationId[board.conversationId] = boardId;
          if (!store.byConversation || typeof store.byConversation !== 'object') {
            store.byConversation = {};
          }
          store.byConversation[board.conversationId] = boardId;
        }
        saveStore(store);

        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: formatSummaryText(board) }],
            structuredContent: board,
            isError: false,
          },
        });
        return;
      }

      if (name === 'todo_tick') {
        const ctx = await resolveWindowAndConversation(args, 'todo_tick');
        const store = loadStore();
        const targetId = findMatchingBoardId(store, args, ctx);

        if (!targetId || !store.boards[targetId]) {
          send({
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: 'No active Todo Box found; call todo_open_box first.' }],
              isError: true,
            },
          });
          return;
        }

        const board = store.boards[targetId];
        board.dismissed = false;
        if (!board.conversationId && ctx.conversationId) {
          board.conversationId = ctx.conversationId;
        }
        if (ctx.isSubagent) {
          board.isSubagent = true;
        }
        // Always refresh authoritative .pbtxt title when available (fixes Turn-1 conversations once titled)
        if (ctx.windowTitle) {
          board.windowTitle = ctx.windowTitle;
        }
        if (typeof args.title === 'string' && args.title.trim()) {
          board.title = args.title.trim();
        }

        if (Array.isArray(args.steps) && args.steps.length > 0) {
          board.steps = normalizeSteps(args.steps);
        } else {
          if (Array.isArray(args.done_indices)) {
            for (const idx of args.done_indices) {
              if (Number.isInteger(idx) && board.steps[idx]) {
                board.steps[idx].status = 'done';
              }
            }
          }
          if (typeof args.active_index === 'number') {
            board.steps.forEach((s, idx) => {
              if (s.status === 'in_progress' && idx !== args.active_index) {
                s.status = 'pending';
              }
            });
            if (args.active_index >= 0 && board.steps[args.active_index]) {
              board.steps[args.active_index].status = 'in_progress';
            }
          }
          if (args.complete_all === true) {
            board.steps.forEach((s) => {
              if (s.status !== 'skipped' && s.status !== 'failed') {
                s.status = 'done';
              }
            });
          }
        }

        const now = Date.now();
        board.updatedAt = now;
        updateCompletionState(board, now);

        const boardClient = board.client || clientKind;
        if (!board.isSubagent) {
          store.latestBoardId = targetId;
          store.latestByClient[boardClient] = targetId;
          const winPrefix = normalizePrefix18(board.windowTitle);
          if (winPrefix) {
            store.byWindowTitle[winPrefix] = targetId;
          }
        }
        if (board.conversationId) {
          store.byConversationId[board.conversationId] = targetId;
          if (!store.byConversation || typeof store.byConversation !== 'object') {
            store.byConversation = {};
          }
          store.byConversation[board.conversationId] = targetId;
        }
        saveStore(store);

        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: formatSummaryText(board) }],
            structuredContent: board,
            isError: false,
          },
        });
        return;
      }

      send({
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Unknown tool: ${name}` },
      });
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
      error: { code: -32603, message: err.message || 'Internal error' },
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
    process.stderr.write(`[plan-and-execute-todo] JSON parse error: ${err.message}\n`);
    return;
  }
  requestQueue = requestQueue.then(() => handleRequest(parsed)).catch((err) => {
    process.stderr.write(`[plan-and-execute-todo] Request error: ${err.message}\n`);
  });
});

rl.on('close', () => {
  // Prefer a natural event-loop drain over an immediate process.exit(): on Windows, calling
  // process.exit() while undici (fetch) keep-alive handles are still closing can trip the libuv
  // assertion `!(handle->flags & UV_HANDLE_CLOSING)` (src\win\async.c). Idle fetch sockets are
  // unref'd, so the process ends on its own; the unref'd timer is only a safety net.
  requestQueue.finally(() => {
    process.exitCode = 0;
    setTimeout(() => process.exit(0), 2000).unref();
  });
});
