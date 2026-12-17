#!/usr/bin/env node
/**
 * workbuddy_exec.mjs — Direct JSON-RPC CLI Runner for `workbuddy-mcp-server.mjs`
 *
 * Ensures programmatic role-routing (`dispatch_by_role.mjs`, `sidebar_subagent.ps1`,
 * and CLI invocations) always runs the latest `workbuddy-mcp-server.mjs` logic with
 * deterministic CoT stripping and live `workbuddy_quota.json` credit accounting.
 *
 * Usage:
 *   node workbuddy_exec.mjs <tool_name> '<json_args>'
 *   node workbuddy_exec.mjs workbuddy_ask --args-file <path.json>
 */

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_PATH = path.resolve(__dirname, '..', 'server', 'workbuddy-mcp-server.mjs');

async function main() {
  const argv = process.argv.slice(2);
  const toolName = argv[0] || 'workbuddy_status';
  let toolArgs = {};

  if (argv[1] === '--args-file' && argv[2]) {
    toolArgs = JSON.parse(fs.readFileSync(argv[2], 'utf8').replace(/^\uFEFF/, ''));
  } else if (argv[1]) {
    toolArgs = JSON.parse(argv[1]);
  }

  const child = spawn(process.execPath, [SERVER_PATH], {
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
    let msg;
    try {
      msg = JSON.parse(t);
    } catch {
      return;
    }
    if (msg && pending.has(msg.id)) {
      const { resolve } = pending.get(msg.id);
      pending.delete(msg.id);
      resolve(msg);
    }
  });

  const rpc = (id, method, params) =>
    new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });

  try {
    await rpc(1, 'initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'workbuddy-exec', version: '1.0.0' },
    });
    const callRes = await rpc(2, 'tools/call', {
      name: toolName,
      arguments: toolArgs,
    });
    child.stdin.end();
    try {
      child.kill();
    } catch {}

    const result = callRes?.result;
    if (!result) {
      console.error(JSON.stringify(callRes?.error || { stderr }, null, 2));
      process.exit(1);
    }
    const text = (result.content || []).map((c) => c.text || '').join('\n');
    process.stdout.write(`${text}\n`);
    process.exit(result.isError ? 1 : 0);
  } catch (err) {
    try {
      child.kill();
    } catch {}
    console.error(`workbuddy_exec error: ${err?.message || String(err)}\n${stderr}`);
    process.exit(1);
  }
}

main();
