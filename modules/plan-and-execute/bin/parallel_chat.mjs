/**
 * parallel_chat.mjs — Isolated Parallel Main Chat Engine for Sidecar Cockpit
 *
 * Allows chatting in parallel with:
 *   - WorkBuddy Code official CLI models (`workbuddy:<modelId>`)
 *   - External Official APIs (`ext:<providerId>:<modelId>`)
 *   - Codex Plus (`codex:<slug>`, strictly Triple-Lock protected)
 *
 * Security & Isolation Invariants:
 *   - 100% isolated state in `.state/parallel_chats.json` (never pollutes Antigravity main transcript).
 *   - Strict Anti-CoT-Contamination: strips `<think>`/`<reasoning>`/`<thought>` blocks from all stored
 *     answers and NEVER passes prior chain-of-thought (`thinking`) back into any future prompt,
 *     especially when switching models mid-conversation!
 *   - Zero reading of `.workbuddy`/`.codebuddy` or browser credentials.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const STATE_DIR = path.join(PLUGIN_ROOT, '.state');
export const PARALLEL_CHATS_FILE = path.join(STATE_DIR, 'parallel_chats.json');

const EXTERNAL_PROVIDERS_PATH = path.join(__dirname, 'external_providers.mjs');
const USAGE_AGGREGATOR_PATH = path.join(__dirname, 'usage_aggregator.mjs');

const MAX_SESSIONS = 20;
const MAX_MESSAGES_PER_SESSION = 60;
const ALLOWED_MODES = new Set(['pure_llm', 'web_search', 'read_only']);
const ALLOWED_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
const SAFE_SLUG_RE = /^[A-Za-z0-9._/:+-]+$/;

const STRIPPED_WB_ENV_VARS = [
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_BASE_URL',
  'GEMINI_API_KEY',
  'DEEPSEEK_API_KEY',
];

let extModPromise = null;
function loadExtMod() {
  if (!extModPromise) {
    extModPromise = import(pathToFileURL(EXTERNAL_PROVIDERS_PATH).href).catch((err) => {
      extModPromise = null;
      throw err;
    });
  }
  return extModPromise;
}

let usageModPromise = null;
function loadUsageMod() {
  if (!usageModPromise) {
    usageModPromise = import(pathToFileURL(USAGE_AGGREGATOR_PATH).href).catch((err) => {
      usageModPromise = null;
      throw err;
    });
  }
  return usageModPromise;
}

// ============================================================================
// Persistence (Atomic JSON Store)
// ============================================================================

function writeJsonAtomic(targetPath, data) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.tmp-${process.pid}-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function defaultModelRefSync() {
  return 'workbuddy:deepseek-v4-pro';
}

function makeSessionObject({ title, modelRef, effort, mode } = {}) {
  const now = new Date().toISOString();
  const cleanMode = ALLOWED_MODES.has(mode) ? mode : 'pure_llm';
  const cleanEffort = ALLOWED_EFFORTS.has(effort) ? effort : 'medium';
  const cleanModelRef = typeof modelRef === 'string' && modelRef.trim() ? modelRef.trim() : defaultModelRefSync();
  return {
    id: `chat-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    title: String(title || '新平行对话').trim().slice(0, 48) || '新平行对话',
    modelRef: cleanModelRef,
    effort: cleanEffort,
    mode: cleanMode,
    wbSessionId: '',
    wbSessionModelRef: '',
    wbSessionMode: '',
    codexThreadId: '',
    codexThreadModelRef: '',
    createdAt: now,
    updatedAt: now,
    messages: [],
  };
}

function normalizeStore(raw) {
  const sessions = Array.isArray(raw?.sessions) ? raw.sessions.filter((s) => s && typeof s.id === 'string') : [];
  for (const s of sessions) {
    if (!Array.isArray(s.messages)) s.messages = [];
    if (s.messages.length > MAX_MESSAGES_PER_SESSION) {
      s.messages = s.messages.slice(-MAX_MESSAGES_PER_SESSION);
    }
    if (!ALLOWED_MODES.has(s.mode)) s.mode = 'pure_llm';
    if (!ALLOWED_EFFORTS.has(s.effort)) s.effort = 'medium';
    if (!s.modelRef || typeof s.modelRef !== 'string') s.modelRef = defaultModelRefSync();
  }
  const trimmed = sessions.slice(0, MAX_SESSIONS);
  let activeSessionId = typeof raw?.activeSessionId === 'string' ? raw.activeSessionId : '';
  if (trimmed.length === 0) {
    const fresh = makeSessionObject();
    trimmed.push(fresh);
    activeSessionId = fresh.id;
  } else if (!trimmed.some((s) => s.id === activeSessionId)) {
    activeSessionId = trimmed[0].id;
  }
  return {
    version: 1,
    activeSessionId,
    sessions: trimmed,
    updatedAt: raw?.updatedAt || new Date().toISOString(),
  };
}

function loadStore() {
  try {
    if (!fs.existsSync(PARALLEL_CHATS_FILE)) {
      const init = normalizeStore(null);
      writeJsonAtomic(PARALLEL_CHATS_FILE, init);
      return init;
    }
    const raw = JSON.parse(fs.readFileSync(PARALLEL_CHATS_FILE, 'utf8').replace(/^\uFEFF/, ''));
    return normalizeStore(raw);
  } catch {
    return normalizeStore(null);
  }
}

function saveStore(store) {
  store.sessions = (store.sessions || []).slice(0, MAX_SESSIONS);
  for (const s of store.sessions) {
    if (Array.isArray(s.messages) && s.messages.length > MAX_MESSAGES_PER_SESSION) {
      s.messages = s.messages.slice(-MAX_MESSAGES_PER_SESSION);
    }
  }
  store.updatedAt = new Date().toISOString();
  writeJsonAtomic(PARALLEL_CHATS_FILE, store);
  return store;
}

// ============================================================================
// Anti-CoT-Contamination & Clean History Synthesis
// ============================================================================

const COT_TAG_RE = /<(think|thinking|reasoning|thought)>([\s\S]*?)<\/\1>/gi;
const UNCLOSED_COT_RE = /<(think|thinking|reasoning|thought)>([\s\S]*)$/i;

export function stripCotTags(text) {
  let clean = String(text ?? '');
  clean = clean.replace(COT_TAG_RE, '');
  clean = clean.replace(UNCLOSED_COT_RE, '');
  return clean.replace(/\n{3,}/g, '\n\n').trim();
}

function extractThinkingAndStripCot(rawText, parsedEvents = null) {
  const thinkParts = [];
  let working = String(rawText ?? '');
  let cotStripped = false;

  // 1. Inspect structured CLI event payloads for thinking/reasoning blocks
  if (parsedEvents) {
    const arr = Array.isArray(parsedEvents) ? parsedEvents : [parsedEvents];
    for (const ev of arr) {
      if (!ev || typeof ev !== 'object') continue;
      if (typeof ev.thinking === 'string' && ev.thinking.trim()) {
        thinkParts.push(ev.thinking.trim());
        cotStripped = true;
      }
      if (typeof ev.reasoning_content === 'string' && ev.reasoning_content.trim()) {
        thinkParts.push(ev.reasoning_content.trim());
        cotStripped = true;
      }
      const contentArr = ev?.message?.content;
      if (Array.isArray(contentArr)) {
        for (const blk of contentArr) {
          if (blk && (blk.type === 'thinking' || blk.type === 'reasoning')) {
            const t = String(blk.thinking || blk.reasoning || blk.text || '').trim();
            if (t) {
              thinkParts.push(t);
              cotStripped = true;
            }
          }
        }
      }
    }
  }

  // 2. Extract and strip inline XML-like CoT tags (<think>, <thinking>, <reasoning>, <thought>)
  working = working.replace(COT_TAG_RE, (_m, _tag, inner) => {
    const t = String(inner || '').trim();
    if (t) thinkParts.push(t);
    cotStripped = true;
    return '';
  });

  const unclosedMatch = working.match(UNCLOSED_COT_RE);
  if (unclosedMatch) {
    const t = String(unclosedMatch[2] || '').trim();
    if (t) thinkParts.push(t);
    working = working.slice(0, unclosedMatch.index);
    cotStripped = true;
  }

  // Deduplicate thinking parts
  const uniqueThink = [];
  const seen = new Set();
  for (const part of thinkParts) {
    if (!seen.has(part)) {
      seen.add(part);
      uniqueThink.push(part);
    }
  }

  const answer = working.replace(/\n{3,}/g, '\n\n').trim();
  const thinking = uniqueThink.join('\n\n---\n\n').slice(0, 12000);
  return {
    answer: answer || (thinking ? '(模型仅返回了思考过程，未输出正文)' : ''),
    thinking,
    cotStripped,
  };
}

/**
 * Build a strictly CoT-stripped conversation history prompt for cross-model handoffs
 * or stateless external API calls. NEVER includes `msg.thinking`!
 */
function buildCleanHistoryPrompt(priorMessages, newUserText, maxTurns = 8) {
  const valid = (priorMessages || []).filter((m) => m && !m.error && (m.role === 'user' || m.role === 'assistant'));
  if (valid.length === 0) return String(newUserText || '').trim();

  const slice = valid.slice(-(maxTurns * 2));
  const lines = [];
  let charBudget = 10500;

  // Build from newest backward so recent turns are prioritized if budget is tight
  const kept = [];
  for (let i = slice.length - 1; i >= 0; i--) {
    const m = slice[i];
    const body = m.role === 'assistant' ? stripCotTags(m.text) : String(m.text || '').trim();
    if (!body) continue;
    const clipped = body.length > 1800 ? `${body.slice(0, 1800)}…[已截断]` : body;
    const label = m.role === 'user' ? '用户' : `助手(${m.modelLabel || m.modelRef || 'AI'})`;
    const entry = `${label}: ${clipped}`;
    if (entry.length > charBudget && kept.length > 0) break;
    kept.unshift(entry);
    charBudget -= entry.length;
  }

  if (kept.length === 0) return String(newUserText || '').trim();

  lines.push('[平行对话历史上下文 · 已严格清除所有思考链 CoT，仅保留干净问答]');
  lines.push(...kept);
  lines.push('');
  lines.push('[当前用户最新消息]');
  lines.push(String(newUserText || '').trim());
  return lines.join('\n');
}

// ============================================================================
// Model Reference Parsing
// ============================================================================

export function parseModelRef(modelRef) {
  const ref = String(modelRef || '').trim();
  if (ref.startsWith('workbuddy:')) {
    const modelId = ref.slice('workbuddy:'.length).trim();
    if (!modelId || !SAFE_SLUG_RE.test(modelId)) {
      throw new Error(`无效的 WorkBuddy 模型标识: ${ref}`);
    }
    return { engine: 'workbuddy', modelId, raw: `workbuddy:${modelId}` };
  }
  if (ref.startsWith('ext:')) {
    const rest = ref.slice('ext:'.length);
    const sep = rest.indexOf(':');
    if (sep <= 0) throw new Error(`无效的外部 API 模型标识: ${ref}`);
    const providerId = rest.slice(0, sep).trim().toLowerCase();
    const modelId = rest.slice(sep + 1).trim();
    if (!providerId || !modelId) throw new Error(`无效的外部 API 模型标识: ${ref}`);
    return { engine: 'ext', providerId, modelId, raw: `ext:${providerId}:${modelId}` };
  }
  if (ref.startsWith('codex:')) {
    const slug = ref.slice('codex:'.length).trim();
    if (!slug || !SAFE_SLUG_RE.test(slug)) {
      throw new Error(`无效的 Codex Plus 模型标识: ${ref}`);
    }
    return { engine: 'codex', modelId: slug, raw: `codex:${slug}` };
  }
  throw new Error(`不支持的模型前缀: "${ref}"（仅支持 workbuddy: / ext: / codex:）`);
}

async function resolveModelLabel(parsed) {
  try {
    if (parsed.engine === 'workbuddy') {
      const ext = await loadExtMod();
      const pub = ext.getExternalProvidersPublic();
      const meta = (pub?.workbuddy?.modelCatalog || []).find((m) => m.id === parsed.modelId);
      return meta ? `WorkBuddy · ${meta.label}` : `WorkBuddy · ${parsed.modelId}`;
    }
    if (parsed.engine === 'ext') {
      const ext = await loadExtMod();
      const pub = ext.getExternalProvidersPublic();
      const prov = (pub?.providers || []).find((p) => p.id === parsed.providerId);
      return `${prov?.shortName || prov?.name || parsed.providerId} · ${parsed.modelId}`;
    }
    if (parsed.engine === 'codex') {
      return `Codex Plus · ${parsed.modelId}`;
    }
  } catch {
    // fallback below
  }
  return parsed.raw;
}

// ============================================================================
// Engine 1: Official WorkBuddy Code CLI (`codebuddy`)
// ============================================================================

function discoverCodebuddyCli() {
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
    const out = execFileSync(finder, ['codebuddy'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) return { command: first, prefixArgs: [], displayPath: first };
  } catch {
    // not found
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

function extractCreditFromEvents(parsed) {
  let sum = 0;
  let found = false;
  const arr = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
  for (const ev of arr) {
    const c = ev?.providerData?.rawUsage?.credit;
    if (typeof c === 'number' && Number.isFinite(c) && c >= 0) {
      sum += c;
      found = true;
    }
  }
  return found ? Math.round(sum * 1000) / 1000 : null;
}

function runWorkbuddyCli({ prompt, modelId, effort, mode, resumeSessionId, cwd, timeoutMs = 150000 }) {
  return new Promise((resolve, reject) => {
    const bin = discoverCodebuddyCli();
    if (!bin) {
      reject(
        new Error(
          '未检测到官方 WorkBuddy Code CLI（codebuddy）。请先安装 `@tencent-ai/codebuddy-code` 并在终端执行 `codebuddy` → `/login`。'
        )
      );
      return;
    }

    const args = [...bin.prefixArgs, '-p', '--output-format', 'json', '--model', modelId];
    if (effort && ALLOWED_EFFORTS.has(effort) && effort !== 'ultra') {
      args.push('--effort', effort);
    }
    if (resumeSessionId) {
      args.push('--resume', resumeSessionId);
    }

    const cleanMode = ALLOWED_MODES.has(mode) ? mode : 'pure_llm';
    if (cleanMode === 'pure_llm') {
      args.push('--tools', '', '--permission-mode', 'dontAsk');
    } else if (cleanMode === 'web_search') {
      args.push('--tools', 'WebSearch,WebFetch', '--permission-mode', 'dontAsk');
    } else {
      args.push('--tools', 'Read,Grep,Glob,WebSearch,WebFetch', '--permission-mode', 'dontAsk');
    }

    args.push(String(prompt || ''));

    const workDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    const t0 = Date.now();
    const child = spawn(bin.command, args, {
      cwd: workDir,
      env: buildCleanWorkbuddyEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      reject(new Error(`WorkBuddy CLI 响应超时 (${Math.round(timeoutMs / 1000)}s)`));
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const latencyMs = Date.now() - t0;
      const rawOut = stdout.trim();
      const rawErr = stderr.trim();
      const combined = `${rawOut}\n${rawErr}`;

      if (/Authentication required|Please use \/login|not logged in/i.test(combined)) {
        reject(new Error('WorkBuddy CLI 尚未登录官方账号，请在终端执行 `codebuddy` → `/login` 登录后重试。'));
        return;
      }

      let parsed = null;
      try {
        parsed = JSON.parse(rawOut);
      } catch {
        const idx = rawOut.lastIndexOf('{');
        if (idx >= 0) {
          try {
            parsed = JSON.parse(rawOut.slice(idx));
          } catch {
            // ignore
          }
        }
      }

      const resultObj = Array.isArray(parsed)
        ? [...parsed].reverse().find((x) => x && x.type === 'result') || parsed[parsed.length - 1]
        : parsed;

      if (resultObj && typeof resultObj === 'object') {
        const rawText = String(resultObj.result ?? resultObj.text ?? '').trim();
        const isAuthEmpty =
          !rawText &&
          resultObj.duration_api_ms === 0 &&
          (!resultObj.usage || (resultObj.usage.input_tokens === 0 && resultObj.usage.output_tokens === 0));
        if (isAuthEmpty) {
          reject(new Error('WorkBuddy CLI 返回空响应（可能未完成官方 `/login` 登录）。请在终端运行 `codebuddy` → `/login`。'));
          return;
        }
        if (resultObj.is_error && !rawText) {
          reject(new Error(`WorkBuddy 调用报错: ${(rawErr || JSON.stringify(resultObj)).slice(0, 300)}`));
          return;
        }
        const creditUsed = extractCreditFromEvents(parsed);
        const extracted = extractThinkingAndStripCot(rawText || rawOut || rawErr, parsed);
        resolve({
          answer: extracted.answer,
          thinking: extracted.thinking,
          cotStripped: extracted.cotStripped,
          sessionId: String(resultObj.session_id || resumeSessionId || ''),
          creditUsed,
          latencyMs: typeof resultObj.duration_ms === 'number' ? resultObj.duration_ms : latencyMs,
          usage: resultObj.usage || null,
        });
        return;
      }

      if (code && code !== 0) {
        reject(new Error(`WorkBuddy CLI 退出码 ${code}: ${(rawErr || rawOut).slice(0, 320)}`));
        return;
      }
      const extracted = extractThinkingAndStripCot(rawOut || rawErr, null);
      resolve({
        answer: extracted.answer,
        thinking: extracted.thinking,
        cotStripped: extracted.cotStripped,
        sessionId: resumeSessionId || '',
        creditUsed: null,
        latencyMs,
        usage: null,
      });
    });
  });
}

// ============================================================================
// Engine 2: External Official APIs (`ext:<providerId>:<modelId>`)
// ============================================================================

async function runExternalTurn({ providerId, modelId, priorMessages, userText }) {
  const ext = await loadExtMod();
  const prompt = buildCleanHistoryPrompt(priorMessages, userText, 10);
  const system =
    '你是 Antigravity 平行对话窗口中的独立 AI 助手。请直接、准确、清晰地回答用户最新的消息。如有上文历史，请自然衔接但不要重复复述历史标签。';
  const res = await ext.invokeExternalModel({
    providerId,
    model: modelId,
    prompt,
    system,
    maxTokens: 4096,
    temperature: 0.4,
  });
  const extracted = extractThinkingAndStripCot(res.text || '', null);
  return {
    answer: extracted.answer,
    thinking: extracted.thinking,
    cotStripped: extracted.cotStripped,
    creditUsed: null,
    latencyMs: res.latencyMs ?? null,
    usage: res.usage || null,
  };
}

// ============================================================================
// Engine 3: Codex Plus (`codex:<slug>`, Triple-Lock Protected)
// ============================================================================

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

function findCodexBinary() {
  if (process.env.CODEX_BIN && fs.existsSync(process.env.CODEX_BIN)) return process.env.CODEX_BIN;
  if (cachedCodexBin.path && Date.now() - cachedCodexBin.at < 300000 && fs.existsSync(cachedCodexBin.path)) {
    return cachedCodexBin.path;
  }

  const candidates = [];
  for (const appx of discoverWindowsCodexAppx()) candidates.push(appx);
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(finder, ['codex'], { encoding: 'utf8', timeout: 2500, windowsHide: true });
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
        ? process.arch === 'arm64' ? 'macos-aarch64' : 'macos-x86_64'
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
      // ignore
    }
  }
  for (const fb of [
    path.join(home, '.codex', '.sandbox-bin', exeName),
    path.join(home, '.codex', 'plugins', '.plugin-appserver', exeName),
  ]) {
    if (fs.existsSync(fb)) candidates.push(fb);
  }

  const found = candidates.find(Boolean) || null;
  if (found) cachedCodexBin = { path: found, at: Date.now() };
  return found;
}

async function runCodexTurn({ slug, effort, prompt, resumeThreadId, cwd, timeoutMs = 150000 }) {
  const usageMod = await loadUsageMod();
  // Enforce Triple-Lock Zero-API-Billing + 98% Circuit Breaker
  const guard = usageMod.evaluateCodexPlusGuard();
  if (!guard.allowedToRun) {
    throw new Error(
      `Codex Plus 三重防扣费锁已拦截：${(guard.blockReasons || []).join('；') || '额度熔断或非纯 Plus OAuth 会话'}`
    );
  }

  const codexBin = findCodexBinary();
  if (!codexBin) {
    throw new Error('未找到本机 Codex CLI 可执行文件（请确认已安装 Codex Desktop 或设置 CODEX_BIN）。');
  }

  const env = usageMod.buildSanitizedCodexEnv(process.env);
  const lockArgs = [...usageMod.PLUS_LOCK_CONFIG_ARGS];
  if (effort && ALLOWED_EFFORTS.has(effort)) {
    lockArgs.push('-c', `model_reasoning_effort="${effort}"`);
  }

  const workDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
  const subArgs = resumeThreadId
    ? ['exec', 'resume', '--json', '--skip-git-repo-check', '-m', slug, resumeThreadId, '-']
    : ['exec', '--json', '--skip-git-repo-check', '-s', 'read-only', '-C', workDir, '-m', slug, '-'];

  const fullArgs = [...lockArgs, ...subArgs];
  const t0 = Date.now();

  const res = await new Promise((resolve, reject) => {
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
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }, timeoutMs);

    child.stdout.on('data', (c) => { stdoutBuf += c.toString('utf8'); });
    child.stderr.on('data', (c) => { stderrBuf += c.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`启动 Codex 失败: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`Codex 响应超时 (${Math.round(timeoutMs / 1000)}s)`));
        return;
      }
      let threadId = resumeThreadId || '';
      const messages = [];
      const warnings = [];
      let usage = null;
      const rawNonJson = [];

      for (const rawLine of stdoutBuf.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const ev = JSON.parse(line);
          if (ev.type === 'thread.started' && ev.thread_id) threadId = ev.thread_id;
          else if (ev.type === 'item.completed' && ev.item?.type === 'agent_message' && typeof ev.item.text === 'string') {
            messages.push(ev.item.text);
          } else if (ev.type === 'turn.completed' && ev.usage) {
            usage = ev.usage;
          } else if (ev.type === 'error' && ev.message) {
            warnings.push(ev.message);
          }
        } catch {
          rawNonJson.push(line);
        }
      }

      const rawReply = messages.length > 0 ? messages.join('\n\n') : rawNonJson.join('\n').trim();
      if (code !== 0 && !rawReply) {
        reject(new Error(`Codex 执行失败 (code ${code}): ${(warnings.join('; ') || stderrBuf.trim()).slice(0, 320)}`));
        return;
      }
      const extracted = extractThinkingAndStripCot(rawReply || '(Codex 未返回正文)', null);
      resolve({
        answer: extracted.answer,
        thinking: extracted.thinking,
        cotStripped: extracted.cotStripped,
        threadId,
        creditUsed: null,
        latencyMs: Date.now() - t0,
        usage,
      });
    });

    child.stdin.write(String(prompt || ''), 'utf8');
    child.stdin.end();
  });

  // Non-fatal usage snapshot refresh so HUD / Sidecar 5h·7d bar stays fresh
  try {
    await usageMod.collectUsageSnapshot({ preferredThreadId: res.threadId || null, persist: true });
  } catch {
    // ignore
  }

  return res;
}

// ============================================================================
// Public Exported API
// ============================================================================

export function getChatState(opts = {}) {
  const store = loadStore();
  if (opts && typeof opts.sessionId === 'string' && store.sessions.some((s) => s.id === opts.sessionId)) {
    store.activeSessionId = opts.sessionId;
    saveStore(store);
  }
  return {
    activeSessionId: store.activeSessionId,
    sessions: store.sessions,
    updatedAt: store.updatedAt,
  };
}

export function createChatSession(opts = {}) {
  const store = loadStore();
  const prev = store.sessions.find((s) => s.id === store.activeSessionId) || store.sessions[0];
  const session = makeSessionObject({
    title: opts?.title || '新平行对话',
    modelRef: opts?.modelRef || prev?.modelRef || defaultModelRefSync(),
    effort: opts?.effort || prev?.effort || 'medium',
    mode: opts?.mode || prev?.mode || 'pure_llm',
  });
  store.sessions.unshift(session);
  store.activeSessionId = session.id;
  saveStore(store);
  return {
    ok: true,
    session,
    state: {
      activeSessionId: store.activeSessionId,
      sessions: store.sessions,
      updatedAt: store.updatedAt,
    },
  };
}

export function deleteChatSession(sessionId) {
  const cleanId = String(sessionId || '').trim();
  const store = loadStore();
  store.sessions = store.sessions.filter((s) => s.id !== cleanId);
  if (store.sessions.length === 0) {
    const fresh = makeSessionObject();
    store.sessions.push(fresh);
    store.activeSessionId = fresh.id;
  } else if (store.activeSessionId === cleanId || !store.sessions.some((s) => s.id === store.activeSessionId)) {
    store.activeSessionId = store.sessions[0].id;
  }
  saveStore(store);
  return {
    ok: true,
    state: {
      activeSessionId: store.activeSessionId,
      sessions: store.sessions,
      updatedAt: store.updatedAt,
    },
  };
}

export function updateChatSessionModel(opts = {}) {
  const store = loadStore();
  const targetId = String(opts?.sessionId || store.activeSessionId || '').trim();
  const session = store.sessions.find((s) => s.id === targetId) || store.sessions[0];
  if (!session) throw new Error('未找到目标平行对话会话');

  if (typeof opts?.modelRef === 'string' && opts.modelRef.trim()) {
    const parsed = parseModelRef(opts.modelRef.trim());
    session.modelRef = parsed.raw;
  }
  if (typeof opts?.effort === 'string' && ALLOWED_EFFORTS.has(opts.effort.trim())) {
    session.effort = opts.effort.trim();
  }
  if (typeof opts?.mode === 'string' && ALLOWED_MODES.has(opts.mode.trim())) {
    session.mode = opts.mode.trim();
  }
  if (typeof opts?.title === 'string' && opts.title.trim()) {
    session.title = opts.title.trim().slice(0, 48);
  }
  store.activeSessionId = session.id;
  session.updatedAt = new Date().toISOString();
  saveStore(store);

  return {
    ok: true,
    session,
    state: {
      activeSessionId: store.activeSessionId,
      sessions: store.sessions,
      updatedAt: store.updatedAt,
    },
  };
}

export async function sendChatMessage(opts = {}) {
  const userText = String(opts?.text || opts?.prompt || '').trim();
  if (!userText) {
    throw new Error('消息内容不能为空');
  }

  const store = loadStore();
  const targetId = String(opts?.sessionId || store.activeSessionId || '').trim();
  let session = store.sessions.find((s) => s.id === targetId);
  if (!session) {
    session = makeSessionObject({
      modelRef: opts?.modelRef,
      effort: opts?.effort,
      mode: opts?.mode,
    });
    store.sessions.unshift(session);
  }
  store.activeSessionId = session.id;

  const modelRef = typeof opts?.modelRef === 'string' && opts.modelRef.trim() ? opts.modelRef.trim() : session.modelRef;
  const effort = typeof opts?.effort === 'string' && ALLOWED_EFFORTS.has(opts.effort.trim()) ? opts.effort.trim() : session.effort;
  const mode = typeof opts?.mode === 'string' && ALLOWED_MODES.has(opts.mode.trim()) ? opts.mode.trim() : session.mode;

  const parsed = parseModelRef(modelRef);
  const modelLabel = await resolveModelLabel(parsed);
  session.modelRef = parsed.raw;
  session.effort = effort;
  session.mode = mode;

  const priorMessages = Array.isArray(session.messages) ? [...session.messages] : [];
  const lastAssistant = [...priorMessages].reverse().find((m) => m.role === 'assistant' && !m.error) || null;
  const isFirstTurn = priorMessages.length === 0;

  let result;
  let contextMode = isFirstTurn ? 'fresh' : 'clean_handoff';

  if (parsed.engine === 'workbuddy') {
    const canResumeSameWb =
      Boolean(session.wbSessionId) &&
      session.wbSessionModelRef === parsed.raw &&
      session.wbSessionMode === mode &&
      lastAssistant?.modelRef === parsed.raw;

    const promptToSend = canResumeSameWb
      ? userText
      : buildCleanHistoryPrompt(priorMessages, userText, 8);
    contextMode = canResumeSameWb ? 'resume' : isFirstTurn ? 'fresh' : 'clean_handoff';

    result = await runWorkbuddyCli({
      prompt: promptToSend,
      modelId: parsed.modelId,
      effort,
      mode,
      resumeSessionId: canResumeSameWb ? session.wbSessionId : '',
      cwd: opts?.cwd,
    });

    session.wbSessionId = result.sessionId || '';
    session.wbSessionModelRef = parsed.raw;
    session.wbSessionMode = mode;

    // Record credit consumption into external_providers.mjs if supported
    if (typeof result.creditUsed === 'number' && Number.isFinite(result.creditUsed) && result.creditUsed >= 0) {
      try {
        const ext = await loadExtMod();
        if (typeof ext.recordWorkbuddyCreditUsage === 'function') {
          await ext.recordWorkbuddyCreditUsage(result.creditUsed, parsed.modelId);
        }
      } catch {
        // non-fatal telemetry update
      }
    }
  } else if (parsed.engine === 'ext') {
    contextMode = isFirstTurn ? 'fresh' : 'clean_handoff';
    result = await runExternalTurn({
      providerId: parsed.providerId,
      modelId: parsed.modelId,
      priorMessages,
      userText,
    });
  } else if (parsed.engine === 'codex') {
    const canResumeSameCodex =
      Boolean(session.codexThreadId) &&
      session.codexThreadModelRef === parsed.raw &&
      lastAssistant?.modelRef === parsed.raw;

    const promptToSend = canResumeSameCodex
      ? userText
      : buildCleanHistoryPrompt(priorMessages, userText, 8);
    contextMode = canResumeSameCodex ? 'resume' : isFirstTurn ? 'fresh' : 'clean_handoff';

    result = await runCodexTurn({
      slug: parsed.modelId,
      effort,
      prompt: promptToSend,
      resumeThreadId: canResumeSameCodex ? session.codexThreadId : '',
      cwd: opts?.cwd,
    });

    session.codexThreadId = result.threadId || '';
    session.codexThreadModelRef = parsed.raw;
  } else {
    throw new Error(`未知引擎: ${parsed.engine}`);
  }

  const now = new Date().toISOString();
  if (isFirstTurn || session.title === '新平行对话') {
    const firstLine = userText.replace(/\s+/g, ' ').trim();
    session.title = firstLine.slice(0, 26) + (firstLine.length > 26 ? '…' : '');
  }

  const userMsg = {
    id: `u-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    role: 'user',
    text: userText,
    modelRef: parsed.raw,
    modelLabel,
    createdAt: now,
  };

  const assistantMsg = {
    id: `a-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`,
    role: 'assistant',
    text: stripCotTags(result.answer || ''),
    thinking: String(result.thinking || ''),
    modelRef: parsed.raw,
    modelLabel,
    engine: parsed.engine,
    effort,
    mode,
    creditUsed: typeof result.creditUsed === 'number' ? result.creditUsed : null,
    latencyMs: typeof result.latencyMs === 'number' ? result.latencyMs : null,
    usage: result.usage || null,
    cotStripped: Boolean(result.cotStripped || result.thinking),
    contextMode,
    createdAt: new Date().toISOString(),
  };

  session.messages.push(userMsg, assistantMsg);
  if (session.messages.length > MAX_MESSAGES_PER_SESSION) {
    session.messages = session.messages.slice(-MAX_MESSAGES_PER_SESSION);
  }
  session.updatedAt = assistantMsg.createdAt;

  // Keep active session at the top of the session list
  store.sessions = [session, ...store.sessions.filter((s) => s.id !== session.id)];
  saveStore(store);

  return {
    ok: true,
    message: assistantMsg,
    session,
    state: {
      activeSessionId: store.activeSessionId,
      sessions: store.sessions,
      updatedAt: store.updatedAt,
    },
  };
}
