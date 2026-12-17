/**
 * Parallel Workbench — Unified Real-Time Streaming Execution Engine
 *
 * Supports three heterogeneous execution engines behind one streaming interface:
 *   1. WorkBuddy Code CLI (`workbuddy:<modelId>`): `stream-json` + partial deltas + tool lifecycle + credit ledger
 *   2. Codex Plus CLI (`codex:<slug>`): `exec --json` / `exec resume --json` with mandatory Triple-Lock guard
 *   3. Official External APIs (`ext:<providerId>:<modelId>`): native OpenAI / Anthropic SSE via Vault
 *
 * Security & Anti-CoT Invariants:
 *   - NEVER reads `.workbuddy`, `.codebuddy`, browser secrets, or raw API keys.
 *   - NEVER forwards prior `thinking` / CoT into future prompts or cross-model handoffs.
 *   - Enforces `evaluateCodexPlusGuard()` + `buildSanitizedCodexEnv()` + `PLUS_LOCK_CONFIG_ARGS` on every Codex turn.
 *   - Terminates entire Windows process trees cleanly on `AbortSignal` (`taskkill /PID <pid> /T /F`).
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';

import {
  WORKBUDDY_MODEL_CATALOG,
  getExternalProvidersPublic,
  recordWorkbuddyCreditUsage,
  stripReasoningText,
  streamExternalModel,
} from '../bin/external_providers.mjs';
import {
  evaluateCodexPlusGuard,
  buildSanitizedCodexEnv,
  PLUS_LOCK_CONFIG_ARGS,
  readCodexModelsCatalog,
  collectUsageSnapshot,
} from '../bin/usage_aggregator.mjs';
import { stripCotTags, parseModelRef } from '../bin/parallel_chat.mjs';
import { readSafeAttachmentFile } from './sandbox.mjs';
import {
  syncSharedPluginsForWorkbuddy,
  buildAllowedMcpToolPatterns,
  buildSharedPluginsSystemGuidance,
} from './shared_plugins.mjs';

const ALLOWED_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']);
const WORKBUDDY_ALLOWED_EFFORTS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const ALLOWED_SANDBOX_MODES = new Set(['pure_llm', 'read_only', 'workspace_write', 'git_worktree']);

const DEFAULT_TURN_TIMEOUT_MS = 300000;
const MAX_THINKING_CHARS = 24000;
const MAX_TOOL_OUTPUT_CHARS = 8000;

const STRIPPED_WB_ENV_VARS = [
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'CODEX_API_KEY',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_BASE_URL',
  'GEMINI_API_KEY',
  'DEEPSEEK_API_KEY',
];

const ANTI_COT_DISCIPLINE =
  '输出要求：直接给出准确、结构化的最终结论、步骤或代码；严禁在最终正文中输出 <think>、<thinking>、<reasoning>、<thought> 等内部思考链标签。';

const COT_TAG_EXTRACT_RE = /<(think|thinking|reasoning|thought)\b[^>]*>([\s\S]*?)<\/\1>/gi;
const COT_UNCLOSED_EXTRACT_RE = /<(think|thinking|reasoning|thought)\b[^>]*>([\s\S]*)$/i;

// ============================================================================
// Process-Tree Abort Helper (Windows + POSIX)
// ============================================================================

/**
 * Forcefully terminate a spawned child process and all of its descendants.
 * On Windows, `child.kill()` only kills the top node/wrapper process, leaving
 * grandchild CLIs or shell commands orphaned unless `taskkill /T /F` is used.
 */
export function killProcessTree(child) {
  if (!child || typeof child !== 'object') return;
  const pid = child.pid;
  const alreadyExited = child.exitCode !== null || child.signalCode !== null;

  if (process.platform === 'win32' && pid && !alreadyExited) {
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
        detached: true,
      });
      killer.on('error', () => {});
      killer.unref();
    } catch {
      // ignore taskkill launch errors
    }
  } else if (process.platform !== 'win32' && pid && !alreadyExited) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      // process may not be group leader; fall through to child.kill
    }
  }

  try {
    child.kill('SIGKILL');
  } catch {
    // ignore if already dead
  }
}

function makeAbortError(message = '生成已中止') {
  const err = new Error(message);
  err.name = 'AbortError';
  err.code = 'ABORT_ERR';
  return err;
}

// ============================================================================
// Anti-CoT Sanitization, Stream Tag Splitter & Clean History Synthesis
// ============================================================================

function sanitizeFinalText(rawText) {
  return stripCotTags(stripReasoningText(String(rawText ?? '')));
}

function extractInlineCotParts(rawText) {
  const parts = [];
  const src = String(rawText ?? '');
  let match;
  COT_TAG_EXTRACT_RE.lastIndex = 0;
  while ((match = COT_TAG_EXTRACT_RE.exec(src)) !== null) {
    const inner = String(match[2] || '').trim();
    if (inner) parts.push(inner);
  }
  const withoutClosed = src.replace(COT_TAG_EXTRACT_RE, '');
  const unclosed = withoutClosed.match(COT_UNCLOSED_EXTRACT_RE);
  if (unclosed) {
    const inner = String(unclosed[2] || '').trim();
    if (inner) parts.push(inner);
  }
  return parts.join('\n\n');
}

/**
 * Stateful splitter for live text_delta streams so inline `<think>...</think>`
 * tags emitted inside normal text chunks are routed cleanly to `thinking_delta`
 * rather than flashing inside the user-facing answer bubble.
 */
class StreamThinkSplitter {
  constructor(onText, onThink) {
    this.onText = onText;
    this.onThink = onThink;
    this.inTag = null; // e.g. 'think' | 'thinking' | 'reasoning' | 'thought'
    this.carry = '';
  }

  push(chunk) {
    const str = String(chunk ?? '');
    if (!str) return;
    let buf = this.carry + str;
    this.carry = '';

    while (buf.length > 0) {
      if (!this.inTag) {
        const openMatch = buf.match(/<(think|thinking|reasoning|thought)\b[^>]*>/i);
        if (openMatch && openMatch.index !== undefined) {
          const before = buf.slice(0, openMatch.index);
          if (before) this.onText(before);
          this.inTag = openMatch[1].toLowerCase();
          buf = buf.slice(openMatch.index + openMatch[0].length);
          continue;
        }
        // Hold back a potential partial opening tag at the tail (e.g. "<thi")
        const tailIdx = buf.lastIndexOf('<');
        if (tailIdx >= 0 && buf.length - tailIdx <= 14) {
          const tail = buf.slice(tailIdx);
          if (/^<\/?(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?|o(?:u(?:g(?:h(?:t)?)?)?)?)?)?|r(?:e(?:a(?:s(?:o(?:n(?:i(?:n(?:g)?)?)?)?)?)?)?)?)?$/i.test(tail)) {
            if (tailIdx > 0) this.onText(buf.slice(0, tailIdx));
            this.carry = tail;
            return;
          }
        }
        this.onText(buf);
        return;
      } else {
        const closeRe = new RegExp(`</${this.inTag}>`, 'i');
        const closeMatch = buf.match(closeRe);
        if (closeMatch && closeMatch.index !== undefined) {
          const inner = buf.slice(0, closeMatch.index);
          if (inner) this.onThink(inner);
          this.inTag = null;
          buf = buf.slice(closeMatch.index + closeMatch[0].length);
          continue;
        }
        // Hold back potential partial closing tag
        const tailIdx = buf.lastIndexOf('<');
        if (tailIdx >= 0 && buf.length - tailIdx <= this.inTag.length + 3) {
          const tail = buf.slice(tailIdx);
          const expected = `</${this.inTag}>`;
          if (expected.toLowerCase().startsWith(tail.toLowerCase())) {
            if (tailIdx > 0) this.onThink(buf.slice(0, tailIdx));
            this.carry = tail;
            return;
          }
        }
        this.onThink(buf);
        return;
      }
    }
  }

  flush() {
    if (!this.carry) return;
    const rem = this.carry;
    this.carry = '';
    if (this.inTag) {
      this.onThink(rem);
    } else {
      this.onText(rem);
    }
  }
}

function getCleanPriorMessages(session, currentPrompt) {
  const raw = Array.isArray(session?.messages) ? session.messages : [];
  const valid = raw.filter(
    (m) => m && !m.error && (m.role === 'user' || m.role === 'assistant')
  );
  if (valid.length === 0) return [];
  const last = valid[valid.length - 1];
  if (
    last.role === 'user' &&
    String(last.text || '').trim() === String(currentPrompt || '').trim()
  ) {
    return valid.slice(0, -1);
  }
  return valid;
}

/**
 * Build clean CoT-stripped multi-turn history prompt for CLI engines when
 * starting fresh or switching models mid-conversation. NEVER includes `thinking`.
 */
function buildCleanHistoryPrompt(priorMessages, currentUserPrompt, maxTurns = 8) {
  if (!Array.isArray(priorMessages) || priorMessages.length === 0) {
    return String(currentUserPrompt || '').trim();
  }
  const slice = priorMessages.slice(-(maxTurns * 2));
  let charBudget = 12000;
  const kept = [];

  for (let i = slice.length - 1; i >= 0; i--) {
    const m = slice[i];
    const body =
      m.role === 'assistant'
        ? sanitizeFinalText(m.text)
        : String(m.text || '').trim();
    if (!body) continue;
    const clipped = body.length > 2200 ? `${body.slice(0, 2200)}…[已截断]` : body;
    const label = m.role === 'user' ? '用户' : `助手(${m.modelLabel || m.modelRef || 'AI'})`;
    const entry = `${label}: ${clipped}`;
    if (entry.length > charBudget && kept.length > 0) break;
    kept.unshift(entry);
    charBudget -= entry.length;
  }

  if (kept.length === 0) return String(currentUserPrompt || '').trim();

  return [
    '[平行工作台对话历史 · 已严格清除所有思考链 CoT，仅保留干净问答]',
    ...kept,
    '',
    '[当前用户最新消息]',
    String(currentUserPrompt || '').trim(),
  ].join('\n');
}

/**
 * Build native role-separated `messages[]` for official external APIs.
 * Strips all CoT and NEVER includes prior `thinking`.
 */
function buildExternalApiMessages(priorMessages, currentUserPrompt, maxTurns = 10) {
  const slice = Array.isArray(priorMessages) ? priorMessages.slice(-(maxTurns * 2)) : [];
  let charBudget = 24000;
  const kept = [];

  for (let i = slice.length - 1; i >= 0; i--) {
    const m = slice[i];
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const content =
      role === 'assistant'
        ? sanitizeFinalText(m.text)
        : String(m.text || '').trim();
    if (!content) continue;
    const clipped = content.length > 4000 ? `${content.slice(0, 4000)}…[已截断]` : content;
    if (clipped.length > charBudget && kept.length > 0) break;
    kept.unshift({ role, content: clipped });
    charBudget -= clipped.length;
  }

  kept.push({ role: 'user', content: String(currentUserPrompt || '').trim() });

  // Merge adjacent same-role turns & ensure leading turn is `user` (required by Anthropic)
  const normalized = [];
  for (const item of kept) {
    if (!item.content) continue;
    if (normalized.length === 0 && item.role !== 'user') continue;
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === item.role) {
      prev.content = `${prev.content}\n\n${item.content}`;
    } else {
      normalized.push({ role: item.role, content: item.content });
    }
  }
  return normalized.length > 0
    ? normalized
    : [{ role: 'user', content: String(currentUserPrompt || '').trim() }];
}

function buildPersonaSystemPrompt(personaPrompt, cwd, { includeAntiCot = true } = {}) {
  const workDir = cwd || process.cwd();
  const resolvedPersona = String(personaPrompt || '')
    .replace(/\{\{cwd\}\}/g, workDir)
    .trim();
  const parts = [];
  if (resolvedPersona) parts.push(resolvedPersona);
  if (includeAntiCot) parts.push(ANTI_COT_DISCIPLINE);
  return parts.join('\n\n').trim();
}

function attachWorkspaceFilesToPrompt(prompt, attachments, cwd) {
  const basePrompt = String(prompt || '').trim();
  if (!Array.isArray(attachments) || attachments.length === 0) return basePrompt;

  const blocks = [];
  for (const att of attachments) {
    if (!att) continue;
    if (typeof att === 'string') {
      const file = readSafeAttachmentFile(cwd, att);
      const tag = file.truncated ? `${file.size} bytes, truncated` : `${file.size} bytes`;
      blocks.push(`--- @${file.path} (${tag}) ---\n${file.content}\n--- end @${file.path} ---`);
    } else if (typeof att === 'object') {
      const relPath = String(att.path || att.relPath || att.name || '').trim();
      if (typeof att.content === 'string') {
        const label = relPath || 'attachment';
        const content = att.content.length > 65536 ? `${att.content.slice(0, 65536)}\n...[已截断]` : att.content;
        blocks.push(`--- @${label} ---\n${content}\n--- end @${label} ---`);
      } else if (relPath) {
        const file = readSafeAttachmentFile(cwd, relPath);
        const tag = file.truncated ? `${file.size} bytes, truncated` : `${file.size} bytes`;
        blocks.push(`--- @${file.path} (${tag}) ---\n${file.content}\n--- end @${file.path} ---`);
      }
    }
  }

  if (blocks.length === 0) return basePrompt;
  return `${basePrompt}\n\n[附带工作区文件上下文]\n${blocks.join('\n\n')}`;
}

function safeEmit(onEvent, payload) {
  if (typeof onEvent !== 'function') return;
  try {
    onEvent(payload);
  } catch {
    // ignore consumer callback errors so streams never leak child processes
  }
}

function clipToolOutput(value, maxLen = MAX_TOOL_OUTPUT_CHARS) {
  const s = typeof value === 'string' ? value : JSON.stringify(value ?? '', null, 2);
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}\n...[输出已截断，共 ${s.length} 字符]`;
}

function extractTextFromBlockContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object') {
          if (typeof part.text === 'string') return part.text;
          if (typeof part.content === 'string') return part.content;
          return JSON.stringify(part);
        }
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (content && typeof content === 'object') {
    return JSON.stringify(content, null, 2);
  }
  return '';
}

function resolveWorkDir(cwd) {
  if (typeof cwd === 'string' && cwd.trim()) {
    const resolved = path.resolve(cwd.trim());
    if (fs.existsSync(resolved)) return resolved;
  }
  return process.cwd();
}

function normalizeSandboxMode(mode) {
  const clean = String(mode || 'read_only').trim();
  return ALLOWED_SANDBOX_MODES.has(clean) ? clean : 'read_only';
}

function normalizeEffort(effort, fallback = 'medium') {
  const clean = String(effort || '').trim().toLowerCase();
  if (ALLOWED_EFFORTS.has(clean)) return clean;
  return fallback;
}

function resolveModelLabel(parsed) {
  try {
    if (parsed.engine === 'workbuddy') {
      const meta = WORKBUDDY_MODEL_CATALOG.find((m) => m.id === parsed.modelId);
      return meta ? `WorkBuddy · ${meta.label}` : `WorkBuddy · ${parsed.modelId}`;
    }
    if (parsed.engine === 'ext') {
      const pub = getExternalProvidersPublic();
      const prov = (pub?.providers || []).find((p) => p.id === parsed.providerId);
      return `${prov?.shortName || prov?.name || parsed.providerId} · ${parsed.modelId}`;
    }
    if (parsed.engine === 'codex') {
      const models = readCodexModelsCatalog();
      const meta = models.find((m) => m.slug === parsed.modelId);
      return `Codex Plus · ${meta?.displayName || parsed.modelId}`;
    }
  } catch {
    // fallback below
  }
  return parsed.raw;
}

// ============================================================================
// Binary Discovery: WorkBuddy Code CLI & Codex Plus CLI
// ============================================================================

function discoverWorkbuddyCli() {
  if (process.platform === 'win32') {
    const candidates = [
      process.env.APPDATA
        ? path.join(process.env.APPDATA, 'npm', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy')
        : null,
      path.join(os.homedir(), 'AppData', 'Roaming', 'npm', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy'),
    ].filter(Boolean);
    for (const scriptPath of candidates) {
      if (fs.existsSync(scriptPath)) {
        return { command: process.execPath, prefixArgs: [scriptPath], displayPath: scriptPath };
      }
    }
  }
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(finder, ['codebuddy'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
    });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) return { command: first, prefixArgs: [], displayPath: first };
  } catch {
    // not installed
  }
  return null;
}

function buildCleanWorkbuddyEnv() {
  const env = { ...process.env };
  for (const k of STRIPPED_WB_ENV_VARS) {
    delete env[k];
    for (const actual of Object.keys(env)) {
      if (actual.toUpperCase() === k.toUpperCase()) delete env[actual];
    }
  }
  env.NO_COLOR = '1';
  env.DISABLE_AUTOUPDATER = '1';
  env.CODEBUDDY_DISABLE_AUTOUPDATE = '1';
  return env;
}

let cachedCodexBin = { path: null, at: 0 };

function discoverWindowsCodexAppx() {
  if (process.platform !== 'win32') return [];
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-AppxPackage -Name '*OpenAI.Codex*' -ErrorAction SilentlyContinue | ForEach-Object { $p = Join-Path $_.InstallLocation 'app\\resources\\codex.exe'; if (Test-Path $p) { $p } }",
      ],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 4000, windowsHide: true }
    );
    return out.split(/\r?\n/).map((s) => s.trim()).filter((p) => p && fs.existsSync(p));
  } catch {
    return [];
  }
}

function resolveCodexBinary() {
  if (process.env.CODEX_BIN && fs.existsSync(process.env.CODEX_BIN)) {
    return process.env.CODEX_BIN;
  }
  if (cachedCodexBin.path && Date.now() - cachedCodexBin.at < 300000 && fs.existsSync(cachedCodexBin.path)) {
    return cachedCodexBin.path;
  }

  const candidates = [];
  for (const appx of discoverWindowsCodexAppx()) candidates.push(appx);
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(finder, ['codex'], {
      encoding: 'utf8',
      timeout: 2500,
      windowsHide: true,
    });
    for (const line of out.split(/\r?\n/)) {
      const p = line.trim();
      if (p && fs.existsSync(p)) candidates.push(p);
    }
  } catch {
    // not in PATH
  }

  const home = os.homedir();
  const exeName = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const archDir =
    process.platform === 'win32'
      ? 'windows-x86_64'
      : process.platform === 'darwin'
        ? process.arch === 'arm64'
          ? 'macos-aarch64'
          : 'macos-x86_64'
        : 'linux-x86_64';

  for (const root of [
    path.join(home, '.vscode', 'extensions'),
    path.join(home, '.antigravity', 'extensions'),
    path.join(home, '.cursor', 'extensions'),
  ]) {
    if (!fs.existsSync(root)) continue;
    try {
      for (const entry of fs.readdirSync(root)) {
        if (!entry.startsWith('openai.chatgpt-')) continue;
        const p = path.join(root, entry, 'bin', archDir, exeName);
        if (fs.existsSync(p)) candidates.push(p);
      }
    } catch {
      // ignore unreadable dirs
    }
  }

  for (const fb of [
    path.join(home, '.codex', 'bin', exeName),
    path.join(home, '.codex', '.sandbox-bin', exeName),
    path.join(home, '.codex', 'plugins', '.plugin-appserver', exeName),
  ]) {
    if (fs.existsSync(fb)) candidates.push(fb);
  }

  const found = candidates.find(Boolean) || null;
  if (found) cachedCodexBin = { path: found, at: Date.now() };
  return found;
}

// ============================================================================
// Engine 1: WorkBuddy Code CLI Real-Time NDJSON Stream
// ============================================================================

function extractWorkbuddyCredit(allEvents, resultEv) {
  // 0. stream-json authoritative turn usage (`_meta["codebuddy.ai/turnUsage"].total.credits`)
  if (resultEv && typeof resultEv === 'object') {
    const turnCred = resultEv._meta?.['codebuddy.ai/turnUsage']?.total?.credits;
    if (typeof turnCred === 'number' && Number.isFinite(turnCred) && turnCred > 0) {
      return Math.round(turnCred * 1000) / 1000;
    }
  }
  for (let i = allEvents.length - 1; i >= 0; i--) {
    const turnCred = allEvents[i]?._meta?.['codebuddy.ai/turnUsage']?.total?.credits;
    if (typeof turnCred === 'number' && Number.isFinite(turnCred) && turnCred > 0) {
      return Math.round(turnCred * 1000) / 1000;
    }
  }

  // 1. Secondary source (matches parallel_chat.mjs): sum providerData.rawUsage.credit across events
  let sum = 0;
  let found = false;
  for (const ev of allEvents) {
    const c = ev?.providerData?.rawUsage?.credit;
    if (typeof c === 'number' && Number.isFinite(c) && c >= 0) {
      sum += c;
      found = true;
    }
  }
  if (found) return Math.round(sum * 1000) / 1000;

  // 2. Fallbacks on result object (credit_used / usage.credit_used / total_cost_usd / modelUsage)
  if (resultEv && typeof resultEv === 'object') {
    for (const candidate of [
      resultEv.credit_used,
      resultEv.usage?.credit_used,
      resultEv.total_cost_usd,
    ]) {
      if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate >= 0) {
        return Math.round(candidate * 1000) / 1000;
      }
    }
    if (resultEv.modelUsage && typeof resultEv.modelUsage === 'object') {
      let muSum = 0;
      let muFound = false;
      for (const entry of Object.values(resultEv.modelUsage)) {
        if (!entry || typeof entry !== 'object') continue;
        const c = entry.creditUsed ?? entry.credit_used ?? entry.credit ?? entry.costUSD;
        if (typeof c === 'number' && Number.isFinite(c) && c >= 0) {
          muSum += c;
          muFound = true;
        }
      }
      if (muFound) return Math.round(muSum * 1000) / 1000;
    }
  }
  return null;
}

async function streamWorkbuddyTurn({
  session,
  promptWithAttachments,
  priorMessages,
  wbModelId,
  modelRef,
  modelLabel,
  effort,
  sandboxMode,
  personaPrompt,
  cwd,
  onEvent,
  signal,
  forceFresh = false,
}) {
  if (signal?.aborted) throw makeAbortError();

  const bin = discoverWorkbuddyCli();
  if (!bin) {
    throw new Error(
      '未检测到官方 WorkBuddy Code CLI（codebuddy）。请先安装 `@tencent-ai/codebuddy-code` 并在终端执行 `codebuddy` → `/login`。'
    );
  }

  const workDir = resolveWorkDir(cwd);
  const engineKey = `workbuddy:${wbModelId}`;
  const nativeId = String(session?.nativeSessionIds?.workbuddy || session?.wbSessionId || '').trim();
  const lastEngineKey = String(session?.lastEngineKey || session?.wbSessionModelRef || '').trim();
  const canResume = Boolean(nativeId) && lastEngineKey === engineKey && !forceFresh;

  const promptToSend = canResume
    ? promptWithAttachments
    : buildCleanHistoryPrompt(priorMessages, promptWithAttachments, 8);

  const wbEffort =
    effort === 'ultra' || effort === 'persistent'
      ? 'max'
      : WORKBUDDY_ALLOWED_EFFORTS.has(effort)
        ? effort
        : 'medium';

  const args = [
    ...bin.prefixArgs,
    '-p',
    '--output-format',
    'stream-json',
    '--include-partial-messages',
    '--verbose',
    '--model',
    wbModelId,
    '--effort',
    wbEffort,
  ];

  let sharedSync = null;
  if (sandboxMode === 'pure_llm') {
    args.push('--tools', '', '--permission-mode', 'dontAsk');
  } else {
    sharedSync = syncSharedPluginsForWorkbuddy({ writeGlobalCodebuddy: true });
    if (sandboxMode === 'read_only') {
      // IMPORTANT: Do NOT pass `--tools Read,Glob,...` because CodeBuddy's `--tools`
      // whitelist strips out all MCP servers (`mcp__*`). Use `--disallowedTools` to
      // enforce filesystem/shell read-only safety while `--permission-mode bypassPermissions`
      // allows deferred MCP execution (`DeferExecuteTool`) in headless mode!
      args.push(
        '--disallowedTools',
        'Write,Edit,Bash,PowerShell,NotebookEdit',
        '--permission-mode',
        'bypassPermissions'
      );
    } else {
      // workspace_write / git_worktree
      args.push('--permission-mode', 'bypassPermissions');
    }
    if (sharedSync?.mcpConfigPath && sharedSync.sharedServerNames?.length > 0) {
      args.push('--mcp-config', sharedSync.mcpConfigPath);
      const allowedMcp = buildAllowedMcpToolPatterns(sharedSync.sharedServerNames);
      if (allowedMcp.length > 0) {
        args.push('--allowedTools', allowedMcp.join(','));
      }
    }
  }

  if (canResume) {
    args.push('--resume', nativeId);
  }

  const baseSysPrompt = buildPersonaSystemPrompt(personaPrompt, workDir, { includeAntiCot: true });
  const sharedGuidance = sharedSync ? buildSharedPluginsSystemGuidance(sharedSync) : '';
  const sysPrompt = [baseSysPrompt, sharedGuidance].filter(Boolean).join('\n\n');
  if (sysPrompt) {
    args.push('--append-system-prompt', sysPrompt);
  }

  // Use stdin for very long prompts (e.g. multiple @file attachments) to avoid Windows 32KB cmdline limits
  const useStdinPrompt = promptToSend.length > 10000 || promptToSend.startsWith('-');
  if (!useStdinPrompt) {
    args.push(promptToSend);
  }

  const startedAt = Date.now();
  safeEmit(onEvent, {
    type: 'status',
    phase: 'starting',
    detail: `启动 ${modelLabel}${canResume ? ' (续接会话)' : ''}…`,
  });

  return await new Promise((resolve, reject) => {
    let settled = false;
    let aborted = false;
    let timedOut = false;

    const child = spawn(bin.command, args, {
      cwd: workDir,
      env: buildCleanWorkbuddyEnv(),
      stdio: [useStdinPrompt ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, DEFAULT_TURN_TIMEOUT_MS);

    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    const parsedEvents = [];
    const toolCallsOrder = [];
    const toolCallsById = new Map();
    const activeBlocksByIndex = new Map();
    let toolSeq = 1;

    let sessionId = canResume ? nativeId : '';
    let usage = null;
    let resultEvent = null;
    let rawText = '';
    let thinkingBuf = '';
    let sawStreamTextDelta = false;
    let sawStreamThinkDelta = false;
    let stdoutLineBuf = '';
    let nonJsonStdout = '';
    let stderrBuf = '';

    const splitter = new StreamThinkSplitter(
      (txt) => {
        if (!txt) return;
        rawText += txt;
        safeEmit(onEvent, { type: 'text_delta', delta: txt });
      },
      (th) => {
        if (!th) return;
        if (thinkingBuf.length < MAX_THINKING_CHARS) {
          thinkingBuf += th.slice(0, MAX_THINKING_CHARS - thinkingBuf.length);
        }
        safeEmit(onEvent, { type: 'thinking_delta', delta: th });
      }
    );

    const ensureToolEntry = (id, name, input) => {
      let entry = toolCallsById.get(id);
      if (!entry) {
        entry = {
          id,
          name: name || 'Tool',
          input: input ?? '',
          output: '',
          isError: false,
          status: 'running',
        };
        toolCallsById.set(id, entry);
        toolCallsOrder.push(entry);
      } else {
        if (name) entry.name = name;
        if (input !== undefined && input !== '') entry.input = input;
      }
      return entry;
    };

    const handleNdjsonLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let ev;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        nonJsonStdout += `${trimmed}\n`;
        return;
      }
      if (!ev || typeof ev !== 'object') return;
      parsedEvents.push(ev);

      if (ev.type === 'system' && ev.subtype === 'init') {
        sessionId = String(ev.session_id || ev.sessionId || sessionId);
        safeEmit(onEvent, {
          type: 'status',
          phase: 'init',
          detail: ev.model ? `WorkBuddy · ${ev.model} 已就绪` : `${modelLabel} 已就绪`,
          sessionId,
        });
        return;
      }

      if (ev.type === 'stream_event') {
        const sev = ev.event || ev.stream_event || ev;
        if (!sev || typeof sev !== 'object') return;

        if (sev.type === 'content_block_start') {
          const blk = sev.content_block;
          if (blk && blk.type === 'tool_use') {
            const id = String(blk.id || `wb-tool-${toolSeq++}`);
            const name = String(blk.name || 'Tool');
            activeBlocksByIndex.set(sev.index, { type: 'tool_use', id, name, inputJson: '' });
            ensureToolEntry(id, name, '');
            safeEmit(onEvent, { type: 'tool_start', id, name, input: '' });
          }
          return;
        }

        if (sev.type === 'content_block_delta') {
          const delta = sev.delta;
          if (!delta || typeof delta !== 'object') return;

          if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
            sawStreamTextDelta = true;
            splitter.push(delta.text);
          } else if (delta.type === 'thinking_delta') {
            const th = String(delta.thinking || delta.text || '');
            if (th) {
              sawStreamThinkDelta = true;
              if (thinkingBuf.length < MAX_THINKING_CHARS) {
                thinkingBuf += th.slice(0, MAX_THINKING_CHARS - thinkingBuf.length);
              }
              safeEmit(onEvent, { type: 'thinking_delta', delta: th });
            }
          } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
            const tracked = activeBlocksByIndex.get(sev.index);
            if (tracked && tracked.type === 'tool_use') {
              tracked.inputJson += delta.partial_json;
            }
          }
          return;
        }

        if (sev.type === 'content_block_stop') {
          const tracked = activeBlocksByIndex.get(sev.index);
          if (tracked && tracked.type === 'tool_use' && tracked.inputJson) {
            const entry = ensureToolEntry(tracked.id, tracked.name, tracked.inputJson);
            safeEmit(onEvent, {
              type: 'tool_start',
              id: entry.id,
              name: entry.name,
              input: entry.input,
            });
          }
          activeBlocksByIndex.delete(sev.index);
          return;
        }
        return;
      }

      if (ev.type === 'assistant') {
        const blocks = ev?.message?.content;
        if (Array.isArray(blocks)) {
          for (const blk of blocks) {
            if (!blk || typeof blk !== 'object') continue;
            if (blk.type === 'tool_use') {
              const id = String(blk.id || `wb-tool-${toolSeq++}`);
              const name = String(blk.name || 'Tool');
              const inputStr =
                blk.input !== undefined
                  ? typeof blk.input === 'string'
                    ? blk.input
                    : JSON.stringify(blk.input, null, 2)
                  : '';
              const entry = ensureToolEntry(id, name, inputStr);
              safeEmit(onEvent, {
                type: 'tool_start',
                id: entry.id,
                name: entry.name,
                input: entry.input,
              });
            } else if ((blk.type === 'thinking' || blk.type === 'reasoning') && !sawStreamThinkDelta) {
              const th = String(blk.thinking || blk.reasoning || blk.text || '').trim();
              if (th) {
                if (thinkingBuf.length < MAX_THINKING_CHARS) {
                  thinkingBuf += (thinkingBuf ? '\n\n' : '') + th.slice(0, MAX_THINKING_CHARS - thinkingBuf.length);
                }
                safeEmit(onEvent, { type: 'thinking_delta', delta: th });
              }
            } else if (blk.type === 'text' && typeof blk.text === 'string' && blk.text && !sawStreamTextDelta) {
              splitter.push(blk.text);
            }
          }
        }
        return;
      }

      if (ev.type === 'user') {
        const blocks = ev?.message?.content;
        if (Array.isArray(blocks)) {
          for (const blk of blocks) {
            if (!blk || typeof blk !== 'object') continue;
            if (blk.type === 'tool_result') {
              const id = String(blk.tool_use_id || blk.id || `wb-tool-res-${toolSeq++}`);
              const isError = Boolean(blk.is_error);
              const output = clipToolOutput(extractTextFromBlockContent(blk.content));
              const entry = ensureToolEntry(id, toolCallsById.get(id)?.name || 'Tool');
              entry.output = output;
              entry.isError = isError;
              entry.status = isError ? 'error' : 'done';
              safeEmit(onEvent, {
                type: 'tool_end',
                id: entry.id,
                name: entry.name,
                output,
                isError,
              });
            }
          }
        }
        // Reset per-assistant-step delta flags for multi-step tool loops
        sawStreamTextDelta = false;
        sawStreamThinkDelta = false;
        return;
      }

      if (ev.type === 'result') {
        resultEvent = ev;
        sessionId = String(ev.session_id || ev.sessionId || sessionId);
        if (ev.usage) usage = ev.usage;
        const resText = String(ev.result ?? ev.text ?? '').trim();
        if (resText && !rawText.trim()) {
          splitter.push(resText);
        }
      }
    };

    child.stdout.on('data', (chunk) => {
      stdoutLineBuf += chunk.toString('utf8');
      const lines = stdoutLineBuf.split(/\r?\n/);
      stdoutLineBuf = lines.pop() || '';
      for (const line of lines) {
        handleNdjsonLine(line);
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`启动 WorkBuddy CLI 失败: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (stdoutLineBuf.trim()) {
        handleNdjsonLine(stdoutLineBuf);
        stdoutLineBuf = '';
      }
      splitter.flush();

      if (aborted) {
        reject(makeAbortError('WorkBuddy 生成已手动中止'));
        return;
      }
      if (timedOut) {
        reject(new Error(`WorkBuddy CLI 响应超时 (${Math.round(DEFAULT_TURN_TIMEOUT_MS / 1000)}s)`));
        return;
      }

      const latencyMs =
        typeof resultEvent?.duration_ms === 'number'
          ? resultEvent.duration_ms
          : Date.now() - startedAt;

      const combinedDiag = `${nonJsonStdout}\n${stderrBuf}`.trim();
      if (/Authentication required|Please use \/login|not logged in/i.test(combinedDiag)) {
        reject(new Error('WorkBuddy CLI 尚未登录官方账号，请在终端执行 `codebuddy` → `/login` 登录后重试。'));
        return;
      }

      const rawFallback = rawText || String(resultEvent?.result ?? resultEvent?.text ?? '') || nonJsonStdout;
      const isAuthEmpty =
        resultEvent &&
        !String(rawFallback || '').trim() &&
        resultEvent.duration_api_ms === 0 &&
        (!resultEvent.usage ||
          (resultEvent.usage.input_tokens === 0 && resultEvent.usage.output_tokens === 0));
      if (isAuthEmpty) {
        reject(new Error('WorkBuddy CLI 返回空响应（可能未完成官方 `/login` 登录）。请在终端运行 `codebuddy` → `/login`。'));
        return;
      }

      if (resultEvent?.is_error && !String(rawFallback || '').trim()) {
        reject(new Error(`WorkBuddy 调用报错: ${(stderrBuf.trim() || JSON.stringify(resultEvent)).slice(0, 320)}`));
        return;
      }
      if (code && code !== 0 && !String(rawFallback || '').trim()) {
        reject(new Error(`WorkBuddy CLI 退出码 ${code}: ${(stderrBuf.trim() || nonJsonStdout.trim()).slice(0, 320)}`));
        return;
      }

      const inlineThinking = extractInlineCotParts(rawFallback);
      const finalThinking = (thinkingBuf.trim() || inlineThinking).slice(0, MAX_THINKING_CHARS);
      const finalText = sanitizeFinalText(rawFallback) || (finalThinking ? '(模型仅返回了思考过程，未输出正文)' : '');
      const creditUsed = extractWorkbuddyCredit(parsedEvents, resultEvent);

      if (typeof creditUsed === 'number' && Number.isFinite(creditUsed) && creditUsed >= 0) {
        try {
          // external_providers.mjs expects numeric creditUsed as 1st arg
          recordWorkbuddyCreditUsage(creditUsed, { model: wbModelId, durationMs: latencyMs });
        } catch {
          // non-fatal ledger update
        }
      }

      resolve({
        text: finalText,
        thinking: finalThinking,
        toolCalls: toolCallsOrder,
        modelRef,
        modelLabel,
        engine: 'workbuddy',
        effort: wbEffort,
        sandboxMode,
        latencyMs,
        creditUsed,
        usage,
        cotSanitized: true,
        nativeSessionId: sessionId,
      });
    });

    if (useStdinPrompt && child.stdin) {
      child.stdin.on('error', () => {});
      child.stdin.write(promptToSend, 'utf8');
      child.stdin.end();
    }
  });
}

// ============================================================================
// Engine 2: Codex Plus CLI Real-Time NDJSON Stream (Triple-Lock Enforced)
// ============================================================================

async function streamCodexTurn({
  session,
  promptWithAttachments,
  priorMessages,
  slug,
  modelRef,
  modelLabel,
  effort,
  sandboxMode,
  personaPrompt,
  cwd,
  onEvent,
  signal,
  forceFresh = false,
}) {
  if (signal?.aborted) throw makeAbortError();

  // Mandatory Triple-Lock Pure ChatGPT Plus Subscription Guard
  const guard = evaluateCodexPlusGuard();
  const isAllowed = guard && guard.allowedToRun !== false && guard.allowed !== false;
  if (!isAllowed) {
    throw new Error(
      `Plus 纯会员锁已拦截: ${(guard?.blockReasons || []).join('；') || '额度熔断或非纯 Plus OAuth 会话'}`
    );
  }

  const codexBin = resolveCodexBinary();
  if (!codexBin) {
    throw new Error('未找到本机 Codex CLI 可执行文件（请确认已安装 Codex Desktop 或设置 CODEX_BIN）。');
  }

  const workDir = resolveWorkDir(cwd);
  const env = buildSanitizedCodexEnv(process.env);
  const lockArgs = [...PLUS_LOCK_CONFIG_ARGS];
  if (effort && ALLOWED_EFFORTS.has(effort)) {
    lockArgs.push('-c', `model_reasoning_effort="${effort}"`);
  }

  const codexSandbox =
    sandboxMode === 'workspace_write' || sandboxMode === 'git_worktree'
      ? 'workspace-write'
      : 'read-only';

  const engineKey = `codex:${slug}`;
  const nativeThreadId = String(session?.nativeSessionIds?.codex || session?.codexThreadId || '').trim();
  const lastEngineKey = String(session?.lastEngineKey || session?.codexThreadModelRef || '').trim();
  const sandboxUnchanged = !session?.lastSandboxMode || session.lastSandboxMode === sandboxMode;
  const canResume = Boolean(nativeThreadId) && lastEngineKey === engineKey && sandboxUnchanged && !forceFresh;

  let promptToSend = canResume
    ? promptWithAttachments
    : buildCleanHistoryPrompt(priorMessages, promptWithAttachments, 8);

  if (!canResume) {
    const sysPrompt = buildPersonaSystemPrompt(personaPrompt, workDir, { includeAntiCot: false });
    if (sysPrompt) {
      promptToSend = `[System Role Instructions]\n${sysPrompt}\n\n${promptToSend}`;
    }
  }

  const subArgs = canResume
    ? [
        'exec',
        'resume',
        '--json',
        '--skip-git-repo-check',
        ...(slug ? ['-m', slug] : []),
        nativeThreadId,
        '-',
      ]
    : [
        'exec',
        '--json',
        '--skip-git-repo-check',
        '-s',
        codexSandbox,
        '-C',
        workDir,
        ...(slug ? ['-m', slug] : []),
        '-',
      ];

  const fullArgs = [...lockArgs, ...subArgs];
  const startedAt = Date.now();

  safeEmit(onEvent, {
    type: 'status',
    phase: 'starting',
    detail: `启动 ${modelLabel}${canResume ? ' (续接线程)' : ''}…`,
  });

  const result = await new Promise((resolve, reject) => {
    let settled = false;
    let aborted = false;
    let timedOut = false;

    const child = spawn(codexBin, fullArgs, {
      cwd: workDir,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const onAbort = () => {
      aborted = true;
      killProcessTree(child);
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
      } else {
        signal.addEventListener('abort', onAbort, { once: true });
      }
    }

    const timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child);
    }, DEFAULT_TURN_TIMEOUT_MS);

    const cleanup = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    };

    const toolCallsOrder = [];
    const toolCallsById = new Map();
    const emittedAgentById = new Map();
    const emittedReasonById = new Map();
    const warnings = [];
    let itemSeq = 1;

    let threadId = canResume ? nativeThreadId : '';
    let usage = null;
    let rawText = '';
    let thinkingBuf = '';
    let stdoutLineBuf = '';
    let nonJsonStdout = '';
    let stderrBuf = '';

    const splitter = new StreamThinkSplitter(
      (txt) => {
        if (!txt) return;
        rawText += txt;
        safeEmit(onEvent, { type: 'text_delta', delta: txt });
      },
      (th) => {
        if (!th) return;
        if (thinkingBuf.length < MAX_THINKING_CHARS) {
          thinkingBuf += th.slice(0, MAX_THINKING_CHARS - thinkingBuf.length);
        }
        safeEmit(onEvent, { type: 'thinking_delta', delta: th });
      }
    );

    const ensureToolEntry = (id, name, input) => {
      let entry = toolCallsById.get(id);
      if (!entry) {
        entry = {
          id,
          name: name || 'Tool',
          input: input ?? '',
          output: '',
          isError: false,
          status: 'running',
        };
        toolCallsById.set(id, entry);
        toolCallsOrder.push(entry);
      } else {
        if (name) entry.name = name;
        if (input !== undefined && input !== '') entry.input = input;
      }
      return entry;
    };

    const emitDedupedAgentText = (itemId, fullText) => {
      const txt = String(fullText || '');
      if (!txt) return;
      const prev = emittedAgentById.get(itemId) || '';
      if (txt === prev) return;
      let delta;
      if (prev && txt.startsWith(prev)) {
        delta = txt.slice(prev.length);
      } else if (!prev) {
        delta = rawText && !rawText.endsWith('\n') ? `\n\n${txt}` : txt;
      } else {
        // Non-monotonic replacement; avoid duplicating if already contained
        if (prev.includes(txt)) return;
        delta = `\n${txt}`;
      }
      emittedAgentById.set(itemId, txt);
      if (delta) splitter.push(delta);
    };

    const emitDedupedReasoning = (itemId, fullText) => {
      const txt = String(fullText || '');
      if (!txt) return;
      const prev = emittedReasonById.get(itemId) || '';
      if (txt === prev) return;
      let delta;
      if (prev && txt.startsWith(prev)) {
        delta = txt.slice(prev.length);
      } else if (!prev) {
        delta = thinkingBuf ? `\n\n${txt}` : txt;
      } else {
        if (prev.includes(txt)) return;
        delta = `\n${txt}`;
      }
      emittedReasonById.set(itemId, txt);
      if (delta) {
        if (thinkingBuf.length < MAX_THINKING_CHARS) {
          thinkingBuf += delta.slice(0, MAX_THINKING_CHARS - thinkingBuf.length);
        }
        safeEmit(onEvent, { type: 'thinking_delta', delta });
      }
    };

    const formatFileChangeSummary = (item) => {
      if (Array.isArray(item.changes) && item.changes.length > 0) {
        return item.changes
          .map((c) => `${c.kind || 'update'}: ${c.path || ''}`.trim())
          .join('\n');
      }
      return String(item.path || item.summary || '工作区文件已变更');
    };

    const handleNdjsonLine = (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      let ev;
      try {
        ev = JSON.parse(trimmed);
      } catch {
        nonJsonStdout += `${trimmed}\n`;
        return;
      }
      if (!ev || typeof ev !== 'object') return;

      if (ev.type === 'thread.started') {
        threadId = String(ev.thread_id || threadId);
        safeEmit(onEvent, {
          type: 'status',
          phase: 'init',
          detail: `${modelLabel} 线程已建立`,
          sessionId: threadId,
        });
        return;
      }

      if (ev.type === 'turn.started') {
        safeEmit(onEvent, {
          type: 'status',
          phase: 'running',
          detail: `${modelLabel} 推理中…`,
        });
        return;
      }

      if (ev.type === 'item.started' || ev.type === 'item.updated' || ev.type === 'item.completed') {
        const item = ev.item;
        if (!item || typeof item !== 'object') return;
        const id = String(item.id || `cx-item-${itemSeq++}`);
        const isStarted = ev.type === 'item.started';
        const isCompleted = ev.type === 'item.completed';

        if (item.type === 'command_execution') {
          const cmd = String(item.command || item.cmd || '');
          const existed = toolCallsById.has(id);
          const entry = ensureToolEntry(id, 'Shell', cmd);
          if (isStarted || !existed) {
            safeEmit(onEvent, { type: 'tool_start', id: entry.id, name: 'Shell', input: cmd });
          }
          if (isCompleted) {
            const exitCode = typeof item.exit_code === 'number' ? item.exit_code : null;
            const isError = exitCode !== null ? exitCode !== 0 : item.status === 'failed';
            let outText = String(item.aggregated_output ?? item.output ?? '');
            if (exitCode !== null && exitCode !== 0) {
              outText = `${outText}${outText ? '\n' : ''}[exit_code=${exitCode}]`;
            }
            entry.output = clipToolOutput(outText);
            entry.isError = isError;
            entry.status = isError ? 'error' : 'done';
            safeEmit(onEvent, {
              type: 'tool_end',
              id: entry.id,
              name: 'Shell',
              input: cmd,
              output: entry.output,
              isError,
            });
          }
          return;
        }

        if (item.type === 'file_change') {
          const summary = formatFileChangeSummary(item);
          const existed = toolCallsById.has(id);
          const entry = ensureToolEntry(id, 'FileChange', summary);
          if (isStarted || !existed) {
            safeEmit(onEvent, { type: 'tool_start', id: entry.id, name: 'FileChange', input: summary });
          }
          if (isCompleted) {
            const isError = item.status === 'failed';
            entry.output = clipToolOutput(item.diff || summary);
            entry.isError = isError;
            entry.status = isError ? 'error' : 'done';
            safeEmit(onEvent, {
              type: 'tool_end',
              id: entry.id,
              name: 'FileChange',
              input: summary,
              output: entry.output,
              isError,
            });
          }
          return;
        }

        if (item.type === 'mcp_tool_call' || item.type === 'web_search') {
          const name = item.type === 'web_search' ? 'WebSearch' : String(item.tool || item.name || 'MCPTool');
          const input = String(
            item.query ||
              (item.arguments ? JSON.stringify(item.arguments, null, 2) : '') ||
              ''
          );
          const existed = toolCallsById.has(id);
          const entry = ensureToolEntry(id, name, input);
          if (isStarted || !existed) {
            safeEmit(onEvent, { type: 'tool_start', id: entry.id, name, input });
          }
          if (isCompleted) {
            const isError = Boolean(item.error || item.status === 'failed');
            entry.output = clipToolOutput(item.result ?? item.error ?? '');
            entry.isError = isError;
            entry.status = isError ? 'error' : 'done';
            safeEmit(onEvent, {
              type: 'tool_end',
              id: entry.id,
              name,
              input,
              output: entry.output,
              isError,
            });
          }
          return;
        }

        if (item.type === 'reasoning') {
          const rText =
            typeof item.text === 'string'
              ? item.text
              : Array.isArray(item.summary)
                ? item.summary.join('\n')
                : String(item.summary || '');
          if (rText) emitDedupedReasoning(id, rText);
          return;
        }

        if (item.type === 'agent_message') {
          if (typeof item.text === 'string' && item.text) {
            emitDedupedAgentText(id, item.text);
          }
          return;
        }
        return;
      }

      if (ev.type === 'turn.completed' && ev.usage) {
        usage = ev.usage;
        return;
      }

      if ((ev.type === 'error' || ev.type === 'turn.failed') && (ev.message || ev.error?.message)) {
        warnings.push(String(ev.message || ev.error?.message));
      }
    };

    child.stdout.on('data', (chunk) => {
      stdoutLineBuf += chunk.toString('utf8');
      const lines = stdoutLineBuf.split(/\r?\n/);
      stdoutLineBuf = lines.pop() || '';
      for (const line of lines) {
        handleNdjsonLine(line);
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`启动 Codex CLI 失败: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();

      if (stdoutLineBuf.trim()) {
        handleNdjsonLine(stdoutLineBuf);
        stdoutLineBuf = '';
      }
      splitter.flush();

      if (aborted) {
        reject(makeAbortError('Codex 生成已手动中止'));
        return;
      }
      if (timedOut) {
        reject(new Error(`Codex CLI 响应超时 (${Math.round(DEFAULT_TURN_TIMEOUT_MS / 1000)}s)`));
        return;
      }

      const rawReply = rawText.trim() || nonJsonStdout.trim();
      if (code && code !== 0 && !rawReply) {
        reject(
          new Error(
            `Codex 执行失败 (code ${code}): ${(warnings.join('; ') || stderrBuf.trim()).slice(0, 320)}`
          )
        );
        return;
      }

      const inlineThinking = extractInlineCotParts(rawReply);
      const finalThinking = (thinkingBuf.trim() || inlineThinking).slice(0, MAX_THINKING_CHARS);
      const finalText = sanitizeFinalText(rawReply) || (finalThinking ? '(Codex 仅返回了思考过程，未输出正文)' : '(Codex 未返回正文)');

      resolve({
        text: finalText,
        thinking: finalThinking,
        toolCalls: toolCallsOrder,
        modelRef,
        modelLabel,
        engine: 'codex',
        effort,
        sandboxMode,
        latencyMs: Date.now() - startedAt,
        creditUsed: null,
        usage,
        cotSanitized: true,
        nativeSessionId: threadId,
      });
    });

    child.stdin.on('error', () => {});
    child.stdin.write(promptToSend, 'utf8');
    child.stdin.end();
  });

  // Refresh 5h/7d Plus usage snapshot asynchronously (non-fatal)
  try {
    await collectUsageSnapshot({ preferredThreadId: result.nativeSessionId || null, persist: true });
  } catch {
    // ignore snapshot refresh failures
  }

  return result;
}

// ============================================================================
// Engine 3: Official External APIs Real-Time SSE Stream
// ============================================================================

async function streamExternalTurn({
  promptWithAttachments,
  priorMessages,
  providerId,
  modelId,
  modelRef,
  modelLabel,
  effort,
  sandboxMode,
  personaPrompt,
  cwd,
  onEvent,
  signal,
}) {
  if (signal?.aborted) throw makeAbortError();

  const workDir = resolveWorkDir(cwd);
  const messages = buildExternalApiMessages(priorMessages, promptWithAttachments, 10);
  const system = buildPersonaSystemPrompt(
    personaPrompt || '你是 Antigravity 平行工作台中的专业 AI 助手，请直接、准确、清晰地回答用户问题。',
    workDir,
    { includeAntiCot: true }
  );

  safeEmit(onEvent, {
    type: 'status',
    phase: 'init',
    detail: `连接 ${modelLabel} 官方 SSE…`,
  });

  let thinkingBuf = '';
  const startedAt = Date.now();

  const res = await streamExternalModel({
    providerId,
    model: modelId,
    system,
    messages,
    onDelta: (ev) => {
      if (!ev || typeof ev !== 'object') return;
      if (ev.type === 'text_delta' && ev.delta) {
        safeEmit(onEvent, { type: 'text_delta', delta: ev.delta });
      } else if (ev.type === 'thinking_delta' && ev.delta) {
        if (thinkingBuf.length < MAX_THINKING_CHARS) {
          thinkingBuf += ev.delta.slice(0, MAX_THINKING_CHARS - thinkingBuf.length);
        }
        safeEmit(onEvent, { type: 'thinking_delta', delta: ev.delta });
      }
    },
    signal,
  });

  const finalThinking = (String(res?.thinking || '').trim() || thinkingBuf.trim()).slice(0, MAX_THINKING_CHARS);
  const finalText = sanitizeFinalText(res?.text || '');

  return {
    text: finalText || (finalThinking ? '(模型仅返回了思考过程，未输出正文)' : ''),
    thinking: finalThinking,
    toolCalls: [],
    modelRef,
    modelLabel,
    engine: 'ext',
    effort,
    sandboxMode,
    latencyMs: typeof res?.latencyMs === 'number' ? res.latencyMs : Date.now() - startedAt,
    creditUsed: null,
    usage: res?.usage || null,
    cotSanitized: true,
    nativeSessionId: '',
  };
}

// ============================================================================
// Public Exported API
// ============================================================================

/**
 * Build grouped model catalog snapshot for the DSH-style accordion model picker.
 * Marks `featured`, `free` (0x models), `creditRate`, and `efforts` across
 * WorkBuddy CLI, Codex Plus (Triple-Lock), and Official External APIs.
 */
export function buildModelCatalogSnapshot() {
  const pub = getExternalProvidersPublic();
  const wbStatus = pub?.workbuddy || {};
  const wbInstalled = Boolean(wbStatus.installed || discoverWorkbuddyCli());

  const workbuddy = WORKBUDDY_MODEL_CATALOG.map((m) => {
    const isFree =
      String(m.creditRate || '').trim().toLowerCase() === '0x' ||
      /限免|0\s*积分/.test(String(m.creditBadge || ''));
    return {
      ref: `workbuddy:${m.id}`,
      engine: 'workbuddy',
      id: m.id,
      label: m.label,
      vendor: m.vendor || 'WorkBuddy',
      featured: Boolean(m.featured),
      free: isFree,
      creditRate: m.creditRate || '',
      creditBadge: m.creditBadge || '',
      desc: m.desc || '',
      efforts: Array.isArray(m.efforts) ? [...m.efforts] : ['low', 'medium', 'high'],
      defaultEffort: 'medium',
      available: wbInstalled,
    };
  });

  let codexGuard = null;
  try {
    codexGuard = evaluateCodexPlusGuard();
  } catch {
    codexGuard = { allowedToRun: false, circuitState: 'OPEN', blockReasons: ['无法读取 Codex Plus 状态'], config: {}, quotas: {} };
  }
  const activeCodexSlug = codexGuard?.config?.model || '';
  const rawCodexModels = readCodexModelsCatalog();
  const visibleCodex = rawCodexModels
    .filter((m) => m.visibility !== 'hide')
    .sort((a, b) => (a.priority ?? 999) - (b.priority ?? 999));

  const codexAllowed = codexGuard?.allowedToRun !== false;
  const codex = visibleCodex.map((m, idx) => ({
    ref: `codex:${m.slug}`,
    engine: 'codex',
    id: m.slug,
    label: m.displayName || m.slug,
    vendor: 'OpenAI Codex Plus',
    featured: idx < 4 || m.slug === activeCodexSlug,
    free: false,
    creditRate: 'Plus 订阅',
    creditBadge: codexAllowed ? 'Plus 三重锁' : '锁已熔断',
    desc: m.description || 'ChatGPT Plus 官方订阅直连 · 零 API 扣费',
    efforts:
      Array.isArray(m.supportedReasoningLevels) && m.supportedReasoningLevels.length > 0
        ? [...m.supportedReasoningLevels]
        : ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: m.defaultReasoningLevel || 'medium',
    contextWindow: m.contextWindow || null,
    available: codexAllowed,
    isActiveDefault: m.slug === activeCodexSlug,
  }));

  const providers = Array.isArray(pub?.providers) ? pub.providers : [];
  // Sort configured & enabled providers first
  const sortedProviders = [...providers].sort((a, b) => {
    const aReady = a.hasKey && a.enabled ? 1 : 0;
    const bReady = b.hasKey && b.enabled ? 1 : 0;
    return bReady - aReady;
  });

  const external = [];
  for (const p of sortedProviders) {
    const models = Array.isArray(p.models) && p.models.length > 0
      ? p.models
      : p.defaultModel
        ? [p.defaultModel]
        : [];
    const ready = Boolean(p.hasKey && p.enabled);
    for (const modelId of models) {
      external.push({
        ref: `ext:${p.id}:${modelId}`,
        engine: 'ext',
        id: modelId,
        providerId: p.id,
        providerName: p.name,
        vendor: p.shortName || p.name || p.id,
        label: `${p.shortName || p.name || p.id} · ${modelId}`,
        color: p.color || '#a78bfa',
        protocol: p.protocol || 'openai',
        featured: ready && modelId === p.defaultModel,
        free: false,
        creditRate: p.balanceText || '官方 API',
        creditBadge: ready ? (p.status === 'ok' ? '已连通' : '已配置') : '未配置 Key',
        desc: `${p.name} (${p.tag || '官方 API'})`,
        efforts: [],
        defaultEffort: 'medium',
        available: ready,
      });
    }
  }

  return {
    workbuddy,
    codex,
    external,
    meta: {
      workbuddyInstalled: wbInstalled,
      workbuddyVersion: wbStatus.version || null,
      workbuddyQuota: wbStatus.quota || null,
      codexGuard: {
        allowedToRun: codexAllowed,
        circuitState: codexGuard?.circuitState || 'OPEN',
        blockReasons: codexGuard?.blockReasons || [],
        window5h: codexGuard?.quotas?.window5h || null,
        window7d: codexGuard?.quotas?.window7d || null,
      },
      externalConfiguredCount: pub?.configuredCount || 0,
      generatedAt: new Date().toISOString(),
    },
  };
}

/**
 * Execute a single real-time streaming conversation turn across WorkBuddy CLI,
 * Codex Plus CLI, or Official External APIs.
 */
export async function streamTurn({
  session = null,
  prompt = '',
  attachments = [],
  modelRef = '',
  effort = 'medium',
  sandboxMode = 'read_only',
  personaPrompt = '',
  cwd = '',
  onEvent = null,
  signal = undefined,
  forceFresh = false,
} = {}) {
  const cleanPrompt = String(prompt || '').trim();
  if (!cleanPrompt) {
    throw new Error('消息内容不能为空');
  }

  const effectiveModelRef = String(modelRef || session?.modelRef || 'workbuddy:deepseek-v4-pro').trim();
  const parsed = parseModelRef(effectiveModelRef);
  const modelLabel = resolveModelLabel(parsed);
  const cleanEffort = normalizeEffort(effort || session?.effort || 'medium');
  const cleanSandbox = normalizeSandboxMode(sandboxMode || session?.sandboxMode || 'read_only');
  const workDir = resolveWorkDir(cwd || session?.cwd || '');

  const promptWithAttachments = attachWorkspaceFilesToPrompt(cleanPrompt, attachments, workDir);
  const priorMessages = getCleanPriorMessages(session, cleanPrompt);

  if (parsed.engine === 'workbuddy') {
    return await streamWorkbuddyTurn({
      session,
      promptWithAttachments,
      priorMessages,
      wbModelId: parsed.modelId,
      modelRef: parsed.raw,
      modelLabel,
      effort: cleanEffort,
      sandboxMode: cleanSandbox,
      personaPrompt,
      cwd: workDir,
      onEvent,
      signal,
      forceFresh: Boolean(forceFresh),
    });
  }

  if (parsed.engine === 'codex') {
    return await streamCodexTurn({
      session,
      promptWithAttachments,
      priorMessages,
      slug: parsed.modelId,
      modelRef: parsed.raw,
      modelLabel,
      effort: cleanEffort,
      sandboxMode: cleanSandbox,
      personaPrompt,
      cwd: workDir,
      onEvent,
      signal,
      forceFresh: Boolean(forceFresh),
    });
  }

  if (parsed.engine === 'ext') {
    return await streamExternalTurn({
      promptWithAttachments,
      priorMessages,
      providerId: parsed.providerId,
      modelId: parsed.modelId,
      modelRef: parsed.raw,
      modelLabel,
      effort: cleanEffort,
      sandboxMode: cleanSandbox,
      personaPrompt,
      cwd: workDir,
      onEvent,
      signal,
    });
  }

  throw new Error(`未知执行引擎: ${parsed.engine}`);
}
