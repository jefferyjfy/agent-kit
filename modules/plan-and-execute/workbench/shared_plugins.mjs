#!/usr/bin/env node
/**
 * Dynamic Antigravity -> WorkBuddy / Parallel Workbench Shared Plugins Bridge
 *
 * Automatically discovers ALL local stdio MCP servers, Skills, and key routing Rules
 * from `~/.gemini/config/mcp_config.json` and `~/.gemini/config/plugins/*`, writes a
 * merged zero-secret MCP config to:
 *   1) `<STATE_DIR>/workbench_shared_mcp.json` (passed to WorkBuddy via `--mcp-config`)
 *   2) `~/.codebuddy/mcp.json` (merged safely so standalone `codebuddy` CLI shares them too)
 *
 * Strictly zero secret extraction: references local launcher wrappers (e.g. launcher.cjs)
 * and never reads/copies Chrome cookies, tokens, or OAuth credentials.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { STATE_DIR } from '../bin/usage_aggregator.mjs';

export const SHARED_MCP_FILE = path.join(STATE_DIR, 'workbench_shared_mcp.json');
export const CODEBUDDY_MCP_FILE = path.join(os.homedir(), '.codebuddy', 'mcp.json');

const AGY_CONFIG_DIR = path.join(os.homedir(), '.gemini', 'config');
const AGY_GLOBAL_MCP = path.join(AGY_CONFIG_DIR, 'mcp_config.json');
const AGY_PLUGINS_DIR = path.join(AGY_CONFIG_DIR, 'plugins');

// Servers that must NEVER be loaded into WorkBuddy itself (prevents self-recursion)
const WORKBUDDY_SELF_EXCLUDES = new Set(['workbuddy-bridge', 'workbuddy-collab_workbuddy-bridge']);

// Servers that are managed by this bridge (tracked in ~/.codebuddy/mcp.json metadata)
const MANAGED_MARKER_FILE = path.join(STATE_DIR, 'codebuddy_managed_mcps.json');

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, filePath);
}

function cloneServerEntry(name, def, { targetHarness = 'workbuddy' } = {}) {
  const entry = {
    command: String(def.command || ''),
    args: Array.isArray(def.args) ? def.args.map((x) => String(x)) : [],
  };
  if (def.env && typeof def.env === 'object') {
    entry.env = { ...def.env };
  }
  if (def.cwd && typeof def.cwd === 'string') {
    entry.cwd = def.cwd;
  }

  // Tag Skydive MCP with the calling harness name (shares single-instance skydive-core.exe cleanly)
  if (name === 'skydive' || name.endsWith('_skydive')) {
    entry.env = { ...(entry.env || {}), SKYDIVE_HARNESS_NAME: targetHarness };
  }

  // For playwright-chrome: keep Jeffrey's Default profile & zero-popup extension token vault via launcher.cjs
  // Use a dedicated session name (`WorkBuddy`) so Antigravity and WorkBuddy don't fight over the same session lock.
  if (name === 'playwright-chrome') {
    const idx = entry.args.indexOf('--session-name');
    if (idx >= 0 && idx + 1 < entry.args.length) {
      entry.args[idx + 1] = targetHarness === 'workbuddy' ? 'WorkBuddy' : entry.args[idx + 1];
    }
  }

  return entry;
}

/**
 * Discover all Antigravity global MCP servers, plugin MCP servers, Skills, and Rules.
 */
export function discoverAntigravityPlugins() {
  const sharedServers = {};
  const sharedMeta = [];
  const hostOnlyPlugins = [];
  const skills = [];
  const pluginDirs = [];

  // 1. Global Antigravity MCP servers (~/.gemini/config/mcp_config.json)
  const globalMcp = readJsonSafe(AGY_GLOBAL_MCP);
  const globalServers = globalMcp?.mcpServers || {};
  for (const [name, def] of Object.entries(globalServers)) {
    if (!def || typeof def !== 'object') continue;
    if (WORKBUDDY_SELF_EXCLUDES.has(name)) continue;
    if (def.command) {
      sharedServers[name] = cloneServerEntry(name, def, { targetHarness: 'workbuddy' });
      sharedMeta.push({
        name,
        source: 'global',
        pluginId: 'global',
        transport: 'stdio',
        shared: true,
        label:
          name === 'playwright-chrome'
            ? '谷歌浏览器控制 (Playwright 零弹窗直连)'
            : name === 'chrome-devtools'
              ? 'Chrome DevTools 调试回退'
              : name,
      });
    } else if (def.url || def.serverUrl) {
      hostOnlyPlugins.push({
        name,
        pluginId: 'global',
        reason: '远程 HTTP/OAuth MCP（由宿主管理鉴权）',
      });
    }
  }

  // 2. Installed Antigravity plugins (~/.gemini/config/plugins/*)
  if (fs.existsSync(AGY_PLUGINS_DIR)) {
    const entries = fs.readdirSync(AGY_PLUGINS_DIR, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      const pluginId = ent.name;
      const dir = path.join(AGY_PLUGINS_DIR, pluginId);
      const pluginJson = readJsonSafe(path.join(dir, 'plugin.json'));
      const mcpJson = readJsonSafe(path.join(dir, 'mcp_config.json'));

      // Collect skills
      const skillsDir = path.join(dir, 'skills');
      if (fs.existsSync(skillsDir)) {
        try {
          for (const sk of fs.readdirSync(skillsDir, { withFileTypes: true })) {
            if (!sk.isDirectory()) continue;
            const skillMd = path.join(skillsDir, sk.name, 'SKILL.md');
            if (fs.existsSync(skillMd)) {
              skills.push({
                id: sk.name,
                pluginId,
                path: skillMd,
              });
            }
          }
        } catch {
          // ignore unreadable skills dir
        }
      }

      // Collect plugin MCP servers
      const servers = mcpJson?.mcpServers || pluginJson?.mcpServers || {};
      const serverNames = Object.keys(servers);
      if (serverNames.length === 0) {
        // Check if it's an Antigravity Marketplace OAuth plugin (like gdocs) with auth providers
        if (pluginId === 'gdocs' || pluginJson?.authProviders || pluginJson?.oauth) {
          hostOnlyPlugins.push({
            name: pluginId,
            pluginId,
            reason: '依赖 Antigravity 内置 Google OAuth 托管（仅宿主内可用）',
          });
        }
        continue;
      }

      for (const [rawName, def] of Object.entries(servers)) {
        if (!def || typeof def !== 'object') continue;
        if (WORKBUDDY_SELF_EXCLUDES.has(rawName)) continue;
        if (def.command) {
          // Avoid key collisions while keeping clean intuitive tool prefixes (e.g. skydive, overleaf-bridge)
          const key = sharedServers[rawName] ? `${pluginId}_${rawName}` : rawName;
          sharedServers[key] = cloneServerEntry(rawName, def, { targetHarness: 'workbuddy' });
          pluginDirs.push(dir);
          sharedMeta.push({
            name: key,
            source: 'plugin',
            pluginId,
            transport: 'stdio',
            shared: true,
            label:
              rawName === 'skydive'
                ? 'Skydive 桌面看屏 / 红框引导 / 后台 UIA'
                : rawName === 'overleaf-bridge'
                  ? 'Overleaf 实时读写与编译桥接'
                  : rawName === 'codex-collab-bridge'
                    ? 'Codex Plus 协同与盲审桥接'
                    : rawName === 'todo'
                      ? 'Plan & Execute Todo / 配额桥接'
                      : `${pluginId} (${rawName})`,
          });
        } else if (def.url || def.serverUrl) {
          hostOnlyPlugins.push({
            name: rawName,
            pluginId,
            reason: `远程托管 MCP (${def.url || def.serverUrl})，需宿主 OAuth 授权`,
          });
        }
      }
    }
  }

  return {
    mcpServers: sharedServers,
    sharedMeta,
    hostOnlyPlugins,
    skills,
    pluginDirs: [...new Set(pluginDirs)],
    syncedAt: new Date().toISOString(),
  };
}

/**
 * Sync discovered local Antigravity MCP servers to:
 *  - `<STATE_DIR>/workbench_shared_mcp.json` (used by Parallel Workbench `--mcp-config`)
 *  - `~/.codebuddy/mcp.json` (so standalone `codebuddy` CLI shares them too)
 */
export function syncSharedPluginsForWorkbuddy({ writeGlobalCodebuddy = true } = {}) {
  const discovered = discoverAntigravityPlugins();

  // 1. Write dedicated Workbench merged MCP config
  writeJsonAtomic(SHARED_MCP_FILE, {
    mcpServers: discovered.mcpServers,
  });

  // 2. Merge cleanly into ~/.codebuddy/mcp.json without deleting user-added custom servers
  let globalSynced = false;
  if (writeGlobalCodebuddy) {
    try {
      const existing = readJsonSafe(CODEBUDDY_MCP_FILE) || {};
      const prevManaged = readJsonSafe(MANAGED_MARKER_FILE)?.managedNames || [];
      const mergedServers = { ...(existing.mcpServers || {}) };

      // Remove stale previously-managed entries that were uninstalled from Antigravity
      for (const oldName of prevManaged) {
        if (!discovered.mcpServers[oldName]) {
          delete mergedServers[oldName];
        }
      }
      // Upsert current Antigravity shared stdio servers
      for (const [k, v] of Object.entries(discovered.mcpServers)) {
        mergedServers[k] = v;
      }

      writeJsonAtomic(CODEBUDDY_MCP_FILE, {
        ...existing,
        mcpServers: mergedServers,
      });
      writeJsonAtomic(MANAGED_MARKER_FILE, {
        managedNames: Object.keys(discovered.mcpServers),
        updatedAt: discovered.syncedAt,
      });
      globalSynced = true;
    } catch {
      globalSynced = false;
    }
  }

  return {
    mcpConfigPath: SHARED_MCP_FILE,
    codebuddyMcpPath: CODEBUDDY_MCP_FILE,
    globalSynced,
    sharedServerNames: Object.keys(discovered.mcpServers),
    sharedMeta: discovered.sharedMeta,
    hostOnlyPlugins: discovered.hostOnlyPlugins,
    skillsCount: discovered.skills.length,
    skills: discovered.skills,
    syncedAt: discovered.syncedAt,
  };
}

/**
 * Build `--allowedTools` patterns for all shared Antigravity MCP servers so headless
 * WorkBuddy turns can invoke playwright-chrome, skydive, overleaf-bridge, etc. without stalling.
 */
export function buildAllowedMcpToolPatterns(serverNames = []) {
  // CodeBuddy v2.191+ discovers deferred MCP tools via `ToolSearch` and invokes them via `DeferExecuteTool`.
  // Pre-authorizing both alongside `mcp__<server>__*` enables seamless MCP execution in headless mode
  // while `--disallowedTools` still strictly protects filesystem/shell write boundaries in read_only mode.
  const patterns = ['ToolSearch', 'DeferExecuteTool'];
  for (const name of serverNames) {
    if (!name) continue;
    patterns.push(`mcp__${name}__*`);
  }
  return patterns;
}

/**
 * Build concise shared-plugin routing instructions injected via `--append-system-prompt`
 * so WorkBuddy knows about and obeys all Antigravity plugin routing & safety rules.
 */
export function buildSharedPluginsSystemGuidance(syncInfo) {
  const names = syncInfo?.sharedServerNames || [];
  if (names.length === 0) return '';
  const lines = [
    '[共享 Antigravity 插件与工具路由规则]',
    `你已直接挂载本机共享的 Antigravity MCP 插件：${names.join(', ')}。`,
  ];
  if (names.includes('playwright-chrome')) {
    lines.push(
      '- 操作用户已登录的桌面 Google Chrome 浏览器（网页浏览/点击/填表/读页）时，优先使用 `playwright-chrome` MCP 工具（零弹窗直连用户桌面 Chrome），严禁另开空白浏览器，严禁读取 Chrome Cookies/Login Data 等本地凭据；遇到登录/2FA/验证码/最终提交支付必须停下由用户亲自确认。'
    );
  }
  if (names.includes('skydive')) {
    lines.push(
      '- 观察/红框引导/操作原生 Windows 桌面应用（非网页）时，使用 `skydive` MCP（`skydive_list_windows`、`skydive_observe`、`skydive_annotate`、`skydive_act`、`skydive_status`）。优先用 `guide`（红框标注）或 `background`（后台 UIA，不抢鼠标）；网页任务走 `playwright-chrome`，不要用 `skydive_act` 点 Chrome 网页。'
    );
  }
  if (names.includes('overleaf-bridge')) {
    lines.push(
      '- 操作 Overleaf 项目时，使用 `overleaf-bridge` MCP（先 `overleaf_list_tabs` / `overleaf_read_file`，修改传 `expected_sha256` 并 `overleaf_recompile` 验证）。'
    );
  }
  if (names.includes('codex-collab-bridge')) {
    lines.push(
      '- 需要跨模型盲审或深度代码审计时，可调用 `codex-collab-bridge` MCP（遵循 Triple-Lock 纯 Plus 会员锁）。'
    );
  }
  if (Array.isArray(syncInfo?.skills) && syncInfo.skills.length > 0) {
    const sampleSkills = syncInfo.skills.slice(0, 18).map((s) => `${s.id} (${s.path})`);
    lines.push(
      `- 你可直接读取以下共享 Antigravity 技能说明按需执行：${sampleSkills.join('；')}。`
    );
  }
  return lines.join('\n');
}
