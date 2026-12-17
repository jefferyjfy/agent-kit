#!/usr/bin/env node
/**
 * dispatch_by_role.mjs — Unified Cross-Engine Role Dispatcher for `Models & Usage`
 *
 * Reads `plan-and-execute/.state/orchestra_roles.json` (`light`, `primary`, `escalation`,
 * `executor`, `webSearch`) and executes the task directly on whichever engine pool the user
 * selected in `Models & Usage`:
 *   - `workbuddy:<model>[-<effort>]` -> `workbuddy-mcp-server.mjs` (CoT-stripped + live credit ledger)
 *   - `codex-plus` / `codex:*`       -> `codex-mcp-server.mjs` (Triple-Lock zero-API-billing guard)
 *   - `gemini-*` / `claude-*`        -> `sidebar_subagent.ps1 -Action dispatch` (isolated Sub-Agents pool)
 *
 * Usage:
 *   node dispatch_by_role.mjs --role light --prompt "..." [--cwd "..."] [--slot "..."] [--fresh]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseRoleModelSpec } from '../../subagent-orchestrator/hooks/role_routing_guard.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGINS_ROOT = path.resolve(__dirname, '..', '..');
const ROLES_FILE = path.join(PLUGINS_ROOT, 'plan-and-execute', '.state', 'orchestra_roles.json');
const WORKBUDDY_SERVER = path.join(PLUGINS_ROOT, 'workbuddy-collab', 'server', 'workbuddy-mcp-server.mjs');
const CODEX_SERVER = path.join(PLUGINS_ROOT, 'codex-collab', 'server', 'codex-mcp-server.mjs');
const SIDEBAR_PS1 = path.join(PLUGINS_ROOT, 'plan-and-execute', 'bin', 'sidebar_subagent.ps1');

function parseArgs(argv) {
  const out = {
    role: 'light',
    prompt: '',
    promptFile: '',
    cwd: process.cwd(),
    slot: '',
    title: '',
    fresh: false,
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--role' && argv[i + 1]) out.role = argv[++i];
    else if (a === '--prompt' && argv[i + 1]) out.prompt = argv[++i];
    else if (a === '--prompt-file' && argv[i + 1]) out.promptFile = argv[++i];
    else if (a === '--cwd' && argv[i + 1]) out.cwd = argv[++i];
    else if (a === '--slot' && argv[i + 1]) out.slot = argv[++i];
    else if (a === '--title' && argv[i + 1]) out.title = argv[++i];
    else if (a === '--fresh') out.fresh = true;
    else if (a === '--dry-run') out.dryRun = true;
  }
  if (!out.prompt && out.promptFile && fs.existsSync(out.promptFile)) {
    out.prompt = fs.readFileSync(out.promptFile, 'utf8').replace(/^\uFEFF/, '');
  }
  return out;
}

function callStdioMcpTool(serverScript, toolName, toolArgs) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [serverScript], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stderr = '';
    child.stderr.on('data', (c) => {
      stderr += c.toString('utf8');
    });
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    const pending = new Map();
    rl.on('line', (line) => {
      const t = line.trim();
      if (!t) return;
      try {
        const msg = JSON.parse(t);
        if (msg && pending.has(msg.id)) {
          const fn = pending.get(msg.id);
          pending.delete(msg.id);
          fn(msg);
        }
      } catch {}
    });
    const sendRpc = (id, method, params) =>
      new Promise((res) => {
        pending.set(id, res);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      });

    (async () => {
      try {
        await sendRpc(1, 'initialize', {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'dispatch-by-role', version: '1.0.0' },
        });
        const resp = await sendRpc(2, 'tools/call', { name: toolName, arguments: toolArgs });
        child.stdin.end();
        try {
          child.kill();
        } catch {}
        resolve({ resp, stderr });
      } catch (err) {
        try {
          child.kill();
        } catch {}
        reject(err);
      }
    })();
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const roles = fs.existsSync(ROLES_FILE)
    ? JSON.parse(fs.readFileSync(ROLES_FILE, 'utf8').replace(/^\uFEFF/, ''))
    : {};

  const roleAliasMap = {
    scout: 'light',
    recon: 'light',
    verify: 'light',
    light: 'light',
    builder: 'primary',
    writer: 'primary',
    primary: 'primary',
    escalation: 'escalation',
    reviewer: 'executor',
    critic: 'executor',
    executor: 'executor',
    websearch: 'webSearch',
    web_search: 'webSearch',
  };
  const roleKey = roleAliasMap[String(opts.role || 'light').toLowerCase()] || opts.role;
  const specStr = roles[roleKey] || roles.light || 'gemini-4-neon-high';
  const spec = parseRoleModelSpec(specStr);

  if (opts.dryRun) {
    console.log(JSON.stringify({ roleKey, configuredSpec: specStr, resolved: spec }, null, 2));
    return;
  }

  if (!opts.prompt.trim()) {
    console.error('dispatch_by_role: --prompt or --prompt-file is required');
    process.exit(1);
  }

  if (spec.engine === 'workbuddy') {
    const isWeb = roleKey === 'webSearch';
    const toolName = isWeb ? 'workbuddy_search' : 'workbuddy_ask';
    const toolArgs = isWeb
      ? { query: opts.prompt, model: spec.model }
      : {
          prompt: opts.prompt,
          cwd: opts.cwd,
          model: spec.model,
          effort: spec.effort,
          mode: roleKey === 'primary' || roleKey === 'escalation' ? 'workspace_write' : 'read_only',
          slot: opts.slot || `role-${roleKey}`,
          fresh: opts.fresh,
          title: opts.title || `[${roleKey}] ${opts.prompt.slice(0, 40)}`,
        };
    const { resp } = await callStdioMcpTool(WORKBUDDY_SERVER, toolName, toolArgs);
    const text = (resp?.result?.content || []).map((c) => c.text || '').join('\n');
    process.stdout.write(`${text}\n`);
    process.exit(resp?.result?.isError ? 1 : 0);
  }

  if (spec.engine === 'codex') {
    const toolArgs = {
      prompt: opts.prompt,
      cwd: opts.cwd,
      sandbox: roleKey === 'primary' ? 'workspace-write' : 'read-only',
      slot: opts.slot || (roleKey === 'executor' ? 'blind-review' : `role-${roleKey}`),
      fresh: opts.fresh || roleKey === 'executor',
    };
    if (spec.model) toolArgs.model = spec.model;
    const { resp } = await callStdioMcpTool(CODEX_SERVER, 'codex_ask', toolArgs);
    const text = (resp?.result?.content || []).map((c) => c.text || '').join('\n');
    process.stdout.write(`${text}\n`);
    process.exit(resp?.result?.isError ? 1 : 0);
  }

  // Gemini 4 or Claude 5.5 -> delegate to isolated sidebar_subagent.ps1
  const psArgs = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    SIDEBAR_PS1,
    '-Action',
    'dispatch',
    '-Slot',
    opts.slot || `role-${roleKey}`,
    '-Engine',
    spec.engine === 'claude' ? 'claude' : 'gemini',
    '-Model',
    spec.raw,
    '-TaskType',
    roleKey === 'light' ? 'recon' : roleKey === 'executor' ? 'review' : 'build',
    '-Role',
    `Role-${roleKey}`,
    '-Title',
    opts.title || opts.prompt.slice(0, 36),
    '-TaskPrompt',
    opts.prompt,
  ];
  if (opts.fresh) psArgs.push('-Fresh');

  const child = spawn('powershell.exe', psArgs, { stdio: 'inherit', windowsHide: true });
  child.on('exit', (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error(`dispatch_by_role fatal: ${err?.message || String(err)}`);
  process.exit(1);
});
