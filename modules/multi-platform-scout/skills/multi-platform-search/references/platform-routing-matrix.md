# 多平台定向搜索路由矩阵（Platform Routing Matrix）

本参考表定义了不同检索任务下各平台的**信息优势**、**推荐 `site:` / `domain` 语法**与**检索词构造模板**。

---

## 一、求职面经与考核真题（`intent = interview`）

| 平台名称 | 推荐 `domain` / `site:` | 平台核心优势 | 检索词模板示例（以 AI Agent / 大模型工程为例） |
| :--- | :--- | :--- | :--- |
| **牛客网 (Nowcoder)** | `nowcoder.com` | 国内校招/日常实习/暑期实习面经最密集，按公司与岗位分类清晰，含一面/二面/HR面真题 | `site:nowcoder.com AI Agent 大模型 实习 面经`<br>`site:nowcoder.com 字节 阿里 美团 大模型应用 Agent 面经` |
| **知乎 (Zhihu)** | `zhihu.com` | 长文复盘多，常包含面试官追问逻辑、RAG/Agent 系统设计题拆解与多 Offer 对比 | `site:zhihu.com 大模型 Agent 实习 面经 RAG LangGraph`<br>`site:zhihu.com 大模型应用开发 面试 高频问题` |
| **力扣讨论区 (LeetCode CN)** | `leetcode.cn` | 手撕代码题（Coding + LLM 手撕 Attention / Multi-Head / KV Cache / 异步并发）记录最准 | `site:leetcode.cn/circle 大模型 Agent 实习 面经 手撕` |
| **一亩三分地 (1Point3Acres)** | `1point3acres.com` | 外企（微软/Amazon/Google/NVIDIA）及国内头部大厂核心组 Bar、System Design 真题丰富 | `site:1point3acres.com LLM Agent intern 面经` |
| **掘金 / CSDN** | `juejin.cn`<br>`blog.csdn.net` | 候选人整理的“面经带答案版”与八股复盘笔记多，适合提取结构化问答对 | `site:juejin.cn AI Agent 大模型应用 实习 面经`<br>`site:blog.csdn.net 大模型 Agent 开发 实习 面经` |
| **GitHub 面经合集仓库** | `github.com` | 开源社区维护的 LLM / Agent 面试题库、Awesome-LLM-Interview 汇总 | `site:github.com "AI Agent" OR "大模型" 面经 OR 面试题 RAG` |
| **小红书 / B站公开索引** | `xiaohongshu.com`<br>`bilibili.com` | 最新日常实习时间线、组内氛围、模拟面试实录标题与摘要（注意登录墙，仅提取公开可核实信息） | `site:bilibili.com AI Agent 大模型 实习 模拟面试 面经` |

---

## 二、他人真实简历、项目描述与作品集（`intent = resume`）

| 平台名称 | 推荐 `domain` / `site:` | 平台核心优势 | 检索词模板示例 |
| :--- | :--- | :--- | :--- |
| **GitHub 开源简历源码库** | `github.com` | 能搜到真实的 LaTeX (`.tex`) / Markdown 个人简历仓库、项目量化指标写法及优秀开源简历模板 | `site:github.com "个人项目" "实习经历" "RAG" OR "Agent" resume OR 简历`<br>`site:github.com "LangGraph" OR "vLLM" 简历 OR resume` |
| **GitHub Pages 个人主页** | `github.io` | 计算机硕博及优秀实习生公开的完整在线 CV / Portfolio，项目架构与论文/工程经历非常真实 | `site:github.io "AI Agent" OR "RAG" "实习" 简历 OR CV` |
| **牛客简历求改/评估区** | `nowcoder.com` | 大量同届硕博晒出的脱敏真实简历全文 + 大厂面试官/学长锐评（哪里写得水、哪里是亮点） | `site:nowcoder.com 大模型 Agent RAG 简历 实习 求改` |
| **知乎 / 掘金简历复盘** | `zhihu.com`<br>`juejin.cn` | “我是如何靠这版简历拿到字节/阿里 Agent 实习 Offer 的”前后修改对比案例 | `site:zhihu.com 大模型 Agent 实习 简历 项目经历 怎么写`<br>`site:juejin.cn 大模型应用 Agent 简历 项目` |
| **Reddit / 英文工程师简历** | `reddit.com` | `r/EngineeringResumes`、`r/cscareerquestions` 中 AI Engineer / LLM Intern 简历 Bullet 写法 | `site:reddit.com/r/EngineeringResumes "LLM" OR "RAG" OR "Agent" intern` |

---

## 三、工程落地踩坑与框架选型（`intent = tech_practice`）

- **GitHub Issues / Discussions** (`github.com`)：搜 `LangGraph`、`vLLM`、`ChromaDB`、`LlamaIndex` 真实生产 Bug 与 Maintainer 最佳实践。
- **Reddit** (`reddit.com/r/LocalLLaMA`, `r/LangChain`)：海外一线工程师对各 Agent 框架、Reranker、本地量化部署的真实无滤镜评价。
- **Hacker News** (`news.ycombinator.com`)：生产级 Agent 状态机、Context Engineering、MCP 协议架构深度讨论。
- **掘金 / 知乎 / V2EX** (`juejin.cn`, `zhihu.com`, `v2ex.com`)：中文语境分词、国产开源模型（Qwen/DeepSeek/BGE）微调与推理压测实践。

---

## 四、交叉核验与反垃圾过滤守则（Anti-SEO Filtering）

1. **识别营销号搬运**：若多篇 CSDN/百家号文章标题雷同且结尾引导“加群领资料”而无具体追问细节，直接降权或丢弃，优先采用有**具体项目追问细节、具体手撕题号、具体技术栈权衡**的一手贴。
2. **标注来源可追溯性**：归档时每条面经或简历案例必须保留 **`[平台] 标题/来源链接`**，区分“候选人原帖记录”与“综合提炼建议”。
