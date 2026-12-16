# Desktop Google Chrome First Routing Rule (`playwright-chrome` Zero-Popup Extension First)

When the user asks to operate their **existing desktop Google Chrome** or **already signed-in account/session** (signed-in Google, GitHub, Gmail, Overleaf, job portals, etc.), follow this routing protocol strictly:

## 1. Always Use `playwright-chrome` MCP First (Zero-Popup Across Reboots)
1. For all day-to-day browser navigation, reading, clicking, typing, and form-filling on the user's running desktop Google Chrome (`Default` profile), **always call `playwright-chrome` MCP first** (`browser_tabs`, `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_fill_form`, etc.).
2. It authenticates silently via the local vault secret (`~/.agent-vault/playwright_extension_token` or `~/.gemini/config/.secrets/playwright_extension_token`) and the official Chrome Web Store **Playwright Extension** with **zero `Allow remote debugging?` popups and zero `chrome://inspect` toggles even after PC reboots**, while `--background` prevents focus stealing.
3. Reserve `chrome-devtools` MCP strictly for deep DevTools performance/memory diagnostics (Lighthouse, Heap Snapshot, Performance Trace) or emergency fallback.

## 2. Never Silently Fall Back to an Isolated Blank Browser
- **STRICT PROHIBITION**: When the user asks to operate their own desktop Chrome or logged-in account, **NEVER** silently launch a blank `--user-data-dir` profile or substitute an isolated preview browser unless the user explicitly requests it.

## 3. Safety & Privacy Boundaries
- **NEVER** read, copy, or decrypt Chrome profile secrets (`Cookies`, `Login Data`, `Web Data`, `Local State`, keychains, or saved passwords).
- **NEVER** print or echo `PLAYWRIGHT_MCP_EXTENSION_TOKEN` into chat prose, logs, or committed config files.
- **NEVER** kill, force-close, or relaunch the user's running Chrome without explicit user confirmation.
- **NEVER** bypass CAPTCHAs, anti-bot gates, 2FA/login approvals, or final payment/submit prompts — pause and let the user confirm directly in their visible Chrome window.
