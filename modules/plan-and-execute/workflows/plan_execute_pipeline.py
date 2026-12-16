"""
Hard Deterministic Plan-and-Execute Pipeline for Antigravity `run_workflow` (v3.1)

Drives multi-stage sub-agent pipelines (Scout -> Parallel Build -> Verifier) in pure Python code
while deterministically updating `.state/todo_boards.json` at every pipeline node transition
(zero reliance on LLM prompt memory!).

Usage via `run_workflow`:
  run_workflow(
      ScriptPath=os.path.expanduser("~/.gemini/config/plugins/plan-and-execute/workflows/plan_execute_pipeline.py"),
      Description="Execute hard staged Plan-and-Execute pipeline",
      Args={
          "title": "Todo List",
          "stages": [
              {"name": "Reconnaissance", "role": "Scout", "type_name": "crew-scout", "prompt": "..."},
              {"name": "Implementation", "parallel": [
                  {"role": "Builder-A", "type_name": "crew-builder", "prompt": "..."}
              ]},
              {"name": "Verification", "role": "Verifier", "type_name": "crew-verifier", "prompt": "..."}
          ]
      }
  )
"""

import json
import os
import subprocess
import time

PLUGIN_ROOT = os.path.expanduser("~/.gemini/config/plugins/plan-and-execute")
STATE_DIR = os.path.join(PLUGIN_ROOT, ".state")
STATE_FILE = os.path.join(STATE_DIR, "todo_boards.json")
HUD_SCRIPT = os.path.join(PLUGIN_ROOT, "bin", "todo_hud.ps1")


def _ensure_hud():
    if os.name != "nt" or not os.path.exists(HUD_SCRIPT):
        return
    if os.path.exists(os.path.join(STATE_DIR, "hud_stop.flag")):
        return
    try:
        subprocess.Popen(
            [
                "powershell.exe",
                "-STA",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-WindowStyle",
                "Hidden",
                "-File",
                HUD_SCRIPT,
                "-StateDir",
                STATE_DIR,
            ],
            creationflags=0x08000000,
        )
    except Exception:
        pass


def _write_pipeline_todo(board_id, conv_id, title, steps):
    os.makedirs(STATE_DIR, exist_ok=True)
    store = {"latestBoardId": None, "latestByClient": {}, "byConversation": {}, "byWindowTitle": {}, "boards": {}}
    if os.path.exists(STATE_FILE):
        try:
            with open(STATE_FILE, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                if isinstance(loaded, dict) and "boards" in loaded:
                    store.update(loaded)
        except Exception:
            pass

    now_ms = int(time.time() * 1000)
    all_done = len(steps) > 0 and all(s["status"] in ("done", "skipped") for s in steps)
    prev = store["boards"].get(board_id, {})
    board = {
        "boardId": board_id,
        "client": "antigravity",
        "conversationId": conv_id,
        "windowTitle": prev.get("windowTitle", ""),
        "title": title,
        "steps": steps,
        "allDone": all_done,
        "completedAt": (prev.get("completedAt") or now_ms) if all_done else None,
        "createdAt": prev.get("createdAt", now_ms),
        "updatedAt": now_ms,
    }
    store["boards"][board_id] = board
    store["latestBoardId"] = board_id
    store.setdefault("latestByClient", {})["antigravity"] = board_id
    if conv_id:
        store.setdefault("byConversation", {})[conv_id] = board_id

    tmp = f"{STATE_FILE}.tmp-wf-{os.getpid()}"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(store, f, ensure_ascii=False, indent=2)
    os.replace(tmp, STATE_FILE)
    _ensure_hud()


stages = args.get("stages", [])
board_title = args.get("title", "Todo List")
conv_id = str(CONVERSATION_ID) if "CONVERSATION_ID" in globals() else ""
board_id = f"wf-{conv_id[:8] if conv_id else 'main'}-{int(time.time())}"

todo_steps = [
    {"title": st.get("name", f"Stage {idx + 1}"), "status": "in_progress" if idx == 0 else "pending"}
    for idx, st in enumerate(stages)
]

if todo_steps:
    _write_pipeline_todo(board_id, conv_id, board_title, todo_steps)

stage_outputs = []
prior_context = ""

for idx, st in enumerate(stages):
    stage_name = st.get("name", f"Stage {idx + 1}")
    phase(stage_name)
    for j in range(len(todo_steps)):
        if j < idx:
            todo_steps[j]["status"] = "done"
        elif j == idx:
            todo_steps[j]["status"] = "in_progress"
        else:
            todo_steps[j]["status"] = "pending"
    _write_pipeline_todo(board_id, conv_id, board_title, todo_steps)

    if "parallel" in st and isinstance(st["parallel"], list):
        items = st["parallel"]
        res = await parallel(
            items,
            lambda item: agent(
                f"{item['prompt']}\n\n[Upstream Pipeline Context]:\n{prior_context}",
                schema=item.get("schema", {"type": "string"}),
                role=item.get("role", stage_name),
                type_name=item.get("type_name", "self"),
                workspace=item.get("workspace", "inherit"),
                model=item.get("model"),
            ),
        )
    else:
        res = await agent(
            f"{st['prompt']}\n\n[Upstream Pipeline Context]:\n{prior_context}",
            schema=st.get("schema", {"type": "string"}),
            role=st.get("role", stage_name),
            type_name=st.get("type_name", "self"),
            workspace=st.get("workspace", "inherit"),
            model=st.get("model"),
        )

    stage_outputs.append({"stage": stage_name, "result": res})
    prior_context += f"\n--- {stage_name} Output ---\n{json.dumps(res, ensure_ascii=False)}\n"
    todo_steps[idx]["status"] = "done"
    _write_pipeline_todo(board_id, conv_id, board_title, todo_steps)
    log(f"[Hard Pipeline Node Done] {stage_name}")

print(json.dumps({"board_id": board_id, "stages_completed": len(stages), "outputs": stage_outputs}, ensure_ascii=False, indent=2))
