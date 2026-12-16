# Crew Flow Template A: Parallel Reconnaissance (`run_workflow`)
# Usage: Adapt `slices` (or pass via `Args={"question": "...", "slices": [...]}`)
# and run via `run_workflow(Script=..., Description="Parallel codebase recon")`.

SCOUT_SCHEMA = {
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

question = args.get("question", "Map entry points, key data flows, and external dependencies.")
slices = args.get("slices", [
    {"name": "Core Logic", "paths": ["src/"]},
    {"name": "Tests & Build", "paths": ["tests/", "package.json"]},
])

phase("Parallel Recon")
findings = await parallel(
    slices,
    lambda s: agent(
        prompt=(
            f"## Task: Recon — {s['name']}\n"
            f"- Goal: {question}\n"
            f"- Read Scope: {', '.join(s['paths'])}\n"
            f"- Write Paths: NONE (strictly read-only)\n"
            f"- Requirement: Cite exact file:line for every claim."
        ),
        schema=SCOUT_SCHEMA,
        role=f"Scout: {s['name']}",
        type_name="crew-scout",
        workspace="inherit",
    ),
)

phase("Synthesize")
for item in findings:
    log(f"[{item['slice']}] {item['summary']}")
print(findings)
