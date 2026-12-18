#!/usr/bin/env node
/**
 * dsh-collab :: Automatic Real-Time Antigravity -> DSH Stop-Hook Pusher
 *
 * Fires automatically at the end of EVERY Antigravity turn (`Stop` hook) — zero AI
 * tool call and zero user manual action required:
 *   1. Writes `dsh-collab/.state/realtime_poke.json` so if Native DSH (`dsh web`) is
 *      running, its in-process `fs.watch` daemon wakes in <100ms and streams the newly
 *      completed turn live into the open DSH session via `liveSession.append(...)`!
 *   2. If Native DSH is NOT running, performs a fast detached background cold-sync so
 *      `~/.dsh/storages/workspace.json` and `.jsonl.zstd` are already 100% up-to-date
 *      the instant the user opens DSH later.
 */

import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { persistEphemeralLsBridgeFromEnv } from '../dsh-plugin/dsh-voice-input/lib/agy-stt.js';

persistEphemeralLsBridgeFromEnv();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const STATE_DIR = path.join(PLUGIN_ROOT, '.state');
const POKE_FILE = path.join(STATE_DIR, 'realtime_poke.json');
const COLD_WORKER = path.join(PLUGIN_ROOT, 'server', 'dsh_cold_sync_once.mjs');

function checkPortOpen(port = 3080, host = '127.0.0.1', timeoutMs = 350) {
  return new Promise((resolve) => {
    const sock = new net.Socket();
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try {
        sock.destroy();
      } catch {}
      resolve(ok);
    };
    sock.setTimeout(timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('timeout', () => finish(false));
    sock.once('error', () => finish(false));
    sock.connect(port, host);
  });
}

async function main() {
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    const tmpPoke = `${POKE_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(
      tmpPoke,
      JSON.stringify({
        pokedAt: new Date().toISOString(),
        conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID || '',
      }) + '\n',
      'utf8'
    );
    try {
      fs.renameSync(tmpPoke, POKE_FILE);
    } catch {
      fs.writeFileSync(POKE_FILE, fs.readFileSync(tmpPoke, 'utf8'), 'utf8');
      try {
        fs.unlinkSync(tmpPoke);
      } catch {}
    }

    const dshLive = await checkPortOpen(3080);
    if (!dshLive && fs.existsSync(COLD_WORKER)) {
      const child = spawn(process.execPath, ['--no-warnings', COLD_WORKER], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
      child.on('error', () => {});
      child.unref();
    }
  } catch {
    // never block Antigravity Stop lifecycle
  }
  const allowJson = JSON.stringify({ decision: 'allow' });
  try {
    fs.writeSync(1, allowJson);
  } catch {
    process.stdout.write(allowJson);
  }
}

main();
