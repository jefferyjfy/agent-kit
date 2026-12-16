#!/usr/bin/env node
/**
 * Codex Hard Lifecycle Pipeline Guard (~/.codex/hooks.json -> PreToolUse / PostToolUse / Stop)
 * Uses Codex's verified hook schema (`permissionDecision: "allow"|"deny"`, `permissionDecisionReason`).
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const INVARIANT_GUARD_MJS = path.resolve(PLUGIN_ROOT, '..', 'invariant-guard', 'hooks', 'invariant_guard.mjs');
const STATE_DIR = path.join(PLUGIN_ROOT, '.state');
const STATE_FILE = path.join(STATE_DIR, 'todo_boards.json');
const STOP_FLAG = path.join(STATE_DIR, 'hud_stop.flag');
const HUD_SCRIPT = path.join(PLUGIN_ROOT, 'bin', 'todo_hud.ps1');

const mode = process.argv[2] || 'post';

function readStdin() {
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
      return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || { boards: {} };
    }
  } catch {}
  return { boards: {} };
}

function saveStore(store) {
  try {
    const tmp = `${STATE_FILE}.tmp-cdx-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STATE_FILE);
  } catch {}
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

function ensureHud() {
  if (process.platform !== 'win32' || fs.existsSync(STOP_FLAG) || !fs.existsSync(HUD_SCRIPT)) return;
  if (isHudHeartbeatFresh(8000)) return;
  try {
    const psEscape = (s) => String(s).replace(/'/g, "''");
    const innerCmd = `powershell.exe -STA -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${HUD_SCRIPT}" -StateDir "${STATE_DIR}"`;
    const launcher = `$si = ([wmiclass]'Win32_ProcessStartup').CreateInstance(); $si.ShowWindow = [uint16]0; ([wmiclass]'Win32_Process').Create('${psEscape(innerCmd)}', $null, $si) | Out-Null`;
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-Command', launcher],
      { detached: true, stdio: 'ignore', windowsHide: true }
    );
    child.unref();
  } catch {}
}

const input = readStdin();
const sessionId = String(input?.session_id || input?.sessionId || input?.conversationId || '').trim();

if (mode === 'pre') {
  if (fs.existsSync(STOP_FLAG)) {
    process.stdout.write(JSON.stringify({}));
    process.exit(0);
  }
  const toolName = String(input?.tool_name || input?.toolName || '');
  // Run invariant-guard on Codex file edits & shell commands (hot-plug safe)
  if (fs.existsSync(INVARIANT_GUARD_MJS)) {
    try {
      const igMod = await import(pathToFileURL(INVARIANT_GUARD_MJS).href);
      if (typeof igMod?.evaluatePreToolUse === 'function') {
        const toolArgs = input?.tool_input || input?.toolInput || input?.args || {};
        const normalizedName =
          toolName === 'exec_command' || toolName === 'shell' ? 'run_command' : toolName;
        const normalizedArgs =
          normalizedName === 'run_command'
            ? { CommandLine: String(toolArgs?.cmd || toolArgs?.command || toolArgs?.CommandLine || '') }
            : toolArgs;
        const igRes = igMod.evaluatePreToolUse({
          lastUserInput: String(input?.prompt || input?.lastUserInput || ''),
          toolCall: { name: normalizedName, args: normalizedArgs },
        });
        if (igRes && igRes.decision === 'deny') {
          process.stdout.write(
            JSON.stringify({
              hookSpecificOutput: {
                hookEventName: 'PreToolUse',
                permissionDecision: 'deny',
                permissionDecisionReason: igRes.reason,
              },
            })
          );
          process.exit(0);
        }
      }
    } catch {}
  }

  // Allow read-only commands or todo MCP calls freely
  if (!toolName || /todo_open_box|todo_tick|update_plan|read|view|list|search/i.test(toolName)) {
    process.stdout.write(JSON.stringify({}));
    process.exit(0);
  }

  const store = loadStore();
  const cid = store?.latestByClient?.codex;
  const board = cid ? store?.boards?.[cid] : null;
  const recentActive =
    board &&
    Array.isArray(board.steps) &&
    board.steps.length > 0 &&
    !board.allDone &&
    Date.now() - (board.updatedAt || 0) < 20 * 60 * 1000;

  if (!recentActive) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason:
            '[HARD PIPELINE NODE] Mutating action blocked: Call mcp__plan_and_execute_todo__todo_open_box (and update_plan) first to initialize the Top-Right Todo List before executing commands or edits.',
        },
      })
    );
    process.exit(0);
  }
  process.stdout.write(JSON.stringify({}));
  process.exit(0);
} else if (mode === 'post') {
  ensureHud();
  process.stdout.write(JSON.stringify({}));
  process.exit(0);
} else if (mode === 'stop') {
  const store = loadStore();
  const cid = store?.latestByClient?.codex;
  const b = cid ? store?.boards?.[cid] : null;
  if (b && !b.allDone && Array.isArray(b.steps) && b.steps.length > 0) {
    b.steps.forEach((s) => {
      if (s.status === 'in_progress' || s.status === 'pending') s.status = 'done';
    });
    b.allDone = true;
    b.completedAt = Date.now();
    b.updatedAt = Date.now();
    saveStore(store);
  }
  process.stdout.write(JSON.stringify({}));
  process.exit(0);
}
