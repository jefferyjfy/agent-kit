r"""
Tri-Model Orchestra Flow Template D: Recon -> Tri-Model Build -> Empirical Verify & Cross-Model Review
Version: 3.0 (Gemini 4 x Claude 5.5 x Codex Plus)

A 100% standard-Python (`python -m py_compile` clean) reusable workflow template for
Antigravity's `run_workflow` tool. Orchestrates three independent model quota pools:
  1. Gemini 4 (Flash / Neon)       -> Conductor, parallel read-only Recon (`crew-scout`), Empirical QA (`crew-verifier`)
  2. Claude 5.5 (Opus / Sonnet)    -> Independent quota pool via `sidebar_subagent.ps1 -Engine claude`
                                      for deep multi-file builds, polished writing/tests, and Red-tier blind review failover
  3. Codex Plus (GPT-6.2/6.1)      -> Triple-Lock ChatGPT Plus OAuth pool (0 API billing, 98% auto circuit-breaker)
                                      via `codex-collab-bridge` for Contract Gate, Green-tier disjoint co-build,
                                      and Blind-First Cross-Model Review

Usage inside `run_workflow(Script=..., Description="Tri-Model Orchestra Flow", Args={...})`:
    exec(open(
        os.path.expanduser("~/.gemini/config/plugins/subagent-orchestrator/skills/subagent-orchestration/templates/tri_orchestra_flow.py"),
        encoding="utf-8",
    ).read())
    result = await run_tri_orchestra(args)
    print(json.dumps(result, ensure_ascii=False, indent=2))

Standalone Quota / Routing Dry-Run Check:
    python tri_orchestra_flow.py --dry-run
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


# ---------------------------------------------------------------------------
# Paths & Structured JSON Schemas
# ---------------------------------------------------------------------------

PLUGIN_ROOT = Path.home() / ".gemini" / "config" / "plugins" / "plan-and-execute"
SIDEBAR_SCRIPT = PLUGIN_ROOT / "bin" / "sidebar_subagent.ps1"
USAGE_SNAPSHOT_FILE = PLUGIN_ROOT / ".state" / "usage_snapshot.json"

SCOUT_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "required": ["slice", "summary", "evidence", "interfaces", "unknowns"],
    "properties": {
        "slice": {"type": "string"},
        "summary": {"type": "string"},
        "evidence": {"type": "array", "items": {"type": "string"}},
        "interfaces": {"type": "array", "items": {"type": "string"}},
        "unknowns": {"type": "array", "items": {"type": "string"}},
    },
}

BUILDER_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "required": ["task_id", "status", "changed_files", "summary", "blockers"],
    "properties": {
        "task_id": {"type": "string"},
        "status": {"type": "string", "enum": ["done", "blocked"]},
        "changed_files": {"type": "array", "items": {"type": "string"}},
        "summary": {"type": "string"},
        "blockers": {"type": "array", "items": {"type": "string"}},
    },
}

VERIFIER_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "required": ["verdict", "failed_task_ids", "diagnostics", "unauthorized_files"],
    "properties": {
        "verdict": {"type": "string", "enum": ["PASS", "FAIL", "BLOCKED"]},
        "failed_task_ids": {"type": "array", "items": {"type": "string"}},
        "diagnostics": {"type": "string"},
        "unauthorized_files": {"type": "array", "items": {"type": "string"}},
    },
}

# Strict OpenAI / Codex --output-schema compatible review contract
BLIND_REVIEW_SCHEMA: Dict[str, Any] = {
    "type": "object",
    "additionalProperties": False,
    "required": ["decision", "summary", "findings"],
    "properties": {
        "decision": {"type": "string", "enum": ["APPROVE", "CHANGES_REQUESTED"]},
        "summary": {"type": "string"},
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "required": ["severity", "location", "trigger", "impact", "verification"],
                "properties": {
                    "severity": {"type": "string", "enum": ["blocking", "major", "minor"]},
                    "location": {"type": "string"},
                    "trigger": {"type": "string"},
                    "impact": {"type": "string"},
                    "verification": {"type": "string"},
                },
            },
        },
    },
}


# ---------------------------------------------------------------------------
# Quota Preflight & 4-Tier Dynamic Routing (Aligned with usage_aggregator.mjs)
# ---------------------------------------------------------------------------

def _safe_float(value: Any, default: float) -> float:
    try:
        return float(value) if value is not None else default
    except (TypeError, ValueError):
        return default


def load_usage_snapshot(refresh_via_cli: bool = False) -> Dict[str, Any]:
    """Read unified Tri-Model quota snapshot from .state/usage_snapshot.json or CLI."""
    if refresh_via_cli and SIDEBAR_SCRIPT.exists():
        try:
            proc = subprocess.run(
                [
                    "powershell",
                    "-NoProfile",
                    "-ExecutionPolicy",
                    "Bypass",
                    "-File",
                    str(SIDEBAR_SCRIPT),
                    "-Action",
                    "quota",
                ],
                capture_output=True,
                text=True,
                encoding="utf-8",
                timeout=15,
                check=False,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                return json.loads(proc.stdout.strip())
        except Exception:
            pass

    if USAGE_SNAPSHOT_FILE.exists():
        try:
            raw = USAGE_SNAPSHOT_FILE.read_text(encoding="utf-8-sig")
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                return parsed
        except Exception:
            pass

    return {}


def compute_routing_plan(snapshot: Dict[str, Any]) -> Dict[str, Any]:
    """Compute 4-Tier Tri-Model Orchestra routing plan (Green / Yellow / Red / Blue)."""
    ag_pools = snapshot.get("antigravity", {}).get("pools", {})
    codex_q = snapshot.get("codex", {}).get("quotas", {})
    plus_lock = snapshot.get("codex", {}).get("plusLock", {})

    gemini_rem = _safe_float(ag_pools.get("gemini", {}).get("remainingPercent"), 60.0)
    claude_rem = _safe_float(ag_pools.get("claude", {}).get("remainingPercent"), 100.0)
    codex_5h_rem = _safe_float(codex_q.get("window5h", {}).get("remainingPercent"), 50.0)
    codex_7d_rem = _safe_float(codex_q.get("window7d", {}).get("remainingPercent"), 80.0)
    codex_allowed = plus_lock.get("allowedToRun", True) is not False

    mode = "green_tri_full"
    allow_codex_cobuild = True
    allow_codex_review = True
    primary_builder_engine = "claude" if claude_rem >= gemini_rem else "gemini"
    primary_builder_model = "opus" if primary_builder_engine == "claude" else "neon"
    reviewer_engine = "codex"
    reviewer_model = snapshot.get("codex", {}).get("activeModel") or "gpt-6.2-sol"
    rationale = "Green: Full Tri-Model Orchestra active (Gemini 4 x Claude 5.5 x Codex Plus)."

    if (not codex_allowed) or codex_5h_rem < 15.0 or codex_7d_rem < 10.0:
        mode = "red_codex_protected"
        allow_codex_cobuild = False
        allow_codex_review = False
        primary_builder_engine = "claude"
        primary_builder_model = "sonnet"
        reviewer_engine = "claude"
        reviewer_model = "opus"
        rationale = (
            "Red: Codex Plus protected/tripped (<15% 5h, <10% 7d, or >=98% circuit OPEN). "
            "All Codex calls paused; Blind-First Review seamlessly routed to Claude Opus 5.5."
        )
    elif codex_5h_rem < 35.0 or codex_7d_rem < 25.0:
        mode = "yellow_codex_throttled"
        allow_codex_cobuild = False
        allow_codex_review = True
        primary_builder_engine = "claude"
        primary_builder_model = "opus"
        reviewer_engine = "codex"
        rationale = (
            "Yellow: Codex Plus throttled (15%-35% 5h or 10%-25% 7d). "
            "Codex co-building frozen; reserved strictly for 1 final Blind-First Review."
        )
    elif gemini_rem < 25.0 and claude_rem >= 40.0:
        mode = "blue_gemini_protected"
        allow_codex_cobuild = True
        allow_codex_review = True
        primary_builder_engine = "claude"
        primary_builder_model = "opus"
        reviewer_engine = "codex"
        rationale = (
            "Blue: Gemini pool <25%. Heavy Build/Critic slices offloaded to "
            "100% independent Claude 5.5 pool and Codex Plus."
        )

    return {
        "mode": mode,
        "rationale": rationale,
        "pools": {
            "gemini_remaining_pct": gemini_rem,
            "claude_remaining_pct": claude_rem,
            "codex_5h_remaining_pct": codex_5h_rem,
            "codex_7d_remaining_pct": codex_7d_rem,
            "codex_allowed": codex_allowed,
        },
        "allow_codex_cobuild": allow_codex_cobuild,
        "allow_codex_review": allow_codex_review,
        "scout_model": "flash" if gemini_rem >= 15.0 else "inherit",
        "primary_builder_engine": primary_builder_engine,
        "primary_builder_model": primary_builder_model,
        "reviewer_engine": reviewer_engine,
        "reviewer_model": reviewer_model,
    }


def validate_disjoint_write_paths(tasks: List[Dict[str, Any]]) -> List[str]:
    """Ensure every build slice owns strictly disjoint write_paths before parallel launch."""
    owners: Dict[str, str] = {}
    for task in tasks:
        tid = str(task.get("id", "unknown"))
        for raw_path in task.get("write_paths", []):
            norm = os.path.normcase(os.path.normpath(str(raw_path)))
            if norm in owners and owners[norm] != tid:
                raise ValueError(
                    f"Overlapping write_path '{raw_path}' assigned to both '{owners[norm]}' and '{tid}'. "
                    "Parallel builders require strictly disjoint write_paths."
                )
            owners[norm] = tid
    return sorted({str(p) for t in tasks for p in t.get("write_paths", [])})


# ---------------------------------------------------------------------------
# Isolated Cross-Engine Sub-Agent Helpers (Claude 5.5 / Gemini via sidebar_subagent.ps1)
# ---------------------------------------------------------------------------

def _parse_kv_output(stdout: str) -> Dict[str, str]:
    parsed: Dict[str, str] = {}
    for line in stdout.splitlines():
        if "=" in line:
            k, v = line.split("=", 1)
            k = k.strip()
            if re.match(r"^[A-Z0-9_]+$", k):
                parsed[k] = v.strip()
    return parsed


def _run_sidebar_ps1(ps_args: List[str], timeout_sec: int = 480) -> subprocess.CompletedProcess:
    if not SIDEBAR_SCRIPT.exists():
        raise FileNotFoundError(f"sidebar_subagent.ps1 not found at {SIDEBAR_SCRIPT}")
    cmd = [
        "powershell",
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-File",
        str(SIDEBAR_SCRIPT),
        *ps_args,
    ]
    return subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=timeout_sec,
        check=False,
    )


def spawn_isolated_subagent(
    *,
    engine: str,
    model: str,
    task_type: str,
    role: str,
    title: str,
    prompt: str,
) -> Dict[str, str]:
    """Spawn an isolated Gemini 4 or Claude 5.5 conversation in the Sub-Agents project."""
    proc = _run_sidebar_ps1(
        [
            "-Action",
            "spawn",
            "-Engine",
            engine,
            "-Model",
            model,
            "-TaskType",
            task_type,
            "-Role",
            role,
            "-Title",
            title,
            "-TaskPrompt",
            prompt,
        ],
        timeout_sec=60,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"sidebar_subagent.ps1 spawn failed: {proc.stderr.strip() or proc.stdout.strip()}")
    meta = _parse_kv_output(proc.stdout)
    if not meta.get("SPAWNED_SUBAGENT_ID"):
        raise RuntimeError(f"spawn returned no SPAWNED_SUBAGENT_ID: {proc.stdout}")
    return meta


def wait_isolated_subagents(conv_ids: List[str], timeout_seconds: int = 420) -> str:
    """Block in a worker thread until all isolated sub-agents enter IDLE and collect reports."""
    if not conv_ids:
        return ""
    proc = _run_sidebar_ps1(
        [
            "-Action",
            "wait",
            "-TargetConversationId",
            ",".join(conv_ids),
            "-TimeoutSeconds",
            str(timeout_seconds),
        ],
        timeout_sec=timeout_seconds + 30,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"sidebar_subagent.ps1 wait failed: {proc.stderr.strip() or proc.stdout.strip()}")
    return proc.stdout


def followup_isolated_subagent(conv_id: str, message: str) -> None:
    """Send a targeted retry/follow-up turn to an existing isolated Claude/Gemini sub-agent."""
    proc = _run_sidebar_ps1(
        [
            "-Action",
            "followup",
            "-TargetConversationId",
            conv_id,
            "-TaskPrompt",
            message,
        ],
        timeout_sec=60,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"sidebar_subagent.ps1 followup failed: {proc.stderr.strip() or proc.stdout.strip()}")


def _read_report_file(report_path: Optional[str], fallback_text: str = "") -> str:
    if report_path:
        p = Path(report_path)
        if p.exists():
            try:
                return p.read_text(encoding="utf-8")
            except Exception:
                pass
    return fallback_text


# ---------------------------------------------------------------------------
# Main Tri-Model Orchestra Flow (`run_workflow` Entry Point)
# ---------------------------------------------------------------------------

async def run_tri_orchestra(flow_args: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """
    Execute the 4-stage Tri-Model Orchestra v3.0 workflow inside `run_workflow`.

    Expected keys in `flow_args`:
      - goal (str): High-level deliverable objective.
      - contract (str): Locked interface/architecture contract (may be refined after Recon).
      - recon_slices (list[dict]): [{"name": "...", "paths": ["..."]}]
      - build_tasks (list[dict]): [{"id": "...", "goal": "...", "write_paths": ["..."], "engine": "auto|gemini|claude|codex", "model": "opus|sonnet|neon|..."}]
      - verify_cmd (str): Empirical test/lint/build command instructions for `crew-verifier`.
      - max_retries (int): Guardrail retry budget (default 2).
      - run_contract_gate (bool): Optional Codex/Claude contract check before building (default False).
      - run_blind_review (bool): Whether to run post-verify Blind-First Cross-Model Review (default True).
      - refresh_quota (bool): Call `sidebar_subagent.ps1 -Action quota` before routing (default True).
    """
    wf_globals = globals()
    _phase = wf_globals["phase"]
    _agent = wf_globals["agent"]
    _parallel = wf_globals["parallel"]
    _log = wf_globals["log"]
    _call_tool = wf_globals.get("call_tool")

    cfg = flow_args if flow_args is not None else wf_globals.get("args", {})
    goal = str(cfg.get("goal", "Deliver verified multi-slice implementation."))
    contract = str(cfg.get("contract", ""))
    recon_slices: List[Dict[str, Any]] = list(cfg.get("recon_slices", []))
    build_tasks: List[Dict[str, Any]] = list(cfg.get("build_tasks", []))
    verify_cmd = str(cfg.get("verify_cmd", "Run unit tests, typecheck, and lint."))
    max_retries = int(cfg.get("max_retries", 2))
    run_blind_review = bool(cfg.get("run_blind_review", True))
    refresh_quota = bool(cfg.get("refresh_quota", True))

    # -----------------------------------------------------------------------
    # Stage 0: Quota Preflight & 4-Tier Dynamic Routing
    # -----------------------------------------------------------------------
    _phase("0. Quota Preflight & 4-Tier Routing")
    snapshot = await asyncio.to_thread(load_usage_snapshot, refresh_quota)
    routing = compute_routing_plan(snapshot)
    _log(f"Routing Mode: {routing['mode']} | {routing['rationale']}")
    _log(f"Pools: {json.dumps(routing['pools'], ensure_ascii=False)}")

    allowed_all = validate_disjoint_write_paths(build_tasks)

    # -----------------------------------------------------------------------
    # Stage 1: Parallel Recon (Gemini 4 Flash -> crew-scout)
    # -----------------------------------------------------------------------
    recon_results: List[Dict[str, Any]] = []
    if recon_slices:
        _phase("1. Parallel Recon (Gemini 4 Flash)")
        recon_results = await _parallel(
            recon_slices,
            lambda s: _agent(
                prompt=(
                    f"## Task: Recon — {s['name']}\n"
                    f"- Overall Goal: {goal}\n"
                    f"- Read Scope: {', '.join(s.get('paths', []))}\n"
                    f"- Write Paths: NONE (strictly read-only)\n"
                    f"- Cite exact file:line for every claim."
                ),
                schema=SCOUT_SCHEMA,
                role=f"Scout: {s['name']}",
                type_name="crew-scout",
                workspace="inherit",
                model=routing["scout_model"],
            ),
        )
        for item in recon_results:
            _log(f"[Recon:{item['slice']}] {item['summary']}")

    recon_brief = json.dumps(recon_results, ensure_ascii=False, indent=2) if recon_results else "N/A"

    # -----------------------------------------------------------------------
    # Stage 2: Parallel Tri-Model Disjoint Build (Gemini + Claude 5.5 + optional Codex)
    # -----------------------------------------------------------------------
    _phase(f"2. Parallel Tri-Model Build ({routing['mode']})")

    gemini_tasks: List[Dict[str, Any]] = []
    claude_tasks: List[Dict[str, Any]] = []
    codex_tasks: List[Dict[str, Any]] = []

    for t in build_tasks:
        req_engine = str(t.get("engine", "auto")).lower()
        if req_engine == "auto":
            req_engine = routing["primary_builder_engine"]
        elif req_engine == "codex" and not routing["allow_codex_cobuild"]:
            _log(f"Task '{t['id']}' downgraded from codex -> claude (mode={routing['mode']}).")
            req_engine = "claude"

        if req_engine == "claude":
            claude_tasks.append(t)
        elif req_engine == "codex" and _call_tool is not None:
            codex_tasks.append(t)
        else:
            gemini_tasks.append(t)

    # Stateful Gemini crew-builder handles (preserve context on targeted retries)
    gemini_builders = {
        t["id"]: _agent(
            role=f"Builder[Gemini]: {t['id']}",
            type_name="crew-builder",
            workspace="inherit",
        )
        for t in gemini_tasks
    }

    claude_handles: Dict[str, Dict[str, str]] = {}

    def _build_task_prompt(t: Dict[str, Any]) -> str:
        return (
            f"## Task: {t['id']}\n"
            f"- Goal: {t['goal']}\n"
            f"- Locked Interface Contract:\n{contract}\n"
            f"- Recon Context:\n{recon_brief}\n"
            f"- Write Paths (EXCLUSIVE): {t['write_paths']}\n"
            f"- Acceptance: Do NOT touch any file outside Write Paths. Self-check before finishing."
        )

    async def _run_gemini_builds() -> List[Dict[str, Any]]:
        if not gemini_tasks:
            return []
        return await _parallel(
            gemini_tasks,
            lambda t: gemini_builders[t["id"]](_build_task_prompt(t), BUILDER_SCHEMA),
        )

    async def _run_claude_builds() -> List[Dict[str, Any]]:
        if not claude_tasks:
            return []
        spawned: List[Tuple[Dict[str, Any], Dict[str, str]]] = []
        for t in claude_tasks:
            raw_m = str(t.get("model") or "").strip().lower()
            default_claude_m = (
                routing["primary_builder_model"]
                if routing["primary_builder_engine"] == "claude"
                else ("sonnet" if str(t.get("task_type", "build")) == "writing" else "opus")
            )
            model_alias = raw_m if raw_m in {"opus", "opus-high", "opus-medium", "opus-low", "claude-opus", "sonnet", "sonnet-high", "sonnet-medium", "sonnet-low", "claude-sonnet", "claude"} or "claude" in raw_m else default_claude_m
            meta = await asyncio.to_thread(
                spawn_isolated_subagent,
                engine="claude",
                model=model_alias,
                task_type=str(t.get("task_type", "build")),
                role=f"Builder-{t['id']}",
                title=t["goal"][:40],
                prompt=_build_task_prompt(t),
            )
            claude_handles[t["id"]] = meta
            spawned.append((t, meta))
            _log(f"Spawned Claude sub-agent [{t['id']}] -> {meta['SPAWNED_SUBAGENT_ID']} ({meta.get('MODEL_BADGE')})")

        conv_ids = [m["SPAWNED_SUBAGENT_ID"] for _, m in spawned]
        wait_stdout = await asyncio.to_thread(wait_isolated_subagents, conv_ids, 420)
        outputs: List[Dict[str, Any]] = []
        for t, meta in spawned:
            report_text = _read_report_file(meta.get("REPORT_PATH"), wait_stdout)
            outputs.append(
                {
                    "task_id": t["id"],
                    "engine": "claude",
                    "conversation_id": meta["SPAWNED_SUBAGENT_ID"],
                    "model_badge": meta.get("MODEL_BADGE", "Claude 5.5"),
                    "status": "done",
                    "changed_files": t["write_paths"],
                    "summary": report_text[:1200],
                    "blockers": [],
                }
            )
        return outputs

    async def _run_codex_builds() -> List[Dict[str, Any]]:
        if not codex_tasks or _call_tool is None:
            return []

        async def _single_codex(t: Dict[str, Any]) -> Dict[str, Any]:
            raw = await _call_tool(
                "call_mcp_tool",
                ServerName="codex-collab_codex-collab-bridge",
                ToolName="codex_ask",
                Arguments={
                    "prompt": _build_task_prompt(t),
                    "sandbox": "workspace-write",
                    "title": f"CoBuild: {t['id']}",
                },
            )
            return {
                "task_id": t["id"],
                "engine": "codex-plus",
                "status": "done",
                "changed_files": t["write_paths"],
                "summary": str(raw)[:1200],
                "blockers": [],
            }

        return list(await asyncio.gather(*(_single_codex(t) for t in codex_tasks)))

    gem_res, claude_res, codex_res = await asyncio.gather(
        _run_gemini_builds(),
        _run_claude_builds(),
        _run_codex_builds(),
    )
    build_results = [*gem_res, *claude_res, *codex_res]

    # -----------------------------------------------------------------------
    # Stage 3: Empirical Verify + 3-Tier Guardrail Retry Loop (`crew-verifier`)
    # -----------------------------------------------------------------------
    verification: Dict[str, Any] = {"verdict": "PASS", "failed_task_ids": [], "diagnostics": "", "unauthorized_files": []}
    rounds_used = 0

    for attempt in range(max_retries + 1):
        rounds_used = attempt + 1
        _phase(f"3. Empirical Guardrail Verify (Round {rounds_used})")
        verification = await _agent(
            prompt=(
                f"Verify combined Tri-Model build against contract:\n{contract}\n\n"
                f"Tasks & exclusive ownership: {json.dumps(build_tasks, ensure_ascii=False)}\n"
                f"Allowed modified files union: {allowed_all}\n"
                f"Verification commands: {verify_cmd}\n"
                f"1. Verify NO files outside allowed_all were modified.\n"
                f"2. Run all verification commands empirically and capture exit codes.\n"
                f"3. Attribute any failure to specific task_ids.\n"
                f"4. Do NOT silently edit production source files."
            ),
            schema=VERIFIER_SCHEMA,
            role=f"Verifier (Round {rounds_used})",
            type_name="crew-verifier",
            workspace="inherit",
        )

        if verification["verdict"] == "PASS" and not verification["unauthorized_files"]:
            _log(f"All 3 guardrails (Schema + Write Ownership + Empirical QA) PASSED on round {rounds_used}.")
            break

        if attempt == max_retries:
            _log(f"Guardrail retry budget ({max_retries}) exhausted: {verification['diagnostics']}")
            break

        failing_ids = set(verification.get("failed_task_ids") or []) or {t["id"] for t in build_tasks}
        _phase(f"3b. Targeted Guardrail Retry ({attempt + 1}/{max_retries})")
        retry_msg = (
            f"Empirical verification FAILED.\n"
            f"Diagnostics:\n{verification['diagnostics']}\n"
            f"Unauthorized files: {verification['unauthorized_files']}\n"
            f"Inspect your current diff first, then apply a minimal fix strictly within your Write Paths."
        )

        retry_gemini = [t for t in gemini_tasks if t["id"] in failing_ids]
        retry_claude = [t for t in claude_tasks if t["id"] in failing_ids and t["id"] in claude_handles]

        async def _retry_gem() -> None:
            if retry_gemini:
                await _parallel(
                    retry_gemini,
                    lambda t: gemini_builders[t["id"]](
                        f"{retry_msg}\nExclusive Write Paths: {t['write_paths']}",
                        BUILDER_SCHEMA,
                    ),
                )

        async def _retry_cla() -> None:
            if retry_claude:
                ids_to_wait: List[str] = []
                for t in retry_claude:
                    cid = claude_handles[t["id"]]["SPAWNED_SUBAGENT_ID"]
                    await asyncio.to_thread(
                        followup_isolated_subagent,
                        cid,
                        f"{retry_msg}\nExclusive Write Paths: {t['write_paths']}",
                    )
                    ids_to_wait.append(cid)
                await asyncio.to_thread(wait_isolated_subagents, ids_to_wait, 420)

        await asyncio.gather(_retry_gem(), _retry_cla())

    # -----------------------------------------------------------------------
    # Stage 4: Blind-First Cross-Model Review (Codex Plus -> Red Failover Claude Opus 5.5)
    # -----------------------------------------------------------------------
    blind_review: Dict[str, Any] = {"skipped": True}
    if run_blind_review and verification.get("verdict") == "PASS":
        # Re-check live snapshot right before review so 98% circuit-breaker is respected
        post_snap = await asyncio.to_thread(load_usage_snapshot, False)
        post_routing = compute_routing_plan(post_snap) if post_snap else routing

        blind_prompt = (
            "Perform an independent BLIND-FIRST code review (no builder rationale provided).\n"
            f"Requirements / Contract:\n{contract or goal}\n\n"
            f"Target modified paths: {allowed_all}\n"
            "Report ONLY concrete defects with exact file:line, trigger, impact, and verification command."
        )

        use_codex = post_routing["allow_codex_review"] and _call_tool is not None
        if use_codex:
            _phase("4. Blind-First Cross-Model Review (Codex Plus Triple-Lock)")
            try:
                codex_out = await _call_tool(
                    "call_mcp_tool",
                    ServerName="codex-collab_codex-collab-bridge",
                    ToolName="codex_ask",
                    Arguments={
                        "prompt": blind_prompt,
                        "sandbox": "read-only",
                        "output_schema": BLIND_REVIEW_SCHEMA,
                        "title": "Tri-Orchestra Blind-First Review",
                    },
                )
                blind_review = {"engine": "codex-plus", "output": codex_out}
            except Exception as exc:
                _log(f"Codex review blocked/failed ({exc}); failing over seamlessly to Claude Opus 5.5.")
                use_codex = False

        if not use_codex:
            _phase("4. Blind-First Cross-Model Review (Claude Opus 5.5 Failover)")
            meta = await asyncio.to_thread(
                spawn_isolated_subagent,
                engine="claude",
                model="opus",
                task_type="review",
                role="Blind-Reviewer",
                title="Blind-First Cross-Model Review",
                prompt=blind_prompt,
            )
            wait_out = await asyncio.to_thread(wait_isolated_subagents, [meta["SPAWNED_SUBAGENT_ID"]], 360)
            blind_review = {
                "engine": "claude-opus-5-5-high",
                "conversation_id": meta["SPAWNED_SUBAGENT_ID"],
                "report": _read_report_file(meta.get("REPORT_PATH"), wait_out),
            }

    return {
        "status": "PASS" if verification.get("verdict") == "PASS" else "FAILED_GUARDRAIL",
        "routing": routing,
        "recon_count": len(recon_results),
        "build_results": build_results,
        "verification_rounds": rounds_used,
        "verification": verification,
        "blind_review": blind_review,
    }


# ---------------------------------------------------------------------------
# Standalone Self-Check / Dry-Run Entry Point
# ---------------------------------------------------------------------------

def _cli_main(argv: List[str]) -> int:
    refresh = "--refresh" in argv
    snap = load_usage_snapshot(refresh_via_cli=refresh)
    plan = compute_routing_plan(snap)
    print(json.dumps({"dry_run": True, "routing_plan": plan}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(_cli_main(sys.argv[1:]))
