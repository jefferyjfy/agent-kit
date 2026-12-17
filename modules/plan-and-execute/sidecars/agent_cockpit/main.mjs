/**
 * Agent & Todo Live Cockpit Sidecar Backend (v2.0)
 *
 * Streams live state for the active conversation:
 * 1. Real-time Strikethrough Todo Box (from update_steps / todo_open_box / todo_tick)
 * 2. All child Sub-Agent Conversations (from transcript.jsonl + ConversationService + Swarm)
 * 3. Chronological Inter-Agent Communication Evolution (task dispatches, send_message, replies, @mentions)
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const TODO_STORE_FILE = path.join(PLUGIN_ROOT, '.state', 'todo_boards.json');

const USAGE_AGG_PATH = path.join(PLUGIN_ROOT, 'bin', 'usage_aggregator.mjs');
const EXTERNAL_PROVIDERS_PATH = path.join(PLUGIN_ROOT, 'bin', 'external_providers.mjs');
const PARALLEL_CHAT_PATH = path.join(PLUGIN_ROOT, 'bin', 'parallel_chat.mjs');
const USAGE_CACHE_TTL_MS = 8000;

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const VALID_ID_RE = /^[0-9a-f-]{8,}$/i;

// ===== Tri-Model Usage (Gemini + Claude + Codex Plus) with 8s throttled cache =====
let usageModPromise = null;
function loadUsageMod() {
  if (!usageModPromise) {
    usageModPromise = import(pathToFileURL(USAGE_AGG_PATH).href).catch((err) => {
      usageModPromise = null;
      throw err;
    });
  }
  return usageModPromise;
}

let extProvPromise = null;
function loadExtProvMod() {
  if (!extProvPromise) {
    extProvPromise = import(pathToFileURL(EXTERNAL_PROVIDERS_PATH).href).catch((err) => {
      extProvPromise = null;
      throw err;
    });
  }
  return extProvPromise;
}

let parallelChatPromise = null;
function loadParallelChatMod() {
  if (!parallelChatPromise) {
    parallelChatPromise = import(pathToFileURL(PARALLEL_CHAT_PATH).href).catch((err) => {
      parallelChatPromise = null;
      throw err;
    });
  }
  return parallelChatPromise;
}

const usageCache = { value: null, at: 0, inflight: null, lastError: null };

function refreshUsage() {
  if (usageCache.inflight) return usageCache.inflight;
  usageCache.inflight = (async () => {
    try {
      const mod = await loadUsageMod();
      // Sidecar owns ANTIGRAVITY_LS_ADDRESS / ANTIGRAVITY_CSRF_TOKEN, so persisting here
      // keeps .state/usage_snapshot.json fresh for the HUD and the MCP App.
      const snap = await mod.collectUsageSnapshot({ persist: true });
      usageCache.value = snap;
      usageCache.at = Date.now();
      usageCache.lastError = null;
      return snap;
    } catch (err) {
      usageCache.lastError = String(err?.message || err);
      return usageCache.value;
    } finally {
      usageCache.inflight = null;
    }
  })();
  return usageCache.inflight;
}

// Stale-while-revalidate: never block the 500ms cockpit poll once we have a snapshot.
async function getUsage({ force = false } = {}) {
  const age = Date.now() - usageCache.at;
  if (!force && usageCache.value && age < USAGE_CACHE_TTL_MS) return usageCache.value;
  const p = refreshUsage();
  if (!force && usageCache.value) return usageCache.value;
  return p;
}

function usageOrUnavailable(snap) {
  if (snap) return snap;
  return { version: 3, available: false, error: usageCache.lastError || 'usage snapshot unavailable' };
}

function resolveAppDataDir() {
  const candidates = [
    process.env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR,
    process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR,
    path.join(os.homedir(), '.gemini', 'antigravity'),
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'brain'))) return dir;
  }
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

function unquoteArg(val) {
  if (val === undefined || val === null) return '';
  if (typeof val !== 'string') return val;
  const t = val.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('[') && t.endsWith(']')) || (t.startsWith('{') && t.endsWith('}'))) {
    try {
      return JSON.parse(t);
    } catch {
      return t.replace(/^"|"$/g, '');
    }
  }
  return t;
}

function readJsonLines(filePath, maxBytes = 2 * 1024 * 1024) {
  try {
    if (!fs.existsSync(filePath)) return [];
    const stat = fs.statSync(filePath);
    let raw = '';
    if (stat.size > maxBytes) {
      const fd = fs.openSync(filePath, 'r');
      const buf = Buffer.alloc(maxBytes);
      fs.readSync(fd, buf, 0, maxBytes, stat.size - maxBytes);
      fs.closeSync(fd);
      raw = buf.toString('utf8');
      const firstNl = raw.indexOf('\n');
      if (firstNl >= 0) raw = raw.slice(firstNl + 1);
    } else {
      raw = fs.readFileSync(filePath, 'utf8');
    }
    const out = [];
    for (const line of raw.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      try {
        out.push(JSON.parse(t));
      } catch {
        // skip partial line
      }
    }
    return out;
  } catch {
    return [];
  }
}

async function resolveRootAndCurrent(convId) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf || !convId) return { rootId: convId, activeId: convId };
  try {
    const res = await fetch(`http://${addr}/product.v1.ConversationService/GetConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ conversationId: convId }),
    });
    if (!res.ok) return { rootId: convId, activeId: convId };
    const json = await res.json();
    const rootId =
      json?.metadata?.rootConversationId ||
      json?.metadata?.parentConversationId ||
      convId;
    return { rootId, activeId: convId };
  } catch {
    return { rootId: convId, activeId: convId };
  }
}

// Isolated sub-agents created by sidebar_subagent.ps1 are tagged `parent:<convId>`.
async function fetchTaggedChildConversationsFromLS(parentConvId) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf || !parentConvId) return [];
  try {
    const res = await fetch(`http://${addr}/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ tags: ['parent:' + parentConvId], pageSize: 60 }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.conversations) ? json.conversations : [];
  } catch {
    return [];
  }
}

function collectTagStrings(child) {
  const out = [];
  for (const src of [child?.metadata?.tags, child?.annotations?.tags]) {
    if (Array.isArray(src)) {
      for (const t of src) {
        if (typeof t === 'string') out.push(t);
        else if (t && typeof t === 'object') {
          if (typeof t.name === 'string') out.push(t.name);
          else if (typeof t.key === 'string' && t.value !== undefined) out.push(`${t.key}:${t.value}`);
        }
      }
    } else if (src && typeof src === 'object') {
      for (const [k, v] of Object.entries(src)) out.push(`${k}:${v}`);
    }
  }
  return out;
}

function parseEngineTags(child) {
  const info = { engine: null, badge: null, model: null };
  for (const raw of collectTagStrings(child)) {
    const idx = raw.indexOf(':');
    if (idx < 0) continue;
    const key = raw.slice(0, idx).trim().toLowerCase();
    const val = raw.slice(idx + 1).trim();
    if (!val) continue;
    if (key === 'engine') info.engine = val.toLowerCase();
    else if (key === 'badge') info.badge = val;
    else if (key === 'model') info.model = val;
  }
  return info;
}

function normalizeEngine(engine, hint) {
  const e = String(engine || '').toLowerCase();
  if (e.includes('claude') || e.includes('anthropic')) return 'claude';
  if (e.includes('codex') || e.includes('openai') || e.includes('gpt')) return 'codex';
  if (e.includes('gemini') || e.includes('google')) return 'gemini';
  const h = String(hint || '').toLowerCase();
  if (/claude|opus|sonnet/.test(h)) return 'claude';
  if (/codex|gpt-/.test(h)) return 'codex';
  return 'gemini';
}

function defaultBadge(engine, model) {
  const m = String(model || '').toLowerCase();
  if (engine === 'claude') {
    if (m.includes('sonnet')) return 'Claude Sonnet 5.5';
    return 'Claude Opus 5.5';
  }
  if (engine === 'codex') return 'Codex Plus';
  if (m.includes('carbon')) return 'Gemini 4 Carbon';
  if (m.includes('hydrogen')) return 'Gemini 4 Hydrogen';
  return 'Gemini 4 Neon';
}

async function fetchChildConversationsFromLS(parentConvId) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  const csrf = process.env.ANTIGRAVITY_CSRF_TOKEN;
  if (!addr || !csrf || !parentConvId) return [];
  try {
    const res = await fetch(`http://${addr}/product.v1.ConversationService/ListConversations`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({ parentConversationId: parentConvId, pageSize: 50 }),
    });
    if (!res.ok) return [];
    const json = await res.json();
    return Array.isArray(json?.conversations) ? json.conversations : [];
  } catch {
    return [];
  }
}

function summarizeSubagentTranscript(appData, subConvId) {
  const txPath = path.join(appData, 'brain', subConvId, '.system_generated', 'logs', 'transcript.jsonl');
  const entries = readJsonLines(txPath, 512 * 1024);
  if (entries.length === 0) {
    return {
      stepCount: 0,
      status: 'starting',
      currentActivity: '正在初始化子对话…',
      latestReply: '',
      recentEvents: [],
      peerMessages: [],
    };
  }

  let stepCount = 0;
  let currentActivity = '';
  let latestReply = '';
  const recentEvents = [];
  const peerMessages = [];

  for (const entry of entries) {
    if (entry.type === 'PLANNER_RESPONSE') {
      stepCount++;
      const calls = Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
      if (calls.length > 0) {
        for (const c of calls) {
          const cName = c.name || 'tool';
          const args = c.args || {};
          let detail = '';
          if (cName === 'run_command') {
            detail = String(unquoteArg(args.toolSummary || args.CommandLine) || '');
          } else if (cName === 'read_file' || cName === 'write_file' || cName === 'edit_file') {
            const p = String(unquoteArg(args.Path) || '');
            detail = p.split(/[/\\]/).pop() || p;
          } else if (cName === 'update_focus') {
            detail = String(unquoteArg(args.focus) || '');
          } else if (cName === 'send_message') {
            const toId = String(unquoteArg(args.Recipient) || '');
            const msgText = String(unquoteArg(args.Message) || '');
            peerMessages.push({
              fromId: subConvId,
              toId,
              text: msgText,
              time: entry.created_at || '',
            });
            detail = `发送消息 → ${toId.slice(0, 8)}`;
          }
          const label = detail ? `${cName}: ${detail}` : cName;
          currentActivity = label;
          recentEvents.push({
            kind: 'tool',
            text: label,
            time: entry.created_at || '',
          });
        }
      }
      if (entry.content && String(entry.content).trim()) {
        latestReply = String(entry.content).trim();
        recentEvents.push({
          kind: 'reply',
          text: latestReply.slice(0, 360),
          time: entry.created_at || '',
        });
      }
    }
  }

  const last = entries[entries.length - 1];
  const hasToolCallsOnLast =
    last?.type === 'PLANNER_RESPONSE' && Array.isArray(last?.tool_calls) && last.tool_calls.length > 0;
  const isGenericPendingReply = last?.type === 'GENERIC' || last?.type === 'USER_INPUT';
  const isRunning = hasToolCallsOnLast || isGenericPendingReply;

  return {
    stepCount,
    status: isRunning ? 'working' : 'done',
    currentActivity: isRunning ? currentActivity || '思考与执行中…' : latestReply ? '已完成任务并汇报' : '待命中',
    latestReply: latestReply.slice(0, 600),
    recentEvents: recentEvents.slice(-8),
    peerMessages,
  };
}

function extractTodoFromTranscript(entries) {
  let latestSteps = null;
  let latestTitle = '当前任务执行清单';
  let latestTime = '';
  let latestBoardId = null;

  for (const entry of entries) {
    if (entry.type !== 'PLANNER_RESPONSE' || !Array.isArray(entry.tool_calls)) continue;
    for (const call of entry.tool_calls) {
      const name = call.name || '';
      const args = call.args || {};

      if (name === 'update_steps') {
        const parsed = unquoteArg(args.steps);
        if (Array.isArray(parsed) && parsed.length > 0) {
          latestSteps = parsed.map((s) => ({
            title: String(s.title || ''),
            status: String(s.status || 'pending'),
          }));
          latestTime = entry.created_at || '';
        }
      } else if (name.endsWith('todo_open_box')) {
        const parsed = unquoteArg(args.steps);
        const title = unquoteArg(args.title);
        const bid = unquoteArg(args.board_id);
        if (title) latestTitle = String(title);
        if (bid) latestBoardId = String(bid);
        if (Array.isArray(parsed) && parsed.length > 0) {
          latestSteps = parsed.map((s) =>
            typeof s === 'string'
              ? { title: s, status: 'pending' }
              : { title: String(s.title || ''), status: String(s.status || 'pending'), note: String(s.note || '') }
          );
          latestTime = entry.created_at || '';
        }
      } else if (name.endsWith('todo_tick') && latestSteps) {
        const repSteps = unquoteArg(args.steps);
        if (Array.isArray(repSteps) && repSteps.length > 0) {
          latestSteps = repSteps.map((s) => ({
            title: String(s.title || ''),
            status: String(s.status || 'pending'),
            note: String(s.note || ''),
          }));
        } else {
          const doneIdx = unquoteArg(args.done_indices);
          const activeIdx = unquoteArg(args.active_index);
          const compAll = unquoteArg(args.complete_all);
          if (Array.isArray(doneIdx)) {
            for (const i of doneIdx) {
              if (Number.isInteger(i) && latestSteps[i]) latestSteps[i].status = 'done';
            }
          }
          if (typeof activeIdx === 'number') {
            latestSteps.forEach((s, idx) => {
              if (s.status === 'in_progress' && idx !== activeIdx) s.status = 'pending';
            });
            if (activeIdx >= 0 && latestSteps[activeIdx]) latestSteps[activeIdx].status = 'in_progress';
          }
          if (compAll === true || compAll === 'true') {
            latestSteps.forEach((s) => {
              if (s.status !== 'skipped' && s.status !== 'failed') s.status = 'done';
            });
          }
        }
        latestTime = entry.created_at || '';
      }
    }
  }

  // Cross-check MCP disk store if latestBoardId matches or is newer
  try {
    if (fs.existsSync(TODO_STORE_FILE)) {
      const store = JSON.parse(fs.readFileSync(TODO_STORE_FILE, 'utf8'));
      const b = latestBoardId ? store?.boards?.[latestBoardId] : null;
      if (b && Array.isArray(b.steps) && b.steps.length > 0) {
        return {
          title: b.title || latestTitle,
          steps: b.steps,
          updatedAt: b.updatedAt ? new Date(b.updatedAt).toISOString() : latestTime,
        };
      }
    }
  } catch {
    // ignore
  }

  return latestSteps
    ? { title: latestTitle, steps: latestSteps, updatedAt: latestTime }
    : null;
}

async function buildCockpitSnapshot(rawConvId) {
  const appData = resolveAppDataDir();
  if (!rawConvId || !VALID_ID_RE.test(rawConvId)) {
    const usage = usageOrUnavailable(await getUsage());
    return { conversationId: rawConvId || null, activeConversationId: rawConvId || null, todo: null, agents: [], messages: [], usage };
  }
  const usagePromise = getUsage();

  const { rootId: convId, activeId } = await resolveRootAndCurrent(rawConvId);
  const txPath = path.join(appData, 'brain', convId, '.system_generated', 'logs', 'transcript.jsonl');
  const entries = readJsonLines(txPath);
  const todo = extractTodoFromTranscript(entries);

  // Discover subagents from transcript + LS ConversationService + Swarm
  const agentsMap = new Map();
  const messages = [];
  const pendingInvocations = [];

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];

    if (e.type === 'PLANNER_RESPONSE' && Array.isArray(e.tool_calls)) {
      for (const c of e.tool_calls) {
        if (c.name === 'invoke_subagent') {
          const role = String(unquoteArg(c.args?.Role) || 'Sub-Agent');
          const typeName = String(unquoteArg(c.args?.TypeName) || 'subagent');
          const prompt = String(unquoteArg(c.args?.Prompt) || '');
          pendingInvocations.push({
            role,
            typeName,
            prompt,
            time: e.created_at || '',
            stepIndex: e.step_index,
          });
        } else if (c.name === 'send_message') {
          const recipient = String(unquoteArg(c.args?.Recipient) || '');
          const msg = String(unquoteArg(c.args?.Message) || '');
          if (recipient) {
            messages.push({
              fromId: convId,
              fromRole: '主 Agent',
              toId: recipient,
              toRole: agentsMap.get(recipient)?.role || `子 Agent (${recipient.slice(0, 6)})`,
              kind: 'followup',
              text: msg,
              time: e.created_at || '',
            });
          }
        }
      }
    } else if (e.type === 'GENERIC' && typeof e.content === 'string' && pendingInvocations.length > 0) {
      // Match returned conversationId from invoke_subagent tool result
      if (/conversationId|subagent|launched|invoked/i.test(e.content) || UUID_RE.test(e.content)) {
        const m = e.content.match(UUID_RE);
        if (m && m[0].toLowerCase() !== convId.toLowerCase()) {
          const subId = m[0];
          const inv = pendingInvocations.shift();
          agentsMap.set(subId, {
            id: subId,
            role: inv.role,
            typeName: inv.typeName,
            taskBrief: inv.prompt,
            createdAt: inv.time || e.created_at || '',
          });
          messages.push({
            fromId: convId,
            fromRole: '主 Agent',
            toId: subId,
            toRole: inv.role,
            kind: 'assign',
            text: inv.prompt,
            time: inv.time || e.created_at || '',
          });
        }
      }
    }

    // Check incoming [Message] notifications from subagents
    if (typeof e.content === 'string' && e.content.includes('[Message]') && e.content.includes('sender=')) {
      const blocks = e.content.split(/(?=\[Message\]\s+timestamp=)/);
      for (const blk of blocks) {
        const senderMatch = blk.match(/sender=([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
        if (senderMatch && senderMatch[1].toLowerCase() !== convId.toLowerCase()) {
          const senderId = senderMatch[1];
          const contentIdx = blk.indexOf('content=');
          let body = contentIdx >= 0 ? blk.slice(contentIdx + 8).trim() : blk;
          body = body.replace(/<\/SYSTEM_MESSAGE>[\s\S]*$/i, '').trim();
          if (!agentsMap.has(senderId)) {
            agentsMap.set(senderId, {
              id: senderId,
              role: `子 Agent (${senderId.slice(0, 6)})`,
              typeName: 'subagent',
              taskBrief: '',
              createdAt: e.created_at || '',
            });
          }
          messages.push({
            fromId: senderId,
            fromRole: agentsMap.get(senderId)?.role || senderId.slice(0, 8),
            toId: convId,
            toRole: '主 Agent',
            kind: 'report',
            text: body,
            time: e.created_at || '',
          });
        }
      }
    }
  }

  // Cross-check Language Server child conversations
  const [lsChildrenPlain, lsChildrenTagged] = await Promise.all([
    fetchChildConversationsFromLS(convId),
    fetchTaggedChildConversationsFromLS(convId),
  ]);
  const lsChildren = [];
  const seenLsIds = new Set();
  for (const child of [...lsChildrenPlain, ...lsChildrenTagged]) {
    if (!child?.id || child.id.toLowerCase() === convId.toLowerCase()) continue;
    const key = child.id.toLowerCase();
    if (seenLsIds.has(key)) {
      // merge: prefer the entry that carries engine tags
      const prev = lsChildren.find((c) => c.id.toLowerCase() === key);
      if (prev && collectTagStrings(prev).length === 0 && collectTagStrings(child).length > 0) {
        lsChildren[lsChildren.indexOf(prev)] = child;
      }
      continue;
    }
    seenLsIds.add(key);
    lsChildren.push(child);
  }
  for (const child of lsChildren) {
    const existing = agentsMap.get(child.id);
    const lsRunning = child.state?.runState === 'RUN_STATE_RUNNING';
    const tagInfo = parseEngineTags(child);
    const engineHint = `${tagInfo.model || ''} ${child.annotations?.title || ''} ${child.state?.summary || ''}`;
    const engine = tagInfo.engine ? normalizeEngine(tagInfo.engine) : normalizeEngine('', engineHint);
    const modelBadge = tagInfo.badge || defaultBadge(engine, tagInfo.model || engineHint);
    if (!existing) {
      agentsMap.set(child.id, {
        id: child.id,
        role: child.annotations?.title || child.state?.summary || `子对话 (${child.id.slice(0, 6)})`,
        typeName: 'child',
        taskBrief: child.state?.summary || '',
        createdAt: child.metadata?.createTime || '',
        lsRunning,
        engine,
        modelBadge,
        modelSlug: tagInfo.model || '',
        tagged: Boolean(tagInfo.engine || tagInfo.badge || tagInfo.model),
      });
    } else {
      existing.lsRunning = lsRunning;
      if (tagInfo.engine || tagInfo.badge || tagInfo.model) {
        existing.engine = engine;
        existing.modelBadge = modelBadge;
        existing.modelSlug = tagInfo.model || existing.modelSlug || '';
        existing.tagged = true;
      }
    }
  }

  // Also merge Native Swarm members & board if present
  const swarmDir = path.join(appData, 'brain', convId, '.system_generated', 'swarm');
  const swarmMembersPath = path.join(swarmDir, 'members.json');
  const swarmBoardPath = path.join(swarmDir, 'board.jsonl');
  if (fs.existsSync(swarmMembersPath)) {
    try {
      const sm = JSON.parse(fs.readFileSync(swarmMembersPath, 'utf8'));
      for (const [mName, info] of Object.entries(sm?.members || {})) {
        const cid = info?.conversation_id;
        if (cid && cid !== convId && !agentsMap.has(cid)) {
          agentsMap.set(cid, {
            id: cid,
            role: `@${mName}`,
            typeName: info.role || 'swarm-worker',
            taskBrief: `Swarm 成员 (${info.model || 'inherit'})`,
            createdAt: '',
          });
        }
      }
      if (fs.existsSync(swarmBoardPath)) {
        for (const post of readJsonLines(swarmBoardPath, 256 * 1024)) {
          messages.push({
            fromId: post.agent || 'swarm',
            fromRole: `@${post.agent || 'swarm'}`,
            toId: 'board',
            toRole: '共享消息板',
            kind: 'board',
            text: String(post.text || ''),
            time: post.time || '',
          });
        }
      }
    } catch {
      // ignore swarm parse errors
    }
  }

  // Enrich each subagent from its own transcript
  const agents = [];
  for (const ag of agentsMap.values()) {
    const sub = summarizeSubagentTranscript(appData, ag.id);
    const isWorking = ag.lsRunning === true || sub.status === 'working';
    const engine = ag.engine || normalizeEngine('', `${ag.role} ${ag.typeName}`);
    agents.push({
      id: ag.id,
      role: ag.role,
      typeName: ag.typeName,
      engine,
      modelBadge: ag.modelBadge || defaultBadge(engine, ag.modelSlug || ''),
      modelSlug: ag.modelSlug || '',
      taskBrief: ag.taskBrief,
      createdAt: ag.createdAt,
      status: isWorking ? 'working' : sub.stepCount > 0 ? 'done' : 'waiting',
      stepCount: sub.stepCount,
      currentActivity: sub.currentActivity,
      latestReply: sub.latestReply,
      recentEvents: sub.recentEvents,
    });

    // Add any peer-to-peer messages sent inside subagent
    for (const pm of sub.peerMessages) {
      if (pm.toId && pm.toId !== convId) {
        messages.push({
          fromId: ag.id,
          fromRole: ag.role,
          toId: pm.toId,
          toRole: agentsMap.get(pm.toId)?.role || `Agent (${pm.toId.slice(0, 6)})`,
          kind: 'peer',
          text: pm.text,
          time: pm.time,
        });
      }
    }
  }

  // Re-resolve recipient labels now that all roles are known
  for (const msg of messages) {
    if (agentsMap.has(msg.toId)) msg.toRole = agentsMap.get(msg.toId).role;
    if (agentsMap.has(msg.fromId)) msg.fromRole = agentsMap.get(msg.fromId).role;
  }

  messages.sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));

  const usage = usageOrUnavailable(await usagePromise);
  const codexSessions = Array.isArray(usage?.codex?.recentSessions) ? usage.codex.recentSessions.slice(0, 6) : [];
  let externalProviders = null;
  try {
    const ext = await loadExtProvMod();
    externalProviders = ext.getExternalProvidersPublic();
  } catch {
    externalProviders = null;
  }

  return {
    conversationId: convId,
    activeConversationId: activeId,
    todo,
    agents,
    messages: messages.slice(-60),
    usage,
    codexSessions,
    externalProviders,
    serverTime: new Date().toISOString(),
  };
}

const app = new SidecarApp();

app.page('/', () => fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8'));
app.page('/app.js', () => new Response(fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'), { contentType: 'application/javascript; charset=utf-8' }));
app.page('/styles.css', () => new Response(fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8'), { contentType: 'text/css; charset=utf-8' }));

app.api('/api/cockpit', async (data) => {
  const convId = data.conversationId || app.config.conversationId || '';
  return buildCockpitSnapshot(convId);
}, 'GET');

app.api('/api/usage', async (data) => {
  const force = data?.force === true || data?.force === '1' || data?.force === 'true';
  return usageOrUnavailable(await getUsage({ force }));
}, 'GET');

app.api('/api/codex/model', async (data) => {
  try {
    const mod = await loadUsageMod();
    const slug = String(data?.slug || data?.model || '').trim();
    const effortRaw = data?.reasoningEffort ?? data?.effort;
    const reasoningEffort = effortRaw ? String(effortRaw).trim() : undefined;
    const updated = mod.setCodexDefaultModel({ slug, reasoningEffort });
    const usage = usageOrUnavailable(await getUsage({ force: true }));
    return { ok: true, updated, usage };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/codex/plus-lock', async (data) => {
  try {
    const mod = await loadUsageMod();
    let repair = null;
    if (data?.repair === true || data?.repair === 'true' || data?.action === 'repair') {
      repair = mod.repairCodexConfigToml();
    }
    const patch = {};
    for (const k of ['enabled', 'allowCreditsFallback', 'alwaysShowHudUsage']) {
      if (data?.[k] !== undefined) patch[k] = data[k] === true || data[k] === 'true';
    }
    for (const k of ['maxUsedPercent5h', 'maxUsedPercent7d']) {
      if (data?.[k] !== undefined && data[k] !== '') patch[k] = Number(data[k]);
    }
    const settings = Object.keys(patch).length > 0 ? mod.updatePlusLockSettings(patch) : null;
    const usage = usageOrUnavailable(await getUsage({ force: true }));
    return { ok: true, settings, repair, usage };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/external-providers', async () => {
  try {
    const ext = await loadExtProvMod();
    return { ok: true, externalProviders: ext.getExternalProvidersPublic() };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'GET');

app.api('/api/external-providers/save', async (data) => {
  try {
    const ext = await loadExtProvMod();
    const res = ext.saveExternalProvider(data || {});
    return { ok: true, savedId: res.savedId, externalProviders: res.state };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/external-providers/delete', async (data) => {
  try {
    const ext = await loadExtProvMod();
    const state = ext.deleteExternalProvider(data?.id);
    return { ok: true, externalProviders: state };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/external-providers/test', async (data) => {
  try {
    const ext = await loadExtProvMod();
    const res = await ext.testExternalProvider(data?.id || 'all');
    return { ok: true, tested: res.tested, externalProviders: res.state };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/external-providers/route', async (data) => {
  try {
    const ext = await loadExtProvMod();
    const state = ext.setWebTaskProvider(data?.providerId || '');
    return { ok: true, externalProviders: state };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/workbuddy/config', async (data) => {
  try {
    const ext = await loadExtProvMod();
    const state = ext.updateWorkbuddyConfig(data || {});
    return { ok: true, externalProviders: state };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/workbuddy/ping', async () => {
  try {
    const ext = await loadExtProvMod();
    const res = await ext.pingWorkbuddyLive();
    return { ok: true, ping: res.ping, externalProviders: res.state };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/workbuddy/quota', async (data) => {
  try {
    const ext = await loadExtProvMod();
    if (typeof ext.updateWorkbuddyQuota !== 'function') {
      return { ok: false, error: '当前 external_providers 模块尚未启用积分校准接口' };
    }
    const raw = await ext.updateWorkbuddyQuota(data || {});
    const externalProviders = raw?.providers ? raw : (raw?.state || ext.getExternalProvidersPublic());
    return { ok: true, result: raw, externalProviders };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/workbuddy/checkin', async (data) => {
  try {
    const ext = await loadExtProvMod();
    if (typeof ext.runWorkbuddyCheckinNow !== 'function') {
      return { ok: false, error: '当前 external_providers 模块尚未启用每日签到接口' };
    }
    const raw = await ext.runWorkbuddyCheckinNow(data || {});
    const externalProviders = raw?.providers ? raw : (raw?.state || ext.getExternalProvidersPublic());
    return {
      ok: raw?.ok !== false,
      error: raw?.ok === false ? String(raw?.error || raw?.checkin?.lastMessage || '签到脚本执行失败') : '',
      checkin: raw?.checkin || raw,
      externalProviders,
    };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

// ===== Isolated Parallel Chat Window APIs =====
app.api('/api/chat/state', async (data) => {
  try {
    const pc = await loadParallelChatMod();
    const state = pc.getChatState({ sessionId: data?.sessionId });
    return { ok: true, state };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'GET');

app.api('/api/chat/new', async (data) => {
  try {
    const pc = await loadParallelChatMod();
    return pc.createChatSession(data || {});
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/chat/delete', async (data) => {
  try {
    const pc = await loadParallelChatMod();
    return pc.deleteChatSession(data?.sessionId || data?.id);
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/chat/model', async (data) => {
  try {
    const pc = await loadParallelChatMod();
    return pc.updateChatSessionModel(data || {});
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

app.api('/api/chat/send', async (data) => {
  try {
    const pc = await loadParallelChatMod();
    const res = await pc.sendChatMessage(data || {});
    let externalProviders = null;
    try {
      const ext = await loadExtProvMod();
      externalProviders = ext.getExternalProvidersPublic();
    } catch {
      externalProviders = null;
    }
    return { ...res, externalProviders };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}, 'POST');

// Keep .state/usage_snapshot.json fresh for the HUD / MCP App even when the UI is hidden.
const usageKeepAlive = setInterval(() => {
  refreshUsage();
}, USAGE_CACHE_TTL_MS);
if (typeof usageKeepAlive.unref === 'function') usageKeepAlive.unref();
refreshUsage();

app.run();
