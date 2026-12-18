import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const name = 'antigravity-bridge-ui';
export const inject = ['connection', 'webServer'];
export const RPC_CHANNEL = '/dsh-antigravity-bridge';

const CONV_ID_RE = /^[a-zA-Z0-9_-]{6,80}$/;

const KNOWN_MCP_CATALOG = {
  antigravity_bridge: {
    label: 'Antigravity 单向记忆与授权回传桥',
    labelEn: 'Antigravity One-Way Memory & Authorized Handoff Bridge',
    tag: 'One-Way Memory',
    description: '单向读取 Antigravity 历史对话/产物记忆（100% 剥离 CoT），并支持经用户显式授权的干净结果回传（子 Agent 严格限定仅用 DSH 内部模型）。',
    descriptionEn: 'One-way CoT-stripped Antigravity memory reader & user-authorized clean handoff (sub-agents strictly restricted to DSH internal models).',
  },
  'playwright-chrome': {
    label: '谷歌浏览器无弹窗直连',
    labelEn: 'Desktop Chrome Zero-Popup Bridge',
    tag: 'Browser',
    description: '静默直连桌面现有 Google Chrome 已登录账号会话，跨重启零远程调试弹窗、后台操作不抢焦点。',
    descriptionEn: 'Zero-popup bridge to signed-in desktop Google Chrome sessions across reboots.',
  },
  skydive: {
    label: 'Skydive 桌面感知与红框引导',
    labelEn: 'Skydive Desktop Perception & Guide HUD',
    tag: 'Win32 UIA',
    description: '原生 Win32 屏幕视觉观测、屏幕青/红框高亮标注教学引导，以及后台零抢鼠标 UIA 控件操控。',
    descriptionEn: 'Native Windows screen perception, on-screen visual highlight annotations, and background UIA automation.',
  },
  'overleaf-bridge': {
    label: 'Overleaf 论文实时同步桥',
    labelEn: 'Overleaf Live LaTeX Bridge',
    tag: 'Academic',
    description: '直接读写浏览器已登录 Overleaf 项目标签页、乐观锁最小 Diff 修改与实时编译日志诊断。',
    descriptionEn: 'Live LaTeX inspection, optimistic-lock diffing, and compile diagnostics on signed-in Overleaf tabs.',
  },
  'codex-collab-bridge': {
    label: 'Codex Plus 三重锁协作桥',
    labelEn: 'Codex Plus Triple-Lock Bridge',
    tag: 'Tri-Model',
    description: '本地 ChatGPT Plus 订阅三重防计费锁（98% 自动熔断零 API 账单），支持契约门禁与跨模型代码盲审。',
    descriptionEn: 'ChatGPT Plus OAuth collaboration with Triple-Lock zero-API-billing guard and blind-first code review.',
  },
  'workbuddy-bridge': {
    label: 'WorkBuddy CLI 协作桥',
    labelEn: 'WorkBuddy Official CLI Bridge',
    tag: 'Multi-Model',
    description: '复用官方 CLI 登录态后台执行联网搜索与多模型协同，自动剥离下级思维链防止跨模型污染。',
    descriptionEn: 'Official WorkBuddy CLI background search and multi-model collaboration with deterministic CoT stripping.',
  },
  plan_todo: {
    label: 'Plan & Execute 看板与配额桥',
    labelEn: 'Plan & Execute Todo & Quota HUD',
    tag: 'Lifecycle',
    description: '驱动右上角实时任务划掉清单（Todo HUD）与 Gemini / Claude / Codex 三模型实时余量看板。',
    descriptionEn: 'Live top-right strikethrough Todo HUD and Tri-Model real-time quota dashboard.',
  },
  'chrome-devtools': {
    label: 'Chrome DevTools 性能诊断',
    labelEn: 'Chrome DevTools Diagnostics',
    tag: 'Performance',
    description: '深度 Web 性能火焰图、LCP 核心指标审计、网络请求追踪与 JS 内存堆快照泄漏排查。',
    descriptionEn: 'Lighthouse audits, LCP flamecharts, network inspection, and heap snapshot diagnostics.',
  },
};

function getDshHome() {
  return path.resolve(process.env.DSH_HOME || path.join(os.homedir(), '.dsh'));
}

function getAgyRoot() {
  return path.join(os.homedir(), '.gemini', 'antigravity');
}

function getAgyConfigDir() {
  return path.join(os.homedir(), '.gemini', 'config');
}

function getBrainDir() {
  return path.join(getAgyRoot(), 'brain');
}

function getAnnotationsDir() {
  return path.join(getAgyRoot(), 'annotations');
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function stripAllCotFromText(raw) {
  if (typeof raw !== 'string' || !raw) return '';
  let text = raw;
  text = text.replace(/<(think|thinking|thought|reasoning|analysis)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  text = text.replace(/<(think|thinking|thought|reasoning|analysis)\b[^>]*>[\s\S]*$/gi, '');
  return text.trim();
}

function decodePbtxtString(escaped) {
  if (!escaped) return '';
  if (/\\[0-3][0-7]{2}/.test(escaped)) {
    const bytes = [];
    for (let i = 0; i < escaped.length; i += 1) {
      if (escaped[i] === '\\' && i + 3 < escaped.length && /^[0-3][0-7]{2}$/.test(escaped.slice(i + 1, i + 4))) {
        bytes.push(parseInt(escaped.slice(i + 1, i + 4), 8));
        i += 3;
      } else if (escaped[i] === '\\' && i + 1 < escaped.length) {
        const next = escaped[i + 1];
        const map = { n: 10, r: 13, t: 9, '"': 34, '\\': 92 };
        bytes.push(map[next] !== undefined ? map[next] : next.charCodeAt(0));
        i += 1;
      } else {
        const buf = Buffer.from(escaped[i], 'utf8');
        for (const b of buf) bytes.push(b);
      }
    }
    return Buffer.from(bytes).toString('utf8');
  }
  try {
    return JSON.parse(`"${escaped}"`);
  } catch {
    return escaped;
  }
}

function readPbtxtMeta(convId) {
  try {
    const filePath = path.join(getAnnotationsDir(), `${convId}.pbtxt`);
    if (!fs.existsSync(filePath)) return { hasAnnotation: false, title: '', isSubagent: false };
    const raw = fs.readFileSync(filePath, 'utf8');
    let title = '';
    const match = raw.match(/title:\s*"((?:[^"\\]|\\.)*)"/);
    if (match) {
      title = decodePbtxtString(match[1]);
    }
    const cleanTitle = stripAllCotFromText(title);
    const isSubagent =
      /is_subagent:\s*true/i.test(raw) ||
      /tags:\s*"peer-subagent"/i.test(raw) ||
      /conversation_group_id:\s*"subagents-/i.test(raw) ||
      cleanTitle.includes('▸');
    return { hasAnnotation: true, title: cleanTitle, isSubagent };
  } catch {
    return { hasAnnotation: false, title: '', isSubagent: false };
  }
}

function listMarkdownArtifacts(convDir) {
  const artifacts = [];
  try {
    const entries = fs.readdirSync(convDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
      const fullPath = path.join(convDir, ent.name);
      const st = fs.statSync(fullPath);
      artifacts.push({
        name: ent.name,
        size: st.size,
        updatedAt: st.mtime.toISOString(),
      });
    }
  } catch {
    // ignore unreadable directory
  }
  artifacts.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  return artifacts;
}

function extractCleanTurnsFromTranscript(transcriptPath, maxTurns = 24) {
  if (!fs.existsSync(transcriptPath)) return [];
  let raw = '';
  try {
    raw = fs.readFileSync(transcriptPath, 'utf8');
  } catch {
    return [];
  }

  const lines = raw.split(/\r?\n/).filter(Boolean);
  const turns = [];

  for (const line of lines) {
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      continue;
    }
    if (!obj || typeof obj !== 'object') continue;

    const evType = String(obj.type || obj.kind || obj.role || '').toLowerCase();
    const src = String(obj.source || '').toLowerCase();
    if (evType.includes('thought') || evType.includes('thinking') || evType.includes('reasoning')) {
      continue;
    }
    if (evType === 'generic' || evType === 'tool_result' || evType === 'tool_call') {
      continue;
    }

    const role =
      evType === 'user_input' ||
      src === 'user_explicit' ||
      evType === 'user' ||
      obj.role === 'user' ||
      obj.sender === 'user' ||
      obj.author === 'user'
        ? 'user'
        : evType === 'planner_response' ||
            src === 'model' ||
            evType === 'assistant' ||
            evType === 'model' ||
            obj.role === 'assistant' ||
            obj.role === 'model'
          ? 'assistant'
          : '';

    let textCandidate = '';
    if (typeof obj.content === 'string') {
      textCandidate = obj.content;
    } else if (typeof obj.text === 'string') {
      textCandidate = obj.text;
    } else if (typeof obj.user_request === 'string') {
      textCandidate = obj.user_request;
    } else if (typeof obj.response === 'string') {
      textCandidate = obj.response;
    } else if (Array.isArray(obj.parts)) {
      textCandidate = obj.parts
        .filter((p) => p && typeof p === 'object' && !p.thought && p.type !== 'thought' && p.type !== 'thinking' && p.type !== 'reasoning')
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .filter(Boolean)
        .join('\n');
    } else if (Array.isArray(obj.content)) {
      textCandidate = obj.content
        .filter((p) => p && typeof p === 'object' && !p.thought && p.type !== 'thought' && p.type !== 'thinking' && p.type !== 'reasoning')
        .map((p) => (typeof p.text === 'string' ? p.text : ''))
        .filter(Boolean)
        .join('\n');
    }

    if (!textCandidate && typeof obj.message === 'string') {
      textCandidate = obj.message;
    }
    if (!textCandidate) continue;

    const urMatch = textCandidate.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
    const inferredRole = urMatch ? 'user' : role;
    if (!inferredRole) continue;

    if (!urMatch && textCandidate.includes('<SYSTEM_MESSAGE>') && !textCandidate.includes('<USER_REQUEST>')) {
      continue;
    }

    const clean = stripAllCotFromText(urMatch ? urMatch[1] : textCandidate);
    if (!clean) continue;

    turns.push({
      role: inferredRole,
      text: clean.length > 3500 ? `${clean.slice(0, 3500)}…[已截断]` : clean,
      timestamp: obj.created_at || obj.timestamp || obj.createdAt || '',
    });
  }

  const cap = Math.max(1, Math.min(80, Number(maxTurns) || 24));
  return turns.slice(-cap);
}

function isHeadlessSubagentTranscript(transcriptPath) {
  try {
    if (!fs.existsSync(transcriptPath)) return false;
    const fd = fs.openSync(transcriptPath, 'r');
    const buf = Buffer.alloc(4096);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    const head = buf.subarray(0, bytesRead).toString('utf8');
    return head.includes('<SYSTEM_MESSAGE>') && head.includes('sender=') && !head.includes('"USER_INPUT"');
  } catch {
    return false;
  }
}

function scanAllAntigravityMemories({ includeSubagents = false } = {}) {
  const brainDir = getBrainDir();
  if (!fs.existsSync(brainDir)) return [];

  let entries = [];
  try {
    entries = fs.readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const items = [];
  for (const ent of entries) {
    if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
    const convId = ent.name;
    if (!CONV_ID_RE.test(convId)) continue;

    const convDir = path.join(brainDir, convId);
    const transcriptPath = path.join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
    const hasTranscript = fs.existsSync(transcriptPath);
    const artifacts = listMarkdownArtifacts(convDir);
    if (!hasTranscript && artifacts.length === 0) continue;

    const meta = readPbtxtMeta(convId);
    const inferredSubagent = meta.isSubagent || (!meta.hasAnnotation && hasTranscript && isHeadlessSubagentTranscript(transcriptPath));
    if (!includeSubagents && inferredSubagent) continue;

    let mtimeMs = 0;
    try {
      mtimeMs = hasTranscript ? fs.statSync(transcriptPath).mtimeMs : fs.statSync(convDir).mtimeMs;
    } catch {
      continue;
    }

    items.push({
      conversationId: convId,
      title: meta.title || `Antigravity 会话 (${convId.slice(0, 8)})`,
      isSubagent: inferredSubagent,
      updatedAt: new Date(mtimeMs).toISOString(),
      mtimeMs,
      artifacts: artifacts.map((a) => a.name),
      hasTranscript,
    });
  }

  items.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return items;
}

function enrichMcpRow(serverName, status = 'mounted') {
  const known = KNOWN_MCP_CATALOG[serverName] || null;
  return {
    serverName,
    label: known ? known.label : serverName,
    labelEn: known ? known.labelEn : serverName,
    tag: known ? known.tag : 'MCP',
    description: known
      ? known.description
      : `来自 Antigravity 本地生态的共享 stdio MCP 服务 (${serverName})。`,
    descriptionEn: known
      ? known.descriptionEn
      : `Shared stdio MCP server (${serverName}) synced from Antigravity.`,
    status,
  };
}

function countSkillsInDirs(skillDirs) {
  const seen = new Set();
  for (const dir of skillDirs) {
    if (typeof dir !== 'string' || !dir || !fs.existsSync(dir)) continue;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
        const skillMd = path.join(dir, ent.name, 'SKILL.md');
        if (fs.existsSync(skillMd)) {
          seen.add(ent.name);
        }
      }
    } catch {
      // ignore unreadable skill root
    }
  }
  return Array.from(seen).sort();
}

function inspectSharedSuperset() {
  const patchPath = path.join(getDshHome(), 'antigravity-shared.patch.yml');
  const configDir = getAgyConfigDir();
  const pluginsDir = path.join(configDir, 'plugins');

  const serverNames = [];
  const seenServers = new Set();
  let skillDirs = [];
  let patchSynced = false;

  if (fs.existsSync(patchPath)) {
    try {
      const raw = fs.readFileSync(patchPath, 'utf8');
      patchSynced = true;
      const serverRegex = /^\s*serverName:\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_-]+))\s*$/gm;
      let match;
      while ((match = serverRegex.exec(raw)) !== null) {
        const srv = (match[1] || match[2] || match[3] || '').trim();
        if (srv && !seenServers.has(srv)) {
          seenServers.add(srv);
          serverNames.push(srv);
        }
      }

      const skillsMatch = raw.match(/^\s*customSkillDirs:\s*(\[[^\r\n]*\])\s*$/m);
      if (skillsMatch) {
        try {
          const parsed = JSON.parse(skillsMatch[1]);
          if (Array.isArray(parsed)) skillDirs = parsed;
        } catch {
          // fallback below
        }
      }
    } catch {
      patchSynced = false;
    }
  }

  if (skillDirs.length === 0 && fs.existsSync(pluginsDir)) {
    try {
      for (const ent of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
        const candidate = path.join(pluginsDir, ent.name, 'skills');
        if (fs.existsSync(candidate)) skillDirs.push(candidate);
      }
    } catch {
      // ignore
    }
  }

  if (serverNames.length === 0) {
    seenServers.add('antigravity_bridge');
    serverNames.push('antigravity_bridge');

    const sanitizeName = (raw) =>
      String(raw === 'todo' ? 'plan_todo' : raw || 'mcp')
        .replace(/[^A-Za-z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .replace(/^_|_$/g, '')
        .slice(0, 32);

    const globalMcp = readJsonSafe(path.join(configDir, 'mcp_config.json'));
    for (const [key, def] of Object.entries(globalMcp?.mcpServers || {})) {
      if (key === 'dsh-bridge' || key === 'dsh-collab_dsh-bridge' || !def?.command) continue;
      const clean = sanitizeName(key);
      if (!seenServers.has(clean)) {
        seenServers.add(clean);
        serverNames.push(clean);
      }
    }

    if (fs.existsSync(pluginsDir)) {
      try {
        for (const ent of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
          if (!ent.isDirectory() || ent.name.startsWith('.') || ent.name === 'dsh-collab') continue;
          const pDir = path.join(pluginsDir, ent.name);
          const cfg = readJsonSafe(path.join(pDir, 'mcp_config.json')) || readJsonSafe(path.join(pDir, 'plugin.json'));
          for (const [key, def] of Object.entries(cfg?.mcpServers || {})) {
            if (!def?.command) continue;
            const clean = sanitizeName(key);
            if (!seenServers.has(clean)) {
              seenServers.add(clean);
              serverNames.push(clean);
            }
          }
        }
      } catch {
        // ignore
      }
    }
  }

  const status = patchSynced ? 'mounted' : 'available';
  const sharedMcps = serverNames.map((srv) => enrichMcpRow(srv, status));
  const skillNames = countSkillsInDirs(skillDirs);
  const firewallHookPath = path.join(pluginsDir, 'dsh-collab', 'hooks', 'dsh_cot_firewall.mjs');

  return {
    patchSynced,
    sharedMcps,
    skillCount: skillNames.length,
    skillRootCount: skillDirs.length,
    skillNames,
    firewallActive: true,
    firewallHookInstalled: fs.existsSync(firewallHookPath),
  };
}

function formatMemoryContext({ title, conversationId, updatedAt, turns, artifacts }) {
  const lines = [
    `[来自 Antigravity 会话《${title}》的共享记忆]`,
    `- 会话 ID: \`${conversationId}\``,
    updatedAt ? `- 更新时间: ${updatedAt}` : null,
    `- 隔离审计: 单向只读共享 (Antigravity → DSH) · 已 100% 物理剥离内部思维链 (CoT)`,
    '',
  ].filter((x) => x !== null);

  if (Array.isArray(turns) && turns.length > 0) {
    lines.push(`### 对话上下文摘录（最近 ${turns.length} 条）`, '');
    for (const turn of turns) {
      const speaker = turn.role === 'user' ? '用户 (User)' : 'Antigravity';
      lines.push(`**${speaker}**:`, turn.text, '');
    }
  }

  if (Array.isArray(artifacts) && artifacts.length > 0) {
    lines.push(`### 关联产物与方案文档（${artifacts.length} 份）`, '');
    for (const art of artifacts) {
      lines.push(`#### 📄 \`${art.name}\``, '', art.content, '');
    }
  }

  lines.push('---', '请基于以上来自 Antigravity 的干净共享记忆上下文，继续在 DeepSeek Harness 中协助我：');
  return lines.join('\n');
}

function getOverview(payload = {}) {
  const includeSubagents = Boolean(payload?.includeSubagents);
  const limit = Math.max(1, Math.min(60, Number(payload?.limit) || 25));
  const allMemories = scanAllAntigravityMemories({ includeSubagents });
  const superset = inspectSharedSuperset();

  return {
    sharedMcps: superset.sharedMcps,
    skillCount: superset.skillCount,
    skillRootCount: superset.skillRootCount,
    skillNames: superset.skillNames,
    patchSynced: superset.patchSynced,
    firewallActive: true,
    firewallHookInstalled: superset.firewallHookInstalled,
    memoriesCount: allMemories.length,
    recentMemories: allMemories.slice(0, limit).map(({ mtimeMs, ...rest }) => rest),
  };
}

function readMemory(payload = {}) {
  let targetId = String(payload?.conversationId || '').trim();
  const maxTurns = Math.max(1, Math.min(60, Number(payload?.maxTurns) || 20));

  if (!targetId || targetId === 'latest') {
    const recent = scanAllAntigravityMemories({ includeSubagents: false });
    if (recent.length === 0) {
      throw new Error('当前未找到任何可读取的 Antigravity 会话记忆。');
    }
    targetId = recent[0].conversationId;
  }

  if (!CONV_ID_RE.test(targetId)) {
    throw new Error('无效的 Antigravity 会话 ID 格式。');
  }

  const convDir = path.join(getBrainDir(), targetId);
  if (!fs.existsSync(convDir)) {
    throw new Error(`未找到指定的 Antigravity 会话目录 (${targetId})。`);
  }

  const meta = readPbtxtMeta(targetId);
  const transcriptPath = path.join(convDir, '.system_generated', 'logs', 'transcript.jsonl');
  const turns = extractCleanTurnsFromTranscript(transcriptPath, maxTurns);

  let updatedAt = '';
  try {
    const st = fs.existsSync(transcriptPath) ? fs.statSync(transcriptPath) : fs.statSync(convDir);
    updatedAt = new Date(st.mtimeMs).toISOString();
  } catch {
    updatedAt = '';
  }

  const artifacts = [];
  for (const art of listMarkdownArtifacts(convDir).slice(0, 6)) {
    try {
      const raw = fs.readFileSync(path.join(convDir, art.name), 'utf8');
      const clean = stripAllCotFromText(raw);
      artifacts.push({
        name: art.name,
        updatedAt: art.updatedAt,
        content: clean.length > 6000 ? `${clean.slice(0, 6000)}…[已截断]` : clean,
      });
    } catch {
      // skip unreadable markdown artifact
    }
  }

  const title = meta.title || `Antigravity 会话 (${targetId.slice(0, 8)})`;
  const formattedContext = formatMemoryContext({
    title,
    conversationId: targetId,
    updatedAt,
    turns,
    artifacts,
  });

  return {
    title,
    conversationId: targetId,
    updatedAt,
    cotStripped: true,
    turns,
    artifacts,
    formattedContext,
  };
}

function searchMemories(payload = {}) {
  const query = String(payload?.query || '').trim();
  const includeSubagents = Boolean(payload?.includeSubagents);
  const limit = Math.max(1, Math.min(30, Number(payload?.limit) || 15));

  if (!query) {
    const all = scanAllAntigravityMemories({ includeSubagents })
      .slice(0, limit)
      .map(({ mtimeMs, ...rest }) => rest);
    return { query: '', hits: all };
  }

  const q = query.toLowerCase();
  const candidates = scanAllAntigravityMemories({ includeSubagents }).slice(0, 50);
  const hits = [];

  for (const item of candidates) {
    if (hits.length >= limit) break;
    const titleMatch = item.title.toLowerCase().includes(q) || item.conversationId.toLowerCase().includes(q);

    let detail;
    try {
      detail = readMemory({ conversationId: item.conversationId, maxTurns: 30 });
    } catch {
      continue;
    }

    const matchedTurns = detail.turns.filter((t) => t.text.toLowerCase().includes(q));
    const matchedArtifacts = detail.artifacts.filter(
      (a) => a.name.toLowerCase().includes(q) || a.content.toLowerCase().includes(q)
    );

    if (titleMatch || matchedTurns.length > 0 || matchedArtifacts.length > 0) {
      hits.push({
        conversationId: item.conversationId,
        title: item.title,
        isSubagent: item.isSubagent,
        updatedAt: item.updatedAt,
        artifacts: item.artifacts,
        hasTranscript: item.hasTranscript,
        matchedTurns: matchedTurns.slice(-2).map((t) => ({
          role: t.role,
          snippet: t.text.length > 220 ? `${t.text.slice(0, 220)}…` : t.text,
        })),
        matchedArtifacts: matchedArtifacts.slice(0, 3).map((a) => ({
          name: a.name,
          snippet: a.content.length > 220 ? `${a.content.slice(0, 220)}…` : a.content,
        })),
        cotStripped: true,
      });
    }
  }

  return { query, hits };
}

function getDshCollabRoot() {
  return path.join(getAgyConfigDir(), 'plugins', 'dsh-collab');
}

function getAuthorizedHandoffsFile() {
  return path.join(getDshCollabRoot(), '.state', 'authorized_handoffs.json');
}

function computeFastAntigravitySignature() {
  const parts = [];
  const pokeFile = path.join(getDshCollabRoot(), '.state', 'realtime_poke.json');
  try {
    if (fs.existsSync(pokeFile)) {
      const st = fs.statSync(pokeFile);
      parts.push(`poke:${Math.floor(st.mtimeMs)}:${st.size}`);
    }
  } catch {}

  const projDir = path.join(getAgyConfigDir(), 'projects');
  try {
    if (fs.existsSync(projDir)) {
      const files = fs.readdirSync(projDir).filter((f) => f.endsWith('.json')).sort();
      let maxM = 0;
      for (const f of files) {
        const m = fs.statSync(path.join(projDir, f)).mtimeMs;
        if (m > maxM) maxM = m;
      }
      parts.push(`proj:${files.length}:${Math.floor(maxM)}`);
    }
  } catch {}

  const brainDir = getBrainDir();
  try {
    if (fs.existsSync(brainDir)) {
      const dirs = fs.readdirSync(brainDir, { withFileTypes: true });
      const stats = [];
      for (const d of dirs) {
        if (!d.isDirectory() || d.name.startsWith('.')) continue;
        const tx = path.join(brainDir, d.name, '.system_generated', 'logs', 'transcript.jsonl');
        try {
          const st = fs.statSync(tx);
          stats.push({ id: d.name, m: Math.floor(st.mtimeMs), s: st.size });
        } catch {}
      }
      stats.sort((a, b) => b.m - a.m);
      for (const top of stats.slice(0, 18)) {
        parts.push(`${top.id.slice(0, 8)}:${top.m}:${top.s}`);
      }
    }
  } catch {}

  return parts.join('|');
}

async function resolveLoopbackAuthCookie(port = 3080) {
  const rtPath = path.join(getDshCollabRoot(), '.state', 'dsh_runtime.json');
  const rt = readJsonSafe(rtPath) || {};
  if (rt.authCookie) return rt.authCookie;

  const logCandidates = [
    path.join(getDshCollabRoot(), '.state', 'dsh_web.log'),
    path.join(getDshHome(), 'launchers', 'dsh.log'),
  ];
  const tokenRe = /dsh web:\s+http:\/\/127\.0\.0\.1:(\d+)\/\?token=([A-Za-z0-9_-]+)/g;
  for (const lf of logCandidates) {
    try {
      if (!fs.existsSync(lf)) continue;
      const raw = fs.readFileSync(lf, 'utf8');
      let latest = null;
      let m;
      tokenRe.lastIndex = 0;
      while ((m = tokenRe.exec(raw)) !== null) {
        if (Number(m[1]) === port && m[2]) latest = m[2];
      }
      if (latest) {
        const res = await fetch(`http://127.0.0.1:${port}/?token=${encodeURIComponent(latest)}`, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(2500),
        });
        const cookies =
          typeof res.headers.getSetCookie === 'function'
            ? res.headers.getSetCookie()
            : [res.headers.get('set-cookie')].filter(Boolean);
        for (const c of cookies) {
          const cm = String(c || '').match(/(dsh-auth-[A-Za-z0-9_-]+=[^;\r\n]+)/);
          if (cm?.[1]) return cm[1].trim();
        }
      }
    } catch {}
  }
  return '';
}

function appendMissingTurnsToLiveSession(ctx, sp) {
  const sessionsSvc = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions;
  const liveSession = sessionsSvc?.get?.(sp.sessionId);
  if (!liveSession || !Array.isArray(liveSession.log) || typeof liveSession.append !== 'function') {
    return { appendedTurns: 0, deferred: false };
  }

  const pairs = Array.isArray(sp.pairs) ? sp.pairs : [];
  if (pairs.length === 0) return { appendedTurns: 0, deferred: false };

  const completedUserIds = new Set();
  let pendingUserMsgId = '';
  let turnHasAssistant = false;
  let openTurn = false;
  let existingLegacyRealCount = 0;
  let hasStepKeyIds = false;
  let maxTurnNum = 0;
  let latestTitle = '';

  let hasSystemHead = false;
  let hasAnySurfaceMessage = false;
  for (const ev of liveSession.log) {
    if (!ev || typeof ev !== 'object') continue;
    if (ev.type === 'system/message') {
      hasSystemHead = true;
      hasAnySurfaceMessage = true;
    } else if (ev.type === 'turn/start') {
      openTurn = true;
      pendingUserMsgId = '';
      turnHasAssistant = false;
      if (typeof ev.data?.turn === 'number' && ev.data.turn > maxTurnNum) {
        maxTurnNum = ev.data.turn;
      }
    } else if (ev.type === 'user/message') {
      hasAnySurfaceMessage = true;
      const uid = String(ev.data?.id || '');
      pendingUserMsgId = uid;
      if (uid.startsWith('agy-u-') && !uid.endsWith('-init')) {
        if (/-s\d+/.test(uid)) {
          hasStepKeyIds = true;
        } else {
          existingLegacyRealCount += 1;
        }
      }
    } else if (ev.type === 'assistant/message') {
      hasAnySurfaceMessage = true;
      turnHasAssistant = true;
    } else if (ev.type === 'turn/end') {
      if (openTurn && pendingUserMsgId && turnHasAssistant) {
        completedUserIds.add(pendingUserMsgId);
      }
      openTurn = false;
      pendingUserMsgId = '';
      turnHasAssistant = false;
    } else if (ev.type === 'session/title' && typeof ev.data?.title === 'string') {
      latestTitle = ev.data.title;
    }
  }

  // Defer cleanly whenever an active turn in DSH has not yet reached `turn/end`,
  // OR if a legacy v0 session already has surface messages without a protected system/message head at surface[0].
  if (openTurn || (hasAnySurfaceMessage && !hasSystemHead)) {
    return { appendedTurns: 0, deferred: true };
  }

  let appendedTurns = 0;
  let deferred = false;
  for (let i = 0; i < pairs.length; i += 1) {
    const p = pairs[i];
    if (completedUserIds.has(p.userMsgId)) continue;
    // Backward-compat guard for sessions initially seeded with legacy 1..N IDs (excluding `-init` placeholder!)
    if (!hasStepKeyIds && i < existingLegacyRealCount) continue;

    const nextTurn = maxTurnNum + 1;
    let startedTurn = false;
    let startedStep = false;
    try {
      liveSession.append('turn/start', { turn: nextTurn });
      startedTurn = true;
      maxTurnNum = nextTurn;
      liveSession.append('step/start', { turn: nextTurn, step: 1 });
      startedStep = true;
      if (!hasSystemHead) {
        liveSession.append(
          'system/message',
          {
            turn: nextTurn,
            step: 1,
            message: {
              id: `agy-sys-${crypto.randomUUID().slice(0, 8)}`,
              role: 'system',
              content: [],
              source: {
                kind: 'system-prompt',
                sections: [],
              },
            },
          },
          { surfaceOp: 'append' }
        );
        hasSystemHead = true;
      }
      liveSession.append(
        'user/message',
        {
          id: p.userMsgId,
          role: 'user',
          content: [{ type: 'text', text: p.userText }],
          source: { kind: 'user' },
        },
        { surfaceOp: 'append' }
      );
      liveSession.append(
        'assistant/message',
        {
          turn: nextTurn,
          step: 1,
          stream: [],
          message: {
            id: p.assistantMsgId,
            role: 'assistant',
            content: [{ type: 'text', text: p.assistantText }],
            source: {
              kind: 'model',
              provider: 'antigravity-realtime',
              model: 'antigravity-cot-stripped',
            },
          },
        },
        { surfaceOp: 'append' }
      );
      liveSession.append('step/end', { turn: nextTurn, step: 1 });
      startedStep = false;
      liveSession.append('turn/end', {
        turn: nextTurn,
        reason: { kind: 'completed' },
      });
      completedUserIds.add(p.userMsgId);
      appendedTurns += 1;
    } catch {
      if (startedStep) {
        try {
          liveSession.append('step/end', { turn: nextTurn, step: 1 });
        } catch {}
      }
      if (startedTurn) {
        try {
          liveSession.append('turn/end', {
            turn: nextTurn,
            reason: { kind: 'interrupted' },
          });
        } catch {}
      }
      deferred = true;
      break;
    }
  }

  if (sp.title && sp.title !== latestTitle) {
    try {
      liveSession.append('session/title', {
        title: sp.title,
        messageSeqs: [],
        source: { kind: 'user' },
      });
    } catch {}
  }

  if (appendedTurns > 0) {
    try {
      const wsReg = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : ctx.workspaceRegistry;
      const list = wsReg?.list?.() || [];
      const matchWs = list.find(
        (w) => String(w?.path || '').toLowerCase() === String(sp.workspacePath || '').toLowerCase()
      );
      const firstSid = matchWs?.sessionIds?.[0];
      if (matchWs && firstSid && firstSid !== sp.sessionId && matchWs.sessionIds.includes(sp.sessionId)) {
        matchWs.insertSessionBefore?.(sp.sessionId, firstSid)?.catch?.(() => {});
      }
    } catch {}
  }

  return { appendedTurns, deferred };
}

function startRealtimeAntigravityMirror(ctx) {
  let lastSig = '';
  let running = false;
  let queued = false;
  let cachedSyncFn = null;
  let cachedCookie = '';

  const runTick = async (force = false) => {
    if (running) {
      queued = true;
      return;
    }
    const sig = computeFastAntigravitySignature();
    if (!force && sig === lastSig) return;

    running = true;
    try {
      if (!cachedSyncFn) {
        const syncModPath = path.join(getDshCollabRoot(), 'server', 'dsh_workspace_sync.mjs');
        if (!fs.existsSync(syncModPath)) return;
        const mod = await import(pathToFileURL(syncModPath).href);
        cachedSyncFn = mod.syncAntigravityWorkspacesAndSessionsToDsh;
      }

      if (!cachedCookie) {
        cachedCookie = await resolveLoopbackAuthCookie(3080);
      }

      const callDshRpc = async (endpoint, argsObj = {}, { timeoutMs = 6000 } = {}) => {
        const doPost = async (cookie) =>
          fetch(`http://127.0.0.1:3080/api/${endpoint}`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(cookie ? { Cookie: cookie } : {}),
            },
            body: JSON.stringify({
              type: 'client-request',
              rpcId: crypto.randomUUID(),
              method: endpoint,
              payload: { args: argsObj ?? {} },
            }),
            signal: AbortSignal.timeout(timeoutMs),
          });

        let res = await doPost(cachedCookie);
        if (res.status === 401 || res.status === 403) {
          cachedCookie = await resolveLoopbackAuthCookie(3080);
          res = await doPost(cachedCookie);
        }
        if (!res.ok) return { ok: false };
        const json = await res.json();
        const inner = json.result ?? json.payload ?? json;
        if (inner && typeof inner === 'object' && inner.ok === false) return { ok: false, error: inner.error };
        return { ok: true, value: inner?.value ?? inner };
      };

      const sessionsSvc = typeof ctx.get === 'function' ? ctx.get('sessions') : ctx.sessions;
      const report = await cachedSyncFn({
        callDshRpc,
        dshRunning: true,
        isLiveSessionLoaded: (sid) => Boolean(sessionsSvc?.get?.(sid)),
        maxConversations: 25,
      });

      let anyDeferred = false;
      if (Array.isArray(report?.sessionPayloads)) {
        for (const sp of report.sessionPayloads) {
          const res = appendMissingTurnsToLiveSession(ctx, sp);
          if (res?.deferred) anyDeferred = true;
        }
      }
      if (!anyDeferred) {
        lastSig = sig;
      }
    } catch {
      // swallow transient file lock errors during active write
    } finally {
      running = false;
      if (queued) {
        queued = false;
        setTimeout(() => runTick(false), 250);
      }
    }
  };

  let debounceTimer = null;
  const scheduleSoon = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => runTick(false), 220);
  };

  const watchers = [];
  const watchDirs = [
    path.join(getDshCollabRoot(), '.state'),
    path.join(getAgyConfigDir(), 'projects'),
    getAnnotationsDir(),
    getBrainDir(),
  ];
  for (const dir of watchDirs) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const w = fs.watch(dir, { persistent: false }, () => scheduleSoon());
      watchers.push(w);
    } catch {}
  }

  const interval = setInterval(() => runTick(false), 1800);
  if (typeof interval.unref === 'function') interval.unref();

  // Initial warm sync 1s after plugin mount
  const initTimer = setTimeout(() => runTick(true), 1000);
  if (typeof initTimer.unref === 'function') initTimer.unref();

  return {
    triggerNow: () => runTick(true),
    dispose: () => {
      clearInterval(interval);
      clearTimeout(initTimer);
      if (debounceTimer) clearTimeout(debounceTimer);
      for (const w of watchers) {
        try {
          w.close();
        } catch {}
      }
    },
  };
}

function publishAuthorizedResult(payload = {}) {
  if (payload?.userAuthorized !== true) {
    throw new Error('需要用户点击确认授权后才可回传结果至 Antigravity。');
  }
  const cleanTitle = stripAllCotFromText(String(payload?.title || 'DSH 授权回传结果')).slice(0, 140);
  const cleanSummary = stripAllCotFromText(String(payload?.summary || ''));
  const cleanDeliverables = stripAllCotFromText(String(payload?.deliverables || ''));
  if (!cleanSummary && !cleanDeliverables) {
    throw new Error('请填写要授权回传给 Antigravity 的结论或产物摘要。');
  }
  const filePath = getAuthorizedHandoffsFile();
  const store = readJsonSafe(filePath) || { version: 1, items: [] };
  const items = Array.isArray(store.items) ? store.items : [];
  const handoff = {
    id: `handoff-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
    title: cleanTitle || 'DSH 授权回传结果',
    summary: cleanSummary,
    deliverables: cleanDeliverables,
    files: [],
    workspacePath: stripAllCotFromText(typeof payload?.workspacePath === 'string' ? payload.workspacePath : '').slice(0, 260),
    sourceLabel: 'dsh_hub_ui_authorized',
    userAuthorized: true,
    cotStripped: true,
    createdAt: new Date().toISOString(),
  };
  store.items = [handoff, ...items].slice(0, 50);
  store.updatedAt = handoff.createdAt;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(store, null, 2) + '\n', 'utf8');
  return handoff;
}

export function apply(ctx) {
  const mirrorDaemon = startRealtimeAntigravityMirror(ctx);
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => () => mirrorDaemon.dispose(), 'antigravity-bridge: realtime-mirror');
  }

  ctx.connection.rpc.handle(
    RPC_CHANNEL,
    async (endpoint, payload) => {
      try {
        if (endpoint === 'overview') {
          await mirrorDaemon.triggerNow();
          return { ok: true, value: getOverview(payload) };
        }
        if (endpoint === 'read-memory') {
          return { ok: true, value: readMemory(payload) };
        }
        if (endpoint === 'search-memories') {
          return { ok: true, value: searchMemories(payload) };
        }
        if (endpoint === 'publish-authorized-result') {
          return { ok: true, value: publishAuthorizedResult(payload) };
        }
        return {
          ok: false,
          error: { code: 'not_found', message: `未知 RPC 操作：${String(endpoint)}` },
        };
      } catch (error) {
        return {
          ok: false,
          error: {
            code: 'invalid_request',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
    { authority: 'loopback' }
  );
}
