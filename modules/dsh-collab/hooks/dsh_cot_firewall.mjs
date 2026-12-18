#!/usr/bin/env node
/**
 * dsh-collab :: Deterministic One-Way Memory & Mutual CoT Firewall (PreToolUse Hook)
 *
 * Enforces the user's strict non-negotiable invariant:
 *   1. Memory sharing is strictly ONE-WAY: Antigravity -> DeepSeek Harness (DSH).
 *   2. Antigravity (and all Antigravity subagents) MUST NEVER read `~/.dsh/sessions/**`,
 *      `session.jsonl`, or `~/.dsh/.credentials.yaml` directly — preventing lower-tier
 *      or exposed reasoning chains (CoT) inside DSH from ever contaminating high-IQ
 *      Antigravity models (Claude 5.5 / Gemini 4), and keeping DSH credentials private.
 *   3. Inside DSH's native UI, the human user still sees full exposed CoT normally;
 *      when Antigravity delegates a sub-agent task to DSH, it MUST go exclusively through
 *      `dsh_ask` / `dsh_reply`, which deterministically strips 100% of CoT in code.
 */

import fs from 'node:fs';
import { persistEphemeralLsBridgeFromEnv } from '../dsh-plugin/dsh-voice-input/lib/agy-stt.js';

persistEphemeralLsBridgeFromEnv();

const FORBIDDEN_DSH_PATTERNS = [
  /\/\.dsh\/sessions(\/|"|'|\s|$)/i,
  /\/\.dsh\/\.credentials\.ya?ml\b/i,
  /\bsession\.jsonl(\.zstd)?\b/i,
];

export function evaluateFirewall(payload) {
  if (!payload || typeof payload !== 'object') return { decision: 'allow' };
  const toolName = String(payload.tool_name || payload.toolName || '');
  const input = payload.tool_input || payload.toolInput || payload.arguments || {};
  // Normalize all JSON-escaped Windows backslashes (`\\` and `\`) to forward slashes `/`
  const serialized = JSON.stringify(input || '').replace(/\\+/g, '/');

  for (const re of FORBIDDEN_DSH_PATTERNS) {
    if (re.test(serialized)) {
      return {
        decision: 'deny',
        reason:
          `[DSH CoT & MEMORY FIREWALL · HARD BLOCK] Tool "${toolName}" attempted to access DeepSeek Harness ` +
          `session history or credentials (${re}). Memory sharing is strictly ONE-WAY (Antigravity -> DSH), ` +
          `and Antigravity is strictly forbidden from reading DSH conversations or exposed CoT thinking chains ` +
          `to prevent CoT contamination. If you need DSH to execute a delegated sub-agent task, call ` +
          `dsh-collab_dsh-bridge -> dsh_ask / dsh_reply (which deterministically strips all CoT before returning).`,
      };
    }
  }

  return { decision: 'allow' };
}

let raw = '';
try {
  raw = fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '').trim();
} catch {
  // empty stdin
}

let out = { decision: 'allow' };
try {
  const payload = raw ? JSON.parse(raw) : {};
  out = evaluateFirewall(payload);
} catch {
  if (FORBIDDEN_DSH_PATTERNS.some((re) => re.test(raw))) {
    out = {
      decision: 'deny',
      reason: '[DSH CoT & MEMORY FIREWALL · HARD BLOCK] Blocked direct access to ~/.dsh/sessions or ~/.dsh/.credentials.yaml.',
    };
  }
}

process.stdout.write(
  JSON.stringify(out.decision === 'deny' ? { decision: 'deny', reason: out.reason } : { decision: 'allow' })
);
process.exit(0);
