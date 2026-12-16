---
name: multi-platform-search
description: >-
  Routes web searches across curated platform matrices (Nowcoder, Zhihu, GitHub,
  GitHub Pages, Juejin, CSDN, LeetCode Circle, 1Point3Acres, V2EX, Xiaohongshu/Bilibili
  public indexes, Reddit, Hacker News, HuggingFace, arXiv) instead of generic
  single-engine queries. Use whenever the user asks to search for interview
  experiences (面经), peer resumes or portfolios (他人简历/模板/作品集), company/role
  evaluations, engineering postmortems, or explicitly requests multi-platform search.
---

# Multi-Platform Search Router (`multi-platform-search`)

Prevent single-source bias by fanning out searches across specialized platforms tailored to the user's intent.

## 1. Classify Intent & Select Platform Matrix

Match the request to one or more routing profiles (full `site:` patterns and query templates are in [platform-routing-matrix.md](./references/platform-routing-matrix.md)):

| Intent Mode | Mandatory Target Platforms (Pick ≥ 4 distinct platforms) |
| :--- | :--- |
| **`interview`（面经 / 八股 / 真题）** | ① **牛客网** (`nowcoder.com`) · ② **知乎** (`zhihu.com`) · ③ **力扣讨论区** (`leetcode.cn`) · ④ **掘金 / CSDN** (`juejin.cn`, `blog.csdn.net`) · ⑤ **一亩三分地 / V2EX** (`1point3acres.com`, `v2ex.com`) · ⑥ **小红书 / B站公开索引** (`xiaohongshu.com`, `bilibili.com`) |
| **`resume`（他人简历 / 作品集 / 写法参考）** | ① **GitHub 简历仓库与 LaTeX/MD 源码** (`github.com`) · ② **开发者个人主页** (`github.io`, `vercel.app`) · ③ **知乎简历修改/面评专栏** (`zhihu.com`) · ④ **掘金 / CSDN 简历复盘贴** (`juejin.cn`, `blog.csdn.net`) · ⑤ **牛客简历评估贴** (`nowcoder.com`) |
| **`tech_practice`（工程踩坑 / 架构对比）** | ① **GitHub Issues & Discussions** (`github.com`) · ② **掘金 / 知乎工程专栏** (`juejin.cn`, `zhihu.com`) · ③ **Reddit** (`reddit.com/r/LocalLLaMA`, `r/MachineLearning`) · ④ **Hacker News** (`news.ycombinator.com`) · ⑤ **V2EX / Stack Overflow** (`v2ex.com`, `stackoverflow.com`) |
| **`paper_bench`（论文 / 榜单 / 开源评测）** | ① **arXiv / OpenReview** (`arxiv.org`, `openreview.net`) · ② **HuggingFace** (`huggingface.co`) · ③ **GitHub Eval Repos** (`github.com`) · ④ **知乎 / 机器之心深度解读** (`zhihu.com`) |

## 2. Generate Targeted Queries (Optional CLI Helper)

Run [generate_queries.py](./scripts/generate_queries.py) to emit a ready-to-execute multi-platform search matrix JSON/table for any role or topic:

```powershell
python "<skill_dir>/scripts/generate_queries.py" --intent interview --topic "AI Agent 大模型工程 实习"
python "<skill_dir>/scripts/generate_queries.py" --intent resume --topic "AI Agent RAG 大模型应用 简历"
```

## 3. Execution & Deduplication Protocol

1. **Parallel Fan-Out**: Issue parallel `search_web` calls (using the `domain` parameter or `site:<domain>` query syntax) so each call targets a specific platform ecosystem rather than letting one SEO farm dominate all results.
2. **Bilingual Expansion**: For `resume`, `tech_practice`, and `paper_bench` intents, run at least one English query (`GitHub` / `Reddit` / `github.io`) alongside Chinese platform queries.
3. **Anti-Hallucination & Provenance**:
   - Record **Platform Name**, **Title / Author or Anonymous Tag**, **Target Company & Role**, **Date/Batch (e.g., 2025/2026 日常实习/暑期/秋招)**, and **Clickable Source URL**.
   - If a login-walled platform (e.g., Xiaohongshu or Maimai) blocks full body text, extract only verifiable indexed facts or switch to open mirrors/GitHub/Nowcoder posts—never invent missing interview questions or fake resume metrics.
4. **Export Formats**: When saving locally, organize findings by platform & company, synthesize a cross-platform comparison table (high-frequency questions or resume bullet patterns), and export to `.md` and/or `.docx` as requested.
