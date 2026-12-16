# Crew Flow Template B: Parallel Disjoint Build + 3-Tier Guardrail Retry (`run_workflow`)
# Enforces: (1) JSON Result Schema, (2) Exclusive write_paths ownership, (3) Independent crew-verifier check
# with up to `max_retries` stateful targeted retries on failing builder slices.

BUILDER_SCHEMA = {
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

VERIFIER_SCHEMA = {
    "type": "object",
    "required": ["verdict", "failed_task_ids", "diagnostics", "unauthorized_files"],
    "properties": {
        "verdict": {"type": "string", "enum": ["PASS", "FAIL", "BLOCKED"]},
        "failed_task_ids": {"type": "array", "items": {"type": "string"}},
        "diagnostics": {"type": "string"},
        "unauthorized_files": {"type": "array", "items": {"type": "string"}},
    },
}

contract = args["contract"]          # Shared interface/spec locked by Crew Manager
tasks = args["tasks"]                # [{"id": "slice-a", "goal": "...", "write_paths": ["..."]}]
verify_cmd = args.get("verify_cmd", "Run project unit tests and typecheck")
max_retries = int(args.get("max_retries", 2))

allowed_all = sorted({p for t in tasks for p in t["write_paths"]})

# Keep stateful builder handles so retries preserve each builder's context!
builders = {
    t["id"]: agent(
        role=f"Builder: {t['id']}",
        type_name="crew-builder",
        workspace="inherit",
    )
    for t in tasks
}

phase("Parallel Disjoint Build")
results = await parallel(
    tasks,
    lambda t: builders[t["id"]](
        (
            f"## Task: {t['id']}\n"
            f"- Goal: {t['goal']}\n"
            f"- Locked Interface Contract:\n{contract}\n"
            f"- Write Paths (EXCLUSIVE): {t['write_paths']}\n"
            f"- Do NOT edit any file outside Write Paths."
        ),
        BUILDER_SCHEMA,
    ),
)

for attempt in range(max_retries + 1):
    phase(f"Guardrail Verification (Round {attempt + 1})")
    check = await agent(
        prompt=(
            f"Verify combined build against contract:\n{contract}\n\n"
            f"Tasks & ownership: {tasks}\n"
            f"Allowed modified files union: {allowed_all}\n"
            f"Verification instruction: {verify_cmd}\n"
            f"1. Check if any files outside allowed_all were modified.\n"
            f"2. Execute the verification command(s) empirically.\n"
            f"3. Attribute failures to specific task_ids where possible.\n"
            f"4. Do NOT edit production source files."
        ),
        schema=VERIFIER_SCHEMA,
        role=f"Verifier (Round {attempt + 1})",
        type_name="crew-verifier",
        workspace="inherit",
    )

    if check["verdict"] == "PASS" and not check["unauthorized_files"]:
        log("All 3 guardrails (Schema + Ownership + Empirical Tests) PASSED.")
        print({"status": "PASS", "rounds": attempt + 1, "results": results, "verification": check})
        break

    if attempt == max_retries:
        log(f"Guardrail retry budget ({max_retries}) exhausted: {check['diagnostics']}")
        print({"status": "FAILED_GUARDRAIL", "rounds": attempt + 1, "verification": check})
        break

    failing_ids = set(check["failed_task_ids"]) or {t["id"] for t in tasks}
    failing_tasks = [t for t in tasks if t["id"] in failing_ids]
    phase(f"Targeted Builder Retry ({attempt + 1}/{max_retries})")
    retry_results = await parallel(
        failing_tasks,
        lambda t: builders[t["id"]](
            (
                f"Guardrail verification FAILED.\n"
                f"Diagnostics:\n{check['diagnostics']}\n"
                f"Unauthorized files (if any): {check['unauthorized_files']}\n"
                f"Inspect your current diff first, then apply a minimal fix strictly within {t['write_paths']}."
            ),
            BUILDER_SCHEMA,
        ),
    )
    log(f"Retried slices: {[r['task_id'] for r in retry_results]}")
