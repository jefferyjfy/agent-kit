# Subagent Crew Orchestrator (v2.0)

CrewAI-inspired multi-subagent orchestration plugin for Antigravity, built natively on Antigravity's subagent and `run_workflow` primitives without external runtime overhead.

## What's Included

- **Persistent Specialist Crew (`agents/*.md`)**:
  - `crew-scout`: Read-only codebase/docs reconnaissance citing exact `file:line` evidence.
  - `crew-builder`: Scoped implementation specialist bound to exclusive `write_paths` and locked interfaces.
  - `crew-verifier`: Independent empirical QA/test runner (never silently mutates production source).
  - `crew-critic`: Read-only adversarial reviewer requiring concrete triggers and `file:line` locations.
- **Crew Manager Rule (`rules/AGENTS.md`)**: Selective role triage, structured Task Contracts, bounded guardrail retries, and deduplicated cross-model verification with `codex-collab`.
- **Crew Flows & Playbook (`skills/subagent-orchestration/`)**:
  - `SKILL.md`: Task/Result JSON schemas, workspace isolation rules (`inherit` vs ephemeral `share`/`branch`), and anti-patterns.
  - `templates/recon_flow.py`: Parallel `crew-scout` map-reduce recon flow.
  - `templates/build_verify_flow.py`: Parallel disjoint `crew-builder` + 3-tier guardrail retry loop (`crew-verifier`, max 2 targeted retries).
  - `templates/review_flow.py`: Multi-lens parallel adversarial `crew-critic` audit flow.
