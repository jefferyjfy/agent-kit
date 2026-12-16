---
name: chrome-zero-popup
description: Zero-popup control of the user's existing logged-in desktop Google Chrome via the official Chrome Web Store Playwright Extension + local ACL-locked secret vault. Works across daily PC shutdowns and reboots with zero manual approvals.
---

# Chrome Zero-Popup Extension Bridge

Use the `playwright-chrome` MCP server (`browser_tabs`, `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_fill_form`, `browser_evaluate`) whenever you need to browse, inspect, fill forms, or automate tasks inside the user's real desktop Google Chrome.

## Architecture Highlights
- **Zero Remote-Debugging Popups**: Connects through Microsoft's official signed Chrome Web Store `Playwright Extension` (`mmlmfjhmonkocbjadbfplnigmagldckm`) using a local static secret loaded at runtime from `~/.agent-vault/playwright_extension_token` (or `~/.gemini/config/.secrets/playwright_extension_token`).
- **Survives Daily Reboots**: No `chrome://inspect/#remote-debugging` checkbox and no `Allow remote debugging?` dialog after shutdown/reboot.
- **Background Safe (`--background`)**: Operates tabs inside a dedicated `Antigravity` tab group without yanking OS window focus away from the user.
- **Existing Tabs**: To hand an already-open tab to the agent, simply drag that tab into the `Antigravity` tab group in Chrome.

## First-Time Vault Binding on a New Machine
- Windows GUI clipboard vault binder: `powershell -NoProfile -STA -ExecutionPolicy Bypass -File <module_dir>/bind_vault.ps1`
- Cross-platform terminal binder: `node <module_dir>/bind_vault.mjs`
- Never paste the extension token into chat or commit it to Git.
