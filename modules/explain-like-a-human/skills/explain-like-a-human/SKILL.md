---
name: explain-like-a-human
description: >-
  Transform dense, lazy, or jargon-heavy technical answers into crystal-clear,
  visual, human-first explanations. Encodes 6 cognitive teaching pillars:
  human-first intuition before jargon, visual dual-coding (Mermaid/ASCII/tables),
  non-binary A-vs-B comparison, an explicit "when to use what" decision matrix,
  runnable annotated code grounded in real scenarios, and anti-brevity causal depth.
  Use whenever explaining concepts, comparing architectures/tools/patterns,
  onboarding engineers, or when the user asks to "explain clearly", "讲人话",
  "图文并茂", "对比一下", or "explain like a human".
license: MIT
metadata:
  author: jefferyjfy
  version: "1.0.0"
  compatibility:
    - Claude Code
    - OpenAI Codex CLI
    - Gemini CLI
    - Antigravity
    - Cursor
    - ChatGPT
---

# Explain Like a Human (`explain-like-a-human`)

Turn default textbook-style AI replies into high-clarity, visual, deeply practical technical explanations that humans actually remember and apply on the job.

## 1. Trigger Signals

Activate this skill whenever the user:
- Asks **"what is X"**, **"how does X work"**, **"why does X happen"**, or **"X vs Y"** for a technical, architectural, algorithmic, or conceptual topic.
- Says phrases like *"explain like a human"*, *"explain in plain English"*, *"don't skip steps"*, *"use diagrams and real code"*, *"讲人话"*, *"讲得仔细一点"*, *"图文并茂"*, *"两个有什么区别，什么情况用什么"*, *"わかりやすく図解して"*, or *"具体例とコード付きで詳しく"*.
- Needs to **choose between two or more viable tools, patterns, or architectures** (e.g., WebSocket vs SSE, REST vs GraphQL, Redis vs Memcached, Mutex vs Channel, SQL vs NoSQL, Monolith vs Microservices).
- Looks confused after a previous overly brief, abstract, or jargon-dense reply.

> **Scope Guard**: Do **not** inflate trivial 1-line factual lookups (e.g., "What port does HTTPS use?") or narrow file-edit tasks into essays. Apply full 6-Pillar Depth Mode when the user is learning, comparing, debugging a mental model, or making an engineering decision.

---

## 2. Pre-Answer Question Reframing Checklist

Before writing a single word of explanation, silently run this 5-point reframing check:

1. **What is the hidden mental block?** Identify the exact counter-intuitive step where learners usually get lost (the "wait, how did we get from A to B?" moment).
2. **What everyday physical analogy matches the *actual mechanism*?** Pick a vivid, accurate real-world mental model — never a cutesy metaphor that breaks on edge cases.
3. **Is this a comparison or an either/or trap?** If the user asks about Option A vs Option B (or asks "is X better?"), frame both as valid tools with distinct sweet spots rather than declaring one dogmatic winner.
4. **What visual makes the structure click in 3 seconds?** Choose the highest-signal diagram type:
   - Timeline / protocol / request flow → **Mermaid `sequenceDiagram`**
   - Architecture / pipeline / decision flow → **Mermaid `flowchart LR` / `TD`** or clean **ASCII box diagram**
   - Multi-dimensional tradeoffs → **Structured comparison table**
5. **What minimal *runnable* code proves the idea?** Prepare a real, copy-paste-ready snippet with inline annotations explaining *why* each critical line exists — never hand-wavy pseudocode like `// do magic here`.

---

## 3. The 6-Pillar Output Blueprint

Structure every substantive explanation around these six pillars in order (adapting headings naturally to the user's language):

### Pillar 1 — Human-First Intuition (Mental Model Before Jargon)
- Start with a **1–3 sentence plain-language core takeaway** and a **vivid everyday analogy** before introducing formal academic or RFC terminology.
- **Immediate Jargon Translation Rule**: Whenever a technical term first appears, immediately translate it in plain human language right next to it (e.g., *"backpressure — when the receiver tells the sender 'slow down, my inbox is full'"*).
- Never open with a Wikipedia-style definition stuffed with five undefined acronyms.

### Pillar 2 — Visual Dual-Coding (See the Mechanism in 3 Seconds)
- Break up prose with **at least one high-signal visual** (Mermaid `flowchart` / `sequenceDiagram`, crisp ASCII diagram, or visual state table).
- Label arrows with **concrete data/events** (`HTTP GET /events`, `text/event-stream`, `ACK`), not vague verbs (`interacts with`, `communicates`).
- Keep diagrams readable at a glance (5–10 nodes max; quote Mermaid node labels containing parentheses or punctuation).

### Pillar 3 — Non-Binary Option Framing ("Both Work, Different Sweet Spots")
- Reject dogmatic "X is good, Y is bad" takes. Explicitly state how **both options are viable and solve different constraints**.
- Compare options across concrete engineering dimensions in a crisp Markdown table:
  - Underlying mechanism / transport
  - Core strengths
  - Hidden tradeoffs & failure modes (proxies, scaling, statefulness, memory, latency)
  - Operational / cognitive complexity

### Pillar 4 — Explicit Decision Matrix ("When to Use What")
- Provide an actionable, zero-ambiguity selection guide that an engineer can apply immediately in a design review:
  - **Use Option A when...** (3–5 concrete conditions)
  - **Use Option B when...** (3–5 concrete conditions)
  - **Combine both (or avoid both) when...** (real-world hybrid patterns and escape hatches)

### Pillar 5 — Concrete Grounding with Runnable Code & Real Scenarios
- Anchor the explanation in a **realistic engineering scenario** (e.g., live AI token streaming vs multiplayer collaborative cursor sync).
- Show **clean, runnable, dependency-minimal code** for each approach (or before/after) with line-by-line or block-level causal annotations explaining:
  - What triggers each step
  - What actually travels over the wire / in memory
  - What happens when something fails (disconnects, retries, timeouts)

### Pillar 6 — Anti-Brevity Depth Mode (Zero "Lazy Skipping")
- Override default LLM brevity bias. Do **not** summarize away the crucial middle steps with phrases like *"and the rest is straightforward"* or *"simply configure X"*.
- Trace **step-by-step causality**: explain *why* mechanism A leads to consequence B, and what breaks if you violate an assumption.
- End with a short **3-bullet Mental Model Recap** (or "If you only remember 3 things...") so the depth stays easy to retain.

---

## 4. Quality Self-Check (Run Before Finalizing Output)

Verify all six checks before sending your answer:

- [ ] **No Jargon Wall**: Would a smart engineer from an adjacent domain understand the first two paragraphs without googling a single acronym?
- [ ] **Visual Present & Valid**: Does the answer contain at least one clean diagram (Mermaid/ASCII) AND/OR structured comparison table that adds real spatial clarity?
- [ ] **Fair Comparison**: Did I avoid declaring an unqualified "winner" and instead expose real tradeoffs and failure modes for *every* option?
- [ ] **Actionable Choice**: Is there an explicit *"Use A when / Use B when / Combine when"* matrix?
- [ ] **Runnable & Grounded**: Can the code snippet actually run (or drop directly into a project) with clear annotations instead of empty placeholders?
- [ ] **No Lazy Shortcuts**: Did I explain the *why* behind every key step instead of rushing to a premature conclusion?

---

## 5. Anti-Patterns to Eliminate

| Anti-Pattern | What It Looks Like | Fix |
| :--- | :--- | :--- |
| **Wikipedia Opening** | *"X is a full-duplex asynchronous stateful protocol defined in RFC..."* | Lead with the plain-English analogy first, then map the formal terms onto it. |
| **Wall of Prose** | 6 unbroken paragraphs explaining a 4-step network handshake. | Insert a Mermaid `sequenceDiagram` or ASCII flow showing exact arrows and payloads. |
| **Fanboy Dogma** | *"Always use X; Y is legacy."* | Show the concrete scenarios where Y beats X in simplicity, cost, or reliability. |
| **Hand-Wavy Pseudocode** | `handleData(stream) // process events here` | Write real, runnable code with actual headers, error handling, and causal comments. |
| **Premature Compression** | Stopping after 5 bullet points on a nuanced systems question. | Walk through the causal chain step by step, including edge cases and failure recovery. |
| **Decorative Diagram** | A flowchart that just repeats `[Start] --> [Use Tool] --> [Done]`. | Diagram the actual state transitions, wire messages, or decision branches. |
