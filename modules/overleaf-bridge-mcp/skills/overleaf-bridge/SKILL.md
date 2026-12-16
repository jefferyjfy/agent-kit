---
name: overleaf-bridge
description: Edit, inspect, recompile, and debug LaTeX files directly inside the user's signed-in Overleaf browser tabs via the local overleaf-bridge MCP server. Use whenever the user asks to read, modify, compile, or troubleshoot an Overleaf project.
---

# Overleaf Bridge MCP — Best-Practice Workflow

Follow this disciplined read -> surgical diff -> compile -> verify loop whenever working on an Overleaf project through `overleaf-bridge` MCP tools.

## 1. Confirm Connection & Target Tab
1. If you have not checked open tabs yet (or multiple projects might be open), call `overleaf_list_tabs`.
2. If any tool returns `EXTENSION_NOT_CONNECTED`, call `overleaf_get_pairing_info` to check the listening port, token file path, and setup steps, and instruct the user to run `npm run token` (or `node bin/setup.mjs --print-token`) in their **local terminal** to copy their 256-bit pairing token into the Chrome extension popup (the raw token is intentionally never exposed to LLM context).
3. When multiple Overleaf tabs are open, pass `project_id` or `tab_id` explicitly on subsequent calls so edits always hit the intended project.

## 2. Always Read Before Editing
1. Call `overleaf_list_files` if you need to discover the project layout (`main.tex`, `sections/*.tex`, `references.bib`, etc.).
2. Call `overleaf_read_file` on the target file (optionally with `start_line` / `end_line` for large files).
3. Record the returned `sha256` digest — pass it as `expected_sha256` in `overleaf_apply_diff` to prevent silently overwriting concurrent browser edits.

## 3. Prefer Surgical `edits` Over Full-File Rewrites
- Use `overleaf_apply_diff` with `edits: [{ target, replacement }]` and `expected_sha256`:
  - Include enough surrounding LaTeX lines in `target` so it matches **exactly once**.
  - Reserve `content` (full replacement) strictly for creating/replacing an entire small file when incremental diffs are impractical.
  - Because `main.js` performs a synchronous pre-dispatch concurrency re-check, dispatches a minimal CodeMirror 6 transaction, and verifies exact readback, undo history (`Ctrl+Z`) and Overleaf collaborative sync stay intact.
  - If `overleaf_apply_diff` returns `SHA256_MISMATCH` or `CONCURRENT_EDIT_CONFLICT`, call `overleaf_read_file` again and rebase your edit before retrying.

## 4. Recompile & Verify Logs
1. Pass `auto_recompile: true` on your final `overleaf_apply_diff` call, or invoke `overleaf_recompile` (`wait: true`, `timeout_ms: 30000`).
2. Check the returned `pageInfo` (PDF page count) and `errorCount` / `warningCount`.
3. Whenever `errorCount > 0`, compilation times out, or layout regressions are suspected, call `overleaf_read_logs`:
   - Quote the exact error message, file, and line number from the logs.
   - Apply a targeted fix with `overleaf_apply_diff` and re-run `overleaf_recompile` until `errorCount === 0`.

## 5. Handling Stalled Overleaf Tabs
- If any tool reports `"Overleaf tab connection is stalled; please refresh the tab to reconnect."`, **stop retrying** and ask the user to refresh that Overleaf browser tab so Overleaf's own real-time sync reconnects cleanly.
