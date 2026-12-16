<div align="center">

# Overleaf Bridge MCP

**将 AI 编程助手直连到你已登录的 Overleaf 浏览器标签页 —— 零第三方依赖、零 Cookie 提取、零 Chrome 调试弹窗。**

[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Chrome MV3](https://img.shields.io/badge/Chrome-MV3%20(%3E%3D120)-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/mv3/intro/)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](#系统架构)
[![MCP](https://img.shields.io/badge/Protocol-MCP%202024--11--05-6366f1)](https://modelcontextprotocol.io/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

[English](./README.md) | **简体中文**

</div>

---

## 为什么选择 Overleaf Bridge MCP？

过去想让 AI 助手帮忙改 Overleaf 里的 LaTeX 论文或简历，往往只能手动来回复制粘贴、开通付费 Git 同步、挂 Chrome CDP 远程调试（反复弹出高危授权框），甚至冒风险导出 Overleaf Cookie。

**Overleaf Bridge MCP** 采用彻底本地化、无入侵的架构：

- **直写 CodeMirror 6 编辑器**：计算最小前后缀 Diff 事务直接派发给 Overleaf 实时编辑器 —— 完整保留 `Ctrl+Z` 撤销栈与 Overleaf 多人协同同步，并配备 SHA-256 乐观锁、派发前同步竞态复检（`CONCURRENT_EDIT_CONFLICT`）与严格回读校验。
- **零外部 npm 依赖**：stdio MCP Server 与 RFC 6455 WebSocket 服务端完全基于 Node.js (`>= 18`) 标准库实现，甚至无需运行 `npm install`。
- **双向 HMAC-SHA256 挑战-应答鉴权**：原始 256-bit 配对 Token **永不在 WebSocket 明文传输**，也**永不暴露进大模型对话上下文** —— 服务端与扩展双方均须通过 `clientProof` / `serverProof` 双向证明持有共享密钥，防本机恶意端口冒充。
- **多 IDE 并发连接**：支持在单个 Chrome 浏览器中同时连接 **Antigravity**、**Cursor**、**Claude Code** 与 **OpenAI Codex CLI**（自动并发维护 `127.0.0.1:27123–27127` 多个监听端口）。
- **一次性配对，重启电脑后自动重连**：通过本地终端 `npm run token` 完成一次性配对（仅存本机 `~/.overleaf-bridge-mcp/pairing.json` `0600` 权限与 `chrome.storage.local`），重启浏览器或电脑后静默重连。
- **极致安全与隐私红线**：绝不申请 `"cookies"`、`"debugger"`、`"externally_connectable"` 权限，绝不读取浏览器密码或 Cookie，严格 URL 白名单过滤绝不窥探非 Overleaf 标签页。

---

## 系统架构

```mermaid
flowchart LR
    AI["多 AI 助手并发接入<br/>Antigravity / Cursor / Claude Code / Codex"]
    MCP["本地 MCP Server(s)<br/>server/index.mjs (stdio JSON-RPC)"]
    WS["鉴权本地 WebSocket Hub(s)<br/>127.0.0.1:27123–27127<br/>(双向 HMAC-SHA256 + Origin 校验)"]
    SW["Chrome MV3 扩展<br/>background.js (多端口并发 Map SW)"]
    ISO["ISOLATED 内容脚本<br/>isolated.js + Closed Shadow 状态胶囊"]
    MAIN["MAIN 世界脚本 (IIFE 无全局污染)<br/>main.js (CodeMirror 6 EditorView)"]
    OL["你已登录的 Overleaf 标签页<br/>overleaf.com/project/..."]

    AI <-->|"JSON-RPC 2.0 (stdio)"| MCP
    MCP <--> WS
    WS <-->|"ws://127.0.0.1 + 双向 HMAC 鉴权 + 20s 心跳"| SW
    SW <-->|"chrome.tabs.sendMessage"| ISO
    ISO <-->|"会话 Nonce 通道过滤 postMessage"| MAIN
    MAIN <-->|"同步竞态复检 + 最小 CM6 Diff + 精确回读"| OL
```

---

## 三步快速上手

### 第一步：克隆仓库并生成本机配对配置

```bash
git clone https://github.com/jefferyjfy/overleaf-bridge-mcp.git
cd overleaf-bridge-mcp
npm run setup
```

`npm run setup`（无需 `npm install`）会自动在本机 `~/.overleaf-bridge-mcp/pairing.json` 生成专属 256-bit 配对 Token（`0600` 权限），并直接打印所有主流 AI 客户端的可粘贴配置与 `extension/` 扩展路径。

> 本地终端密钥管理命令（仅在本机终端本地读取，原始 Token 绝不进入大模型上下文）：
> - `npm run token` — 在本地终端查看当前 256-bit 配对 Token
> - `npm run rotate-token` — 立即轮换生成全新的配对 Token

### 第二步：加载 Chrome MV3 扩展（一次性操作）

1. 在你平时已登录 Overleaf 的 Chrome 浏览器（Chrome 120+）中打开 `chrome://extensions`。
2. 打开右上角 **开发者模式（Developer mode）**。
3. 点击 **加载已解压的扩展程序（Load unpacked）**，选择本仓库下的 `extension/` 目录。
4. 在本地终端运行 `npm run token`，点击浏览器工具栏上的 **Overleaf Bridge MCP** 图标，粘贴配对 Token，点击 **保存并授权连接 / Pair & Connect**。

### 第三步：在你的 AI 客户端中接入 MCP Server

支持同时在**多个 AI 客户端**中配置 —— 每个客户端自动绑定 `27123–27127` 中首个空闲端口，Chrome 扩展会并发连接所有合法 IDE 端口并同时提供服务。

#### Antigravity（插件模式或 `mcp_config.json`）
- **插件模式**：将本仓库放入（或软链至）你的 Antigravity 插件目录，仓库内置的 `plugin.json`、跨平台 `mcp_config.json`（严格校验 `PLUGIN_ROOT`，缺失时立刻向 `stderr` 报错退出）、`skills/overleaf-bridge/SKILL.md` 与 `rules/AGENTS.md` 将一键生效。
- **手动配置 `mcp_config.json`**：
  ```json
  {
    "mcpServers": {
      "overleaf-bridge": {
        "command": "node",
        "args": ["/你的实际路径/overleaf-bridge-mcp/server/index.mjs"]
      }
    }
  }
  ```

#### Cursor（`.cursor/mcp.json` 或 `~/.cursor/mcp.json`）
```json
{
  "mcpServers": {
    "overleaf-bridge": {
      "command": "node",
      "args": ["/你的实际路径/overleaf-bridge-mcp/server/index.mjs"]
    }
  }
}
```

#### Claude Code（命令行或 `.mcp.json`）
```bash
claude mcp add overleaf-bridge -- node "/你的实际路径/overleaf-bridge-mcp/server/index.mjs"
```

#### OpenAI Codex CLI（`~/.codex/config.toml`）
```toml
[mcp_servers.overleaf-bridge]
command = "node"
args = ["/你的实际路径/overleaf-bridge-mcp/server/index.mjs"]
```

在 Chrome 中打开任意 Overleaf 项目（`https://www.overleaf.com/project/...`），页面右下角极简状态胶囊变为**绿色「已连接 IDE」**，即可直接让 AI 读取、修改、编译并排查 LaTeX 报错！

---

## MCP 工具全览（共 9 个工具）

当浏览器同时打开多个 Overleaf 项目时，所有页面级工具均支持传入 `tab_id` 或 `project_id` 精确定位目标项目；省略时默认操作当前激活或最近访问的 Overleaf 标签页。

| # | 工具名称 | 核心能力 | 主要参数 |
| :-: | :--- | :--- | :--- |
| 1 | `overleaf_get_pairing_info` | 返回本机监听端口、备选端口、扩展实时连接状态、Token 文件路径、已识别标签页及本地 `npm run token` 获取指引（绝不向大模型暴露原始密钥）。 | *（无）* |
| 2 | `overleaf_list_tabs` | 列出 Chrome 中所有已打开的 Overleaf 项目标签页（含项目名、项目 ID、当前文件、页数及断网状态）。 | *（无）* |
| 3 | `overleaf_get_status` | 获取目标标签页的实时编辑器状态（当前文件、CM6 就绪状态、总行数、编译状态、PDF 页数、错误/警告数）。 | `tab_id?`, `project_id?` |
| 4 | `overleaf_list_files` | 列出 Overleaf 左侧文件树中的所有文件与文件夹及完整相对路径。 | `tab_id?`, `project_id?` |
| 5 | `overleaf_switch_file` | 切换 Overleaf 编辑器到指定文件，并等待目标文件激活就绪。 | `filename` *（必填）*, `tab_id?`, `project_id?` |
| 6 | `overleaf_read_file` | 读取当前或指定文件的 LaTeX 源码及 `sha256` 摘要，支持 1-based 起止行号切片读取。 | `filename?`, `start_line?`, `end_line?`, `tab_id?`, `project_id?` |
| 7 | `overleaf_apply_diff` | 通过最小 CM6 事务原子化应用精确替换 `edits: [{ target, replacement }]`（或整文件 `content`），支持 `expected_sha256` 乐观锁、派发前同步竞态复检（`CONCURRENT_EDIT_CONFLICT`）、严格回读校验与自动触发编译。 | `edits?` \| `content?`, `filename?`, `expected_sha256?`, `auto_recompile?`, `tab_id?`, `project_id?` |
| 8 | `overleaf_recompile` | 触发 Overleaf 重新编译并默认等待编译完成，返回耗时、PDF 页数及错误/警告统计。 | `wait?` *（默认 `true`）*, `timeout_ms?` *（默认 `30000`）*, `tab_id?`, `project_id?` |
| 9 | `overleaf_read_logs` | 自动展开（如折叠）并提取 Overleaf 编译日志面板中的结构化 Error/Warning（含文件名、行号）及原始日志。 | `tab_id?`, `project_id?` |

---

## 安全架构设计

| 潜在风险面 | 内置防护机制 |
| :--- | :--- |
| **局域网 / 外网访问风险** | WebSocket 服务端严格仅监听 `127.0.0.1`（端口 `27123–27127`），并校验 `Host` 头部必须为本机对应端口（非法返回 `403`）。 |
| **跨站 WebSocket 劫持（CSWSH）** | HTTP Upgrade 阶段严格强制 `Origin` 必须匹配 `chrome-extension://<id>`（并可选通过 `OVERLEAF_BRIDGE_EXTENSION_ID` 锁定唯一扩展 ID），普通网页完全无法连接。 |
| **本机恶意监听端口冒充 / 明文密钥嗅探** | **双向 HMAC-SHA256 挑战-应答**：服务端下发随机 `serverNonce`，扩展生成 16 字节 `clientNonce` 并仅发送 `clientProof = HMAC-SHA256(token, "client\|" + serverNonce + "\|" + clientNonce)`（原始 Token **永不**走网络明文）；扩展收到 `hello_ack` 后必须先恒定时间验签 `serverProof = HMAC-SHA256(token, "server\|" + serverNonce + "\|" + clientNonce)`，不通过立即以 `4003` 断开且绝不执行任何 RPC。 |
| **大模型上下文泄露密钥** | 256-bit 配对 Token 以 `0600` 仅当前用户可读权限保存在 `~/.overleaf-bridge-mcp/pairing.json`，仅通过用户本地终端 `npm run token` 查看，绝不随 MCP 工具结果注入 LLM 上下文。 |
| **浏览器账号与非 Overleaf 标签页泄露** | `manifest.json` 仅申请 `["storage", "alarms", "tabs"]`（严禁 `"cookies"`、`"debugger"`、`"externally_connectable"`）。`background.js` 严格按 URL 前缀 `https://www.overleaf.com/project/*`（及用户显式授权的特定自托管域名）过滤，零标题启发式匹配，绝不读取或上报任何非 Overleaf 标签页信息。 |
| **页面全局作用域与消息通道隔离** | `main.js` 整体包裹在 IIFE 中，不在 Overleaf `window` 上泄露任何字符串属性。`isolated.js` 与 `main.js` 之间的 `window.postMessage` 使用每会话随机 Nonce 配合 `event.source === window` 与 `event.origin` 作为通道与发送方过滤器，避免误收页面其它消息 *（说明：`main.js` 为访问 CodeMirror 6 按设计运行在 Overleaf 页面的 `MAIN` 世界，与 Overleaf 自身脚本共享页面 JS 运行时，该 Nonce 用于通道防串扰过滤，而非针对 Overleaf 自身页面脚本的密码学隔离）*。 |
| **并发竞态覆盖与静默写坏** | 结合 `expected_sha256` 乐观锁、派发前同步 `view.state.doc` 复检（`CONCURRENT_EDIT_CONFLICT`，杜绝异步哈希期间用户输入被覆盖）、拒绝未命中/多重匹配歧义目标、`slice` 拼接防 LaTeX `$` 转义损坏，以及派发后 100% 精确回读校验。 |

### 可选环境变量

- `OVERLEAF_BRIDGE_HOME`：自定义 Token 存储目录（默认：`~/.overleaf-bridge-mcp`）。
- `OVERLEAF_BRIDGE_PORTS`：自定义本地 WebSocket 探测端口列表或区间（默认：`27123-27127`）。
- `OVERLEAF_BRIDGE_EXTENSION_ID`：进一步锁定仅允许指定 Chrome 扩展 ID 连接。

---

## 常见问题（FAQ）

### 1. 每个用户都使用自己的 Overleaf 账号吗？
**是的。** 本项目采用 100% 本地化单机运行架构，没有任何中心化后端或云端中转。每位用户都在自己的电脑上运行本地 MCP Server 和 Chrome 扩展，直接连接自己浏览器里已登录的 Overleaf 账号和项目，互不干扰。

### 2. 可以同时打开 Antigravity、Cursor 和 Claude Code 一起连 Overleaf 吗？
**可以。** 每个运行中的 AI 客户端会自动监听 `27123–27127` 中的独立端口，Chrome 扩展通过多端口并发连接表同时维持与所有已鉴权 IDE 的长连接，并在弹窗中列出全部已连接端口（如 `Ports: 27123, 27124`）。

### 3. 重启浏览器或重启电脑后，还需要重新配对吗？
**不需要，配对是一次性的。**
- 本地 MCP Server 将 256-bit Token 持久化保存在 `~/.overleaf-bridge-mcp/pairing.json`（`0600` 权限）。
- Chrome 扩展将 Token 保存在本地 `chrome.storage.local`。
- 重启 Chrome 或重启电脑后，MV3 Service Worker 会通过 `chrome.runtime.onStartup`、Chrome 120+ 30 秒定时保活闹钟以及打开/切回 Overleaf 标签页事件自动唤醒并静默重连。

### 4. 它会读取或保存我的 Overleaf Cookie 或账号密码吗？
**绝对不会。** 扩展清单（`manifest.json`）明确不包含 `"cookies"`、`"debugger"` 或 `"externally_connectable"` 权限，也绝不接触 Chrome 底层敏感文件（`Cookies`、`Login Data`、`Local State`）。扩展仅在你自己已经登录并打开的 Overleaf 页面中，像你手动打字一样通过 CodeMirror 6 接口读写文档和点击编译按钮。

### 5. 如果 Overleaf 标签页长时间休眠出现断网/卡死怎么办？
`main.js` 内置了 Overleaf 断网停滞检测（识别 `button.compile-button-network-stalled` 与 `.editor-file-tab.tab-selected.tab-disabled`）。一旦检测到标签页自身网络中断，会立刻返回清晰错误提示你刷新该标签页重连，绝不会静默丢失你的修改。

---

## 本地开发与测试

无需安装任何依赖，直接使用 Node.js 内置测试运行器：

```bash
node --test tests/server.test.mjs
node --test tests/extension.test.mjs
```

---

## 开源协议

本项目基于 [MIT](./LICENSE) 协议开源 © 2026 jefferyjfy
