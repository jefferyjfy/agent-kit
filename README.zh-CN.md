# ⚡ agent-kit — 跨 Harness 一键 AI Agent 装机套件

> **一个 GitHub 仓库 · 零密钥泄露 · 零硬编码路径 · 一行命令在任何新电脑或任意 AI Harness 上满血还原全套 MCP、Skills、Rules 与安全闸门。**

[English README](./README.md)

---

## 为什么做 `agent-kit`？

当你自己打磨的 MCP Server、Agent Skills（`SKILL.md`）、全局规则（`AGENTS.md`）和 `PreToolUse` 铁律钩子越来越多时，换一台新电脑，或者同时使用 **Antigravity、ChatGPT Codex、Pi（`pi-coding-agent`）、Claude Code、Cursor** 等不同 Harness，重复配置既繁琐又容易漏掉安全边界。

**`agent-kit`** 采用**黄金混合态（Golden Hybrid）架构**：
1. **核心资产统一纯净存放（`modules/`）**：所有 MCP、Skill、Rule 彻底去除用户名硬编码（全部使用 `{{HOME}}`、`{{MODULE_DIR}}`、`{{PLUGINS_DIR}}` 参数化模板）和运行态缓存（`.state/`、`sessions.json`）。
2. **跨 Harness 薄适配器（`install.mjs`）**：自动识别本机已装的 Harness，幂等写入对应原生配置（Antigravity `mcp_config.json` & `plugins/`、Codex `~/.codex/config.toml` & `skills/`、Pi `~/.pi/agent/`、Claude Code `~/.claude.json` & `CLAUDE.md`、Cursor `~/.cursor/mcp.json`），绝不覆盖你原有的自定义配置。
3. **机密物理隔离（`~/.agent-vault/`）**：密钥永远不进 Git、不进 `mcp_config.json`、不进 AI 对话框。新电脑只需运行一次本机保险箱弹窗（如 Chrome `Playwright Extension` 密钥绑定）即可跨关机重启永久免弹窗。
4. **铁血防泄露红灯闸门（`pre-commit` + GitHub Actions CI）**：每次 `git commit` 自动拦截任何用户名、硬编码路径、Token 密钥或 `.state/` 缓存文件；每次推送在 Windows / Linux / macOS 三平台自动跑全量沙箱安装与幂等回归测试。

---

## 一键安装（换新电脑 / 装新 Harness）

### Windows（PowerShell 一行命令）
```powershell
irm https://raw.githubusercontent.com/jefferyjfy/agent-kit/main/bootstrap.ps1 | iex
```

### macOS / Linux（一行命令）
```bash
curl -fsSL https://raw.githubusercontent.com/jefferyjfy/agent-kit/main/bootstrap.sh | bash
```

### 常用精细控制命令
```bash
# 自动识别本机已安装的 Harness 并全量安装
node install.mjs

# 一次性给 5 大 Harness 全部装齐（Antigravity + Codex + Pi + Claude Code + Cursor）
node install.mjs --all

# 只给 ChatGPT Codex 和 Pi 安装
node install.mjs --target codex,pi

# 只安装指定模块，并在装完后自动弹出本机密钥保险箱完成绑定
node install.mjs --modules chrome-zero-popup,overleaf-bridge-mcp --bind-vault

# 查看状态 / 演练预览 / 干净卸载
node install.mjs --status
node install.mjs --dry-run
node install.mjs --uninstall --target pi
```

---

## 长期维护指南（以后越写越多怎么管？）

1. **1 秒创建全新 Skill / MCP / Plugin 脚手架**：
   ```bash
   node scripts/scaffold.mjs --name my-new-skill --kind skill --desc "我的新技能"
   node scripts/scaffold.mjs --name my-mcp-tool  --kind mcp   --desc "我的新 MCP 服务"
   node scripts/scaffold.mjs --name my-full-pack --kind plugin --desc "完整跨平台插件"
   ```
2. **本地改完插件后，一键同步回仓库 + 自动去敏清洗 + 全量审计**：
   ```bash
   npm run sync    # 自动同步本地改动 -> 剔除 .state/.secrets/硬编码路径 -> 自动跑去敏审计
   npm test        # 隔离沙箱实测 5 大 Harness 安装、幂等性、卸载全绿
   git add -A && git commit -m "feat: update modules" && git push
   ```
3. **本机密钥永远不入库**：
   - 新电脑装好 `chrome-zero-popup` 后，从 Chrome 应用商店安装微软官方 `Playwright Extension`，运行 `node install.mjs --modules chrome-zero-popup --bind-vault`，点 1 下网页上的复制图标即自动锁入 `~/.agent-vault/` 并清空剪贴板，以后每天关机重启都永久零弹窗。

---

## 开源许可

[MIT](./LICENSE) © jefferyjfy
