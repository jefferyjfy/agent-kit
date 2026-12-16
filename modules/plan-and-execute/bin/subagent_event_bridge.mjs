#!/usr/bin/env node
/**
 * Zero-Polling Event-Driven Sub-Agent Completion Bridge (v3.1)
 * Uses OS kernel fs.watch (ReadDirectoryChangesW) — ZERO HTTP polling loops!
 * Watches an isolated-project Sub-Agent's transcript directory for actual file write events,
 * checks ConversationService/GetConversation ONLY when an OS write event fires,
 * and delivers the completed result back to the Main Agent via official `agentapi send-message`.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [
  ,
  ,
  subConvId,
  parentConvId,
  roleName,
  lsAddress,
  csrfToken,
  agentApiExe,
  stateDir,
] = process.argv;

if (!subConvId || !parentConvId || !lsAddress || !csrfToken || !agentApiExe) {
  process.exit(0);
}

const brainBase = path.join(os.homedir(), '.gemini', 'antigravity', 'brain', subConvId);
const logsDir = path.join(brainBase, '.system_generated', 'logs');
const txFile = path.join(logsDir, 'transcript.jsonl');
const registryFile = stateDir ? path.join(stateDir, 'pending_subagents.json') : '';

let finished = false;
let checkInFlight = false;
let debounceTimer = null;
let watcher = null;

function markRegistryDone() {
  if (!registryFile || !fs.existsSync(registryFile)) return;
  try {
    const reg = JSON.parse(fs.readFileSync(registryFile, 'utf8'));
    if (reg.items && reg.items[subConvId]) {
      reg.items[subConvId].status = 'completed';
      reg.items[subConvId].completedAt = Date.now();
      fs.writeFileSync(registryFile, JSON.stringify(reg, null, 2), 'utf8');
    }
  } catch {}
}

function extractFinalReport() {
  try {
    if (!fs.existsSync(txFile)) return '(无输出记录)';
    const raw = fs.readFileSync(txFile, 'utf8');
    const lines = raw.trim().split(/\r?\n/);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const obj = JSON.parse(lines[i]);
        if (obj.type === 'PLANNER_RESPONSE' && obj.content && String(obj.content).trim()) {
          const txt = String(obj.content).trim();
          return txt.length > 2500 ? `${txt.slice(0, 2500)}\n...[已截断，完整记录见左侧子对话窗口]` : txt;
        }
      } catch {}
    }
  } catch {}
  return '(子任务已执行完毕)';
}

async function onTranscriptWriteEvent() {
  if (finished || checkInFlight) return;
  if (!fs.existsSync(txFile)) return;

  checkInFlight = true;
  try {
    // Ensure at least 2 transcript entries exist (initial prompt + assistant step)
    const raw = fs.readFileSync(txFile, 'utf8');
    const lines = raw.trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return;

    const res = await fetch(`http://${lsAddress}/product.v1.ConversationService/GetConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrfToken,
      },
      body: JSON.stringify({ conversationId: subConvId }),
    });
    if (!res.ok) return;
    const conv = await res.json();
    const runState = conv?.state?.runState || '';
    if (runState === 'RUN_STATE_IDLE') {
      finished = true;
      if (watcher) {
        try { watcher.close(); } catch {}
      }
      markRegistryDone();
      const report = extractFinalReport();
      const title = conv?.annotations?.title || roleName || subConvId.slice(0, 8);
      const msg = `[Pipeline Node 自动回传 · 子 Agent 已完工: ${title} (${subConvId})]\n\n${report}\n\n请继续执行主流水线后续步骤并更新右上角 Todo 状态。`;
      try {
        execFileSync(agentApiExe, ['agentapi', 'send-message', '--as-user', parentConvId, msg], {
          windowsHide: true,
          timeout: 15000,
        });
      } catch {}
      process.exit(0);
    }
  } catch {
    // wait for next OS file write event
  } finally {
    checkInFlight = false;
  }
}

function scheduleCheck() {
  if (finished) return;
  if (debounceTimer) clearTimeout(debounceTimer);
  // Wait 900ms after the last transcript write burst so RUN_STATE transitions cleanly to IDLE
  debounceTimer = setTimeout(onTranscriptWriteEvent, 900);
}

// Wait briefly for logsDir creation via event watch on parent dir if logsDir doesn't exist yet
fs.mkdirSync(logsDir, { recursive: true });
try {
  watcher = fs.watch(logsDir, { persistent: true }, () => {
    scheduleCheck();
  });
} catch {
  process.exit(0);
}

// Initial one-shot check in case sub-agent already finished before watcher attached
setTimeout(onTranscriptWriteEvent, 1800);

// Hard safety TTL (20 minutes) so bridge never leaks if user closes app mid-run
setTimeout(() => {
  if (watcher) {
    try { watcher.close(); } catch {}
  }
  process.exit(0);
}, 20 * 60 * 1000);
