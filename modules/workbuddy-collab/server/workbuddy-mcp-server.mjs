#!/usr/bin/env node
/**
 * workbuddy-mcp-server.mjs — Official WorkBuddy Code (@tencent-ai/codebuddy-code) CLI MCP Bridge
 *
 * Strictly invokes the user's officially installed `codebuddy` CLI (`--print --output-format json`)
 * using the user's official `/login` session. Zero reverse-proxy, zero credential extraction.
 *
 * Tools:
 *   - workbuddy_status     : Check official CLI path, version, default model, and recent sessions
 *   - workbuddy_ask        : Dispatch a task to WorkBuddy Code CLI (with persistent slot reuse & modes)
 *   - workbuddy_reply      : Continue an existing WorkBuddy session_id via --resume
 *   - workbuddy_search     : Fast web search & synthesis offload using WorkBuddy's membership quota
 *   - workbuddy_set_model  : Persist default WorkBuddy model and reasoning effort
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, '..');
const STATE_DIR = path.join(PLUGIN_ROOT, '.state');
const CONFIG_FILE = path.join(STATE_DIR, 'workbuddy_config.json');
const SESSIONS_FILE = path.join(STATE_DIR, 'workbuddy_sessions.json');
const QUOTA_FILE = path.join(STATE_DIR, 'workbuddy_quota.json');

const ANTI_COT_SYSTEM_GUARDRAIL =
  'You are an isolated WorkBuddy sub-agent returning results to a parent AI orchestrator. Output ONLY concise final conclusions, verified facts, source URLs, or minimal code diffs. NEVER output chain-of-thought, <think>/<thought>/<reasoning>/<analysis> blocks, internal deliberation, or self-talk.';

const WORKBUDDY_MODEL_CATALOG = [
  // Featured 6 flagship models (curated for daily coding, reasoning, long-context & web search)
  { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', vendor: 'DeepSeek', creditRate: '~0.11x', creditBadge: '省分主力', desc: '极速省分 · 联网搜索/快写/总结首选（实测 ~0.2 积分/次）', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', vendor: 'DeepSeek', creditRate: '~0.5x', creditBadge: '最新推理', desc: '最新 DeepSeek 深度推理旗舰 · 复杂代码与分析', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro', vendor: 'Kimi', creditRate: '~1.2-1.6x', creditBadge: '长文旗舰', desc: '超长上下文理解与多文档深度综合', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'kimi-k3.1-pro-highspeed', label: 'Kimi K3.1 Pro 极速', vendor: 'Kimi', creditRate: '~1.6-2.0x', creditBadge: '高倍极速', desc: 'Kimi K3.1 高吞吐极速版 · 响应更快但倍率较高', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'glm-5.4', label: 'GLM-5.4', vendor: '智谱', creditRate: '~0.7-1.0x', creditBadge: '中文旗舰', desc: '智谱最新旗舰 · 中文写作与结构化工程均衡', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'hy4flash-free', label: '混元 Hy4 Flash (限免)', vendor: '腾讯混元', creditRate: '0x', creditBadge: '0 积分限免', desc: '官方限免零积分消耗 · 日常轻量任务随便跑', featured: true, efforts: ['low', 'medium', 'high'] },
  // Extra 14 models (collapsible secondary drawer)
  { id: 'minimax-m4', label: 'MiniMax M4', vendor: 'MiniMax', creditRate: '~0.4x', creditBadge: '扩展', desc: 'MiniMax M4 通用均衡模型', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'step-5', label: 'Step-5', vendor: '阶跃星辰', creditRate: '~0.5x', creditBadge: '扩展', desc: 'Step-5 推理与通用模型', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'mimo-v2.6-pro', label: 'MiMo V2.6 Pro', vendor: 'MiMo', creditRate: '~0.5x', creditBadge: '扩展', desc: 'MiMo V2.6 Pro 逻辑与代码模型', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'hy4std', label: '混元 Hy4 标准版', vendor: '腾讯混元', creditRate: '~0.3x', creditBadge: '扩展', desc: '腾讯混元标准版', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'hy4flash', label: '混元 Hy4 Flash', vendor: '腾讯混元', creditRate: '~0.1x', creditBadge: '扩展', desc: '腾讯混元轻量高速版', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'glm-5.3', label: 'GLM-5.3', vendor: '智谱', creditRate: '~0.6x', creditBadge: '扩展', desc: '智谱 GLM-5.3', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'glm-5.3-flash', label: 'GLM-5.3 Flash', vendor: '智谱', creditRate: '~0.15x', creditBadge: '扩展', desc: '智谱 GLM-5.3 轻量高速版', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'glm-5.3-flashx', label: 'GLM-5.3 FlashX', vendor: '智谱', creditRate: '~0.15x', creditBadge: '扩展', desc: '智谱 GLM-5.3 FlashX', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'glm-5.2', label: 'GLM-5.2', vendor: '智谱', creditRate: '~0.5x', creditBadge: '扩展', desc: '智谱 GLM-5.2', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'kimi-k3-2', label: 'Kimi K3-2', vendor: 'Kimi', creditRate: '~1.0x', creditBadge: '扩展', desc: 'Kimi K3-2 标准版', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'kimi-k2.8-preview', label: 'Kimi K2.8 Preview', vendor: 'Kimi', creditRate: '~0.8x', creditBadge: '扩展', desc: 'Kimi K2.8 预览版', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'minimax-m3.1-flash', label: 'MiniMax M3.1 Flash', vendor: 'MiniMax', creditRate: '~0.15x', creditBadge: '扩展', desc: 'MiniMax 轻量高速版', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'minimax-m3-pay', label: 'MiniMax M3 Pay', vendor: 'MiniMax', creditRate: '~0.4x', creditBadge: '扩展', desc: 'MiniMax M3 付费档', featured: false, efforts: ['low', 'medium', 'high'] },
  { id: 'space-bunny', label: 'Space Bunny', vendor: '实验', creditRate: '实验', creditBadge: '实验', desc: 'WorkBuddy 实验性预览模型', featured: false, efforts: ['low', 'medium', 'high'] },
];

const SUPPORTED_MODELS = WORKBUDDY_MODEL_CATALOG.map((m) => m.id);
const LEGACY_MODEL_MIGRATION = {
  'default-model': 'deepseek-v4-pro',
  'balanced-model': 'deepseek-v4-pro',
  'primary-model': 'deepseek-v4-pro',
  'deep-model': 'deepseek-v4-pro',
  'fast-model': 'deepseek-v4.1-flash',
  'kimi-k3': 'kimi-k3.1-pro',
  'minimax-m3': 'minimax-m4',
};

const SUPPORTED_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const STRIPPED_EXTERNAL_KEY_VARS = [
  'OPENAI_API_KEY',
  'OPENAI_BASE_URL',
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_BASE_URL',
  'GEMINI_API_KEY',
  'DEEPSEEK_API_KEY',
];

function ensureStateDir() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
}

function getLocalMonthKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getNextMonthResetIso(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0).toISOString();
}

function round1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function round3(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

function writeJsonAtomic(filePath, data) {
  ensureStateDir();
  const payload = JSON.stringify(data, null, 2) + '\n';
  const tmp = `${filePath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, payload, 'utf8');
    fs.renameSync(tmp, filePath);
  } catch {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    fs.writeFileSync(filePath, payload, 'utf8');
  }
}

function computeQuotaSummary(raw) {
  const calibrated = Boolean(raw.calibrated) && typeof raw.monthlyBase === 'number' && Number.isFinite(raw.monthlyBase) && raw.monthlyBase > 0;
  const planLabel = String(raw.planLabel || '').trim() || (calibrated ? '会员积分' : '未校准');
  const monthlyBase = calibrated ? Math.max(0, round2(raw.monthlyBase)) : null;
  const checkinBonus = Math.max(0, round2(raw.checkinBonus));
  const usedBase = Math.max(0, round2(raw.usedBase));
  const trackedUsed = Math.max(0, round3(raw.trackedUsed));
  const monthlyTotal = calibrated ? Math.max(0, round2(monthlyBase + checkinBonus)) : null;
  const usedTotal = Math.max(0, round2(usedBase + trackedUsed));
  const remaining = calibrated ? Math.max(0, round2(monthlyTotal - usedTotal)) : null;
  const remainingPercent =
    calibrated && monthlyTotal > 0 ? Math.min(100, Math.max(0, round1((remaining / monthlyTotal) * 100))) : null;
  return {
    monthKey: raw.monthKey || getLocalMonthKey(),
    planLabel,
    monthlyBase,
    checkinBonus,
    monthlyTotal,
    usedBase,
    trackedUsed,
    usedTotal,
    remaining,
    remainingPercent,
    resetTimeIso: getNextMonthResetIso(),
    calibrated,
    updatedAt: raw.updatedAt || new Date().toISOString(),
  };
}

function loadRawQuotaLedger() {
  const currentMonth = getLocalMonthKey();
  const defaults = {
    monthKey: currentMonth,
    planLabel: '',
    monthlyBase: null,
    checkinBonus: 0,
    usedBase: 0,
    trackedUsed: 0,
    calibrated: false,
    updatedAt: new Date().toISOString(),
  };
  let parsed = null;
  try {
    if (fs.existsSync(QUOTA_FILE)) {
      parsed = JSON.parse(fs.readFileSync(QUOTA_FILE, 'utf8').replace(/^\uFEFF/, ''));
    }
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== 'object') {
    return defaults;
  }
  const planLabel = typeof parsed.planLabel === 'string' ? parsed.planLabel.trim() : '';
  const hasRealBase = typeof parsed.monthlyBase === 'number' && Number.isFinite(parsed.monthlyBase) && parsed.monthlyBase > 0;
  const calibrated = Boolean(parsed.calibrated) && hasRealBase;
  const monthlyBase = calibrated ? round2(parsed.monthlyBase) : null;

  if (parsed.monthKey !== currentMonth) {
    const rolled = {
      monthKey: currentMonth,
      planLabel,
      monthlyBase,
      checkinBonus: 0,
      usedBase: 0,
      trackedUsed: 0,
      calibrated,
      updatedAt: new Date().toISOString(),
    };
    try {
      writeJsonAtomic(QUOTA_FILE, rolled);
    } catch {}
    return rolled;
  }

  return {
    monthKey: currentMonth,
    planLabel,
    monthlyBase,
    checkinBonus:
      typeof parsed.checkinBonus === 'number' && Number.isFinite(parsed.checkinBonus) && parsed.checkinBonus >= 0
        ? round2(parsed.checkinBonus)
        : 0,
    usedBase:
      typeof parsed.usedBase === 'number' && Number.isFinite(parsed.usedBase) && parsed.usedBase >= 0
        ? round2(parsed.usedBase)
        : 0,
    trackedUsed:
      typeof parsed.trackedUsed === 'number' && Number.isFinite(parsed.trackedUsed) && parsed.trackedUsed >= 0
        ? round3(parsed.trackedUsed)
        : 0,
    calibrated,
    updatedAt: typeof parsed.updatedAt === 'string' && parsed.updatedAt ? parsed.updatedAt : new Date().toISOString(),
  };
}

function getMonthlyQuotaSummary() {
  return computeQuotaSummary(loadRawQuotaLedger());
}

function recordMonthlyQuotaUsage(creditUsed) {
  if (typeof creditUsed !== 'number' || !Number.isFinite(creditUsed) || creditUsed < 0) {
    return getMonthlyQuotaSummary();
  }
  const raw = loadRawQuotaLedger();
  const next = {
    ...raw,
    trackedUsed: round3((Number(raw.trackedUsed) || 0) + creditUsed),
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(QUOTA_FILE, next);
  return computeQuotaSummary(next);
}

/**
 * Deterministic Anti-CoT-Contamination sanitizer.
 * Strips all XML reasoning tags (including unclosed trailing tags) and leading
 * Chinese/English chain-of-thought preambles so sub-agent reasoning NEVER leaks
 * into high-IQ parent models (Claude/Gemini).
 */
function stripReasoningAndContamination(text) {
  let s = String(text ?? '');
  if (!s) return '';

  // 1. Strip all closed <think>, <thought>, <reasoning>, <analysis> blocks (case-insensitive)
  s = s.replace(/<(think|thought|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  // 2. Strip any unclosed opening reasoning tag through end of string
  s = s.replace(/<(think|thought|reasoning|analysis)\b[^>]*>[\s\S]*$/gi, '');

  // 3. Strip any orphaned closing reasoning tags
  s = s.replace(/<\/(think|thought|reasoning|analysis)>/gi, '');

  s = s.trim();

  // 4. Strip leading `思考过程[:：]` / `Reasoning:` preamble blocks followed by blank line or final-answer marker
  const preambleLabel = '(?:思考过程|推理过程|思维链|Reasoning(?:\\s+Process)?|Thinking(?:\\s+Process)?|Chain\\s+of\\s+Thought)';
  const finalLabel = '(?:最终答案|最终结论|最终回答|结论|回答|Final\\s+Answer|Answer)';

  // 4a. Preamble directly followed by an explicit final-answer marker
  const directFinalRe = new RegExp(
    `^${preambleLabel}\\s*[:：][\\s\\S]*?\\r?\\n\\s*${finalLabel}\\s*[:：]\\s*`,
    'i'
  );
  if (directFinalRe.test(s)) {
    s = s.replace(directFinalRe, '').trim();
  }

  // 4b. Preamble paragraph(s) separated from the final answer by a blank line
  const blankSepRe = new RegExp(
    `^${preambleLabel}\\s*[:：][^\\n]*(?:\\r?\\n(?!\\r?\\n)[^\\n]*)*(?:\\r?\\n\\s*\\r?\\n)+`,
    'i'
  );
  while (blankSepRe.test(s)) {
    const next = s.replace(blankSepRe, '').trim();
    if (!next || next === s) break;
    s = next;
  }

  // Normalize excessive blank lines
  s = s.replace(/\n{3,}/g, '\n\n').trim();
  return s;
}

function extractTextFromContentBlocks(blocks) {
  if (!Array.isArray(blocks)) return '';
  const parts = [];
  for (const b of blocks) {
    if (!b || typeof b !== 'object') continue;
    const bType = String(b.type || '').toLowerCase();
    if (bType === 'reasoning' || bType === 'thinking' || bType === 'redacted_thinking' || bType === 'thought') {
      continue;
    }
    if (bType === 'output_text' || bType === 'text' || (!bType && typeof b.text === 'string')) {
      const t = typeof b.text === 'string' ? b.text : typeof b.content === 'string' ? b.content : '';
      if (t) parts.push(t);
    }
  }
  return parts.join('\n').trim();
}

function extractSafeOutputFromParsedEvents(parsed) {
  const arr = Array.isArray(parsed) ? parsed : parsed && typeof parsed === 'object' ? [parsed] : [];
  const nonReasoning = arr.filter((ev) => ev && typeof ev === 'object' && String(ev.type || '').toLowerCase() !== 'reasoning');
  const resultObj = [...nonReasoning].reverse().find((ev) => ev.type === 'result') || null;

  let extracted = '';
  if (resultObj) {
    if (typeof resultObj.result === 'string' && resultObj.result.trim()) {
      extracted = resultObj.result;
    } else if (Array.isArray(resultObj.content)) {
      extracted = extractTextFromContentBlocks(resultObj.content);
    } else if (Array.isArray(resultObj.message?.content)) {
      extracted = extractTextFromContentBlocks(resultObj.message.content);
    }
  }

  if (!extracted) {
    // Fallback strictly to message/assistant output_text blocks (NEVER reasoning events)
    const msgTexts = [];
    for (const ev of nonReasoning) {
      const evType = String(ev.type || '').toLowerCase();
      if (evType === 'message' || evType === 'assistant') {
        const blockText = extractTextFromContentBlocks(ev.content || ev.message?.content);
        if (blockText) {
          msgTexts.push(blockText);
        } else if (typeof ev.message?.content === 'string' && ev.message.content.trim()) {
          msgTexts.push(ev.message.content.trim());
        }
      }
    }
    if (msgTexts.length > 0) {
      extracted = msgTexts[msgTexts.length - 1];
    }
  }

  if (!extracted && !Array.isArray(parsed) && parsed && typeof parsed === 'object') {
    const pType = String(parsed.type || '').toLowerCase();
    if (pType !== 'reasoning') {
      if (typeof parsed.result === 'string') extracted = parsed.result;
      else if (typeof parsed.text === 'string') extracted = parsed.text;
    }
  }

  return {
    resultObj: resultObj || nonReasoning[nonReasoning.length - 1] || null,
    text: stripReasoningAndContamination(extracted),
  };
}

function normalizeModelId(raw, fallback) {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  if (LEGACY_MODEL_MIGRATION[s]) return LEGACY_MODEL_MIGRATION[s];
  return s;
}

function loadConfig() {
  const defaults = {
    defaultModel: 'deepseek-v4-pro',
    searchModel: 'deepseek-v4.1-flash',
    defaultEffort: 'medium',
  };
  try {
    if (!fs.existsSync(CONFIG_FILE)) return defaults;
    const parsed = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
    const merged = { ...defaults, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    merged.defaultModel = normalizeModelId(merged.defaultModel, defaults.defaultModel);
    merged.searchModel = normalizeModelId(merged.searchModel, defaults.searchModel);
    if (!SUPPORTED_EFFORTS.includes(merged.defaultEffort)) merged.defaultEffort = defaults.defaultEffort;
    return merged;
  } catch {
    return defaults;
  }
}

function saveConfig(patch) {
  ensureStateDir();
  const next = { ...loadConfig(), ...patch, updatedAt: new Date().toISOString() };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

function loadSessions() {
  const emptyTelemetry = { totalCreditsUsed: 0, totalCalls: 0, lastCreditUsed: null, lastModel: '', byModel: {} };
  try {
    if (!fs.existsSync(SESSIONS_FILE)) return { slots: {}, recent: [], telemetry: emptyTelemetry };
    const parsed = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    return {
      slots: parsed?.slots && typeof parsed.slots === 'object' ? parsed.slots : {},
      recent: Array.isArray(parsed?.recent) ? parsed.recent : [],
      telemetry: {
        ...emptyTelemetry,
        ...(parsed?.telemetry && typeof parsed.telemetry === 'object' ? parsed.telemetry : {}),
        byModel: parsed?.telemetry?.byModel && typeof parsed.telemetry.byModel === 'object' ? parsed.telemetry.byModel : {},
      },
    };
  } catch {
    return { slots: {}, recent: [], telemetry: emptyTelemetry };
  }
}

function saveSessions(data) {
  ensureStateDir();
  const trimmed = {
    slots: data.slots || {},
    recent: (data.recent || []).slice(0, 25),
    telemetry: data.telemetry || { totalCreditsUsed: 0, totalCalls: 0, lastCreditUsed: null, lastModel: '', byModel: {} },
  };
  fs.writeFileSync(SESSIONS_FILE, JSON.stringify(trimmed, null, 2) + '\n', 'utf8');
}

function recordTelemetry(sessions, { model, creditUsed }) {
  const t = sessions.telemetry || { totalCreditsUsed: 0, totalCalls: 0, lastCreditUsed: null, lastModel: '', byModel: {} };
  t.totalCalls = (Number(t.totalCalls) || 0) + 1;
  t.lastModel = model || t.lastModel || '';
  if (typeof creditUsed === 'number' && Number.isFinite(creditUsed) && creditUsed >= 0) {
    t.totalCreditsUsed = Math.round(((Number(t.totalCreditsUsed) || 0) + creditUsed) * 1000) / 1000;
    t.lastCreditUsed = Math.round(creditUsed * 1000) / 1000;
    if (model) {
      const prev = t.byModel[model] || { calls: 0, credits: 0 };
      t.byModel[model] = {
        calls: (Number(prev.calls) || 0) + 1,
        credits: Math.round(((Number(prev.credits) || 0) + creditUsed) * 1000) / 1000,
      };
    }
  }
  sessions.telemetry = t;
}

function extractCreditFromParsedEvents(parsed) {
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

function discoverOfficialCodebuddyBinary() {
  // 1. Direct Node entrypoint inside global npm prefix on Windows (avoids cmd.exe quoting quirks & window flashes)
  if (process.platform === 'win32') {
    const candidates = [
      process.env.APPDATA
        ? path.join(process.env.APPDATA, 'npm', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy')
        : null,
      path.join(os.homedir(), 'AppData', 'Roaming', 'npm', 'node_modules', '@tencent-ai', 'codebuddy-code', 'bin', 'codebuddy'),
    ].filter(Boolean);
    for (const scriptPath of candidates) {
      if (fs.existsSync(scriptPath)) {
        return { kind: 'node-script', command: process.execPath, prefixArgs: [scriptPath], displayPath: scriptPath };
      }
    }
  }

  // 2. Standard PATH lookup (macOS / Linux / Windows native install)
  try {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which';
    const out = execFileSync(finder, ['codebuddy'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) {
      return { kind: 'binary', command: first, prefixArgs: [], displayPath: first };
    }
  } catch {
    // not found on PATH
  }
  return null;
}

function buildCleanEnv() {
  const env = { ...process.env };
  for (const k of STRIPPED_EXTERNAL_KEY_VARS) {
    delete env[k];
  }
  env.NO_COLOR = '1';
  // Prevent background auto-updater from swapping npm files mid-command
  env.DISABLE_AUTOUPDATER = '1';
  env.CODEBUDDY_DISABLE_AUTOUPDATE = '1';
  return env;
}

function probeVersion(bin) {
  if (!bin) return null;
  try {
    const out = execFileSync(bin.command, [...bin.prefixArgs, '--version'], {
      encoding: 'utf8',
      timeout: 8000,
      windowsHide: true,
      env: buildCleanEnv(),
    });
    return out.trim().split(/\r?\n/).pop() || null;
  } catch {
    return null;
  }
}

function runCodebuddyCli({ prompt, cwd, model, effort, mode, resumeSessionId, jsonSchema, maxTurns, timeoutSeconds }) {
  return new Promise((resolve, reject) => {
    const bin = discoverOfficialCodebuddyBinary();
    if (!bin) {
      reject(
        new Error(
          '未检测到官方 WorkBuddy Code CLI（codebuddy）。请先运行: npm install -g @tencent-ai/codebuddy-code，然后执行 codebuddy 完成官方 /login 登录。'
        )
      );
      return;
    }

    const cliArgs = [...bin.prefixArgs, '-p', '--output-format', 'json'];
    if (model) cliArgs.push('--model', model);
    if (effort && SUPPORTED_EFFORTS.includes(effort)) cliArgs.push('--effort', effort);
    if (resumeSessionId) cliArgs.push('--resume', resumeSessionId);
    cliArgs.push('--append-system-prompt', ANTI_COT_SYSTEM_GUARDRAIL);
    if (jsonSchema) {
      cliArgs.push('--json-schema', typeof jsonSchema === 'string' ? jsonSchema : JSON.stringify(jsonSchema));
    }
    if (Number.isInteger(maxTurns) && maxTurns > 0) {
      cliArgs.push('--max-turns', String(maxTurns));
    }

    // Mode-scoped official tool permissions (safe defaults)
    const m = String(mode || 'read_only').toLowerCase();
    if (m === 'pure_llm') {
      cliArgs.push('--tools', '', '--permission-mode', 'dontAsk');
    } else if (m === 'web_search') {
      cliArgs.push('--tools', 'WebSearch,WebFetch', '--permission-mode', 'dontAsk');
    } else if (m === 'workspace_write') {
      cliArgs.push('--permission-mode', 'acceptEdits');
    } else {
      // read_only default
      cliArgs.push('--tools', 'Read,Grep,Glob,WebSearch,WebFetch', '--permission-mode', 'dontAsk');
    }

    cliArgs.push(String(prompt || ''));

    const workDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    const child = spawn(bin.command, cliArgs, {
      cwd: workDir,
      env: buildCleanEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdout = '';
    let stderr = '';
    const limitMs = Math.max(15, Math.min(240, Number(timeoutSeconds) || 120)) * 1000;
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      reject(new Error(`WorkBuddy CLI timed out after ${Math.round(limitMs / 1000)}s`));
    }, limitMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const rawOut = stdout.trim();
      const rawErr = stderr.trim();
      const combined = `${rawOut}\n${rawErr}`;

      if (/Authentication required|Please use \/login|not logged in/i.test(combined)) {
        reject(
          new Error(
            'WorkBuddy Code CLI 尚未登录官方账号。请在终端运行 `codebuddy` 并输入 `/login` 完成一次性官方扫码/账号登录，登录后后台桥接将永久免重复授权！'
          )
        );
        return;
      }

      // Parse JSON output from `codebuddy -p --output-format json`
      let parsed = null;
      try {
        parsed = JSON.parse(rawOut);
      } catch {
        // Fallback: try parsing last JSON line/object
        const idx = rawOut.lastIndexOf('{');
        if (idx >= 0) {
          try {
            parsed = JSON.parse(rawOut.slice(idx));
          } catch {}
        }
      }

      const extracted = parsed ? extractSafeOutputFromParsedEvents(parsed) : null;
      const resultObj = extracted?.resultObj || null;

      if (resultObj && typeof resultObj === 'object') {
        const cleanText = extracted.text;
        const isAuthEmpty =
          !cleanText &&
          resultObj.duration_api_ms === 0 &&
          (!resultObj.usage || (resultObj.usage.input_tokens === 0 && resultObj.usage.output_tokens === 0));
        if (isAuthEmpty) {
          reject(
            new Error(
              'WorkBuddy Code CLI 返回空结果且未发起模型请求（大概率尚未完成官方 `/login` 登录）。请在终端运行 `codebuddy` 并执行 `/login` 登录你的 WorkBuddy 会员账号后再试。'
            )
          );
          return;
        }
        const creditUsed = extractCreditFromParsedEvents(parsed);
        resolve({
          exitCode: code ?? 0,
          isError: Boolean(resultObj.is_error || (code && code !== 0)),
          text: cleanText || (resultObj.is_error ? stripReasoningAndContamination(rawErr) : ''),
          cotSanitized: true,
          sessionId: resultObj.session_id || resumeSessionId || '',
          durationMs: resultObj.duration_ms ?? null,
          usage: resultObj.usage || null,
          creditUsed,
          numTurns: resultObj.num_turns ?? 1,
        });
        return;
      }

      if (code && code !== 0) {
        reject(new Error(`WorkBuddy CLI exited with ${code}: ${(rawErr || rawOut).slice(0, 400)}`));
        return;
      }
      resolve({
        exitCode: 0,
        isError: false,
        text: stripReasoningAndContamination(rawOut || rawErr),
        cotSanitized: true,
        sessionId: resumeSessionId || '',
        durationMs: null,
        usage: null,
        creditUsed: null,
        numTurns: 1,
      });
    });
  });
}

const TOOLS = [
  {
    name: 'workbuddy_status',
    description:
      'Inspect official WorkBuddy Code CLI (@tencent-ai/codebuddy-code) installation, version, configured default models, and recent background sessions.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'workbuddy_ask',
    description:
      'Delegate a task in the background to the official local WorkBuddy Code CLI (using your own logged-in WorkBuddy membership, zero reverse-proxy). Supports persistent slot session reuse, model selection, and safe tool modes.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Prompt / Task Contract to send to WorkBuddy Code CLI.' },
        cwd: { type: 'string', description: 'Optional working directory.' },
        model: {
          type: 'string',
          description: `Optional WorkBuddy model (${SUPPORTED_MODELS.join(', ')}).`,
        },
        effort: {
          type: 'string',
          enum: SUPPORTED_EFFORTS,
          description: 'Optional reasoning effort level.',
        },
        mode: {
          type: 'string',
          enum: ['read_only', 'web_search', 'pure_llm', 'workspace_write'],
          description: 'Tool permission mode (default: read_only).',
        },
        slot: {
          type: 'string',
          description: 'Optional persistent slot name (e.g. "web-research", "helper") to resume warm WorkBuddy sessions up to max_turns.',
        },
        fresh: { type: 'boolean', description: 'Force a brand-new session instead of reusing slot.' },
        max_turns: { type: 'number', description: 'Max slot reuse turns before auto-rotating (default 6).' },
        json_schema: { type: 'object', description: 'Optional JSON Schema for structured output.' },
        timeout_seconds: { type: 'number', description: 'Timeout in seconds (default 120).' },
        title: { type: 'string', description: 'Short task title for session history.' },
      },
      required: ['prompt'],
    },
  },
  {
    name: 'workbuddy_reply',
    description: 'Continue an existing WorkBuddy Code CLI background session by session_id (--resume).',
    inputSchema: {
      type: 'object',
      properties: {
        session_id: { type: 'string', description: 'Existing WorkBuddy session_id.' },
        prompt: { type: 'string', description: 'Follow-up message.' },
        cwd: { type: 'string' },
        model: { type: 'string' },
        effort: { type: 'string', enum: SUPPORTED_EFFORTS },
        mode: { type: 'string', enum: ['read_only', 'web_search', 'pure_llm', 'workspace_write'] },
        timeout_seconds: { type: 'number' },
      },
      required: ['session_id', 'prompt'],
    },
  },
  {
    name: 'workbuddy_search',
    description:
      'Offload online web search, documentation lookup, and synthesis directly to your WorkBuddy Code membership in read-only WebSearch/WebFetch mode.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search topic, question, or research brief.' },
        model: { type: 'string', description: 'Optional model override (defaults to configured searchModel, e.g. fast-model or kimi-k3).' },
        timeout_seconds: { type: 'number' },
      },
      required: ['query'],
    },
  },
  {
    name: 'workbuddy_set_model',
    description: 'Set default WorkBuddy Code CLI model, web-search model, and reasoning effort.',
    inputSchema: {
      type: 'object',
      properties: {
        default_model: { type: 'string' },
        search_model: { type: 'string' },
        default_effort: { type: 'string', enum: SUPPORTED_EFFORTS },
      },
    },
  },
];

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function toolResult(text, structuredContent, isError = false) {
  const res = { content: [{ type: 'text', text }], isError };
  if (structuredContent && typeof structuredContent === 'object') {
    res.structuredContent = structuredContent;
  }
  return res;
}

async function handleTool(name, args) {
  const a = args && typeof args === 'object' ? args : {};
  const cfg = loadConfig();

  if (name === 'workbuddy_status') {
    const bin = discoverOfficialCodebuddyBinary();
    const version = probeVersion(bin);
    const sessions = loadSessions();
    const quota = getMonthlyQuotaSummary();
    const info = {
      installed: Boolean(bin),
      binaryPath: bin?.displayPath || null,
      version,
      cotIsolation: true,
      config: cfg,
      quota,
      supportedModels: SUPPORTED_MODELS,
      activeSlots: Object.keys(sessions.slots).length,
      recentSessions: sessions.recent.slice(0, 6),
    };
    const lines = [
      `WorkBuddy Code CLI 官方桥接状态`,
      `• 安装状态: ${bin ? `已安装 (${version || 'unknown'})` : '未找到 (运行 npm install -g @tencent-ai/codebuddy-code)'}`,
      `• 官方入口: ${bin?.displayPath || 'n/a'}`,
      `• CoT 隔离防污染: ON（自动剥离 <think>/reasoning，仅透传精简结论）`,
      `• 默认模型: ${cfg.defaultModel} · 联网搜索模型: ${cfg.searchModel} · 推理档位: ${cfg.defaultEffort}`,
      `• 本月会员积分 (${quota.planLabel} · ${quota.monthKey}): 剩余 ${quota.remaining} / 本月总额 ${quota.monthlyTotal} (${quota.remainingPercent}%) · 已用 ${quota.usedTotal} (基准 ${quota.usedBase} + 本机追踪 ${quota.trackedUsed} · 签到加成 +${quota.checkinBonus})`,
      `• 支持模型: ${SUPPORTED_MODELS.join(', ')}`,
      `• 登录提示: 首次使用请在终端执行 \`codebuddy\` → \`/login\` 完成官方会员登录。`,
    ];
    return toolResult(lines.join('\n'), info, false);
  }

  if (name === 'workbuddy_set_model') {
    const patch = {};
    if (typeof a.default_model === 'string' && a.default_model.trim()) patch.defaultModel = a.default_model.trim();
    if (typeof a.search_model === 'string' && a.search_model.trim()) patch.searchModel = a.search_model.trim();
    if (typeof a.default_effort === 'string' && SUPPORTED_EFFORTS.includes(a.default_effort)) {
      patch.defaultEffort = a.default_effort;
    }
    const updated = saveConfig(patch);
    return toolResult(`WorkBuddy 默认配置已更新: ${JSON.stringify(updated)}`, updated, false);
  }

  if (name === 'workbuddy_search') {
    const query = String(a.query || '').trim();
    if (!query) return toolResult('workbuddy_search: 缺少 query 参数', null, true);
    const model = normalizeModelId(a.model || cfg.searchModel, 'deepseek-v4.1-flash');
    const searchPrompt = [
      '请使用官方联网搜索/网页抓取工具完成以下检索与整理任务，返回简洁、有来源 URL 支撑的结构化中文结论（严禁编造链接）：',
      '',
      query,
    ].join('\n');
    const out = await runCodebuddyCli({
      prompt: searchPrompt,
      model,
      effort: 'low',
      mode: 'web_search',
      timeoutSeconds: a.timeout_seconds || 120,
    });
    const sessions = loadSessions();
    recordTelemetry(sessions, { model, creditUsed: out.creditUsed });
    if (typeof out.creditUsed === 'number' && Number.isFinite(out.creditUsed) && out.creditUsed >= 0) {
      recordMonthlyQuotaUsage(out.creditUsed);
    }
    sessions.recent.unshift({
      session_id: out.sessionId,
      title: `Search: ${query.slice(0, 50)}`,
      model,
      mode: 'web_search',
      duration_ms: out.durationMs,
      credit_used: out.creditUsed,
      updated_at: new Date().toISOString(),
    });
    saveSessions(sessions);
    const sanitizedText = stripReasoningAndContamination(out.text);
    const structured = { ...out, text: sanitizedText, cotSanitized: true };
    return toolResult(
      `[WorkBuddy Sub-Agent · ${model} · CoT已剥离 · web_search${out.creditUsed !== null && out.creditUsed !== undefined ? ` · ${out.creditUsed} 积分` : ''}${out.durationMs ? ` · ${out.durationMs}ms` : ''}]\n\n${sanitizedText}`,
      structured,
      out.isError
    );
  }

  if (name === 'workbuddy_ask' || name === 'workbuddy_reply') {
    const prompt = String(a.prompt || '').trim();
    if (!prompt) return toolResult(`${name}: 缺少 prompt 参数`, null, true);
    const model = normalizeModelId(a.model || cfg.defaultModel, 'deepseek-v4-pro');
    const effort = String(a.effort || cfg.defaultEffort || 'medium').trim();
    const mode = String(a.mode || 'read_only').trim();
    const maxSlotTurns = Number(a.max_turns) || 6;

    const sessions = loadSessions();
    let resumeId = name === 'workbuddy_reply' ? String(a.session_id || '').trim() : '';
    const slotName = typeof a.slot === 'string' ? a.slot.trim().toLowerCase() : '';
    const slotKey = slotName ? `${a.cwd || process.cwd()}::${slotName}::${mode}` : '';

    if (name === 'workbuddy_ask' && slotKey && !a.fresh) {
      const prev = sessions.slots[slotKey];
      if (prev && prev.session_id && (prev.turns || 0) < maxSlotTurns) {
        resumeId = prev.session_id;
      }
    }

    const out = await runCodebuddyCli({
      prompt,
      cwd: a.cwd,
      model,
      effort,
      mode,
      resumeSessionId: resumeId || undefined,
      jsonSchema: a.json_schema,
      timeoutSeconds: a.timeout_seconds || 150,
    });

    const nowIso = new Date().toISOString();
    recordTelemetry(sessions, { model, creditUsed: out.creditUsed });
    if (typeof out.creditUsed === 'number' && Number.isFinite(out.creditUsed) && out.creditUsed >= 0) {
      recordMonthlyQuotaUsage(out.creditUsed);
    }
    if (slotKey && out.sessionId) {
      const prevTurns = resumeId && sessions.slots[slotKey]?.session_id === resumeId ? sessions.slots[slotKey].turns || 0 : 0;
      sessions.slots[slotKey] = {
        session_id: out.sessionId,
        model,
        mode,
        turns: prevTurns + 1,
        updated_at: nowIso,
      };
    }
    if (out.sessionId) {
      sessions.recent = sessions.recent.filter((r) => r.session_id !== out.sessionId);
      sessions.recent.unshift({
        session_id: out.sessionId,
        title: String(a.title || prompt.slice(0, 56)),
        model,
        mode,
        duration_ms: out.durationMs,
        credit_used: out.creditUsed,
        updated_at: nowIso,
      });
    }
    saveSessions(sessions);

    const sanitizedText = stripReasoningAndContamination(out.text);
    const structured = { ...out, text: sanitizedText, cotSanitized: true };
    const header = `[WorkBuddy Sub-Agent · ${model} · CoT已剥离 · ${mode}${out.creditUsed !== null && out.creditUsed !== undefined ? ` · ${out.creditUsed} 积分` : ''}${out.sessionId ? ` · session=${out.sessionId.slice(0, 8)}` : ''}${out.durationMs ? ` · ${out.durationMs}ms` : ''}]`;
    return toolResult(`${header}\n\n${sanitizedText}`, structured, out.isError);
  }

  return toolResult(`Unknown tool: ${name}`, null, true);
}

async function handleRequest(req) {
  if (!req || typeof req !== 'object') return;
  const { id, method, params } = req;
  if (id === undefined || id === null) return;

  try {
    if (method === 'initialize') {
      send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params?.protocolVersion || '2025-03-26',
          capabilities: { tools: {} },
          serverInfo: { name: 'workbuddy-bridge', version: '1.0.0' },
        },
      });
      return;
    }
    if (method === 'ping') {
      send({ jsonrpc: '2.0', id, result: {} });
      return;
    }
    if (method === 'tools/list') {
      send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      return;
    }
    if (method === 'tools/call') {
      const result = await handleTool(params?.name, params?.arguments || {});
      send({ jsonrpc: '2.0', id, result });
      return;
    }
    send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
  } catch (err) {
    send({
      jsonrpc: '2.0',
      id,
      result: toolResult(`WorkBuddy Bridge 错误: ${err?.message || String(err)}`, null, true),
    });
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let queue = Promise.resolve();
rl.on('line', (line) => {
  const t = line.trim();
  if (!t) return;
  let req;
  try {
    req = JSON.parse(t);
  } catch {
    return;
  }
  queue = queue.then(() => handleRequest(req));
});
