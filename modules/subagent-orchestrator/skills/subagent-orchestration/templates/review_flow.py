# Crew Flow Template C: Multi-Angle Adversarial Audit (`run_workflow`)
# Fans out `crew-critic` across orthogonal engineering lenses in parallel.

CRITIC_SCHEMA = {
    "type": "object",
    "required": ["lens", "decision", "findings"],
    "properties": {
        "lens": {"type": "string"},
        "decision": {"type": "string", "enum": ["APPROVE", "CHANGES_REQUESTED"]},
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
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

target_paths = args.get("target_paths", ["src/"])
spec_summary = args.get("spec_summary", "Review recent implementation against project invariants.")
lenses = args.get("lenses", [
    {"name": "Correctness & Concurrency", "focus": "State invariants, race conditions, null/error paths, retry idempotency."},
    {"name": "Security & Boundaries", "focus": "Input validation, command/path injection, auth/permission boundaries, secret leakage."},
    {"name": "Compatibility & Test Gaps", "focus": "Breaking API/config changes, missing edge-case tests, rollback safety."},
])

phase("Parallel Adversarial Critique")
reviews = await parallel(
    lenses,
    lambda l: agent(
        prompt=(
            f"## Critique Lens: {l['name']}\n"
            f"- Spec / Context: {spec_summary}\n"
            f"- Target Paths: {target_paths}\n"
            f"- Focus strictly on: {l['focus']}\n"
            f"- Report ONLY concrete defects with exact file:line, trigger, impact, and verification method."
        ),
        schema=CRITIC_SCHEMA,
        role=f"Critic: {l['name']}",
        type_name="crew-critic",
        workspace="inherit",
    ),
)

phase("Triage Findings")
blocking = [f for r in reviews for f in r["findings"] if f["severity"] == "blocking"]
major = [f for r in reviews for f in r["findings"] if f["severity"] == "major"]
log(f"Audit complete: {len(blocking)} blocking, {len(major)} major finding(s).")
print({"blocking": blocking, "major": major, "all_reviews": reviews})
