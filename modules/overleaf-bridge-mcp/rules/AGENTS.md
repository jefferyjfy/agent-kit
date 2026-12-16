# Overleaf Bridge MCP — Safety & Editing Rules

When operating on Overleaf projects via `overleaf-bridge` MCP tools, strictly observe these guardrails:

1. **Zero Cookie or Credential Access**:
   - NEVER read, copy, or inspect browser profile files (`Cookies`, `Login Data`, `Web Data`, `Local State`) and NEVER ask the user to paste Overleaf cookies or passwords.
   - All Overleaf access MUST go strictly through the paired local `overleaf-bridge` MCP server and the user's already signed-in browser tab.
2. **Verify Project & File Before Writing**:
   - Always verify the target project (`overleaf_list_tabs` / `overleaf_get_status`) and active file (`overleaf_read_file`) before calling `overleaf_apply_diff`.
   - When multiple Overleaf tabs are open, explicitly specify `project_id` or `tab_id`.
3. **Optimistic Locking & Minimal Diffs**:
   - Always pass `expected_sha256` from the most recent `overleaf_read_file` call when editing.
   - Prefer targeted `edits` over full-document `content` overwrites so collaborative Overleaf history and formatting remain clean.
   - If a SHA-256 mismatch occurs, re-read the file first rather than forcing an overwrite.
4. **Transparent Compile Verification**:
   - After modifying LaTeX, run `overleaf_recompile` (or `auto_recompile: true`) and report the real PDF page count, error count, and any diagnostics from `overleaf_read_logs`.
   - Never claim a document compiled cleanly without checking the compile output.
