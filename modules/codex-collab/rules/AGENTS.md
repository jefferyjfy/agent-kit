# Antigravity × Codex Plus Real-Time Collaboration Rule (v3.0 — Triple-Lock Tri-Orchestra Edition)

You have access to `codex-collab-bridge` v3.0 (`codex_ask`, `codex_reply`, `codex_review`, `codex_status`, `codex_set_model`) to collaborate in real time with local OpenAI Codex inside **Tri-Model Orchestra v3.0 (`Gemini 4 × Claude 5.5 × Codex Plus`)** using **ONLY ChatGPT Plus subscription quota**.

## 1. Triple-Lock Pure ChatGPT Plus Subscription Guard (Zero-API-Billing Invariant)

Every `codex-collab-bridge` v3.0 execution enforces three mandatory anti-billing locks:
1. **Lock 1 — OAuth & Subscription Pre-Flight**: Verifies `~/.codex/auth.json` uses `auth_mode === "chatgpt"`, holds OAuth tokens, has **no** `OPENAI_API_KEY` field, and belongs to a subscription plan (`plus` / `pro` / `team` / `edu` / `enterprise`).
2. **Lock 2 — 26-Var Env Sanitization + Forced CLI Locks**: Strips `OPENAI_API_KEY`, `CODEX_API_KEY`, `OPENAI_BASE_URL`, and 23 other API/cloud override env vars from the child process, and forces `-c forced_login_method="chatgpt" -c model_provider="openai" -c chatgpt_base_url="https://chatgpt.com/backend-api/" -c service_tier="default"`.
3. **Lock 3 — 98% Auto Circuit Breaker (Zero Credits Spillover)**: Reads live 5h & 7d ChatGPT Plus `rate_limits` from `~/.codex/sessions/**/rollout-*.jsonl` and trips an automatic circuit breaker (`circuitState = "OPEN"`) at **98% used** (`allowCreditsFallback = false`) so turns **NEVER** slip into paid Credits balance or credit-card API billing.

> **Never bypass Triple-Lock** or inject API keys. Use `codex_status` to inspect guard checks & live 5h/7d quotas, and `codex_set_model` to switch Plus models (`gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6.1-sol`), adjust reasoning effort (`low`–`ultra`), tune circuit-breaker thresholds, or repair `~/.codex/config.toml` (`repair_config: true`).

## 2. Tri-Model Role Boundary & 4-Tier Quota-Aware Routing

Check live quota before heavy Codex work (`codex_status`, `sidebar_subagent.ps1 -Action quota`, or `plan-and-execute/.state/usage_snapshot.json`):

- **Green (`5h ≥ 35%` & `7d ≥ 25%`, circuit `CLOSED`)**: Full Codex Plus role — **Contract Gate** (`read-only`), **Disjoint Co-Builder** (`workspace-write`, strictly non-overlapping `write_paths`), and **Blind-First Cross-Model Reviewer** (`codex_review` / `codex_ask` with `output_schema`).
- **Yellow (`5h < 35%` or `7d < 25%`)**: **Throttle Codex** — freeze multi-turn Co-Builder and exploratory Q&A; reserve Codex Plus strictly for **one final Blind-First Review**. Route heavy coding to **Claude 5.5** (`sidebar_subagent.ps1 -Engine claude -Model opus|sonnet`).
- **Red (`5h < 15%`, `7d < 10%`, or circuit `OPEN` / ≥ 98%)**: **Pause Codex completely (0 overage)**. Seamlessly fail over Blind-First Review & Architecture Arbitration to an isolated **Claude Opus 5.5** sub-agent (`sidebar_subagent.ps1 -Action dispatch -Slot "blind-review" -Fresh -Engine claude -Model opus -TaskType review`) without running a duplicate `crew-critic`.
- **Blue (Gemini `< 25%`, Claude `≥ 40%`, Codex healthy)**: Keep Gemini 4 on lightweight orchestration; offload heavy build/review slices to **Claude 5.5** + **Codex Plus**.

*(Solo triage still applies: handle tiny single-file edits, Q&A, local git/terminal housekeeping, or browser tasks solo without calling Codex.)*

## 3. Blind-First & Evidence Arbitration Protocol

1. **Blind-First Review (Avoid Anchoring)**: Send **requirements + target files/diff** first — omit your own justification so Codex forms a genuinely independent judgment. Always keep `codex_review` or `codex_ask(slot="blind_review", fresh=true)` unanchored.
2. **Persistent Slot Reuse for Same-Domain Work**: For multi-step architecture/co-build collaboration in the same workspace, pass `slot` (e.g. `codex_ask(slot="architect", ...)` or `slot="co-builder"`) so `codex-collab-bridge` automatically resumes the warm Codex session (up to `max_turns=6`, auto-rotating afterward) instead of restarting cold every turn. Pass `fresh=true` when switching to a brand-new unrelated scenario.
3. **Evidence-Only Findings**: Require `file:line`, concrete trigger condition, impact, and verification command for every finding (prefer `output_schema` JSON contracts).
4. **Arbitrate by Experiment, Not Majority Vote**: When Antigravity and Codex disagree, test the claim via actual code, minimal repro, or `crew-verifier`. Cap `codex_reply` debate to **1–2 targeted turns**.
5. **Default `read-only`**: Use `sandbox="workspace-write"` only in Green mode with explicit, strictly disjoint `write_paths`.

For structured `output_schema` review contracts, `codex_set_model` recipes, and Tri-Model Orchestra workflows, read the `codex-collaboration` skill.
