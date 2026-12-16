#!/usr/bin/env node
/**
 * Unified Tri-Model Usage & Codex Plus Guard Engine (v3.0)
 *
 * Aggregates real-time Models & Usage across:
 *   1. Google Gemini 4 (Antigravity LanguageServer GetUserStatus)
 *   2. Anthropic Claude Opus/Sonnet 5.5 (Antigravity LanguageServer GetUserStatus)
 *   3. OpenAI Codex (Local ChatGPT Plus Subscription OAuth + 5h/7d rate_limits)
 *
 * Enforces Zero-API-Billing / Zero-Secret-Leakage invariants:
 *   - NEVER reads, logs, or emits raw OAuth tokens or API keys.
 *   - Persists atomic `.state/usage_snapshot.json` and `.state/codex_plus_lock.json`
 *     for Sidecar, MCP App, Codex MCP Bridge, PowerShell CLI, and Top-Right WPF HUD.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const PLAN_EXEC_ROOT = path.resolve(__dirname, '..');
export const STATE_DIR = process.env.TODO_STATE_DIR
  ? path.resolve(process.env.TODO_STATE_DIR)
  : path.join(PLAN_EXEC_ROOT, '.state');

fs.mkdirSync(STATE_DIR, { recursive: true });

export const SNAPSHOT_FILE = path.join(STATE_DIR, 'usage_snapshot.json');
export const PLUS_LOCK_FILE = path.join(STATE_DIR, 'codex_plus_lock.json');
export const HUD_PREFS_FILE = path.join(STATE_DIR, 'hud_prefs.json');
export const ORCHESTRA_ROLES_FILE = path.join(STATE_DIR, 'orchestra_roles.json');

export const CODEX_HOME = process.env.CODEX_HOME
  ? path.resolve(process.env.CODEX_HOME)
  : path.join(os.homedir(), '.codex');

export const STRIPPED_ENV_VARS = [
  // API Key & Token overrides that could trigger credit-card API billing
  'CODEX_API_KEY',
  'OPENAI_API_KEY',
  'CODEX_ACCESS_TOKEN',
  'CODEX_CONNECTORS_TOKEN',
  'CODEX_GUARDIAN_DECISIONS_API_KEY',
  'OPENAI_IDENTITY_TOKEN_FILE',
  'OPENAI_IDENTITY_TOKEN_SOURCE',
  'OPENAI_WORKLOAD_IDENTITY_CONTEXT',
  'OPENAI_FEDERATION_RULE_ID',
  // Base URL / Org / Project overrides
  'OPENAI_BASE_URL',
  'OPENAI_API_BASE',
  'OPENAI_ORG_ID',
  'OPENAI_ORGANIZATION',
  'OPENAI_PROJECT_ID',
  'OPENAI_PROJECT',
  'CODEX_APP_SERVER_CHATGPT_BASE_URL',
  'CODEX_AUTHAPI_BASE_URL',
  'CODEX_REFRESH_TOKEN_URL_OVERRIDE',
  'CODEX_REVOKE_TOKEN_URL_OVERRIDE',
  'CODEX_EXEC_SERVER_URL',
  // Multi-cloud provider drift prevention
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AZURE_CLIENT_SECRET',
  'AZURE_FEDERATED_TOKEN_FILE',
  'GOOGLE_APPLICATION_CREDENTIALS',
];

export const PLUS_LOCK_CONFIG_ARGS = [
  '-c',
  'forced_login_method="chatgpt"',
  '-c',
  'model_provider="openai"',
  '-c',
  'chatgpt_base_url="https://chatgpt.com/backend-api/"',
  '-c',
  'service_tier="default"',
  '-c',
  'features.multi_agent=false',
  '-c',
  'features.multi_agent_v2=false',
];

const DEFAULT_PLUS_LOCK = {
  enabled: true,
  allowedPlans: ['plus', 'pro', 'team', 'edu', 'enterprise'],
  maxUsedPercent5h: 98,
  maxUsedPercent7d: 98,
  allowCreditsFallback: false,
  alwaysShowHudUsage: false,
  updatedAt: null,
};

const DEFAULT_ORCHESTRA_ROLES = {
  // Concrete 5-slot hard-rule routing (read directly by sidebar_subagent.ps1, Codex bridge & WorkBuddy bridge)
  light: 'gemini-4-hydrogen-high', // Read-only search / run tests / verify
  primary: 'gemini-4-neon-high', // Default write/edit/doc sub-agent workhorse (Google AI Ultra pool)
  escalation: 'claude-opus-5-5-high', // Hard-triggered on >=2 failures or >=5 files (saves Claude pool)
  executor: 'codex-plus', // Backend execution / video & audio multimodal / blind review (GPT-6.3-Astra)
  webSearch: 'workbuddy:deepseek-v4.1-flash-low', // Online search / web lookup / lightweight summary (WorkBuddy credits)
  autoEscalate: true,
  escalateFailThreshold: 2,
  escalateFileThreshold: 5,
  // Legacy mirrors kept for backward compatibility
  conductor: 'gemini-4-neon',
  scout: 'gemini-4-hydrogen-high',
  builder: 'gemini-4-neon-high',
  writer: 'gemini-4-neon-high',
  reviewer: 'codex-plus',
  codexCoBuild: 'green_only',
  updatedAt: null,
};

export function getOrchestraRoles() {
  const saved = readJsonSafe(ORCHESTRA_ROLES_FILE, {});
  const merged = {
    ...DEFAULT_ORCHESTRA_ROLES,
    ...(saved && typeof saved === 'object' ? saved : {}),
  };
  merged.autoEscalate = merged.autoEscalate !== false;
  merged.escalateFailThreshold = Math.min(5, Math.max(1, Number(merged.escalateFailThreshold) || 2));
  merged.escalateFileThreshold = Math.min(20, Math.max(2, Number(merged.escalateFileThreshold) || 5));
  return merged;
}

export function updateOrchestraRoles(patch = {}) {
  const cur = getOrchestraRoles();
  const next = { ...cur };
  const allAgentSlugs = [
    'gemini-4-hydrogen-low',
    'gemini-4-hydrogen-medium',
    'gemini-4-hydrogen-high',
    'gemini-4-hydrogen-xhigh',
    'gemini-4-neon-low',
    'gemini-4-neon-medium',
    'gemini-4-neon-high',
    'gemini-4-neon-xhigh',
    'gemini-4-carbon-low',
    'gemini-4-carbon-medium',
    'gemini-4-carbon-high',
    'flash',
    'claude-sonnet-5-5-low',
    'claude-sonnet-5-5-medium',
    'claude-sonnet-5-5-high',
    'claude-opus-5-5-low',
    'claude-opus-5-5-medium',
    'claude-opus-5-5-high',
  ];
  const WORKBUDDY_SLUG_RE = /^workbuddy:[a-z0-9][a-z0-9._-]{1,42}(?:-(low|medium|high|xhigh|max))?$/;
  const isWorkbuddySlug = (v) => typeof v === 'string' && WORKBUDDY_SLUG_RE.test(v);
  const allowed = {
    light: { vals: allAgentSlugs, allowWb: true },
    primary: { vals: allAgentSlugs, allowWb: true },
    escalation: { vals: allAgentSlugs, allowWb: true },
    executor: { vals: ['codex-plus', ...allAgentSlugs, 'disabled'], allowWb: true },
    webSearch: { vals: ['codex-plus', ...allAgentSlugs, 'disabled'], allowWb: true },
    conductor: { vals: ['gemini-4-neon', 'gemini-4-carbon', 'claude-opus-5-5'], allowWb: false },
    scout: { vals: allAgentSlugs, allowWb: true },
    builder: { vals: ['auto', ...allAgentSlugs], allowWb: true },
    writer: { vals: allAgentSlugs, allowWb: true },
    reviewer: { vals: ['auto', 'codex-plus', ...allAgentSlugs], allowWb: true },
    codexCoBuild: { vals: ['green_only', 'disabled'], allowWb: false },
  };
  for (const [k, spec] of Object.entries(allowed)) {
    if (typeof patch[k] === 'string' && (spec.vals.includes(patch[k]) || (spec.allowWb && isWorkbuddySlug(patch[k])))) {
      next[k] = patch[k];
    }
  }
  if (typeof patch.autoEscalate === 'boolean') {
    next.autoEscalate = patch.autoEscalate;
  }
  if (patch.escalateFailThreshold !== undefined) {
    const n = Number(patch.escalateFailThreshold);
    if (Number.isFinite(n)) next.escalateFailThreshold = Math.min(5, Math.max(1, Math.round(n)));
  }
  if (patch.escalateFileThreshold !== undefined) {
    const n = Number(patch.escalateFileThreshold);
    if (Number.isFinite(n)) next.escalateFileThreshold = Math.min(20, Math.max(2, Math.round(n)));
  }
  // Keep legacy mirrors in sync
  next.scout = next.light;
  next.builder = next.primary;
  next.writer = next.primary;
  next.reviewer = next.executor === 'disabled' ? 'claude-opus-5-5' : next.executor;
  next.updatedAt = new Date().toISOString();
  writeJsonAtomic(ORCHESTRA_ROLES_FILE, next);
  return next;
}

function writeJsonAtomic(targetPath, data) {
  const tmp = `${targetPath}.tmp-${process.pid}-${crypto.randomUUID()}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {
      // ignore
    }
    throw err;
  }
}

function readJsonSafe(targetPath, fallback = null) {
  try {
    if (!fs.existsSync(targetPath)) return fallback;
    const raw = fs.readFileSync(targetPath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function getPlusLockSettings() {
  const saved = readJsonSafe(PLUS_LOCK_FILE, {});
  const merged = {
    ...DEFAULT_PLUS_LOCK,
    ...(saved && typeof saved === 'object' ? saved : {}),
  };
  merged.enabled = merged.enabled !== false;
  merged.allowCreditsFallback = merged.allowCreditsFallback === true;
  merged.maxUsedPercent5h = Math.min(100, Math.max(10, Number(merged.maxUsedPercent5h) || 98));
  merged.maxUsedPercent7d = Math.min(100, Math.max(10, Number(merged.maxUsedPercent7d) || 98));
  if (!fs.existsSync(PLUS_LOCK_FILE)) {
    try {
      writeJsonAtomic(PLUS_LOCK_FILE, { ...merged, updatedAt: new Date().toISOString() });
    } catch {
      // best effort
    }
  }
  return merged;
}

export function updatePlusLockSettings(patch = {}) {
  const cur = getPlusLockSettings();
  const next = { ...cur };
  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled;
  if (typeof patch.allowCreditsFallback === 'boolean') {
    next.allowCreditsFallback = patch.allowCreditsFallback;
  }
  if (patch.maxUsedPercent5h !== undefined) {
    next.maxUsedPercent5h = Math.min(100, Math.max(10, Number(patch.maxUsedPercent5h) || 98));
  }
  if (patch.maxUsedPercent7d !== undefined) {
    next.maxUsedPercent7d = Math.min(100, Math.max(10, Number(patch.maxUsedPercent7d) || 98));
  }
  if (typeof patch.alwaysShowHudUsage === 'boolean') {
    next.alwaysShowHudUsage = patch.alwaysShowHudUsage;
    const hudPref = readJsonSafe(HUD_PREFS_FILE, {}) || {};
    hudPref.alwaysShowUsageBar = patch.alwaysShowHudUsage;
    try {
      writeJsonAtomic(HUD_PREFS_FILE, hudPref);
    } catch {
      // ignore
    }
  }
  next.updatedAt = new Date().toISOString();
  writeJsonAtomic(PLUS_LOCK_FILE, next);
  return next;
}

export function buildSanitizedCodexEnv(baseEnv = process.env) {
  const env = { ...baseEnv };
  delete env.TERM;
  for (const key of STRIPPED_ENV_VARS) {
    delete env[key];
    // Windows env keys can differ in casing
    for (const actualKey of Object.keys(env)) {
      if (actualKey.toUpperCase() === key.toUpperCase()) {
        delete env[actualKey];
      }
    }
  }
  if (!env.CODEX_HOME) {
    env.CODEX_HOME = CODEX_HOME;
  }
  return env;
}

/**
 * Inspect ~/.codex/auth.json metadata WITHOUT exposing any token strings.
 */
export function inspectCodexAuth(codexHome = CODEX_HOME) {
  const authPath = path.join(codexHome, 'auth.json');
  const result = {
    exists: false,
    authMode: null,
    hasApiKeyField: false,
    hasOAuthTokens: false,
    planType: null,
    subscriptionActiveUntil: null,
    tokenExpiresAt: null,
    lastRefresh: null,
  };
  if (!fs.existsSync(authPath)) return result;
  try {
    const parsed = readJsonSafe(authPath, {});
    if (!parsed || typeof parsed !== 'object') return result;
    result.exists = true;
    result.authMode = parsed.auth_mode || null;
    result.hasApiKeyField = Boolean(
      typeof parsed.OPENAI_API_KEY === 'string' && parsed.OPENAI_API_KEY.trim().length > 0
    );
    result.hasOAuthTokens = Boolean(
      parsed.tokens &&
        typeof parsed.tokens.access_token === 'string' &&
        parsed.tokens.access_token.length > 10 &&
        typeof parsed.tokens.refresh_token === 'string' &&
        parsed.tokens.refresh_token.length > 10
    );
    result.lastRefresh = parsed.last_refresh || null;

    const jwt = parsed.tokens?.id_token || parsed.tokens?.access_token;
    if (typeof jwt === 'string' && jwt.split('.').length === 3) {
      const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
      const authClaim = payload['https://api.openai.com/auth'] || {};
      result.planType = authClaim.chatgpt_plan_type || payload.chatgpt_plan_type || null;
      result.subscriptionActiveUntil = authClaim.chatgpt_subscription_active_until || null;
      result.tokenExpiresAt = payload.exp ? new Date(payload.exp * 1000).toISOString() : null;
    }
  } catch {
    // ignore malformed auth metadata
  }
  return result;
}

function parseTomlScalarValue(rhsRaw) {
  const s = String(rhsRaw || '').trim();
  if (!s) return '';
  if (s.startsWith('"')) {
    let out = '';
    for (let i = 1; i < s.length; i++) {
      const ch = s[i];
      if (ch === '\\' && i + 1 < s.length) {
        out += s[i + 1];
        i++;
      } else if (ch === '"') {
        return out;
      } else {
        out += ch;
      }
    }
    return out;
  }
  if (s.startsWith("'")) {
    const end = s.indexOf("'", 1);
    return end >= 0 ? s.slice(1, end) : s.slice(1);
  }
  const hashIdx = s.indexOf('#');
  return (hashIdx >= 0 ? s.slice(0, hashIdx) : s).trim();
}

/**
 * Inspect ~/.codex/config.toml top-level settings and detect config hazards.
 */
export function inspectCodexConfig(codexHome = CODEX_HOME) {
  const cfgPath = path.join(codexHome, 'config.toml');
  const info = {
    exists: false,
    model: 'gpt-6.1-sol',
    reasoningEffort: 'medium',
    serviceTier: 'default',
    contextWindow: null,
    forcedLoginMethod: null,
    hasRogueTopLevelBaseUrl: false,
    rogueBaseUrlValue: null,
    hasDuplicateBareSectionBug: false,
    warnings: [],
  };
  if (!fs.existsSync(cfgPath)) return info;
  try {
    const raw = fs.readFileSync(cfgPath, 'utf8').replace(/^\uFEFF/, '');
    info.exists = true;
    const lines = raw.split(/\r?\n/);
    let inTopLevel = true;
    let currentArrayScope = '';
    const seenBareSections = new Map();

    for (let i = 0; i < lines.length; i++) {
      const trimmed = lines[i].trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (trimmed.startsWith('[[')) {
        inTopLevel = false;
        currentArrayScope = `${trimmed}#${i}`;
        continue;
      }
      if (trimmed.startsWith('[')) {
        inTopLevel = false;
        const scopedKey = `${currentArrayScope}::${trimmed}`;
        const prevCount = seenBareSections.get(scopedKey) || 0;
        seenBareSections.set(scopedKey, prevCount + 1);
        if (prevCount >= 1) {
          info.hasDuplicateBareSectionBug = true;
        }
        continue;
      }
      if (!inTopLevel) continue;

      const kv = trimmed.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
      if (!kv) continue;
      const key = kv[1];
      const valRaw = parseTomlScalarValue(kv[2]);
      if (key === 'model') info.model = valRaw;
      else if (key === 'model_reasoning_effort') info.reasoningEffort = valRaw;
      else if (key === 'service_tier') info.serviceTier = valRaw;
      else if (key === 'forced_login_method') info.forcedLoginMethod = valRaw;
      else if (key === 'model_context_window') {
        const n = Number(valRaw);
        if (Number.isFinite(n)) info.contextWindow = n;
      } else if (key === 'base_url') {
        info.hasRogueTopLevelBaseUrl = true;
        info.rogueBaseUrlValue = valRaw;
      }
    }

    if (info.hasRogueTopLevelBaseUrl) {
      info.warnings.push(`config.toml 顶层存在第三方 base_url (${info.rogueBaseUrlValue})`);
    }
    if (info.hasDuplicateBareSectionBug) {
      info.warnings.push('config.toml 存在重复表头导致 codex login status / doctor 解析报错');
    }
    if (info.serviceTier && info.serviceTier !== 'default') {
      info.warnings.push(`service_tier 当前为 ${info.serviceTier}（建议使用 default 节省会员额度）`);
    }
  } catch {
    // ignore
  }
  return info;
}

/**
 * Safely repair ~/.codex/config.toml (creates backup first):
 *  - Comments out invalid top-level `base_url = ...`
 *  - Removes duplicate bare `['C:\Users\...\todo_mcp_server.mjs']` blocks
 *  - Ensures `service_tier = "default"`
 */
export function repairCodexConfigToml(codexHome = CODEX_HOME) {
  const cfgPath = path.join(codexHome, 'config.toml');
  if (!fs.existsSync(cfgPath)) {
    return { repaired: false, reason: 'config.toml not found' };
  }
  const raw = fs.readFileSync(cfgPath, 'utf8');
  const hasBom = raw.startsWith('\uFEFF');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);

  const out = [];
  let inTopLevel = true;
  let skipDuplicateSection = false;
  let currentArrayScope = '';
  const seenSections = new Set();
  let changes = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith('[[')) {
      inTopLevel = false;
      skipDuplicateSection = false;
      currentArrayScope = `${trimmed}#${i}`;
      out.push(line);
      continue;
    }

    if (trimmed.startsWith('[') && !trimmed.startsWith('[[')) {
      inTopLevel = false;
      const isAccidentalScriptHeader = /^\['.*todo_mcp_server\.mjs'\]$/i.test(trimmed);
      const scopedKey = `${currentArrayScope}::${trimmed}`;
      if (isAccidentalScriptHeader || seenSections.has(scopedKey)) {
        skipDuplicateSection = true;
        changes++;
        continue;
      }
      skipDuplicateSection = false;
      seenSections.add(scopedKey);
      out.push(line);
      continue;
    }

    if (skipDuplicateSection) {
      changes++;
      continue;
    }

    if (inTopLevel && /^base_url\s*=/i.test(trimmed)) {
      out.push(`# [Plus-Guard disabled invalid top-level base_url] ${trimmed}`);
      changes++;
      continue;
    }

    out.push(line);
  }

  if (changes === 0) {
    return { repaired: false, changes: 0 };
  }

  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = `${cfgPath}.bak-plus-guard-${ts}`;
  fs.copyFileSync(cfgPath, backupPath);

  const finalText = (hasBom ? '\uFEFF' : '') + out.join(eol);
  const tmp = `${cfgPath}.tmp-${process.pid}-${crypto.randomUUID()}`;
  fs.writeFileSync(tmp, finalText, 'utf8');
  fs.renameSync(tmp, cfgPath);

  return { repaired: true, changes, backupPath };
}

/**
 * Safely update top-level `model` (and optional `model_reasoning_effort`) in ~/.codex/config.toml.
 */
const SAFE_MODEL_SLUG_RE = /^[A-Za-z0-9._-]+$/;
const ALLOWED_REASONING_EFFORTS = new Set([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
  'persistent',
]);
const CODEX_MODEL_ALIASES = {
  'codex-ultra-6.3': 'gpt-6.3-astra',
  'ultra-6.3': 'gpt-6.3-astra',
  'gpt-6.3': 'gpt-6.3-astra',
  'astra-6.3': 'gpt-6.3-astra',
};

export function setCodexDefaultModel({ slug, reasoningEffort }, codexHome = CODEX_HOME) {
  if (!slug || typeof slug !== 'string' || !SAFE_MODEL_SLUG_RE.test(slug.trim())) {
    throw new Error(
      'Invalid Codex model slug: must be a non-empty alphanumeric/hyphen/dot identifier.'
    );
  }
  const rawSlug = slug.trim();
  const cleanSlug = CODEX_MODEL_ALIASES[rawSlug.toLowerCase()] || rawSlug;
  const cleanEffort =
    reasoningEffort !== undefined && reasoningEffort !== null && String(reasoningEffort).trim()
      ? String(reasoningEffort).trim().toLowerCase()
      : undefined;
  if (cleanEffort !== undefined && !ALLOWED_REASONING_EFFORTS.has(cleanEffort)) {
    throw new Error(
      `Invalid reasoning effort "${reasoningEffort}". Allowed: ${[...ALLOWED_REASONING_EFFORTS].join(', ')}`
    );
  }

  const models = readCodexModelsCatalog(codexHome);
  const matched = models.find((m) => m.slug === cleanSlug);
  if (models.length > 0 && !matched) {
    throw new Error(`Unknown Codex model "${cleanSlug}". Available: ${models.map((m) => m.slug).join(', ')}`);
  }
  if (
    cleanEffort &&
    matched &&
    Array.isArray(matched.supportedReasoningLevels) &&
    matched.supportedReasoningLevels.length > 0 &&
    !matched.supportedReasoningLevels.includes(cleanEffort)
  ) {
    throw new Error(
      `Reasoning effort "${cleanEffort}" not supported by ${cleanSlug}. Supported: ${matched.supportedReasoningLevels.join(', ')}`
    );
  }

  const cfgPath = path.join(codexHome, 'config.toml');
  if (!fs.existsSync(cfgPath)) {
    const content = `model = "${cleanSlug}"\nmodel_reasoning_effort = "${cleanEffort || 'medium'}"\nservice_tier = "default"\n`;
    fs.writeFileSync(cfgPath, content, 'utf8');
    return { model: cleanSlug, reasoningEffort: cleanEffort || 'medium' };
  }

  const raw = fs.readFileSync(cfgPath, 'utf8');
  const hasBom = raw.startsWith('\uFEFF');
  const eol = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);

  let inTopLevel = true;
  let updatedModel = false;
  let updatedEffort = false;
  let firstSectionIdx = lines.length;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('[')) {
      if (inTopLevel) firstSectionIdx = i;
      inTopLevel = false;
      continue;
    }
    if (!inTopLevel) continue;

    if (/^model\s*=/i.test(trimmed)) {
      lines[i] = `model = "${cleanSlug}"`;
      updatedModel = true;
    } else if (cleanEffort && /^model_reasoning_effort\s*=/i.test(trimmed)) {
      lines[i] = `model_reasoning_effort = "${cleanEffort}"`;
      updatedEffort = true;
    }
  }

  const inserts = [];
  if (!updatedModel) inserts.push(`model = "${cleanSlug}"`);
  if (cleanEffort && !updatedEffort) inserts.push(`model_reasoning_effort = "${cleanEffort}"`);
  if (inserts.length > 0) {
    lines.splice(firstSectionIdx, 0, ...inserts);
  }

  const finalText = (hasBom ? '\uFEFF' : '') + lines.join(eol);
  const tmp = `${cfgPath}.tmp-${process.pid}-${crypto.randomUUID()}`;
  fs.writeFileSync(tmp, finalText, 'utf8');
  fs.renameSync(tmp, cfgPath);

  const after = inspectCodexConfig(codexHome);
  return {
    model: after.model,
    reasoningEffort: after.reasoningEffort,
  };
}

export function readCodexModelsCatalog(codexHome = CODEX_HOME) {
  const mcPath = path.join(codexHome, 'models_cache.json');
  const raw = readJsonSafe(mcPath, null);
  const arr = Array.isArray(raw?.models) ? raw.models : Array.isArray(raw) ? raw : [];
  return arr
    .map((m, idx) => {
      const levels = Array.isArray(m.supported_reasoning_levels)
        ? m.supported_reasoning_levels
            .map((x) => (typeof x === 'string' ? x : x?.effort || x?.level || null))
            .filter(Boolean)
        : ['low', 'medium', 'high', 'xhigh'];
      return {
        slug: String(m.slug || m.id || m.name || ''),
        displayName: String(m.display_name || m.title || m.slug || ''),
        description: String(m.description || ''),
        visibility: String(m.visibility || 'list'),
        priority: typeof m.priority === 'number' ? m.priority : idx,
        defaultReasoningLevel: String(m.default_reasoning_level || 'medium'),
        supportedReasoningLevels: levels,
        contextWindow: Number(m.context_window) || null,
      };
    })
    .filter((m) => Boolean(m.slug));
}

function listRecentRolloutFiles(sessionsRoot, maxFiles = 12) {
  const found = [];
  if (!fs.existsSync(sessionsRoot)) return found;

  const years = fs
    .readdirSync(sessionsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();

  for (const y of years) {
    const yDir = path.join(sessionsRoot, y);
    const months = fs
      .readdirSync(yDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .reverse();
    for (const m of months) {
      const mDir = path.join(yDir, m);
      const days = fs
        .readdirSync(mDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => d.name)
        .sort()
        .reverse();
      for (const d of days) {
        const dDir = path.join(mDir, d);
        for (const f of fs.readdirSync(dDir, { withFileTypes: true })) {
          if (!f.isFile() || !f.name.endsWith('.jsonl')) continue;
          const full = path.join(dDir, f.name);
          try {
            const st = fs.statSync(full);
            found.push({ path: full, mtimeMs: st.mtimeMs, size: st.size });
          } catch {
            // ignore
          }
        }
        if (found.length >= maxFiles * 2) break;
      }
      if (found.length >= maxFiles * 2) break;
    }
    if (found.length >= maxFiles * 2) break;
  }

  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found.slice(0, maxFiles);
}

/**
 * Scan latest Codex rollout-*.jsonl files for live Plus 5h/7d rate_limits and token usage.
 */
export function readLatestCodexRateLimits(codexHome = CODEX_HOME, preferredThreadId = null) {
  const sessionsRoot = path.join(codexHome, 'sessions');
  const files = listRecentRolloutFiles(sessionsRoot, 14);
  if (preferredThreadId) {
    files.sort((a, b) => {
      const aHit = a.path.includes(preferredThreadId) ? 1 : 0;
      const bHit = b.path.includes(preferredThreadId) ? 1 : 0;
      if (aHit !== bHit) return bHit - aHit;
      return b.mtimeMs - a.mtimeMs;
    });
  }

  const nowSec = Math.floor(Date.now() / 1000);

  for (const file of files) {
    try {
      const maxRead = Math.min(file.size, 768 * 1024);
      if (maxRead <= 0) continue;
      const fd = fs.openSync(file.path, 'r');
      const buf = Buffer.alloc(maxRead);
      fs.readSync(fd, buf, 0, maxRead, file.size - maxRead);
      fs.closeSync(fd);

      const lines = buf.toString('utf8').split(/\r?\n/);
      let latestRlEvent = null;
      let observedModel = null;

      for (let i = lines.length - 1; i >= 0; i--) {
        const line = lines[i].trim();
        if (!line.startsWith('{')) continue;
        if (!latestRlEvent && line.includes('"rate_limits"')) {
          try {
            const obj = JSON.parse(line);
            const rl = obj?.payload?.rate_limits || obj?.rate_limits;
            if (rl && (rl.primary || rl.secondary)) {
              latestRlEvent = {
                timestamp: obj.timestamp || new Date(file.mtimeMs).toISOString(),
                rateLimits: rl,
                totalTokenUsage: obj?.payload?.info?.total_token_usage || null,
                lastTokenUsage: obj?.payload?.info?.last_token_usage || null,
              };
            }
          } catch {
            // ignore partial line
          }
        }
        if (!observedModel && line.includes('"model"')) {
          try {
            const obj = JSON.parse(line);
            observedModel = obj?.payload?.model || obj?.model || null;
          } catch {
            // ignore
          }
        }
        if (latestRlEvent && observedModel) break;
      }

      if (latestRlEvent) {
        const rl = latestRlEvent.rateLimits;
        const p = rl.primary || null;
        const s = rl.secondary || null;

        const pExpired = Boolean(p?.resets_at && nowSec >= Number(p.resets_at));
        const sExpired = Boolean(s?.resets_at && nowSec >= Number(s.resets_at));

        const pUsed = p ? (pExpired ? 0 : Math.min(100, Math.max(0, Number(p.used_percent) || 0))) : 0;
        const sUsed = s ? (sExpired ? 0 : Math.min(100, Math.max(0, Number(s.used_percent) || 0))) : 0;

        return {
          available: true,
          source: 'rollout_jsonl',
          sessionFile: path.basename(file.path),
          observedAt: latestRlEvent.timestamp,
          observedModel,
          planType: rl.plan_type || 'plus',
          window5h: {
            usedPercent: Math.round(pUsed * 10) / 10,
            remainingPercent: Math.round((100 - pUsed) * 10) / 10,
            windowMinutes: p?.window_minutes || 300,
            resetsAt: p?.resets_at || null,
            resetsAtIso: p?.resets_at ? new Date(Number(p.resets_at) * 1000).toISOString() : null,
            windowExpiredSinceObservation: pExpired,
          },
          window7d: {
            usedPercent: Math.round(sUsed * 10) / 10,
            remainingPercent: Math.round((100 - sUsed) * 10) / 10,
            windowMinutes: s?.window_minutes || 10080,
            resetsAt: s?.resets_at || null,
            resetsAtIso: s?.resets_at ? new Date(Number(s.resets_at) * 1000).toISOString() : null,
            windowExpiredSinceObservation: sExpired,
          },
          creditsAccountAttached: Boolean(rl.credits?.has_credits),
          spendControlReached: rl.spend_control_reached === true,
          rateLimitReachedType: pExpired && sExpired ? null : rl.rate_limit_reached_type || null,
          lastSessionTokens: latestRlEvent.totalTokenUsage?.total_tokens || null,
        };
      }
    } catch {
      // continue next file
    }
  }

  return {
    available: false,
    source: 'none',
    observedAt: null,
    observedModel: null,
    planType: null,
    window5h: { usedPercent: 0, remainingPercent: 100, windowMinutes: 300, resetsAt: null, resetsAtIso: null },
    window7d: { usedPercent: 0, remainingPercent: 100, windowMinutes: 10080, resetsAt: null, resetsAtIso: null },
    creditsAccountAttached: false,
    spendControlReached: false,
    rateLimitReachedType: null,
    lastSessionTokens: null,
  };
}

/**
 * Evaluate Triple-Lock Codex Plus Guard before or after running Codex.
 */
export function evaluateCodexPlusGuard({
  codexHome = CODEX_HOME,
  preferredThreadId = null,
  overrideAllowCreditsFallback = false,
} = {}) {
  const lockCfg = getPlusLockSettings();
  const auth = inspectCodexAuth(codexHome);
  const cfg = inspectCodexConfig(codexHome);
  const rl = readLatestCodexRateLimits(codexHome, preferredThreadId);

  const hasEnvApiKey = Boolean(
    process.env.OPENAI_API_KEY ||
      process.env.CODEX_API_KEY ||
      process.env.OPENAI_BASE_URL ||
      process.env.OPENAI_API_BASE
  );

  const plan = (auth.planType || rl.planType || '').toLowerCase();
  const planAllowed = !plan || lockCfg.allowedPlans.map((x) => x.toLowerCase()).includes(plan);

  const checks = {
    authModeIsChatgpt: auth.authMode === 'chatgpt' && auth.hasOAuthTokens,
    apiKeyFileNull: !auth.hasApiKeyField,
    apiKeyEnvSanitized: true, // Always stripped by buildSanitizedCodexEnv()
    parentEnvClean: !hasEnvApiKey,
    planIsSubscription: planAllowed && Boolean(plan),
    configClean: !cfg.hasRogueTopLevelBaseUrl && !cfg.hasDuplicateBareSectionBug,
    serviceTierDefault: !cfg.serviceTier || cfg.serviceTier === 'default',
    window5hWithinLimit: rl.window5h.usedPercent < lockCfg.maxUsedPercent5h,
    window7dWithinLimit: rl.window7d.usedPercent < lockCfg.maxUsedPercent7d,
    noRateLimitFlag: !rl.rateLimitReachedType && !rl.spendControlReached,
  };

  const blockReasons = [];
  if (lockCfg.enabled) {
    if (!auth.exists || !checks.authModeIsChatgpt) {
      blockReasons.push(
        `Codex 未处于 ChatGPT OAuth 会员登录态 (当前 auth_mode=${auth.authMode || 'missing'})，已拦截以防误走 API Key 扣费。`
      );
    }
    if (!checks.apiKeyFileNull) {
      blockReasons.push('~/.codex/auth.json 中检测到非空 OPENAI_API_KEY 字段，已拦截以防信用卡 API 计费。');
    }
    if (!planAllowed && plan) {
      blockReasons.push(`当前账号计划类型 (${plan}) 不在允许的会员列表 (${lockCfg.allowedPlans.join('/')}) 中。`);
    }

    const allowCredits = lockCfg.allowCreditsFallback || overrideAllowCreditsFallback;
    if (!allowCredits) {
      if (!checks.window5hWithinLimit) {
        blockReasons.push(
          `Codex Plus 5小时窗口已用 ${rl.window5h.usedPercent}% >= 保护阈值 ${lockCfg.maxUsedPercent5h}%（重置时间: ${rl.window5h.resetsAtIso || '未知'}），已自动熔断以防止滑入 Credits 额外付费余额！建议改派 Claude Opus/Sonnet 5.5。`
        );
      }
      if (!checks.window7dWithinLimit) {
        blockReasons.push(
          `Codex Plus 7天周窗口已用 ${rl.window7d.usedPercent}% >= 保护阈值 ${lockCfg.maxUsedPercent7d}%（重置时间: ${rl.window7d.resetsAtIso || '未知'}），已自动熔断以防止滑入 Credits 额外付费余额！建议改派 Claude Opus/Sonnet 5.5。`
        );
      }
      if (!checks.noRateLimitFlag) {
        blockReasons.push(
          `检测到 Codex 限流/消费控制标志 (${rl.rateLimitReachedType || 'spend_control_reached'})，已熔断保护。`
        );
      }
    }
  }

  const circuitState = blockReasons.length > 0 ? 'OPEN' : 'CLOSED';
  let status = 'protected';
  if (!lockCfg.enabled) status = 'unlocked_warning';
  else if (circuitState === 'OPEN') status = 'tripped_blocked';
  else if (cfg.warnings.length > 0) status = 'protected_with_warnings';

  return {
    guardVersion: 'triple-lock-v3',
    enabled: lockCfg.enabled,
    status,
    circuitState,
    allowedToRun: blockReasons.length === 0,
    blockReasons,
    settings: lockCfg,
    auth: {
      authMode: auth.authMode,
      planType: auth.planType || rl.planType || 'plus',
      subscriptionActiveUntil: auth.subscriptionActiveUntil,
      hasOAuthTokens: auth.hasOAuthTokens,
      hasApiKeyField: auth.hasApiKeyField,
    },
    config: cfg,
    quotas: {
      observedAt: rl.observedAt,
      observedModel: rl.observedModel,
      window5h: rl.window5h,
      window7d: rl.window7d,
      creditsAccountAttached: rl.creditsAccountAttached,
      creditsFallbackBlocked: !lockCfg.allowCreditsFallback,
      lastSessionTokens: rl.lastSessionTokens,
    },
    forcedCliFlags: PLUS_LOCK_CONFIG_ARGS,
    checks,
  };
}

const SLUG_MAP_BY_LABEL = {
  'Gemini 4 Neon (High)': 'gemini-4-neon-high',
  'Gemini 4 Neon (XHigh)': 'gemini-4-neon-xhigh',
  'Gemini 4 Neon (Medium)': 'gemini-4-neon-medium',
  'Gemini 4 Neon (Low)': 'gemini-4-neon-low',
  'Gemini 4 Carbon (High)': 'gemini-4-carbon-high',
  'Gemini 4 Carbon (Medium)': 'gemini-4-carbon-medium',
  'Gemini 4 Carbon (Low)': 'gemini-4-carbon-low',
  'Gemini 4 Hydrogen (High)': 'gemini-4-hydrogen-high',
  'Gemini 4 Hydrogen (XHigh)': 'gemini-4-hydrogen-xhigh',
  'Gemini 4 Hydrogen (Medium)': 'gemini-4-hydrogen-medium',
  'Gemini 4 Hydrogen (Low)': 'gemini-4-hydrogen-low',
  'Orchestrator (Neon)': 'gemini-pro-orchestrator-neon',
  'Orchestrator (Carbon)': 'gemini-pro-orchestrator',
  'Orchestrator (Argon)': 'gemini-pro-orchestrator-argon',
  'Claude Opus 5.5 (High)': 'claude-opus-5-5-high',
  'Claude Opus 5.5 (Medium)': 'claude-opus-5-5-medium',
  'Claude Opus 5.5 (Low)': 'claude-opus-5-5-low',
  'Claude Sonnet 5.5 (High)': 'claude-sonnet-5-5-high',
  'Claude Sonnet 5.5 (Medium)': 'claude-sonnet-5-5-medium',
  'Claude Sonnet 5.5 (Low)': 'claude-sonnet-5-5-low',
};

/**
 * Query Antigravity Language Server GetUserStatus for live Gemini 4 & Claude 5.5 models + quotaInfo.
 */
export async function fetchAntigravityModelsAndUsage() {
  const addr = (process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = (process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();

  if (addr && csrf && typeof fetch === 'function') {
    try {
      const res = await fetch(
        `http://${addr}/exa.language_server_pb.LanguageServerService/GetUserStatus`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Connect-Protocol-Version': '1',
            'x-antigravity-csrf-token': csrf,
            'x-codeium-csrf-token': csrf,
          },
          body: JSON.stringify({}),
          signal: AbortSignal.timeout(2500),
        }
      );
      if (res.ok) {
        const data = await res.json();
        const us = data?.userStatus || {};
        const clientConfigs = Array.isArray(us?.cascadeModelConfigData?.clientModelConfigs)
          ? us.cascadeModelConfigData.clientModelConfigs
          : [];
        const activeOverrideId =
          us?.cascadeModelConfigData?.defaultOverrideModelConfig?.modelOrAlias?.model || null;

        const familyMap = new Map();
        const rawModels = [];

        for (const c of clientConfigs) {
          const label = String(c?.label || '');
          if (!label) continue;
          const modelId = String(c?.modelOrAlias?.model || c?.modelOrAlias?.alias || '');
          const slug = SLUG_MAP_BY_LABEL[label] || modelId;
          const remFrac =
            typeof c?.quotaInfo?.remainingFraction === 'number'
              ? c.quotaInfo.remainingFraction
              : 1;
          const remPct = Math.round(remFrac * 1000) / 10;
          const resetTime = c?.quotaInfo?.resetTime || null;
          const isClaude = /claude/i.test(label);
          const provider = isClaude ? 'claude' : 'gemini';

          const mMatch = label.match(/^(.+?)\s*\(([^)]+)\)$/);
          const baseName = mMatch ? mMatch[1].trim() : label;
          const tierVariant = mMatch ? mMatch[2].trim() : 'Default';

          rawModels.push({
            label,
            slug,
            modelId,
            provider,
            familyName: baseName,
            variant: tierVariant,
            remainingFraction: remFrac,
            remainingPercent: remPct,
            usedPercent: Math.round((100 - remPct) * 10) / 10,
            resetTime,
            tag: c?.tagTitle || null,
            isActiveDefault: Boolean(activeOverrideId && activeOverrideId === modelId),
          });

          if (!familyMap.has(baseName)) {
            familyMap.set(baseName, {
              id: baseName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
              provider,
              displayName: baseName,
              remainingFraction: remFrac,
              remainingPercent: remPct,
              usedPercent: Math.round((100 - remPct) * 10) / 10,
              resetTime,
              tag: c?.tagTitle || null,
              variants: [],
              isActiveFamily: false,
            });
          }
          const fam = familyMap.get(baseName);
          fam.variants.push({
            variant: tierVariant,
            label,
            slug,
            modelId,
            isActiveDefault: Boolean(activeOverrideId && activeOverrideId === modelId),
          });
          if (activeOverrideId && activeOverrideId === modelId) {
            fam.isActiveFamily = true;
          }
        }

        const families = [...familyMap.values()];
        const geminiFams = families.filter((f) => f.provider === 'gemini');
        const claudeFams = families.filter((f) => f.provider === 'claude');

        const geminiPoolPct =
          geminiFams.length > 0
            ? geminiFams[0].remainingPercent
            : 100;
        const claudePoolPct =
          claudeFams.length > 0
            ? claudeFams[0].remainingPercent
            : 100;

        return {
          available: true,
          source: 'ls_rpc',
          fetchedAt: new Date().toISOString(),
          planName: us?.planStatus?.planInfo?.planName || 'Pro',
          tierName: us?.userTier?.name || us?.planStatus?.planInfo?.teamsTier || 'Antigravity Pro',
          credits: {
            prompt: us?.planStatus?.availablePromptCredits ?? null,
            flow: us?.planStatus?.availableFlowCredits ?? null,
          },
          pools: {
            gemini: {
              remainingPercent: geminiPoolPct,
              usedPercent: Math.round((100 - geminiPoolPct) * 10) / 10,
              resetTime: geminiFams[0]?.resetTime || null,
            },
            claude: {
              remainingPercent: claudePoolPct,
              usedPercent: Math.round((100 - claudePoolPct) * 10) / 10,
              resetTime: claudeFams[0]?.resetTime || null,
            },
          },
          families,
          models: rawModels,
        };
      }
    } catch {
      // fall through to cached snapshot
    }
  }

  // Fallback to cached snapshot if LS env vars aren't in this process (e.g. MCP stdio without LS env)
  const cached = readJsonSafe(SNAPSHOT_FILE, null);
  if (cached?.antigravity?.available) {
    return {
      ...cached.antigravity,
      source: 'cached_snapshot',
    };
  }

  return {
    available: false,
    source: 'unavailable',
    fetchedAt: null,
    planName: null,
    tierName: null,
    credits: { prompt: null, flow: null },
    pools: {
      gemini: { remainingPercent: null, usedPercent: null, resetTime: null },
      claude: { remainingPercent: null, usedPercent: null, resetTime: null },
    },
    families: [],
    models: [],
  };
}

/**
 * Compute 4-Tier Tri-Model Orchestra dynamic routing recommendation.
 */
export function computeOrchestraRouting(antigravity, codexGuard) {
  const gRem = antigravity?.pools?.gemini?.remainingPercent ?? 60;
  const cRem = antigravity?.pools?.claude?.remainingPercent ?? 100;
  const x5hRem = codexGuard?.quotas?.window5h?.remainingPercent ?? 50;
  const x7dRem = codexGuard?.quotas?.window7d?.remainingPercent ?? 80;
  const xAllowed = codexGuard?.allowedToRun !== false;

  let mode = 'green_tri_full';
  let label = '绿灯 · 三模型全量协同 (Gemini 4 × Claude 5.5 × Codex Plus)';
  let summary =
    'Gemini 4 负责总控与高速并发侦察；Claude Opus/Sonnet 5.5 负责复杂代码重构与深度构建；Codex Plus 负责接口契约门禁与独立盲审。';
  let recommendedBuilder = cRem >= gRem ? 'claude-opus-5-5-high' : 'gemini-4-neon-high';
  let recommendedFastScout = 'flash';
  let recommendedReviewer = 'codex-plus';

  if (!xAllowed || x5hRem < 15 || x7dRem < 10) {
    mode = 'red_codex_protected';
    label = '红灯 · Codex Plus 额度保护熔断 (自动无缝接管至 Claude Opus 5.5 盲审)';
    summary =
      'Codex Plus 窗口接近上限或触发防扣费熔断，已暂停 Codex 调用确保 0 额外扣费；独立盲审与架构仲裁自动移交 Claude Opus 5.5 High 隔离子对话。';
    recommendedReviewer = 'claude-opus-5-5-high';
    recommendedBuilder = 'claude-sonnet-5-5-high';
  } else if (x5hRem < 35 || x7dRem < 25) {
    mode = 'yellow_codex_throttled';
    label = '黄灯 · Codex Plus 节流模式 (保留终审 · 共编转交 Claude 5.5)';
    summary =
      'Codex Plus 5h 剩余额度处于 15%~35% 区间：冻结 Codex 多轮共编，仅保留最终一次 Blind-First Review；重型编码与常规审查优先走 Claude 5.5 独立配额池。';
    recommendedBuilder = 'claude-opus-5-5-high';
    recommendedReviewer = 'codex-plus-final-only';
  } else if (gRem !== null && gRem < 25 && cRem >= 40) {
    mode = 'blue_gemini_protected';
    label = '蓝灯 · Gemini 配额保护模式 (重负载分流至 Claude 5.5 + Codex Plus)';
    summary =
      'Gemini 4 主配额池低于 25%，已将重型 Builder/Critic 子任务自动分流至 100% 独立的 Claude 5.5 配额池与 Codex Plus。';
    recommendedBuilder = 'claude-opus-5-5-high';
  }

  return {
    mode,
    label,
    summary,
    pools: {
      geminiRemainingPercent: gRem,
      claudeRemainingPercent: cRem,
      codex5hRemainingPercent: x5hRem,
      codex7dRemainingPercent: x7dRem,
    },
    recommended: {
      scout: recommendedFastScout,
      builder: recommendedBuilder,
      writer: 'claude-sonnet-5-5-high',
      reviewer: recommendedReviewer,
    },
  };
}

function readRecentCodexCollabSessions() {
  const p = path.join(
    os.homedir(),
    '.gemini',
    'config',
    'plugins',
    'codex-collab',
    'sessions.json'
  );
  const obj = readJsonSafe(p, {});
  if (!obj || typeof obj !== 'object') return [];
  return Object.values(obj)
    .sort((a, b) => String(b?.updated_at || '').localeCompare(String(a?.updated_at || '')))
    .slice(0, 10);
}

/**
 * Build complete Tri-Model Models & Usage snapshot and persist to `.state/usage_snapshot.json`.
 */
export async function collectUsageSnapshot({ preferredThreadId = null, persist = true } = {}) {
  const [antigravity, codexGuard] = await Promise.all([
    fetchAntigravityModelsAndUsage(),
    Promise.resolve(evaluateCodexPlusGuard({ preferredThreadId })),
  ]);
  const codexModels = readCodexModelsCatalog();
  const orchestra = computeOrchestraRouting(antigravity, codexGuard);
  orchestra.roles = getOrchestraRoles();
  const recentCodexSessions = readRecentCodexCollabSessions();

  const snapshot = {
    version: 3,
    fetchedAt: new Date().toISOString(),
    antigravity,
    codex: {
      planType: codexGuard.auth.planType || 'plus',
      authMode: codexGuard.auth.authMode,
      subscriptionActiveUntil: codexGuard.auth.subscriptionActiveUntil,
      activeModel: codexGuard.config.model,
      reasoningEffort: codexGuard.config.reasoningEffort,
      serviceTier: codexGuard.config.serviceTier,
      contextWindow: codexGuard.config.contextWindow,
      quotas: {
        observedAt: codexGuard.quotas.observedAt,
        observedModel: codexGuard.quotas.observedModel,
        window5h: codexGuard.quotas.window5h,
        window7d: codexGuard.quotas.window7d,
        lastSessionTokens: codexGuard.quotas.lastSessionTokens,
      },
      models: codexModels,
      plusLock: {
        enabled: codexGuard.enabled,
        status: codexGuard.status,
        circuitState: codexGuard.circuitState,
        allowedToRun: codexGuard.allowedToRun,
        blockReasons: codexGuard.blockReasons,
        settings: codexGuard.settings,
        checks: codexGuard.checks,
        warnings: codexGuard.config.warnings,
        forcedCliFlags: codexGuard.forcedCliFlags,
      },
      recentSessions: recentCodexSessions,
    },
    orchestra,
  };

  if (persist) {
    try {
      writeJsonAtomic(SNAPSHOT_FILE, snapshot);
    } catch {
      // non-fatal
    }
  }
  return snapshot;
}

// CLI Entrypoint for PowerShell (`sidebar_subagent.ps1`, `todo_hud.ps1`, diagnostics)
const isDirectCli =
  process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();

if (isDirectCli) {
  const args = process.argv.slice(2);
  (async () => {
    if (args.includes('--repair-config')) {
      const res = repairCodexConfigToml();
      const snap = await collectUsageSnapshot({ persist: true });
      process.stdout.write(JSON.stringify({ repair: res, plusLock: snap.codex.plusLock }, null, 2) + '\n');
      return;
    }
    const setModelIdx = args.indexOf('--set-model');
    if (setModelIdx >= 0) {
      const slug = args[setModelIdx + 1];
      const effort = args[setModelIdx + 2] && !args[setModelIdx + 2].startsWith('--') ? args[setModelIdx + 2] : undefined;
      const updated = setCodexDefaultModel({ slug, reasoningEffort: effort });
      const snap = await collectUsageSnapshot({ persist: true });
      process.stdout.write(JSON.stringify({ updated, activeModel: snap.codex.activeModel, reasoningEffort: snap.codex.reasoningEffort }, null, 2) + '\n');
      return;
    }
    const snap = await collectUsageSnapshot({ persist: true });
    process.stdout.write(JSON.stringify(snap, null, 2) + '\n');
  })().catch((err) => {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  });
}
