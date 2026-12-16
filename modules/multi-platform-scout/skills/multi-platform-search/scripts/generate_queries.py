"""Generate a structured multi-platform search query plan for Antigravity / Codex agents."""
from __future__ import annotations

import argparse
import json

PROFILES = {
    "interview": [
        {"platform": "牛客网 (Nowcoder)", "domain": "nowcoder.com", "queries": [
            "{topic} 面经",
            "{topic} 一面 二面 手撕",
        ]},
        {"platform": "知乎 (Zhihu)", "domain": "zhihu.com", "queries": [
            "{topic} 面经 追问",
            "{topic} 高频面试题 复盘",
        ]},
        {"platform": "力扣讨论区 (LeetCode CN)", "domain": "leetcode.cn", "queries": [
            "{topic} 面经",
        ]},
        {"platform": "掘金 (Juejin)", "domain": "juejin.cn", "queries": [
            "{topic} 面经 复盘",
        ]},
        {"platform": "CSDN", "domain": "blog.csdn.net", "queries": [
            "{topic} 面经 真题",
        ]},
        {"platform": "GitHub 面经仓库", "domain": "github.com", "queries": [
            "{topic} 面经 OR 面试题",
        ]},
        {"platform": "一亩三分地 (1Point3Acres)", "domain": "1point3acres.com", "queries": [
            "{topic} 面经",
        ]},
    ],
    "resume": [
        {"platform": "GitHub 简历仓库", "domain": "github.com", "queries": [
            "{topic} 简历 OR resume 实习经历 个人项目",
            "{topic} latex resume OR CV",
        ]},
        {"platform": "GitHub Pages 个人主页", "domain": "github.io", "queries": [
            "{topic} 教育背景 实习经历 项目经历",
        ]},
        {"platform": "牛客网简历评估", "domain": "nowcoder.com", "queries": [
            "{topic} 简历 求改 评估",
        ]},
        {"platform": "知乎简历专栏", "domain": "zhihu.com", "queries": [
            "{topic} 简历 项目经历 亮点",
        ]},
        {"platform": "掘金 / CSDN 简历案例", "domain": "juejin.cn", "queries": [
            "{topic} 简历 模板 项目描述",
        ]},
        {"platform": "Reddit EngineeringResumes", "domain": "reddit.com", "queries": [
            "r/EngineeringResumes LLM Agent RAG intern resume",
        ]},
    ],
    "tech_practice": [
        {"platform": "GitHub Issues/Discussions", "domain": "github.com", "queries": ["{topic} production best practices issue"]},
        {"platform": "Reddit LocalLLaMA", "domain": "reddit.com", "queries": ["r/LocalLLaMA {topic}"]},
        {"platform": "Hacker News", "domain": "news.ycombinator.com", "queries": ["{topic}"]},
        {"platform": "知乎专栏", "domain": "zhihu.com", "queries": ["{topic} 踩坑 实践"]},
        {"platform": "掘金", "domain": "juejin.cn", "queries": ["{topic} 实战 架构"]},
    ],
}


def build_plan(intent: str, topic: str) -> dict:
    entries = PROFILES[intent]
    plan = []
    for item in entries:
        for q in item["queries"]:
            rendered = q.format(topic=topic.strip())
            plan.append({
                "platform": item["platform"],
                "domain": item["domain"],
                "query": rendered,
                "site_query": f"site:{item['domain']} {rendered}",
            })
    return {"intent": intent, "topic": topic, "total_queries": len(plan), "search_plan": plan}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--intent", choices=sorted(PROFILES), default="interview")
    parser.add_argument("--topic", required=True, help="Core topic keywords")
    args = parser.parse_args()
    print(json.dumps(build_plan(args.intent, args.topic), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
