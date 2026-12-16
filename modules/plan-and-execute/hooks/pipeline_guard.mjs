#!/usr/bin/env node
/**
 * Hard Lifecycle Pipeline Guard (hooks.json -> PreToolUse / PostToolUse / Stop)
 * Replaces soft prompt reminders with deterministic code execution:
 * 1. PreToolUse: Hard-blocks mutating/execution tools if the conversation has not initialized
 *    an active Todo board in the current user turn.
 * 2. PostToolUse: Deterministically binds the kernel's exact conversationId to todo_boards.json,
 *    auto-mirrors native update_steps into todo_boards.json, and ensures todo_hud.ps1 is running.
 * 3. Stop: Automatically marks completed turns as allDone + stamps completedAt so the top-right
 *    Overview Todo List ALWAYS fades out and vanishes 1.5s after a task finishes (unless subagents are in flight).
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const INVARIANT_GUARD_MJS = path.resolve(PLUGIN_ROOT, '..', 'invariant-guard', 'hooks', 'invariant_guard.mjs');
const STATE_DIR = path.join(PLUGIN_ROOT, '.state');
const STATE_FILE = path.join(STATE_DIR, 'todo_boards.json');
const SUBAGENT_REG_FILE = path.join(STATE_DIR, 'pending_subagents.json');
const SUBAGENT_POOL_FILE = path.join(STATE_DIR, 'subagent_pool.json');
const STOP_FLAG = path.join(STATE_DIR, 'hud_stop.flag');
const HUD_SCRIPT = path.join(PLUGIN_ROOT, 'bin', 'todo_hud.ps1');

fs.mkdirSync(STATE_DIR, { recursive: true });

const mode = process.argv[2] || 'post';

function readStdinJson() {
  try {
    const raw = fs.readFileSync(0, 'utf8').trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function loadStore() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const s = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8').replace(/^\uFEFF/, ''));
      if (s && typeof s === 'object' && s.boards) {
        if (!s.byConversation) s.byConversation = {};
        if (!s.byWindowTitle) s.byWindowTitle = {};
        if (!s.latestByClient) s.latestByClient = {};
        return s;
      }
    }
  } catch {}
  return { latestBoardId: null, latestByClient: {}, byConversation: {}, byWindowTitle: {}, boards: {} };
}

function saveStore(store) {
  try {
    const tmp = `${STATE_FILE}.tmp-hook-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
  } catch {}
}

function normTitlePrefix(t) {
  return String(t || '')
    .replace(/\.{3}$|…$/g, '')
    .trim()
    .toLowerCase()
    .slice(0, 18);
}

function getLatestUserInputTimeMs(transcriptPath) {
  try {
    if (!transcriptPath || !fs.existsSync(transcriptPath)) return 0;
    const stat = fs.statSync(transcriptPath);
    const readLen = Math.min(131072, stat.size);
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(readLen);
    fs.readSync(fd, buf, 0, readLen, stat.size - readLen);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      const ln = lines[i].trim();
      if (!ln.startsWith('{') || !ln.includes('"USER_INPUT"')) continue;
      try {
        const obj = JSON.parse(ln);
        if (obj.type === 'USER_INPUT' && obj.created_at) {
          return Date.parse(obj.created_at) || 0;
        }
      } catch {}
    }
  } catch {}
  return 0;
}

function isSubagentSession(payload) {
  const input = String(payload?.lastUserInput || '');
  if (
    input.includes('[Sub-Agent Task Brief') ||
    input.includes('[Parent Agent Follow-up Dispatch') ||
    input.includes('主 Agent 派发') ||
    input.includes('Tri-Model Orchestra 子任务契约') ||
    input.includes('## Task Contract')
  ) {
    return true;
  }
  const convId = String(payload?.conversationId || '').trim();
  const convLower = convId.toLowerCase();
  // Detect native headless invoke_subagent sessions via transcript head (step_index:0 is SYSTEM_MESSAGE)
  const txPath =
    payload?.transcriptPath ||
    (convId
      ? path.join(
          process.env.HOME || process.env.USERPROFILE || '',
          '.gemini',
          'antigravity',
          'brain',
          convId,
          '.system_generated',
          'logs',
          'transcript.jsonl'
        )
      : '');
  if (txPath && fs.existsSync(txPath)) {
    try {
      const fd = fs.openSync(txPath, 'r');
      const buf = Buffer.alloc(1536);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const head = buf.subarray(0, n).toString('utf8');
      if (/"step_index"\s*:\s*0\b[^]*?"source"\s*:\s*"SYSTEM"\s*,\s*"type"\s*:\s*"SYSTEM_MESSAGE"/.test(head)) {
        return true;
      }
    } catch {}
  }
  if (convId) {
    const pbPath = path.join(
      process.env.HOME || process.env.USERPROFILE || '',
      '.gemini',
      'antigravity',
      'annotations',
      `${convId}.pbtxt`
    );
    try {
      if (fs.existsSync(pbPath)) {
        const raw = fs.readFileSync(pbPath, 'utf8');
        if (
          /tags\s*:\s*"peer-subagent"/i.test(raw) ||
          /tags\s*:\s*"parent:/i.test(raw) ||
          /conversation_group_id\s*:\s*"subagents-/i.test(raw)
        ) {
          return true;
        }
      }
    } catch {}
  }
  if (convId && fs.existsSync(SUBAGENT_REG_FILE)) {
    try {
      const reg = JSON.parse(fs.readFileSync(SUBAGENT_REG_FILE, 'utf8').replace(/^\uFEFF/, ''));
      if (reg?.items?.[convId] || reg?.items?.[convLower]) return true;
    } catch {}
  }
  if (convId && fs.existsSync(SUBAGENT_POOL_FILE)) {
    try {
      const pool = JSON.parse(fs.readFileSync(SUBAGENT_POOL_FILE, 'utf8').replace(/^\uFEFF/, ''));
      if (
        Object.values(pool?.slots || {}).some(
          (s) => String(s?.conversationId || '').toLowerCase() === convLower
        )
      ) {
        return true;
      }
    } catch {}
  }
  return false;
}

function normalizeSlotKey(val) {
  let norm = String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[\s/\\:|'"`[\]()]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!norm) return '';
  if (norm.length > 48) norm = norm.slice(0, 48).replace(/-+$/, '');
  return norm;
}

function extractPsArg(cmdLine, flagName) {
  const re = new RegExp(`-${flagName}\\s+(?:'([^']*)'|"([^"]*)"|([^\\s;]+))`, 'i');
  const m = String(cmdLine || '').match(re);
  if (!m) return '';
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function findWarmReusableSlot(parentConvId, slotArg, roleArg, engineArg) {
  if (!parentConvId || !fs.existsSync(SUBAGENT_POOL_FILE)) return null;
  const parentLower = parentConvId.toLowerCase();
  const slotKey = normalizeSlotKey(slotArg || roleArg);
  const roleNorm = normalizeSlotKey(roleArg);
  if (!slotKey && !roleNorm) return null;
  if (/blind|independent-review/i.test(slotKey)) return null;

  let pool = null;
  try {
    pool = JSON.parse(fs.readFileSync(SUBAGENT_POOL_FILE, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
  const slots = pool?.slots || {};
  let cand = slotKey ? slots[`${parentLower}::${slotKey}`] || null : null;
  if (!cand && roleNorm) {
    cand =
      Object.values(slots)
        .filter(
          (s) =>
            String(s?.parentConversationId || '').toLowerCase() === parentLower &&
            String(s?.status || '') !== 'retired' &&
            (normalizeSlotKey(s?.roleNorm || s?.role) === roleNorm ||
              normalizeSlotKey(s?.slotKey) === roleNorm)
        )
        .sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0))[0] || null;
  }
  if (!cand) return null;
  if (String(cand.status || '') === 'retired' || String(cand.status || '') === 'running') {
    return null;
  }
  const maxTurns = Number(cand.maxTurns) || 6;
  const turns = Number(cand.turnCount) || 1;
  const kb = Number(cand.transcriptKB) || 0;
  if (turns >= maxTurns || kb >= 220) return null;

  // Respect explicit cross-engine request (e.g., requesting claude when warm slot is gemini)
  const reqEng = String(engineArg || '').trim().toLowerCase();
  if (reqEng && reqEng !== 'auto' && cand.engine && String(cand.engine).toLowerCase() !== reqEng) {
    return null;
  }

  // Cross-check pending_subagents.json: if still running, allow true parallel spawn
  if (cand.conversationId && fs.existsSync(SUBAGENT_REG_FILE)) {
    try {
      const reg = JSON.parse(fs.readFileSync(SUBAGENT_REG_FILE, 'utf8').replace(/^\uFEFF/, ''));
      const rec =
        reg?.items?.[cand.conversationId] ||
        reg?.items?.[String(cand.conversationId).toLowerCase()];
      if (rec && rec.status === 'running' && Date.now() - (rec.createdAt || 0) < 15 * 60 * 1000) {
        return null;
      }
    } catch {}
  }

  return cand;
}

function hasRunningSubagentsForParent(parentConvId) {
  if (!parentConvId || !fs.existsSync(SUBAGENT_REG_FILE)) return false;
  try {
    const reg = JSON.parse(fs.readFileSync(SUBAGENT_REG_FILE, 'utf8').replace(/^\uFEFF/, ''));
    const now = Date.now();
    const pLower = parentConvId.toLowerCase();
    return Object.values(reg?.items || {}).some(
      (it) =>
        String(it.parentConversationId || '').toLowerCase() === pLower &&
        it.status === 'running' &&
        now - (it.createdAt || 0) < 15 * 60 * 1000
    );
  } catch {
    return false;
  }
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

function ensureHudRunning() {
  if (process.platform !== 'win32' || fs.existsSync(STOP_FLAG) || !fs.existsSync(HUD_SCRIPT)) return;
  if (isHudHeartbeatFresh(8000)) return;
  try {
    // Launch detached via classic WMI Win32_Process.Create with Win32_ProcessStartup(ShowWindow=0) + -STA
    // so hook exit / Windows Job Object NEVER kills the HUD AND Windows 11 never pops up Windows Terminal!
    const psEscape = (s) => String(s).replace(/'/g, "''");
    const innerCmd = `powershell.exe -STA -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${HUD_SCRIPT}" -StateDir "${STATE_DIR}"`;
    const launcher = `$si = ([wmiclass]'Win32_ProcessStartup').CreateInstance(); $si.ShowWindow = [uint16]0; ([wmiclass]'Win32_Process').Create('${psEscape(innerCmd)}', $null, $si) | Out-Null`;
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', launcher],
      { timeout: 3000, stdio: 'ignore', windowsHide: true }
    );
  } catch {}
}

function readAuthoritativeConvTitle(targetConvId) {
  if (!targetConvId) return '';
  try {
    const pbPath = path.join(
      process.env.HOME || process.env.USERPROFILE || '',
      '.gemini',
      'antigravity',
      'annotations',
      `${targetConvId}.pbtxt`
    );
    if (!fs.existsSync(pbPath)) return '';
    const raw = fs.readFileSync(pbPath, 'utf8');
    const m = raw.match(/\btitle\s*:\s*"((?:\\.|[^"\\])*)"/);
    if (m && m[1]) {
      return m[1]
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .replace(/\s+/g, ' ')
        .trim();
    }
  } catch {}
  return '';
}

const payload = readStdinJson();
const convId = String(payload?.conversationId || '').trim();

if (mode === 'pre') {
  // 0. HARD INVARIANT GUARD (runs FIRST — even for sub-agents and maintenance commands!)
  // Hot-plug safe: silently skips only if invariant-guard plugin is uninstalled.
  if (fs.existsSync(INVARIANT_GUARD_MJS)) {
    try {
      const igMod = await import(pathToFileURL(INVARIANT_GUARD_MJS).href);
      if (typeof igMod?.evaluatePreToolUse === 'function') {
        const igRes = igMod.evaluatePreToolUse(payload);
        if (igRes && igRes.decision === 'deny') {
          process.stdout.write(JSON.stringify(igRes));
          process.exit(0);
        }
      }
    } catch {}
  }

  // Never block sub-agents or maintenance/cleanup commands for Todo gate
  if (isSubagentSession(payload)) {
    process.stdout.write(JSON.stringify({ decision: 'allow' }));
    process.exit(0);
  }

  const toolName = String(payload?.toolCall?.name || '');
  const args = payload?.toolCall?.args || {};
  const cmdLine = String(args?.CommandLine || '');

  // Always allow Todo MCP tools & pure read-only status checks so the agent can open/tick the Todo box
  if (toolName === 'call_mcp_tool') {
    const srv = String(args?.ServerName || '');
    const tName = String(args?.ToolName || '');
    if (srv.includes('todo') || tName === 'codex_status') {
      process.stdout.write(JSON.stringify({ decision: 'allow' }));
      process.exit(0);
    }
  }

  // Allow plugin hotplug/cleanup/read-only pool/quota/wait commands without requiring a Todo box
  if (
    toolName === 'run_command' &&
    /hotplug\.ps1|sidebar_subagent\.ps1[^\r\n]*-Action\s+(?:clean|clean-all|pool|quota|wait|collect)\b/i.test(
      cmdLine
    )
  ) {
    process.stdout.write(JSON.stringify({ decision: 'allow' }));
    process.exit(0);
  }

  const store = loadStore();
  const userTurnMs = getLatestUserInputTimeMs(payload?.transcriptPath);
  let activeBoard = null;

  if (convId && store.byConversation?.[convId]) {
    activeBoard = store.boards?.[store.byConversation[convId]] || null;
  }
  if (!activeBoard && convId) {
    activeBoard =
      Object.values(store.boards || {})
        .filter((b) => b.conversationId === convId)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0] || null;
  }

  // Valid if board was updated during this user turn (or within last 10 min and still !allDone)
  const hasActiveTodoThisTurn =
    activeBoard &&
    Array.isArray(activeBoard.steps) &&
    activeBoard.steps.length > 0 &&
    (!activeBoard.allDone || (userTurnMs > 0 && (activeBoard.updatedAt || 0) >= userTurnMs - 2000)) &&
    (userTurnMs === 0 || (activeBoard.updatedAt || 0) >= userTurnMs - 2000 || !activeBoard.allDone);

  if (!hasActiveTodoThisTurn) {
    process.stdout.write(
      JSON.stringify({
        decision: 'deny',
        reason: `[HARD PIPELINE GATE] Mutating/execution tool "${toolName}" denied: No active Todo board exists for conversationId="${convId}" in this turn. Initialize the pipeline node FIRST by calling call_mcp_tool(ServerName="plan-and-execute_todo", ToolName="todo_open_box", Arguments={title:"Todo List", conversation_id:"${convId}", steps:[...]}) alongside update_steps.`,
      })
    );
    process.exit(0);
  }

  // Self-heal HUD visibility: if an active board exists for this conversation and HUD heartbeat went stale,
  // resurrect todo_hud.ps1 immediately via WMI Win32_Process.Create (-STA).
  ensureHudRunning();

  // HARD SUB-AGENT POOL GATE: Block wasteful duplicate `-Action spawn` when a warm IDLE sub-agent
  // for the same slot/role already exists (unless `-Fresh` is explicitly passed for a new scenario / blind review).
  if (
    toolName === 'run_command' &&
    /sidebar_subagent\.ps1/i.test(cmdLine) &&
    /-Action\s+['"]?spawn['"]?\b/i.test(cmdLine) &&
    !/(?:^|\s)-Fresh\b/i.test(cmdLine)
  ) {
    const slotArg = extractPsArg(cmdLine, 'Slot');
    const roleArg = extractPsArg(cmdLine, 'Role');
    const engineArg = extractPsArg(cmdLine, 'Engine');
    const warm = findWarmReusableSlot(convId, slotArg, roleArg, engineArg);
    if (warm) {
      const sKey = warm.slotKey || normalizeSlotKey(slotArg || roleArg);
      const turns = warm.turnCount || 1;
      const maxT = warm.maxTurns || 6;
      const kb = warm.transcriptKB || 0;
      process.stdout.write(
        JSON.stringify({
          decision: 'deny',
          reason: `[HARD POOL GATE] Duplicate \`sidebar_subagent.ps1 -Action spawn\` blocked: Warm IDLE sub-agent already exists for slot "${sKey}" (role="${warm.role || roleArg}", id=${warm.conversationId}, model=${warm.modelBadge || warm.engine}, turns=${turns}/${maxT}, size=${kb}KB). Reuse it via \`sidebar_subagent.ps1 -Action dispatch -Slot "${sKey}" -TaskPrompt ...\` instead of opening a duplicate window! Pass \`-Fresh\` ONLY when starting a brand-new unrelated scenario or Blind-First Review.`,
        })
      );
      process.exit(0);
    }
  }

  process.stdout.write(JSON.stringify({ decision: 'allow' }));
  process.exit(0);
} else if (mode === 'post') {
  if (!isSubagentSession(payload) && convId) {
    const toolName = String(payload?.toolCall?.name || '');
    const args = payload?.toolCall?.args || {};
    const store = loadStore();
    let dirty = false;

    // 1. Hard-bind kernel conversationId & authoritative .pbtxt title whenever todo_open_box or todo_tick ran
    if (toolName === 'call_mcp_tool' && String(args?.ServerName || '').includes('todo')) {
      if (!store.byConversationId) store.byConversationId = {};
      const reqBid = typeof args?.Arguments?.board_id === 'string' ? args.Arguments.board_id.trim() : '';
      const latestId =
        (reqBid && store.boards?.[reqBid] ? reqBid : null) ||
        store.byConversationId?.[convId] ||
        store.byConversation?.[convId] ||
        store.latestByClient?.antigravity ||
        store.latestBoardId;
      const b = latestId ? store.boards?.[latestId] : null;
      if (b && (!b.conversationId || b.conversationId === convId)) {
        b.conversationId = convId;
        const authTitle = readAuthoritativeConvTitle(convId);
        if (authTitle) {
          b.windowTitle = authTitle;
        }
        store.byConversation[convId] = b.boardId;
        store.byConversationId[convId] = b.boardId;
        const pfx = normTitlePrefix(b.windowTitle);
        if (pfx) store.byWindowTitle[pfx] = b.boardId;
        dirty = true;
      }
      ensureHudRunning();
    }

    // 2. Hard-mirror native update_steps directly into todo_boards.json even if model forgot todo_tick!
    if (toolName === 'update_steps' && Array.isArray(args?.steps) && args.steps.length > 0) {
      if (!store.byConversationId) store.byConversationId = {};
      let bid = store.byConversationId?.[convId] || store.byConversation?.[convId];
      let b = bid ? store.boards?.[bid] : null;
      const steps = args.steps.map((s) => ({
        title: String(s?.title || ''),
        status: String(s?.status || 'pending') === 'completed' ? 'done' : String(s?.status || 'pending'),
      }));
      const allDone = steps.every((s) => s.status === 'done' || s.status === 'skipped');
      const authTitle = readAuthoritativeConvTitle(convId);
      if (!b) {
        bid = `auto-${convId.slice(0, 8)}-${Date.now().toString(36)}`;
        b = {
          boardId: bid,
          client: 'antigravity',
          conversationId: convId,
          windowTitle: authTitle,
          title: 'Todo List',
          steps,
          allDone,
          completedAt: allDone ? Date.now() : null,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        store.boards[bid] = b;
      } else {
        b.steps = steps;
        if (authTitle) b.windowTitle = authTitle;
        if (allDone && !b.allDone) {
          b.completedAt = Date.now();
        } else if (!allDone) {
          b.completedAt = null;
        }
        b.allDone = allDone;
        b.updatedAt = Date.now();
      }
      store.latestBoardId = bid;
      store.latestByClient.antigravity = bid;
      store.byConversation[convId] = bid;
      store.byConversationId[convId] = bid;
      const pfx = normTitlePrefix(b.windowTitle);
      if (pfx) store.byWindowTitle[pfx] = bid;
      dirty = true;
      ensureHudRunning();
    }

    if (dirty) saveStore(store);
  }

  process.stdout.write(JSON.stringify({}));
  process.exit(0);
} else if (mode === 'stop') {
  // Hard Stop Pipeline Node: When turn finishes cleanly with no running subagents,
  // auto-complete & stamp completedAt on any forgotten Todo board so it ALWAYS fades out in 1.5s!
  if (
    !isSubagentSession(payload) &&
    convId &&
    payload?.terminationReason === 'NO_TOOL_CALL' &&
    payload?.fullyIdle !== false &&
    !hasRunningSubagentsForParent(convId)
  ) {
    const store = loadStore();
    const now = Date.now();
    let stopDirty = false;
    // Complete EVERY unfinished board belonging to this conversationId (both byConversation & byConversationId)
    for (const b of Object.values(store.boards || {})) {
      if (b && b.conversationId === convId && !b.allDone && Array.isArray(b.steps) && b.steps.length > 0) {
        b.steps.forEach((s) => {
          if (s.status === 'in_progress' || s.status === 'pending') {
            s.status = 'done';
          }
        });
        b.allDone = true;
        b.completedAt = now;
        b.updatedAt = now;
        stopDirty = true;
      }
    }
    if (stopDirty) saveStore(store);
  }

  process.stdout.write(JSON.stringify({ decision: 'stop' }));
  process.exit(0);
}
