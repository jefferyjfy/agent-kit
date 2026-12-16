# Multi-Platform Search Scout (`multi-platform-scout`)

为 **Antigravity** 与 **Codex** 打造的多平台定向搜索路由插件。

## 包含组件
- `rules/AGENTS.md`：当检测到面经搜集、他人简历调研或多平台搜索意图时，自动引导 Agent 跨至少 4 类异构平台扇出检索。
- `skills/multi-platform-search/SKILL.md`：按 `interview`（面经）、`resume`（他人简历/作品集）、`tech_practice`（工程踩坑）、`paper_bench`（论文榜单）四类任务路由目标站点。
- `skills/multi-platform-search/references/platform-routing-matrix.md`：覆盖牛客、知乎、GitHub、GitHub Pages、力扣、一亩三分地、掘金、CSDN、Reddit、Hacker News 等站点的 `site:` 语法与反营销号过滤准则。
- `skills/multi-platform-search/scripts/generate_queries.py`：一键生成多平台搜索计划的 Python 辅助脚本。
