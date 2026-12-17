#!/usr/bin/env node
/**
 * Antigravity Bridge MCP Server — Mounted INSIDE Native DeepSeek Harness (DSH)
 *
 * Gives every model inside Native DSH:
 *   1) One-way read access to ALL Antigravity memories & artifacts (`agy_list_memories`,
 *      `agy_read_memory`, `agy_search_memories`) — 100% CoT-stripped!
 *   2) Sub-agent invocation back into Antigravity's isolated Gemini 4 / Claude 5.5 pool
 *      (`agy_spawn_subagent`) — 100% CoT-stripped!
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  listAntigravityMemories,
  readAntigravityMemory,
  searchAntigravityMemories,
  stripAllCotFromText,
} from './agy_memory_reader.mjs';

const execFileAsync = promisify(execFile);

const SIDEBAR_SUBAGENT_PS1 = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'plan-and-execute',
  'bin',
  'sidebar_subagent.ps1'
);

const TOOLS = [
  {
    name: 'agy_list_memories',
    description:
      '列出用户在 Google Antigravity 中的近期对话记忆列表（含会话 ID、标题、更新时间与产物文档名）。单向只读共享，所有思维链 (CoT) 已 100% 物理剥离。',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: '最多返回条数（默认 15，最大 50）' },
        include_subagents: { type: 'boolean', description: '是否包含子代理会话（默认 false）' },
      },
    },
  },
  {
    name: 'agy_read_memory',
    description:
      '读取指定（或最新 "latest"）Antigravity 会话的完整干净对话上下文与 Markdown 产物（如 plan.md）。所有内部思维链已严格剥离，绝无 CoT 跨模型污染。',
    inputSchema: {
      type: 'object',
      properties: {
        conversation_id: {
          type: 'string',
          description: 'Antigravity 会话 ID；留空或传 "latest" 自动读取最近活跃的主对话记忆。',
        },
        max_turns: { type: 'number', description: '读取最近多少条对话消息（默认 20）' },
        include_artifacts: { type: 'boolean', description: '是否附带会话产物内容（默认 true）' },
      },
    },
  },
  {
    name: 'agy_search_memories',
    description:
      '按关键词全文检索用户在 Antigravity 中的所有历史对话与方案产物（单向共享，100% 已剥离思维链）。',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '搜索关键词' },
        limit: { type: 'number', description: '返回结果上限（默认 8）' },
      },
      required: ['query'],
    },
  },
  {
    name: 'agy_spawn_subagent',
    description:
      '从 DeepSeek Harness 反向调用 Antigravity 隔离池中的子 Agent（支持 Gemini 4 Neon/Hydrogen/Flash 或 Claude Opus/Sonnet 5.5），等待执行完成并返回已彻底剥离思维链的干净结论。',
    inputSchema: {
      type: 'object',
      properties: {
        slot: { type: 'string', description: '复用槽位名（例如 "dsh-helper" 或 "dsh-review"）' },
        engine: { type: 'string', enum: ['auto', 'gemini', 'claude'], description: '目标引擎池（默认 auto）' },
        model: {
          type: 'string',
          enum: ['opus', 'sonnet', 'neon', 'flash'],
          description: '目标模型档位（如 opus / sonnet / neon / flash）',
        },
        task_type: {
          type: 'string',
          enum: ['general', 'recon', 'build', 'review', 'verify', 'writing'],
          description: '任务类型（默认 general）',
        },
        role: { type: 'string', description: '子代理角色名称（如 "Architecture Reviewer"）' },
        title: { type: 'string', description: '简短任务标题' },
        prompt: { type: 'string', description: '发给 Antigravity 子 Agent 的完整任务契约（切勿夹带任何 <think> 思维链）' },
        fresh: { type: 'boolean', description: '是否强制开新会话（盲审或全新无关场景传 true）' },
      },
      required: ['prompt'],
    },
  },
];

async function dispatchAntigravitySubagent(args = {}) {
  if (!fs.existsSync(SIDEBAR_SUBAGENT_PS1)) {
    throw new Error(`未找到 Antigravity 子代理调度器: ${SIDEBAR_SUBAGENT_PS1}`);
  }
  const cleanPrompt = stripAllCotFromText(String(args.prompt || ''));
  if (!cleanPrompt) throw new Error('prompt 不能为空');

  const slot = String(args.slot || 'dsh-bridge-worker').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36) || 'dsh-bridge-worker';
  const engine = ['auto', 'gemini', 'claude'].includes(args.engine) ? args.engine : 'auto';
  const model = ['opus', 'sonnet', 'neon', 'flash'].includes(args.model) ? args.model : 'neon';
  const taskType = ['general', 'recon', 'build', 'review', 'verify', 'writing'].includes(args.task_type)
    ? args.task_type
    : 'general';
  const role = String(args.role || 'DSH Collaborator').slice(0, 48);
  const title = String(args.title || 'DSH 委托子任务').slice(0, 60);

  const dispatchArgs = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    SIDEBAR_SUBAGENT_PS1,
    '-Action',
    'dispatch',
    '-Slot',
    slot,
    '-Engine',
    engine,
    '-Model',
    model,
    '-TaskType',
    taskType,
    '-Role',
    role,
    '-Title',
    title,
    '-TaskPrompt',
    cleanPrompt,
  ];
  if (args.fresh === true) dispatchArgs.push('-Fresh');

  const { stdout: dispOut } = await execFileAsync('powershell.exe', dispatchArgs, {
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });

  const idMatch = String(dispOut || '').match(/CONVERSATION_ID=([a-f0-9-]{20,})/i);
  if (!idMatch) {
    throw new Error(
      `Antigravity 子代理派发未返回 CONVERSATION_ID（请确认 Antigravity IDE 正在运行）。原始输出: ${String(dispOut || '').trim().slice(0, 300)}`
    );
  }
  const convId = idMatch[1];

  const { stdout: waitOut } = await execFileAsync(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      SIDEBAR_SUBAGENT_PS1,
      '-Action',
      'wait',
      '-TargetConversationId',
      convId,
      '-TimeoutSeconds',
      '300',
    ],
    {
      encoding: 'utf8',
      timeout: 320000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    }
  );

  // Strip 100% of any CoT before returning to DSH
  const sanitizedReport = stripAllCotFromText(String(waitOut || ''));
  return {
    ok: true,
    conversationId: convId,
    slot,
    engine,
    model,
    cotStripped: true,
    report: sanitizedReport,
  };
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function okTool(text, structured = null) {
  const res = { content: [{ type: 'text', text }], isError: false };
  if (structured && typeof structured === 'object') res.structuredContent = structured;
  return res;
}

function errTool(text) {
  return { content: [{ type: 'text', text }], isError: true };
}

async function handleCall(name, args = {}) {
  try {
    if (name === 'agy_list_memories') {
      const items = listAntigravityMemories({
        limit: args.limit ?? 15,
        includeSubagents: Boolean(args.include_subagents),
      });
      const lines = [`共找到 ${items.length} 条 Antigravity 历史对话记忆（单向共享 · CoT 已剥离）：`];
      for (const it of items) {
        lines.push(
          `- [${it.conversationId}] ${it.title} · 更新于 ${it.updatedAt}${it.artifacts.length ? ` · 产物: ${it.artifacts.join(', ')}` : ''}`
        );
      }
      return okTool(lines.join('\n'), { items, cotStripped: true });
    }

    if (name === 'agy_read_memory') {
      const mem = readAntigravityMemory(args.conversation_id || 'latest', {
        maxTurns: args.max_turns ?? 20,
        includeArtifacts: args.include_artifacts !== false,
      });
      if (!mem.found) return errTool(mem.error || '未找到对应记忆');
      const lines = [
        `# Antigravity 共享记忆：${mem.title} (${mem.conversationId})`,
        `> 单向只读共享 · 全部内部思考链已物理剥离 (cotStripped=true) · 共 ${mem.turnCount} 条干净对话`,
        '',
      ];
      for (const t of mem.turns) {
        lines.push(`### ${t.role === 'user' ? '用户' : 'Antigravity (干净结论)'}${t.timestamp ? ` [${t.timestamp}]` : ''}`);
        lines.push(t.text);
        lines.push('');
      }
      if (mem.artifacts.length > 0) {
        lines.push('---', '## 关联产物文档');
        for (const a of mem.artifacts) {
          lines.push(`### ${a.name}`, a.content, '');
        }
      }
      return okTool(lines.join('\n'), mem);
    }

    if (name === 'agy_search_memories') {
      const hits = searchAntigravityMemories(args.query, { limit: args.limit ?? 8 });
      const lines = [`检索 "${args.query}" 命中 ${hits.length} 条 Antigravity 记忆（CoT 已剥离）：`];
      for (const h of hits) {
        lines.push(`\n## ${h.title} (${h.conversationId}) · ${h.updatedAt}`);
        for (const t of h.matchedTurns) {
          lines.push(`- [${t.role}]: ${t.text.slice(0, 300)}`);
        }
        for (const a of h.matchedArtifacts) {
          lines.push(`- [产物 ${a.name}]: ${a.preview}`);
        }
      }
      return okTool(lines.join('\n'), { hits, cotStripped: true });
    }

    if (name === 'agy_spawn_subagent') {
      const res = await dispatchAntigravitySubagent(args);
      return okTool(
        `[Antigravity 子代理汇报 · 会话 ${res.conversationId} · CoT 已剥离]\n\n${res.report}`,
        res
      );
    }

    return errTool(`未知工具: ${name}`);
  } catch (err) {
    return errTool(`${name} 执行失败: ${err?.message || String(err)}`);
  }
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  if (!req || typeof req !== 'object' || req.id === undefined || req.id === null) return;

  if (req.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: req.id,
      result: {
        protocolVersion: req.params?.protocolVersion || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'antigravity-bridge-for-dsh', version: '1.0.0' },
      },
    });
    return;
  }

  if (req.method === 'ping') {
    send({ jsonrpc: '2.0', id: req.id, result: {} });
    return;
  }

  if (req.method === 'tools/list') {
    send({ jsonrpc: '2.0', id: req.id, result: { tools: TOOLS } });
    return;
  }

  if (req.method === 'tools/call') {
    const result = await handleCall(req.params?.name, req.params?.arguments || {});
    send({ jsonrpc: '2.0', id: req.id, result });
    return;
  }

  send({
    jsonrpc: '2.0',
    id: req.id,
    error: { code: -32601, message: `Method not found: ${req.method}` },
  });
});
