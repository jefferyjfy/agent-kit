#!/usr/bin/env node
/**
 * subagent-orchestrator :: Deterministic Models & Usage Role-Routing Hard Gate (PreToolUse Hook)
 *
 * Guarantees that the user's sub-agent division-of-labor settings in `Models & Usage`
 * (`~/.gemini/config/plugins/plan-and-execute/.state/orchestra_roles.json`) take effect
 * IMMEDIATELY with zero silent fallback to Google Gemini `invoke_subagent`:
 *
 *   - `crew-scout` / `research` / `crew-verifier` -> `roles.light` (or `roles.webSearch` for online search)
 *   - `crew-critic`                               -> `roles.executor` / `roles.reviewer`
 *   - `crew-builder` / `self`                     -> `roles.primary` / `roles.builder`
 *
 * Whenever the configured target engine is `workbuddy:*`, `codex-plus`, or `claude-*`,
 * calling Google-quota `invoke_subagent` is HARD-DENIED with the exact MCP/CLI dispatch
 * instructions so WorkBuddy, Codex Plus, and Claude 5.5 quota pools are genuinely utilized.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLAN_EXEC_STATE = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'plan-and-execute',
  '.state'
);
const ROLES_FILE = path.join(PLAN_EXEC_STATE, 'orchestra_roles.json');
const SNAPSHOT_FILE = path.join(PLAN_EXEC_STATE, 'usage_snapshot.json');

const EFFORT_SUFFIXES = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'];

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

export function parseRoleModelSpec(rawSpec) {
  const spec = String(rawSpec || '').trim();
  if (!spec) return { engine: 'gemini', raw: '' };
  const lower = spec.toLowerCase();

  if (lower === 'disabled') {
    return { engine: 'disabled', raw: spec };
  }

  if (lower.startsWith('workbuddy:')) {
    const rest = spec.slice('workbuddy:'.length).trim();
    let model = rest;
    let effort = 'medium';
    for (const eff of EFFORT_SUFFIXES) {
      const suffix = `-${eff}`;
      if (rest.toLowerCase().endsWith(suffix) && rest.length > suffix.length) {
        model = rest.slice(0, -suffix.length);
        effort = eff === 'ultra' || eff === 'persistent' ? 'max' : eff;
        break;
      }
    }
    return { engine: 'workbuddy', model, effort, raw: spec };
  }

  if (lower === 'codex-plus' || lower.startsWith('codex:') || lower.startsWith('gpt-')) {
    const model = lower.startsWith('codex:') ? spec.slice('codex:'.length).trim() : '';
    return { engine: 'codex', model, raw: spec };
  }

  if (lower.includes('claude') || /^opus|^sonnet/i.test(lower)) {
    const isOpus = lower.includes('opus');
    return {
      engine: 'claude',
      modelAlias: isOpus ? 'opus' : 'sonnet',
      raw: spec,
    };
  }

  return { engine: 'gemini', raw: spec };
}

function getCodexQuotaHealth() {
  const snap = readJsonSafe(SNAPSHOT_FILE);
  const codex = snap?.codex;
  if (!codex || typeof codex !== 'object') {
    return { healthyForReview: true, healthyForWrite: true, reason: 'no_snapshot_assumed_healthy' };
  }
  const circuit = String(codex.circuitState || 'CLOSED').toUpperCase();
  if (circuit === 'OPEN') {
    return { healthyForReview: false, healthyForWrite: false, reason: 'circuit_OPEN_98pct' };
  }
  const rem5h = typeof codex.fiveHour?.remainingPercent === 'number' ? codex.fiveHour.remainingPercent : 90;
  const rem7d = typeof codex.sevenDay?.remainingPercent === 'number' ? codex.sevenDay.remainingPercent : 80;
  return {
    healthyForReview: rem5h >= 15 && rem7d >= 10,
    healthyForWrite: rem5h >= 35 && rem7d >= 25,
    rem5h,
    rem7d,
  };
}

function looksLikeWebSearchTask(promptText) {
  const s = String(promptText || '');
  return (
    /\b(web\s*search|search\s+the\s+web|online\s+research)\b/i.test(s) ||
    /(联网搜索|网上搜|查网页|检索官网)/.test(s)
  );
}

export function evaluateRoleRouting(payload, overrides = {}) {
  if (!payload || typeof payload !== 'object') return { decision: 'allow' };
  const toolName = String(payload.tool_name || payload.toolName || '');
  if (toolName !== 'invoke_subagent') return { decision: 'allow' };

  const input = payload.tool_input || payload.toolInput || payload.arguments || {};
  const subType = String(input.TypeName || input.typeName || '').trim();
  const promptText = String(input.Prompt || input.prompt || '');

  // Specialized native multimodal / UI webview agents stay native
  if (subType === 'browser' || subType === 'image-generator') {
    return { decision: 'allow' };
  }

  let roles = overrides.roles;
  if (!roles) {
    if (!fs.existsSync(ROLES_FILE)) {
      return { decision: 'allow' };
    }
    roles = readJsonSafe(ROLES_FILE);
    if (!roles || typeof roles !== 'object') {
      return {
        decision: 'deny',
        reason:
          `[MODELS & USAGE ROLE-ROUTING HARD GATE · CONFIG CORRUPTED] ` +
          `Failed to parse ${ROLES_FILE}; refusing silent Google Gemini fallback for "${subType}". Repair orchestra_roles.json first.`,
      };
    }
  }

  let slotLabel = '';
  let assignedRaw = '';
  let suggestedMode = 'read_only';
  let suggestedTaskType = 'general';

  if (subType === 'crew-scout' || subType === 'research' || subType === 'crew-verifier') {
    if (subType !== 'crew-verifier' && looksLikeWebSearchTask(promptText) && roles.webSearch) {
      slotLabel = '联网搜索 / 资料查证 (webSearch)';
      assignedRaw = roles.webSearch;
      suggestedMode = 'web_search';
      suggestedTaskType = 'web_search';
    } else {
      slotLabel = '只读查代码 / 跑测试 (light)';
      assignedRaw = roles.light || roles.scout || '';
      suggestedMode = 'read_only';
      suggestedTaskType = subType === 'crew-verifier' ? 'verify' : 'recon';
    }
  } else if (subType === 'crew-critic') {
    slotLabel = '后端执行 / 盲审 (executor)';
    assignedRaw = roles.executor || roles.reviewer || '';
    suggestedMode = 'read_only';
    suggestedTaskType = 'review';
  } else if (subType === 'crew-builder' || subType === 'self') {
    slotLabel = '日常动手写代码 / 改文档 (primary)';
    assignedRaw = roles.primary || roles.builder || '';
    suggestedMode = 'workspace_write';
    suggestedTaskType = 'build';
  } else {
    return { decision: 'allow' };
  }

  const parsed = parseRoleModelSpec(assignedRaw);

  if (parsed.engine === 'disabled') {
    return {
      decision: 'deny',
      reason:
        `[MODELS & USAGE ROLE-ROUTING HARD GATE · SLOT DISABLED] ` +
        `Subagent "${subType}" maps to "${slotLabel}", which is explicitly set to "disabled" in Models & Usage. Handle this step directly without spawning "${subType}".`,
    };
  }

  if (parsed.engine === 'workbuddy') {
    const toolHint =
      suggestedMode === 'web_search'
        ? `call_mcp_tool("workbuddy-collab_workbuddy-bridge", "workbuddy_search", { query: "...", model: "${parsed.model}" })`
        : `call_mcp_tool("workbuddy-collab_workbuddy-bridge", "workbuddy_ask", { model: "${parsed.model}", effort: "${parsed.effort}", mode: "${suggestedMode}", prompt: "..." })`;
    return {
      decision: 'deny',
      reason:
        `[MODELS & USAGE ROLE-ROUTING HARD GATE · BLOCKED GOOGLE QUOTA BYPASS] ` +
        `Subagent "${subType}" maps to "${slotLabel}", which the user configured in Models & Usage to ` +
        `"${parsed.raw}" (WorkBuddy membership pool). Do NOT call native invoke_subagent (which burns Google Gemini quota)! ` +
        `Instead, dispatch this task directly to WorkBuddy via ${toolHint} ` +
        `(or run \`node "$HOME/.gemini/config/plugins/workbuddy-collab/bin/workbuddy_exec.mjs" workbuddy_ask --args-file <json>\`).`,
    };
  }

  if (parsed.engine === 'codex') {
    const codexHealth = overrides.codexHealth || getCodexQuotaHealth();
    const canUseCodex =
      suggestedMode === 'workspace_write' ? codexHealth.healthyForWrite : codexHealth.healthyForReview;

    if (canUseCodex) {
      const codexHint =
        suggestedTaskType === 'review'
          ? `call_mcp_tool("codex-collab_codex-collab-bridge", "codex_review", { ... }) or codex_ask({ slot: "blind-review", fresh: true, sandbox: "read-only", prompt: "..." })`
          : `call_mcp_tool("codex-collab_codex-collab-bridge", "codex_ask", { sandbox: "${suggestedMode === 'workspace_write' ? 'workspace-write' : 'read-only'}", prompt: "..." })`;
      return {
        decision: 'deny',
        reason:
          `[MODELS & USAGE ROLE-ROUTING HARD GATE · BLOCKED GOOGLE QUOTA BYPASS] ` +
          `Subagent "${subType}" maps to "${slotLabel}", which the user configured in Models & Usage to ` +
          `"${parsed.raw}" (Codex Plus subscription pool, live 5h/7d quota healthy). ` +
          `Do NOT call native invoke_subagent! Dispatch directly to Codex Plus via ${codexHint}.`,
      };
    }

    return {
      decision: 'deny',
      reason:
        `[MODELS & USAGE ROLE-ROUTING HARD GATE · CODEX PROTECTED FAILOVER] ` +
        `Subagent "${subType}" maps to "${slotLabel}" ("${parsed.raw}"), and Codex Plus 5h/7d quota is currently throttled/protected. ` +
        `Do NOT silently burn Google Gemini invoke_subagent! Fail over to the independent Claude Opus 5.5 pool via \`sidebar_subagent.ps1 -Action dispatch -Slot "<slot>" -Engine claude -Model opus -TaskType ${suggestedTaskType}\` + background \`-Action wait\`.`,
    };
  }

  if (parsed.engine === 'claude') {
    return {
      decision: 'deny',
      reason:
        `[MODELS & USAGE ROLE-ROUTING HARD GATE · BLOCKED GEMINI INHERITANCE] ` +
        `Subagent "${subType}" maps to "${slotLabel}", which is configured in Models & Usage to ` +
        `"${parsed.raw}" (independent Claude 5.5 pool). Native invoke_subagent inherits Gemini when the main window runs Gemini. ` +
        `Dispatch via \`sidebar_subagent.ps1 -Action dispatch -Slot "<slot>" -Engine claude -Model ${parsed.modelAlias} -TaskType ${suggestedTaskType}\` + background \`-Action wait\`.`,
    };
  }

  return { decision: 'allow' };
}

// Run as CLI PreToolUse hook when executed directly
let isMain = false;
try {
  isMain =
    Boolean(process.argv[1]) &&
    path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase();
} catch {
  isMain = false;
}

if (isMain) {
  let raw = '';
  try {
    raw = fs.readFileSync(0, 'utf8').replace(/^\uFEFF/, '').trim();
  } catch {}

  let out = { decision: 'allow' };
  try {
    const payload = raw ? JSON.parse(raw) : {};
    out = evaluateRoleRouting(payload);
  } catch {
    out = {
      decision: 'deny',
      reason: '[MODELS & USAGE ROLE-ROUTING HARD GATE] Malformed hook stdin JSON; failing closed.',
    };
  }

  const outJson = JSON.stringify(
    out.decision === 'deny' ? { decision: 'deny', reason: out.reason } : { decision: 'allow' }
  );
  try {
    fs.writeSync(1, outJson);
  } catch {
    process.stdout.write(outJson);
  }
}
