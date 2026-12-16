(() => {
  "use strict";

  /**
   * Overleaf Bridge MCP — MAIN World Page Script
   *
   * Wrapped in an IIFE so zero globals leak into Overleaf's page window scope.
   * Interacts directly with CodeMirror 6 EditorView and Overleaf UI controls,
   * communicating with isolated.js over a per-session nonce-filtered postMessage channel.
   *
   * Pure helpers are exported via module.exports ONLY in Node.js (when window is undefined).
   */

  const BIDI_AND_CONTROL_RE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;

  const MATERIAL_ICON_TOKENS = new Set([
    "description",
    "close",
    "insert_drive_file",
    "article",
    "draft",
    "folder",
    "folder_open",
    "image",
    "photo",
    "code",
    "text_snippet",
    "picture_as_pdf",
    "more_vert",
    "expand_more",
    "expand_less",
    "chevron_right",
    "chevron_left",
    "arrow_drop_down",
    "arrow_right",
    "edit",
    "delete",
    "add",
    "warning",
    "error",
    "check",
    "sync",
    "refresh",
    "lock",
    "file_present",
    "sticky_note_2",
    "table_chart",
    "format_quote",
    "menu",
    "search",
    "visibility"
  ]);

  const LEADING_ICON_RE =
    /^(?:description|insert_drive_file|article|draft|folder|folder_open|image|photo|code|text_snippet|picture_as_pdf|file_present)\s+/i;
  const TRAILING_ICON_RE = /\s+(?:close|more_vert|edit|delete)$/i;

  /**
   * Normalize an Overleaf tab or file-tree label into a clean filename/path.
   * Strips invisible Unicode bidi marks and Material icon ligature text.
   *
   * @param {string} raw
   * @returns {string}
   */
  function normalizeFilename(raw) {
    if (typeof raw !== "string") return "";
    const cleaned = raw.replace(BIDI_AND_CONTROL_RE, "");
    const lines = cleaned
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !MATERIAL_ICON_TOKENS.has(line.toLowerCase()));

    if (lines.length === 0) return "";

    let candidate = lines.find((line) => line.includes(".") || line.includes("/")) || lines[0];
    candidate = candidate.replace(LEADING_ICON_RE, "").replace(TRAILING_ICON_RE, "").trim();
    return candidate;
  }

  /**
   * Compute the minimal single-range CodeMirror 6 change between oldText and newText
   * using common UTF-16 prefix and suffix scanning.
   *
   * @param {string} oldText
   * @param {string} newText
   * @returns {{ changed: boolean, from: number, to: number, insert: string }}
   */
  function computeMinimalDiff(oldText, newText) {
    if (typeof oldText !== "string" || typeof newText !== "string") {
      throw new TypeError("computeMinimalDiff requires string arguments");
    }
    if (oldText === newText) {
      return { changed: false, from: 0, to: 0, insert: "" };
    }

    const oldLen = oldText.length;
    const newLen = newText.length;

    let prefix = 0;
    while (
      prefix < oldLen &&
      prefix < newLen &&
      oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)
    ) {
      prefix += 1;
    }

    let suffix = 0;
    const maxSuffix = Math.min(oldLen - prefix, newLen - prefix);
    while (
      suffix < maxSuffix &&
      oldText.charCodeAt(oldLen - 1 - suffix) === newText.charCodeAt(newLen - 1 - suffix)
    ) {
      suffix += 1;
    }

    const from = prefix;
    const to = oldLen - suffix;
    const insert = newText.slice(prefix, newLen - suffix);

    return { changed: true, from, to, insert };
  }

  /**
   * Apply an ordered array of exact-match `{ target, replacement }` edits to sourceText.
   * Fails loudly if any target is missing or matches more than once (ambiguous).
   * Uses slice-based replacement so LaTeX `$` characters in replacement text are never mangled.
   *
   * @param {string} sourceText
   * @param {Array<{ target: string, replacement: string }>} edits
   * @returns {{ ok: true, text: string, appliedCount: number } | { ok: false, error: string, failedIndex?: number }}
   */
  function applyEditsToText(sourceText, edits) {
    if (typeof sourceText !== "string") {
      return { ok: false, error: "sourceText must be a string." };
    }
    if (!Array.isArray(edits) || edits.length === 0) {
      return { ok: false, error: "edits must be a non-empty array." };
    }

    let currentText = sourceText;
    for (let i = 0; i < edits.length; i += 1) {
      const edit = edits[i];
      if (!edit || typeof edit !== "object") {
        return {
          ok: false,
          error: `Edit #${i + 1}: must be an object with target and replacement.`,
          failedIndex: i
        };
      }
      const target = edit.target;
      const replacement = edit.replacement;
      if (typeof target !== "string" || target.length === 0) {
        return {
          ok: false,
          error: `Edit #${i + 1}: target must be a non-empty string.`,
          failedIndex: i
        };
      }
      if (typeof replacement !== "string") {
        return {
          ok: false,
          error: `Edit #${i + 1}: replacement must be a string.`,
          failedIndex: i
        };
      }

      const firstIdx = currentText.indexOf(target);
      if (firstIdx === -1) {
        return {
          ok: false,
          error: `Edit #${i + 1}: target not found in document.`,
          failedIndex: i
        };
      }

      const secondIdx = currentText.indexOf(target, firstIdx + 1);
      if (secondIdx !== -1) {
        let matchCount = 2;
        let searchFrom = secondIdx + 1;
        while (searchFrom < currentText.length) {
          const nextIdx = currentText.indexOf(target, searchFrom);
          if (nextIdx === -1) break;
          matchCount += 1;
          searchFrom = nextIdx + 1;
        }
        return {
          ok: false,
          error: `Edit #${i + 1}: target matched ${matchCount} locations; provide more surrounding context to make it unique.`,
          failedIndex: i
        };
      }

      currentText =
        currentText.slice(0, firstIdx) + replacement + currentText.slice(firstIdx + target.length);
    }

    return { ok: true, text: currentText, appliedCount: edits.length };
  }

  /**
   * Slice a document by 1-indexed inclusive line numbers and return range metadata.
   *
   * @param {string} text
   * @param {number} [startLine]
   * @param {number} [endLine]
   * @returns {{ totalLines: number, startLine: number, endLine: number, truncated: boolean, content: string }}
   */
  function sliceLines(text, startLine, endLine) {
    if (typeof text !== "string") {
      throw new TypeError("sliceLines requires a string");
    }
    if (text.length === 0) {
      return {
        totalLines: 0,
        startLine: 1,
        endLine: 0,
        truncated: false,
        content: ""
      };
    }

    const lines = text.split("\n");
    const totalLines = lines.length;

    let start = 1;
    if (startLine !== undefined && startLine !== null && startLine !== "") {
      const parsedStart = Number(startLine);
      if (Number.isFinite(parsedStart)) {
        start = Math.max(1, Math.floor(parsedStart));
      }
    }

    let end = totalLines;
    if (endLine !== undefined && endLine !== null && endLine !== "") {
      const parsedEnd = Number(endLine);
      if (Number.isFinite(parsedEnd)) {
        end = Math.min(totalLines, Math.floor(parsedEnd));
      }
    }

    if (start > end) {
      return {
        totalLines,
        startLine: start,
        endLine: end,
        truncated: true,
        content: ""
      };
    }

    return {
      totalLines,
      startLine: start,
      endLine: end,
      truncated: start > 1 || end < totalLines,
      content: lines.slice(start - 1, end).join("\n")
    };
  }

  /**
   * Synchronously verify that the live CM6 document has not mutated since `oldText`
   * was captured (e.g. during async SHA-256 hashing), then dispatch the minimal
   * CM6 transaction and enforce exact readback verification.
   *
   * @param {{ state: { doc: { toString: () => string } }, dispatch: (tr: unknown) => void }} view
   * @param {string} oldText
   * @param {string} nextText
   */
  function dispatchDiffWithConcurrencyGuard(view, oldText, nextText) {
    const normalizedOld = oldText.replace(/\r\n/g, "\n");
    const normalizedNext = nextText.replace(/\r\n/g, "\n");

    // Synchronous anti-race check right before dispatch (zero await between check & dispatch)
    const liveBeforeDispatch = view.state.doc.toString().replace(/\r\n/g, "\n");
    if (liveBeforeDispatch !== normalizedOld) {
      return {
        ok: false,
        code: "CONCURRENT_EDIT_CONFLICT",
        error: "Document changed concurrently before dispatch; re-read and retry."
      };
    }

    const diff = computeMinimalDiff(normalizedOld, normalizedNext);
    if (diff.changed) {
      view.dispatch({
        changes: {
          from: diff.from,
          to: diff.to,
          insert: diff.insert
        }
      });
    }

    const actualText = view.state.doc.toString().replace(/\r\n/g, "\n");
    if (actualText !== normalizedNext) {
      return {
        ok: false,
        code: "READBACK_MISMATCH",
        error:
          "Readback verification failed: editor document does not match expected content after dispatch."
      };
    }

    return {
      ok: true,
      diff,
      actualText
    };
  }

  // -------------------------------------------------------------------------
  // Browser MAIN-world runtime (guarded so Node.js unit tests load cleanly)
  // -------------------------------------------------------------------------

  function bootstrapMainWorld() {
    const INIT_SYM = Symbol.for("overleaf-bridge-mcp:main-init");
    if (window[INIT_SYM]) return;
    window[INIT_SYM] = true;

    const CHANNEL = "overleaf-bridge-mcp-v1";
    const STALLED_ERROR =
      "Overleaf tab connection is stalled; please refresh the tab to reconnect.";

    let boundNonce = null;

    function sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms));
    }

    async function sha256Hex(text) {
      const bytes = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest("SHA-256", bytes);
      const arr = new Uint8Array(digest);
      let hex = "";
      for (let i = 0; i < arr.length; i += 1) {
        hex += arr[i].toString(16).padStart(2, "0");
      }
      return hex;
    }

    function isElementVisible(el) {
      if (!el || typeof el.getBoundingClientRect !== "function") return false;
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0;
    }

    function getCmView() {
      const cmContent = document.querySelector(".cm-content");
      if (cmContent && cmContent.cmView && cmContent.cmView.view) {
        return cmContent.cmView.view;
      }
      const cmEditor = document.querySelector(".cm-editor");
      if (cmEditor && cmEditor.cmView && cmEditor.cmView.view) {
        return cmEditor.cmView.view;
      }
      return null;
    }

    function checkStalledState() {
      const stalledBtn = document.querySelector("button.compile-button-network-stalled");
      const disabledSelectedTab = document.querySelector(
        ".editor-file-tab.tab-selected.tab-disabled"
      );
      if (stalledBtn || disabledSelectedTab) {
        return { stalled: true, error: STALLED_ERROR };
      }
      return { stalled: false, error: null };
    }

    function assertNotStalled() {
      const state = checkStalledState();
      if (state.stalled) {
        throw new Error(state.error);
      }
    }

    function getProjectId() {
      const match = window.location.pathname.match(/\/project\/([^/?#]+)/i);
      return match ? match[1] : "";
    }

    function getProjectTitle() {
      const selectors = [
        ".project-name",
        "input.project-name",
        "[data-testid='project-name']",
        "header .name"
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const val = typeof el.value === "string" && el.value.trim() ? el.value : el.textContent;
        const clean = (val || "").replace(BIDI_AND_CONTROL_RE, "").trim();
        if (clean) return clean;
      }
      return (document.title || "")
        .replace(/\s*[-–—|]\s*Online LaTeX Editor Overleaf.*$/i, "")
        .replace(/\s*[-–—|]\s*Overleaf.*$/i, "")
        .trim();
    }

    function extractOwnItemText(el) {
      if (!el) return "";
      const directLabel = el.querySelector(
        ":scope > .entity .item-name-button, :scope > .entity .entity-name, :scope > .item-name-button, :scope > .entity-name, :scope > .tab-name, :scope > span.name"
      );
      if (directLabel) {
        const normalized = normalizeFilename(
          directLabel.innerText || directLabel.textContent || ""
        );
        if (normalized) return normalized;
      }

      const clone = el.cloneNode(true);
      clone.querySelectorAll("ul, ol, [role='group']").forEach((child) => child.remove());
      return normalizeFilename(clone.innerText || clone.textContent || "");
    }

    function getActiveFile() {
      const tabSelectors = [
        'div.editor-file-tab.tab-selected[role="tab"]',
        '[role="tab"][aria-selected="true"]',
        'li[role="treeitem"][aria-selected="true"]'
      ];
      for (const sel of tabSelectors) {
        const el = document.querySelector(sel);
        if (!el) continue;
        const name =
          extractOwnItemText(el) || normalizeFilename(el.innerText || el.textContent || "");
        if (name) return name;
      }
      return "";
    }

    function collectTreeItems() {
      const items = Array.from(document.querySelectorAll('li[role="treeitem"]'));
      return items
        .map((el) => {
          const name = extractOwnItemText(el);
          const isFolder =
            el.getAttribute("aria-expanded") !== null ||
            Boolean(el.querySelector(':scope > ul[role="group"]')) ||
            /\bfolder\b/i.test(el.className || "");
          const expandedAttr = el.getAttribute("aria-expanded");
          const expanded = expandedAttr === null ? null : expandedAttr === "true";
          const selected = el.getAttribute("aria-selected") === "true";

          const segments = name ? [name] : [];
          let cursor = el.parentElement;
          while (cursor) {
            const parentItem = cursor.closest('li[role="treeitem"]');
            if (!parentItem || parentItem === el) break;
            const parentName = extractOwnItemText(parentItem);
            if (parentName) segments.unshift(parentName);
            cursor = parentItem.parentElement;
          }
          const path = segments.join("/");

          return { el, name, path, isFolder, expanded, selected };
        })
        .filter((item) => item.name.length > 0);
    }

    function findCompileButton() {
      const primary = document.querySelector("button.compile-button");
      if (primary) return primary;
      const secondary = document.querySelector("button.test-compile-btn");
      if (secondary) return secondary;
      const buttons = Array.from(document.querySelectorAll("button"));
      return (
        buttons.find((btn) =>
          /recompile|重新编译/i.test((btn.innerText || btn.textContent || "").trim())
        ) || null
      );
    }

    function isCompiling(btn) {
      const compileBtn = btn || findCompileButton();
      if (!compileBtn) return false;
      const text = (compileBtn.innerText || compileBtn.textContent || "").trim();
      if (/compiling|编译中/i.test(text)) return true;
      if (compileBtn.getAttribute("aria-busy") === "true") return true;
      if (/\bcompiling\b|\bloading\b/i.test(compileBtn.className || "")) return true;
      if (compileBtn.querySelector(".fa-spin, .spinner, [class*='spinner' i]")) return true;
      return false;
    }

    function getPageInfo() {
      const pageRegex = /^\s*(?:(\d+)\s*)?\/\s*(\d+)\s*$/;
      const preferredContainers = Array.from(
        document.querySelectorAll('.pdf-viewer, .toolbar-pdf, [class*="pdf" i], [class*="page" i]')
      );

      const scanContainer = (root) => {
        if (!root) return null;
        const elements = root.querySelectorAll("span, div, p, label");
        for (const el of elements) {
          if (el.children.length > 0) continue;
          const raw = (el.textContent || "").trim();
          const match = raw.match(pageRegex);
          if (!match) continue;
          if (!isElementVisible(el)) continue;
          const currentPage = match[1] ? Number(match[1]) : null;
          const totalPages = Number(match[2]);
          return { raw, currentPage, totalPages };
        }
        return null;
      };

      for (const container of preferredContainers) {
        const found = scanContainer(container);
        if (found) return found;
      }
      return scanContainer(document.body || document.documentElement);
    }

    function getLogsToggleButton() {
      const selectors = [
        'button[aria-label*="Logs" i]',
        'button[title*="Logs" i]',
        "button.toolbar-btn-logs",
        '[data-testid*="logs" i]'
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el) return el;
      }
      return null;
    }

    function extractLogEntries() {
      const logsPane = document.querySelector(".logs-pane");
      const logsVisible = Boolean(logsPane && isElementVisible(logsPane));
      const entrySelectors = [
        ".logs-pane .log-entry",
        ".logs-pane [class*='log-entry' i]",
        ".logs-pane .alert-danger",
        ".logs-pane .alert-warning",
        ".log-entry",
        "[class*='log-entry' i]"
      ];

      const seen = new Set();
      const errors = [];
      const warnings = [];

      for (const sel of entrySelectors) {
        const nodes = document.querySelectorAll(sel);
        for (const node of nodes) {
          if (seen.has(node)) continue;
          seen.add(node);
          const text = (node.innerText || node.textContent || "")
            .replace(BIDI_AND_CONTROL_RE, "")
            .trim();
          if (!text) continue;

          const cls = (node.className || "").toLowerCase();
          const isError =
            cls.includes("danger") ||
            cls.includes("error") ||
            /\berror\b|!\s*latex error|emergency stop|undefined control sequence/i.test(text);
          const isWarning =
            !isError &&
            (cls.includes("warning") ||
              /\bwarning\b|overfull \\hbox|underfull \\hbox/i.test(text));

          const lineMatch = text.match(/\b(?:line|l\.)\s*(\d+)\b/i);
          const fileMatch = text.match(/([\w./-]+\.(?:tex|bib|cls|sty|bbl|aux))/i);

          const item = {
            severity: isError ? "error" : isWarning ? "warning" : "info",
            message: text.slice(0, 1200),
            line: lineMatch ? Number(lineMatch[1]) : null,
            file: fileMatch ? fileMatch[1] : null
          };

          if (isError) errors.push(item);
          else if (isWarning) warnings.push(item);
        }
      }

      let badgeErrorCount = null;
      const logsBtn = getLogsToggleButton();
      if (logsBtn) {
        const dangerBadge = logsBtn.querySelector(
          ".badge-danger, .label-danger, .error-count, [class*='error' i]"
        );
        if (dangerBadge) {
          const num = Number((dangerBadge.textContent || "").trim());
          if (Number.isFinite(num)) badgeErrorCount = num;
        }
      }

      const rawPaneText = logsPane
        ? (logsPane.innerText || logsPane.textContent || "").replace(BIDI_AND_CONTROL_RE, "").trim()
        : "";

      return {
        logsVisible,
        errorCount: errors.length > 0 ? errors.length : badgeErrorCount || 0,
        warningCount: warnings.length,
        errors,
        warnings,
        rawPaneText
      };
    }

    // -----------------------------------------------------------------------
    // 7 RPC Page Actions
    // -----------------------------------------------------------------------

    async function actionGetStatus() {
      const view = getCmView();
      const stalledState = checkStalledState();
      const docText = view ? view.state.doc.toString() : null;
      const logInfo = extractLogEntries();
      return {
        projectId: getProjectId(),
        projectTitle: getProjectTitle(),
        url: window.location.href,
        activeFile: getActiveFile(),
        editorReady: Boolean(view),
        docLength: docText !== null ? docText.length : 0,
        lineCount: view ? view.state.doc.lines : 0,
        stalled: stalledState.stalled,
        stalledError: stalledState.error,
        compiling: isCompiling(),
        pageInfo: getPageInfo(),
        errorCount: logInfo.errorCount,
        warningCount: logInfo.warningCount
      };
    }

    async function actionListFiles() {
      const items = collectTreeItems();
      return {
        projectId: getProjectId(),
        projectTitle: getProjectTitle(),
        activeFile: getActiveFile(),
        count: items.length,
        files: items.map(({ name, path, isFolder, expanded, selected }) => ({
          name,
          path,
          isFolder,
          expanded,
          selected
        }))
      };
    }

    function filenamesMatch(active, target) {
      if (!active || !target) return false;
      const normA = normalizeFilename(active).replace(/^\.\//, "");
      const normT = normalizeFilename(target).replace(/^\.\//, "");
      if (normA === normT) return true;
      const baseA = normA.split("/").pop();
      const baseT = normT.split("/").pop();
      return Boolean(baseA && baseT && baseA === baseT && !normT.includes("/"));
    }

    async function actionSwitchFile(params = {}) {
      assertNotStalled();
      const requested = normalizeFilename(params.filename || params.path || "");
      if (!requested) {
        throw new Error("switch_file requires a non-empty 'filename' parameter.");
      }

      const previousFile = getActiveFile();
      if (filenamesMatch(previousFile, requested)) {
        return {
          switched: false,
          alreadyActive: true,
          previousFile,
          activeFile: previousFile
        };
      }

      const items = collectTreeItems().filter((item) => !item.isFolder);
      const normTarget = requested.replace(/^\.\//, "");
      const lowerTarget = normTarget.toLowerCase();

      const match =
        items.find((i) => i.path === normTarget) ||
        items.find((i) => i.name === normTarget) ||
        items.find((i) => i.path.toLowerCase() === lowerTarget) ||
        items.find((i) => i.name.toLowerCase() === lowerTarget) ||
        items.find((i) => i.path.toLowerCase().endsWith("/" + lowerTarget));

      if (!match) {
        const available = items.slice(0, 25).map((i) => i.path);
        throw new Error(
          `File "${requested}" not found in Overleaf file tree. Visible files: ${available.join(", ") || "(none)"}`
        );
      }

      const clickTarget =
        match.el.querySelector(".item-name-button, button, [role='button']") || match.el;
      clickTarget.click();

      const timeoutMs = Math.max(1000, Math.min(15000, Number(params.timeout_ms) || 4000));
      const deadline = Date.now() + timeoutMs;

      while (Date.now() < deadline) {
        await sleep(100);
        assertNotStalled();
        const current = getActiveFile();
        if (filenamesMatch(current, match.path) || filenamesMatch(current, match.name)) {
          await sleep(120);
          return {
            switched: true,
            alreadyActive: false,
            previousFile,
            activeFile: getActiveFile() || match.path
          };
        }
      }

      throw new Error(
        `Timed out after ${timeoutMs}ms waiting for Overleaf to switch to "${requested}" (current active file: "${getActiveFile()}").`
      );
    }

    async function actionReadFile(params = {}) {
      assertNotStalled();
      if (params.filename) {
        const current = getActiveFile();
        if (!filenamesMatch(current, params.filename)) {
          await actionSwitchFile({ filename: params.filename, timeout_ms: params.timeout_ms });
        }
      }

      const view = getCmView();
      if (!view) {
        throw new Error("CodeMirror 6 editor view is not ready in this Overleaf tab.");
      }

      const fullText = view.state.doc.toString().replace(/\r\n/g, "\n");
      const sha256 = await sha256Hex(fullText);
      const sliced = sliceLines(fullText, params.start_line, params.end_line);

      return {
        projectId: getProjectId(),
        projectTitle: getProjectTitle(),
        filename: getActiveFile(),
        sha256,
        charCount: fullText.length,
        totalLines: sliced.totalLines,
        startLine: sliced.startLine,
        endLine: sliced.endLine,
        truncated: sliced.truncated,
        content: sliced.content
      };
    }

    async function actionApplyDiff(params = {}) {
      assertNotStalled();
      if (params.filename) {
        const current = getActiveFile();
        if (!filenamesMatch(current, params.filename)) {
          await actionSwitchFile({ filename: params.filename, timeout_ms: params.timeout_ms });
        }
      }

      const view = getCmView();
      if (!view) {
        throw new Error("CodeMirror 6 editor view is not ready in this Overleaf tab.");
      }

      const oldText = view.state.doc.toString().replace(/\r\n/g, "\n");
      const oldSha = await sha256Hex(oldText);

      if (params.expected_sha256 && String(params.expected_sha256).trim() !== oldSha) {
        const mismatchErr = new Error(
          `SHA-256 mismatch: file changed since last read (expected ${params.expected_sha256}, actual ${oldSha}). Please re-read the file first.`
        );
        mismatchErr.code = "SHA256_MISMATCH";
        throw mismatchErr;
      }

      let nextText;
      let appliedEdits = 0;

      if (Array.isArray(params.edits) && params.edits.length > 0) {
        const editResult = applyEditsToText(oldText, params.edits);
        if (!editResult.ok) {
          const editErr = new Error(editResult.error);
          editErr.code = "EDIT_MATCH_ERROR";
          throw editErr;
        }
        nextText = editResult.text;
        appliedEdits = editResult.appliedCount;
      } else if (typeof params.content === "string") {
        nextText = params.content.replace(/\r\n/g, "\n");
      } else {
        throw new Error(
          "apply_diff requires either a non-empty 'edits' array or a full 'content' string."
        );
      }

      // Synchronous concurrency re-check + minimal CM6 dispatch + exact readback verification
      const dispatchRes = dispatchDiffWithConcurrencyGuard(view, oldText, nextText);
      if (!dispatchRes.ok) {
        const conflictErr = new Error(dispatchRes.error);
        conflictErr.code = dispatchRes.code;
        throw conflictErr;
      }

      const newSha = await sha256Hex(dispatchRes.actualText);
      let compileResult = null;
      if (params.recompile === true || params.auto_recompile === true) {
        compileResult = await actionRecompile({
          wait: true,
          timeout_ms: params.timeout_ms || 30000
        });
      }

      return {
        projectId: getProjectId(),
        filename: getActiveFile(),
        changed: dispatchRes.diff.changed,
        appliedEdits,
        diffRange: {
          from: dispatchRes.diff.from,
          to: dispatchRes.diff.to,
          insertLength: dispatchRes.diff.insert.length
        },
        previousSha256: oldSha,
        sha256: newSha,
        verified: true,
        lineCount: view.state.doc.lines,
        ...(compileResult ? { compileResult } : {})
      };
    }

    async function actionRecompile(params = {}) {
      assertNotStalled();
      const btn = findCompileButton();
      if (!btn) {
        throw new Error("Could not find the Overleaf Recompile button in the current tab.");
      }

      const shouldWait = params.wait !== false;
      const timeoutMs = Math.max(1000, Math.min(120000, Number(params.timeout_ms) || 30000));
      const startedAt = Date.now();

      btn.click();

      if (!shouldWait) {
        return {
          triggered: true,
          waited: false,
          completed: false,
          timedOut: false,
          durationMs: Date.now() - startedAt,
          pageInfo: getPageInfo()
        };
      }

      await sleep(350);
      const deadline = startedAt + timeoutMs;
      let sawCompiling = isCompiling(btn);

      while (Date.now() < deadline) {
        assertNotStalled();
        const currentlyCompiling = isCompiling();
        if (currentlyCompiling) {
          sawCompiling = true;
        } else if (sawCompiling || Date.now() - startedAt > 1200) {
          break;
        }
        await sleep(350);
      }

      const timedOut = isCompiling();
      const logInfo = extractLogEntries();

      return {
        triggered: true,
        waited: true,
        completed: !timedOut,
        timedOut,
        durationMs: Date.now() - startedAt,
        pageInfo: getPageInfo(),
        errorCount: logInfo.errorCount,
        warningCount: logInfo.warningCount
      };
    }

    async function actionReadLogs(params = {}) {
      const openIfClosed = params.open_if_closed !== false;
      const maxChars = Math.max(500, Math.min(50000, Number(params.max_chars) || 16000));

      let logInfo = extractLogEntries();
      if (!logInfo.logsVisible && openIfClosed) {
        const toggleBtn = getLogsToggleButton();
        if (toggleBtn) {
          toggleBtn.click();
          await sleep(400);
          logInfo = extractLogEntries();
        }
      }

      return {
        projectId: getProjectId(),
        activeFile: getActiveFile(),
        logsVisible: logInfo.logsVisible,
        errorCount: logInfo.errorCount,
        warningCount: logInfo.warningCount,
        errors: logInfo.errors,
        warnings: logInfo.warnings,
        rawText: logInfo.rawPaneText.slice(0, maxChars)
      };
    }

    const ACTIONS = {
      get_status: actionGetStatus,
      list_files: actionListFiles,
      switch_file: actionSwitchFile,
      read_file: actionReadFile,
      apply_diff: actionApplyDiff,
      recompile: actionRecompile,
      read_logs: actionReadLogs
    };

    window.addEventListener("message", async (event) => {
      if (event.source !== window) return;
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (!data || data.channel !== CHANNEL) return;

      if (
        data.type === "HANDSHAKE_INIT" &&
        typeof data.nonce === "string" &&
        data.nonce.length >= 16
      ) {
        if (!boundNonce) {
          boundNonce = data.nonce;
        }
        if (data.nonce === boundNonce) {
          window.postMessage(
            { channel: CHANNEL, type: "HANDSHAKE_ACK", nonce: boundNonce },
            window.location.origin
          );
        }
        return;
      }

      if (data.type === "RPC_REQ") {
        if (!boundNonce || data.nonce !== boundNonce) return;
        const { reqId, action, params } = data;
        const handler = ACTIONS[action];
        if (!handler) {
          window.postMessage(
            {
              channel: CHANNEL,
              type: "RPC_RES",
              nonce: boundNonce,
              reqId,
              ok: false,
              error: `Unknown Overleaf page action: ${String(action)}`
            },
            window.location.origin
          );
          return;
        }

        try {
          const result = await handler(params || {});
          window.postMessage(
            {
              channel: CHANNEL,
              type: "RPC_RES",
              nonce: boundNonce,
              reqId,
              ok: true,
              result
            },
            window.location.origin
          );
        } catch (err) {
          window.postMessage(
            {
              channel: CHANNEL,
              type: "RPC_RES",
              nonce: boundNonce,
              reqId,
              ok: false,
              ...(err && typeof err === "object" && typeof err.code === "string"
                ? { code: err.code }
                : {}),
              error: err instanceof Error ? err.message : String(err)
            },
            window.location.origin
          );
        }
      }
    });

    // Notify isolated.js in case it loaded earlier
    window.postMessage({ channel: CHANNEL, type: "MAIN_READY" }, window.location.origin);
  }

  if (typeof window !== "undefined" && typeof document !== "undefined") {
    bootstrapMainWorld();
  }

  if (
    typeof window === "undefined" &&
    typeof module !== "undefined" &&
    module &&
    module.exports
  ) {
    module.exports = {
      normalizeFilename,
      computeMinimalDiff,
      applyEditsToText,
      sliceLines,
      dispatchDiffWithConcurrencyGuard
    };
  }
})();
