---
name: dsh-todo-and-subagents
description: DeepSeek Harness (DSH) internal sub-agent orchestration, live Todo List (todo_write + plan_todo top-right HUD), and shared desktop/browser MCP tool guide. Use whenever executing multi-step tasks, spawning sub-agents inside DSH, managing Todo checklists, or operating Chrome/Windows/Overleaf from DSH.
---

# DeepSeek Harness 内部子 Agent、Todo 看板与共享工具规范

## 1. DSH 独立子 Agent 调度（严格仅限 DSH 内部模型）

- **可用工具**：
  - `list_subagent_models`：列出当前允许派发的全部 DSH 内部模型路由（`provider` + `model`）。
  - `subagent`：启动独立上下文的子 Agent（支持显式指定 `provider`、`model`、`reasoning_effort`，如 `workbuddy-cn` 下的 `deepseek-v4.1-flash` / `deepseek-v4-pro` / `kimi-k3.1-pro` / `glm-5.4` / `hy4flash`，或 `deepseek-official` 下的 `deepseek-coder` / `deepseek-chat` / `deepseek-reasoner`）。
  - `subagent_fork`：继承当前会话上下文分叉并行执行子任务。
  - `list_agents` / `send_message`：查看运行中子 Agent 或向已完成/等待中的子 Agent 追加指令。
  - `workflow`：通过脚本编排多阶段/大规模并行 DSH 内部子 Agent。
- **硬性边界铁律**：
  - DSH 的子 Agent **只能使用 DSH 自身配置的内部模型**。
  - 严禁调用外部 Antigravity（Gemini / Claude 宿主池）或 OpenAI Codex Plus 作为子 Agent（相关反向桥接已在底层物理移除）。

## 2. 双通道实时 Todo List（2 步及以上任务必开）

执行包含 2 个及以上步骤的任务时：
1. **DSH 原生会话 Todo 栏**：调用内置 `todo_write` 更新当前会话的任务进度（`pending` → `in_progress` → `completed`）。
2. **屏幕右上角悬浮划掉式 Todo 框（共享自 `plan_todo`）**：
   - 启动时调用 `mcp__plan_todo__todo_open_box`（传 `title: "DSH Todo List"` 与 `steps` 数组，第 0 项 `in_progress`）。
   - 每完成一步调用 `mcp__plan_todo__todo_tick`（传 `done_indices` 与 `active_index`）实时划掉已完成项。
   - 全部完成收尾前调用 `mcp__plan_todo__todo_tick`（传 `complete_all: true`）自动淡出关闭。

## 3. 已共享的本机高权限插件工具

- **桌面 Chrome 浏览器（零弹窗直连已登录账号）**：`mcp__playwright_chrome__browser_tabs` / `browser_navigate` / `browser_snapshot` / `browser_click` / `browser_type` / `browser_fill_form`。
- **Windows 11 原生桌面控屏与屏幕引导框**：`mcp__skydive__skydive_list_windows` / `skydive_observe` / `skydive_annotate` / `skydive_act`。
- **Overleaf 实时读写与编译**：`mcp__overleaf_bridge__overleaf_list_tabs` / `overleaf_read_file` / `overleaf_apply_diff` / `overleaf_recompile`。
- **单向读取 Antigravity 对话记忆（CoT 已物理剥离）**：`mcp__antigravity_bridge__agy_list_memories` / `agy_read_memory` / `agy_search_memories`。
