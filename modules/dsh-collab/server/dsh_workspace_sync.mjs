#!/usr/bin/env node
/**
 * Antigravity -> Native DeepSeek Harness (DSH) Workspace & Session Superset Sync
 * + User-Authorized CoT-Stripped Result Handoff Store
 *
 * Enforces the exact containment & isolation invariant (`Antigravity ⊆ DSH`):
 *   1. Discovers ALL real Antigravity workspaces (`~/.gemini/config/projects/*.json`,
 *      `~/.gemini/antigravity/scratch/*`, `~/.gemini/config/plugins`, plus a dedicated
 *      `~/.dsh/antigravity-memories` workspace for outside-of-project conversations).
 *   2. Mirrors recent Antigravity main conversations (100% CoT-stripped — ZERO `thought`,
 *      `<think>`, or `reasoning` blocks) as valid two-frame Zstandard DSH sessions
 *      (`session-agy-<convId>/session.jsonl.zstd`) under their matching workspace `cwd`,
 *      and attaches them live into DSH's left-sidebar `工作区` via `/api/workspace/create`,
 *      `/api/session/create({ workspaceId, sessionId })`, and `/api/session/rename`.
 *   3. NEVER reads `~/.dsh/sessions/**` or `~/.dsh/.credentials.yaml` (strictly write-only
 *      for `session-agy-*`, tracked via `dsh-collab/.state/workspace_sync_manifest.json`).
 *   4. Provides an explicit user-authorized DSH -> Antigravity result exchange store
 *      (`dsh-collab/.state/authorized_handoffs.json`), 100% CoT-stripped.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import {
  buildDeterministicTurnPairs,
  listAntigravityMemories,
  readAntigravityMemory,
  stripAllCotFromText,
} from './agy_memory_reader.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DSH_COLLAB_ROOT = path.resolve(__dirname, '..');
const STATE_DIR = path.join(DSH_COLLAB_ROOT, '.state');
const SYNC_MANIFEST_FILE = path.join(STATE_DIR, 'workspace_sync_manifest.json');
const AUTHORIZED_HANDOFFS_FILE = path.join(STATE_DIR, 'authorized_handoffs.json');

const HOME_DIR = os.homedir();
const DSH_HOME = path.resolve(process.env.DSH_HOME || path.join(HOME_DIR, '.dsh'));
const DSH_SESSIONS_ROOT = path.join(DSH_HOME, 'sessions');
const DSH_WORKSPACE_STORAGE = path.join(DSH_HOME, 'storages', 'workspace.json');
const AGY_MEMORIES_WORKSPACE_DIR = path.join(DSH_HOME, 'antigravity-memories');

const AGY_ROOT = path.join(HOME_DIR, '.gemini', 'antigravity');
const AGY_CONFIG_DIR = path.join(HOME_DIR, '.gemini', 'config');
const AGY_PROJECTS_DIR = path.join(AGY_CONFIG_DIR, 'projects');
const AGY_PLUGINS_DIR = path.join(AGY_CONFIG_DIR, 'plugins');
const AGY_SCRATCH_DIR = path.join(AGY_ROOT, 'scratch');
const AGY_SUMMARIES_DB = path.join(AGY_ROOT, 'conversation_summaries.db');

const SKIP_PROJECT_NAMES = new Set([
  'plan-and-execute/agent_cockpit',
  'swarm/swarm_board',
]);

// ---------------------------------------------------------------------------
// JSON & Path Helpers
// ---------------------------------------------------------------------------

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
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

function writeBufferAtomic(filePath, buf) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, filePath);
}

function fileUriToPathSafe(uri) {
  if (!uri || typeof uri !== 'string') return '';
  const trimmed = uri.trim();
  if (!trimmed) return '';
  if (!/^file:\/\//i.test(trimmed)) {
    return fs.existsSync(trimmed) ? trimmed : '';
  }
  try {
    const u = new URL(trimmed);
    let p = decodeURIComponent(u.pathname || '');
    if (process.platform === 'win32' && /^\/[A-Za-z]:/.test(p)) {
      p = p.slice(1).replace(/\//g, '\\');
    }
    return p;
  } catch {
    let fallback = trimmed.replace(/^file:\/\/\/?/i, '');
    try {
      fallback = decodeURIComponent(fallback);
    } catch {}
    return process.platform === 'win32' ? fallback.replace(/\//g, '\\') : `/${fallback}`;
  }
}

function canonicalDirSafe(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return '';
  try {
    if (!fs.existsSync(dirPath)) return '';
    const st = fs.statSync(dirPath);
    if (!st.isDirectory()) return '';
    const nativeReal = typeof fs.realpathSync.native === 'function'
      ? fs.realpathSync.native(dirPath)
      : fs.realpathSync(dirPath);
    if (process.platform === 'win32' && /^[a-z]:/.test(nativeReal)) {
      return nativeReal[0].toUpperCase() + nativeReal.slice(1);
    }
    return nativeReal;
  } catch {
    return '';
  }
}

// ---------------------------------------------------------------------------
// Exact `@deepseek-ai/dsh-session-persistence-jsonl` Path & Zstd Frame Encoders
// ---------------------------------------------------------------------------

function isSafeAsciiCode(code) {
  return (
    (code >= 0x30 && code <= 0x39) || // 0-9
    (code >= 0x41 && code <= 0x5a) || // A-Z
    (code >= 0x61 && code <= 0x7a) || // a-z
    code === 0x2e || // .
    code === 0x5f || // _
    code === 0x2d // -
  );
}

export function encodeDshSegment(seg) {
  const s = String(seg || '');
  if (s === '.') return '~002E';
  if (s === '..') return '~002E~002E';
  let out = '';
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (isSafeAsciiCode(code)) {
      out += s[i];
    } else {
      out += `~${code.toString(16).toUpperCase().padStart(4, '0')}`;
    }
  }
  return out || '_empty';
}

export function computeDshProjectKey(cwd) {
  if (!cwd) return '_no-cwd';
  const normalized = String(cwd).replace(/[\/\\:]+/g, '-');
  let encoded = '';
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i);
    if (isSafeAsciiCode(code)) {
      encoded += normalized[i];
    } else {
      encoded += `~${code.toString(16).toUpperCase().padStart(4, '0')}`;
    }
  }
  const stripped = encoded.replace(/^-+/, '') || 'root';
  return `--${stripped.slice(0, 251)}--`;
}

function compressZstdFrame(utf8String) {
  const buf = Buffer.from(utf8String, 'utf8');
  return zlib.zstdCompressSync(buf, {
    params: {
      [zlib.constants.ZSTD_c_checksumFlag]: 1,
    },
  });
}

function normalizeDshTitle(raw) {
  const cleaned = stripAllCotFromText(String(raw || ''))
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '[AGY] Antigravity 对话';
  const prefixed = cleaned.startsWith('[AGY]') ? cleaned : `[AGY] ${cleaned}`;
  return prefixed.length > 80 ? `${prefixed.slice(0, 79)}…` : prefixed;
}

/**
 * Build a 100% CoT-stripped 2-frame `.v4.jsonl.zstd` buffer matching
 * `@deepseek-ai/dsh-session-persistence-jsonl` (`SESSION_FORMAT_VERSION = 4`).
 */
function buildDshSessionZstdBuffer({ sessionId, canonicalCwd, title, createdAtMs, memory }) {
  const safeCreated = Number.isSafeInteger(createdAtMs) && createdAtMs > 0 ? createdAtMs : Date.now();
  const header = {
    type: 'session',
    version: 4,
    id: sessionId,
    createdAt: safeCreated,
    cwd: canonicalCwd,
    isSeeded: false,
    delegationDepth: 0,
  };

  const convShort = String(memory.conversationId || 'agy').slice(0, 8);
  let pairs = buildDeterministicTurnPairs(memory.conversationId, memory.turns, memory.artifacts);
  if (pairs.length === 0) {
    pairs = [
      {
        stepKey: 'placeholder',
        userMsgId: `agy-u-${convShort}-init`,
        assistantMsgId: `agy-a-${convShort}-init`,
        userText: `（来自 Antigravity 的共享会话：${memory.title}）`,
        assistantText:
          '该会话已从 Antigravity 实时同步至 DeepSeek Harness（100% 物理剥离 CoT 思维链），后续轮次将自动增量追加。',
        timeMs: safeCreated,
      },
    ];
  }

  const events = [];
  let seq = 0;
  let turnNum = 1;
  let clockMs = safeCreated;

  for (const p of pairs) {
    const baseTime = Math.max(clockMs, p.timeMs || clockMs);
    events.push({
      type: 'turn/start',
      seq: seq++,
      time: baseTime,
      data: { turn: turnNum },
    });

    events.push({
      type: 'step/start',
      seq: seq++,
      time: baseTime + 1,
      data: { turn: turnNum, step: 1 },
    });

    // DSH format v2..v4 requires surface node 0 to be a protected `system/message` head inside the first step
    if (turnNum === 1) {
      events.push({
        type: 'system/message',
        seq: seq++,
        time: baseTime + 2,
        surfaceOp: 'append',
        data: {
          turn: 1,
          step: 1,
          message: {
            id: `agy-sys-${convShort}`,
            role: 'system',
            content: [],
            source: {
              kind: 'system-prompt',
              sections: [],
            },
          },
        },
      });
    }

    events.push({
      type: 'user/message',
      seq: seq++,
      time: baseTime + 3,
      surfaceOp: 'append',
      data: {
        id: p.userMsgId,
        role: 'user',
        content: [{ type: 'text', text: p.userText }],
        source: { kind: 'user' },
      },
    });

    events.push({
      type: 'assistant/message',
      seq: seq++,
      time: baseTime + 4,
      surfaceOp: 'append',
      data: {
        turn: turnNum,
        step: 1,
        stream: [],
        message: {
          id: p.assistantMsgId,
          role: 'assistant',
          content: [{ type: 'text', text: p.assistantText }],
          source: {
            kind: 'model',
            provider: 'antigravity-shared',
            model: 'antigravity-cot-stripped',
          },
        },
      },
    });

    events.push({
      type: 'step/end',
      seq: seq++,
      time: baseTime + 5,
      data: { turn: turnNum, step: 1 },
    });

    events.push({
      type: 'turn/end',
      seq: seq++,
      time: baseTime + 6,
      data: {
        turn: turnNum,
        reason: { kind: 'completed' },
      },
    });

    clockMs = baseTime + 15;
    turnNum += 1;
  }

  const dshTitle = normalizeDshTitle(title);
  events.push({
    type: 'session/title',
    seq: seq++,
    time: clockMs + 1,
    data: {
      title: dshTitle,
      messageSeqs: [],
      source: { kind: 'user' },
    },
  });

  const headerFrame = compressZstdFrame(`${JSON.stringify(header)}\n`);
  const eventsPayload = events.map((ev) => JSON.stringify(ev)).join('\n') + '\n';
  const eventsFrame = compressZstdFrame(eventsPayload);
  return Buffer.concat([headerFrame, eventsFrame]);
}

// ---------------------------------------------------------------------------
// Antigravity Workspace & Conversation Mapping Discovery
// ---------------------------------------------------------------------------

function ensureAgyMemoriesWorkspaceDir() {
  fs.mkdirSync(path.join(AGY_MEMORIES_WORKSPACE_DIR, 'conversations'), { recursive: true });
  const readmePath = path.join(AGY_MEMORIES_WORKSPACE_DIR, 'README.md');
  const readmeBody = [
    '# Antigravity 全局对话记忆工作区 (One-Way Superset Mirror)',
    '',
    '- 本工作区由 `dsh-collab` 自动维护，单向收纳你在 Google Antigravity 中未绑定特定目录的主对话记录与产物文档。',
    '- **100% 物理剥离 CoT**：所有导入到 DeepSeek Harness 的会话均已彻底剥离模型内部思考链，绝无跨模型污染。',
    '- 你既可以直接点击左侧边栏 `Antigravity 对话记忆` 下的任意 `[AGY] ...` 会话接着聊，也可以在任意会话中用 `@conversations/...` 引用这里的干净 Markdown 档案。',
    '',
  ].join('\n');
  fs.writeFileSync(readmePath, readmeBody, 'utf8');
  return canonicalDirSafe(AGY_MEMORIES_WORKSPACE_DIR);
}

/**
 * Discover all real Antigravity workspaces on disk (`projects/*.json`, `scratch/*`, `plugins`, and `antigravity-memories`).
 */
export function discoverAntigravityWorkspaces() {
  const byPath = new Map(); // canonicalPath -> { path, preferredTitle, projectIds: Set, source }
  const projectIdToPrimaryPath = new Map();

  const addWorkspace = (rawDir, preferredTitle, source, projectId = '') => {
    const canonical = canonicalDirSafe(rawDir);
    if (!canonical) return '';
    let rec = byPath.get(canonical);
    if (!rec) {
      rec = {
        path: canonical,
        preferredTitle: String(preferredTitle || path.basename(canonical)).trim() || path.basename(canonical),
        projectIds: new Set(),
        source,
      };
      byPath.set(canonical, rec);
    }
    if (projectId) {
      rec.projectIds.add(projectId);
      if (!projectIdToPrimaryPath.has(projectId)) {
        projectIdToPrimaryPath.set(projectId, canonical);
      }
    }
    return canonical;
  };

  // 1. Dedicated global Antigravity memories workspace (first so outside-of-project chats always have a clean home)
  const memWsPath = ensureAgyMemoriesWorkspaceDir();
  if (memWsPath) {
    addWorkspace(memWsPath, 'Antigravity 对话记忆', 'antigravity_global_memories', 'outside-of-project');
  }

  // 2. Configured Antigravity projects (~/.gemini/config/projects/*.json)
  if (fs.existsSync(AGY_PROJECTS_DIR)) {
    try {
      for (const ent of fs.readdirSync(AGY_PROJECTS_DIR, { withFileTypes: true })) {
        if (!ent.isFile() || !ent.name.endsWith('.json')) continue;
        const proj = readJsonSafe(path.join(AGY_PROJECTS_DIR, ent.name));
        if (!proj || typeof proj !== 'object') continue;
        const projId = String(proj.id || '').trim();
        const projName = String(proj.name || '').trim();
        if (!projId || projId === 'outside-of-project') continue;
        if (SKIP_PROJECT_NAMES.has(projName) || /^\[SubAgents\]/i.test(projName)) continue;

        const resources = Array.isArray(proj?.projectResources?.resources)
          ? proj.projectResources.resources
          : [];
        let boundAny = false;
        for (const res of resources) {
          const uri = res?.folderUri || res?.gitFolder?.folderUri || '';
          const fsPath = fileUriToPathSafe(uri);
          if (!fsPath) continue;
          const folderBase = path.basename(fsPath);
          const displayTitle = resources.length === 1 && projName ? projName : folderBase;
          const added = addWorkspace(fsPath, displayTitle, 'antigravity_project', projId);
          if (added) boundAny = true;
        }
        // Folderless custom project (e.g., "闲杂事务") -> map to Antigravity 对话记忆
        if (!boundAny && memWsPath) {
          projectIdToPrimaryPath.set(projId, memWsPath);
        }
      }
    } catch {
      // ignore unreadable projects dir
    }
  }

  // 3. Antigravity Plugins workspace (~/.gemini/config/plugins)
  addWorkspace(AGY_PLUGINS_DIR, 'Antigravity Plugins', 'antigravity_plugins');

  // 4. Primary Antigravity scratch projects (e.g. `agent-kit`, `ai-sidebar-extension`)
  if (fs.existsSync(AGY_SCRATCH_DIR)) {
    try {
      for (const ent of fs.readdirSync(AGY_SCRATCH_DIR, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
        // Skip ephemeral one-off probe scratch folders unless they have a package.json or .git
        const full = path.join(AGY_SCRATCH_DIR, ent.name);
        const isRealRepo =
          fs.existsSync(path.join(full, '.git')) ||
          fs.existsSync(path.join(full, 'package.json')) ||
          fs.existsSync(path.join(full, 'Cargo.toml')) ||
          fs.existsSync(path.join(full, 'pyproject.toml'));
        if (isRealRepo) {
          addWorkspace(full, `[AGY] ${ent.name}`, 'antigravity_scratch');
        }
      }
    } catch {
      // ignore
    }
  }

  return {
    workspaces: [...byPath.values()].map((w) => ({
      path: w.path,
      preferredTitle: w.preferredTitle,
      projectIds: [...w.projectIds],
      source: w.source,
    })),
    projectIdToPrimaryPath,
    defaultMemoryWorkspacePath: memWsPath,
  };
}

/**
 * Read conversation -> workspace/project mapping from `~/.gemini/antigravity/conversation_summaries.db` (read-only).
 */
function readConversationSummariesMap() {
  const map = new Map();
  if (!fs.existsSync(AGY_SUMMARIES_DB)) return map;
  let db = null;
  try {
    db = new DatabaseSync(AGY_SUMMARIES_DB, { readOnly: true });
    const rows = db
      .prepare(
        `SELECT conversation_id, title, preview, workspace_uris, project_id, parent_conversation_id, nesting_depth, group_id, last_modified_time
         FROM conversation_summaries`
      )
      .all();
    for (const r of rows) {
      const cid = String(r.conversation_id || '').trim();
      if (!cid) continue;
      map.set(cid, {
        title: String(r.title || '').trim(),
        preview: String(r.preview || '').trim(),
        workspaceUris: String(r.workspace_uris || '').trim(),
        projectId: String(r.project_id || '').trim(),
        parentConversationId: String(r.parent_conversation_id || '').trim(),
        nestingDepth: Number(r.nesting_depth) || 0,
        groupId: String(r.group_id || '').trim(),
        lastModifiedTime: String(r.last_modified_time || '').trim(),
      });
    }
  } catch {
    // ignore sqlite lock/version mismatch; agy_memory_reader fallback still works
  } finally {
    try {
      db?.close();
    } catch {}
  }
  return map;
}

function resolveConversationWorkspacePath(convId, summaryRow, discovery) {
  if (summaryRow?.workspaceUris) {
    const candidates = summaryRow.workspaceUris.split(/[,;\r\n]+/).map((s) => s.trim()).filter(Boolean);
    for (const uri of candidates) {
      const p = canonicalDirSafe(fileUriToPathSafe(uri));
      if (p) return p;
    }
  }
  if (summaryRow?.projectId && discovery.projectIdToPrimaryPath.has(summaryRow.projectId)) {
    return discovery.projectIdToPrimaryPath.get(summaryRow.projectId);
  }
  return discovery.defaultMemoryWorkspacePath;
}

function exportCleanMarkdownMirrorFile(memory, summaryRow) {
  if (!fs.existsSync(AGY_MEMORIES_WORKSPACE_DIR)) return;
  const convSubdir = path.join(AGY_MEMORIES_WORKSPACE_DIR, 'conversations');
  fs.mkdirSync(convSubdir, { recursive: true });
  const safeSlug = String(memory.title || 'conversation')
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 42);
  const mdPath = path.join(convSubdir, `${safeSlug}_${memory.conversationId.slice(0, 8)}.md`);
  const lines = [
    `# ${memory.title}`,
    '',
    `- **Antigravity Conversation ID**: \`${memory.conversationId}\``,
    `- **Project ID**: \`${summaryRow?.projectId || 'outside-of-project'}\``,
    `- **CoT Isolation**: \`100% Stripped (Zero Thinking Blocks)\``,
    '',
    '---',
    '',
  ];
  for (const t of memory.turns) {
    lines.push(`## ${t.role === 'user' ? 'User' : 'Antigravity (Clean Conclusion)'}${t.timestamp ? ` (${t.timestamp})` : ''}`);
    lines.push('', stripAllCotFromText(t.text || ''), '');
  }
  if (Array.isArray(memory.artifacts) && memory.artifacts.length > 0) {
    lines.push('---', '', '## Artifacts', '');
    for (const a of memory.artifacts) {
      lines.push(`### ${a.name}`, '', stripAllCotFromText(a.content || ''), '');
    }
  }
  fs.writeFileSync(mdPath, lines.join('\n'), 'utf8');
}

// ---------------------------------------------------------------------------
// Cold `workspace.json` Merger + Live DSH RPC Workspace/Session Synchronizer
// ---------------------------------------------------------------------------

function syncWorkspacesIntoColdStorageJson(discoveredWorkspaces, sessionsByWorkspacePath) {
  const existing = readJsonSafe(DSH_WORKSPACE_STORAGE) || {
    unit: { name: 'workspace', version: 2 },
    global: { initialized: true, workspaceIds: [], archivedSessionIds: [] },
    tables: { workspaces: {} },
  };

  existing.unit = existing.unit || { name: 'workspace', version: 2 };
  existing.global = existing.global || { initialized: true, workspaceIds: [], archivedSessionIds: [] };
  existing.global.workspaceIds = Array.isArray(existing.global.workspaceIds) ? existing.global.workspaceIds : [];
  existing.global.archivedSessionIds = Array.isArray(existing.global.archivedSessionIds)
    ? existing.global.archivedSessionIds
    : [];
  existing.tables = existing.tables || { workspaces: {} };
  existing.tables.workspaces = existing.tables.workspaces || {};

  const pathToWsId = new Map();
  const usedTitles = new Set();
  for (const [wsId, rec] of Object.entries(existing.tables.workspaces)) {
    const can = canonicalDirSafe(rec?.path) || String(rec?.path || '');
    if (can) pathToWsId.set(can.toLowerCase(), wsId);
    if (rec?.title) usedTitles.add(String(rec.title).trim().toLowerCase());
  }

  const nowIso = new Date().toISOString();
  let createdWorkspaces = 0;

  for (const ws of discoveredWorkspaces) {
    const key = ws.path.toLowerCase();
    let wsId = pathToWsId.get(key);
    if (!wsId) {
      wsId = crypto.randomUUID();
      let candidateTitle = ws.preferredTitle || path.basename(ws.path);
      if (usedTitles.has(candidateTitle.toLowerCase())) {
        candidateTitle = `[AGY] ${candidateTitle}`;
      }
      if (usedTitles.has(candidateTitle.toLowerCase())) {
        candidateTitle = `${candidateTitle} (${wsId.slice(0, 4)})`;
      }
      usedTitles.add(candidateTitle.toLowerCase());
      existing.tables.workspaces[wsId] = {
        path: ws.path,
        title: candidateTitle,
        sessionIds: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      existing.global.workspaceIds.push(wsId);
      pathToWsId.set(key, wsId);
      createdWorkspaces += 1;
    }

    const rec = existing.tables.workspaces[wsId];
    rec.sessionIds = Array.isArray(rec.sessionIds) ? rec.sessionIds : [];
    const wantSessions = sessionsByWorkspacePath.get(key) || [];
    for (const sid of [...wantSessions].reverse()) {
      if (!rec.sessionIds.includes(sid)) {
        rec.sessionIds.unshift(sid);
        rec.updatedAt = nowIso;
      }
    }
  }

  writeJsonAtomic(DSH_WORKSPACE_STORAGE, existing);
  return { createdWorkspaces, totalWorkspaces: Object.keys(existing.tables.workspaces).length };
}

/**
 * Full One-Way Workspace + Session Superset Sync (`Antigravity -> DSH`).
 *
 * @param {object} opts
 * @param {Function|null} opts.callDshRpc Optional live RPC caller `(endpoint, argsObj) => Promise<{ok, value, error}>`
 * @param {boolean} opts.dshRunning Whether `dsh web` is currently running and authenticated on 3080
 * @param {number} opts.maxConversations Max recent Antigravity main conversations to mirror (default 25)
 */
export async function syncAntigravityWorkspacesAndSessionsToDsh({
  callDshRpc = null,
  dshRunning = false,
  isLiveSessionLoaded = null,
  maxConversations = 25,
} = {}) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const manifest = readJsonSafe(SYNC_MANIFEST_FILE) || { version: 1, syncedConversations: {} };
  manifest.syncedConversations = manifest.syncedConversations || {};

  const discovery = discoverAntigravityWorkspaces();
  const summariesMap = readConversationSummariesMap();
  const candidatePool = listAntigravityMemories({
    limit: Math.max(150, maxConversations * 6),
    includeSubagents: false,
  });

  // Filter out sub-agent conversations via SQLite summary metadata too, THEN slice to maxConversations
  const mainMemories = candidatePool
    .filter((m) => {
      const s = summariesMap.get(m.conversationId);
      if (!s) return !m.isSubagent;
      if (s.parentConversationId || s.nestingDepth > 0) return false;
      if (/^subagents-/i.test(s.groupId)) return false;
      if (s.projectId === '67ecf1c8-527c-4c8b-9c7b-754ea9ee2cd7') return false; // agent_cockpit
      return !m.isSubagent;
    })
    .slice(0, maxConversations);

  const sessionsByWorkspacePath = new Map(); // lower(canonicalPath) -> sessionId[]
  const sessionPayloads = [];
  let writtenZstdFiles = 0;

  for (const item of mainMemories) {
    const convId = item.conversationId;
    const summaryRow = summariesMap.get(convId) || null;
    const targetCwd = resolveConversationWorkspacePath(convId, summaryRow, discovery);
    if (!targetCwd) continue;

    const detail = readAntigravityMemory(convId, { maxTurns: 120, includeArtifacts: true });
    if (!detail.found) continue;
    const settledPairs = buildDeterministicTurnPairs(convId, detail.turns, detail.artifacts);

    // Always keep readable Markdown archive updated inside `~/.dsh/antigravity-memories/conversations/`
    try {
      exportCleanMarkdownMirrorFile(detail, summaryRow);
    } catch {
      // non-fatal
    }

    const sessionId = `session-agy-${convId}`;
    const dshTitle = normalizeDshTitle(summaryRow?.title || detail.title || item.title);
    const createdMs = Date.parse(item.updatedAt) || Date.now();
    const projectKey = computeDshProjectKey(targetCwd);
    const sessionSeg = encodeDshSegment(sessionId);
    const sessionDir = path.join(DSH_SESSIONS_ROOT, projectKey, sessionSeg);
    const zstdPath = path.join(sessionDir, 'session.v4.jsonl.zstd');
    const legacyV0ZstdPath = path.join(sessionDir, 'session.jsonl.zstd');

    const prevSync = manifest.syncedConversations[convId];
    const zstdExists = fs.existsSync(zstdPath);
    const lastPairId = settledPairs.length ? settledPairs[settledPairs.length - 1].userMsgId : '';
    const contentChanged =
      !prevSync ||
      prevSync.formatVersion !== 4 ||
      prevSync.turnCount !== detail.turnCount ||
      prevSync.pairCount !== settledPairs.length ||
      prevSync.lastPairId !== lastPairId ||
      prevSync.title !== dshTitle ||
      prevSync.workspacePath !== targetCwd;

    const heldInMemory =
      dshRunning && typeof isLiveSessionLoaded === 'function'
        ? Boolean(isLiveSessionLoaded(sessionId))
        : dshRunning && Boolean(prevSync || zstdExists || fs.existsSync(legacyV0ZstdPath));

    // Safe to write/refresh `.v4.jsonl.zstd` ONLY when NOT held in live DSH memory!
    // (When `heldInMemory === true`, `appendMissingTurnsToLiveSession` streams delta turns via `liveSession.append`.)
    if (!heldInMemory && (!zstdExists || contentChanged)) {
      const zstdBuf = buildDshSessionZstdBuffer({
        sessionId,
        canonicalCwd: targetCwd,
        title: dshTitle,
        createdAtMs: createdMs,
        memory: detail,
      });
      writeBufferAtomic(zstdPath, zstdBuf);
      try {
        if (fs.existsSync(legacyV0ZstdPath)) {
          const bakPath = path.join(sessionDir, 'session.v0.bak');
          if (!fs.existsSync(bakPath)) fs.renameSync(legacyV0ZstdPath, bakPath);
          else fs.unlinkSync(legacyV0ZstdPath);
        }
      } catch {}
      writtenZstdFiles += 1;
    }

    const wsKey = targetCwd.toLowerCase();
    if (!sessionsByWorkspacePath.has(wsKey)) sessionsByWorkspacePath.set(wsKey, []);
    sessionsByWorkspacePath.get(wsKey).push(sessionId);

    sessionPayloads.push({
      convId,
      sessionId,
      title: dshTitle,
      workspacePath: targetCwd,
      turnCount: detail.turnCount,
      pairCount: settledPairs.length,
      pairs: settledPairs,
      updatedAt: item.updatedAt,
    });
  }

  let liveAttachedWorkspaces = 0;
  let liveAttachedSessions = 0;
  let coldStorageResult = null;

  if (dshRunning && typeof callDshRpc === 'function') {
    // Live RPC registration: `/api/workspace/create` -> `/api/workspace/rename` -> `/api/session/create` -> `/api/session/rename`
    const pathToLiveWs = new Map();

    for (const ws of discovery.workspaces) {
      try {
        const createRes = await callDshRpc('workspace/create', { request: { path: ws.path } }, { timeoutMs: 8000 });
        const wsId = createRes?.value?.workspace?.workspaceId || createRes?.value?.workspace?.id || '';
        if (createRes?.ok && wsId) {
          const liveWs = { ...createRes.value.workspace, id: wsId };
          pathToLiveWs.set(ws.path.toLowerCase(), liveWs);
          liveAttachedWorkspaces += 1;

          // Apply friendly title when folder basename is generic (e.g. `antigravity-memories` -> `Antigravity 对话记忆`)
          const folderBase = path.basename(ws.path);
          if (
            ws.preferredTitle &&
            ws.preferredTitle !== liveWs.title &&
            (createRes.value.created || liveWs.title === folderBase)
          ) {
            await callDshRpc(
              'workspace/rename',
              { request: { workspaceId: wsId, title: ws.preferredTitle } },
              { timeoutMs: 5000 }
            ).catch(() => null);
          }
        }
      } catch {
        // continue with remaining workspaces
      }
    }

    // Attach sessions in reverse chronological order so the newest conversation sits at the top of each workspace!
    for (const sp of [...sessionPayloads].reverse()) {
      const liveWs = pathToLiveWs.get(sp.workspacePath.toLowerCase());
      if (!liveWs?.id) continue;
      try {
        const adoptRes = await callDshRpc(
          'session/create',
          {
            request: {
              workspaceId: liveWs.id,
              sessionId: sp.sessionId,
            },
          },
          { timeoutMs: 8000 }
        );
        if (adoptRes?.ok) {
          liveAttachedSessions += 1;
          await callDshRpc(
            'session/rename',
            {
              request: {
                sessionId: sp.sessionId,
                title: sp.title,
              },
            },
            { timeoutMs: 6000 }
          ).catch(() => null);
        }
      } catch {
        // ignore individual session attach errors
      }
    }
  } else {
    coldStorageResult = syncWorkspacesIntoColdStorageJson(discovery.workspaces, sessionsByWorkspacePath);
  }

  for (const sp of sessionPayloads) {
    manifest.syncedConversations[sp.convId] = {
      sessionId: sp.sessionId,
      formatVersion: 4,
      title: sp.title,
      workspacePath: sp.workspacePath,
      turnCount: sp.turnCount,
      pairCount: sp.pairCount,
      lastPairId: sp.pairs?.length ? sp.pairs[sp.pairs.length - 1].userMsgId : '',
      updatedAt: sp.updatedAt,
      syncedAt: new Date().toISOString(),
    };
  }
  manifest.lastSyncedAt = new Date().toISOString();
  manifest.discoveredWorkspaceCount = discovery.workspaces.length;
  writeJsonAtomic(SYNC_MANIFEST_FILE, manifest);

  return {
    ok: true,
    mode: dshRunning && callDshRpc ? 'live_rpc' : 'cold_storage',
    discoveredWorkspaces: discovery.workspaces.map((w) => ({
      title: w.preferredTitle,
      path: w.path,
      source: w.source,
    })),
    mirroredSessionCount: sessionPayloads.length,
    sessionPayloads,
    writtenZstdFiles,
    liveAttachedWorkspaces,
    liveAttachedSessions,
    coldStorageResult,
    cotStripped: true,
    memoriesWorkspaceDir: discovery.defaultMemoryWorkspacePath,
    syncedAt: manifest.lastSyncedAt,
  };
}

// ---------------------------------------------------------------------------
// Explicit User-Authorized DSH -> Antigravity Result Exchange (Zero CoT!)
// ---------------------------------------------------------------------------

export function listAuthorizedDshHandoffs({ limit = 20 } = {}) {
  const store = readJsonSafe(AUTHORIZED_HANDOFFS_FILE);
  const items = Array.isArray(store?.items) ? store.items : [];
  return items.slice(0, Math.max(1, Math.min(100, Number(limit) || 20)));
}

export function readAuthorizedDshHandoff(handoffId = 'latest') {
  const items = listAuthorizedDshHandoffs({ limit: 100 });
  if (items.length === 0) {
    return { found: false, error: '当前没有任何经用户授权的 DeepSeek Harness 回传结果。' };
  }
  const target =
    !handoffId || handoffId === 'latest'
      ? items[0]
      : items.find((x) => x.id === handoffId);
  if (!target) {
    return { found: false, error: `未找到授权结果 ID: ${handoffId}` };
  }
  return { found: true, handoff: target, cotStripped: true };
}

const ALLOWED_HANDOFF_SOURCES = new Set([
  'dsh_mcp_user_authorized',
  'dsh_hub_ui_authorized',
  'dsh_user_authorized',
]);

export function publishAuthorizedDshHandoff({
  title,
  summary,
  deliverables = '',
  files = [],
  workspacePath = '',
  userAuthorized = false,
  sourceLabel = 'dsh_user_authorized',
} = {}) {
  if (userAuthorized !== true) {
    throw new Error(
      '安全拦截：DSH -> Antigravity 结果回传必须获得用户显式授权 (user_authorized: true)。未经授权禁止向 Antigravity 写入任何 DSH 工作结果。'
    );
  }
  const cleanTitle = stripAllCotFromText(String(title || 'DSH 授权回传结果')).slice(0, 140);
  const cleanSummary = stripAllCotFromText(String(summary || ''));
  const cleanDeliverables = stripAllCotFromText(String(deliverables || ''));
  const cleanWorkspacePath = stripAllCotFromText(typeof workspacePath === 'string' ? workspacePath : '').slice(0, 260);
  const safeSourceLabel =
    typeof sourceLabel === 'string' && ALLOWED_HANDOFF_SOURCES.has(sourceLabel)
      ? sourceLabel
      : 'dsh_user_authorized';
  if (!cleanSummary && !cleanDeliverables) {
    throw new Error('summary 或 deliverables 不能为空');
  }

  const store = readJsonSafe(AUTHORIZED_HANDOFFS_FILE) || { version: 1, items: [] };
  const items = Array.isArray(store.items) ? store.items : [];
  const handoff = {
    id: `handoff-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    title: cleanTitle,
    summary: cleanSummary,
    deliverables: cleanDeliverables,
    files: Array.isArray(files)
      ? files.map((f) => stripAllCotFromText(String(f || '')).trim()).filter(Boolean).slice(0, 30)
      : [],
    workspacePath: cleanWorkspacePath,
    sourceLabel: safeSourceLabel,
    userAuthorized: true,
    cotStripped: true,
    createdAt: new Date().toISOString(),
  };

  store.items = [handoff, ...items].slice(0, 50);
  store.updatedAt = handoff.createdAt;
  writeJsonAtomic(AUTHORIZED_HANDOFFS_FILE, store);
  return handoff;
}
