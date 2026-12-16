#!/usr/bin/env node
/**
 * test_e2e.mjs — Automated cross-OS verification suite for agent-kit.
 * Tests:
 *   1. Manifest integrity (every declared module, template, skill, rule exists)
 *   2. Full install across all 5 harnesses into an isolated temp HOME
 *   3. Template expansion (zero lingering {{...}} placeholders, valid JSON/TOML)
 *   4. Preservation of pre-existing user MCP servers & user rules
 *   5. Strict idempotency (second install produces identical files with 0 duplicate markers)
 *   6. Clean uninstall (removes agent-kit blocks while preserving pre-existing user entries)
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

function runInstaller(args) {
  return execFileSync(process.execPath, [path.join(REPO_ROOT, 'install.mjs'), ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8'
  });
}

function main() {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'manifest.json'), 'utf8'));
  assert.ok(Array.isArray(manifest.modules) && manifest.modules.length >= 9, 'Manifest must declare >= 9 modules');

  // 1. Manifest file integrity check
  for (const mod of manifest.modules) {
    const modDir = path.join(REPO_ROOT, 'modules', mod.id);
    assert.ok(fs.existsSync(modDir), `Missing module dir: ${mod.id}`);
    for (const tpl of mod.templates || []) {
      assert.ok(fs.existsSync(path.join(modDir, tpl.from)), `Missing template ${mod.id}/${tpl.from}`);
    }
    for (const sk of mod.skills || []) {
      assert.ok(fs.existsSync(path.join(modDir, sk, 'SKILL.md')), `Missing skill ${mod.id}/${sk}/SKILL.md`);
    }
    for (const r of mod.rules || []) {
      assert.ok(fs.existsSync(path.join(modDir, r)), `Missing rule ${mod.id}/${r}`);
    }
  }
  console.log('✅ [1/6] Manifest integrity verified.');

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-kit-e2e-'));
  try {
    // Seed pre-existing user configs to verify non-destructive merge
    fs.mkdirSync(path.join(tmpHome, '.gemini', 'config'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpHome, '.gemini', 'config', 'mcp_config.json'),
      JSON.stringify({ mcpServers: { 'user-custom-server': { command: 'echo', args: ['hi'] } } }, null, 2)
    );
    fs.mkdirSync(path.join(tmpHome, '.codex'), { recursive: true });
    fs.writeFileSync(path.join(tmpHome, '.codex', 'config.toml'), 'model = "gpt-6.2-sol"\n');
    fs.writeFileSync(path.join(tmpHome, '.codex', 'AGENTS.md'), '# My Existing Codex Rule\nKeep this untouched.\n');

    // 2. First full install across all 5 harnesses
    runInstaller(['--all', '--home', tmpHome, '--skip-npm']);
    console.log('✅ [2/6] Clean install across all 5 harnesses succeeded.');

    // 3. Verify Antigravity rendered templates + preserved user MCP
    const agyMcp = JSON.parse(fs.readFileSync(path.join(tmpHome, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    assert.ok(agyMcp.mcpServers['user-custom-server'], 'Pre-existing user MCP server must be preserved');
    assert.ok(agyMcp.mcpServers['playwright-chrome'], 'playwright-chrome must be registered');
    assert.ok(!JSON.stringify(agyMcp).includes('{{'), 'Antigravity mcp_config.json must have zero unresolved placeholders');

    const invRaw = fs.readFileSync(path.join(tmpHome, '.gemini', 'config', 'plugins', 'invariant-guard', 'INVARIANTS.json'), 'utf8');
    assert.ok(!invRaw.includes('{{'), 'INVARIANTS.json must have zero unresolved placeholders');
    const invJson = JSON.parse(invRaw);
    assert.ok(invJson.invariants.length >= 15, 'INVARIANTS.json must contain all invariants');
    assert.ok(invJson.invariants[0].file.startsWith(tmpHome), 'INVARIANTS.json path must expand to target HOME');

    const pneMcpRaw = fs.readFileSync(path.join(tmpHome, '.gemini', 'config', 'plugins', 'plan-and-execute', 'mcp_config.json'), 'utf8');
    assert.ok(!pneMcpRaw.includes('{{'), 'plan-and-execute mcp_config.json must have zero unresolved placeholders');
    JSON.parse(pneMcpRaw);

    // Verify Codex TOML + skills + rules
    const codexToml = fs.readFileSync(path.join(tmpHome, '.codex', 'config.toml'), 'utf8');
    assert.ok(codexToml.includes('model = "gpt-6.2-sol"'), 'Pre-existing Codex TOML settings preserved');
    assert.ok(codexToml.includes('[mcp_servers.playwright-chrome]'), 'Codex TOML has playwright-chrome');
    assert.ok(codexToml.includes('[mcp_servers.overleaf-bridge]'), 'Codex TOML has overleaf-bridge');
    assert.ok(fs.existsSync(path.join(tmpHome, '.codex', 'skills', 'explain-like-a-human', 'SKILL.md')), 'Codex skill deployed');
    const codexAgents = fs.readFileSync(path.join(tmpHome, '.codex', 'AGENTS.md'), 'utf8');
    assert.ok(codexAgents.includes('# My Existing Codex Rule'), 'Existing Codex AGENTS.md preserved');
    assert.ok(codexAgents.includes('# 全局科研工作规则'), 'Research protocol merged into Codex AGENTS.md');

    // Verify Pi adapter
    const piMcp = JSON.parse(fs.readFileSync(path.join(tmpHome, '.pi', 'agent', 'mcp.json'), 'utf8'));
    assert.ok(piMcp.mcpServers['playwright-chrome'], 'Pi mcp.json has playwright-chrome');
    assert.ok(piMcp.mcpServers['codex-collab-bridge'], 'Pi mcp.json has codex-collab-bridge');
    assert.ok(fs.existsSync(path.join(tmpHome, '.pi', 'agent', 'skills', 'multi-platform-search', 'SKILL.md')), 'Pi skill deployed');
    assert.ok(fs.existsSync(path.join(tmpHome, '.pi', 'agent', 'AGENTS.md')), 'Pi AGENTS.md created');

    // Verify Claude Code & Cursor adapters
    const claudeJson = JSON.parse(fs.readFileSync(path.join(tmpHome, '.claude.json'), 'utf8'));
    assert.ok(claudeJson.mcpServers['playwright-chrome'], 'Claude mcpServers has playwright-chrome');
    assert.ok(fs.existsSync(path.join(tmpHome, '.claude', 'CLAUDE.md')), 'Claude CLAUDE.md created');
    const cursorJson = JSON.parse(fs.readFileSync(path.join(tmpHome, '.cursor', 'mcp.json'), 'utf8'));
    assert.ok(cursorJson.mcpServers['playwright-chrome'], 'Cursor mcp.json has playwright-chrome');
    console.log('✅ [3/6] All 5 harness outputs & template expansions verified.');

    // 4. Snapshot and test strict idempotency on second install
    const snapToml1 = fs.readFileSync(path.join(tmpHome, '.codex', 'config.toml'), 'utf8');
    const snapCodexAgents1 = fs.readFileSync(path.join(tmpHome, '.codex', 'AGENTS.md'), 'utf8');
    const snapPiAgents1 = fs.readFileSync(path.join(tmpHome, '.pi', 'agent', 'AGENTS.md'), 'utf8');
    runInstaller(['--all', '--home', tmpHome, '--skip-npm']);
    assert.equal(fs.readFileSync(path.join(tmpHome, '.codex', 'config.toml'), 'utf8'), snapToml1, 'Codex TOML must be idempotent');
    assert.equal(fs.readFileSync(path.join(tmpHome, '.codex', 'AGENTS.md'), 'utf8'), snapCodexAgents1, 'Codex AGENTS.md must be idempotent');
    assert.equal(fs.readFileSync(path.join(tmpHome, '.pi', 'agent', 'AGENTS.md'), 'utf8'), snapPiAgents1, 'Pi AGENTS.md must be idempotent');
    console.log('✅ [4/6] Strict idempotency verified (0 duplicate blocks on re-run).');

    // 5. Status check
    const statusOut = runInstaller(['--status', '--home', tmpHome]);
    assert.ok(statusOut.includes('chrome-zero-popup'), 'Status lists modules');
    console.log('✅ [5/6] Status command verified.');

    // 6. Clean uninstall preserves user entries AND removes deployed plugins, skills, and runtime dirs
    // First test user paragraph preservation when surrounding a managed block
    fs.writeFileSync(
      path.join(tmpHome, '.pi', 'agent', 'AGENTS.md'),
      'Line Above\n<!-- agent-kit:start:chrome-zero-popup -->\nmanaged\n<!-- agent-kit:end:chrome-zero-popup -->\nLine Below\n'
    );
    runInstaller(['--uninstall', '--all', '--home', tmpHome]);
    const piAfter = fs.readFileSync(path.join(tmpHome, '.pi', 'agent', 'AGENTS.md'), 'utf8');
    assert.ok(piAfter.includes('Line Above\n\nLine Below'), 'Surrounding user lines must remain separated after uninstall');
    const agyAfter = JSON.parse(fs.readFileSync(path.join(tmpHome, '.gemini', 'config', 'mcp_config.json'), 'utf8'));
    assert.ok(agyAfter.mcpServers['user-custom-server'], 'User MCP server survives uninstall');
    assert.equal(agyAfter.mcpServers['playwright-chrome'], undefined, 'Managed MCP server removed on uninstall');
    assert.ok(!fs.existsSync(path.join(tmpHome, '.gemini', 'config', 'plugins', 'chrome-zero-popup')), 'Antigravity plugin dir removed on uninstall');
    assert.ok(!fs.existsSync(path.join(tmpHome, '.agent-kit', 'runtime', 'chrome-zero-popup')), 'Runtime dir removed on uninstall');
    assert.ok(!fs.existsSync(path.join(tmpHome, '.pi', 'agent', 'skills', 'multi-platform-search')), 'Pi skill dir removed on uninstall');
    const tomlAfter = fs.readFileSync(path.join(tmpHome, '.codex', 'config.toml'), 'utf8');
    assert.ok(tomlAfter.includes('model = "gpt-6.2-sol"'), 'User Codex TOML survives uninstall');
    assert.ok(!tomlAfter.includes('agent-kit:start'), 'Managed Codex TOML block removed');
    const codexAgentsAfter = fs.readFileSync(path.join(tmpHome, '.codex', 'AGENTS.md'), 'utf8');
    assert.ok(codexAgentsAfter.includes('# My Existing Codex Rule'), 'User Codex rules survive uninstall');
    assert.ok(!codexAgentsAfter.includes('agent-kit:start'), 'Managed markdown blocks removed');

    // 7. Corrupt JSON config must fail loudly without wiping user file
    const corruptPath = path.join(tmpHome, '.cursor', 'mcp.json');
    fs.writeFileSync(corruptPath, '{ invalid json // comment\n', 'utf8');
    let threwOnCorrupt = false;
    try {
      runInstaller(['--target', 'cursor', '--home', tmpHome, '--skip-npm']);
    } catch {
      threwOnCorrupt = true;
    }
    assert.ok(threwOnCorrupt, 'Installer must refuse to overwrite corrupt JSON config');
    assert.equal(fs.readFileSync(corruptPath, 'utf8'), '{ invalid json // comment\n', 'Corrupt user config must remain intact');

    // 8. Empty PLAYWRIGHT_MCP_EXTENSION_TOKEN= must NOT be treated as READY
    fs.mkdirSync(path.join(tmpHome, '.agent-vault'), { recursive: true });
    fs.writeFileSync(path.join(tmpHome, '.agent-vault', 'playwright_extension_token'), 'PLAYWRIGHT_MCP_EXTENSION_TOKEN=\n', 'utf8');
    const vaultStatus = runInstaller(['--status', '--home', tmpHome]);
    assert.ok(vaultStatus.includes('MISSING'), 'Empty PLAYWRIGHT_MCP_EXTENSION_TOKEN= must report MISSING');
    console.log('✅ [6/6] Clean uninstall, user-preservation, corrupt-JSON guard & vault validation verified.');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }

  console.log('\n🎉 ALL E2E TESTS PASSED!');
}

main();
