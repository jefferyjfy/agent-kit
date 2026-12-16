# Multi-Platform Search Routing Rule

When the user asks to search the web for **interview experiences (面经)**, **peer resumes / portfolios (他人简历/作品集)**, **job/offer intelligence**, **community reviews**, or explicitly asks for **multi-platform search (多平台搜索)**:

1. Read and follow the `multi-platform-search` skill (`skills/multi-platform-search/SKILL.md`) before issuing generic single-query searches.
2. Never rely on a single generic web query: partition searches across **at least 4 distinct platform ecosystems** (e.g., Nowcoder/LeetCode Circle, Zhihu/Juejin/CSDN, GitHub/GitHub Pages, 1Point3Acres/Reddit/V2EX) using `domain` hints or `site:` operators.
3. Attribute every collected item with its **source platform, URL, target company/role, and key takeaway**; never fabricate URLs or unverified interview details.

*(Scope boundary: Do NOT apply this rule to pure local coding, local debugging, or pure mathematical/theoretical proofs unless external multi-platform search is needed.)*
