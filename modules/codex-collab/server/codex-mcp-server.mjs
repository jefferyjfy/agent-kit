#!/usr/bin/env node
/**
 * codex-collab-bridge v3.0 (Plus-Locked Tri-Orchestra Edition)
 *
 * Zero-dependency MCP stdio server for real-time multi-turn collaboration
 * between Antigravity and local OpenAI Codex CLI using ONLY ChatGPT Plus
 * subscription OAuth quota (Triple-Lock Zero-API-Billing Guard):
 *
 *  - Lock 1 (Pre-Flight OAuth & Plan Verification):
 *      Verifies ~/.codex/auth.json is `auth_mode === "chatgpt"`, has OAuth
 *      tokens, has NO `OPENAI_API_KEY` field, and belongs to a ChatGPT
 *      subscription plan (`plus` / `pro` / `team` / `edu` / `enterprise`).
 *  - Lock 2 (26-Var Env Sanitization + Forced CLI Locks):
 *      Strips `OPENAI_API_KEY`, `CODEX_API_KEY`, `OPENAI_BASE_URL`, and 23
 *      other API/cloud override env vars from the child process, and injects
 *      `-c forced_login_method="chatgpt" -c model_provider="openai"
 *       -c chatgpt_base_url="https://chatgpt.com/backend-api/"
 *       -c service_tier="default"` into every Codex invocation.
 *  - Lock 3 (Zero-Overage Quota Circuit Breaker & Post-Turn Telemetry):
 *      Reads live 5h & 7d ChatGPT Plus rate_limits from `~/.codex/sessions`
 *      and trips an automatic circuit breaker before 100% (default 98%) so
 *      turns NEVER spill over into paid `credits` balance or API billing.
 */

import { spawn, spawnSync, execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

import {
  PLUS_LOCK_CONFIG_ARGS,
  buildSanitizedCodexEnv,
  collectUsageSnapshot,
  evaluateCodexPlusGuard,
  readCodexModelsCatalog,
  repairCodexConfigToml,
  setCodexDefaultModel,
  updatePlusLockSettings,
} from '../../plan-and-execute/bin/usage_aggregator.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SESSIONS_FILE = path.join(__dirname, '..', 'sessions.json');

const SERVER_INFO = {
  name: 'codex-collab-bridge',
  version: '3.0.0',
};

// ---------------------------------------------------------------------------
// Codex binary discovery
// ---------------------------------------------------------------------------

function parseSemverTuple(str) {
  const m = String(str || '').match(/(\d+)\.(\d+)\.(\d+)(?:-(alpha|beta|rc)\.?(\d+)(?:\.(\d+))?)?/i);
  if (!m) return { major: 0, minor: 0, patch: 0, stability: 0, pre1: 0, pre2: 0 };
  const pre = (m[4] || '').toLowerCase();
  const stability = !pre ? 3 : pre === 'rc' ? 2 : pre === 'beta' ? 1 : 0;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    stability,
    pre1: Number(m[5] || 0),
    pre2: Number(m[6] || 0),
  };
}

function compareCodexBinDesc(a, b) {
  const fields = ['major', 'minor', 'patch', 'stability', 'pre1', 'pre2'];
  for (const f of fields) {
    if (a.semver[f] !== b.semver[f]) return b.semver[f] - a.semver[f];
  }
  return b.raw.localeCompare(a.raw);
}

let cachedCodexBin = { path: null, checkedAt: 0 };

function probeCodexVersion(binPath) {
  try {
    const out = execFileSync(binPath, ['--version'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      windowsHide: true,
    }).trim();
    return out;
  } catch {
    return '';
  }
}

function discoverWindowsCodexAppxBinaries() {
  if (process.platform !== 'win32') return [];
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-Command',
        "Get-AppxPackage -Name 'OpenAI.Codex' -ErrorAction SilentlyContinue | Sort-Object Version -Descending | ForEach-Object { Join-Path $_.InstallLocation 'app\\resources\\codex.exe' }",
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000, windowsHide: true }
    ).trim();
    return out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((p) => p && fs.existsSync(p));
  } catch {
    return [];
  }
}

function findCodexBinary() {
  if (process.env.CODEX_BIN && fs.existsSync(process.env.CODEX_BIN)) {
    return process.env.CODEX_BIN;
  }

  if (
    cachedCodexBin.path &&
    Date.now() - cachedCodexBin.checkedAt < 5 * 60 * 1000 &&
    fs.existsSync(cachedCodexBin.path)
  ) {
    return cachedCodexBin.path;
  }

  const candidatePaths = new Set();

  // 1. Check PATH
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, ['codex'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    }).trim();
    for (const line of out.split(/\r?\n/)) {
      const p = line.trim();
      if (p && fs.existsSync(p)) candidatePaths.add(p);
    }
  } catch {
    // not in PATH
  }

  // 2. Dynamic Codex Desktop Appx discovery on Windows (zero hardcoded versions!)
  for (const appxBin of discoverWindowsCodexAppxBinaries()) {
    candidatePaths.add(appxBin);
  }

  const home = os.homedir();
  const exeName = process.platform === 'win32' ? 'codex.exe' : 'codex';

  // 3. VS Code / Cursor / Antigravity OpenAI ChatGPT extension bundles
  const extRoots = [
    path.join(home, '.vscode', 'extensions'),
    path.join(home, '.antigravity', 'extensions'),
    path.join(home, '.cursor', 'extensions'),
  ];
  const archDir =
    process.platform === 'win32'
      ? 'windows-x86_64'
      : process.platform === 'darwin'
        ? process.arch === 'arm64'
          ? 'macos-aarch64'
          : 'macos-x86_64'
        : 'linux-x86_64';

  for (const root of extRoots) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root)) {
        if (!entry.startsWith('openai.chatgpt-')) continue;
        const candidate = path.join(root, entry, 'bin', archDir, exeName);
        if (fs.existsSync(candidate)) candidatePaths.add(candidate);
      }
    } catch {
      // ignore unreadable dirs
    }
  }

  // 4. Codex home fallbacks
  const fallbacks = [
    path.join(home, '.codex', '.sandbox-bin', exeName),
    path.join(home, '.codex', 'plugins', '.plugin-appserver', exeName),
  ];
  for (const fb of fallbacks) {
    if (fs.existsSync(fb)) candidatePaths.add(fb);
  }

  if (candidatePaths.size === 0) return null;

  // Probe actual `codex --version` across all discovered binaries and always pick the newest release
  // (e.g. Codex Desktop 0.177.4 unlocking gpt-6.3-astra over older VS Code extension 0.173.0-alpha).
  const scored = [...candidatePaths].map((p) => {
    const verText = probeCodexVersion(p);
    return {
      path: p,
      raw: verText || path.basename(path.dirname(p)),
      semver: parseSemverTuple(verText || p),
    };
  });
  scored.sort(compareCodexBinDesc);
  cachedCodexBin = { path: scored[0].path, checkedAt: Date.now() };
  return scored[0].path;
}

// ---------------------------------------------------------------------------
// Atomic Session Persistence
// ---------------------------------------------------------------------------

function loadSessions() {
  try {
    if (!fs.existsSync(SESSIONS_FILE)) return {};
    return JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveSessions(sessions) {
  const tmpFile = `${SESSIONS_FILE}.tmp-${process.pid}-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(tmpFile, JSON.stringify(sessions, null, 2), 'utf8');
    fs.renameSync(tmpFile, SESSIONS_FILE);
  } catch (err) {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup failure
    }
    process.stderr.write(`[codex-collab] Failed to save sessions: ${err.message}\n`);
  }
}

function normalizeSlotName(slot) {
  let norm = String(slot || '')
    .trim()
    .toLowerCase()
    .replace(/[\s/\\:|'"`[\]()]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!norm) return null;
  if (norm.length > 48) norm = norm.slice(0, 48).replace(/-+$/, '');
  return norm || null;
}

function normCwdKey(dir) {
  try {
    return path.resolve(dir || process.cwd()).toLowerCase();
  } catch {
    return String(dir || '').trim().toLowerCase();
  }
}

function findWarmSlotSession(sessions, cwd, normSlot, sandbox, maxTurns = 6) {
  if (!normSlot || /blind|independent-review/i.test(normSlot)) {
    return { reusable: null, expired: null };
  }
  const targetCwd = normCwdKey(cwd);
  const matches = Object.values(sessions || {})
    .filter(
      (s) =>
        s &&
        !s.retired &&
        normalizeSlotName(s.slot) === normSlot &&
        normCwdKey(s.cwd) === targetCwd &&
        (!sandbox || !s.sandbox || s.sandbox === sandbox)
    )
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));

  const latest = matches[0] || null;
  if (!latest) return { reusable: null, expired: null };
  const turns = Number(latest.turns) || 1;
  if (turns < maxTurns) {
    return { reusable: latest, expired: null };
  }
  return { reusable: null, expired: latest };
}

function recordSession({ sessionId, title, cwd, sandbox, model, usage, slot, retired }) {
  if (!sessionId) return;
  const sessions = loadSessions();
  const now = new Date().toISOString();
  const existing = sessions[sessionId];
  const resolvedSlot = slot !== undefined ? normalizeSlotName(slot) : (existing?.slot || null);
  sessions[sessionId] = {
    session_id: sessionId,
    slot: resolvedSlot,
    title: title || existing?.title || 'Codex Plus Collaboration',
    cwd: cwd || existing?.cwd || process.cwd(),
    sandbox: sandbox || existing?.sandbox || 'read-only',
    model: model || existing?.model || null,
    billing_mode: 'chatgpt_plus_oauth_locked',
    turns: (existing?.turns || 0) + 1,
    retired: Boolean(retired ?? existing?.retired ?? false),
    last_tokens: usage?.total_tokens || existing?.last_tokens || null,
    created_at: existing?.created_at || now,
    updated_at: now,
  };
  const entries = Object.entries(sessions)
    .sort((a, b) => (b[1].updated_at || '').localeCompare(a[1].updated_at || ''))
    .slice(0, 50);
  saveSessions(Object.fromEntries(entries));
}

// ---------------------------------------------------------------------------
// Schema helper (--output-schema requires strict additionalProperties: false)
// ---------------------------------------------------------------------------

function withTempSchemaFile(schemaObj, fn) {
  if (!schemaObj || typeof schemaObj !== 'object') {
    return fn(null);
  }
  const tmpPath = path.join(
    os.tmpdir(),
    `codex-schema-${process.pid}-${crypto.randomUUID()}.json`
  );
  fs.writeFileSync(tmpPath, JSON.stringify(schemaObj, null, 2), 'utf8');
  const cleanup = () => {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
  };
  return Promise.resolve(fn(tmpPath)).finally(cleanup);
}

// ---------------------------------------------------------------------------
// Triple-Lock Pre-Flight & Runner
// ---------------------------------------------------------------------------

function enforcePreFlightPlusGuard(allowCreditsFallback = false) {
  const guard = evaluateCodexPlusGuard({
    overrideAllowCreditsFallback: Boolean(allowCreditsFallback),
  });
  if (!guard.allowedToRun) {
    throw new Error(
      `[Codex Plus Triple-Lock 防扣费守卫已拦截执行]\n` +
        guard.blockReasons.map((r, idx) => `${idx + 1}. ${r}`).join('\n') +
        `\n当前额度快照: 5h已用 ${guard.quotas.window5h.usedPercent}% (剩余 ${guard.quotas.window5h.remainingPercent}%) | 7d已用 ${guard.quotas.window7d.usedPercent}% (剩余 ${guard.quotas.window7d.remainingPercent}%)` +
        `\n编排建议: 请通过 sidebar_subagent.ps1 -Engine claude 无缝改派 Claude Opus 5.5 / Sonnet 5.5 子对话处理！`
    );
  }
  return guard;
}

function summarizeGuardTelemetry(guard) {
  return {
    guard_version: guard.guardVersion,
    billing_guarantee: 'CHATGPT_PLUS_OAUTH_ONLY_ZERO_API_BILLING',
    plan_type: guard.auth.planType,
    auth_mode: guard.auth.authMode,
    circuit_state: guard.circuitState,
    credits_fallback_blocked: guard.quotas.creditsFallbackBlocked,
    active_default_model: guard.config.model,
    reasoning_effort: guard.config.reasoningEffort,
    window_5h: guard.quotas.window5h,
    window_7d: guard.quotas.window7d,
    thresholds: {
      max_used_5h_percent: guard.settings.maxUsedPercent5h,
      max_used_7d_percent: guard.settings.maxUsedPercent7d,
    },
  };
}

function runCodex({
  subcommandArgs,
  prompt,
  cwd,
  timeoutSeconds = 155,
  expectJson = false,
  allowCreditsFallback = false,
  enableSubagents = false,
}) {
  // LOCK 1 & LOCK 3 (Pre-Flight OAuth + Quota Circuit Breaker)
  enforcePreFlightPlusGuard(allowCreditsFallback);

  return new Promise((resolve, reject) => {
    const codexBin = findCodexBinary();
    if (!codexBin) {
      reject(
        new Error(
          'Could not locate codex executable. Set CODEX_BIN env var or install OpenAI Codex CLI.'
        )
      );
      return;
    }

    const workDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    // LOCK 2A: Sanitize all 26 API Key / Base URL / Cloud env vars
    const env = buildSanitizedCodexEnv(process.env);
    // LOCK 2B: Prepend forced ChatGPT OAuth config flags before `exec`
    const lockArgs = enableSubagents
      ? PLUS_LOCK_CONFIG_ARGS.filter(
          (a, idx, arr) =>
            !a.startsWith('features.multi_agent') &&
            !(a === '-c' && String(arr[idx + 1] || '').startsWith('features.multi_agent'))
        )
      : PLUS_LOCK_CONFIG_ARGS;
    const fullArgs = [...lockArgs, ...subcommandArgs];

    const child = spawn(codexBin, fullArgs, {
      cwd: workDir,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdoutBuf = '';
    let stderrBuf = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 3000);
    }, Math.max(10, timeoutSeconds) * 1000);

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to spawn codex (${codexBin}): ${err.message}`));
    });

    child.on('close', async (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`Codex timed out after ${timeoutSeconds}s.`));
        return;
      }

      let threadId = null;
      const messages = [];
      const activity = [];
      const warnings = [];
      let usage = null;
      const rawNonJson = [];

      for (const rawLine of stdoutBuf.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'thread.started' && ev.thread_id) {
            threadId = ev.thread_id;
          } else if (ev.type === 'item.completed' && ev.item) {
            const item = ev.item;
            if (item.type === 'agent_message' && typeof item.text === 'string') {
              messages.push(item.text);
            } else if (item.type === 'command_execution') {
              activity.push({
                type: 'command',
                command: item.command,
                exit_code: item.exit_code,
              });
            } else if (item.type === 'file_change') {
              activity.push({
                type: 'file_change',
                changes: item.changes || item.path || item.status,
              });
            } else if (item.type === 'error' && item.message) {
              if (
                !item.message.includes('ignoring') &&
                !item.message.includes('unrecognized configuration')
              ) {
                warnings.push(item.message);
              }
            }
          } else if (ev.type === 'turn.completed' && ev.usage) {
            usage = ev.usage;
          } else if (ev.type === 'error' && ev.message) {
            warnings.push(ev.message);
          }
        } catch {
          rawNonJson.push(line);
        }
      }

      const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
      const reply =
        messages.length > 0 ? messages.join('\n\n') : rawNonJson.join('\n').trim();

      if (code !== 0 && !reply) {
        reject(
          new Error(
            `Codex exited with code ${code}. ${warnings.join('; ') || stderrBuf.trim() || 'No output.'}`
          )
        );
        return;
      }

      let structured_output = undefined;
      if (expectJson && lastMsg) {
        try {
          structured_output = JSON.parse(lastMsg);
        } catch {
          // leave undefined if model didn't return valid JSON
        }
      }

      // Post-Turn Telemetry Refresh (updates .state/usage_snapshot.json for HUD & Sidecar!)
      let postGuard = null;
      try {
        await collectUsageSnapshot({ preferredThreadId: threadId, persist: true });
        postGuard = evaluateCodexPlusGuard({ preferredThreadId: threadId });
      } catch {
        // non-fatal telemetry refresh
      }

      resolve({
        thread_id: threadId,
        reply: reply || '(Codex returned no text message.)',
        structured_output,
        activity,
        warnings,
        usage,
        plus_quota_guard: postGuard ? summarizeGuardTelemetry(postGuard) : undefined,
        exit_code: code,
      });
    });

    if (typeof prompt === 'string' && prompt.length > 0) {
      child.stdin.write(prompt, 'utf8');
    }
    child.stdin.end();
  });
}

// ---------------------------------------------------------------------------
// MCP Tool Definitions
// ---------------------------------------------------------------------------

const TOOLS = [
  {
    name: 'codex_ask',
    description:
      'Start a real-time collaboration session with local OpenAI Codex using ONLY ChatGPT Plus subscription quota (Triple-Lock Zero-API-Billing Guard enforced). Supports JSON Schema structured outputs via output_schema.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'The message, question, or structured Task Contract to send to Codex.',
        },
        cwd: {
          type: 'string',
          description: 'Absolute working directory for Codex (defaults to current workspace).',
        },
        sandbox: {
          type: 'string',
          enum: ['read-only', 'workspace-write'],
          default: 'read-only',
          description:
            "Sandbox policy: 'read-only' (default for architecture/review/arbitration) or 'workspace-write' (disjoint collaborative coding).",
        },
        output_schema: {
          type: 'object',
          description:
            'Optional JSON Schema enforcing Codex final response shape (set additionalProperties: false and list all properties in required).',
        },
        model: {
          type: 'string',
          description: 'Optional Codex Plus model override (e.g. gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra, gpt-6.1-sol).',
        },
        session_id: {
          type: 'string',
          description: 'Optional existing session_id (UUID) to resume.',
        },
        slot: {
          type: 'string',
          description:
            "Optional persistent slot name (e.g. 'architect', 'co-builder', 'ui-expert'). Automatically reuses the warm Codex session for the same (cwd, slot, sandbox) up to max_turns; use fresh=true or slot='blind_review' for unanchored fresh sessions.",
        },
        fresh: {
          type: 'boolean',
          default: false,
          description:
            'Force a brand-new Codex session even if a warm session exists for this slot (use for new unrelated scenarios or Blind-First Reviews).',
        },
        max_turns: {
          type: 'number',
          default: 6,
          description:
            'Maximum turns per persistent slot before auto-rotating to a fresh session (default 6).',
        },
        title: {
          type: 'string',
          description: 'Short topic title for tracking this collaboration session.',
        },
        timeout_seconds: {
          type: 'number',
          default: 155,
          description: 'Maximum wait time in seconds (default 155, below MCP 180s host deadline).',
        },
        enable_subagents: {
          type: 'boolean',
          default: false,
          description: 'Set true only when explicitly allowing Codex to fan out internal sub-agents (disabled by default to conserve 5h ChatGPT Plus quota and stay under 180s MCP timeout).',
        },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'codex_reply',
    description:
      'Send a follow-up turn to an existing Codex Plus collaboration session_id (Triple-Lock Zero-API-Billing Guard enforced).',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: {
          type: 'string',
          description: 'The session_id (thread UUID) returned by codex_ask.',
        },
        prompt: {
          type: 'string',
          description: 'Follow-up message, counter-evidence, or targeted verification request.',
        },
        cwd: {
          type: 'string',
          description: "Optional working directory (defaults to the session's recorded cwd).",
        },
        output_schema: {
          type: 'object',
          description: "Optional JSON Schema enforcing Codex's final response shape.",
        },
        model: {
          type: 'string',
          description: 'Optional Codex Plus model override.',
        },
        timeout_seconds: {
          type: 'number',
          default: 155,
          description: 'Maximum wait time in seconds (default 155, below MCP 180s host deadline).',
        },
        enable_subagents: {
          type: 'boolean',
          default: false,
          description: 'Set true only when explicitly allowing Codex to fan out internal sub-agents (disabled by default to conserve 5h ChatGPT Plus quota and stay under 180s MCP timeout).',
        },
      },
      required: ['session_id', 'prompt'],
    },
  },
  {
    name: 'codex_review',
    description:
      'Ask local OpenAI Codex (ChatGPT Plus subscription quota ONLY) to perform an independent, blind-first code review on uncommitted changes, a branch diff, or a specific commit.',
    inputSchema: {
      type: 'object',
      properties: {
        cwd: {
          type: 'string',
          description: 'Absolute path to the git repository to review.',
        },
        uncommitted: {
          type: 'boolean',
          description:
            'Review staged, unstaged, and untracked changes (default true if base and commit are omitted).',
        },
        base: {
          type: 'string',
          description: "Review changes against this base branch (e.g., 'main').",
        },
        commit: {
          type: 'string',
          description: 'Review changes introduced by a specific commit SHA.',
        },
        prompt: {
          type: 'string',
          description: 'Optional custom review focus or acceptance criteria.',
        },
        model: {
          type: 'string',
          description: 'Optional Codex Plus model override.',
        },
        timeout_seconds: {
          type: 'number',
          default: 155,
          description: 'Maximum wait time in seconds (default 155, below MCP 180s host deadline).',
        },
        enable_subagents: {
          type: 'boolean',
          default: false,
          description: 'Set true only when explicitly allowing Codex to fan out internal sub-agents (disabled by default to conserve 5h ChatGPT Plus quota and stay under 180s MCP timeout).',
        },
      },
    },
  },
  {
    name: 'codex_status',
    description:
      'Check Codex CLI status, Triple-Lock ChatGPT Plus subscription guard verification, live 5h & 7d Plus quota usage, available Codex models, and Tri-Model Orchestra routing status.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'codex_set_model',
    description:
      'Switch the active default Codex Plus model (e.g. gpt-6.3-astra, gpt-6.2-sol, gpt-6.2-astra, gpt-6.1-terra, gpt-6.1-sol), reasoning effort (low/medium/high/xhigh/max/ultra/persistent), or Plus quota circuit-breaker thresholds.',
    inputSchema: {
      type: 'object',
      properties: {
        model: {
          type: 'string',
          description: 'Target Codex model slug from models_cache.json (e.g. "gpt-6.3-astra", "gpt-6.2-sol").',
        },
        reasoning_effort: {
          type: 'string',
          enum: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'],
          description: 'Optional default reasoning effort.',
        },
        max_used_5h_percent: {
          type: 'number',
          description: 'Optional 5-hour Plus quota circuit-breaker ceiling (10-100, default 98 to prevent paid credits spillover).',
        },
        max_used_7d_percent: {
          type: 'number',
          description: 'Optional 7-day Plus quota circuit-breaker ceiling (10-100, default 98).',
        },
        repair_config: {
          type: 'boolean',
          description: 'If true, also repair any duplicate section headers or rogue base_url in ~/.codex/config.toml.',
        },
      },
    },
  },
];

// ---------------------------------------------------------------------------
// Tool Handlers
// ---------------------------------------------------------------------------

async function handleToolCall(name, args = {}) {
  if (name === 'codex_status') {
    const codexBin = findCodexBinary();
    let version = null;
    let loginStatus = null;
    if (codexBin) {
      const cleanEnv = buildSanitizedCodexEnv(process.env);
      try {
        version = execFileSync(codexBin, ['--version'], {
          encoding: 'utf8',
          env: cleanEnv,
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
      } catch {
        version = 'unknown';
      }
      try {
        const lr = spawnSync(codexBin, [...PLUS_LOCK_CONFIG_ARGS, 'login', 'status'], {
          encoding: 'utf8',
          env: cleanEnv,
          timeout: 8000,
          windowsHide: true,
        });
        loginStatus = `${lr.stdout || ''}${lr.stderr || ''}`.trim() || null;
      } catch {
        loginStatus = null;
      }
    }
    const snap = await collectUsageSnapshot({ persist: true });
    const guard = evaluateCodexPlusGuard();
    const sessions = Object.values(loadSessions());

    return {
      codex_available: Boolean(codexBin),
      codex_binary: codexBin,
      codex_version: version,
      codex_login_status: loginStatus,
      server_version: SERVER_INFO.version,
      plus_quota_guard: summarizeGuardTelemetry(guard),
      guard_checks: guard.checks,
      available_models: readCodexModelsCatalog()
        .filter((m) => m.visibility === 'list')
        .map((m) => ({
          slug: m.slug,
          display_name: m.displayName,
          supported_reasoning_levels: m.supportedReasoningLevels,
          context_window: m.contextWindow,
        })),
      tri_orchestra_routing: snap.orchestra,
      sessions_count: sessions.length,
      recent_sessions: sessions.slice(0, 12),
    };
  }

  if (name === 'codex_set_model') {
    const actions = {};
    if (args.repair_config) {
      actions.repaired = repairCodexConfigToml();
    }
    if (args.model) {
      actions.model_updated = setCodexDefaultModel({
        slug: args.model,
        reasoningEffort: args.reasoning_effort,
      });
    }
    if (
      args.max_used_5h_percent !== undefined ||
      args.max_used_7d_percent !== undefined
    ) {
      actions.guard_settings = updatePlusLockSettings({
        maxUsedPercent5h: args.max_used_5h_percent,
        maxUsedPercent7d: args.max_used_7d_percent,
      });
    }
    const snap = await collectUsageSnapshot({ persist: true });
    const guard = evaluateCodexPlusGuard();
    return {
      ok: true,
      ...actions,
      plus_quota_guard: summarizeGuardTelemetry(guard),
      tri_orchestra_routing: snap.orchestra,
    };
  }

  if (name === 'codex_ask') {
    const {
      prompt,
      cwd,
      sandbox = 'read-only',
      output_schema,
      model,
      session_id,
      slot,
      fresh = false,
      max_turns = 6,
      title,
      timeout_seconds = 155,
      enable_subagents = false,
    } = args;

    if (!prompt || typeof prompt !== 'string') {
      throw new Error("Parameter 'prompt' is required and must be a string.");
    }

    const sessions = loadSessions();
    const resolvedCwd =
      cwd || (session_id ? sessions[session_id]?.cwd : null) || process.cwd();
    const activeDefaultModel = evaluateCodexPlusGuard().config.model;
    const effectiveModel = model || activeDefaultModel;
    const normSlot = normalizeSlotName(slot);

    let effectiveSessionId = session_id || null;
    let dispatchMode = 'SPAWNED';
    let reused = false;
    let retiredSessionId = null;

    if (effectiveSessionId) {
      dispatchMode = 'EXPLICIT_RESUME';
      reused = true;
    } else if (normSlot && !fresh && !/blind|independent-review/i.test(normSlot)) {
      const { reusable, expired } = findWarmSlotSession(
        sessions,
        resolvedCwd,
        normSlot,
        sandbox,
        Number(max_turns) || 6
      );
      if (reusable) {
        effectiveSessionId = reusable.session_id;
        dispatchMode = 'REUSED';
        reused = true;
      } else if (expired) {
        retiredSessionId = expired.session_id;
        sessions[expired.session_id].retired = true;
        saveSessions(sessions);
        dispatchMode = 'ROTATED';
      }
    } else if (fresh && normSlot) {
      const { reusable } = findWarmSlotSession(
        sessions,
        resolvedCwd,
        normSlot,
        sandbox,
        999
      );
      if (reusable) {
        retiredSessionId = reusable.session_id;
        sessions[reusable.session_id].retired = true;
        saveSessions(sessions);
      }
      dispatchMode = 'SPAWNED_FRESH';
    }

    const res = await withTempSchemaFile(output_schema, (schemaPath) => {
      let subArgs;
      // Note: NEVER pass --ephemeral so rollout-*.jsonl always records live Plus rate_limits!
      if (effectiveSessionId) {
        subArgs = ['exec', 'resume', '--json', '--skip-git-repo-check'];
        if (model) subArgs.push('-m', model);
        if (schemaPath) subArgs.push('--output-schema', schemaPath);
        subArgs.push(effectiveSessionId, '-');
      } else {
        subArgs = ['exec', '--json', '--skip-git-repo-check', '-s', sandbox];
        if (resolvedCwd) subArgs.push('-C', resolvedCwd);
        if (model) subArgs.push('-m', model);
        if (schemaPath) subArgs.push('--output-schema', schemaPath);
        subArgs.push('-');
      }

      return runCodex({
        subcommandArgs: subArgs,
        prompt,
        cwd: resolvedCwd,
        timeoutSeconds: timeout_seconds,
        expectJson: Boolean(schemaPath),
        enableSubagents: Boolean(enable_subagents),
      });
    });

    const finalSessionId = res.thread_id || effectiveSessionId || null;
    recordSession({
      sessionId: finalSessionId,
      slot: normSlot,
      title,
      cwd: resolvedCwd,
      sandbox,
      model: effectiveModel,
      usage: res.usage,
    });

    const updatedSessions = loadSessions();
    const savedRec = finalSessionId ? updatedSessions[finalSessionId] : null;

    return {
      session_id: finalSessionId,
      slot: normSlot,
      dispatch_mode: dispatchMode,
      reused,
      turn_count: savedRec?.turns || 1,
      ...(retiredSessionId ? { retired_session_id: retiredSessionId } : {}),
      title: title || savedRec?.title || 'Codex Plus Collaboration',
      model: effectiveModel,
      sandbox,
      cwd: resolvedCwd,
      reply: res.reply,
      ...(res.structured_output !== undefined
        ? { structured_output: res.structured_output }
        : {}),
      activity: res.activity,
      warnings: res.warnings,
      usage: res.usage,
      plus_quota_guard: res.plus_quota_guard,
    };
  }

  if (name === 'codex_reply') {
    const {
      session_id,
      prompt,
      cwd,
      output_schema,
      model,
      timeout_seconds = 155,
      enable_subagents = false,
    } = args;
    if (!session_id || typeof session_id !== 'string') {
      throw new Error("Parameter 'session_id' is required.");
    }
    if (!prompt || typeof prompt !== 'string') {
      throw new Error("Parameter 'prompt' is required.");
    }

    const sessions = loadSessions();
    const saved = sessions[session_id];
    const resolvedCwd = cwd || saved?.cwd || process.cwd();
    const effectiveModel = model || saved?.model || evaluateCodexPlusGuard().config.model;

    const res = await withTempSchemaFile(output_schema, (schemaPath) => {
      const subArgs = ['exec', 'resume', '--json', '--skip-git-repo-check'];
      if (model) subArgs.push('-m', model);
      if (schemaPath) subArgs.push('--output-schema', schemaPath);
      subArgs.push(session_id, '-');

      return runCodex({
        subcommandArgs: subArgs,
        prompt,
        cwd: resolvedCwd,
        timeoutSeconds: timeout_seconds,
        expectJson: Boolean(schemaPath),
        enableSubagents: Boolean(enable_subagents),
      });
    });

    const finalSessionId = res.thread_id || session_id;
    recordSession({
      sessionId: finalSessionId,
      slot: saved?.slot,
      title: saved?.title,
      cwd: resolvedCwd,
      sandbox: saved?.sandbox,
      model: effectiveModel,
      usage: res.usage,
    });

    return {
      session_id: finalSessionId,
      model: effectiveModel,
      cwd: resolvedCwd,
      reply: res.reply,
      ...(res.structured_output !== undefined
        ? { structured_output: res.structured_output }
        : {}),
      activity: res.activity,
      warnings: res.warnings,
      usage: res.usage,
      plus_quota_guard: res.plus_quota_guard,
    };
  }

  if (name === 'codex_review') {
    const {
      cwd,
      uncommitted,
      base,
      commit,
      prompt,
      model,
      timeout_seconds = 300,
    } = args;

    const resolvedCwd = cwd || process.cwd();
    const effectiveModel = model || evaluateCodexPlusGuard().config.model;
    const subArgs = ['exec', 'review', '--json', '--skip-git-repo-check'];
    if (base) {
      subArgs.push('--base', base);
    } else if (commit) {
      subArgs.push('--commit', commit);
    } else if (uncommitted !== false) {
      subArgs.push('--uncommitted');
    }
    if (model) subArgs.push('-m', model);
    if (prompt) subArgs.push('-');

    const res = await runCodex({
      subcommandArgs: subArgs,
      prompt: prompt || '',
      cwd: resolvedCwd,
      timeoutSeconds: timeout_seconds,
    });

    recordSession({
      sessionId: res.thread_id,
      title: 'Codex Plus Blind-First Review',
      cwd: resolvedCwd,
      sandbox: 'read-only',
      model: effectiveModel,
      usage: res.usage,
    });

    return {
      session_id: res.thread_id,
      model: effectiveModel,
      cwd: resolvedCwd,
      review: res.reply,
      activity: res.activity,
      warnings: res.warnings,
      usage: res.usage,
      plus_quota_guard: res.plus_quota_guard,
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

// ---------------------------------------------------------------------------
// JSON-RPC 2.0 Stdio Loop
// ---------------------------------------------------------------------------

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

async function handleRequest(req) {
  const { id, method, params } = req;

  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2024-11-05',
          capabilities: {
            tools: {},
          },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }

    if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      send({
        jsonrpc: '2.0',
        id,
        result: { tools: TOOLS },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const result = await handleToolCall(toolName, toolArgs);
        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(result, null, 2),
              },
            ],
            isError: false,
          },
        });
      } catch (toolErr) {
        send({
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: `Error: ${toolErr.message}`,
              },
            ],
            isError: true,
          },
        });
      }
      return;
    }

    send({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    });
  } catch (err) {
    send({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32603,
        message: err.message || 'Internal server error',
      },
    });
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch (err) {
    process.stderr.write(`[codex-collab] Invalid JSON input: ${err.message}\n`);
    return;
  }
  handleRequest(req);
});

rl.on('close', () => {
  process.exit(0);
});
