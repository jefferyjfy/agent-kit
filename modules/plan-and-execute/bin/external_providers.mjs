/**
 * external_providers.mjs — Local Vault-Backed Official Multi-Provider API Manager
 *
 * Security invariants:
 * - API keys are stored ONLY in ~/.agent-vault/external_providers.json (SID ACL / 0600),
 *   NEVER inside plugin .state/ or any Git-tracked config file.
 * - Public views returned to UI/MCP/Sidecar NEVER include raw API keys (only masked hints).
 * - Strictly isolated from Codex Plus Triple-Lock (never injects OPENAI_API_KEY into process.env).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';

const VAULT_DIR = path.join(os.homedir(), '.agent-vault');
const VAULT_FILE = path.join(VAULT_DIR, 'external_providers.json');
const WORKBUDDY_PLUGIN_DIR = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'workbuddy-collab');
const WORKBUDDY_STATE_DIR = path.join(WORKBUDDY_PLUGIN_DIR, '.state');
const WORKBUDDY_CONFIG_FILE = path.join(WORKBUDDY_STATE_DIR, 'workbuddy_config.json');
const WORKBUDDY_SESSIONS_FILE = path.join(WORKBUDDY_STATE_DIR, 'workbuddy_sessions.json');
const WORKBUDDY_QUOTA_FILE = path.join(WORKBUDDY_STATE_DIR, 'workbuddy_quota.json');
const WORKBUDDY_CHECKIN_FILE = path.join(WORKBUDDY_STATE_DIR, 'workbuddy_checkin.json');
const WORKBUDDY_CHECKIN_SCRIPT = path.join(WORKBUDDY_PLUGIN_DIR, 'scripts', 'workbuddy_auto_checkin.ps1');
const WORKBUDDY_CHECKIN_TASK_NAME = 'WorkBuddy-Daily-AutoCheckin';

export const WORKBUDDY_MODEL_CATALOG = [
  // Featured 6 flagship models (curated for daily coding, reasoning, long-context & web search)
  { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', vendor: 'DeepSeek', creditRate: '~0.11x', creditBadge: '省分主力', desc: '极速省分 · 联网搜索/快写/总结首选（实测 ~0.2 积分/次）', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro', vendor: 'DeepSeek', creditRate: '~0.5x', creditBadge: '最新推理', desc: '最新 DeepSeek 深度推理旗舰 · 复杂代码与分析', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro', vendor: 'Kimi', creditRate: '~1.2-1.6x', creditBadge: '长文旗舰', desc: '超长上下文理解与多文档深度综合', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'kimi-k3.1-pro-highspeed', label: 'Kimi K3.1 Pro 极速', vendor: 'Kimi', creditRate: '~1.6-2.0x', creditBadge: '高倍极速', desc: 'Kimi K3.1 高吞吐极速版 · 响应更快但倍率较高', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'glm-5.4', label: 'GLM-5.4', vendor: '智谱', creditRate: '~0.7-1.0x', creditBadge: '中文旗舰', desc: '智谱最新旗舰 · 中文写作与结构化工程均衡', featured: true, efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'hy4flash-free', label: '混元 Hy4 Flash (限免)', vendor: '腾讯混元', creditRate: '0x', creditBadge: '0 积分限免', desc: '官方限免零积分消耗 · 日常轻量任务随便跑', featured: true, efforts: ['low', 'medium', 'high'] },
  // Extra 14 models (secondary collapsible fold)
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

export const WORKBUDDY_MODELS = WORKBUDDY_MODEL_CATALOG.map((m) => m.id);
export const WORKBUDDY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const WORKBUDDY_LEGACY_MAP = {
  'default-model': 'deepseek-v4-pro',
  'balanced-model': 'deepseek-v4-pro',
  'primary-model': 'deepseek-v4-pro',
  'deep-model': 'deepseek-v4-pro',
  'fast-model': 'deepseek-v4.1-flash',
  'kimi-k3': 'kimi-k3.1-pro',
  'minimax-m3': 'minimax-m4',
};

export const BUILTIN_PROVIDERS = [
  {
    id: 'deepseek',
    name: 'DeepSeek 官网',
    shortName: 'DeepSeek',
    tag: '官方 API',
    color: '#4f7cff',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com',
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    balanceKind: 'deepseek',
    docsUrl: 'https://platform.deepseek.com/api_keys',
    builtin: true,
  },
  {
    id: 'openai',
    name: 'OpenAI 官网 API',
    shortName: 'OpenAI',
    tag: '官方 API',
    color: '#10b981',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
    models: ['gpt-5', 'gpt-4.1', 'gpt-4.1-mini', 'o3', 'o4-mini'],
    balanceKind: 'none',
    docsUrl: 'https://platform.openai.com/api-keys',
    builtin: true,
  },
  {
    id: 'anthropic',
    name: 'Anthropic 官网 API',
    shortName: 'Anthropic',
    tag: '官方 API',
    color: '#e28759',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    models: ['claude-opus-4-5', 'claude-sonnet-4-5', 'claude-haiku-4-5'],
    balanceKind: 'none',
    docsUrl: 'https://console.anthropic.com/settings/keys',
    builtin: true,
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow 硅基流动',
    shortName: 'SiliconFlow',
    tag: '聚合/国产',
    color: '#8b5cf6',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    models: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen3-235B-A22B'],
    balanceKind: 'siliconflow',
    docsUrl: 'https://cloud.siliconflow.cn/account/ak',
    builtin: true,
  },
  {
    id: 'moonshot',
    name: 'Kimi / Moonshot 官网',
    shortName: 'Kimi',
    tag: '官方 API',
    color: '#06b6d4',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k2-0905-preview',
    models: ['kimi-k2-0905-preview', 'moonshot-v1-128k', 'moonshot-v1-32k'],
    balanceKind: 'moonshot',
    docsUrl: 'https://platform.moonshot.cn/console/api-keys',
    builtin: true,
  },
  {
    id: 'zhipu',
    name: '智谱 BigModel (GLM)',
    shortName: '智谱 GLM',
    tag: '官方 API',
    color: '#3b82f6',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4.5',
    models: ['glm-4.5', 'glm-4-plus', 'glm-4-air'],
    balanceKind: 'none',
    docsUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
    builtin: true,
  },
  {
    id: 'dashscope',
    name: '阿里通义千问 (DashScope)',
    shortName: '通义 Qwen',
    tag: '官方 API',
    color: '#f59e0b',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    models: ['qwen3-max', 'qwen-plus', 'qwen-turbo'],
    balanceKind: 'none',
    docsUrl: 'https://bailian.console.aliyun.com/',
    builtin: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    shortName: 'OpenRouter',
    tag: '全球聚合',
    color: '#ec4899',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'deepseek/deepseek-chat',
    models: ['openai/gpt-5', 'anthropic/claude-sonnet-4', 'deepseek/deepseek-chat', 'deepseek/deepseek-r1'],
    balanceKind: 'openrouter',
    docsUrl: 'https://openrouter.ai/keys',
    builtin: true,
  },
  {
    id: 'hunyuan',
    name: '腾讯云混元 / TokenHub 官方',
    shortName: '腾讯混元',
    tag: '官方 API',
    color: '#22c55e',
    protocol: 'openai',
    baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
    defaultModel: 'hunyuan-turbos-latest',
    models: ['hunyuan-turbos-latest', 'hunyuan-t1-latest', 'hunyuan-lite'],
    balanceKind: 'none',
    docsUrl: 'https://console.cloud.tencent.com/hunyuan/api-key',
    builtin: true,
  },
];

function lockVaultPermissions() {
  try {
    if (process.platform === 'win32') {
      const sid = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
        { encoding: 'utf8', timeout: 3000, windowsHide: true }
      ).trim();
      if (sid && /^S-\d-\d+/.test(sid)) {
        execFileSync('icacls', [VAULT_DIR, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`], {
          stdio: 'ignore',
          timeout: 3000,
          windowsHide: true,
        });
      }
    } else {
      fs.chmodSync(VAULT_DIR, 0o700);
      if (fs.existsSync(VAULT_FILE)) fs.chmodSync(VAULT_FILE, 0o600);
    }
  } catch {
    // Non-fatal fallback; file permissions already restricted via mode where supported
  }
}

function readVaultStore() {
  const fallback = { version: 1, webTaskProviderId: '', providers: {} };
  try {
    if (!fs.existsSync(VAULT_FILE)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(VAULT_FILE, 'utf8').replace(/^\uFEFF/, ''));
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      version: 1,
      webTaskProviderId: typeof parsed.webTaskProviderId === 'string' ? parsed.webTaskProviderId : '',
      providers: parsed.providers && typeof parsed.providers === 'object' ? parsed.providers : {},
    };
  } catch {
    return fallback;
  }
}

function writeVaultStore(store) {
  fs.mkdirSync(VAULT_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${VAULT_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, VAULT_FILE);
  lockVaultPermissions();
}

export function maskApiKey(key) {
  const k = String(key || '').trim();
  if (!k) return '';
  if (k.length <= 8) return '••••' + k.slice(-2);
  return `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

function normalizeUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

function validateSafeBaseUrl(url) {
  const u = normalizeUrl(url);
  if (!u) throw new Error('Base URL 不能为空');
  let parsed;
  try {
    parsed = new URL(u);
  } catch {
    throw new Error(`无效的 Base URL: ${u}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Base URL 仅支持 http:// 或 https:// 协议');
  }
  return u;
}

function mergeProviderRecord(preset, saved) {
  const s = saved && typeof saved === 'object' ? saved : {};
  const apiKey = typeof s.apiKey === 'string' ? s.apiKey.trim() : '';
  const models = Array.isArray(s.models) && s.models.length > 0
    ? s.models.map((x) => String(x).trim()).filter(Boolean)
    : [...(preset?.models || [])];
  const defaultModel = String(s.defaultModel || preset?.defaultModel || models[0] || '').trim();
  if (defaultModel && !models.includes(defaultModel)) models.unshift(defaultModel);

  return {
    id: preset ? preset.id : String(s.id || '').trim(),
    name: String(s.name || preset?.name || s.id || '自定义接口').trim(),
    shortName: String(s.shortName || preset?.shortName || s.name || s.id || 'Custom').trim().slice(0, 18),
    tag: String(s.tag || preset?.tag || '自定义 OpenAI 兼容').trim(),
    color: String(s.color || preset?.color || '#a78bfa').trim(),
    protocol: s.protocol === 'anthropic' || preset?.protocol === 'anthropic' ? 'anthropic' : 'openai',
    baseUrl: normalizeUrl(s.baseUrl || preset?.baseUrl || ''),
    defaultModel,
    models,
    balanceKind: preset?.balanceKind || 'none',
    docsUrl: String(s.docsUrl || preset?.docsUrl || '').trim(),
    builtin: Boolean(preset?.builtin),
    enabled: s.enabled !== undefined ? Boolean(s.enabled) : Boolean(apiKey),
    hasKey: Boolean(apiKey),
    keyMask: maskApiKey(apiKey),
    status: s.status || (apiKey ? 'configured' : 'unconfigured'),
    latencyMs: typeof s.latencyMs === 'number' ? s.latencyMs : null,
    balanceText: typeof s.balanceText === 'string' ? s.balanceText : '',
    discoveredModelsCount: typeof s.discoveredModelsCount === 'number' ? s.discoveredModelsCount : null,
    lastCheckedAt: typeof s.lastCheckedAt === 'string' ? s.lastCheckedAt : '',
    lastError: typeof s.lastError === 'string' ? s.lastError : '',
    _apiKey: apiKey, // stripped before leaving module
  };
}

function stripSecret(rec) {
  const { _apiKey, ...pub } = rec;
  return pub;
}

function getAllInternalProviders(store = readVaultStore()) {
  const list = [];
  const seen = new Set();
  for (const preset of BUILTIN_PROVIDERS) {
    seen.add(preset.id);
    list.push(mergeProviderRecord(preset, store.providers[preset.id]));
  }
  for (const [id, saved] of Object.entries(store.providers || {})) {
    if (seen.has(id) || !saved || typeof saved !== 'object') continue;
    list.push(mergeProviderRecord(null, { ...saved, id }));
  }
  return list;
}

export function getExternalProvidersPublic() {
  const store = readVaultStore();
  const providers = getAllInternalProviders(store).map(stripSecret);
  const configured = providers.filter((p) => p.hasKey && p.enabled);
  const healthy = configured.filter((p) => p.status === 'ok');
  return {
    vaultPath: VAULT_FILE,
    webTaskProviderId: store.webTaskProviderId || '',
    configuredCount: configured.length,
    healthyCount: healthy.length,
    totalCount: providers.length,
    providers,
    workbuddy: getWorkbuddyPublicStatus(),
  };
}

export function saveExternalProvider(input) {
  const a = input && typeof input === 'object' ? input : {};
  const rawId = String(a.id || '').trim().toLowerCase();
  const isNewCustom = !rawId || (!BUILTIN_PROVIDERS.some((p) => p.id === rawId) && !/^[a-z0-9][a-z0-9_-]{1,36}$/.test(rawId));

  let id = rawId;
  if (!id) {
    const slugBase = String(a.name || 'custom')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 20) || 'custom';
    id = `custom-${slugBase}-${Date.now().toString(36).slice(-4)}`;
  } else if (isNewCustom) {
    throw new Error('自定义厂商 ID 需为 2-37 位小写字母、数字、连字符或下划线');
  }

  const store = readVaultStore();
  const preset = BUILTIN_PROVIDERS.find((p) => p.id === id) || null;
  const prev = store.providers[id] || {};

  const baseUrl = validateSafeBaseUrl(a.baseUrl !== undefined ? a.baseUrl : prev.baseUrl || preset?.baseUrl || '');
  const protocol = a.protocol === 'anthropic' || (!a.protocol && (prev.protocol === 'anthropic' || preset?.protocol === 'anthropic'))
    ? 'anthropic'
    : 'openai';

  let apiKey = typeof prev.apiKey === 'string' ? prev.apiKey : '';
  if (a.clearKey === true) {
    apiKey = '';
  } else if (typeof a.apiKey === 'string' && a.apiKey.trim()) {
    apiKey = a.apiKey.trim();
  }

  let models = Array.isArray(prev.models) ? [...prev.models] : [...(preset?.models || [])];
  if (Array.isArray(a.models)) {
    models = a.models.map((x) => String(x).trim()).filter(Boolean);
  } else if (typeof a.models === 'string') {
    models = a.models.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  }
  const defaultModel = String(a.defaultModel !== undefined ? a.defaultModel : prev.defaultModel || preset?.defaultModel || models[0] || '').trim();
  if (defaultModel && !models.includes(defaultModel)) models.unshift(defaultModel);

  const enabled = a.enabled !== undefined ? Boolean(a.enabled) : Boolean(apiKey);

  store.providers[id] = {
    ...prev,
    id,
    name: String(a.name || prev.name || preset?.name || id).trim(),
    shortName: String(a.shortName || prev.shortName || preset?.shortName || a.name || id).trim().slice(0, 18),
    tag: String(a.tag || prev.tag || preset?.tag || '自定义 OpenAI 兼容').trim(),
    color: String(a.color || prev.color || preset?.color || '#a78bfa').trim(),
    protocol,
    baseUrl,
    defaultModel,
    models,
    apiKey,
    enabled,
    status: apiKey ? (prev.status === 'ok' ? 'ok' : 'configured') : 'unconfigured',
    lastError: apiKey ? prev.lastError || '' : '',
    updatedAt: new Date().toISOString(),
  };

  if (!apiKey && store.webTaskProviderId === id) {
    store.webTaskProviderId = '';
  }
  writeVaultStore(store);
  return { savedId: id, state: getExternalProvidersPublic() };
}

export function deleteExternalProvider(id) {
  const cleanId = String(id || '').trim().toLowerCase();
  if (!cleanId) throw new Error('缺少 id');
  const store = readVaultStore();
  const isBuiltin = BUILTIN_PROVIDERS.some((p) => p.id === cleanId);
  if (isBuiltin) {
    // For built-in presets, clearing deletes the saved key & resets overrides
    delete store.providers[cleanId];
  } else {
    delete store.providers[cleanId];
  }
  if (store.webTaskProviderId === cleanId) {
    store.webTaskProviderId = '';
  }
  writeVaultStore(store);
  return getExternalProvidersPublic();
}

export function setWebTaskProvider(providerId) {
  const cleanId = String(providerId || '').trim().toLowerCase();
  const store = readVaultStore();
  if (cleanId && cleanId !== 'workbuddy-cli') {
    const rec = getAllInternalProviders(store).find((p) => p.id === cleanId);
    if (!rec || !rec.hasKey) {
      throw new Error(`厂商 "${cleanId}" 尚未配置有效 API Key，无法设为默认辅助路由`);
    }
  }
  store.webTaskProviderId = cleanId;
  writeVaultStore(store);
  return getExternalProvidersPublic();
}

// ===== Deterministic Anti-CoT-Contamination Sanitizer =====
export function stripReasoningText(text) {
  let s = String(text ?? '');
  if (!s) return '';

  // 1. Strip all closed <think>, <thought>, <reasoning>, <analysis> blocks (case-insensitive)
  s = s.replace(/<(think|thought|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi, '');

  // 2. Strip any unclosed opening reasoning tag through end of string
  s = s.replace(/<(think|thought|reasoning|analysis)\b[^>]*>[\s\S]*$/gi, '');

  // 3. Strip any orphaned closing tags
  s = s.replace(/<\/(think|thought|reasoning|analysis)>/gi, '');

  s = s.trim();

  // 4. Strip leading `思考过程[:：]` / `Reasoning:` preamble blocks followed by blank line or final-answer marker
  const preambleLabel = '(?:思考过程|推理过程|思维链|Reasoning(?:\\s+Process)?|Thinking(?:\\s+Process)?|Chain\\s+of\\s+Thought)';
  const finalLabel = '(?:最终答案|最终结论|最终回答|结论|回答|Final\\s+Answer|Answer)';

  const directFinalRe = new RegExp(
    `^${preambleLabel}\\s*[:：][\\s\\S]*?\\r?\\n\\s*${finalLabel}\\s*[:：]\\s*`,
    'i'
  );
  if (directFinalRe.test(s)) {
    s = s.replace(directFinalRe, '').trim();
  }

  const blankSepRe = new RegExp(
    `^${preambleLabel}\\s*[:：][^\\n]*(?:\\r?\\n(?!\\r?\\n)[^\\n]*)*(?:\\r?\\n\\s*\\r?\\n)+`,
    'i'
  );
  while (blankSepRe.test(s)) {
    const next = s.replace(blankSepRe, '').trim();
    if (!next || next === s) break;
    s = next;
  }

  return s.replace(/\n{3,}/g, '\n\n').trim();
}

// ===== WorkBuddy Monthly Credit Ledger & Auto Check-in Helpers =====
function wbRound1(n) {
  return Math.round((Number(n) || 0) * 10) / 10;
}

function wbRound2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function wbRound3(n) {
  return Math.round((Number(n) || 0) * 1000) / 1000;
}

function getLocalMonthKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getNextMonthResetIso(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth() + 1, 1, 0, 0, 0, 0).toISOString();
}

function writeWorkbuddyJsonAtomic(filePath, data) {
  fs.mkdirSync(WORKBUDDY_STATE_DIR, { recursive: true });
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

function computeWorkbuddyQuotaView(raw) {
  const calibrated = Boolean(raw.calibrated) && typeof raw.monthlyBase === 'number' && Number.isFinite(raw.monthlyBase) && raw.monthlyBase > 0;
  const planLabel = String(raw.planLabel || '').trim() || (calibrated ? '会员积分' : '未校准');
  const monthlyBase = calibrated ? Math.max(0, wbRound2(raw.monthlyBase)) : null;
  const checkinBonus = Math.max(0, wbRound2(raw.checkinBonus));
  const usedBase = Math.max(0, wbRound2(raw.usedBase));
  const trackedUsed = Math.max(0, wbRound3(raw.trackedUsed));
  const monthlyTotal = calibrated ? Math.max(0, wbRound2(monthlyBase + checkinBonus)) : null;
  const usedTotal = Math.max(0, wbRound2(usedBase + trackedUsed));
  const remaining = calibrated ? Math.max(0, wbRound2(monthlyTotal - usedTotal)) : null;
  const remainingPercent =
    calibrated && monthlyTotal > 0 ? Math.min(100, Math.max(0, wbRound1((remaining / monthlyTotal) * 100))) : null;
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

function readAndRolloverWorkbuddyQuotaRaw() {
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
    if (fs.existsSync(WORKBUDDY_QUOTA_FILE)) {
      parsed = JSON.parse(fs.readFileSync(WORKBUDDY_QUOTA_FILE, 'utf8').replace(/^\uFEFF/, ''));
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
  const monthlyBase = calibrated ? wbRound2(parsed.monthlyBase) : null;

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
      writeWorkbuddyJsonAtomic(WORKBUDDY_QUOTA_FILE, rolled);
    } catch {}
    return rolled;
  }

  return {
    monthKey: currentMonth,
    planLabel,
    monthlyBase,
    checkinBonus:
      typeof parsed.checkinBonus === 'number' && Number.isFinite(parsed.checkinBonus) && parsed.checkinBonus >= 0
        ? wbRound2(parsed.checkinBonus)
        : 0,
    usedBase:
      typeof parsed.usedBase === 'number' && Number.isFinite(parsed.usedBase) && parsed.usedBase >= 0
        ? wbRound2(parsed.usedBase)
        : 0,
    trackedUsed:
      typeof parsed.trackedUsed === 'number' && Number.isFinite(parsed.trackedUsed) && parsed.trackedUsed >= 0
        ? wbRound3(parsed.trackedUsed)
        : 0,
    calibrated,
    updatedAt: typeof parsed.updatedAt === 'string' && parsed.updatedAt ? parsed.updatedAt : new Date().toISOString(),
  };
}

export function getWorkbuddyQuota() {
  return computeWorkbuddyQuotaView(readAndRolloverWorkbuddyQuotaRaw());
}

export function updateWorkbuddyQuota(patch) {
  const p = patch && typeof patch === 'object' ? patch : {};
  const raw = readAndRolloverWorkbuddyQuotaRaw();
  const next = { ...raw };

  if (p.resetMonth === true) {
    next.monthKey = getLocalMonthKey();
    next.checkinBonus = 0;
    next.usedBase = 0;
    next.trackedUsed = 0;
    next.calibrated = false;
  }

  if (typeof p.planLabel === 'string' && p.planLabel.trim()) {
    next.planLabel = p.planLabel.trim().slice(0, 40);
  }
  if (p.monthlyBase !== undefined && p.monthlyBase !== null && p.monthlyBase !== '') {
    const n = Number(p.monthlyBase);
    if (Number.isFinite(n) && n > 0) {
      next.monthlyBase = wbRound2(n);
      next.calibrated = true;
    }
  }
  if (p.checkinBonus !== undefined && p.checkinBonus !== null && p.checkinBonus !== '') {
    const n = Number(p.checkinBonus);
    if (Number.isFinite(n) && n >= 0) next.checkinBonus = wbRound2(n);
  }
  if (p.usedBase !== undefined && p.usedBase !== null && p.usedBase !== '') {
    const n = Number(p.usedBase);
    if (Number.isFinite(n) && n >= 0) next.usedBase = wbRound2(n);
  }
  if (p.remaining !== undefined && p.remaining !== null && p.remaining !== '') {
    const rem = Number(p.remaining);
    if (Number.isFinite(rem) && rem >= 0 && typeof next.monthlyBase === 'number' && next.monthlyBase > 0) {
      const monthlyTotal = Math.max(0, wbRound2(next.monthlyBase + next.checkinBonus));
      next.usedBase = Math.max(0, wbRound2(monthlyTotal - rem - next.trackedUsed));
      next.calibrated = true;
    }
  }

  next.updatedAt = new Date().toISOString();
  writeWorkbuddyJsonAtomic(WORKBUDDY_QUOTA_FILE, next);
  return computeWorkbuddyQuotaView(next);
}

export function recordWorkbuddyCreditUsage(creditUsed) {
  if (typeof creditUsed !== 'number' || !Number.isFinite(creditUsed) || creditUsed < 0) {
    return getWorkbuddyQuota();
  }
  const raw = readAndRolloverWorkbuddyQuotaRaw();
  const next = {
    ...raw,
    trackedUsed: wbRound3((Number(raw.trackedUsed) || 0) + creditUsed),
    updatedAt: new Date().toISOString(),
  };
  writeWorkbuddyJsonAtomic(WORKBUDDY_QUOTA_FILE, next);
  return computeWorkbuddyQuotaView(next);
}

let wbCheckinTaskCache = { at: 0, exists: false };
function checkWorkbuddyScheduledTaskExists(bypassCache = false) {
  if (process.platform !== 'win32') return false;
  const now = Date.now();
  if (!bypassCache && now - wbCheckinTaskCache.at < 30000) {
    return wbCheckinTaskCache.exists;
  }
  let exists = false;
  try {
    execFileSync('schtasks.exe', ['/Query', '/TN', WORKBUDDY_CHECKIN_TASK_NAME], {
      encoding: 'utf8',
      timeout: 2500,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    exists = true;
  } catch {
    exists = false;
  }
  wbCheckinTaskCache = { at: now, exists };
  return exists;
}

export function getWorkbuddyCheckinStatus({ bypassTaskCache = false } = {}) {
  const todayDate = getLocalDateKey();
  const defaults = {
    lastDate: '',
    todayClaimed: false,
    lastStatus: 'never',
    streakDays: 0,
    creditsAddedToday: 0,
    lastRunAt: null,
    lastMessage: '',
    history: [],
  };
  let parsed = null;
  try {
    if (fs.existsSync(WORKBUDDY_CHECKIN_FILE)) {
      parsed = JSON.parse(fs.readFileSync(WORKBUDDY_CHECKIN_FILE, 'utf8').replace(/^\uFEFF/, ''));
    }
  } catch {
    parsed = null;
  }
  const src = parsed && typeof parsed === 'object' ? parsed : {};
  const lastDate = typeof src.lastDate === 'string' ? src.lastDate.trim() : '';
  const isToday = lastDate === todayDate;
  return {
    lastDate,
    todayDate,
    todayClaimed: isToday ? Boolean(src.todayClaimed) : false,
    lastStatus: typeof src.lastStatus === 'string' && src.lastStatus ? src.lastStatus : defaults.lastStatus,
    streakDays: Number.isFinite(Number(src.streakDays)) ? Math.max(0, Math.round(Number(src.streakDays))) : 0,
    creditsAddedToday: isToday && Number.isFinite(Number(src.creditsAddedToday)) ? wbRound2(src.creditsAddedToday) : 0,
    lastRunAt: typeof src.lastRunAt === 'string' && src.lastRunAt ? src.lastRunAt : null,
    lastMessage: typeof src.lastMessage === 'string' ? src.lastMessage : '',
    history: Array.isArray(src.history) ? src.history.slice(0, 14) : [],
    scheduledTaskInstalled: checkWorkbuddyScheduledTaskExists(bypassTaskCache),
    scheduledTaskName: WORKBUDDY_CHECKIN_TASK_NAME,
    scriptExists: fs.existsSync(WORKBUDDY_CHECKIN_SCRIPT),
  };
}

export async function runWorkbuddyCheckinNow({ force = false } = {}) {
  if (!fs.existsSync(WORKBUDDY_CHECKIN_SCRIPT)) {
    const checkin = getWorkbuddyCheckinStatus({ bypassTaskCache: true });
    const quota = getWorkbuddyQuota();
    return {
      ok: false,
      exitCode: -1,
      output: '',
      error: `未找到自动签到脚本: ${WORKBUDDY_CHECKIN_SCRIPT}`,
      checkin,
      quota,
      state: getExternalProvidersPublic(),
    };
  }

  const psArgs = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WORKBUDDY_CHECKIN_SCRIPT];
  if (force === true) psArgs.push('-Force');

  const execRes = await new Promise((resolve) => {
    execFile(
      'powershell.exe',
      psArgs,
      { encoding: 'utf8', timeout: 60000, windowsHide: true },
      (err, stdout, stderr) => {
        const outStr = String(stdout || '').trim();
        const errStr = String(stderr || '').trim();
        if (err) {
          resolve({
            ok: false,
            exitCode: typeof err.code === 'number' ? err.code : 1,
            output: outStr,
            error: errStr || err.message || '自动签到脚本执行失败',
          });
          return;
        }
        resolve({
          ok: true,
          exitCode: 0,
          output: outStr,
          error: errStr,
        });
      }
    );
  });

  wbCheckinTaskCache = { at: 0, exists: false };
  const checkin = getWorkbuddyCheckinStatus({ bypassTaskCache: true });
  const quota = getWorkbuddyQuota();
  return {
    ...execRes,
    checkin,
    quota,
    state: getExternalProvidersPublic(),
  };
}

// ===== Official WorkBuddy Code CLI Status & Model Switcher (Zero Credential Read) =====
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
    const out = execFileSync(finder, ['codebuddy'], { encoding: 'utf8', timeout: 2500, windowsHide: true });
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first) return { command: first, prefixArgs: [], displayPath: first };
  } catch {
    // not installed
  }
  return null;
}

function normalizeWbModel(raw, fallback) {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  return WORKBUDDY_LEGACY_MAP[s] || s;
}

function readWorkbuddyConfigFile() {
  const def = {
    defaultModel: 'deepseek-v4-pro',
    searchModel: 'deepseek-v4.1-flash',
    defaultEffort: 'medium',
    lastPing: null,
  };
  try {
    if (!fs.existsSync(WORKBUDDY_CONFIG_FILE)) return def;
    const parsed = JSON.parse(fs.readFileSync(WORKBUDDY_CONFIG_FILE, 'utf8').replace(/^\uFEFF/, ''));
    const merged = { ...def, ...(parsed && typeof parsed === 'object' ? parsed : {}) };
    merged.defaultModel = normalizeWbModel(merged.defaultModel, def.defaultModel);
    merged.searchModel = normalizeWbModel(merged.searchModel, def.searchModel);
    if (!WORKBUDDY_EFFORTS.includes(merged.defaultEffort)) merged.defaultEffort = def.defaultEffort;
    return merged;
  } catch {
    return def;
  }
}

function readWorkbuddySessionsFile() {
  const def = { recent: [], telemetry: { totalCreditsUsed: 0, totalCalls: 0, lastCreditUsed: null, lastModel: '', byModel: {} } };
  try {
    if (!fs.existsSync(WORKBUDDY_SESSIONS_FILE)) return def;
    const parsed = JSON.parse(fs.readFileSync(WORKBUDDY_SESSIONS_FILE, 'utf8').replace(/^\uFEFF/, ''));
    return {
      recent: Array.isArray(parsed?.recent) ? parsed.recent.slice(0, 8) : [],
      telemetry: {
        ...def.telemetry,
        ...(parsed?.telemetry && typeof parsed.telemetry === 'object' ? parsed.telemetry : {}),
        byModel: parsed?.telemetry?.byModel && typeof parsed.telemetry.byModel === 'object' ? parsed.telemetry.byModel : {},
      },
    };
  } catch {
    return def;
  }
}

let wbVersionCache = { at: 0, version: null, binaryPath: null };
export function getWorkbuddyPublicStatus() {
  const bin = discoverWorkbuddyCli();
  const cfg = readWorkbuddyConfigFile();
  const sess = readWorkbuddySessionsFile();
  const now = Date.now();
  let version = wbVersionCache.version;
  if (bin && (wbVersionCache.binaryPath !== bin.displayPath || now - wbVersionCache.at > 60000)) {
    try {
      const pkgPath = path.resolve(path.dirname(bin.displayPath), '..', 'package.json');
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        version = pkg.version || null;
      }
    } catch {
      version = null;
    }
    wbVersionCache = { at: now, version, binaryPath: bin.displayPath };
  }
  const activeMeta = WORKBUDDY_MODEL_CATALOG.find((m) => m.id === cfg.defaultModel) || WORKBUDDY_MODEL_CATALOG[1];
  const searchMeta = WORKBUDDY_MODEL_CATALOG.find((m) => m.id === cfg.searchModel) || WORKBUDDY_MODEL_CATALOG[0];
  return {
    installed: Boolean(bin),
    version: bin ? version : null,
    cotIsolation: true,
    defaultModel: cfg.defaultModel,
    defaultModelMeta: activeMeta,
    searchModel: cfg.searchModel,
    searchModelMeta: searchMeta,
    defaultEffort: cfg.defaultEffort,
    modelCatalog: WORKBUDDY_MODEL_CATALOG,
    supportedModels: WORKBUDDY_MODELS,
    supportedEfforts: WORKBUDDY_EFFORTS,
    lastPing: cfg.lastPing || null,
    telemetry: sess.telemetry,
    quota: getWorkbuddyQuota(),
    checkin: getWorkbuddyCheckinStatus(),
    recentSessions: sess.recent,
  };
}

export function updateWorkbuddyConfig(patch) {
  const p = patch && typeof patch === 'object' ? patch : {};
  fs.mkdirSync(WORKBUDDY_STATE_DIR, { recursive: true });
  const prev = readWorkbuddyConfigFile();
  const next = { ...prev };
  if (typeof p.defaultModel === 'string' && p.defaultModel.trim()) next.defaultModel = p.defaultModel.trim();
  if (typeof p.searchModel === 'string' && p.searchModel.trim()) next.searchModel = p.searchModel.trim();
  if (typeof p.defaultEffort === 'string' && WORKBUDDY_EFFORTS.includes(p.defaultEffort)) {
    next.defaultEffort = p.defaultEffort;
  }
  next.updatedAt = new Date().toISOString();
  fs.writeFileSync(WORKBUDDY_CONFIG_FILE, JSON.stringify(next, null, 2) + '\n', 'utf8');
  // Ensure monthly quota rollover is refreshed whenever WorkBuddy settings/models are updated
  getWorkbuddyQuota();
  return getExternalProvidersPublic();
}

export async function pingWorkbuddyLive() {
  const bin = discoverWorkbuddyCli();
  fs.mkdirSync(WORKBUDDY_STATE_DIR, { recursive: true });
  const prev = readWorkbuddyConfigFile();
  if (!bin) {
    const lastPing = {
      ok: false,
      needsLogin: false,
      latencyMs: null,
      checkedAt: new Date().toISOString(),
      error: '未检测到官方 codebuddy CLI（请运行 npm install -g @tencent-ai/codebuddy-code）',
    };
    fs.writeFileSync(WORKBUDDY_CONFIG_FILE, JSON.stringify({ ...prev, lastPing }, null, 2) + '\n', 'utf8');
    return { ping: lastPing, state: getExternalProvidersPublic() };
  }

  const t0 = Date.now();
  const env = { ...process.env, NO_COLOR: '1', DISABLE_AUTOUPDATER: '1', CODEBUDDY_DISABLE_AUTOUPDATE: '1' };
  for (const k of ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY']) delete env[k];

  let lastPing;
  try {
    const out = execFileSync(
      bin.command,
      [...bin.prefixArgs, '-p', '--output-format', 'json', '--model', 'deepseek-v4.1-flash', '--tools', '', '--permission-mode', 'dontAsk', '只回复两个字：正常'],
      { encoding: 'utf8', timeout: 25000, windowsHide: true, env }
    ).trim();
    const latencyMs = Date.now() - t0;
    if (/Authentication required|Please use \/login/i.test(out)) {
      lastPing = { ok: false, needsLogin: true, latencyMs, checkedAt: new Date().toISOString(), error: '需在终端运行 codebuddy → /login 完成官方会员登录' };
    } else {
      let text = '';
      let creditUsed = null;
      try {
        const parsed = JSON.parse(out);
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        for (const ev of arr) {
          const c = ev?.providerData?.rawUsage?.credit;
          if (typeof c === 'number' && Number.isFinite(c) && c >= 0) {
            creditUsed = Math.round(((creditUsed || 0) + c) * 1000) / 1000;
          }
        }
        const obj = [...arr].reverse().find((x) => x?.type === 'result') || arr[arr.length - 1];
        text = stripReasoningText(String(obj?.result || ''));
        if (!text && obj?.duration_api_ms === 0) {
          throw new Error('AUTH_REQUIRED');
        }
      } catch (e) {
        if (String(e?.message) === 'AUTH_REQUIRED') {
          lastPing = { ok: false, needsLogin: true, latencyMs, checkedAt: new Date().toISOString(), error: '尚未登录官方账号（终端执行 codebuddy → /login）' };
        }
      }
      if (!lastPing) {
        if (typeof creditUsed === 'number' && Number.isFinite(creditUsed) && creditUsed > 0) {
          recordWorkbuddyCreditUsage(creditUsed);
        }
        lastPing = { ok: true, needsLogin: false, latencyMs, creditUsed, pingModel: 'deepseek-v4.1-flash', checkedAt: new Date().toISOString(), replyPreview: text.slice(0, 40) || 'OK', error: '' };
      }
    }
  } catch (err) {
    const msg = String(err?.stderr || err?.stdout || err?.message || err).trim().slice(0, 180);
    const needsLogin = /Authentication required|\/login/i.test(msg);
    lastPing = { ok: false, needsLogin, latencyMs: Date.now() - t0, checkedAt: new Date().toISOString(), error: msg };
  }

  fs.writeFileSync(WORKBUDDY_CONFIG_FILE, JSON.stringify({ ...prev, lastPing }, null, 2) + '\n', 'utf8');
  return { ping: lastPing, state: getExternalProvidersPublic() };
}

async function fetchJsonWithTimeout(url, init, timeoutMs = 9000) {
  const t0 = Date.now();
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const latencyMs = Date.now() - t0;
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, latencyMs, json, text };
}

function redactKey(str, key) {
  let out = String(str || '');
  if (key && key.length >= 6) {
    out = out.split(key).join('[REDACTED]');
  }
  return out.slice(0, 220);
}

async function probeOfficialBalance(rec) {
  const headers = { Authorization: `Bearer ${rec._apiKey}` };
  try {
    if (rec.balanceKind === 'deepseek') {
      const root = rec.baseUrl.replace(/\/v1$/i, '');
      const r = await fetchJsonWithTimeout(`${root}/user/balance`, { method: 'GET', headers }, 8000);
      if (r.ok && r.json && Array.isArray(r.json.balance_infos)) {
        const parts = r.json.balance_infos.map((b) => {
          const sym = b.currency === 'CNY' ? '¥' : b.currency === 'USD' ? '$' : `${b.currency} `;
          return `${sym}${b.total_balance}`;
        });
        return { ok: true, latencyMs: r.latencyMs, balanceText: parts.join(' / ') || (r.json.is_available ? '可用' : '余额不足') };
      }
      return { ok: false, latencyMs: r.latencyMs, error: `HTTP ${r.status}` };
    }

    if (rec.balanceKind === 'siliconflow') {
      const r = await fetchJsonWithTimeout(`${rec.baseUrl}/user/info`, { method: 'GET', headers }, 8000);
      const d = r.json?.data;
      if (r.ok && d && (d.totalBalance !== undefined || d.balance !== undefined)) {
        return { ok: true, latencyMs: r.latencyMs, balanceText: `¥${d.totalBalance ?? d.balance}` };
      }
      return { ok: false, latencyMs: r.latencyMs, error: `HTTP ${r.status}` };
    }

    if (rec.balanceKind === 'moonshot') {
      const r = await fetchJsonWithTimeout(`${rec.baseUrl}/users/me/balance`, { method: 'GET', headers }, 8000);
      const d = r.json?.data;
      if (r.ok && d && d.available_balance !== undefined) {
        return { ok: true, latencyMs: r.latencyMs, balanceText: `¥${Number(d.available_balance).toFixed(2)}` };
      }
      return { ok: false, latencyMs: r.latencyMs, error: `HTTP ${r.status}` };
    }

    if (rec.balanceKind === 'openrouter') {
      const r = await fetchJsonWithTimeout(`${rec.baseUrl}/credits`, { method: 'GET', headers }, 8000);
      const d = r.json?.data;
      if (r.ok && d && typeof d.total_credits === 'number') {
        const rem = Math.max(0, d.total_credits - (d.total_usage || 0));
        return { ok: true, latencyMs: r.latencyMs, balanceText: `$${rem.toFixed(2)} 剩余` };
      }
      return { ok: false, latencyMs: r.latencyMs, error: `HTTP ${r.status}` };
    }
  } catch (err) {
    return { ok: false, latencyMs: null, error: redactKey(err?.message || err, rec._apiKey) };
  }
  return null;
}

export async function testExternalProvider(id) {
  const store = readVaultStore();
  const list = getAllInternalProviders(store);
  const targets = id === 'all' || !id
    ? list.filter((p) => p.hasKey && p.enabled)
    : list.filter((p) => p.id === String(id).trim().toLowerCase());

  if (targets.length === 0) {
    return { tested: 0, state: getExternalProvidersPublic() };
  }

  for (const rec of targets) {
    if (!rec.hasKey) {
      store.providers[rec.id] = {
        ...(store.providers[rec.id] || {}),
        status: 'unconfigured',
        lastError: '尚未填写 API Key',
        lastCheckedAt: new Date().toISOString(),
      };
      continue;
    }

    let ok = false;
    let latencyMs = null;
    let balanceText = '';
    let discoveredModelsCount = null;
    let lastError = '';

    // 1. Official balance endpoint when available
    const bal = await probeOfficialBalance(rec);
    if (bal) {
      if (bal.ok) {
        ok = true;
        latencyMs = bal.latencyMs;
        balanceText = bal.balanceText;
      } else {
        lastError = bal.error || '';
      }
    }

    // 2. Standard /models endpoint probe
    if (!ok || discoveredModelsCount === null) {
      try {
        const headers = rec.protocol === 'anthropic'
          ? { 'x-api-key': rec._apiKey, 'anthropic-version': '2023-06-01' }
          : { Authorization: `Bearer ${rec._apiKey}` };
        const modelsUrl = rec.baseUrl.endsWith('/v1') || rec.baseUrl.includes('/v4')
          ? `${rec.baseUrl}/models`
          : `${rec.baseUrl}/v1/models`;
        const r = await fetchJsonWithTimeout(modelsUrl, { method: 'GET', headers }, 9000);
        if (r.ok) {
          ok = true;
          if (latencyMs === null) latencyMs = r.latencyMs;
          if (Array.isArray(r.json?.data)) discoveredModelsCount = r.json.data.length;
          lastError = '';
        } else if (!ok) {
          const msg = r.json?.error?.message || r.json?.message || `HTTP ${r.status}`;
          lastError = redactKey(msg, rec._apiKey);
          latencyMs = r.latencyMs;
        }
      } catch (err) {
        if (!ok) lastError = redactKey(err?.message || err, rec._apiKey);
      }
    }

    store.providers[rec.id] = {
      ...(store.providers[rec.id] || { id: rec.id, name: rec.name, baseUrl: rec.baseUrl, apiKey: rec._apiKey }),
      status: ok ? 'ok' : 'error',
      latencyMs,
      balanceText: balanceText || (ok ? '连通正常' : ''),
      discoveredModelsCount,
      lastError: ok ? '' : lastError,
      lastCheckedAt: new Date().toISOString(),
    };
  }

  writeVaultStore(store);
  return { tested: targets.length, state: getExternalProvidersPublic() };
}

export async function invokeExternalModel({ providerId, model, prompt, system, maxTokens = 2048, temperature = 0.3 }) {
  const store = readVaultStore();
  const all = getAllInternalProviders(store);
  const chosenId = String(providerId || store.webTaskProviderId || '').trim().toLowerCase();
  const rec = chosenId
    ? all.find((p) => p.id === chosenId)
    : all.find((p) => p.hasKey && p.enabled);

  if (!rec || !rec.hasKey) {
    throw new Error('未找到可用的外部厂商 API Key，请先在 Models & Usage 右下角「扩展 API 池」子页配置官方 API Key。');
  }
  const targetModel = String(model || rec.defaultModel || rec.models[0] || '').trim();
  if (!targetModel) {
    throw new Error(`厂商 "${rec.name}" 尚未配置默认模型 ID。`);
  }

  if (rec.protocol === 'anthropic') {
    const url = `${rec.baseUrl}/messages`;
    const body = {
      model: targetModel,
      max_tokens: Number(maxTokens) || 2048,
      messages: [{ role: 'user', content: String(prompt || '') }],
    };
    if (system) body.system = String(system);
    const r = await fetchJsonWithTimeout(
      url,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': rec._apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify(body),
      },
      60000
    );
    if (!r.ok) {
      throw new Error(`${rec.name} 调用失败 (HTTP ${r.status}): ${redactKey(r.json?.error?.message || r.text, rec._apiKey)}`);
    }
    // Ignore thinking / redacted_thinking / reasoning blocks completely to prevent CoT contamination
    const rawAnthropicText = (Array.isArray(r.json?.content) ? r.json.content : [])
      .filter((c) => {
        if (!c || typeof c !== 'object') return false;
        const t = String(c.type || '').toLowerCase();
        if (t === 'thinking' || t === 'redacted_thinking' || t === 'reasoning' || t === 'thought') return false;
        return t === 'text' || t === 'output_text' || (!t && typeof c.text === 'string');
      })
      .map((c) => c.text || '')
      .join('\n')
      .trim();
    const text = stripReasoningText(rawAnthropicText);
    return {
      providerId: rec.id,
      providerName: rec.name,
      model: targetModel,
      latencyMs: r.latencyMs,
      usage: r.json?.usage || null,
      cotSanitized: true,
      text,
    };
  }

  // Standard OpenAI-compatible /chat/completions
  const url = rec.baseUrl.endsWith('/v1') || rec.baseUrl.includes('/v4')
    ? `${rec.baseUrl}/chat/completions`
    : `${rec.baseUrl}/v1/chat/completions`;
  const messages = [];
  if (system) messages.push({ role: 'system', content: String(system) });
  messages.push({ role: 'user', content: String(prompt || '') });

  const r = await fetchJsonWithTimeout(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rec._apiKey}`,
      },
      body: JSON.stringify({
        model: targetModel,
        messages,
        max_tokens: Number(maxTokens) || 2048,
        temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : 0.3,
      }),
    },
    60000
  );
  if (!r.ok) {
    throw new Error(`${rec.name} 调用失败 (HTTP ${r.status}): ${redactKey(r.json?.error?.message || r.text, rec._apiKey)}`);
  }
  // Explicitly ignore message.reasoning_content / message.reasoning / thinking parts to prevent CoT contamination
  const msgContent = r.json?.choices?.[0]?.message?.content;
  let rawOpenAiText = '';
  if (typeof msgContent === 'string') {
    rawOpenAiText = msgContent;
  } else if (Array.isArray(msgContent)) {
    rawOpenAiText = msgContent
      .filter((part) => {
        if (!part || typeof part !== 'object') return false;
        const t = String(part.type || '').toLowerCase();
        if (t === 'thinking' || t === 'reasoning' || t === 'thought') return false;
        return t === 'text' || t === 'output_text' || (!t && typeof part.text === 'string');
      })
      .map((part) => part.text || '')
      .join('\n');
  }
  const text = stripReasoningText(rawOpenAiText);
  return {
    providerId: rec.id,
    providerName: rec.name,
    model: targetModel,
    latencyMs: r.latencyMs,
    usage: r.json?.usage || null,
    cotSanitized: true,
    text,
  };
}

/**
 * Native SSE streaming invocation for official external API providers (OpenAI & Anthropic).
 * Keeps API keys strictly inside the vault module; streams text_delta & thinking_delta
 * callbacks while returning clean CoT-stripped final text for safe cross-model handoff.
 */
export async function streamExternalModel({
  providerId,
  model,
  system,
  messages,
  maxTokens = 4096,
  temperature = 0.3,
  onDelta,
  signal,
}) {
  const store = readVaultStore();
  const all = getAllInternalProviders(store);
  const targetId = String(providerId || store.webTaskProviderId || '').trim().toLowerCase();
  const rec = targetId ? all.find((p) => p.id === targetId) : all.find((p) => p.hasKey && p.enabled);
  if (!rec) throw new Error(`未找到厂商: ${targetId || '(未指定)'}`);
  if (!rec._apiKey) throw new Error(`厂商 "${rec.name}" 尚未配置 API Key。`);
  const targetModel = String(model || rec.defaultModel || rec.models?.[0] || '').trim();
  if (!targetModel) throw new Error(`厂商 "${rec.name}" 尚未配置默认模型 ID。`);

  const startedAt = Date.now();
  const safeMessages = Array.isArray(messages) && messages.length > 0
    ? messages.map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: String(m.content || ''),
      }))
    : [{ role: 'user', content: '' }];

  const emit = (ev) => {
    try {
      if (typeof onDelta === 'function') onDelta(ev);
    } catch {
      // ignore consumer errors
    }
  };

  let rawText = '';
  let rawThinking = '';
  let usage = null;

  if (rec.protocol === 'anthropic') {
    const url = `${rec.baseUrl}/messages`;
    const body = {
      model: targetModel,
      max_tokens: Number(maxTokens) || 4096,
      stream: true,
      messages: safeMessages,
    };
    if (system) body.system = String(system);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': rec._apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`${rec.name} 调用失败 (HTTP ${res.status}): ${redactKey(errTxt, rec._apiKey)}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buf = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const ev = JSON.parse(payload);
          if (ev.type === 'content_block_delta') {
            if (ev.delta?.type === 'text_delta' && ev.delta.text) {
              rawText += ev.delta.text;
              emit({ type: 'text_delta', delta: ev.delta.text });
            } else if (ev.delta?.type === 'thinking_delta' && ev.delta.thinking) {
              rawThinking += ev.delta.thinking;
              emit({ type: 'thinking_delta', delta: ev.delta.thinking });
            }
          } else if (ev.type === 'message_delta' && ev.usage) {
            usage = { ...(usage || {}), ...ev.usage };
          } else if (ev.type === 'message_start' && ev.message?.usage) {
            usage = { ...(usage || {}), ...ev.message.usage };
          }
        } catch {
          // ignore malformed SSE chunk
        }
      }
    }
  } else {
    const url = rec.baseUrl.endsWith('/v1') || rec.baseUrl.includes('/v4')
      ? `${rec.baseUrl}/chat/completions`
      : `${rec.baseUrl}/v1/chat/completions`;
    const apiMessages = [];
    if (system) apiMessages.push({ role: 'system', content: String(system) });
    apiMessages.push(...safeMessages);
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rec._apiKey}`,
      },
      body: JSON.stringify({
        model: targetModel,
        messages: apiMessages,
        max_tokens: Number(maxTokens) || 4096,
        temperature: Number.isFinite(Number(temperature)) ? Number(temperature) : 0.3,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal,
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      throw new Error(`${rec.name} 调用失败 (HTTP ${res.status}): ${redactKey(errTxt, rec._apiKey)}`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buf = '';
    let inThinkTag = false;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const ev = JSON.parse(payload);
          if (ev.usage) usage = ev.usage;
          const delta = ev.choices?.[0]?.delta;
          if (!delta) continue;
          const rc = delta.reasoning_content || delta.reasoning || '';
          if (rc) {
            rawThinking += rc;
            emit({ type: 'thinking_delta', delta: rc });
          }
          if (typeof delta.content === 'string' && delta.content) {
            let chunk = delta.content;
            if (chunk.includes('<think>')) {
              inThinkTag = true;
              chunk = chunk.replace(/<think>/g, '');
            }
            if (inThinkTag) {
              if (chunk.includes('</think>')) {
                const [th, rest] = chunk.split('</think>');
                if (th) {
                  rawThinking += th;
                  emit({ type: 'thinking_delta', delta: th });
                }
                inThinkTag = false;
                if (rest) {
                  rawText += rest;
                  emit({ type: 'text_delta', delta: rest });
                }
              } else {
                rawThinking += chunk;
                emit({ type: 'thinking_delta', delta: chunk });
              }
            } else {
              rawText += chunk;
              emit({ type: 'text_delta', delta: chunk });
            }
          }
        } catch {
          // ignore malformed chunk
        }
      }
    }
  }

  return {
    providerId: rec.id,
    providerName: rec.name,
    model: targetModel,
    latencyMs: Date.now() - startedAt,
    usage,
    cotSanitized: true,
    thinking: rawThinking.trim(),
    text: stripReasoningText(rawText),
  };
}
