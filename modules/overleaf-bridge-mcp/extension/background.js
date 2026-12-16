(() => {
  "use strict";

  /**
   * Overleaf Bridge MCP — MV3 Background Service Worker
   *
   * Maintains concurrent, mutually authenticated localhost WebSocket connections
   * (ws://127.0.0.1:27123–27127) using HMAC-SHA256 challenge-response (raw token
   * is NEVER transmitted over the wire), 20s Chrome 116+ keepalive heartbeats,
   * 30s Chrome 120+ reconnect alarms, strict Overleaf URL filtering, and RPC dispatch.
   */

  const EXTENSION_VERSION = "1.0.0";
  const DEFAULT_PORTS = [27123, 27124, 27125, 27126, 27127];
  const RECONNECT_ALARM = "overleaf-bridge-reconnect";
  const HEARTBEAT_INTERVAL_MS = 20000;
  const CHALLENGE_TIMEOUT_MS = 3000;
  const HANDSHAKE_TOTAL_TIMEOUT_MS = 6000;
  const HELLO_TAB_INSPECT_TIMEOUT_MS = 500;
  const TAB_INSPECT_TIMEOUT_MS = 1800;

  const DEFAULT_OVERLEAF_ORIGIN = "https://www.overleaf.com";
  const DEFAULT_OVERLEAF_PREFIX = "https://www.overleaf.com/project/";
  const OVERLEAF_PROJECT_PATH_RE = /^\/project\/([^/?#]+)/i;

  const INVALID_TOKEN_MESSAGE = "配对 Token 无效，请重新核对";
  const INVALID_SERVER_PROOF_MESSAGE = "服务端身份校验失败（疑似非法的本机监听端口）";

  const RPC_METHOD_TO_ACTION = {
    overleaf_get_status: "get_status",
    overleaf_list_files: "list_files",
    overleaf_switch_file: "switch_file",
    overleaf_read_file: "read_file",
    overleaf_apply_diff: "apply_diff",
    overleaf_recompile: "recompile",
    overleaf_read_logs: "read_logs",
    // Defensive unprefixed aliases
    get_status: "get_status",
    list_files: "list_files",
    switch_file: "switch_file",
    read_file: "read_file",
    apply_diff: "apply_diff",
    recompile: "recompile",
    read_logs: "read_logs"
  };

  // -------------------------------------------------------------------------
  // Pure Cryptographic, Timeout & URL-Filtering Helpers (also unit-tested)
  // -------------------------------------------------------------------------

  function bytesToHex(bytes) {
    let hex = "";
    for (let i = 0; i < bytes.length; i += 1) {
      hex += bytes[i].toString(16).padStart(2, "0");
    }
    return hex;
  }

  function generateClientNonce() {
    const bytes = new Uint8Array(16);
    globalThis.crypto.getRandomValues(bytes);
    return bytesToHex(bytes);
  }

  function buildClientProofMessage(serverNonce, clientNonce) {
    return `client|${serverNonce}|${clientNonce}`;
  }

  function buildServerProofMessage(serverNonce, clientNonce) {
    return `server|${serverNonce}|${clientNonce}`;
  }

  async function computeHmacProof(secret, message) {
    if (typeof secret !== "string" || secret.length === 0) {
      throw new Error("HMAC secret must be a non-empty string.");
    }
    if (typeof message !== "string") {
      throw new Error("HMAC message must be a string.");
    }
    const encoder = new TextEncoder();
    const key = await globalThis.crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await globalThis.crypto.subtle.sign("HMAC", key, encoder.encode(message));
    return bytesToHex(new Uint8Array(sig));
  }

  function constantTimeEqual(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    if (a.length === 0 || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i += 1) {
      diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
    }
    return diff === 0;
  }

  /**
   * Extract explicitly user-granted specific HTTPS origins from Chrome permissions
   * (excluding wildcard host patterns such as `<all_urls>` or wildcard HTTPS hosts).
   *
   * @param {string[]} grantedOrigins
   * @returns {string[]}
   */
  function extractSpecificGrantedHttpsOrigins(grantedOrigins) {
    if (!Array.isArray(grantedOrigins)) return [];
    const origins = [];
    const seen = new Set([DEFAULT_OVERLEAF_ORIGIN]);

    for (const pattern of grantedOrigins) {
      if (typeof pattern !== "string") continue;
      const trimmed = pattern.trim();
      if (!trimmed.startsWith("https://")) continue;
      const match = trimmed.match(/^(https:\/\/([^/*\s:]+(?::\d+)?))\//i);
      if (!match) continue;
      const origin = match[1].toLowerCase();
      const host = match[2];
      if (!host || host.includes("*")) continue;
      if (!seen.has(origin)) {
        seen.add(origin);
        origins.push(origin);
      }
    }
    return origins;
  }

  /**
   * Strictly validate whether a tab URL is an allowed Overleaf project URL.
   * ONLY allows `https://www.overleaf.com/project/<id>` or an explicitly user-granted
   * specific self-hosted HTTPS origin with `/project/<id>` path.
   * NEVER uses loose title heuristics on arbitrary HTTPS tabs.
   *
   * @param {string} url
   * @param {string[]} [grantedOrigins]
   * @returns {boolean}
   */
  function isAllowedOverleafUrl(url, grantedOrigins = []) {
    if (typeof url !== "string" || url.length === 0) return false;

    if (url.startsWith(DEFAULT_OVERLEAF_PREFIX)) {
      try {
        const parsed = new URL(url);
        return (
          parsed.origin === DEFAULT_OVERLEAF_ORIGIN &&
          OVERLEAF_PROJECT_PATH_RE.test(parsed.pathname)
        );
      } catch {
        return false;
      }
    }

    const specificOrigins = extractSpecificGrantedHttpsOrigins(grantedOrigins);
    if (specificOrigins.length === 0) return false;

    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:") return false;
      if (!specificOrigins.includes(parsed.origin.toLowerCase())) return false;
      return OVERLEAF_PROJECT_PATH_RE.test(parsed.pathname);
    } catch {
      return false;
    }
  }

  /**
   * Compute background.js RPC timeout strictly above isolated.js (+3s) and main.js (base):
   * - Normal actions: (params.timeout_ms || 15000) + 5000
   * - Compile actions (`recompile` or `apply_diff` with `recompile`/`auto_recompile`):
   *   (params.timeout_ms || 30000) + 5000
   *
   * @param {string} pageAction
   * @param {Record<string, unknown>} [params]
   * @returns {number}
   */
  function computeBackgroundTimeoutMs(pageAction, params = {}) {
    const isCompileAction =
      pageAction === "recompile" ||
      (pageAction === "apply_diff" &&
        (params?.recompile === true || params?.auto_recompile === true));
    const parsed = Number(params?.timeout_ms);
    const baseMs =
      Number.isFinite(parsed) && parsed > 0 ? parsed : isCompileAction ? 30000 : 15000;
    return baseMs + 5000;
  }

  // Export pure helpers cleanly when loaded in Node.js tests
  if (
    typeof chrome === "undefined" &&
    typeof module !== "undefined" &&
    module &&
    module.exports
  ) {
    module.exports = {
      computeHmacProof,
      constantTimeEqual,
      buildClientProofMessage,
      buildServerProofMessage,
      extractSpecificGrantedHttpsOrigins,
      isAllowedOverleafUrl,
      computeBackgroundTimeoutMs
    };
    return;
  }

  // -------------------------------------------------------------------------
  // Chrome MV3 Service Worker Runtime State (Multi-IDE Concurrent Connections)
  // -------------------------------------------------------------------------

  /** @type {Map<number, { ws: WebSocket, port: number, connectedAt: number, lastPongAt: number | null, serverVersion: string }>} */
  const activeConnections = new Map();
  /** @type {Set<number>} */
  const authFailedPorts = new Set();
  /** @type {Map<number, string>} */
  const serverAuthErrors = new Map();

  let heartbeatTimer = null;
  let tabsUpdateTimer = null;
  let isProbing = false;
  let connectEpoch = 0;

  const bridgeState = {
    status: "unpaired", // "unpaired" | "connecting" | "connected" | "auth_failed" | "disconnected"
    connectedPort: null,
    connectedPorts: [],
    lastError: null,
    lastConnectedAt: null,
    lastPongAt: null,
    extensionVersion: EXTENSION_VERSION
  };

  // -------------------------------------------------------------------------
  // Storage & Configuration Helpers
  // -------------------------------------------------------------------------

  function sanitizePorts(ports) {
    if (!Array.isArray(ports) || ports.length === 0) return [...DEFAULT_PORTS];
    const valid = [];
    for (const p of ports) {
      const num = Number(p);
      if (Number.isInteger(num) && num >= 1024 && num <= 65535 && !valid.includes(num)) {
        valid.push(num);
      }
    }
    return valid.length > 0 ? valid : [...DEFAULT_PORTS];
  }

  async function loadConfig() {
    const stored = await chrome.storage.local.get(["pairingToken", "ports"]);
    const pairingToken =
      typeof stored.pairingToken === "string" ? stored.pairingToken.trim() : "";
    const ports = sanitizePorts(stored.ports);
    return { pairingToken, ports };
  }

  function getConnectedPortsSorted() {
    return Array.from(activeConnections.keys()).sort((a, b) => a - b);
  }

  function syncAggregateState({ statusOverride = null, lastErrorOverride = undefined } = {}) {
    const connectedPorts = getConnectedPortsSorted();
    bridgeState.connectedPorts = connectedPorts;
    bridgeState.connectedPort = connectedPorts.length > 0 ? connectedPorts[0] : null;

    if (statusOverride) {
      bridgeState.status = statusOverride;
    } else if (connectedPorts.length > 0) {
      bridgeState.status = "connected";
    } else if (serverAuthErrors.size > 0 || authFailedPorts.size > 0) {
      bridgeState.status = "auth_failed";
    } else if (bridgeState.status !== "unpaired") {
      bridgeState.status = "disconnected";
    }

    if (lastErrorOverride !== undefined) {
      bridgeState.lastError = lastErrorOverride;
    } else if (connectedPorts.length > 0) {
      // Surface warning if another localhost port failed mutual server identity check
      if (serverAuthErrors.size > 0) {
        const badPorts = Array.from(serverAuthErrors.keys()).sort((a, b) => a - b);
        bridgeState.lastError = `${INVALID_SERVER_PROOF_MESSAGE} (端口: ${badPorts.join(", ")})`;
      } else {
        bridgeState.lastError = null;
      }
    } else if (serverAuthErrors.size > 0) {
      bridgeState.lastError = INVALID_SERVER_PROOF_MESSAGE;
    } else if (authFailedPorts.size > 0) {
      bridgeState.lastError = INVALID_TOKEN_MESSAGE;
    } else {
      bridgeState.lastError = null;
    }
  }

  function getPublicBridgeState() {
    return {
      status: bridgeState.status,
      connectedPort: bridgeState.connectedPort,
      connectedPorts: [...bridgeState.connectedPorts],
      lastError: bridgeState.lastError,
      lastConnectedAt: bridgeState.lastConnectedAt,
      lastPongAt: bridgeState.lastPongAt,
      extensionVersion: EXTENSION_VERSION
    };
  }

  // -------------------------------------------------------------------------
  // Badge & Status Broadcast
  // -------------------------------------------------------------------------

  function updateActionBadge() {
    try {
      if (bridgeState.status === "connected") {
        chrome.action.setBadgeText({ text: "ON" });
        chrome.action.setBadgeBackgroundColor({ color: "#16a34a" });
        const portsLabel = bridgeState.connectedPorts.join(", ");
        chrome.action.setTitle({
          title: `Overleaf Bridge MCP · Connected (127.0.0.1:${portsLabel})`
        });
      } else if (bridgeState.status === "auth_failed") {
        chrome.action.setBadgeText({ text: "!" });
        chrome.action.setBadgeBackgroundColor({ color: "#dc2626" });
        chrome.action.setTitle({
          title: `Overleaf Bridge MCP · ${bridgeState.lastError || INVALID_TOKEN_MESSAGE}`
        });
      } else if (bridgeState.status === "unpaired") {
        chrome.action.setBadgeText({ text: "?" });
        chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
        chrome.action.setTitle({ title: "Overleaf Bridge MCP · Not Paired" });
      } else {
        chrome.action.setBadgeText({ text: "" });
        chrome.action.setTitle({ title: "Overleaf Bridge MCP · Waiting for IDE" });
      }
    } catch {
      // Ignore badge API errors during SW shutdown
    }
  }

  async function broadcastStatus() {
    updateActionBadge();
    const snapshot = getPublicBridgeState();

    try {
      chrome.runtime.sendMessage({ type: "BRIDGE_STATUS", bridgeState: snapshot }).catch(() => {});
    } catch {
      // Ignore when no popup is open
    }

    try {
      const tabs = await queryOverleafTabs();
      for (const tab of tabs) {
        if (tab.id == null) continue;
        chrome.tabs
          .sendMessage(tab.id, { type: "BRIDGE_STATUS", bridgeState: snapshot })
          .catch(() => {});
      }
    } catch {
      // Ignore tab query errors
    }
  }

  // -------------------------------------------------------------------------
  // Strict Overleaf Tab Discovery & Inspection (Zero Non-Overleaf Leakage)
  // -------------------------------------------------------------------------

  function extractProjectIdFromUrl(url) {
    if (typeof url !== "string") return "";
    try {
      const parsed = new URL(url);
      const match = parsed.pathname.match(OVERLEAF_PROJECT_PATH_RE);
      return match ? match[1] : "";
    } catch {
      return "";
    }
  }

  async function getGrantedOrigins() {
    try {
      const perms = await chrome.permissions.getAll();
      return Array.isArray(perms?.origins) ? perms.origins : [];
    } catch {
      return [];
    }
  }

  async function queryOverleafTabs() {
    const grantedOrigins = await getGrantedOrigins();
    const extraOrigins = extractSpecificGrantedHttpsOrigins(grantedOrigins);
    const urlPatterns = [
      "https://www.overleaf.com/project/*",
      ...extraOrigins.map((origin) => `${origin}/project/*`)
    ];

    const matchedTabs = await chrome.tabs.query({ url: urlPatterns });
    const filtered = matchedTabs.filter(
      (tab) => tab && tab.id != null && isAllowedOverleafUrl(tab.url || "", grantedOrigins)
    );

    return filtered.sort((a, b) => {
      if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
      return (b.lastAccessed || 0) - (a.lastAccessed || 0);
    });
  }

  function sendMessageToTabWithTimeout(tabId, message, timeoutMs) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error(`Timed out communicating with Overleaf tab ${tabId}.`));
      }, timeoutMs);

      chrome.tabs.sendMessage(tabId, message, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response);
      });
    });
  }

  async function inspectTabStatus(tab, timeoutMs = TAB_INSPECT_TIMEOUT_MS) {
    const base = {
      tabId: tab.id,
      windowId: tab.windowId,
      projectId: extractProjectIdFromUrl(tab.url),
      title: (tab.title || "")
        .replace(/\s*[-–—|]\s*Online LaTeX Editor Overleaf.*$/i, "")
        .trim(),
      url: tab.url || "",
      active: Boolean(tab.active),
      lastAccessed: tab.lastAccessed || 0,
      activeFile: "",
      editorReady: false,
      stalled: false,
      compiling: false,
      pageInfo: null
    };

    if (tab.id == null) return base;

    try {
      const res = await sendMessageToTabWithTimeout(
        tab.id,
        { type: "CALL_MAIN", action: "get_status", params: {} },
        timeoutMs
      );
      if (res && res.ok && res.result) {
        const info = res.result;
        return {
          ...base,
          projectId: info.projectId || base.projectId,
          title: info.projectTitle || base.title,
          activeFile: info.activeFile || "",
          editorReady: Boolean(info.editorReady),
          stalled: Boolean(info.stalled),
          stalledError: info.stalledError || null,
          compiling: Boolean(info.compiling),
          pageInfo: info.pageInfo || null,
          lineCount: info.lineCount || 0,
          errorCount: info.errorCount || 0
        };
      }
    } catch {
      // Tab may still be loading or discarded; return strict Overleaf metadata only
    }

    return base;
  }

  async function collectOverleafTabs(inspectTimeoutMs = TAB_INSPECT_TIMEOUT_MS) {
    const tabs = await queryOverleafTabs();
    return Promise.all(tabs.map((tab) => inspectTabStatus(tab, inspectTimeoutMs)));
  }

  async function resolveTargetTab(params = {}) {
    const tabs = await queryOverleafTabs();
    if (tabs.length === 0) {
      throw new Error(
        "No Overleaf project tab is open in Chrome. Please open a project at https://www.overleaf.com/project/... first."
      );
    }

    if (params.tab_id !== undefined && params.tab_id !== null && params.tab_id !== "") {
      const requestedId = Number(params.tab_id);
      const byTabId = tabs.find((t) => t.id === requestedId);
      if (!byTabId) {
        throw new Error(`Overleaf tab with tab_id=${requestedId} was not found.`);
      }
      return byTabId;
    }

    if (params.project_id) {
      const pid = String(params.project_id).trim();
      const matching = tabs.filter((t) => extractProjectIdFromUrl(t.url) === pid);
      if (matching.length === 0) {
        throw new Error(`No open Overleaf tab matches project_id="${pid}".`);
      }
      return matching.find((t) => t.active) || matching[0];
    }

    try {
      const focusedWin = await chrome.windows.getLastFocused();
      const activeInFocused = tabs.find((t) => t.active && t.windowId === focusedWin?.id);
      if (activeInFocused) return activeInFocused;
    } catch {
      // Ignore window lookup failures
    }

    const anyActive = tabs.find((t) => t.active);
    if (anyActive) return anyActive;

    return tabs.sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
  }

  // -------------------------------------------------------------------------
  // WebSocket Helpers, Heartbeat & Multi-Port Broadcast
  // -------------------------------------------------------------------------

  function sendWsOn(ws, payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function stopHeartbeat() {
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
  }

  function ensureHeartbeat() {
    if (activeConnections.size === 0) {
      stopHeartbeat();
      return;
    }
    if (heartbeatTimer !== null) return;
    heartbeatTimer = setInterval(() => {
      if (activeConnections.size === 0) {
        stopHeartbeat();
        return;
      }
      const ts = Date.now();
      for (const [port, entry] of activeConnections.entries()) {
        if (!entry.ws || entry.ws.readyState !== WebSocket.OPEN) {
          activeConnections.delete(port);
          continue;
        }
        sendWsOn(entry.ws, { type: "ping", ts });
      }
      if (activeConnections.size === 0) {
        stopHeartbeat();
        syncAggregateState();
        broadcastStatus();
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  function closeAllSockets() {
    stopHeartbeat();
    for (const entry of activeConnections.values()) {
      const ws = entry.ws;
      if (!ws) continue;
      try {
        ws.onopen = null;
        ws.onmessage = null;
        ws.onclose = null;
        ws.onerror = null;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // Ignore close errors
      }
    }
    activeConnections.clear();
  }

  function scheduleTabsUpdate() {
    if (activeConnections.size === 0) return;
    if (tabsUpdateTimer !== null) clearTimeout(tabsUpdateTimer);
    tabsUpdateTimer = setTimeout(async () => {
      tabsUpdateTimer = null;
      if (activeConnections.size === 0) return;
      try {
        const tabs = await collectOverleafTabs();
        for (const entry of activeConnections.values()) {
          sendWsOn(entry.ws, { type: "tabs_update", tabs });
        }
      } catch {
        // Ignore transient tab collection errors
      }
    }, 250);
  }

  // -------------------------------------------------------------------------
  // RPC Dispatch (Scoped per Connected IDE WebSocket)
  // -------------------------------------------------------------------------

  async function handleRpcRequest(port, ws, msg) {
    const { id, method, params } = msg;
    if (!id || !method) return;

    try {
      if (method === "overleaf_list_tabs" || method === "list_tabs") {
        const tabs = await collectOverleafTabs();
        sendWsOn(ws, {
          type: "rpc_response",
          id,
          ok: true,
          result: { tabs }
        });
        return;
      }

      const pageAction = RPC_METHOD_TO_ACTION[method];
      if (!pageAction) {
        sendWsOn(ws, {
          type: "rpc_response",
          id,
          ok: false,
          error: `Unsupported RPC method: ${String(method)}`
        });
        return;
      }

      const targetTab = await resolveTargetTab(params || {});
      const rpcTimeoutMs = computeBackgroundTimeoutMs(pageAction, params || {});
      const response = await sendMessageToTabWithTimeout(
        targetTab.id,
        {
          type: "CALL_MAIN",
          action: pageAction,
          params: params || {}
        },
        rpcTimeoutMs
      );

      if (!response) {
        sendWsOn(ws, {
          type: "rpc_response",
          id,
          ok: false,
          error:
            "Overleaf tab content script did not respond. Please refresh the Overleaf tab and try again."
        });
        return;
      }

      if (response.ok) {
        sendWsOn(ws, {
          type: "rpc_response",
          id,
          ok: true,
          result: {
            tabId: targetTab.id,
            ...response.result
          }
        });
      } else {
        const errorPayload = response.code
          ? { code: response.code, message: response.error || `Action ${pageAction} failed.` }
          : response.error || `Action ${pageAction} failed.`;
        sendWsOn(ws, {
          type: "rpc_response",
          id,
          ok: false,
          error: errorPayload
        });
      }
    } catch (err) {
      sendWsOn(ws, {
        type: "rpc_response",
        id,
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      });
    }
  }

  function handleServerMessage(port, ws, msg) {
    if (!msg || typeof msg !== "object") return;

    if (msg.type === "pong") {
      const now = Date.now();
      bridgeState.lastPongAt = now;
      const entry = activeConnections.get(port);
      if (entry) entry.lastPongAt = now;
      return;
    }

    if (msg.type === "ping") {
      sendWsOn(ws, { type: "pong", ts: Date.now() });
      return;
    }

    if (msg.type === "rpc_request") {
      handleRpcRequest(port, ws, msg);
    }
  }

  // -------------------------------------------------------------------------
  // Mutual HMAC-SHA256 Challenge-Response Handshake per Port
  // -------------------------------------------------------------------------

  function probePort(port, token, epoch) {
    return new Promise((resolve) => {
      let settled = false;
      /** @type {"awaiting_challenge" | "sending_hello" | "awaiting_ack" | "verifying_ack" | "authenticated"} */
      let phase = "awaiting_challenge";
      let serverNonce = "";
      let clientNonce = "";
      let challengeTimer = null;
      const postAckQueue = [];
      let ws;

      const clearTimers = () => {
        clearTimeout(totalTimer);
        if (challengeTimer !== null) {
          clearTimeout(challengeTimer);
          challengeTimer = null;
        }
      };

      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        clearTimers();
        resolve(outcome);
      };

      const abortSocket = (code, reason) => {
        if (!ws) return;
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            if (typeof code === "number") ws.close(code, reason || "");
            else ws.close();
          }
        } catch {
          // Ignore close errors
        }
      };

      const totalTimer = setTimeout(() => {
        if (phase !== "authenticated") {
          abortSocket();
          finish({ outcome: "unreachable", port });
        }
      }, HANDSHAKE_TOTAL_TIMEOUT_MS);

      try {
        ws = new WebSocket(`ws://127.0.0.1:${port}`);
      } catch {
        finish({ outcome: "unreachable", port });
        return;
      }

      ws.onopen = () => {
        if (settled || epoch !== connectEpoch) {
          abortSocket();
          finish({ outcome: "aborted", port });
          return;
        }
        // Step 1: Wait strictly for server's `{ type: "challenge", serverNonce }` (3s timeout)
        challengeTimer = setTimeout(() => {
          if (phase === "awaiting_challenge") {
            abortSocket(4001, "CHALLENGE_TIMEOUT");
            finish({ outcome: "unreachable", port });
          }
        }, CHALLENGE_TIMEOUT_MS);
      };

      ws.onmessage = async (event) => {
        let msg;
        try {
          msg = JSON.parse(typeof event.data === "string" ? event.data : "");
        } catch {
          if (phase !== "authenticated") {
            abortSocket(4001, "INVALID_JSON");
            finish({ outcome: "unreachable", port });
          }
          return;
        }

        if (!msg || typeof msg !== "object") return;

        // Authenticated steady-state
        if (phase === "authenticated") {
          handleServerMessage(port, ws, msg);
          return;
        }

        // Buffer any message arriving during async serverProof verification; never execute early
        if (phase === "verifying_ack") {
          postAckQueue.push(msg);
          return;
        }

        // Step 1 -> Step 2-4: Receive server challenge, compute HMAC clientProof, send hello
        if (phase === "awaiting_challenge") {
          if (challengeTimer !== null) {
            clearTimeout(challengeTimer);
            challengeTimer = null;
          }
          if (
            msg.type !== "challenge" ||
            typeof msg.serverNonce !== "string" ||
            msg.serverNonce.trim().length < 16
          ) {
            abortSocket(4001, "INVALID_CHALLENGE");
            finish({ outcome: "unreachable", port });
            return;
          }

          phase = "sending_hello";
          serverNonce = msg.serverNonce.trim();
          clientNonce = generateClientNonce();

          try {
            const clientProof = await computeHmacProof(
              token,
              buildClientProofMessage(serverNonce, clientNonce)
            );
            let tabs = [];
            try {
              const rawTabs = await collectOverleafTabs(HELLO_TAB_INSPECT_TIMEOUT_MS);
              // Keep pre-auth hello payload well under server's 8 KiB pre-auth frame cap;
              // full tab details follow immediately via post-auth `tabs_update`.
              tabs = rawTabs.slice(0, 10).map((t) => ({
                tabId: t.tabId,
                projectId: t.projectId,
                title: typeof t.title === "string" ? t.title.slice(0, 80) : "",
                active: Boolean(t.active),
                activeFile: typeof t.activeFile === "string" ? t.activeFile.slice(0, 80) : ""
              }));
            } catch {
              tabs = [];
            }

            if (settled || epoch !== connectEpoch || ws.readyState !== WebSocket.OPEN) {
              abortSocket();
              finish({ outcome: "unreachable", port });
              return;
            }

            phase = "awaiting_ack";
            // NEVER transmit raw pairingToken over WebSocket — only clientNonce + HMAC clientProof
            ws.send(
              JSON.stringify({
                type: "hello",
                clientNonce,
                clientProof,
                extensionVersion: EXTENSION_VERSION,
                tabs
              })
            );
          } catch {
            abortSocket();
            finish({ outcome: "unreachable", port });
          }
          return;
        }

        // Step 5: Receive hello_ack and cryptographically verify serverProof BEFORE trusting port
        if (phase === "awaiting_ack") {
          if (msg.type !== "hello_ack") {
            abortSocket(4001, "UNEXPECTED_MESSAGE");
            finish({ outcome: "unreachable", port });
            return;
          }

          if (msg.ok !== true) {
            abortSocket();
            if (msg.error === "AUTH_TIMEOUT") {
              finish({ outcome: "unreachable", port });
            } else {
              finish({ outcome: "auth_failed", port, error: INVALID_TOKEN_MESSAGE });
            }
            return;
          }

          phase = "verifying_ack";
          try {
            const expectedServerProof = await computeHmacProof(
              token,
              buildServerProofMessage(serverNonce, clientNonce)
            );
            const receivedProof =
              typeof msg.serverProof === "string" ? msg.serverProof.trim().toLowerCase() : "";

            if (!receivedProof || !constantTimeEqual(receivedProof, expectedServerProof)) {
              postAckQueue.length = 0;
              abortSocket(4003, "INVALID_SERVER_PROOF");
              finish({
                outcome: "server_auth_failed",
                port,
                error: INVALID_SERVER_PROOF_MESSAGE
              });
              return;
            }

            if (settled || epoch !== connectEpoch || ws.readyState !== WebSocket.OPEN) {
              postAckQueue.length = 0;
              abortSocket();
              finish({ outcome: "aborted", port });
              return;
            }

            phase = "authenticated";
            finish({
              outcome: "connected",
              port,
              ws,
              serverVersion: typeof msg.serverVersion === "string" ? msg.serverVersion : "unknown"
            });

            // Flush any messages that arrived during async serverProof verification
            while (postAckQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
              handleServerMessage(port, ws, postAckQueue.shift());
            }
          } catch {
            postAckQueue.length = 0;
            abortSocket(4003, "SERVER_PROOF_VERIFY_ERROR");
            finish({
              outcome: "server_auth_failed",
              port,
              error: INVALID_SERVER_PROOF_MESSAGE
            });
          }
        }
      };

      ws.onerror = () => {
        if (phase !== "authenticated") {
          finish({ outcome: "unreachable", port });
        }
      };

      ws.onclose = () => {
        if (phase !== "authenticated") {
          finish({ outcome: "unreachable", port });
          return;
        }
        const existing = activeConnections.get(port);
        if (existing && existing.ws === ws) {
          activeConnections.delete(port);
          if (activeConnections.size === 0) {
            stopHeartbeat();
          }
          if (bridgeState.status !== "unpaired") {
            syncAggregateState();
            broadcastStatus();
          }
        }
      };
    });
  }

  /**
   * Synchronize concurrent connections across ALL configured localhost ports.
   * Keeps healthy open connections alive and probes missing ports so multiple IDEs
   * (e.g. Antigravity + Cursor + Claude Code) work simultaneously.
   *
   * @param {{ force?: boolean }} [options]
   */
  async function connectIfNeeded(options = {}) {
    const { force = false } = options;

    if (isProbing && !force) {
      return getPublicBridgeState();
    }

    const { pairingToken, ports } = await loadConfig();

    if (!pairingToken) {
      closeAllSockets();
      authFailedPorts.clear();
      serverAuthErrors.clear();
      syncAggregateState({ statusOverride: "unpaired", lastErrorOverride: null });
      await broadcastStatus();
      return getPublicBridgeState();
    }

    // Do not busy-loop when every responding port rejected our token until user retries/updates
    if (!force && activeConnections.size === 0 && bridgeState.status === "auth_failed") {
      return getPublicBridgeState();
    }

    // Prune any dead sockets before determining which ports still need probing
    for (const [port, entry] of activeConnections.entries()) {
      if (!entry.ws || entry.ws.readyState !== WebSocket.OPEN) {
        activeConnections.delete(port);
      }
    }

    if (force) {
      connectEpoch += 1;
      closeAllSockets();
      authFailedPorts.clear();
      serverAuthErrors.clear();
    }

    const portsToProbe = ports.filter((port) => {
      if (activeConnections.has(port)) return false;
      if (!force && (authFailedPorts.has(port) || serverAuthErrors.has(port))) return false;
      return true;
    });

    if (portsToProbe.length === 0) {
      syncAggregateState();
      await broadcastStatus();
      return getPublicBridgeState();
    }

    if (!force) {
      connectEpoch += 1;
    }
    const epoch = connectEpoch;
    isProbing = true;

    if (activeConnections.size === 0) {
      syncAggregateState({
        statusOverride: "connecting",
        lastErrorOverride: force ? null : bridgeState.lastError
      });
      await broadcastStatus();
    }

    try {
      const results = await Promise.all(
        portsToProbe.map((port) => probePort(port, pairingToken, epoch))
      );

      if (epoch !== connectEpoch) {
        for (const r of results) {
          if (r.ws) {
            try {
              r.ws.close();
            } catch {
              // Ignore
            }
          }
        }
        return getPublicBridgeState();
      }

      let newlyConnected = 0;
      for (const r of results) {
        if (r.outcome === "connected" && r.ws) {
          activeConnections.set(r.port, {
            ws: r.ws,
            port: r.port,
            connectedAt: Date.now(),
            lastPongAt: null,
            serverVersion: r.serverVersion || "unknown"
          });
          authFailedPorts.delete(r.port);
          serverAuthErrors.delete(r.port);
          bridgeState.lastConnectedAt = Date.now();
          newlyConnected += 1;
        } else if (r.outcome === "auth_failed") {
          authFailedPorts.add(r.port);
        } else if (r.outcome === "server_auth_failed") {
          serverAuthErrors.set(r.port, r.error || INVALID_SERVER_PROOF_MESSAGE);
        }
      }

      if (activeConnections.size > 0) {
        ensureHeartbeat();
      }

      syncAggregateState();
      await broadcastStatus();

      if (newlyConnected > 0) {
        scheduleTabsUpdate();
      }

      return getPublicBridgeState();
    } finally {
      if (epoch === connectEpoch) {
        isProbing = false;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Alarms, Lifecycle, Tab & Runtime Message Listeners
  // -------------------------------------------------------------------------

  function ensureReconnectAlarm() {
    try {
      chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: 0.5 });
    } catch {
      // Ignore alarm creation errors
    }
  }

  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm?.name !== RECONNECT_ALARM) return;
    if (activeConnections.size > 0) {
      const ts = Date.now();
      for (const entry of activeConnections.values()) {
        sendWsOn(entry.ws, { type: "ping", ts });
      }
    }
    // Also discover newly started IDEs on other ports or reconnect after drops
    if (bridgeState.status !== "auth_failed" || activeConnections.size > 0) {
      connectIfNeeded();
    }
  });

  chrome.runtime.onInstalled.addListener(() => {
    ensureReconnectAlarm();
    connectIfNeeded();
  });

  chrome.runtime.onStartup.addListener(() => {
    ensureReconnectAlarm();
    connectIfNeeded();
  });

  chrome.tabs.onCreated.addListener(async (tab) => {
    const grantedOrigins = await getGrantedOrigins();
    if (tab?.url && isAllowedOverleafUrl(tab.url, grantedOrigins)) {
      scheduleTabsUpdate();
      if (bridgeState.status !== "auth_failed" || activeConnections.size > 0) {
        connectIfNeeded();
      }
    }
  });

  chrome.tabs.onUpdated.addListener(async (_tabId, changeInfo, tab) => {
    const grantedOrigins = await getGrantedOrigins();
    if (!tab?.url || !isAllowedOverleafUrl(tab.url, grantedOrigins)) return;
    if (changeInfo.status === "complete" || changeInfo.url || changeInfo.title) {
      scheduleTabsUpdate();
    }
  });

  chrome.tabs.onRemoved.addListener(() => {
    scheduleTabsUpdate();
  });

  chrome.tabs.onActivated.addListener(async ({ tabId }) => {
    try {
      const [tab, grantedOrigins] = await Promise.all([
        chrome.tabs.get(tabId),
        getGrantedOrigins()
      ]);
      if (tab?.url && isAllowedOverleafUrl(tab.url, grantedOrigins)) {
        scheduleTabsUpdate();
        if (bridgeState.status !== "auth_failed" || activeConnections.size > 0) {
          connectIfNeeded();
        }
      }
    } catch {
      // Ignore closed tab errors
    }
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== "object") return false;

    const isExtensionPopup =
      sender?.id === chrome.runtime.id &&
      typeof sender?.url === "string" &&
      sender.url.startsWith(chrome.runtime.getURL(""));

    if (message.type === "WAKEUP" || message.type === "TAB_STATE") {
      ensureReconnectAlarm();
      if (activeConnections.size > 0) {
        scheduleTabsUpdate();
        // Opportunistically discover additional IDEs on other ports without blocking response
        connectIfNeeded().catch(() => {});
        sendResponse({ ok: true, bridgeState: getPublicBridgeState() });
        return false;
      }
      if (bridgeState.status !== "auth_failed") {
        connectIfNeeded()
          .then((state) => sendResponse({ ok: true, bridgeState: state }))
          .catch(() => sendResponse({ ok: true, bridgeState: getPublicBridgeState() }));
        return true;
      }
      sendResponse({ ok: true, bridgeState: getPublicBridgeState() });
      return false;
    }

    if (message.type === "GET_POPUP_STATE") {
      (async () => {
        const { pairingToken, ports } = await loadConfig();
        const tabs = await collectOverleafTabs();
        sendResponse({
          ok: true,
          bridgeState: getPublicBridgeState(),
          hasToken: Boolean(pairingToken),
          pairingToken: isExtensionPopup ? pairingToken : "",
          ports,
          tabs
        });
      })().catch((err) => {
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          bridgeState: getPublicBridgeState()
        });
      });
      return true;
    }

    if (message.type === "SAVE_PAIRING") {
      if (!isExtensionPopup) {
        sendResponse({ ok: false, error: "Unauthorized sender." });
        return false;
      }
      (async () => {
        const token = typeof message.pairingToken === "string" ? message.pairingToken.trim() : "";
        const ports = sanitizePorts(message.ports);
        if (!token) {
          sendResponse({ ok: false, error: "请输入有效的配对 Token。" });
          return;
        }
        await chrome.storage.local.set({ pairingToken: token, ports });
        ensureReconnectAlarm();
        const state = await connectIfNeeded({ force: true });
        const tabs = await collectOverleafTabs();
        sendResponse({
          ok: true,
          bridgeState: state,
          hasToken: true,
          ports,
          tabs
        });
      })().catch((err) => {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });
      return true;
    }

    if (message.type === "TEST_CONNECT") {
      if (!isExtensionPopup) {
        sendResponse({ ok: false, error: "Unauthorized sender." });
        return false;
      }
      (async () => {
        ensureReconnectAlarm();
        const state = await connectIfNeeded({ force: true });
        const tabs = await collectOverleafTabs();
        sendResponse({ ok: true, bridgeState: state, tabs });
      })().catch((err) => {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });
      return true;
    }

    if (message.type === "DISCONNECT") {
      if (!isExtensionPopup) {
        sendResponse({ ok: false, error: "Unauthorized sender." });
        return false;
      }
      (async () => {
        connectEpoch += 1;
        isProbing = false;
        closeAllSockets();
        authFailedPorts.clear();
        serverAuthErrors.clear();
        await chrome.storage.local.remove("pairingToken");
        syncAggregateState({ statusOverride: "unpaired", lastErrorOverride: null });
        await broadcastStatus();
        const tabs = await collectOverleafTabs();
        sendResponse({ ok: true, bridgeState: getPublicBridgeState(), hasToken: false, tabs });
      })().catch((err) => {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });
      return true;
    }

    return false;
  });

  // Bootstrap when Service Worker wakes up
  ensureReconnectAlarm();
  connectIfNeeded();
})();
